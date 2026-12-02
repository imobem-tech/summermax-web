// ============================================================
// ROTAS DE EMBARCAÇÕES (temporário para orçamentos)
// V.2606181626
// ============================================================

import express from 'express';
import pool, { query, getClient } from '../db/connection.js';
import { NOME_EMB } from '../db/nomeEmb.js';   // nome de exibição (sem nome -> modelo + cor)
import { autenticar } from '../middlewares/auth.js';
import { pode, podeAlgum } from '../config/acessos.js';   // V.2612021500: acesso por menu

const router = express.Router();
router.use(autenticar);

// ============================================================
// GET /api/embarcacoes - Listar embarcações
// ============================================================
router.get('/', async (req, res) => {
  try {
    const result = await query(`
      SELECT
        "Código" as id,
        "Nome_Embar" as nome,
        "Num_PB" as num_pb,
        "Tipo_Embar" as tipo,
        "Marca" as marca,
        "Modelo" as modelo
      FROM "P_BOAT_1_Embarcacao"
      WHERE id_grupo = $1
      ORDER BY "Nome_Embar"
      LIMIT 100
    `, [req.usuario.id_grupo]);

    res.json(result.rows);

  } catch (err) {
    console.error('❌ Erro ao listar embarcações:', err);
    res.status(500).json({ erro: 'Erro ao listar embarcações' });
  }
});


// ============================================================
// PAINEL DE EMBARCAÇÕES DO OPERACIONAL — V.2612010230 (só leitura)
// Mesmas tabelas do Access (PB_01_Embarcacao / PB_02_Embarcacao_busca / P_BOAT_4_Autorizados_sub):
//   P_BOAT_1_Embarcacao     cadastro (Plano_Contrato = 'Cancelado' fica escondido, salvo se pedir)
//   P_BOAT_4_Autorizados    autorizados / cotistas (ativos: sem Dt_Desautorizacao e sem Dt_Cancelamento)
//   P_BOAT_z_10_Saida_Emb   saídas (o Access grava a hora local nas colunas "com fuso": ler em UTC)
//   P_BOAT_z_12_Comandas    comandas abertas lançadas para a embarcação (Emb_Cod)
// ============================================================
const GRUPO_DONO_EMB = 1;
const podeVerEmb = (req, res, next) => {
  if (req.usuario.nivel_acesso === 'SUPER_ADMIN' || req.usuario.id_grupo === GRUPO_DONO_EMB) return next();
  return res.status(403).json({ sucesso: false, mensagem: 'Acesso negado às embarcações' });
};
const nEmb = (v) => (v === null || v === undefined ? null : Number(v));
const LOC = (col) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI')`;
const TXT_SEM_FUSO = (col) => `to_char(${col}, 'YYYY-MM-DD"T"HH24:MI')`;
const AUT_ATIVO = `a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL`;
const NA_AGUA = `EXISTS (SELECT 1 FROM public."P_BOAT_z_10_Saida_Emb" s WHERE s."Cod_Emb_PB" = e."Num_PB"
                   AND s."Dt_Saída" IS NOT NULL AND s."Dt_Retorno" IS NULL AND s."Dt_Desistencia" IS NULL AND s."Dt_Cancela_saida" IS NULL)`;

// Atividades (V.2612010430): SM_25_Emb_Ativ_Cadastradas (ativas = sem Data_Baixa_Cadastro) + SM_26_Emb_Ativ_Movimento.
// Vencida = nunca feita ou última feita há mais que Periodicidade_dias (hora gravada como local, ler em UTC).
const AGORA_LOCAL = `(now() AT TIME ZONE 'America/Sao_Paulo')`;
const CTE_VENCIDAS = `
  ult_ativ AS (SELECT m."Cod_Atividade" AS cod, max(m."DT_atividade") AS d FROM public."SM_26_Emb_Ativ_Movimento" m GROUP BY 1),
  venc AS (SELECT a."Emb" AS emb, count(*) AS tot,
                  count(*) FILTER (WHERE a."Periodicidade_dias" IS NOT NULL
                                   AND (u.d IS NULL OR (u.d AT TIME ZONE 'UTC') < ${AGORA_LOCAL} - make_interval(days => a."Periodicidade_dias"))) AS n
           FROM public."SM_25_Emb_Ativ_Cadastradas" a LEFT JOIN ult_ativ u ON u.cod = a."Código"
           WHERE a."Data_Baixa_Cadastro" IS NULL GROUP BY 1)`;

// GET /api/embarcacoes/busca?q=texto&canceladas=1
// Sem texto: todas as ativas. Número puro: procura o número da embarcação (PB) e o código do dono.
router.get('/busca', podeVerEmb, async (req, res) => {
  const q = String(req.query.q || '').trim().replace(/\s+/g, ' ');
  const canceladas = req.query.canceladas === '1';
  if (q.length > 60) return res.status(400).json({ sucesso: false, mensagem: 'Busca muito longa' });
  try {
    const params = [];
    const cond = [`e."Num_PB" IS NOT NULL`];   // sem número não dá para abrir a ficha
    if (!canceladas) cond.push(`COALESCE(e."Plano_Contrato", '') <> 'Cancelado'`);
    if (q) {
      if (/^\d{1,6}$/.test(q)) {
        params.push(Number(q));
        cond.push(`(e."Num_PB" = $${params.length} OR e."Cod_Cliente" = $${params.length})`);
      } else {
        params.push('%' + q + '%');
        const p = `$${params.length}`;
        cond.push(`(unaccent(e."Nome_Embar") ILIKE unaccent(${p}) OR e."Marca" ILIKE ${p} OR e."Modelo" ILIKE ${p} OR e."Num_Embarc" ILIKE ${p}
                    OR e."Tipo_Embar" ILIKE ${p} OR unaccent(cl."Cliente_Nome") ILIKE unaccent(${p}) OR unaccent(cl."Conjuge_Nome") ILIKE unaccent(${p})
                    OR EXISTS (SELECT 1 FROM public."P_BOAT_4_Autorizados" a JOIN public."Cliente" ca ON ca."Codigo" = a."Cod_Pessoa"
                               WHERE a."Cod_Embarcacao" = e."Num_PB" AND ${AUT_ATIVO} AND unaccent(ca."Cliente_Nome") ILIKE unaccent(${p})))`);
      }
    }
    const r = await pool.query(`
      WITH ${CTE_VENCIDAS}
      SELECT e."Num_PB" AS pb, ${NOME_EMB('e')} AS nome, e."Tipo_Embar" AS tipo, e."Marca" AS marca, e."Modelo" AS modelo,
             e."Pés" AS pes, e."Cor" AS cor, e."Plano_Contrato" AS plano,
             COALESCE(v.n, 0) AS ativ_vencidas, COALESCE(v.tot, 0) AS ativ_total,
             e."Cod_Cliente" AS dono_cod, cl."Cliente_Nome" AS dono, cl."Conjuge_Nome" AS apelido,
             ${NA_AGUA} AS na_agua,
             (SELECT ${LOC('max(s."Dt_Saída")')} FROM public."P_BOAT_z_10_Saida_Emb" s WHERE s."Cod_Emb_PB" = e."Num_PB") AS ultima_saida
      FROM public."P_BOAT_1_Embarcacao" e
      LEFT JOIN public."Cliente" cl ON cl."Codigo" = e."Cod_Cliente"
      LEFT JOIN venc v ON v.emb = e."Num_PB"
      ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
      ORDER BY e."Num_PB" DESC
      LIMIT 400`, params);
    res.json({
      sucesso: true,
      embarcacoes: r.rows.map((x) => ({ ...x, pb: nEmb(x.pb), pes: nEmb(x.pes), dono_cod: nEmb(x.dono_cod), ativ_vencidas: nEmb(x.ativ_vencidas), ativ_total: nEmb(x.ativ_total) })),
    });
  } catch (err) {
    console.error('❌ Erro na busca de embarcações:', err);
    res.status(500).json({ sucesso: false, mensagem: 'Erro na busca de embarcações' });
  }
});

