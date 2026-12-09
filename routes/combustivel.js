// ============================================================
// ⛽ CONTROLE DE COMBUSTÍVEL — V.2612092100
// Pedido do Ricardo (09/12/2026): tabela de controle do combustível no administrativo, dividida entre CTG e Graciosa.
// Só CONSULTA: lê P_BOAT_8_Combistivel_Mov (o mesmo movimento que o abastecimento do Operacional grava).
//   Quant < 0            -> abastecimento (saída do tanque)
//   Quant > 0 com PB     -> devolução / estorno (abasteceu menos que o lançado, desistência)
//   Quant > 0 sem PB (0) -> entrada de combustível (compra; o Access parou de lançar em 2019)
// Local: pelo plano ATUAL da embarcação, mesma regra das OS (plano terminado em _ctg = CTG; os demais = Graciosa).
// V.2612092110: exceção por OS na tabela comb_local_ajuste (db/migrations/2026-12-09_comb_local_ajuste.sql).
// Datas: o Dt_OS guarda a hora local marcada como UTC (padrão do Access).
// Acesso: menu op.combustivel (config/acessos.js), conferido pelo porteiro da API.
//
// 🛢️ TANQUES — V.2612092200 (pedido do Ricardo, 09/12/2026: "local para inserir a leitura do volume do tanque")
// Tabela nova comb_tanque_mov (db/migrations/2026-12-09_comb_tanque.sql): leitura, compra e transferência CTG ↔ Graciosa.
//   saldo esperado = última leitura + compras + transferências recebidas − enviadas − abastecimentos do local desde então
//   cada leitura nova é comparada com o esperado: a DIFERENÇA aponta perda, sobra ou abastecimento não lançado.
// Gravar: menu op.combustivel em "alterar". Cópia local: grava só com COMBUSTIVEL_LIBERAR_GRAVACAO=sim.
// ============================================================

import express from 'express';
import pool from '../db/connection.js';
import { autenticar } from '../middlewares/auth.js';
import { pode } from '../config/acessos.js';
import { NOME_EMB } from '../db/nomeEmb.js';

const router = express.Router();
router.use(autenticar);

const DATA = /^\d{4}-\d{2}-\d{2}$/;
const LIBERAR = String(process.env.COMBUSTIVEL_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const FUSO = 'America/Sao_Paulo';
const LOCAIS = ['CTG', 'GRACIOSA'];
const NATUREZAS = ['leitura', 'compra', 'transferencia'];
const podeEditar = (u) => pode(u, 'op.combustivel', 'alterar');
const quem = (req) => req.usuario.nome || req.usuario.email || 'site';
const limpa = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
// número digitado à brasileira: "1.000" = mil; "1.250,5" e "35,5" com vírgula decimal; "35.5" continua 35,5
const lerNum = (v) => { const t = String(v ?? '').trim().replace(/\s/g, ''); if (t === '') return NaN;
  if (t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, '').replace(',', '.')); return Number(t); };
const r2 = (v) => Math.round(Number(v) * 100) / 100;
const agoraLocal = () => new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 16);   // Brasília (sem horário de verão)
const tiposComb = async (db) => (await db.query(`SELECT DISTINCT trim("Tipo") AS t FROM public."P_BOAT_7_Combistivel" WHERE COALESCE(trim("Tipo"), '') <> '' ORDER BY 1`)).rows.map((x) => x.t);
const LOC = (c) => `to_char(${c} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI')`;
// V.2612092110: comb_local_ajuste (por OS) tem prioridade sobre o plano — abastecimento feito no outro local
const LOCAL = `CASE WHEN COALESCE(m."Cod_Emb_PB", 0) = 0 THEN 'ENTRADA'
                    WHEN aj.local IS NOT NULL THEN aj.local
                    WHEN lower(right(COALESCE(e."Plano_Contrato", ''), 3)) = 'ctg' THEN 'CTG' ELSE 'GRACIOSA' END`;
const JOIN_AJUSTE = `LEFT JOIN public.comb_local_ajuste aj ON aj.num_os = m."Num_OS"`;

