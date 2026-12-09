// ============================================================
// 📦 ESTOQUE: saldos, entrada, saída e contagem (ajuste) — V.2612031100
// Pedido do Ricardo (03/12/2026). Sem tabela nova: grava linhas nas comandas dos "clientes" de estoque,
// no mesmo formato que o Access já usa (formulário de comanda):
//   📥 entrada  -> ESTOQUE ENTRADA (3509): quantidade NEGATIVA, Preco_unit = custo unitário
//   📤 saída    -> ESTOQUE SAIDA   (3510): quantidade positiva, motivo na observação
//   ⚖️ contagem -> ESTOQUE AJUSTE  (3511): a DIFERENÇA entre o saldo do sistema e o contado
//                  (linha de quantidade 0 quando bateu: registra que o produto foi contado)
// Saldo: db/estoqueSaldo.js (abertas + fechadas, local CTG).
// Acesso: menu op.estoque (ver = saldos; alterar = entrada e saída); ação op.estoque.ajuste = contagem.
// Cópia local: grava só com ESTOQUE_LIBERAR_GRAVACAO=sim no .env.
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { autenticar } from '../middlewares/auth.js';
import { pode } from '../config/acessos.js';
import { SALDO_ESTOQUE_SQL } from '../db/estoqueSaldo.js';
import { numeroNovaComanda } from './comandas.js';

const router = express.Router();
router.use(autenticar);

const LIBERAR = String(process.env.ESTOQUE_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const LOCAL = 'CTG';
const CLI = { entrada: 3509, saida: 3510, ajuste: 3511, transferencia: 4110 };
const CLIS_ESTOQUE = Object.values(CLI);
// Grupos de produto com estoque (os mesmos da comanda, sem "operações financeiras")
const GRUPOS = { 1: 'PRODUTOS CONVENIÊNCIA', 2: 'SERVIÇOS/PRODUTOS TERCEIRO', 3: 'OFICINA YAHMAX' };
const FORA = [2, 21];   // 2 = pagamento; 21 = serviços próprios/terceiros (vale)
const MOTIVOS_SAIDA = ['Perda / avaria', 'Vencido', 'Consumo interno', 'Cortesia', 'Outro'];

const num = (v) => (v === null || v === undefined ? null : Number(v));
const r2 = (v) => Math.round(Number(v) * 100) / 100;
const qtdOk = (v, zeroOk = false) => Number.isFinite(v) && (zeroOk ? v >= 0 : v > 0) && v < 1e6 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const lerNum = (v) => { const t = String(v ?? '').trim(); return t === '' ? NaN : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); };
const limpa = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const quem = (req) => req.usuario.nome || req.usuario.email || 'site';

// V.2612031230: cada gravação tem a sua ação (entrada, saída, contagem), além do menu em "alterar"
const podeAcao = (u, acao) => pode(u, 'op.estoque', 'alterar') && pode(u, 'op.estoque.' + acao, 'sim');
const podeEntrada = (u) => podeAcao(u, 'entrada');
const podeSaida = (u) => podeAcao(u, 'saida');
const podeAjuste = (u) => podeAcao(u, 'ajuste');
const podeAtivar = (u) => podeAcao(u, 'ativar');   // V.2612081000

function erroGravacao(res, erro, oque) {
  if (erro.code === '25006') {
    return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use ESTOQUE_LIBERAR_GRAVACAO=sim no .env.' });
  }
  if (erro.status) return res.status(erro.status).json({ sucesso: false, mensagem: erro.message });
  console.error(`❌ Erro ao ${oque}:`, erro);
  return res.status(500).json({ sucesso: false, mensagem: `Erro ao ${oque}. Nada foi gravado.` });
}
const falha = (status, msg) => Object.assign(new Error(msg), { status });

// Produtos de estoque (um por código; o cadastro tem códigos repetidos: vale o de menor ID, como nas comandas)
async function produtosPorCodigo(db, codigos) {
  const r = await db.query(`
    SELECT DISTINCT ON (p."Codigo") p."Codigo" AS cod, p."descrição" AS descricao, p."custo" AS custo
      FROM public."Produto" p
     WHERE p."Codigo" = ANY($1::int[]) AND p."Grupo" = ANY($2::int[]) AND NOT (p."Codigo" = ANY($3::int[]))
     ORDER BY p."Codigo", p."ID"`, [codigos, Object.keys(GRUPOS).map(Number), FORA]);
  return new Map(r.rows.map((p) => [Number(p.cod), p]));
}