// GET /api/embarcacoes/ficha/:pb
router.get('/ficha/:pb', podeVerEmb, async (req, res) => {
  const pb = Number(req.params.pb);
  if (!Number.isInteger(pb) || pb <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Número de embarcação inválido' });
  try {
    const [emb, auts, saidas, cmds, equip, ativs] = await Promise.all([
      pool.query(`
        SELECT e."Num_PB" AS pb, e."Nome_Embar" AS nome, ${NOME_EMB('e')} AS nome_exib, e."Tipo_Embar" AS tipo, e."Marca" AS marca, e."Modelo" AS modelo,
               e."Pés" AS pes, e."Cor" AS cor, e."Ano" AS ano, e."Motor_nome" AS motor, e."Carreta" AS carreta,
               e."Num_Embarc" AS inscricao, e."Valor_estimado" AS valor_estimado, e."Plano_Contrato" AS plano,
               e."Serv_Compartilhado" AS compartilhado, e."Historico" AS historico, e."Vlr_mensal" AS vlr_mensal,
               ${LOC('e."Dt_cadastro"')} AS cadastro, ${LOC('e."Dt_Renovacao"')} AS renovacao,
               e."Cod_Cliente" AS dono_cod, cl."Cliente_Nome" AS dono, cl."Conjuge_Nome" AS apelido, cl."Cliente_Telefone_Celular" AS dono_celular
        FROM public."P_BOAT_1_Embarcacao" e
        LEFT JOIN public."Cliente" cl ON cl."Codigo" = e."Cod_Cliente"
        WHERE e."Num_PB" = $1
        ORDER BY e."Código" LIMIT 1`, [pb]),
      pool.query(`
        SELECT a."Código" AS id, a."Cod_Pessoa" AS cod, ca."Cliente_Nome" AS nome, ca."Conjuge_Nome" AS apelido,
               ca."Cliente_Telefone_Celular" AS celular, a."Gropo_letra" AS cota, a."Cota_comp" AS cota_pct,
               a."Vlr_mensal" AS vlr_mensal, ${TXT_SEM_FUSO('a."Dt_Autorizacao"')} AS desde,
               ${TXT_SEM_FUSO('a."Dt_Fechamento"')} AS contrato, ${TXT_SEM_FUSO('a."Dt_proxima"')} AS proxima,
               a."Obs" AS obs
        FROM public."P_BOAT_4_Autorizados" a
        LEFT JOIN public."Cliente" ca ON ca."Codigo" = a."Cod_Pessoa"
        WHERE a."Cod_Embarcacao" = $1 AND ${AUT_ATIVO}
        ORDER BY a."Gropo_letra" NULLS LAST, ca."Cliente_Nome"`, [pb]),
      pool.query(`
        SELECT s."ID" AS id, ${LOC('s."Dt_Agendamento"')} AS agendamento, ${LOC('s."Dt_Saída"')} AS saida, ${LOC('s."Dt_Retorno"')} AS retorno,
               (s."Dt_Desistencia" IS NOT NULL OR s."Dt_Cancela_saida" IS NOT NULL) AS cancelada,
               s."Cod_Autorizado" AS cod, ca."Cliente_Nome" AS nome, s."Grupo_Comp_letra" AS cota, s."Colab_Responsavel" AS colaborador,
               s."Hora_Motor_Saida" AS hm_saida, s."Hora_Motor_Retorno" AS hm_retorno,
               CASE WHEN s."Dt_Desistencia" IS NOT NULL OR s."Dt_Cancela_saida" IS NOT NULL THEN 'cancelada'
                    WHEN s."Dt_Saída" IS NULL THEN 'agendada'
                    WHEN s."Dt_Retorno" IS NULL THEN 'na_agua' ELSE 'voltou' END AS situacao
        FROM public."P_BOAT_z_10_Saida_Emb" s
        LEFT JOIN public."Cliente" ca ON ca."Codigo"::double precision = s."Cod_Autorizado"
        WHERE s."Cod_Emb_PB" = $1
        ORDER BY COALESCE(s."Dt_Saída", s."Dt_Agendamento") DESC NULLS LAST
        LIMIT 25`, [pb]),
      pool.query(`
        SELECT k."Cod_Comanda" AS comanda, k."Cliente_Cod" AS cod, cl."Cliente_Nome" AS nome,
               COALESCE(sum(k."Preco_Total"), 0) AS saldo, ${TXT_SEM_FUSO('max(k."Data_Lancamento")')} AS ultimo
        FROM public."P_BOAT_z_12_Comandas" k
        LEFT JOIN public."Cliente" cl ON cl."Codigo" = k."Cliente_Cod"
        WHERE k."Emb_Cod" = $1
        GROUP BY 1, 2, 3 ORDER BY max(k."Data_Lancamento") DESC`, [pb]),
      // Equipamentos (P_BOAT_2_Embarc_Check_list): retirado = tem Dt_exclusao (não é apagado)
      pool.query(`
        SELECT q."Código" AS id, q."Equipamento" AS item, q."Quant_Equip" AS qtd,
               ${LOC('q."Dt_inclusao"')} AS incluido, ${LOC('q."Dt_exclusao"')} AS retirado
        FROM public."P_BOAT_2_Embarc_Check_list" q
        WHERE q."Cod_Embarcacao" = $1
        ORDER BY (q."Dt_exclusao" IS NOT NULL), q."Dt_exclusao" DESC NULLS FIRST, q."Equipamento"`, [pb]),
      pool.query(`
        WITH mov AS (
          SELECT m."Cod_Atividade" AS cod, count(*) AS vezes, max(m."DT_atividade") AS d,
                 (array_agg(m."Paramentro_3_tab" ORDER BY m."DT_atividade" DESC))[1] AS resultado,
                 (array_agg(m."Obs_Atividade" ORDER BY m."DT_atividade" DESC))[1] AS obs
          FROM public."SM_26_Emb_Ativ_Movimento" m
          WHERE m."Cod_Atividade" IN (SELECT "Código" FROM public."SM_25_Emb_Ativ_Cadastradas" WHERE "Emb" = $1 AND "Data_Baixa_Cadastro" IS NULL)
          GROUP BY 1)
        SELECT a."Código" AS id, a."Nome_Atividade" AS nome, a."Nome_Complemento" AS complemento, a."Periodicidade_dias" AS periodicidade,
               ${LOC('mov.d')} AS ultima, COALESCE(mov.vezes, 0) AS vezes, mov.resultado, mov.obs,
               CASE WHEN mov.d IS NULL THEN NULL ELSE floor(extract(epoch FROM (${AGORA_LOCAL} - (mov.d AT TIME ZONE 'UTC'))) / 86400)::int END AS dias,
               (a."Periodicidade_dias" IS NOT NULL AND (mov.d IS NULL OR (mov.d AT TIME ZONE 'UTC') < ${AGORA_LOCAL} - make_interval(days => a."Periodicidade_dias"))) AS vencida
        FROM public."SM_25_Emb_Ativ_Cadastradas" a
        LEFT JOIN mov ON mov.cod = a."Código"
        WHERE a."Emb" = $1 AND a."Data_Baixa_Cadastro" IS NULL
        ORDER BY a."Nome_Atividade", a."Nome_Complemento" NULLS FIRST`, [pb]),
    ]);
    if (!emb.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Embarcação não encontrada' });
    const e = emb.rows[0];
    const agoraSP = (await pool.query(`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI') AS t`)).rows[0].t;
    const sa = saidas.rows.map((s) => ({ ...s, id: nEmb(s.id), cod: nEmb(s.cod), hm_saida: nEmb(s.hm_saida), hm_retorno: nEmb(s.hm_retorno) }));
    res.json({
      sucesso: true,
      agora: agoraSP,
      embarcacao: { ...e, pb: nEmb(e.pb), pes: nEmb(e.pes), ano: nEmb(e.ano), vlr_mensal: nEmb(e.vlr_mensal), dono_cod: nEmb(e.dono_cod) },
      autorizados: auts.rows.map((a) => ({ ...a, id: nEmb(a.id), cod: nEmb(a.cod), cota_pct: nEmb(a.cota_pct), vlr_mensal: nEmb(a.vlr_mensal) })),
      agendadas: sa.filter((s) => s.situacao === 'agendada' && s.agendamento >= agoraSP.slice(0, 10)).reverse(),
      na_agua: sa.filter((s) => s.situacao === 'na_agua'),
      ultimas: sa.filter((s) => s.situacao === 'voltou' || s.situacao === 'cancelada').slice(0, 15),
      comandas: cmds.rows.map((k) => ({ ...k, comanda: nEmb(k.comanda), cod: nEmb(k.cod), saldo: nEmb(k.saldo) })),
      equipamentos: equip.rows.map((q) => ({ ...q, id: nEmb(q.id), qtd: nEmb(q.qtd) })),
      atividades: ativs.rows.map((a) => ({ ...a, id: nEmb(a.id), periodicidade: nEmb(a.periodicidade), vezes: nEmb(a.vezes), dias: nEmb(a.dias) })),
    });
  } catch (err) {
    console.error('❌ Erro ao carregar a embarcação:', err);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar a embarcação' });
  }
});


// ============================================================
// ATUALIZAR CADASTRO DA EMBARCAÇÃO — V.2612010330 (igual à edição de clientes)
// PUT /api/embarcacoes/:pb/cadastro  { novo: {campo: valor}, original: {campo: valor da ficha} }
//   - recusa (409) se algum campo foi mudado por outra pessoa (Access) depois que a ficha foi aberta
//   - texto vazio grava NULL (como o Nz(..., Null) do formulário PB_01_Embarcacao do Access)
//   - registra no fim do Histórico: [data · quem] Cadastro alterado pelo site: campos
//   - Plano: todos que editam podem mudar (decisão do Ricardo, 30/11/2026). Número (PB) e proprietário não mudam por aqui.
// Cópia local: EMBARCACOES_LIBERAR_GRAVACAO=sim libera só esta rota no banco somente leitura.
// ============================================================
const EMBARCACOES_LIBERAR_GRAVACAO = String(process.env.EMBARCACOES_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const NIVEIS_EDICAO_EMB = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA', 'OPERADOR'];
const ADMINS_EMB = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA'];
export const TIPOS_EMB = ['LANCHA', 'MOTO AQUATICA', 'JET BOAT', 'CANOA', 'PONTOON', 'IATE', 'RIVER BOAT', 'OUTROS'];   // lista do Access + RIVER BOAT (já usado)
export const PLANOS_EMB = ['Plano_A', 'Plano_A_ctg', 'Plano_B', 'Eventual', 'Eventual_ctg', 'Cancelado'];
const CAMPOS_EMB = {
  nome: { col: 'Nome_Embar', rot: 'Nome', tipo: 'texto', max: 60, maiusc: true },
  tipo: { col: 'Tipo_Embar', rot: 'Tipo', tipo: 'lista', lista: TIPOS_EMB },
  marca: { col: 'Marca', rot: 'Marca', tipo: 'texto', max: 60, maiusc: true },
  modelo: { col: 'Modelo', rot: 'Modelo', tipo: 'texto', max: 60, maiusc: true },
  pes: { col: 'Pés', rot: 'Pés', tipo: 'num', min: 0, max: 200 },
  ano: { col: 'Ano', rot: 'Ano', tipo: 'ano' },
  cor: { col: 'Cor', rot: 'Cor', tipo: 'texto', max: 60, maiusc: true },
  motor: { col: 'Motor_nome', rot: 'Motor', tipo: 'texto', max: 80, maiusc: true },
  inscricao: { col: 'Num_Embarc', rot: 'Inscrição', tipo: 'texto', max: 40, maiusc: true },
  carreta: { col: 'Carreta', rot: 'Carreta', tipo: 'bool' },
  compartilhado: { col: 'Serv_Compartilhado', rot: 'Serviço compartilhado', tipo: 'bool' },
  valor_estimado: { col: 'Valor_estimado', rot: 'Valor estimado', tipo: 'texto', max: 30 },
  plano: { col: 'Plano_Contrato', rot: 'Plano', tipo: 'lista', lista: PLANOS_EMB },
  historico: { col: 'Historico', rot: 'Histórico', tipo: 'area', max: 4000 },
};
function normalizarEmb(k, v, atual) {
  const c = CAMPOS_EMB[k];
  if (c.tipo === 'bool') {
    if (typeof v !== 'boolean') return { erro: `${c.rot}: informe sim ou não.` };
    return { valor: v };
  }
  let s = String(v ?? '').replace(/\r\n/g, '\n');
  s = c.tipo === 'area' ? s.trim() : s.replace(/\s+/g, ' ').trim();
  if (s === '') return { valor: null };
  if (c.tipo === 'num' || c.tipo === 'ano') {
    const n = Number(s.replace(',', '.'));
    if (c.tipo === 'ano') {
      const anoMax = new Date().getFullYear() + 1;
      if (!Number.isInteger(n) || (n !== 0 && (n < 1950 || n > anoMax))) return { erro: `Ano inválido (use 4 dígitos, entre 1950 e ${anoMax}).` };
    } else if (!Number.isFinite(n) || n < c.min || n > c.max) return { erro: `${c.rot} inválido (entre ${c.min} e ${c.max}).` };
    return { valor: n };
  }
  if (c.tipo === 'lista') {
    if (c.maiusc !== false && k === 'tipo') s = s.toUpperCase();
    // aceita o valor que já estava gravado mesmo fora da lista (ex.: tipos antigos)
    if (!c.lista.includes(s) && s !== String(atual ?? '')) return { erro: `${c.rot}: escolha uma opção da lista.` };
    return { valor: s };
  }
  if (c.maiusc) s = s.toUpperCase();
  if (s.length > c.max) return { erro: `${c.rot}: máximo de ${c.max} caracteres.` };
  return { valor: s };
}
const normEmb = (x) => (x === null || x === undefined ? '' : typeof x === 'boolean' ? String(x) : typeof x === 'number' ? String(x) : String(x).trim());
const igualEmb = (a, b) => {
  const na = normEmb(a), nb = normEmb(b);
  if (na === nb) return true;
  if (na !== '' && nb !== '' && !Number.isNaN(Number(na)) && !Number.isNaN(Number(nb))) return Number(na) === Number(nb);
  if ((na === '' && nb === 'false') || (na === 'false' && nb === '')) return true;   // booleano vazio = não
  return false;
};

router.put('/:pb/cadastro', podeVerEmb, async (req, res) => {
  if (!pode(req.usuario, 'op.embarcacoes', 'alterar')) {
    return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não tem permissão para alterar embarcações.' });
  }
  const pb = Number(req.params.pb);
  if (!Number.isInteger(pb) || pb <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Número de embarcação inválido' });
  const novo = req.body?.novo || {}, original = req.body?.original || {};
  const campos = Object.keys(novo);
  if (!campos.length) return res.status(400).json({ sucesso: false, mensagem: 'Nada para alterar.' });
  for (const k of campos) {
    if (!CAMPOS_EMB[k]) return res.status(400).json({ sucesso: false, mensagem: `Campo não permitido: ${k}` });
    if (!(k in original)) return res.status(400).json({ sucesso: false, mensagem: `Falta o valor original de ${k}.` });
    if (CAMPOS_EMB[k].admin && !ADMINS_EMB.includes(req.usuario.nivel_acesso)) return res.status(403).json({ sucesso: false, mensagem: `Só administradores mudam o ${CAMPOS_EMB[k].rot.toLowerCase()}.` });
  }
  let client;
  try {
    client = await getClient();
    await client.query(EMBARCACOES_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
    const cols = Object.values(CAMPOS_EMB).map((c) => `"${c.col}"`).join(', ');
    const linhas = (await client.query(`SELECT "Código", ${cols} FROM public."P_BOAT_1_Embarcacao" WHERE "Num_PB" = $1 FOR UPDATE`, [pb])).rows;
    if (!linhas.length) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Embarcação não encontrada' }); }
    if (linhas.length > 1) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: `Há ${linhas.length} cadastros com o número ${pb}: corrija no Access.` }); }
    const atual = linhas[0];
    const valores = {};
    for (const k of campos) {
      const n = normalizarEmb(k, novo[k], atual[CAMPOS_EMB[k].col]);
      if (n.erro) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: n.erro, campo: k }); }
      valores[k] = n.valor;
    }
    const conflitos = campos.filter((k) => !igualEmb(atual[CAMPOS_EMB[k].col], original[k]));
    if (conflitos.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({
        sucesso: false,
        mensagem: `Nada foi gravado: ${conflitos.map((k) => CAMPOS_EMB[k].rot).join(', ')} foi alterado por outra pessoa (talvez no Access) depois que a ficha foi aberta. Abra a ficha de novo e confira.`,
      });
    }
    const mudou = campos.filter((k) => !igualEmb(atual[CAMPOS_EMB[k].col], valores[k]));
    if (!mudou.length) { await client.query('ROLLBACK'); return res.json({ sucesso: true, alterados: [] }); }

    const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();
    const registro = `[${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })} · ${quem}] Cadastro alterado pelo site: ${mudou.map((k) => CAMPOS_EMB[k].rot).join(', ')}`;
    const histBase = mudou.includes('historico') ? (valores.historico || '') : normEmb(atual.Historico);
    const params = [atual['Código']];
    const sets = mudou.filter((k) => k !== 'historico').map((k) => { params.push(valores[k]); return `"${CAMPOS_EMB[k].col}" = $${params.length}`; });
    params.push((histBase ? histBase + '\n' : '') + registro);
    sets.push(`"Historico" = $${params.length}`);
    await client.query(`UPDATE public."P_BOAT_1_Embarcacao" SET ${sets.join(', ')} WHERE "Código" = $1`, params);
    await client.query('COMMIT');
    console.log(`🚤 Embarcação ${pb} alterada por ${req.usuario.email}: ${mudou.join(', ')}`);
    res.json({ sucesso: true, alterados: mudou });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (erro.code === '25006') {
      return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar só o cadastro de embarcações, use EMBARCACOES_LIBERAR_GRAVACAO=sim no .env.' });
    }
    console.error('❌ Erro ao alterar embarcação:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao alterar a embarcação. Nada foi gravado.' });
  } finally {
    if (client) client.release();
  }
});