// GET /api/combustivel?de=AAAA-MM-DD&ate=AAAA-MM-DD
router.get('/', async (req, res) => {
  const hoje = new Date(Date.now() - 3 * 3600e3).toISOString().slice(0, 10);   // Brasília
  const ate = DATA.test(req.query.ate || '') ? req.query.ate : hoje;
  const de = DATA.test(req.query.de || '') ? req.query.de : ate.slice(0, 8) + '01';
  if (de > ate) return res.status(400).json({ sucesso: false, mensagem: 'A data inicial é depois da final.' });
  try {
    const r = await pool.query(`
      SELECT m."Código" AS id, ${LOC('m."Dt_OS"')} AS data, m."Num_OS" AS os,
             (o."Código" IS NOT NULL AND o."OS_Dt_Fechamento" IS NULL) AS os_aberta,
             NULLIF(m."Cod_Emb_PB", 0) AS pb, ${NOME_EMB('e')} AS embarcacao, e."Tipo_Embar" AS tipo_emb, e."Plano_Contrato" AS plano,
             c."Cliente_Nome" AS cliente, ${LOCAL} AS local, m."Tipo_comb" AS tipo,
             m."Quant" AS quant, m."Vl_Litro" AS vl_litro, m."Vl_Total" AS vl_total
      FROM public."P_BOAT_8_Combistivel_Mov" m
      LEFT JOIN public."P_BOAT_1_Embarcacao" e ON e."Num_PB" = m."Cod_Emb_PB"
      LEFT JOIN public."Cliente" c ON c."Codigo"::double precision = m."Cod_proprietario"
      LEFT JOIN public."P_BOAT_9_OS" o ON o."Código" = m."Num_OS"
      ${JOIN_AJUSTE}
      WHERE (m."Dt_OS" AT TIME ZONE 'UTC')::date BETWEEN $1::date AND $2::date
        AND COALESCE(m."Quant", 0) <> 0
      ORDER BY m."Dt_OS" DESC, m."Código" DESC
      LIMIT 20000`, [de, ate]);
    const linhas = r.rows.map((x) => {
      const q = Number(x.quant) || 0;
      return {
        id: x.id, data: x.data, os: x.os, os_aberta: x.os_aberta, pb: x.pb, embarcacao: x.embarcacao, tipo_emb: x.tipo_emb,
        plano: x.plano, cliente: x.cliente, local: x.local, tipo: x.tipo || '—',
        natureza: x.local === 'ENTRADA' ? 'entrada' : q < 0 ? 'abastecimento' : 'devolucao',
        litros: Math.round(-q * 100) / 100,             // positivo = saiu do tanque; negativo = voltou / entrou
        vl_litro: Number(x.vl_litro) || 0,
        valor: Math.round((Number(x.vl_total) || 0) * 100) / 100,
      };
    });
    // último preço de cada tipo (o que o abastecimento usa hoje)
    const p = await pool.query(`SELECT DISTINCT ON ("Tipo") "Tipo" AS tipo, "Preco_litro" AS preco FROM public."P_BOAT_7_Combistivel"
                                WHERE COALESCE(trim("Tipo"), '') <> '' AND "Preco_litro" > 0 ORDER BY "Tipo", "Código" DESC`);
    res.json({ sucesso: true, de, ate, linhas, precos: p.rows.map((x) => ({ tipo: x.tipo, preco: Number(x.preco) })) });
  } catch (erro) {
    console.error('❌ Erro no controle de combustível:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao ler o movimento de combustível' });
  }
});