// Comanda aberta do "cliente" de estoque (a de maior número); sem nenhuma, abre outra
async function comandaDoEstoque(client, cli) {
  const r = await client.query(`SELECT max("Cod_Comanda") AS n FROM public."P_BOAT_z_12_Comandas" WHERE "Cliente_Cod" = $1`, [cli]);
  return r.rows[0].n !== null ? Number(r.rows[0].n) : await numeroNovaComanda(client);
}

async function inserirLinha(client, { comanda, cli, produto, descricao, quant, unit, obs }) {
  await client.query(`
    INSERT INTO public."P_BOAT_z_12_Comandas"
        ("Cod_Comanda", "Cliente_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod", "Quant_Prod", "Preco_unit", "Preco_Total",
         "Produto_Desc", "Observacao", "Título", "Pagamentos", "Arquivada", "Fechada_Comanda")
    VALUES ($1, $2, 0, (now() AT TIME ZONE 'America/Sao_Paulo'), $3, $4, $5, $6, $7, $8, $9, 0, false, false)`,
  [comanda, cli, produto, quant, unit, r2(quant * unit), descricao, obs, LOCAL]);
}

async function iniciar(client) {
  await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
  // um movimento de estoque por vez (a contagem compara com o saldo do momento)
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_estoque'))`);
}

// ============================================================
// GET /api/estoque  -> produtos com saldo, mínimo, vendas dos últimos 30 dias, última entrada e última contagem
// ============================================================
router.get('/', async (req, res) => {
  try {
    const r = await pool.query(`
      WITH est AS (${SALDO_ESTOQUE_SQL('$1')}),
      mov AS (
        SELECT "Produto_Cod" AS cod, "Cliente_Cod" AS cli, "Data_Lancamento" AS d, "Quant_Prod" AS q, "Preco_unit" AS pu
          FROM public."P_BOAT_z_12_Comandas" WHERE "Título" = $1
        UNION ALL
        SELECT "Produto_Cod", "Cliente_Cod", "Data_Lancamento", "Quant_Prod", "Preco_unit"
          FROM public."P_BOAT_z_12_Comandas_Fecha" WHERE "Título" = $1),
      res AS (
        SELECT cod,
               sum(q) FILTER (WHERE NOT (cli = ANY($4::int[])) AND q > 0 AND d >= (now() AT TIME ZONE 'America/Sao_Paulo') - interval '30 days') AS vendas_30d,
               max(d) FILTER (WHERE cli = $5 AND q < 0) AS ult_entrada,
               (array_agg(pu ORDER BY d DESC NULLS LAST) FILTER (WHERE cli = $5 AND q < 0 AND pu > 0))[1] AS ult_custo,
               max(d) FILTER (WHERE cli = $6) AS ult_contagem
          FROM mov GROUP BY cod)
      SELECT DISTINCT ON (p."Codigo") p."Codigo" AS codigo, p."descrição" AS descricao, p."Grupo" AS grupo, p."Sub_Grupo" AS sub_grupo,
             p."Preço_Venda" AS preco, p."custo" AS custo, p."Estoque_Mínimo" AS minimo, COALESCE(p."Inativo", false) AS inativo,
             p."Código_Fabricante" AS barras, COALESCE(e.saldo, 0) AS saldo, x.vendas_30d,
             to_char(x.ult_entrada, 'YYYY-MM-DD"T"HH24:MI') AS ult_entrada, x.ult_custo,
             to_char(x.ult_contagem, 'YYYY-MM-DD"T"HH24:MI') AS ult_contagem
        FROM public."Produto" p
        LEFT JOIN est e ON e.cod = p."Codigo"
        LEFT JOIN res x ON x.cod = p."Codigo"
       WHERE p."Grupo" = ANY($2::int[]) AND NOT (p."Codigo" = ANY($3::int[]))
       ORDER BY p."Codigo", p."ID"`,
    [LOCAL, Object.keys(GRUPOS).map(Number), FORA, CLIS_ESTOQUE, CLI.entrada, CLI.ajuste]);
    res.json({
      sucesso: true, local: LOCAL, grupos: GRUPOS, motivos_saida: MOTIVOS_SAIDA,
      pode_entrada: podeEntrada(req.usuario), pode_saida: podeSaida(req.usuario), pode_ajuste: podeAjuste(req.usuario), pode_ativar: podeAtivar(req.usuario),
      produtos: r.rows.map((p) => ({
        codigo: num(p.codigo), descricao: p.descricao, grupo: num(p.grupo), sub_grupo: num(p.sub_grupo), preco: num(p.preco), custo: num(p.custo),
        minimo: num(p.minimo), inativo: p.inativo, barras: p.barras, saldo: r2(p.saldo), vendas_30d: num(p.vendas_30d),
        ult_entrada: p.ult_entrada, ult_custo: num(p.ult_custo), ult_contagem: p.ult_contagem,
      })),
    });
  } catch (e) {
    console.error('❌ Erro ao listar o estoque:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar o estoque' });
  }
});