// ============================================================
// TROCAR O PROPRIETÁRIO DA EMBARCAÇÃO — V.2612020700 (item 9; Administradores e Operador; o número PB NÃO muda)
// POST /api/embarcacoes/:pb/trocar-dono
//   { novo: cod do cliente, dono_atual: cod que estava na ficha (ou null),
//     autorizados: [{ id: Código do P_BOAT_4_Autorizados, acao: 'manter' | 'desautorizar' | 'passar' }] }   (todos os ativos)
//   - Cod_Cliente da P_BOAT_1_Embarcacao = novo (como o "Cod_cliente_x" do PB_01_Embarcacao do Access)
//   - desautorizar: Dt_Desautorizacao = agora (igual ao botão do Access: NOW() AT TIME ZONE 'America/Sao_Paulo')
//   - passar (no máximo 1): desautoriza a linha e inclui o novo dono com a mesma cota (Cota_comp) e letra (Gropo_letra),
//     como o INSERT do P_BOAT_5_Autorizados_Autoriza
//   - recusa (409) se o dono ou os autorizados mudaram depois que a ficha foi aberta
//   - registra no fim do Histórico; mesma liberação de gravação do cadastro (EMBARCACOES_LIBERAR_GRAVACAO)
// Saídas, comandas, contas e abastecimentos antigos continuam no nome de quem era dono na época.
// ============================================================
const AGORA_LOCAL_SEM_FUSO = `(now() AT TIME ZONE 'America/Sao_Paulo')`;
router.post('/:pb/trocar-dono', podeVerEmb, async (req, res) => {
  if (!pode(req.usuario, 'op.embarcacoes.trocar_dono', 'sim')) {
    return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode trocar o proprietário.' });
  }
  const pb = Number(req.params.pb);
  const novo = Number(req.body?.novo);
  const da = req.body?.dono_atual;
  const donoAtual = da === null || da === undefined || da === '' ? null : Number(da);
  const acoes = Array.isArray(req.body?.autorizados) ? req.body.autorizados : [];
  if (!Number.isInteger(pb) || pb <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Número de embarcação inválido' });
  if (!Number.isInteger(novo) || novo <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Escolha o novo proprietário.' });
  if (novo === donoAtual) return res.status(400).json({ sucesso: false, mensagem: 'O novo proprietário é o mesmo de hoje.' });
  const mapa = new Map();
  for (const a of acoes) {
    const id = Number(a?.id);
    if (!Number.isInteger(id) || !['manter', 'desautorizar', 'passar'].includes(a?.acao)) return res.status(400).json({ sucesso: false, mensagem: 'Escolha o que fazer com cada autorizado.' });
    mapa.set(id, a.acao);
  }
  if ([...mapa.values()].filter((v) => v === 'passar').length > 1) return res.status(400).json({ sucesso: false, mensagem: 'Só uma cota pode passar para o novo proprietário.' });
  let client;
  try {
    client = await getClient();
    await client.query(EMBARCACOES_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
    const linhas = (await client.query(`SELECT "Código", "Cod_Cliente", "Historico" FROM public."P_BOAT_1_Embarcacao" WHERE "Num_PB" = $1 FOR UPDATE`, [pb])).rows;
    if (!linhas.length) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Embarcação não encontrada' }); }
    if (linhas.length > 1) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: `Há ${linhas.length} cadastros com o número ${pb}: corrija no Access.` }); }
    const e = linhas[0];
    const atual = e.Cod_Cliente === null ? null : Number(e.Cod_Cliente);
    if (atual !== donoAtual) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Nada foi gravado: o proprietário foi alterado por outra pessoa (talvez no Access) depois que a ficha foi aberta. Abra a ficha de novo.' }); }
    const cli = (await client.query(`SELECT "Codigo", "Cliente_Nome" FROM public."Cliente" WHERE "Codigo" = ANY($1::int[])`, [[novo, atual ?? 0]])).rows;
    const nomeDe = (c) => cli.find((x) => Number(x.Codigo) === c)?.Cliente_Nome || '?';
    if (!cli.some((x) => Number(x.Codigo) === novo)) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: `Cliente ${novo} não encontrado.` }); }
    const auts = (await client.query(`
      SELECT a."Código" AS id, a."Cod_Pessoa" AS cod, a."Cota_comp" AS cota_pct, a."Gropo_letra" AS letra, c."Cliente_Nome" AS nome
      FROM public."P_BOAT_4_Autorizados" a LEFT JOIN public."Cliente" c ON c."Codigo" = a."Cod_Pessoa"
      WHERE a."Cod_Embarcacao" = $1 AND ${AUT_ATIVO} FOR UPDATE OF a`, [pb])).rows;
    const ids = auts.map((a) => Number(a.id));
    if (ids.length !== mapa.size || ids.some((id) => !mapa.has(id))) {
      await client.query('ROLLBACK');
      return res.status(409).json({ sucesso: false, mensagem: 'Nada foi gravado: os autorizados desta embarcação mudaram depois que a ficha foi aberta. Abra a ficha de novo.' });
    }
    const passa = auts.find((a) => mapa.get(Number(a.id)) === 'passar');
    if (passa && auts.some((a) => Number(a.cod) === novo && mapa.get(Number(a.id)) === 'manter')) {
      await client.query('ROLLBACK');
      return res.status(400).json({ sucesso: false, mensagem: 'O novo proprietário já é autorizado nesta embarcação: não dá para passar outra cota para ele.' });
    }
    const feitos = [];
    for (const a of auts) {
      const acao = mapa.get(Number(a.id));
      if (acao === 'manter') continue;
      await client.query(`UPDATE public."P_BOAT_4_Autorizados" SET "Dt_Desautorizacao" = ${AGORA_LOCAL_SEM_FUSO} WHERE "Código" = $1 AND "Dt_Desautorizacao" IS NULL`, [a.id]);
      if (acao === 'passar') {
        await client.query(`INSERT INTO public."P_BOAT_4_Autorizados" ("Cod_Embarcacao", "Cod_Pessoa", "Cota_comp", "Gropo_letra", "Dt_Autorizacao")
                            VALUES ($1, $2, $3, $4, ${AGORA_LOCAL_SEM_FUSO})`, [pb, novo, a.cota_pct, a.letra]);
        feitos.push(`cota ${a.letra || '?'} passou de ${a.nome || a.cod} para ${nomeDe(novo)}`);
      } else feitos.push(`${a.nome || a.cod} (${a.letra || 'sem cota'}) desautorizado`);
    }
    const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();
    const quando = new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' });
    const registro = `[${quando} · ${quem}] Proprietário trocado pelo site: ${atual ? `${nomeDe(atual)} (${atual})` : 'nenhum'} → ${nomeDe(novo)} (${novo})`
      + (feitos.length ? `; autorizados: ${feitos.join('; ')}` : '; autorizados mantidos');
    const hist = String(e.Historico ?? '').trim();
    await client.query(`UPDATE public."P_BOAT_1_Embarcacao" SET "Cod_Cliente" = $2, "Historico" = $3 WHERE "Código" = $1`, [e['Código'], novo, (hist ? hist + '\n' : '') + registro]);
    await client.query('COMMIT');
    console.log(`🚤 Embarcação ${pb}: proprietário ${atual} → ${novo} por ${req.usuario.email}`);
    res.json({ sucesso: true, registro });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (erro.code === '25006') {
      return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use EMBARCACOES_LIBERAR_GRAVACAO=sim no .env.' });
    }
    console.error('❌ Erro ao trocar o proprietário:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao trocar o proprietário. Nada foi gravado.' });
  } finally {
    if (client) client.release();
  }
});