// ------------------------------------------------------------
// 🛢️ TANQUES
// ------------------------------------------------------------
// Monta o histórico de cada tanque (local × combustível) em ordem de tempo e calcula esperado / diferença das leituras.
async function calcularTanques(db) {
  const movs = (await db.query(`
    SELECT id, natureza, local, local_destino, tipo_comb AS tipo, litros::float AS litros,
           to_char(data_hora AT TIME ZONE '${FUSO}', 'YYYY-MM-DD"T"HH24:MI:SS') AS data,
           vl_litro::float AS vl_litro, valor_total::float AS valor_total, fornecedor, nota, obs,
           to_char(criado_em AT TIME ZONE '${FUSO}', 'YYYY-MM-DD"T"HH24:MI') AS criado_em, criado_por
    FROM public.comb_tanque_mov WHERE excluido_em IS NULL ORDER BY data_hora, id`)).rows;
  const tipos = [...new Set(['Gasolina', ...movs.map((m) => m.tipo)])];
  const ini = movs.find((m) => m.natureza === 'leitura')?.data;
  // abastecimentos (líquidos de devolução) desde a primeira leitura, com o local da embarcação
  const abast = ini ? (await db.query(`
    SELECT to_char(m."Dt_OS" AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') AS data, m."Tipo_comb" AS tipo, -m."Quant" AS litros,
           ${LOCAL} AS local
    FROM public."P_BOAT_8_Combistivel_Mov" m
    LEFT JOIN public."P_BOAT_1_Embarcacao" e ON e."Num_PB" = m."Cod_Emb_PB"
    ${JOIN_AJUSTE}
    WHERE (m."Dt_OS" AT TIME ZONE 'UTC') >= $1::timestamp AND COALESCE(m."Cod_Emb_PB", 0) <> 0 AND COALESCE(m."Quant", 0) <> 0`, [ini])).rows : [];

  const tanques = [];
  const porId = new Map();
  for (const local of LOCAIS) for (const tipo of tipos) {
    const ev = [];
    for (const m of movs) {
      if (m.tipo !== tipo) continue;
      if (m.natureza === 'leitura' && m.local === local) ev.push({ data: m.data, ordem: 1, leitura: m });
      else if (m.natureza === 'compra' && m.local === local) ev.push({ data: m.data, ordem: 0, q: m.litros, k: 'compras' });
      else if (m.natureza === 'transferencia' && m.local === local) ev.push({ data: m.data, ordem: 0, q: -m.litros, k: 'enviado' });
      else if (m.natureza === 'transferencia' && m.local_destino === local) ev.push({ data: m.data, ordem: 0, q: m.litros, k: 'recebido' });
    }
    for (const a of abast) if (a.tipo === tipo && a.local === local) ev.push({ data: a.data, ordem: 0, q: -Number(a.litros), k: 'abastecido' });
    ev.sort((a, b) => a.data.localeCompare(b.data) || a.ordem - b.ordem);   // no mesmo instante, a leitura vem depois
    let saldo = null, ult = null;
    let desde = { compras: 0, recebido: 0, enviado: 0, abastecido: 0 };
    const zera = () => ({ compras: 0, recebido: 0, enviado: 0, abastecido: 0 });
    for (const e of ev) {
      if (e.leitura) {
        const esperado = saldo === null ? null : r2(saldo);
        porId.set(e.leitura.id, { esperado, diferenca: esperado === null ? null : r2(e.leitura.litros - esperado), desde: { ...desde } });
        saldo = e.leitura.litros; ult = e.leitura; desde = zera();
      } else {
        if (saldo !== null) saldo += e.q;
        desde[e.k] += e.k === 'abastecido' ? -e.q : Math.abs(e.q);   // abastecido já líquido das devoluções
      }
    }
    if (!ult && !movs.some((m) => m.tipo === tipo && (m.local === local || m.local_destino === local)) && tipo !== 'Gasolina') continue;
    tanques.push({ local, tipo, ultima: ult ? { id: ult.id, litros: ult.litros, data: ult.data, criado_por: ult.criado_por } : null,
      desde: Object.fromEntries(Object.entries(desde).map(([k, v]) => [k, r2(v)])), saldo: saldo === null ? null : r2(saldo) });
  }
  return { movs, tanques, porId, tipos };
}

// GET /api/combustivel/tanques?de=&ate= — saldo de cada tanque + movimentos do período (com esperado e diferença)
router.get('/tanques', async (req, res) => {
  const hoje = agoraLocal().slice(0, 10);
  const ate = DATA.test(req.query.ate || '') ? req.query.ate : hoje;
  const de = DATA.test(req.query.de || '') ? req.query.de : ate.slice(0, 8) + '01';
  try {
    const { movs, tanques, porId } = await calcularTanques(pool);
    const lista = movs.filter((m) => m.data.slice(0, 10) >= de && m.data.slice(0, 10) <= ate).reverse()
      .map((m) => ({ ...m, ...(porId.get(m.id) || {}) }));
    res.json({ sucesso: true, de, ate, tanques, movimentos: lista, tipos: await tiposComb(pool), agora: agoraLocal(), pode_editar: podeEditar(req.usuario) });
  } catch (erro) {
    console.error('❌ Erro ao calcular os tanques:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao ler os tanques de combustível' });
  }
});

function erroGravacao(res, erro, oque) {
  if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use COMBUSTIVEL_LIBERAR_GRAVACAO=sim no .env.' });
  if (erro.status) return res.status(erro.status).json({ sucesso: false, mensagem: erro.message });
  console.error(`❌ Erro ao ${oque}:`, erro);
  return res.status(500).json({ sucesso: false, mensagem: `Erro ao ${oque}. Nada foi gravado.` });
}
const falha = (status, msg) => Object.assign(new Error(msg), { status });

