// ============================================================
// ROTAS DE EMPRESAS (parametrização fiscal) — V.2612081717
//
// Tela: /empresas.html — menu "Configurações → 🏢 Empresas".
// Dona dos dados fiscais do emitente: mae_empresa.
// "Centros_Custos" não é alterada: só diz, por "id_empresa", a qual
// pessoa jurídica cada centro de custo pertence.
//
// Segredos (API key do Asaas, token da NF, senha do certificado) ficam em
// mae_empresa_segredo e NUNCA são devolvidos por esta API — só os 4 últimos
// caracteres. Gravar exige a ação 'cfg.empresas.segredos'.
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { autenticar } from '../middlewares/auth.js';
import { pode } from '../config/acessos.js';

const router = express.Router();

const CHAVES_SEGREDO = ['asaas_api_key', 'nfse_token', 'certificado_senha'];
const REGIMES = ['MEI', 'SIMPLES_NACIONAL', 'LUCRO_PRESUMIDO', 'LUCRO_REAL', 'IMUNE_ISENTA'];
const AMBIENTES = ['PRODUCAO', 'RESTRITA'];
const UFS = ['AC','AL','AM','AP','BA','CE','DF','ES','GO','MA','MG','MS','MT','PA','PB','PE','PI','PR','RJ','RN','RO','RR','RS','SC','SE','SP','TO'];

// Colunas que a tela pode gravar. Fora desta lista, nada entra.
const CAMPOS = [
  'nome', 'razao_social', 'nome_fantasia', 'cnpj', 'tipo',
  'inscricao_municipal', 'inscricao_estadual', 'regime_tributario',
  'optante_simples', 'incentivo_fiscal', 'cnae_principal',
  'end_logradouro', 'end_numero', 'end_complemento', 'end_bairro',
  'end_municipio', 'end_uf', 'end_cep', 'end_codigo_ibge',
  'telefone', 'email',
  'emite_nfse', 'nfse_ambiente', 'nfse_provedor', 'nfse_serie', 'nfse_proximo_numero',
  'item_lista_servico', 'cod_tributacao_municipio', 'aliquota_iss',
  'certificado_arquivo', 'certificado_validade',
  'observacoes_fiscais', 'ativo',
];

const BOOLEANOS = ['optante_simples', 'incentivo_fiscal', 'emite_nfse', 'ativo'];
const NUMEROS = ['nfse_proximo_numero', 'aliquota_iss'];

const soDigitos = (v) => String(v ?? '').replace(/\D+/g, '');
const vazioParaNulo = (v) => (v === '' || v === undefined ? null : v);