// ============================================================
// ➕ NOVA EMBARCAÇÃO — V.2612021000 (mesma regra do botão SALVAR do formulário PB_01_Embarcacao do Access)
// GET  /api/embarcacoes/nova/opcoes  -> próximo número (PB) e lista de Hora Motor
// POST /api/embarcacoes/nova  { dono, nome, tipo, inscricao, marca, modelo, cor, motor, plano,
//                               pes, ano, carreta, valor_estimado, hora_motor, historico,
//                               simular?: true, confirmar_duplicada?: true }
//   - Num_PB = maior Num_PB + 1 (DMax + 1 do Access); repete se outro cadastro pegou o mesmo número ao mesmo tempo
//   - obrigatórios com pelo menos 3 caracteres, como o ValidarCamposObrigatorios do Access:
//     proprietário, plano, inscrição (Nº embarcação), tipo, nome, cor, marca, modelo e motor  ("S/N" vale)
//   - Dt_cadastro = data de hoje (Date do Access: meia-noite local gravada como se fosse UTC)
//   - Vinculo_Hora_Motor = 0 (Sem Hora Motor) se não escolher; id_grupo = 1
//   - inscrição já usada numa embarcação não cancelada: pede confirmação (409, duplicada)
//   - simular: confere tudo e devolve o número que seria gerado, SEM gravar nada
//   - registra no Histórico: [data · quem] Embarcação cadastrada pelo site
//   - NÃO inclui autorizados/cotas (no Access também é um passo separado)
// Acesso: menu Embarcações (Alterar) + ação especial "op.embarcacoes.nova". Mesma liberação local do cadastro.
// ============================================================
const OBRIG_NOVA_EMB = ['nome', 'tipo', 'inscricao', 'marca', 'modelo', 'cor', 'motor', 'plano'];
const CAMPOS_NOVA_EMB = [...OBRIG_NOVA_EMB, 'pes', 'ano', 'carreta', 'valor_estimado', 'historico'];
const podeNovaEmb = (req, res, next) => {
  if (pode(req.usuario, 'op.embarcacoes', 'alterar') && pode(req.usuario, 'op.embarcacoes.nova', 'sim')) return next();
  return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode cadastrar embarcações.' });
};
const proximoPB = async (db) => Number((await db.query(`SELECT COALESCE(max("Num_PB"), 0) + 1 AS n FROM public."P_BOAT_1_Embarcacao"`)).rows[0].n);

