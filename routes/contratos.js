// ============================================================
// ROTAS DE CONTRATOS — V.2612090621
//
// Tela: /contratos.html — menu "Financeiro → 📜 Contratos".
//
// Por que esta tela existe: a nota fiscal não pode nascer do recebimento.
// A cessão de uso das cotas da ALLMAX (R$ 209 mil por cotista) não existe em
// conta nenhuma — em "Contas_Receber" só estão as mensalidades de ~R$ 500.
// Quem sabe o que foi vendido é o CONTRATO; quem diz em que mês aquilo vira
// fato gerador é a COMPETÊNCIA. A conta só diz quando entra o dinheiro.
//
// Gravar contrato e competências é UMA transação: ou o contrato nasce com o
// calendário fiscal inteiro, ou não nasce.
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { autenticar } from '../middlewares/auth.js';
import {
  gerarCompetencias, prazoEfetivo, validarContrato, percentualDaCota,
  LIMITES_CONTRATO, arredondar, aData, paraISO,
} from '../shared/contratos-core.js';

const router = express.Router();

const STATUS = ['RASCUNHO', 'ATIVO', 'QUITADO', 'RESCINDIDO', 'CANCELADO'];
const vazioParaNulo = (v) => (v === '' || v === undefined ? null : v);
const inteiro = (v) => {
  const n = Number(v);
  return v === '' || v === null || v === undefined || !Number.isFinite(n) ? null : Math.trunc(n);
};
const decimal = (v) => {
  if (v === '' || v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).trim().replace(/\s|R\$/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

const agoraBR = () => new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' });

// ============================================================
// OPÇÕES DA TELA
// GET /api/contratos/opcoes
// ============================================================
router.get('/opcoes', autenticar, async (req, res) => {
  try {
    const [empresas, naturezas, embarcacoes] = await Promise.all([
      pool.query(`
        SELECT id_empresa, nome, cnpj, end_municipio, end_uf, regime_tributario
        FROM public.mae_empresa WHERE ativo IS TRUE ORDER BY nome
      `),
      pool.query(`
        SELECT id_natureza, codigo, nome, documento, item_lista_servico, cod_tributacao_municipio,
               cod_nacional, iss_incide, local_incidencia, regra_competencia, obrigatorio_desde,
               exige_inscricao_estadual, base_calculo, percentual_padrao, requisitos_comissao,
               base_legal, observacao
        FROM public.fiscal_natureza WHERE ativo IS TRUE ORDER BY id_natureza
      `),
      // As descrições de Contas_Receber usam o Num_PB entre colchetes — ex.: "[576]".
      // É esse número que a tela mostra, não o "Código" da tabela.
      pool.query(`
        SELECT "Código" AS codigo, "Num_PB"::int AS num_pb, "Nome_Embar" AS nome,
               "Marca" AS marca, "Modelo" AS modelo, "id_empresa" AS id_empresa
        FROM public."P_BOAT_1_Embarcacao"
        WHERE "Num_PB" IS NOT NULL
        ORDER BY "Num_PB"
      `),
    ]);

    res.json({
      sucesso: true,
      empresas: empresas.rows,
      naturezas: naturezas.rows,
      embarcacoes: embarcacoes.rows,
      limites: LIMITES_CONTRATO,
      status: STATUS,
    });
  } catch (error) {
    console.error('Erro ao carregar opções de contratos:', error);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar as opções' });
  }
});

// ============================================================
// LISTA
// GET /api/contratos?empresa=&status=&cliente=&num_pb=&conferido=
// ============================================================
router.get('/', autenticar, async (req, res) => {
  try {
    const cond = ['1=1'];
    const par = [];
    const add = (sql, valor) => { par.push(valor); cond.push(sql.replace('?', `$${par.length}`)); };

    if (inteiro(req.query.empresa)) add('c.id_empresa = ?', inteiro(req.query.empresa));
    if (inteiro(req.query.cliente)) add('c.codigo_cliente = ?', inteiro(req.query.cliente));
    if (inteiro(req.query.num_pb)) add('c.num_pb = ?', inteiro(req.query.num_pb));
    if (req.query.status && STATUS.includes(req.query.status)) add('c.status = ?', req.query.status);
    if (req.query.conferido === 'sim') cond.push('c.conferido IS TRUE');
    if (req.query.conferido === 'nao') cond.push('c.conferido IS FALSE');
    if (req.query.busca) {
      // Um valor só, usado nos dois lados do OR: empurra uma vez e repete o $n.
      par.push(String(req.query.busca).trim());
      const n = `$${par.length}`;
      cond.push(`(c.numero ILIKE '%' || ${n} || '%' OR cli."Cliente_Nome" ILIKE '%' || ${n} || '%')`);
    }

    const r = await pool.query(`
      SELECT c.*,
             e.nome AS empresa_nome,
             cli."Cliente_Nome" AS cliente_nome,
             b."Nome_Embar"     AS embarcacao_nome,
             (SELECT COUNT(*)::int FROM public.contrato_item i WHERE i.id_contrato = c.id_contrato) AS qtd_itens,
             (SELECT COUNT(*)::int FROM public.fiscal_competencia f
               WHERE f.id_contrato = c.id_contrato AND f.situacao = 'PENDENTE') AS competencias_pendentes,
             (SELECT COALESCE(SUM(f.valor), 0) FROM public.fiscal_competencia f
               WHERE f.id_contrato = c.id_contrato AND f.situacao = 'PENDENTE') AS valor_pendente
      FROM public.contrato c
      LEFT JOIN public.mae_empresa e ON e.id_empresa = c.id_empresa
      LEFT JOIN public."Cliente" cli ON cli."Codigo" = c.codigo_cliente
      LEFT JOIN public."P_BOAT_1_Embarcacao" b ON b."Num_PB"::int = c.num_pb
      WHERE ${cond.join(' AND ')}
      ORDER BY c.id_contrato DESC
      LIMIT 500
    `, par);

    res.json({ sucesso: true, contratos: r.rows, total: r.rows.length });
  } catch (error) {
    console.error('Erro ao listar contratos:', error);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os contratos' });
  }
});

// ============================================================
// UM CONTRATO, COM ITENS E COMPETÊNCIAS
// GET /api/contratos/:id
// ============================================================
router.get('/:id(\\d+)', autenticar, async (req, res) => {
  try {
    const id = Number(req.params.id);
    const c = await pool.query(`
      SELECT c.*, e.nome AS empresa_nome, e.cnpj AS empresa_cnpj,
             cli."Cliente_Nome" AS cliente_nome, cli."Cliente_CPF" AS cliente_cpf,
             b."Nome_Embar" AS embarcacao_nome, b."Marca" AS embarcacao_marca
      FROM public.contrato c
      LEFT JOIN public.mae_empresa e ON e.id_empresa = c.id_empresa
      LEFT JOIN public."Cliente" cli ON cli."Codigo" = c.codigo_cliente
      LEFT JOIN public."P_BOAT_1_Embarcacao" b ON b."Num_PB"::int = c.num_pb
      WHERE c.id_contrato = $1
    `, [id]);
    if (!c.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Contrato não encontrado.' });

    const [itens, comp] = await Promise.all([
      pool.query(`
        SELECT i.*, n.codigo AS natureza_codigo, n.nome AS natureza_nome, n.documento,
               n.iss_incide, n.regra_competencia, n.item_lista_servico,
               n.base_calculo, n.requisitos_comissao, n.observacao AS natureza_observacao
        FROM public.contrato_item i
        JOIN public.fiscal_natureza n ON n.id_natureza = i.id_natureza
        WHERE i.id_contrato = $1 ORDER BY i.id_item
      `, [id]),
      pool.query(`
        SELECT f.*, n.codigo AS natureza_codigo
        FROM public.fiscal_competencia f
        JOIN public.contrato_item i ON i.id_item = f.id_item
        JOIN public.fiscal_natureza n ON n.id_natureza = i.id_natureza
        WHERE f.id_contrato = $1 ORDER BY f.id_item, f.competencia
      `, [id]),
    ]);

    const contrato = c.rows[0];
    res.json({
      sucesso: true,
      contrato: {
        ...contrato,
        percentual_cota: percentualDaCota(contrato.qtd_tnu, contrato.tnu_total),
      },
      itens: itens.rows,
      competencias: comp.rows,
    });
  } catch (error) {
    console.error('Erro ao carregar contrato:', error);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar o contrato' });
  }
});

// ============================================================
// PRÉVIA — calcula tudo e não grava nada
// POST /api/contratos/previa
// ============================================================
router.post('/previa', autenticar, async (req, res) => {
  try {
    const montado = await montar(req.body);
    res.json({ sucesso: true, ...montado });
  } catch (error) {
    if (error.validacao) return res.status(400).json({ sucesso: false, mensagem: error.erros[0], erros: error.erros });
    console.error('Erro na prévia do contrato:', error);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao calcular a prévia' });
  }
});

/**
 * Valida o contrato, resolve o prazo efetivo e gera as competências de cada item.
 * É o MESMO caminho da prévia e da gravação: o que a tela mostra é o que grava.
 */
async function montar(corpo) {
  const base = {
    idEmpresa: inteiro(corpo.idEmpresa),
    codigoCliente: inteiro(corpo.codigoCliente),
    numero: vazioParaNulo(corpo.numero),
    dataAssinatura: vazioParaNulo(corpo.dataAssinatura),
    prazoMeses: inteiro(corpo.prazoMeses),
    dataInicioFruicao: vazioParaNulo(corpo.dataInicioFruicao),
    valorTotal: decimal(corpo.valorTotal),
    numPb: inteiro(corpo.numPb),
    cota: vazioParaNulo(corpo.cota),
    qtdTnu: decimal(corpo.qtdTnu),
    tnuTotal: inteiro(corpo.tnuTotal),
    status: STATUS.includes(corpo.status) ? corpo.status : 'RASCUNHO',
    observacao: vazioParaNulo(corpo.observacao),
  };

  const v = validarContrato(base);
  if (!v.ok) throw { validacao: true, erros: v.erros };

  const itensBrutos = Array.isArray(corpo.itens) ? corpo.itens : [];
  if (!itensBrutos.length) throw { validacao: true, erros: ['Adicione ao menos um item ao contrato (o que está sendo vendido).'] };

  const nat = await pool.query('SELECT * FROM public.fiscal_natureza WHERE ativo IS TRUE');
  const porId = new Map(nat.rows.map((n) => [n.id_natureza, n]));

  const prazo = prazoEfetivo(base);

  const itens = [];
  const erros = [];
  for (const [k, bruto] of itensBrutos.entries()) {
    const natureza = porId.get(inteiro(bruto.idNatureza));
    if (!natureza) { erros.push(`Item ${k + 1}: natureza fiscal inválida.`); continue; }

    // Na fração do prazo, o número de competências é o prazo EFETIVO do grupo,
    // não o prazo nominal: quem entra no 30º mês dilui em 30, não em 60.
    let qtdComp = inteiro(bruto.qtdCompetencias);
    if (natureza.regra_competencia === 'FRACAO_PRAZO' && !qtdComp) {
      if (prazo.meses === null) { erros.push(`Item ${k + 1}: ${prazo.motivo}`); continue; }
      qtdComp = prazo.meses;
    }

    // Base reduzida à comissão: o percentual vem do item, ou do padrão da
    // natureza (20% na ALLMAX). Quem decide se cabe é a natureza, não a tela.
    const comissao = natureza.base_calculo === 'COMISSAO'
      ? (decimal(bruto.percentualComissao) ?? Number(natureza.percentual_padrao) ?? null)
      : null;

    const calc = gerarCompetencias({
      regraCompetencia: natureza.regra_competencia,
      naturezaCodigo: natureza.codigo,
      descricao: bruto.descricao,
      valorTotal: decimal(bruto.valorTotal) ?? base.valorTotal,
      valorMensal: decimal(bruto.valorMensal),
      qtdCompetencias: qtdComp,
      inicioCompetencia: vazioParaNulo(bruto.inicioCompetencia) || base.dataAssinatura,
      fimCompetencia: vazioParaNulo(bruto.fimCompetencia),
      baseCalculo: natureza.base_calculo,
      percentualComissao: comissao,
    }, { horizonteMeses: inteiro(corpo.horizonteMeses) || 12 });

    if (!calc.ok) { erros.push(...calc.erros.map((e) => `Item ${k + 1}: ${e}`)); continue; }

    itens.push({
      idNatureza: natureza.id_natureza,
      natureza,
      descricao: String(bruto.descricao || natureza.nome).slice(0, 200),
      valorTotal: decimal(bruto.valorTotal) ?? (natureza.regra_competencia === 'FRACAO_PRAZO' ? base.valorTotal : null),
      valorMensal: decimal(bruto.valorMensal) ?? calc.valorMensalBruto ?? null,
      valorBruto: calc.totalBruto ?? null,
      qtdCompetencias: calc.qtdCompetencias ?? null,
      inicioCompetencia: vazioParaNulo(bruto.inicioCompetencia) || base.dataAssinatura,
      fimCompetencia: vazioParaNulo(bruto.fimCompetencia),
      percentualRepasse: decimal(bruto.percentualRepasse),
      percentualComissao: comissao,
      geraNota: bruto.geraNota !== false,
      calculo: calc,
    });
  }

  if (erros.length) throw { validacao: true, erros };

  const totalAEmitir = arredondar(itens.reduce((a, i) =>
    a + (i.calculo.competencias || []).filter((c) => c.situacao === 'PENDENTE').reduce((s, c) => s + c.valor, 0), 0));
  const totalGeral = arredondar(itens.reduce((a, i) => a + (i.calculo.total || 0), 0));

  return {
    contrato: base,
    prazo,
    percentualCota: percentualDaCota(base.qtdTnu, base.tnuTotal),
    itens,
    totais: { geral: totalGeral, aEmitir: totalAEmitir },
    avisos: itens.flatMap((i) => (i.calculo.avisos || []).map((a) => `${i.descricao}: ${a}`)),
  };
}

// ============================================================
// GRAVAÇÃO — contrato + itens + competências em UMA transação
// POST /api/contratos
// ============================================================
router.post('/', autenticar, async (req, res) => {
  let montado;
  try {
    montado = await montar(req.body);
  } catch (error) {
    if (error.validacao) return res.status(400).json({ sucesso: false, mensagem: error.erros[0], erros: error.erros });
    console.error('Erro ao validar contrato:', error);
    return res.status(500).json({ sucesso: false, mensagem: 'Erro ao validar o contrato' });
  }

  const c = montado.contrato;
  const usuario = req.usuario?.nome || 'Sistema';
  const idGrupo = Number(req.usuario?.id_grupo) || 1;

  const cliente = await getClient();
  try {
    await cliente.query('BEGIN');

    const ins = await cliente.query(`
      INSERT INTO public.contrato
        (id_empresa, codigo_cliente, numero, data_assinatura, prazo_meses, data_inicio_fruicao,
         valor_total, num_pb, cota, qtd_tnu, tnu_total, status, origem, observacao, criado_por, id_grupo)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'MANUAL',$13,$14,$15)
      RETURNING id_contrato
    `, [
      c.idEmpresa, c.codigoCliente, c.numero, c.dataAssinatura, c.prazoMeses, c.dataInicioFruicao,
      c.valorTotal, c.numPb, c.cota, c.qtdTnu, c.tnuTotal, c.status, c.observacao, usuario, idGrupo,
    ]);
    const idContrato = ins.rows[0].id_contrato;

    let totalCompetencias = 0;
    for (const item of montado.itens) {
      const ri = await cliente.query(`
        INSERT INTO public.contrato_item
          (id_contrato, id_natureza, descricao, valor_total, valor_mensal, qtd_competencias,
           inicio_competencia, fim_competencia, percentual_repasse, percentual_comissao,
           valor_bruto, gera_nota)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        RETURNING id_item
      `, [
        idContrato, item.idNatureza, item.descricao, item.valorTotal, item.valorMensal,
        item.qtdCompetencias, item.inicioCompetencia, item.fimCompetencia,
        item.percentualRepasse, item.percentualComissao, item.valorBruto, item.geraNota,
      ]);
      const idItem = ri.rows[0].id_item;

      for (const comp of item.calculo.competencias || []) {
        await cliente.query(`
          INSERT INTO public.fiscal_competencia
            (id_item, id_contrato, competencia, numero, de_total, valor, valor_bruto, situacao, motivo)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
        `, [idItem, idContrato, comp.competencia, comp.numero, comp.de, comp.valor, comp.valorBruto, comp.situacao, comp.motivo]);
        totalCompetencias++;
      }
    }

    await cliente.query('COMMIT');
    console.log(`✅ Contrato ${idContrato}: ${montado.itens.length} item(ns), ${totalCompetencias} competência(s), por ${usuario}`);

    res.json({
      sucesso: true,
      idContrato,
      mensagem: `Contrato gravado: ${montado.itens.length} item(ns) e ${totalCompetencias} competência(s).`,
      qtdItens: montado.itens.length,
      qtdCompetencias: totalCompetencias,
      totais: montado.totais,
    });
  } catch (error) {
    await cliente.query('ROLLBACK').catch(() => {});
    console.error('❌ Erro ao gravar contrato:', error);
    if (error.constraint === 'contrato_cota_uk') {
      return res.status(409).json({
        sucesso: false,
        mensagem: `Já existe contrato ativo para a cota ${c.cota} da embarcação ${c.numPb}. Cancele o anterior ou use outra cota.`,
      });
    }
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao gravar o contrato. Nada foi gravado.' });
  } finally {
    cliente.release();
  }
});

// ============================================================
// ALTERAÇÃO DE CABEÇALHO (não mexe nas competências já geradas)
// PUT /api/contratos/:id
// ============================================================
router.put('/:id(\\d+)', autenticar, async (req, res) => {
  const id = Number(req.params.id);
  const campos = {
    numero: vazioParaNulo(req.body.numero),
    status: STATUS.includes(req.body.status) ? req.body.status : null,
    observacao: vazioParaNulo(req.body.observacao),
    cota: vazioParaNulo(req.body.cota),
  };
  const sets = [];
  const par = [];
  for (const [k, v] of Object.entries(campos)) {
    if (v !== null) { par.push(v); sets.push(`${k} = $${par.length}`); }
  }
  if (!sets.length) return res.status(400).json({ sucesso: false, mensagem: 'Nada para alterar.' });

  par.push(req.usuario?.nome || 'Sistema');
  sets.push(`atualizado_por = $${par.length}`);
  sets.push(`atualizado_em = (now() AT TIME ZONE 'America/Sao_Paulo')`);
  par.push(id);

  try {
    const r = await pool.query(`UPDATE public.contrato SET ${sets.join(', ')} WHERE id_contrato = $${par.length} RETURNING id_contrato`, par);
    if (!r.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Contrato não encontrado.' });
    res.json({ sucesso: true, mensagem: 'Contrato atualizado.' });
  } catch (error) {
    console.error('Erro ao atualizar contrato:', error);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao atualizar o contrato' });
  }
});

// ============================================================
// CONFERÊNCIA — o "passar um a um para validar" dos importados
// POST /api/contratos/:id/conferir   { conferido: true|false }
// ============================================================
router.post('/:id(\\d+)/conferir', autenticar, async (req, res) => {
  try {
    const conferido = req.body.conferido !== false;
    const r = await pool.query(`
      UPDATE public.contrato
         SET conferido = $1,
             conferido_em = CASE WHEN $1 THEN (now() AT TIME ZONE 'America/Sao_Paulo') ELSE NULL END,
             conferido_por = CASE WHEN $1 THEN $2 ELSE NULL END
       WHERE id_contrato = $3 RETURNING id_contrato, conferido
    `, [conferido, req.usuario?.nome || 'Sistema', Number(req.params.id)]);
    if (!r.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Contrato não encontrado.' });
    res.json({ sucesso: true, conferido: r.rows[0].conferido, mensagem: conferido ? 'Contrato conferido.' : 'Conferência desfeita.' });
  } catch (error) {
    console.error('Erro ao conferir contrato:', error);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao registrar a conferência' });
  }
});

// ============================================================
// AGENDA FISCAL — o que há para emitir em um mês
// GET /api/contratos/agenda?competencia=2027-01
// ============================================================
router.get('/agenda', autenticar, async (req, res) => {
  try {
    const m = String(req.query.competencia || '').trim();
    const comp = /^\d{4}-\d{2}$/.test(m) ? `${m}-01` : null;
    if (!comp) return res.status(400).json({ sucesso: false, mensagem: 'Informe a competência no formato AAAA-MM.' });

    const r = await pool.query(`
      SELECT f.id_competencia, f.competencia, f.numero, f.de_total, f.valor, f.valor_bruto,
             f.situacao, f.motivo,
             n.codigo AS natureza, n.documento, n.iss_incide, n.item_lista_servico, n.base_calculo,
             c.id_contrato, c.numero AS contrato_numero, c.conferido,
             e.nome AS empresa, cli."Cliente_Nome" AS cliente, i.descricao
      FROM public.fiscal_competencia f
      JOIN public.contrato_item i ON i.id_item = f.id_item
      JOIN public.fiscal_natureza n ON n.id_natureza = i.id_natureza
      JOIN public.contrato c ON c.id_contrato = f.id_contrato
      LEFT JOIN public.mae_empresa e ON e.id_empresa = c.id_empresa
      LEFT JOIN public."Cliente" cli ON cli."Codigo" = c.codigo_cliente
      WHERE f.competencia = $1 AND c.status IN ('ATIVO','RASCUNHO')
      ORDER BY e.nome, n.codigo, cli."Cliente_Nome"
    `, [comp]);

    const pendentes = r.rows.filter((x) => x.situacao === 'PENDENTE');
    res.json({
      sucesso: true,
      competencia: comp,
      linhas: r.rows,
      resumo: {
        total: r.rows.length,
        pendentes: pendentes.length,
        valorPendente: arredondar(pendentes.reduce((a, x) => a + Number(x.valor), 0)),
        naoConferidos: pendentes.filter((x) => !x.conferido).length,
      },
    });
  } catch (error) {
    console.error('Erro ao montar a agenda fiscal:', error);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao montar a agenda' });
  }
});

// ============================================================
// BUSCA DE CLIENTE (para o formulário)
// GET /api/contratos/clientes?q=
// ============================================================
router.get('/clientes', autenticar, async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    // Uma letra solta não busca (traria meio cadastro), mas um código numérico
    // curto sim: há clientes de código 1, 7, 42 — digitar o número é o caminho
    // mais rápido de quem já sabe o código.
    const soNumero = /^\d+$/.test(q);
    if (!q || (q.length < 2 && !soNumero)) return res.json({ sucesso: true, clientes: [] });
    const porNome = q.length >= 2;
    // A ordem importa: quem casa EXATAMENTE pelo código ou pelo CPF vem antes
    // de quem casa por pedaço do nome — senão o LIMIT corta justamente o certo.
    const r = await pool.query(`
      SELECT "Codigo" AS codigo, "Cliente_Nome" AS nome, "Cliente_CPF" AS cpf,
             CASE
               WHEN CAST("Codigo" AS TEXT) = $1 THEN 0
               WHEN regexp_replace(COALESCE("Cliente_CPF",''), '\\D', '', 'g') = regexp_replace($1, '\\D', '', 'g')
                    AND regexp_replace($1, '\\D', '', 'g') <> '' THEN 1
               ELSE 2
             END AS prioridade
      FROM public."Cliente"
      WHERE ($2 AND "Cliente_Nome" ILIKE '%' || $1 || '%')
         OR CAST("Codigo" AS TEXT) = $1
         OR (regexp_replace(COALESCE("Cliente_CPF",''), '\\D', '', 'g') = regexp_replace($1, '\\D', '', 'g')
             AND regexp_replace($1, '\\D', '', 'g') <> '')
      ORDER BY prioridade, "Cliente_Nome" LIMIT 30
    `, [q, porNome]);
    res.json({ sucesso: true, clientes: r.rows });
  } catch (error) {
    console.error('Erro ao buscar clientes:', error);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar clientes' });
  }
});

export default router;

// V.2612090621