// CNPJ: aceita o formato numérico e o alfanumérico (novas inscrições desde 2026).
// O dígito verificador usa o valor ASCII menos 48 — para 0-9 isso dá o próprio
// dígito, então o mesmo cálculo serve para os dois formatos.
function cnpjValido(bruto) {
  const s = String(bruto ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (s.length !== 14) return false;
  if (/^(\d)\1{13}$/.test(s)) return false;
  const val = (i) => s.charCodeAt(i) - 48;
  const calc = (ate) => {
    let peso = ate === 12 ? 5 : 6;
    let soma = 0;
    for (let i = 0; i < ate; i++) {
      soma += val(i) * peso;
      peso = peso === 2 ? 9 : peso - 1;
    }
    const r = soma % 11;
    return r < 2 ? 0 : 11 - r;
  };
  return calc(12) === val(12) && calc(13) === val(13);
}

// ------------------------------------------------------------
// Limpa e confere o que veio da tela
// ------------------------------------------------------------
// "atual" é o registro já gravado: numa alteração parcial, a conferência de
// completude tem de olhar o que o banco já tem, não só o que a tela enviou.
function prepararDados(corpo, { exigirNome, atual = null }) {
  const d = {};
  for (const c of CAMPOS) {
    if (!(c in corpo)) continue;
    let v = corpo[c];
    if (BOOLEANOS.includes(c)) v = v === true || v === 'true' || v === 1 || v === '1';
    else if (NUMEROS.includes(c)) v = v === '' || v === null || v === undefined ? null : Number(v);
    else if (typeof v === 'string') v = vazioParaNulo(v.trim());
    d[c] = v;
  }

  if (exigirNome && !d.nome) throw { status: 400, mensagem: 'O nome da empresa é obrigatório.' };
  if ('nome' in d && !d.nome) throw { status: 400, mensagem: 'O nome da empresa não pode ficar vazio.' };

  if (d.cnpj) {
    if (!cnpjValido(d.cnpj)) throw { status: 400, mensagem: 'CNPJ inválido — confira os dígitos.' };
    const s = String(d.cnpj).toUpperCase().replace(/[^0-9A-Z]/g, '');
    d.cnpj = `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5, 8)}/${s.slice(8, 12)}-${s.slice(12)}`;
  }
  if (d.regime_tributario && !REGIMES.includes(d.regime_tributario)) throw { status: 400, mensagem: 'Regime tributário inválido.' };
  if (d.nfse_ambiente && !AMBIENTES.includes(d.nfse_ambiente)) throw { status: 400, mensagem: 'Ambiente de emissão inválido.' };
  if (d.end_uf) {
    d.end_uf = String(d.end_uf).toUpperCase();
    if (!UFS.includes(d.end_uf)) throw { status: 400, mensagem: 'UF inválida.' };
  }
  if (d.end_cep) {
    const c = soDigitos(d.end_cep);
    if (c.length !== 8) throw { status: 400, mensagem: 'CEP deve ter 8 dígitos.' };
    d.end_cep = `${c.slice(0, 5)}-${c.slice(5)}`;
  }
  if (d.end_codigo_ibge) {
    const i = soDigitos(d.end_codigo_ibge);
    if (i.length !== 7) throw { status: 400, mensagem: 'Código IBGE do município deve ter 7 dígitos.' };
    d.end_codigo_ibge = i;
  }
  if (d.aliquota_iss !== undefined && d.aliquota_iss !== null) {
    if (!Number.isFinite(d.aliquota_iss) || d.aliquota_iss < 0 || d.aliquota_iss > 100) {
      throw { status: 400, mensagem: 'Alíquota do ISS deve ficar entre 0 e 100.' };
    }
  }
  if (d.nfse_proximo_numero !== undefined && d.nfse_proximo_numero !== null) {
    if (!Number.isInteger(d.nfse_proximo_numero) || d.nfse_proximo_numero < 1) {
      throw { status: 400, mensagem: 'Próximo número da NFS-e deve ser um inteiro a partir de 1.' };
    }
  }

  // Só deixa ligar a emissão quando o cadastro está completo: evita a nota
  // ser recusada depois, no meio de uma rotina automática.
  if (d.emite_nfse === true) {
    // valor que vai ficar gravado: o que a tela mandou ou, se não mandou, o que já existe
    const final = (campo) => (campo in d ? d[campo] : atual?.[campo]);
    const faltam = [];
    const exigir = (campo, rotulo) => { if (!final(campo)) faltam.push(rotulo); };
    exigir('cnpj', 'CNPJ');
    exigir('razao_social', 'razão social');
    exigir('inscricao_municipal', 'inscrição municipal');
    exigir('regime_tributario', 'regime tributário');
    exigir('end_logradouro', 'logradouro');
    exigir('end_numero', 'número');
    exigir('end_municipio', 'município');
    exigir('end_uf', 'UF');
    exigir('end_cep', 'CEP');
    exigir('end_codigo_ibge', 'código IBGE');
    if (faltam.length) {
      throw { status: 400, mensagem: `Para ligar a emissão de NFS-e, preencha antes: ${faltam.join(', ')}.` };
    }
  }
  return d;
}

// ------------------------------------------------------------
// LISTAR — GET /api/empresas
// ------------------------------------------------------------
router.get('/', autenticar, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT e.id_empresa, e.id_grupo, e.nome, e.razao_social, e.nome_fantasia, e.cnpj,
             e.tipo, e.regime_tributario, e.emite_nfse, e.nfse_ambiente, e.ativo,
             e.end_municipio, e.end_uf, e.atualizado_em,
             g.nome AS nome_grupo,
             COALESCE(cc.qtd, 0)::int AS centros_vinculados,
             -- Quantos OUTROS cadastros ativos usam este mesmo CNPJ.
             -- Maior que zero é legítimo: estabelecimentos da mesma pessoa
             -- jurídica (ex.: SUMMER MENSALIDADES e SUMMER COMANDAS), cada um
             -- com sua série e numeração de nota. A tela mostra isso como selo,
             -- para não parecer cadastro duplicado.
             (
               SELECT COUNT(*)::int FROM public.mae_empresa x
                WHERE x.ativo IS TRUE AND e.ativo IS TRUE
                  AND x.id_empresa <> e.id_empresa
                  AND e.cnpj IS NOT NULL AND e.cnpj <> ''
                  AND regexp_replace(x.cnpj, '[^0-9A-Za-z]', '', 'g')
                    = regexp_replace(e.cnpj, '[^0-9A-Za-z]', '', 'g')
             ) AS irmas_mesmo_cnpj
      FROM public.mae_empresa e
      LEFT JOIN public.mae_grupo g ON g.id_grupo = e.id_grupo
      LEFT JOIN (
        SELECT "id_empresa", COUNT(*) AS qtd
        FROM public."Centros_Custos" WHERE "id_empresa" IS NOT NULL GROUP BY "id_empresa"
      ) cc ON cc."id_empresa" = e.id_empresa
      ORDER BY e.ativo DESC, e.nome, e.id_empresa
    `);
    res.json({ sucesso: true, empresas: r.rows });
  } catch (e) {
    console.error('❌ Erro ao listar empresas:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar as empresas.', erro: e.message });
  }
});

// ------------------------------------------------------------
// CENTROS DE CUSTO — GET /api/empresas/centros-custos
// Vem antes de /:id para não ser confundido com um id.
// ------------------------------------------------------------
router.get('/centros-custos', autenticar, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT c."Codigo" AS codigo, CAST(c."Codigo_Texto" AS TEXT) AS codigo_texto,
             c."Descrição" AS descricao, c."Inativo" AS inativo,
             CAST(c."Centro_Custo_banco" AS TEXT) AS centro_custo_banco,
             c."id_empresa", e.nome AS nome_empresa,
             (c."API_Key" IS NOT NULL AND c."API_Key" <> '') AS tem_api_key
      FROM public."Centros_Custos" c
      LEFT JOIN public.mae_empresa e ON e.id_empresa = c."id_empresa"
      ORDER BY c."Codigo"
    `);
    res.json({ sucesso: true, centros: r.rows });
  } catch (e) {
    console.error('❌ Erro ao listar centros de custo:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os centros de custo.', erro: e.message });
  }
});