router.get('/nova/opcoes', podeVerEmb, podeNovaEmb, async (req, res) => {
  try {
    const [pb, hm] = await Promise.all([
      proximoPB(pool),
      pool.query(`SELECT "Cod_Hora_Motor" AS cod, "Desc_Hora_Moror" AS nome FROM public."Hora_Motor_Valor_Atual" ORDER BY "Cod_Hora_Motor"`),
    ]);
    res.json({ sucesso: true, proximo_pb: pb, hora_motor: hm.rows.map((h) => ({ cod: Number(h.cod), nome: h.nome })), tipos: TIPOS_EMB, planos: PLANOS_EMB });
  } catch (err) {
    console.error('❌ Erro ao preparar nova embarcação:', err);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao preparar o cadastro' });
  }
});

router.post('/nova', podeVerEmb, podeNovaEmb, async (req, res) => {
  const b = req.body || {};
  const simular = b.simular === true;
  // 1) conferir os campos (mesma normalização da edição: maiúsculas, espaços, listas)
  const valores = {};
  for (const k of CAMPOS_NOVA_EMB) {
    let v = b[k];
    if (CAMPOS_EMB[k].tipo === 'bool') v = v === true;
    const n = normalizarEmb(k, v, null);
    if (n.erro) return res.status(400).json({ sucesso: false, mensagem: n.erro, campo: k });
    valores[k] = n.valor;
  }
  const faltam = OBRIG_NOVA_EMB.filter((k) => String(valores[k] ?? '').trim().length < 3);
  const dono = Number(b.dono);
  if (!Number.isInteger(dono) || dono <= 0) faltam.unshift('dono');
  if (faltam.length) {
    const rot = (k) => (k === 'dono' ? 'Proprietário' : CAMPOS_EMB[k].rot);
    return res.status(400).json({ sucesso: false, mensagem: `Preencha com pelo menos 3 caracteres: ${faltam.map(rot).join(', ')}.`, campo: faltam[0] });
  }
  const horaMotor = b.hora_motor === undefined || b.hora_motor === null || b.hora_motor === '' ? 0 : Number(b.hora_motor);
  if (!Number.isInteger(horaMotor)) return res.status(400).json({ sucesso: false, mensagem: 'Hora Motor inválida.', campo: 'hora_motor' });

  let client;
  try {
    // 2) conferências no banco (só leitura)
    const [cli, hm, dup] = await Promise.all([
      pool.query(`SELECT "Codigo" AS cod, "Cliente_Nome" AS nome FROM public."Cliente" WHERE "Codigo" = $1`, [dono]),
      pool.query(`SELECT 1 FROM public."Hora_Motor_Valor_Atual" WHERE "Cod_Hora_Motor" = $1`, [horaMotor]),
      valores.inscricao && valores.inscricao !== 'S/N'
        ? pool.query(`SELECT "Num_PB" AS pb, "Nome_Embar" AS nome, "Plano_Contrato" AS plano FROM public."P_BOAT_1_Embarcacao"
                      WHERE upper(trim("Num_Embarc")) = $1 AND "Plano_Contrato" IS DISTINCT FROM 'Cancelado' ORDER BY "Num_PB"`, [valores.inscricao])
        : Promise.resolve({ rows: [] }),
    ]);
    if (!cli.rows.length) return res.status(400).json({ sucesso: false, mensagem: `Cliente ${dono} não encontrado.`, campo: 'dono' });
    if (!hm.rows.length) return res.status(400).json({ sucesso: false, mensagem: 'Hora Motor inválida.', campo: 'hora_motor' });
    if (dup.rows.length && b.confirmar_duplicada !== true) {
      return res.status(409).json({
        sucesso: false, duplicada: dup.rows.map((x) => ({ pb: Number(x.pb), nome: x.nome, plano: x.plano })),
        mensagem: `A inscrição ${valores.inscricao} já está na embarcação ${dup.rows.map((x) => `${Number(x.pb)} (${x.nome || 'sem nome'})`).join(', ')}.`,
      });
    }
    if (simular) {
      return res.json({ sucesso: true, simulado: true, pb: await proximoPB(pool), dono: { cod: dono, nome: cli.rows[0].nome }, valores, hora_motor: horaMotor });
    }

    // 3) gravar (número = maior + 1; se outro cadastro pegou o mesmo número, tenta de novo)
    const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();
    const registro = `[${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })} · ${quem}] Embarcação cadastrada pelo site`;
    const historico = (valores.historico ? valores.historico + '\n' : '') + registro;
    client = await getClient();
    let pb = null, codigo = null;
    for (let tentativa = 1; tentativa <= 3 && pb === null; tentativa++) {
      await client.query(EMBARCACOES_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
      try {
        const n = await proximoPB(client);
        const r = await client.query(`
          INSERT INTO public."P_BOAT_1_Embarcacao"
            ("Num_PB", "Cod_Cliente", "Num_Embarc", "Tipo_Embar", "Nome_Embar", "Cor", "Ano", "Marca", "Modelo", "Pés", "Motor_nome",
             "Carreta", "Valor_estimado", "Plano_Contrato", "Vinculo_Hora_Motor", "Historico", "Dt_cadastro", id_grupo)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
                  (((now() AT TIME ZONE 'America/Sao_Paulo')::date)::timestamp AT TIME ZONE 'UTC'), $17)
          RETURNING "Código"`,
          [n, dono, valores.inscricao, valores.tipo, valores.nome, valores.cor, valores.ano, valores.marca, valores.modelo, valores.pes, valores.motor,
           valores.carreta === true, valores.valor_estimado, valores.plano, horaMotor, historico, GRUPO_DONO_EMB]);
        await client.query('COMMIT');
        pb = n; codigo = r.rows[0]['Código'];
      } catch (e) {
        await client.query('ROLLBACK').catch(() => {});
        if (e.code === '23505' && tentativa < 3) continue;   // número repetido: outro cadastro ao mesmo tempo
        throw e;
      }
    }
    console.log(`🚤 Nova embarcação ${pb} (código ${codigo}) cadastrada por ${req.usuario.email}`);
    res.json({ sucesso: true, pb, codigo });
  } catch (erro) {
    if (erro.code === '25006') {
      return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use EMBARCACOES_LIBERAR_GRAVACAO=sim no .env.' });
    }
    console.error('❌ Erro ao cadastrar embarcação:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao cadastrar a embarcação. Nada foi gravado.' });
  } finally {
    if (client) client.release();
  }
});