// ============================================================
// GET /api/estoque/produto/:cod  -> últimos 150 movimentos, com o saldo depois de cada um
// ============================================================
router.get('/produto/:cod', async (req, res) => {
  const cod = Number(req.params.cod);
  if (!Number.isInteger(cod) || cod <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Produto inválido' });
  try {
    const [saldo, movs] = await Promise.all([
      pool.query(`SELECT saldo FROM (${SALDO_ESTOQUE_SQL('$1')}) s WHERE s.cod = $2`, [LOCAL, cod]),
      pool.query(`
        SELECT m.*, to_char(m.d, 'YYYY-MM-DD"T"HH24:MI') AS dtxt, c."Cliente_Nome" AS cliente FROM (
          SELECT 'aberta' AS sit, "Código" AS id, "Cod_Comanda" AS comanda, "Cliente_Cod" AS cli, "Data_Lancamento" AS d,
                 "Quant_Prod" AS q, "Preco_unit" AS pu, "Observacao" AS obs
            FROM public."P_BOAT_z_12_Comandas" WHERE "Título" = $1 AND "Produto_Cod" = $2
          UNION ALL
          SELECT 'fechada', "Código", "Cod_Comanda", "Cliente_Cod", "Data_Lancamento", "Quant_Prod", "Preco_unit", "Observacao"
            FROM public."P_BOAT_z_12_Comandas_Fecha" WHERE "Título" = $1 AND "Produto_Cod" = $2) m
        LEFT JOIN public."Cliente" c ON c."Codigo" = m.cli
        ORDER BY m.d DESC NULLS LAST, m.id DESC LIMIT 150`, [LOCAL, cod]),
    ]);
    let atual = r2(saldo.rows[0]?.saldo || 0);
    const tipo = (cli, q) => (cli === CLI.entrada ? 'entrada' : cli === CLI.saida ? 'saida' : cli === CLI.ajuste ? 'ajuste' : cli === CLI.transferencia ? 'transferencia' : q < 0 ? 'devolucao' : 'venda');
    const movimentos = movs.rows.map((m) => {
      const q = Number(m.q || 0), cli = Number(m.cli);
      const it = { tipo: tipo(cli, q), data: m.dtxt, comanda: num(m.comanda), cliente_cod: cli,
        cliente: m.cliente, mov: r2(-q), unit: num(m.pu), obs: m.obs, saldo_depois: atual };
      atual = r2(atual + q);
      return it;
    });
    res.json({ sucesso: true, saldo: r2(saldo.rows[0]?.saldo || 0), movimentos });
  } catch (e) {
    console.error('❌ Erro ao ler os movimentos do produto:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao ler os movimentos do produto' });
  }
});