// ------------------------------------------------------------
// CONFIGURAÇÕES GLOBAIS — GET /api/empresas/config
// mae_config é chave/valor; id_empresa nulo = vale para todas.
// ------------------------------------------------------------
router.get('/config', autenticar, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT c.id_config, c.id_grupo, c.id_empresa, c.chave, c.valor, c.tipo,
             c.descricao, c.editavel, c.data_alteracao, e.nome AS nome_empresa
      FROM public.mae_config c
      LEFT JOIN public.mae_empresa e ON e.id_empresa = c.id_empresa
      ORDER BY c.id_empresa NULLS FIRST, c.chave
    `);
    res.json({ sucesso: true, config: r.rows });
  } catch (e) {
    console.error('❌ Erro ao listar configurações:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar as configurações.', erro: e.message });
  }
});

// ------------------------------------------------------------
// GRAVAR CONFIGURAÇÃO — PUT /api/empresas/config
// ------------------------------------------------------------
router.put('/config', autenticar, async (req, res) => {
  try {
    const chave = String(req.body?.chave || '').trim();
    if (!chave) return res.status(400).json({ sucesso: false, mensagem: 'Informe a chave da configuração.' });
    if (!/^[a-z0-9_.]{2,60}$/.test(chave)) {
      return res.status(400).json({ sucesso: false, mensagem: 'A chave aceita só letras minúsculas, números, ponto e sublinhado (2 a 60).' });
    }
    const valor = req.body?.valor === undefined || req.body?.valor === null ? null : String(req.body.valor);
    const tipo = String(req.body?.tipo || 'STRING').toUpperCase();
    if (!['STRING', 'BOOLEAN', 'NUMBER', 'JSON'].includes(tipo)) {
      return res.status(400).json({ sucesso: false, mensagem: 'Tipo deve ser STRING, BOOLEAN, NUMBER ou JSON.' });
    }
    if (tipo === 'NUMBER' && valor !== null && !Number.isFinite(Number(valor))) {
      return res.status(400).json({ sucesso: false, mensagem: 'O valor não é um número.' });
    }
    if (tipo === 'BOOLEAN' && valor !== null && !['true', 'false'].includes(valor)) {
      return res.status(400).json({ sucesso: false, mensagem: 'O valor deve ser true ou false.' });
    }
    if (tipo === 'JSON' && valor !== null) {
      try { JSON.parse(valor); } catch { return res.status(400).json({ sucesso: false, mensagem: 'O valor não é um JSON válido.' }); }
    }

    const idEmpresa = req.body?.id_empresa ? Number(req.body.id_empresa) : null;
    const idGrupo = req.body?.id_grupo ? Number(req.body.id_grupo) : null;
    const descricao = req.body?.descricao ? String(req.body.descricao).trim() : null;

    // Configuração travada (editavel = false) não muda pela tela
    const atual = await pool.query(
      `SELECT editavel FROM public.mae_config
       WHERE chave = $1 AND COALESCE(id_empresa, 0) = COALESCE($2, 0) AND COALESCE(id_grupo, 0) = COALESCE($3, 0)`,
      [chave, idEmpresa, idGrupo]
    );
    if (atual.rows.length && atual.rows[0].editavel === false) {
      return res.status(403).json({ sucesso: false, mensagem: `A configuração "${chave}" é fixa do sistema e não pode ser alterada aqui.` });
    }

    const r = await pool.query(`
      INSERT INTO public.mae_config (id_grupo, id_empresa, chave, valor, tipo, descricao, editavel, data_alteracao, usuario_alteracao)
      VALUES ($1, $2, $3, $4, $5, $6, true, (now() AT TIME ZONE 'America/Sao_Paulo'), $7)
      ON CONFLICT (COALESCE(id_grupo, 0), COALESCE(id_empresa, 0), chave)
      DO UPDATE SET valor = EXCLUDED.valor, tipo = EXCLUDED.tipo,
                    descricao = COALESCE(EXCLUDED.descricao, public.mae_config.descricao),
                    data_alteracao = (now() AT TIME ZONE 'America/Sao_Paulo'),
                    usuario_alteracao = EXCLUDED.usuario_alteracao
      RETURNING *
    `, [idGrupo, idEmpresa, chave, valor, tipo, descricao, req.usuario.id_usuario]);

    res.json({ sucesso: true, mensagem: 'Configuração gravada.', config: r.rows[0] });
  } catch (e) {
    console.error('❌ Erro ao gravar configuração:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao gravar a configuração.', erro: e.message });
  }
});

// ------------------------------------------------------------
// DETALHE — GET /api/empresas/:id
// ------------------------------------------------------------
router.get('/:id(\\d+)', autenticar, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const emp = await pool.query('SELECT * FROM public.mae_empresa WHERE id_empresa = $1', [id]);
    if (!emp.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Empresa não encontrada.' });

    const centros = await pool.query(`
      SELECT "Codigo" AS codigo, "Descrição" AS descricao, "Inativo" AS inativo
      FROM public."Centros_Custos" WHERE "id_empresa" = $1 ORDER BY "Codigo"
    `, [id]);

    // Só a existência e os 4 últimos — o valor nunca sai daqui
    const seg = await pool.query(
      'SELECT chave, ultimos4, atualizado_em FROM public.mae_empresa_segredo WHERE id_empresa = $1 ORDER BY chave', [id]
    );

    res.json({
      sucesso: true,
      empresa: emp.rows[0],
      centros: centros.rows,
      segredos: CHAVES_SEGREDO.map((c) => {
        const s = seg.rows.find((x) => x.chave === c);
        return { chave: c, preenchido: !!s, ultimos4: s?.ultimos4 || null, atualizado_em: s?.atualizado_em || null };
      }),
    });
  } catch (e) {
    console.error('❌ Erro ao buscar empresa:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar a empresa.', erro: e.message });
  }
});

// ------------------------------------------------------------
// CRIAR — POST /api/empresas
// ------------------------------------------------------------
router.post('/', autenticar, async (req, res) => {
  try {
    const d = prepararDados(req.body || {}, { exigirNome: true });
    const idGrupo = Number(req.body?.id_grupo) || req.usuario.id_grupo || 1;

    const colunas = ['id_grupo', ...Object.keys(d), 'data_cadastro', 'usuario_cadastro', 'atualizado_em', 'usuario_atualizacao'];
    const valores = [idGrupo, ...Object.values(d)];
    const marcas = valores.map((_, i) => `$${i + 1}`);
    marcas.push("(now() AT TIME ZONE 'America/Sao_Paulo')");
    valores.push(req.usuario.id_usuario);
    marcas.push(`$${valores.length}`);
    marcas.push("(now() AT TIME ZONE 'America/Sao_Paulo')");
    valores.push(req.usuario.id_usuario);
    marcas.push(`$${valores.length}`);

    const r = await pool.query(
      `INSERT INTO public.mae_empresa (${colunas.map((c) => `"${c}"`).join(', ')})
       VALUES (${marcas.join(', ')}) RETURNING *`, valores
    );
    res.status(201).json({ sucesso: true, mensagem: 'Empresa cadastrada.', empresa: r.rows[0] });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ sucesso: false, mensagem: e.mensagem });
    // CNPJ repetido é permitido (estabelecimentos da mesma PJ); o nome, não.
    if (e.code === '23505' || e.code === '23P01' || e.constraint === 'mae_empresa_nome_uk') {
      return res.status(409).json({ sucesso: false, mensagem: 'Já existe uma empresa ativa com este nome. Dois estabelecimentos do mesmo CNPJ precisam de nomes diferentes (ex.: SUMMER MENSALIDADES e SUMMER COMANDAS).' });
    }
    console.error('❌ Erro ao cadastrar empresa:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao cadastrar a empresa.', erro: e.message });
  }
});

// ------------------------------------------------------------
// ALTERAR — PUT /api/empresas/:id
// ------------------------------------------------------------
router.put('/:id(\\d+)', autenticar, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existe = await pool.query('SELECT * FROM public.mae_empresa WHERE id_empresa = $1', [id]);
    if (!existe.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Empresa não encontrada.' });

    const d = prepararDados(req.body || {}, { exigirNome: false, atual: existe.rows[0] });
    if (!Object.keys(d).length) return res.status(400).json({ sucesso: false, mensagem: 'Nada para alterar.' });

    const sets = Object.keys(d).map((c, i) => `"${c}" = $${i + 1}`);
    const valores = Object.values(d);
    valores.push(req.usuario.id_usuario);
    sets.push(`usuario_atualizacao = $${valores.length}`);
    sets.push("atualizado_em = (now() AT TIME ZONE 'America/Sao_Paulo')");
    valores.push(id);

    const r = await pool.query(
      `UPDATE public.mae_empresa SET ${sets.join(', ')} WHERE id_empresa = $${valores.length} RETURNING *`, valores
    );
    res.json({ sucesso: true, mensagem: 'Empresa atualizada.', empresa: r.rows[0] });
  } catch (e) {
    if (e.status) return res.status(e.status).json({ sucesso: false, mensagem: e.mensagem });
    if (e.code === '23505' || e.constraint === 'mae_empresa_nome_uk') {
      return res.status(409).json({ sucesso: false, mensagem: 'Já existe outra empresa ativa com este nome. Dois estabelecimentos do mesmo CNPJ precisam de nomes diferentes.' });
    }
    console.error('❌ Erro ao atualizar empresa:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao atualizar a empresa.', erro: e.message });
  }
});

// ------------------------------------------------------------
// VINCULAR CENTROS DE CUSTO — PUT /api/empresas/:id/centros
// Recebe a lista completa de códigos que pertencem a esta empresa.
// Um centro de custo pertence a uma empresa só: ao marcar aqui, ele sai
// de qualquer outra. Nenhum outro campo da "Centros_Custos" é tocado.
// ------------------------------------------------------------
router.put('/:id(\\d+)/centros', autenticar, async (req, res) => {
  const client = await getClient();
  try {
    const id = Number(req.params.id);
    const lista = Array.isArray(req.body?.codigos) ? req.body.codigos.map(Number).filter(Number.isInteger) : null;
    if (lista === null) return res.status(400).json({ sucesso: false, mensagem: 'Envie "codigos" com a lista de centros de custo.' });

    await client.query('BEGIN');
    const emp = await client.query('SELECT id_empresa FROM public.mae_empresa WHERE id_empresa = $1', [id]);
    if (!emp.rows.length) {
      await client.query('ROLLBACK');
      return res.status(404).json({ sucesso: false, mensagem: 'Empresa não encontrada.' });
    }
    if (lista.length) {
      const achados = await client.query('SELECT "Codigo" FROM public."Centros_Custos" WHERE "Codigo" = ANY($1::int[])', [lista]);
      if (achados.rows.length !== lista.length) {
        await client.query('ROLLBACK');
        return res.status(400).json({ sucesso: false, mensagem: 'Há código de centro de custo que não existe.' });
      }
    }
    // solta os que saíram desta empresa
    await client.query('UPDATE public."Centros_Custos" SET "id_empresa" = NULL WHERE "id_empresa" = $1', [id]);
    // prende os marcados (tirando de outra empresa, se estiverem)
    if (lista.length) {
      await client.query('UPDATE public."Centros_Custos" SET "id_empresa" = $1 WHERE "Codigo" = ANY($2::int[])', [id, lista]);
    }
    await client.query('COMMIT');
    res.json({ sucesso: true, mensagem: `Centros de custo vinculados: ${lista.length}.` });
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('❌ Erro ao vincular centros de custo:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao vincular os centros de custo.', erro: e.message });
  } finally {
    client.release();
  }
});

// ------------------------------------------------------------
// GRAVAR SEGREDO — PUT /api/empresas/:id/segredo
// Exige a ação 'cfg.empresas.segredos'. A resposta devolve só os 4 últimos.
// ------------------------------------------------------------
router.put('/:id(\\d+)/segredo', autenticar, async (req, res) => {
  try {
    if (!pode(req.usuario, 'cfg.empresas.segredos', 'sim')) {
      return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode alterar credenciais de integração.' });
    }
    const id = Number(req.params.id);
    const chave = String(req.body?.chave || '').trim();
    const valor = String(req.body?.valor ?? '');
    if (!CHAVES_SEGREDO.includes(chave)) {
      return res.status(400).json({ sucesso: false, mensagem: `Credencial desconhecida. Use: ${CHAVES_SEGREDO.join(', ')}.` });
    }
    const emp = await pool.query('SELECT id_empresa FROM public.mae_empresa WHERE id_empresa = $1', [id]);
    if (!emp.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Empresa não encontrada.' });

    // valor vazio = apagar a credencial
    if (!valor.trim()) {
      await pool.query('DELETE FROM public.mae_empresa_segredo WHERE id_empresa = $1 AND chave = $2', [id, chave]);
      return res.json({ sucesso: true, mensagem: 'Credencial removida.', preenchido: false, ultimos4: null });
    }
    if (valor.trim().length < 8) {
      return res.status(400).json({ sucesso: false, mensagem: 'A credencial parece curta demais (mínimo 8 caracteres).' });
    }
    const limpo = valor.trim();
    const ultimos4 = limpo.slice(-4);
    await pool.query(`
      INSERT INTO public.mae_empresa_segredo (id_empresa, chave, valor, ultimos4, atualizado_em, usuario_atualizacao)
      VALUES ($1, $2, $3, $4, (now() AT TIME ZONE 'America/Sao_Paulo'), $5)
      ON CONFLICT (id_empresa, chave)
      DO UPDATE SET valor = EXCLUDED.valor, ultimos4 = EXCLUDED.ultimos4,
                    atualizado_em = (now() AT TIME ZONE 'America/Sao_Paulo'),
                    usuario_atualizacao = EXCLUDED.usuario_atualizacao
    `, [id, chave, limpo, ultimos4, req.usuario.id_usuario]);

    res.json({ sucesso: true, mensagem: 'Credencial gravada.', preenchido: true, ultimos4 });
  } catch (e) {
    console.error('❌ Erro ao gravar credencial:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao gravar a credencial.', erro: e.message });
  }
});

// ------------------------------------------------------------
// O QUE FALTA PARA EMITIR — GET /api/empresas/:id/pendencias-fiscais
// Usado pela tela para mostrar o que impede a emissão de nota.
// ------------------------------------------------------------
router.get('/:id(\\d+)/pendencias-fiscais', autenticar, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const r = await pool.query('SELECT * FROM public.mae_empresa WHERE id_empresa = $1', [id]);
    if (!r.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Empresa não encontrada.' });
    const e = r.rows[0];

    const faltam = [];
    const exigir = (valor, rotulo) => { if (valor === null || valor === undefined || valor === '') faltam.push(rotulo); };
    exigir(e.cnpj, 'CNPJ');
    exigir(e.razao_social, 'Razão social');
    exigir(e.inscricao_municipal, 'Inscrição municipal');
    exigir(e.regime_tributario, 'Regime tributário');
    exigir(e.cnae_principal, 'CNAE principal');
    exigir(e.end_logradouro, 'Logradouro');
    exigir(e.end_numero, 'Número');
    exigir(e.end_bairro, 'Bairro');
    exigir(e.end_municipio, 'Município');
    exigir(e.end_uf, 'UF');
    exigir(e.end_cep, 'CEP');
    exigir(e.end_codigo_ibge, 'Código IBGE do município');
    exigir(e.item_lista_servico, 'Item da lista de serviço (LC 116)');

    const cc = await pool.query('SELECT COUNT(*)::int n FROM public."Centros_Custos" WHERE "id_empresa" = $1', [id]);
    if (!cc.rows[0].n) faltam.push('Nenhum centro de custo vinculado');

    res.json({ sucesso: true, pronta: faltam.length === 0, faltam });
  } catch (e) {
    console.error('❌ Erro ao conferir pendências fiscais:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao conferir as pendências fiscais.', erro: e.message });
  }
});

export default router;