// ============================================================
// EQUIPAMENTOS DA EMBARCAÇÃO — V.2612010500 (igual às consultas do Access 10-06-Chek_List_Inc / 10-07-Chek_List_Excl)
//   incluir:    INSERT (Cod_Embarcacao, Equipamento, Quant_Equip, Dt_inclusao = agora) — o "Código" vem da sequência do banco
//   retirar:    UPDATE Dt_exclusao = agora (nada é apagado)
//   quantidade: retira a linha e inclui outra com a nova quantidade (mesmo jeito do histórico que já existe)
// Hora: o Access grava a hora local como se fosse UTC; aqui também.
// Gravação na cópia local: flag PRÓPRIA (EQUIPAMENTOS_LIBERAR_GRAVACAO=sim), separada da do cadastro.
// ============================================================
const EQUIPAMENTOS_LIBERAR_GRAVACAO = String(process.env.EQUIPAMENTOS_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const AGORA_ACCESS = `((now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'UTC')`;
const nomeEquip = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
const qtdEquip = (v) => { const n = Number(String(v ?? '').trim().replace(',', '.')); return Number.isInteger(n) && n >= 1 && n <= 999 ? n : null; };
const podeEditarEmb = (req, res, next) => {
  if (pode(req.usuario, 'op.embarcacoes', 'alterar')) return next();
  return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não tem permissão para alterar embarcações.' });
};
function erroEquip(res, erro, oque) {
  if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar os equipamentos, use EQUIPAMENTOS_LIBERAR_GRAVACAO=sim no .env.' });
  console.error(`❌ Erro ao ${oque}:`, erro);
  return res.status(500).json({ sucesso: false, mensagem: `Erro ao ${oque}. Nada foi gravado.` });
}
async function inicioEquip(pb) {
  const client = await getClient();
  await client.query(EQUIPAMENTOS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
  // um ajuste de equipamento por vez em cada embarcação
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_equip_' || $1))`, [String(pb)]);
  return client;
}

// Sugestões de nomes (os mais usados), para padronizar a digitação
// GET /api/embarcacoes/equipamentos/nomes
router.get('/equipamentos/nomes', podeVerEmb, async (req, res) => {
  try {
    const r = await pool.query(`
      SELECT upper(trim("Equipamento")) AS nome, count(*) AS n FROM public."P_BOAT_2_Embarc_Check_list"
      WHERE COALESCE(trim("Equipamento"), '') <> '' GROUP BY 1 HAVING count(*) >= 2 ORDER BY 2 DESC, 1 LIMIT 150`);
    res.json({ sucesso: true, nomes: r.rows.map((x) => x.nome) });
  } catch (err) {
    console.error('❌ Erro ao listar nomes de equipamentos:', err);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os equipamentos' });
  }
});

// POST /api/embarcacoes/:pb/equipamentos  { item, qtd }
router.post('/:pb/equipamentos', podeVerEmb, podeEditarEmb, async (req, res) => {
  const pb = Number(req.params.pb);
  const item = nomeEquip(req.body?.item);
  const qtd = qtdEquip(req.body?.qtd);
  if (!Number.isInteger(pb) || pb <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Número de embarcação inválido' });
  if (item.length < 2 || item.length > 60) return res.status(400).json({ sucesso: false, mensagem: 'Informe o nome do equipamento (de 2 a 60 letras).' });
  if (qtd === null) return res.status(400).json({ sucesso: false, mensagem: 'Quantidade inválida: use um número inteiro de 1 a 999.' });
  let client;
  try {
    client = await inicioEquip(pb);
    const e = (await client.query(`SELECT 1 FROM public."P_BOAT_1_Embarcacao" WHERE "Num_PB" = $1`, [pb])).rowCount;
    if (!e) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Embarcação não encontrada' }); }
    const dup = (await client.query(`
      SELECT "Quant_Equip" AS qtd FROM public."P_BOAT_2_Embarc_Check_list"
      WHERE "Cod_Embarcacao" = $1 AND "Dt_exclusao" IS NULL AND upper(trim("Equipamento")) = $2 LIMIT 1`, [pb, item])).rows[0];
    if (dup) {
      await client.query('ROLLBACK');
      return res.status(409).json({ sucesso: false, mensagem: `Já tem ${item} a bordo (quantidade ${dup.qtd ?? '?'}). Para mudar, use "Quantidade" na linha dele.` });
    }
    const r = await client.query(`
      INSERT INTO public."P_BOAT_2_Embarc_Check_list" ("Cod_Embarcacao", "Equipamento", "Quant_Equip", "Dt_inclusao")
      VALUES ($1, $2, $3, ${AGORA_ACCESS}) RETURNING "Código"`, [pb, item, qtd]);
    await client.query('COMMIT');
    console.log(`🧰 Embarcação ${pb}: incluído ${qtd} × ${item} (#${r.rows[0]['Código']}) — ${req.usuario.email}`);
    res.status(201).json({ sucesso: true, id: nEmb(r.rows[0]['Código']) });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroEquip(res, erro, 'incluir o equipamento');
  } finally { if (client) client.release(); }
});

// POST /api/embarcacoes/:pb/equipamentos/:id/retirar
router.post('/:pb/equipamentos/:id/retirar', podeVerEmb, podeEditarEmb, async (req, res) => {
  const pb = Number(req.params.pb), id = Number(req.params.id);
  if (!Number.isInteger(pb) || !Number.isInteger(id)) return res.status(400).json({ sucesso: false, mensagem: 'Equipamento inválido' });
  let client;
  try {
    client = await inicioEquip(pb);
    const r = await client.query(`
      UPDATE public."P_BOAT_2_Embarc_Check_list" SET "Dt_exclusao" = ${AGORA_ACCESS}
      WHERE "Código" = $1 AND "Cod_Embarcacao" = $2 AND "Dt_exclusao" IS NULL
      RETURNING "Equipamento", "Quant_Equip"`, [id, pb]);
    if (!r.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Este equipamento já foi retirado (talvez no Access). Atualize a tela.' }); }
    await client.query('COMMIT');
    console.log(`🧰 Embarcação ${pb}: retirado ${r.rows[0].Quant_Equip} × ${r.rows[0].Equipamento} (#${id}) — ${req.usuario.email}`);
    res.json({ sucesso: true });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroEquip(res, erro, 'retirar o equipamento');
  } finally { if (client) client.release(); }
});

// POST /api/embarcacoes/:pb/equipamentos/:id/quantidade  { qtd, qtd_vista }
router.post('/:pb/equipamentos/:id/quantidade', podeVerEmb, podeEditarEmb, async (req, res) => {
  const pb = Number(req.params.pb), id = Number(req.params.id);
  const qtd = qtdEquip(req.body?.qtd);
  if (!Number.isInteger(pb) || !Number.isInteger(id)) return res.status(400).json({ sucesso: false, mensagem: 'Equipamento inválido' });
  if (qtd === null) return res.status(400).json({ sucesso: false, mensagem: 'Quantidade inválida: use um número inteiro de 1 a 999.' });
  let client;
  try {
    client = await inicioEquip(pb);
    const atual = (await client.query(`
      SELECT "Equipamento" AS item, "Quant_Equip" AS qtd FROM public."P_BOAT_2_Embarc_Check_list"
      WHERE "Código" = $1 AND "Cod_Embarcacao" = $2 AND "Dt_exclusao" IS NULL FOR UPDATE`, [id, pb])).rows[0];
    if (!atual) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Este equipamento já foi retirado (talvez no Access). Atualize a tela.' }); }
    if (String(atual.qtd ?? '') !== String(req.body?.qtd_vista ?? '')) {
      await client.query('ROLLBACK');
      return res.status(409).json({ sucesso: false, mensagem: `Nada foi gravado: a quantidade mudou para ${atual.qtd ?? '?'} depois que a tela foi aberta. Atualize e confira.` });
    }
    if (Number(atual.qtd) === qtd) { await client.query('ROLLBACK'); return res.json({ sucesso: true, igual: true }); }
    await client.query(`UPDATE public."P_BOAT_2_Embarc_Check_list" SET "Dt_exclusao" = ${AGORA_ACCESS} WHERE "Código" = $1`, [id]);
    const r = await client.query(`
      INSERT INTO public."P_BOAT_2_Embarc_Check_list" ("Cod_Embarcacao", "Equipamento", "Quant_Equip", "Dt_inclusao")
      VALUES ($1, $2, $3, ${AGORA_ACCESS}) RETURNING "Código"`, [pb, atual.item, qtd]);
    await client.query('COMMIT');
    console.log(`🧰 Embarcação ${pb}: ${atual.item} ${atual.qtd} → ${qtd} (#${id} → #${r.rows[0]['Código']}) — ${req.usuario.email}`);
    res.json({ sucesso: true, id: nEmb(r.rows[0]['Código']) });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroEquip(res, erro, 'mudar a quantidade');
  } finally { if (client) client.release(); }
});


// ============================================================
// ATIVIDADES DA EMBARCAÇÃO — V.2612010600 (igual às consultas do Access)
//   registrar feita:  INSERT SM_26_Emb_Ativ_Movimento (Cod_Atividade, Obs_Atividade, Paramentro_1/2/3, DT_atividade = agora)
//                     (Access: SM_42_Ativ_Chek_Atv_Inc "Fecha_OS" e SM_32 "Emb_Saida"; aqui Obs = "Site")
//                     Paramentro_1 / _2 = medidas (ex.: bateria 13 V / 98 %, combustível 30 %); Paramentro_3 = resultado ("ok", "BAIXO"…)
//   incluir no cadastro: INSERT SM_25_Emb_Ativ_Cadastradas com Código = maior + 1 (SM_28_Emb_Ativ_Inc), nome do catálogo SM_24
//   baixar do cadastro:  UPDATE Data_Baixa_Cadastro = agora (SM_29_Emb_Ativ_Excl) — nada é apagado
// Hora: local gravada como UTC (igual ao Now() do Access). Cópia local: ATIVIDADES_LIBERAR_GRAVACAO=sim.
// ============================================================
const ATIVIDADES_LIBERAR_GRAVACAO = String(process.env.ATIVIDADES_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const OBS_SITE = 'Site';
// Medidas do checklist — V.2612021230: aceita até 2 casas com vírgula (ex.: 12,65).
// A coluna da medida é inteira (não se mexe na tabela): grava o valor arredondado e, se tiver decimal,
// acrescenta o valor exato no texto do Resultado (como já se fazia à mão no Access: "12,77v 100%").
const medidaOuNulo = (v, max) => {
  const s = String(v ?? '').trim();
  if (s === '') return { ok: true, v: null, txt: '' };
  if (!/^\d{1,4}([.,]\d{1,2})?$/.test(s)) return { ok: false };
  const x = Number(s.replace(',', '.'));
  if (!(x >= 0 && x <= max)) return { ok: false };
  return { ok: true, v: Math.round(x), dec: !Number.isInteger(x), txt: String(x).replace('.', ',') };
};
function medidasChecklist(p1in, p2in, resultado) {
  const p1 = medidaOuNulo(p1in, 9999), p2 = medidaOuNulo(p2in, 9999);
  if (!p1.ok || !p2.ok) return { ok: false };
  let res = resultado;
  if (p1.dec || p2.dec) res = `${resultado ? resultado + ' · ' : ''}med. ${p1.txt || '-'} / ${p2.txt || '-'}`;
  return { ok: true, p1: p1.v, p2: p2.v, resultado: res };
}
const intOuNulo = (v, max) => {
  if (v === null || v === undefined || String(v).trim() === '') return { ok: true, v: null };
  const n = Number(String(v).trim().replace(',', '.'));
  return Number.isInteger(n) && n >= 0 && n <= max ? { ok: true, v: n } : { ok: false };
};
function erroAtiv(res, erro, oque) {
  if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar as atividades, use ATIVIDADES_LIBERAR_GRAVACAO=sim no .env.' });
  console.error(`❌ Erro ao ${oque}:`, erro);
  return res.status(500).json({ sucesso: false, mensagem: `Erro ao ${oque}. Nada foi gravado.` });
}
async function inicioAtiv(chave) {
  const client = await getClient();
  await client.query(ATIVIDADES_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
  await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [chave]);
  return client;
}

// GET /api/embarcacoes/atividades/catalogo — nomes do catálogo SM_24 (o mesmo da lista do Access)
router.get('/atividades/catalogo', podeVerEmb, async (req, res) => {
  try {
    const r = await pool.query(`SELECT DISTINCT ON ("Nome_Atividade") "Nome_Atividade" AS nome, COALESCE("Ativo", true) AS ativo
                                FROM public."SM_24_Emb_Atividades" WHERE COALESCE(trim("Nome_Atividade"), '') <> '' ORDER BY "Nome_Atividade", "Código"`);
    res.json({ sucesso: true, catalogo: r.rows });
  } catch (err) {
    console.error('❌ Erro ao listar o catálogo de atividades:', err);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar o catálogo' });
  }
});

// POST /api/embarcacoes/:pb/atividades/registrar  { itens: [{ id, resultado, p1, p2 }] }
router.post('/:pb/atividades/registrar', podeVerEmb, podeEditarEmb, async (req, res) => {
  const pb = Number(req.params.pb);
  const itens = Array.isArray(req.body?.itens) ? req.body.itens : [];
  if (!Number.isInteger(pb) || pb <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Número de embarcação inválido' });
  if (!itens.length) return res.status(400).json({ sucesso: false, mensagem: 'Marque pelo menos uma atividade feita.' });
  if (itens.length > 80) return res.status(400).json({ sucesso: false, mensagem: 'Atividades demais de uma vez.' });
  const linhas = [];
  const vistos = new Set();
  for (const it of itens) {
    const id = Number(it?.id);
    if (!Number.isInteger(id) || id <= 0 || vistos.has(id)) return res.status(400).json({ sucesso: false, mensagem: 'Lista de atividades inválida.' });
    vistos.add(id);
    const resultado = String(it?.resultado ?? '').replace(/\s+/g, ' ').trim();
    if (resultado.length > 60) return res.status(400).json({ sucesso: false, mensagem: 'Resultado muito longo (máx. 60 caracteres).' });
    const m = medidasChecklist(it?.p1, it?.p2, resultado);
    if (!m.ok) return res.status(400).json({ sucesso: false, mensagem: 'Medidas: use números de 0 a 9999, com até 2 casas depois da vírgula (ou deixe em branco).' });
    linhas.push({ id, resultado: m.resultado || null, p1: m.p1, p2: m.p2 });
  }
  let client;
  try {
    client = await inicioAtiv('summermax_ativ_' + pb);
    const ativas = new Set((await client.query(`
      SELECT "Código" AS id FROM public."SM_25_Emb_Ativ_Cadastradas" WHERE "Emb" = $1 AND "Data_Baixa_Cadastro" IS NULL`, [pb])).rows.map((r) => Number(r.id)));
    const fora = linhas.filter((l) => !ativas.has(l.id));
    if (fora.length) {
      await client.query('ROLLBACK');
      return res.status(409).json({ sucesso: false, mensagem: 'Nada foi gravado: alguma atividade marcada não está mais no cadastro desta embarcação (talvez baixada no Access). Atualize a tela.' });
    }
    for (const l of linhas) {
      await client.query(`
        INSERT INTO public."SM_26_Emb_Ativ_Movimento" ("Cod_Atividade", "Obs_Atividade", "Paramentro_1_tab", "Paramentro_2_tab", "Paramentro_3_tab", "DT_atividade")
        VALUES ($1, $2, $3, $4, $5, ${AGORA_ACCESS})`, [l.id, OBS_SITE, l.p1, l.p2, l.resultado]);
    }
    await client.query('COMMIT');
    console.log(`🔧 Embarcação ${pb}: ${linhas.length} atividade(s) registrada(s) — ${req.usuario.email}`);
    res.status(201).json({ sucesso: true, registradas: linhas.length });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroAtiv(res, erro, 'registrar as atividades');
  } finally { if (client) client.release(); }
});

// POST /api/embarcacoes/:pb/atividades  { nome, complemento, periodicidade }
router.post('/:pb/atividades', podeVerEmb, podeEditarEmb, async (req, res) => {
  const pb = Number(req.params.pb);
  const nome = String(req.body?.nome ?? '').trim();
  const complemento = String(req.body?.complemento ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
  const per = Number(req.body?.periodicidade);
  if (!Number.isInteger(pb) || pb <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Número de embarcação inválido' });
  if (!nome) return res.status(400).json({ sucesso: false, mensagem: 'Escolha a atividade.' });
  if (complemento.length > 40) return res.status(400).json({ sucesso: false, mensagem: 'Complemento muito longo (máx. 40 caracteres).' });
  if (!Number.isInteger(per) || per < 1 || per > 365) return res.status(400).json({ sucesso: false, mensagem: 'Periodicidade: de 1 a 365 dias.' });
  let client;
  try {
    // Código = maior + 1 (como o Access): uma inclusão por vez no banco todo
    client = await inicioAtiv('summermax_sm25_codigo');
    const cat = (await client.query(`SELECT 1 FROM public."SM_24_Emb_Atividades" WHERE "Nome_Atividade" = $1`, [nome])).rowCount;
    if (!cat) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Atividade fora do catálogo.' }); }
    const e = (await client.query(`SELECT 1 FROM public."P_BOAT_1_Embarcacao" WHERE "Num_PB" = $1`, [pb])).rowCount;
    if (!e) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Embarcação não encontrada' }); }
    const dup = (await client.query(`
      SELECT 1 FROM public."SM_25_Emb_Ativ_Cadastradas"
      WHERE "Emb" = $1 AND "Data_Baixa_Cadastro" IS NULL AND "Nome_Atividade" = $2 AND upper(COALESCE(trim("Nome_Complemento"), '')) = $3`, [pb, nome, complemento])).rowCount;
    if (dup) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: `Esta embarcação já tem ${nome}${complemento ? ' ' + complemento : ''}.` }); }
    const cod = Number((await client.query(`SELECT COALESCE(max("Código"), 0) + 1 AS c FROM public."SM_25_Emb_Ativ_Cadastradas"`)).rows[0].c);
    await client.query(`
      INSERT INTO public."SM_25_Emb_Ativ_Cadastradas" ("Código", "Emb", "Nome_Atividade", "Nome_Complemento", "Periodicidade_dias", "Data_Cadastro")
      VALUES ($1, $2, $3, $4, $5, ${AGORA_ACCESS})`, [cod, pb, nome, complemento || null, per]);
    await client.query('COMMIT');
    console.log(`🔧 Embarcação ${pb}: atividade incluída ${nome} ${complemento} a cada ${per} dias (#${cod}) — ${req.usuario.email}`);
    res.status(201).json({ sucesso: true, id: cod });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroAtiv(res, erro, 'incluir a atividade');
  } finally { if (client) client.release(); }
});

// POST /api/embarcacoes/:pb/atividades/:id/baixar
router.post('/:pb/atividades/:id/baixar', podeVerEmb, podeEditarEmb, async (req, res) => {
  const pb = Number(req.params.pb), id = Number(req.params.id);
  if (!Number.isInteger(pb) || !Number.isInteger(id)) return res.status(400).json({ sucesso: false, mensagem: 'Atividade inválida' });
  let client;
  try {
    client = await inicioAtiv('summermax_ativ_' + pb);
    const r = await client.query(`
      UPDATE public."SM_25_Emb_Ativ_Cadastradas" SET "Data_Baixa_Cadastro" = ${AGORA_ACCESS}
      WHERE "Código" = $1 AND "Emb" = $2 AND "Data_Baixa_Cadastro" IS NULL RETURNING "Nome_Atividade", "Nome_Complemento"`, [id, pb]);
    if (!r.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Esta atividade já foi baixada (talvez no Access). Atualize a tela.' }); }
    await client.query('COMMIT');
    console.log(`🔧 Embarcação ${pb}: atividade baixada ${r.rows[0].Nome_Atividade} ${r.rows[0].Nome_Complemento || ''} (#${id}) — ${req.usuario.email}`);
    res.json({ sucesso: true });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroAtiv(res, erro, 'baixar a atividade');
  } finally { if (client) client.release(); }
});

export default router;

// V.2606181626