// ============================================================
// POST /api/estoque/entrada  { itens: [{ produto, quant, custo }], obs }
// ============================================================
router.post('/entrada', async (req, res) => {
  if (!podeEntrada(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode lançar entrada de estoque.' });
  const obs = limpa(req.body?.obs, 150);
  const itens = (Array.isArray(req.body?.itens) ? req.body.itens : []).map((i) => ({ produto: Number(i?.produto), quant: lerNum(i?.quant), custo: lerNum(i?.custo) }));
  if (!itens.length || itens.length > 200) return res.status(400).json({ sucesso: false, mensagem: 'Inclua pelo menos um produto.' });
  for (const i of itens) {
    if (!Number.isInteger(i.produto)) return res.status(400).json({ sucesso: false, mensagem: 'Produto inválido.' });
    if (!qtdOk(i.quant)) return res.status(400).json({ sucesso: false, mensagem: 'Quantidade inválida: número positivo com até 2 casas.' });
    if (Number.isNaN(i.custo)) i.custo = null;
    else if (!qtdOk(i.custo, true)) return res.status(400).json({ sucesso: false, mensagem: 'Custo unitário inválido.' });
  }
  let client;
  try {
    client = await getClient();
    await iniciar(client);
    const prods = await produtosPorCodigo(client, itens.map((i) => i.produto));
    const falta = itens.find((i) => !prods.has(i.produto));
    if (falta) throw falha(404, `Produto ${falta.produto} não encontrado entre os produtos de estoque.`);
    const comanda = await comandaDoEstoque(client, CLI.entrada);
    for (const i of itens) {
      const p = prods.get(i.produto);
      const unit = i.custo !== null ? r2(i.custo) : r2(p.custo || 0);
      await inserirLinha(client, { comanda, cli: CLI.entrada, produto: i.produto, descricao: p.descricao, quant: -i.quant, unit,
        obs: limpa(`Entrada${obs ? ': ' + obs : ''} — ${quem(req)}`, 250) });
    }
    await client.query('COMMIT');
    console.log(`📥 Estoque: entrada de ${itens.length} produto(s) na comanda ${comanda} — ${req.usuario.email}`);
    res.status(201).json({ sucesso: true, comanda, itens: itens.length });
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroGravacao(res, e, 'lançar a entrada de estoque');
  } finally {
    if (client) client.release();
  }
});

// ============================================================
// POST /api/estoque/saida  { itens: [{ produto, quant }], motivo, obs }
// ============================================================
router.post('/saida', async (req, res) => {
  if (!podeSaida(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode lançar saída de estoque.' });
  const motivo = String(req.body?.motivo || '');
  const obs = limpa(req.body?.obs, 150);
  if (!MOTIVOS_SAIDA.includes(motivo)) return res.status(400).json({ sucesso: false, mensagem: 'Escolha o motivo da saída.' });
  if (motivo === 'Outro' && !obs) return res.status(400).json({ sucesso: false, mensagem: 'Com o motivo "Outro", explique na observação.' });
  const itens = (Array.isArray(req.body?.itens) ? req.body.itens : []).map((i) => ({ produto: Number(i?.produto), quant: lerNum(i?.quant) }));
  if (!itens.length || itens.length > 200) return res.status(400).json({ sucesso: false, mensagem: 'Inclua pelo menos um produto.' });
  for (const i of itens) {
    if (!Number.isInteger(i.produto)) return res.status(400).json({ sucesso: false, mensagem: 'Produto inválido.' });
    if (!qtdOk(i.quant)) return res.status(400).json({ sucesso: false, mensagem: 'Quantidade inválida: número positivo com até 2 casas.' });
  }
  let client;
  try {
    client = await getClient();
    await iniciar(client);
    const prods = await produtosPorCodigo(client, itens.map((i) => i.produto));
    const falta = itens.find((i) => !prods.has(i.produto));
    if (falta) throw falha(404, `Produto ${falta.produto} não encontrado entre os produtos de estoque.`);
    const comanda = await comandaDoEstoque(client, CLI.saida);
    for (const i of itens) {
      const p = prods.get(i.produto);
      await inserirLinha(client, { comanda, cli: CLI.saida, produto: i.produto, descricao: p.descricao, quant: i.quant, unit: r2(p.custo || 0),
        obs: limpa(`Saída: ${motivo}${obs ? ' — ' + obs : ''} — ${quem(req)}`, 250) });
    }
    await client.query('COMMIT');
    console.log(`📤 Estoque: saída (${motivo}) de ${itens.length} produto(s) na comanda ${comanda} — ${req.usuario.email}`);
    res.status(201).json({ sucesso: true, comanda, itens: itens.length });
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroGravacao(res, e, 'lançar a saída de estoque');
  } finally {
    if (client) client.release();
  }
});

// ============================================================
// POST /api/estoque/contagem  { itens: [{ produto, contado }], obs }
// Lança no ESTOQUE AJUSTE a diferença (saldo do sistema na hora de gravar − contado).
// ============================================================
router.post('/contagem', async (req, res) => {
  if (!podeAjuste(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode gravar contagem (ajuste) de estoque.' });
  const obs = limpa(req.body?.obs, 100);
  const itens = (Array.isArray(req.body?.itens) ? req.body.itens : []).map((i) => ({ produto: Number(i?.produto), contado: lerNum(i?.contado) }));
  if (!itens.length || itens.length > 500) return res.status(400).json({ sucesso: false, mensagem: 'Preencha a quantidade contada de pelo menos um produto.' });
  if (new Set(itens.map((i) => i.produto)).size !== itens.length) return res.status(400).json({ sucesso: false, mensagem: 'Produto repetido na contagem.' });
  for (const i of itens) {
    if (!Number.isInteger(i.produto)) return res.status(400).json({ sucesso: false, mensagem: 'Produto inválido.' });
    if (!qtdOk(i.contado, true)) return res.status(400).json({ sucesso: false, mensagem: 'Quantidade contada inválida: zero ou positivo, até 2 casas.' });
  }
  let client;
  try {
    client = await getClient();
    await iniciar(client);
    const cods = itens.map((i) => i.produto);
    const prods = await produtosPorCodigo(client, cods);
    const falta = itens.find((i) => !prods.has(i.produto));
    if (falta) throw falha(404, `Produto ${falta.produto} não encontrado entre os produtos de estoque.`);
    const saldos = new Map((await client.query(`SELECT cod, saldo FROM (${SALDO_ESTOQUE_SQL('$1')}) s WHERE s.cod = ANY($2::int[])`, [LOCAL, cods])).rows
      .map((s) => [Number(s.cod), r2(s.saldo)]));
    const comanda = await comandaDoEstoque(client, CLI.ajuste);
    const resultado = [];
    for (const i of itens) {
      const p = prods.get(i.produto), sistema = saldos.get(i.produto) || 0, dif = r2(sistema - i.contado);   // linha positiva tira do estoque
      await inserirLinha(client, { comanda, cli: CLI.ajuste, produto: i.produto, descricao: p.descricao, quant: dif, unit: r2(p.custo || 0),
        obs: limpa(`Contagem: sistema ${String(sistema).replace('.', ',')}, contado ${String(i.contado).replace('.', ',')}${obs ? ' — ' + obs : ''} — ${quem(req)}`, 250) });
      resultado.push({ produto: i.produto, sistema, contado: i.contado, diferenca: r2(i.contado - sistema) });
    }
    await client.query('COMMIT');
    console.log(`⚖️ Estoque: contagem de ${itens.length} produto(s) na comanda ${comanda} — ${req.usuario.email}`);
    res.status(201).json({ sucesso: true, comanda, resultado });
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroGravacao(res, e, 'gravar a contagem');
  } finally {
    if (client) client.release();
  }
});

// ============================================================
// ⏻ ATIVAR / DESATIVAR PRODUTO — V.2612081000 (pedido do Ricardo, 08/12/2026, na aba Contagem)
// POST /api/estoque/ativo  { produto, ativo: true|false }
// Grava Produto."Inativo" (o mesmo campo do Access e da tela de Produtos) e "Modificado".
// O cadastro tem códigos repetidos: muda todas as linhas do código nos grupos de estoque, para não ficarem diferentes.
// Produto inativo some da busca de "Lançar produto" nas comandas e do PDV; o saldo e o histórico não mudam.
// ============================================================
router.post('/ativo', async (req, res) => {
  if (!podeAtivar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode ativar ou desativar produtos.' });
  const produto = Number(req.body?.produto), ativo = req.body?.ativo;
  if (!Number.isInteger(produto) || typeof ativo !== 'boolean') return res.status(400).json({ sucesso: false, mensagem: 'Pedido inválido.' });
  let client;
  try {
    client = await getClient();
    await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
    const r = await client.query(`
      UPDATE public."Produto" SET "Inativo" = $2, "Modificado" = now()
       WHERE "Codigo" = $1 AND "Grupo" = ANY($3::int[]) AND NOT ("Codigo" = ANY($4::int[])) AND COALESCE("Inativo", false) <> $2
       RETURNING "ID", "descrição" AS descricao`, [produto, !ativo, Object.keys(GRUPOS).map(Number), FORA]);
    if (!r.rowCount) {
      const existe = (await client.query(`SELECT 1 FROM public."Produto" WHERE "Codigo" = $1 AND "Grupo" = ANY($2::int[]) AND NOT ("Codigo" = ANY($3::int[]))`,
        [produto, Object.keys(GRUPOS).map(Number), FORA])).rowCount;
      await client.query('ROLLBACK');
      return res.status(existe ? 409 : 404).json({ sucesso: false, mensagem: existe ? `O produto já estava ${ativo ? 'ativo' : 'inativo'}. Atualize a tela.` : 'Produto não encontrado entre os produtos de estoque.' });
    }
    await client.query('COMMIT');
    console.log(`⏻ Estoque: produto ${produto} (${r.rows[0].descricao}) ${ativo ? 'ATIVADO' : 'DESATIVADO'} — ${r.rowCount} linha(s) — ${req.usuario.email}`);
    res.json({ sucesso: true, produto, ativo, descricao: r.rows[0].descricao, linhas: r.rowCount });
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroGravacao(res, e, ativo ? 'ativar o produto' : 'desativar o produto');
  } finally {
    if (client) client.release();
  }
});

export default router;