// POST /api/combustivel/tanques — { natureza, local, local_destino, tipo_comb, litros, data_hora 'AAAA-MM-DDTHH:MM', vl_litro, valor_total, fornecedor, nota, obs }
router.post('/tanques', async (req, res) => {
  if (!podeEditar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Sem permissão para lançar no controle de combustível.' });
  const b = req.body || {};
  const client = await pool.connect();
  try {
    const natureza = NATUREZAS.includes(b.natureza) ? b.natureza : null;
    if (!natureza) throw falha(400, 'Escolha: leitura, compra ou transferência.');
    if (!LOCAIS.includes(b.local)) throw falha(400, natureza === 'transferencia' ? 'Escolha o local de ORIGEM.' : 'Escolha o local do tanque (CTG ou Graciosa).');
    const destino = natureza === 'transferencia' ? b.local_destino : null;
    if (natureza === 'transferencia' && (!LOCAIS.includes(destino) || destino === b.local)) throw falha(400, 'O destino da transferência tem de ser o outro local.');
    const tipos = await tiposComb(client);
    const tipo = tipos.find((x) => x.toLowerCase() === String(b.tipo_comb || '').trim().toLowerCase());
    if (!tipo) throw falha(400, 'Escolha o combustível.');
    const litros = lerNum(b.litros);
    if (!Number.isFinite(litros) || litros < 0 || (natureza !== 'leitura' && litros === 0) || litros >= 100000) throw falha(400, natureza === 'leitura' ? 'Informe os litros lidos no tanque (0 ou mais).' : 'Informe os litros (mais que zero).');
    const dh = String(b.data_hora || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(dh)) throw falha(400, 'Informe a data e a hora.');
    if (dh > new Date(Date.now() - 3 * 3600e3 + 10 * 60e3).toISOString().slice(0, 16)) throw falha(400, 'A data e hora não pode ser no futuro.');
    if (dh < '2020-01-01') throw falha(400, 'Data muito antiga.');
    let vl = lerNum(b.vl_litro), tot = lerNum(b.valor_total);
    if (natureza === 'compra') {
      if (Number.isFinite(vl) && vl > 0 && !(Number.isFinite(tot) && tot > 0)) tot = r2(vl * litros);
      if (Number.isFinite(tot) && tot > 0 && !(Number.isFinite(vl) && vl > 0)) vl = Math.round((tot / litros) * 10000) / 10000;
      if ((Number.isFinite(vl) && vl < 0) || (Number.isFinite(tot) && tot < 0)) throw falha(400, 'Valor da compra inválido.');
    }
    const ok = (v) => (natureza === 'compra' && Number.isFinite(v) && v > 0 ? v : null);
    await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
    const r = await client.query(`
      INSERT INTO public.comb_tanque_mov (natureza, local, local_destino, tipo_comb, litros, data_hora, vl_litro, valor_total, fornecedor, nota, obs, criado_por)
      VALUES ($1, $2, $3, $4, $5, ($6::timestamp AT TIME ZONE '${FUSO}'), $7, $8, $9, $10, $11, $12) RETURNING id`,
      [natureza, b.local, destino, tipo, r2(litros), dh, ok(vl), ok(tot),
        natureza === 'compra' ? limpa(b.fornecedor, 100) || null : null, natureza === 'compra' ? limpa(b.nota, 40) || null : null,
        limpa(b.obs, 300) || null, quem(req)]);
    await client.query('COMMIT');
    const { porId } = await calcularTanques(pool);
    res.json({ sucesso: true, id: r.rows[0].id, ...(porId.get(r.rows[0].id) || {}) });
  } catch (erro) {
    try { await client.query('ROLLBACK'); } catch { /* sem transação */ }
    erroGravacao(res, erro, 'gravar o movimento do tanque');
  } finally { client.release(); }
});

// POST /api/combustivel/tanques/:id/excluir — não apaga: marca como excluído (fica o histórico)
router.post('/tanques/:id/excluir', async (req, res) => {
  if (!podeEditar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Sem permissão para excluir no controle de combustível.' });
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Movimento inválido.' });
  const client = await pool.connect();
  try {
    await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
    const r = await client.query(`UPDATE public.comb_tanque_mov SET excluido_em = now(), excluido_por = $2 WHERE id = $1 AND excluido_em IS NULL RETURNING id`, [id, quem(req)]);
    if (!r.rowCount) throw falha(404, 'Movimento não encontrado (ou já excluído).');
    await client.query('COMMIT');
    res.json({ sucesso: true });
  } catch (erro) {
    try { await client.query('ROLLBACK'); } catch { /* sem transação */ }
    erroGravacao(res, erro, 'excluir o movimento do tanque');
  } finally { client.release(); }
});

export default router;
