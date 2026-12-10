// ============================================================
// ORDENS DE SERVIÇO (OS) — V.2612011400 — etapa 1: consultar e fechar
//
// Tabela P_BOAT_9_OS (a mesma do Access, formulários PB_OS_mostra / PB_OS_mostra_Fecha):
//   Código            chave (o site usa sempre o Código; OS_Numero tem repetidos)
//   OS_Numero         número mostrado (nas OS novas = Código)
//   OS_Dt             abertura            (Access grava hora LOCAL como UTC: ler/gravar em UTC)
//   Num_Emb_PB        embarcação (= P_BOAT_1_Embarcacao."Num_PB")
//   OS_obs            texto de abertura
//   OS_Dt_Fechamento  fechamento (NULL = aberta)
//   OS_obs_Fechamento histórico do fechamento
//   Tipo              'SAIDA'/'SAÍDA' (uma por saída), 'OS' (manual ou de atividade vencida), NULL (antigas)
//   data_Agenda, ID_Saida  saída que originou a OS
//
// Tipos mostrados no site:
//   saida      Tipo SAIDA/SAÍDA
//   atividade  Tipo OS com texto "702_1211_19d" (embarcação_ddmm da última atividade_dias)
//   manual     Tipo OS feita no formulário "ORDEM_DE_SERVIÇO/REGISTRO"
//
// Fechar (igual ao Access):
//   1. checklist: para cada atividade marcada, INSERT SM_26_Emb_Ativ_Movimento com Obs "Fecha_OS" (SM_42_Ativ_Chek_Atv_Inc)
//   2. UPDATE da OS: OS_Dt_Fechamento = agora; OS_obs_Fechamento = histórico anterior + data/hora + texto (PB_OS_Fechamento)
//   O texto é obrigatório. Pode fechar junto outras OS abertas da mesma embarcação, com o mesmo texto.
// Cópia local: OS_LIBERAR_GRAVACAO=sim libera só o fechamento de OS no banco somente leitura.
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { NOME_EMB } from '../db/nomeEmb.js';   // nome de exibição (sem nome -> modelo + cor)
import { autenticar } from '../middlewares/auth.js';
import { pode, podeAlgum } from '../config/acessos.js';   // V.2612021500: acesso por menu
import { numeroNovaComanda } from './comandas.js';

const router = express.Router();
router.use(autenticar);

const GRUPO_DONO = 1;
const podeVer = (req, res, next) => {
  if (req.usuario.nivel_acesso === 'SUPER_ADMIN' || req.usuario.id_grupo === GRUPO_DONO) return next();
  return res.status(403).json({ sucesso: false, mensagem: 'Acesso negado às ordens de serviço' });
};
const NIVEIS_EDICAO = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA', 'OPERADOR'];
const podeEditar = (u) => pode(u, 'op.os', 'alterar');
const ADMINS = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA'];
const OS_LIBERAR_GRAVACAO = String(process.env.OS_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';

const n = (v) => (v === null || v === undefined ? null : Number(v));
const LOC = (col) => `to_char(${col} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI')`;
const AGORA_LOCAL = `(now() AT TIME ZONE 'America/Sao_Paulo')`;
const AGORA_ACCESS = `(${AGORA_LOCAL} AT TIME ZONE 'UTC')`;
const RE_ATIV = `'^[0-9]+_[0-9]{4}_[0-9]+d$'`;
const CLASSE = `CASE WHEN o."Tipo" IN ('SAIDA', 'SAÍDA') THEN 'saida'
                     WHEN o."Tipo" = 'OS' AND o."OS_obs" ~ ${RE_ATIV} THEN 'atividade'
                     WHEN o."Tipo" = 'OS' AND o."OS_obs" LIKE '🔁ROTINA%' THEN 'rotina'
                     WHEN o."Tipo" = 'OS' THEN 'manual' ELSE 'outra' END`;
// Local pelo plano ATUAL da embarcação (regra do Access, vw_PB_OS_mostra_base) + Eventual e Cancelado separados (V.2612011530)
const ONDE = `CASE WHEN e."Plano_Contrato" = 'Cancelado' THEN 'CANCELADO'
                   WHEN e."Plano_Contrato" IN ('Eventual', 'Eventual_ctg') THEN 'EVENTUAL'
                   WHEN lower(right(COALESCE(e."Plano_Contrato", ''), 3)) = 'ctg' THEN 'CTG' ELSE 'GRACIOSA' END`;
const DIAS_ABERTA = `floor(extract(epoch FROM (${AGORA_LOCAL} - (o."OS_Dt" AT TIME ZONE 'UTC'))) / 86400)::int`;

// ------------------------------------------------------------
// WhatsApp pelo robô (V.2612011900): o site só coloca a mensagem na fila do robô
// (public.wpp_fila_agenda, status 'pendente'), como o próprio robô e o Access fazem.
// Grupo da embarcação: wpp_grupos_agenda por PB + cota; sem cota igual, o grupo único da embarcação
// ou o grupo "geral" (cota vazia) — mesma regra do robô (/testar-rota-grupo).
// ------------------------------------------------------------
export async function gruposDaEmb(db, pb) {
  const r = await db.query(`
    SELECT grupowppid AS id, cota, nomegrupowpp AS nome FROM public.wpp_grupos_agenda
    WHERE pb = $1 AND COALESCE(grupowppid, '') <> '' ORDER BY cota NULLS FIRST, nomegrupowpp`, [pb]);
  return r.rows;
}
export function grupoSugerido(grupos, cota) {
  const c = String(cota || '').trim().toUpperCase();
  if (c) { const g = grupos.find((x) => String(x.cota || '').trim().toUpperCase() === c); if (g) return g.id; }
  if (grupos.length === 1) return grupos[0].id;
  const geral = grupos.find((x) => !String(x.cota || '').trim());
  return geral ? geral.id : null;
}
// Valida o pedido { enviar_wpp, grupo_id } contra os grupos da embarcação; devolve o id do grupo ou null
export async function grupoDoPedido(db, pb, corpo) {
  if (!corpo?.enviar_wpp) return { grupo: null };
  const id = String(corpo.grupo_id || '').trim();
  if (!id) return { erro: 'Escolha o grupo do WhatsApp (ou desmarque o envio).' };
  const ok = (await gruposDaEmb(db, pb)).some((g) => g.id === id);
  return ok ? { grupo: id } : { erro: 'Este grupo do WhatsApp não é desta embarcação.' };
}
export async function enfileirarWpp(db, grupo, mensagem) {
  await db.query(`INSERT INTO public.wpp_fila_agenda (grupo_id, mensagem, status, criado_em)
                  VALUES ($1, $2, 'pendente', NOW() AT TIME ZONE 'America/Sao_Paulo')`, [grupo, mensagem]);
}

async function gravacaoLiberada() {
  if (OS_LIBERAR_GRAVACAO) return true;
  const r = await pool.query('SHOW default_transaction_read_only');
  return r.rows[0].default_transaction_read_only !== 'on';
}

// ------------------------------------------------------------
// GET /api/os?situacao=abertas|fechadas|todas&tipo=saida|atividade|manual&onde=CTG|GRACIOSA&q=texto
// Abertas: todas (algumas centenas). Fechadas: as 300 mais recentes que combinam com o filtro.
// ------------------------------------------------------------
router.get('/', podeVer, async (req, res) => {
  const situacao = ['abertas', 'fechadas', 'todas'].includes(req.query.situacao) ? req.query.situacao : 'abertas';
  const tipo = ['saida', 'atividade', 'rotina', 'manual'].includes(req.query.tipo) ? req.query.tipo : '';
  const onde = ['CTG', 'GRACIOSA', 'EVENTUAL', 'CANCELADO'].includes(req.query.onde) ? req.query.onde : '';
  const q = String(req.query.q || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const cond = [];
  const par = [];
  if (situacao === 'abertas') cond.push(`o."OS_Dt_Fechamento" IS NULL`);
  if (situacao === 'fechadas') cond.push(`o."OS_Dt_Fechamento" IS NOT NULL`);
  if (tipo) { par.push(tipo); cond.push(`(${CLASSE}) = $${par.length}`); }
  if (onde) { par.push(onde); cond.push(`(${ONDE}) = $${par.length}`); }
  if (q) {
    if (/^\d{1,7}$/.test(q)) {
      par.push(Number(q));
      cond.push(`(o."Num_Emb_PB" = $${par.length} OR o."OS_Numero" = $${par.length} OR o."Código" = $${par.length})`);
    } else {
      par.push('%' + q + '%');
      const i = par.length;
      cond.push(`(e."Nome_Embar" ILIKE $${i} OR c."Cliente_Nome" ILIKE $${i} OR c."Conjuge_Nome" ILIKE $${i} OR o."OS_obs" ILIKE $${i} OR o."OS_obs_Fechamento" ILIKE $${i})`);
    }
  }
  const limite = situacao === 'abertas' ? 2000 : 300;
  try {
    const r = await pool.query(`
      SELECT o."Código" AS codigo, COALESCE(o."OS_Numero", o."Código") AS numero, ${CLASSE} AS classe, o."Tipo" AS tipo,
             ${LOC('o."OS_Dt"')} AS aberta_em, ${LOC('o."OS_Dt_Fechamento"')} AS fechada_em, ${DIAS_ABERTA} AS dias,
             o."Num_Emb_PB" AS pb, ${NOME_EMB('e')} AS embarcacao, e."Tipo_Embar" AS tipo_emb, ${ONDE} AS onde,
             c."Cliente_Nome" AS dono, left(o."OS_obs", 400) AS obs, right(o."OS_obs_Fechamento", 200) AS obs_fech,
             ${LOC('o."data_Agenda"')} AS agenda, o."ID_Saida" AS id_saida
      FROM public."P_BOAT_9_OS" o
      LEFT JOIN public."P_BOAT_1_Embarcacao" e ON e."Num_PB" = o."Num_Emb_PB"
      LEFT JOIN public."Cliente" c ON c."Codigo"::double precision = e."Cod_Cliente"
      ${cond.length ? 'WHERE ' + cond.join(' AND ') : ''}
      ORDER BY ${situacao === 'abertas' ? 'o."OS_Dt" ASC, o."Código"' : 'COALESCE(o."OS_Dt_Fechamento", o."OS_Dt") DESC, o."Código" DESC'}
      LIMIT ${limite}`, par);
    const resumo = await pool.query(`
      SELECT ${CLASSE} AS classe, count(*) AS qtd, count(*) FILTER (WHERE ${DIAS_ABERTA} > 30) AS antigas
      FROM public."P_BOAT_9_OS" o WHERE o."OS_Dt_Fechamento" IS NULL GROUP BY 1`);
    res.json({
      sucesso: true,
      pode_editar: podeEditar(req.usuario),
      admin: pode(req.usuario, 'op.os.fechar_lote', 'sim'),
      gravacao: await gravacaoLiberada(),
      limite, os: r.rows.map((x) => ({ ...x, codigo: n(x.codigo), numero: n(x.numero), pb: n(x.pb), dias: n(x.dias), id_saida: n(x.id_saida) })),
      abertas: Object.fromEntries(resumo.rows.map((x) => [x.classe, { qtd: n(x.qtd), antigas: n(x.antigas) }])),
    });
  } catch (erro) {
    console.error('❌ Erro ao listar OS:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar as ordens de serviço' });
  }
});

// ============================================================
// ABASTECIMENTO — V.2612011800
// Igual ao formulário PB_03_Embarcacao_Ordem_SERVIÇO_VB do Access (btnSalvarOS_Click), com 2 diferenças
// pedidas pelo Ricardo: a OS fica ABERTA (o Access fecha na hora) e NÃO gera conta a receber/Asaas.
// Numa só transação (tudo ou nada):
//   1. OS em P_BOAT_9_OS (Tipo 'OS', OS_Numero = Código, texto no formato da mensagem do Access)
//   2. saída de combustível em P_BOAT_8_Combistivel_Mov (Quant negativa, Vl_Total positivo,
//      Estoque_Atual = último - litros e Leitura_calculada = última + litros, do mesmo tipo)
//   3. linha "Abastecimento <tipo>" (produto 0) na comanda aberta mais recente de QUEM USOU a embarcação
//      (DT_Encerramento nulo, como VerificarComandaAberta); sem comanda aberta, cria uma nova.
// Preço: o último cadastrado de cada tipo em P_BOAT_7_Combistivel.
// ============================================================
const MARCA_COMPLETAR = '⛽ - *Completar tanque*';   // V.2612091900: OS de "completar tanque" (sem litros até a conclusão)
const SQL_PRECOS = `SELECT DISTINCT ON ("Tipo") "Tipo" AS tipo, "Preco_litro" AS preco
                    FROM public."P_BOAT_7_Combistivel" WHERE COALESCE(trim("Tipo"), '') <> '' AND "Preco_litro" > 0
                    ORDER BY "Tipo", "Código" DESC`;

// GET /api/os/combustiveis — tipos e preço atual por litro
router.get('/combustiveis', podeVer, async (req, res) => {
  try {
    const r = await pool.query(SQL_PRECOS);
    res.json({ sucesso: true, pode_editar: pode(req.usuario, 'op.abastecimento', 'alterar'), gravacao: await gravacaoLiberada(), combustiveis: r.rows.map((x) => ({ tipo: x.tipo, preco: n(x.preco) })) });
  } catch (erro) {
    console.error('❌ Erro ao listar combustíveis:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os combustíveis' });
  }
});

const fmtNum = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dec2 = (v) => Number.isFinite(v) && v > 0 && v < 100000 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const numeroDoCorpo = (v) => { const t = String(v ?? '').trim(); return t === '' ? NaN : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); };

// GET /api/os/grupos/:pb?cota=X — grupos do WhatsApp da embarcação + o sugerido para a cota
router.get('/grupos/:pb', podeVer, async (req, res) => {
  const pb = Number(req.params.pb);
  if (!Number.isInteger(pb) || pb <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Embarcação inválida' });
  try {
    const grupos = await gruposDaEmb(pool, pb);
    res.json({ sucesso: true, grupos, sugerido: grupoSugerido(grupos, req.query.cota) });
  } catch (erro) {
    console.error('❌ Erro ao listar grupos:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os grupos do WhatsApp' });
  }
});

// ⛽ Saída de combustível + linha na comanda de quem usou — V.2612091900 (separado para o "completar tanque" usar na conclusão)
//   1. P_BOAT_8_Combistivel_Mov: Quant negativa, Vl_Total positivo, Estoque_Atual = último - litros, Leitura_calculada = última + litros
//   2. comanda aberta mais recente do cliente (DT_Encerramento nulo), ou uma nova: linha "Abastecimento <tipo>" (produto 0)
async function lancarCombustivelEComanda(client, { os, pb, cliente, tipo, preco, litros, total, obs }) {
  // uma de cada vez, para o estoque e a leitura não se cruzarem
  await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_combustivel'))`);
  const ult = (await client.query(`
    SELECT COALESCE("Estoque_Atual", 0) AS est, COALESCE("Leitura_calculada", 0) AS leit
    FROM public."P_BOAT_8_Combistivel_Mov" WHERE "Tipo_comb" = $1 ORDER BY "Código" DESC LIMIT 1`, [tipo])).rows[0] || { est: 0, leit: 0 };
  await client.query(`
    INSERT INTO public."P_BOAT_8_Combistivel_Mov"
      ("Num_OS", "Dt_OS", "Cod_Emb_PB", "Cod_proprietario", "Tipo_comb", "Vl_Litro", "Vl_Total", "Quant", "Estoque_Atual", "Leitura_calculada")
    VALUES ($1, ${AGORA_ACCESS}, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [os, pb, cliente, tipo, preco, total, -litros, Number(ult.est) - litros, Number(ult.leit) + litros]);

  // comanda de quem usou: a aberta mais recente, ou uma nova
  let comanda = n((await client.query(`
    SELECT max("Cod_Comanda") AS c FROM public."P_BOAT_z_12_Comandas" WHERE "Cliente_Cod" = $1 AND "DT_Encerramento" IS NULL`, [cliente])).rows[0].c);
  const nova = !comanda;
  if (nova) comanda = await numeroNovaComanda(client);
  await client.query(`
    INSERT INTO public."P_BOAT_z_12_Comandas"
      ("Cod_Comanda", "Cliente_Cod", "Autorizado_Cod", "OS_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod", "Quant_Prod", "Preco_unit",
       "Preco_Total", "Pagamentos", "Produto_Desc", "Observacao", "Título", "Arquivada", "Fechada_Comanda")
    VALUES ($1, $2, $2, $3, $4, ${AGORA_LOCAL}, 0, $5, $6, $7, 0, $8, $9, 'CTG', false, false)`,
    [comanda, cliente, os, pb, litros, preco, total, `Abastecimento ${tipo}`, `OS ${os}${obs ? ' — ' + obs : ''}`.slice(0, 250)]);

  return { comanda, nova };
}

// POST /api/os/abastecimento  { pb, cliente, tipo, litros | valor | completar: true, obs, enviar_wpp, grupo_id }
// V.2612091900: completar = "completar tanque": a OS nasce aberta SEM litros, sem combustível e sem comanda;
//   tudo isso é lançado na conclusão, com os litros que entraram (POST /:codigo/concluir-abastecimento).
router.post('/abastecimento', podeVer, async (req, res) => {
  if (!pode(req.usuario, 'op.abastecimento', 'alterar')) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode registrar abastecimento.' });
  const pb = Number(req.body?.pb);
  const cliente = Number(req.body?.cliente);
  const tipo = String(req.body?.tipo ?? '').trim();
  const litrosIn = numeroDoCorpo(req.body?.litros);
  const valorIn = numeroDoCorpo(req.body?.valor);
  const obs = String(req.body?.obs ?? '').replace(/\s+/g, ' ').trim();
  const completar = req.body?.completar === true;
  if (!Number.isInteger(pb) || pb <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Embarcação inválida.' });
  if (!Number.isInteger(cliente) || cliente <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Escolha quem abasteceu (proprietário ou autorizado).' });
  if (!tipo) return res.status(400).json({ sucesso: false, mensagem: 'Escolha o combustível.' });
  if (!completar && Number.isNaN(litrosIn) === Number.isNaN(valorIn)) return res.status(400).json({ sucesso: false, mensagem: 'Informe os litros OU o valor em R$.' });
  if (!Number.isNaN(litrosIn) && !dec2(litrosIn)) return res.status(400).json({ sucesso: false, mensagem: 'Litros: número positivo com até 2 casas decimais.' });
  if (!Number.isNaN(valorIn) && !dec2(valorIn)) return res.status(400).json({ sucesso: false, mensagem: 'Valor: número positivo com até 2 casas decimais.' });
  if (obs.length > 300) return res.status(400).json({ sucesso: false, mensagem: 'Observação muito longa (máx. 300 caracteres).' });
  const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();

  let client;
  try {
    client = await getClient();
    await client.query(OS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');

    // preço atual do tipo
    const preco = (await client.query(SQL_PRECOS)).rows.map((x) => ({ tipo: x.tipo, preco: n(x.preco) })).find((x) => x.tipo === tipo);
    if (!preco) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Combustível sem preço cadastrado.' }); }
    // litros × preço (ou valor ÷ preço, como o campo "Abastecer R$" do Access)
    const litros = completar ? null : Number.isNaN(litrosIn) ? Math.round((valorIn / preco.preco) * 100) / 100 : litrosIn;
    const total = completar ? null : Number.isNaN(litrosIn) ? valorIn : Math.round(litros * preco.preco * 100) / 100;
    if (!completar && !(litros > 0)) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Valor pequeno demais para o preço do litro.' }); }

    // embarcação + pessoa (proprietário ou autorizado ativo desta embarcação)
    const e = (await client.query(`
      SELECT e."Num_PB" AS pb, ${NOME_EMB('e')} AS nome, e."Tipo_Embar" AS tipo, e."Modelo" AS modelo, e."Pés" AS pes, e."Cor" AS cor,
             e."Cod_Cliente" AS dono
      FROM public."P_BOAT_1_Embarcacao" e WHERE e."Num_PB" = $1 ORDER BY e."Código" LIMIT 1`, [pb])).rows[0];
    if (!e) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Embarcação não encontrada.' }); }
    const pessoa = (await client.query(`
      SELECT c."Codigo" AS cod, c."Cliente_Nome" AS nome,
             (SELECT a."Gropo_letra" FROM public."P_BOAT_4_Autorizados" a
               WHERE a."Cod_Pessoa"::bigint = c."Codigo"::bigint AND a."Cod_Embarcacao"::bigint = $2
                 AND a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL ORDER BY a."Código" LIMIT 1) AS cota,
             (c."Codigo"::bigint = $3::bigint OR EXISTS (
                SELECT 1 FROM public."P_BOAT_4_Autorizados" a WHERE a."Cod_Pessoa"::bigint = c."Codigo"::bigint AND a."Cod_Embarcacao"::bigint = $2
                  AND a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL)) AS da_embarcacao
      FROM public."Cliente" c WHERE c."Codigo" = $1`, [cliente, pb, n(e.dono) || 0])).rows[0];
    if (!pessoa) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Cliente não encontrado.' }); }
    if (!pessoa.da_embarcacao) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Esta pessoa não é proprietária nem autorizada desta embarcação.' }); }
    const wpp = await grupoDoPedido(client, pb, req.body);
    if (wpp.erro) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: wpp.erro }); }

    // 1) OS (aberta) — texto no formato da mensagem do Access (BuildMsgWPP_OS)
    const agora = (await client.query(`SELECT to_char(${AGORA_LOCAL}, 'HH24:MI:SS') AS h`)).rows[0].h;
    const textoOS = [
      '🗒️ORDEM_DE_SERVIÇO/REGISTRO', '',
      `🛥 ${pb}) Cota nº ${pessoa.cota || '-'})`,
      [String(e.tipo || '').toUpperCase(), String(e.nome || '').toUpperCase()].filter(Boolean).join(' - '),
      ...(e.modelo ? [String(e.modelo).toUpperCase()] : []),
      `Pés_${n(e.pes) || 0}${e.cor ? ' ' + String(e.cor).toUpperCase() : ''}`,
      `🙋 \`\`\`${pessoa.nome}\`\`\``,
      completar ? MARCA_COMPLETAR : `⛽ - *${fmtNum(litros)} litros*`, '',
      `✍ _Abastecer *${tipo}*${obs ? '\r\n' + obs : ''}_`, '', '',
      '- - - - - logs da OS - - - - -', '',
    ].join('\r\n');
    const os = n((await client.query(`
      INSERT INTO public."P_BOAT_9_OS" ("OS_Dt", "Num_Emb_PB", "Tipo", "OS_obs")
      VALUES (${AGORA_ACCESS}, $1, 'OS', $2) RETURNING "Código"`, [pb, textoOS])).rows[0]['Código']);
    await client.query(`UPDATE public."P_BOAT_9_OS" SET "OS_Numero" = "Código" WHERE "Código" = $1`, [os]);

    let comanda = null, nova = false;
    if (!completar) ({ comanda, nova } = await lancarCombustivelEComanda(client, { os, pb, cliente, tipo, preco: preco.preco, litros, total, obs }));

    // registro técnico no fim do texto da OS (como o log do Access)
    const mensagem = textoOS.split('- - - - - logs da OS')[0].trim();
    if (wpp.grupo) await enfileirarWpp(client, wpp.grupo, mensagem);
    const log = [...(wpp.grupo ? [`${agora} - Mensagem colocada na fila do robô para o grupo do WhatsApp.`] : []),
      ...(completar ? [`${agora} - Completar tanque: cliente ${cliente}. Combustível e comanda serão lançados na conclusão, com os litros abastecidos.`]
        : [`${agora} - Comanda ${nova ? 'NOVA' : 'ABERTA'} nº ${comanda} ${nova ? 'gerada' : 'utilizada'}.`, `${agora} - Movimento de combustível registrado.`]),
      `${agora} - OS nº ${os} gravada pelo site (${quem}). OS deixada aberta.`].join('\r\n');
    await client.query(`UPDATE public."P_BOAT_9_OS" SET "OS_obs" = "OS_obs" || $2 WHERE "Código" = $1`, [os, log]);

    await client.query('COMMIT');
    console.log(completar ? `⛽ Completar tanque OS ${os}: PB ${pb}, ${tipo} (cliente ${cliente}) — ${req.usuario.email}`
      : `⛽ Abastecimento OS ${os}: PB ${pb}, ${litros} L ${tipo} = ${total} → comanda ${comanda} (cliente ${cliente}) — ${req.usuario.email}`);
    res.status(201).json({ sucesso: true, os, completar, comanda, comanda_nova: nova, litros, preco: preco.preco, total, tipo, mensagem, wpp_enviado: !!wpp.grupo });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use OS_LIBERAR_GRAVACAO=sim no .env.' });
    console.error('❌ Erro ao registrar abastecimento:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao registrar o abastecimento. Nada foi gravado.' });
  } finally {
    if (client) client.release();
  }
});

// ============================================================
// CONCLUIR ABASTECIMENTO (com litros reais / desistência) — V.2612012100
// POST /api/os/:codigo/concluir-abastecimento  { litros, motivo, enviar_wpp, grupo_id }
//   litros = litros realmente abastecidos (0 = desistência). Se for menos que o lançado, estorna a diferença:
//     - comanda (se a linha do abastecimento ainda está ABERTA): linha negativa "Abastecimento <tipo> estorno"
//       (se a comanda já foi fechada/paga: não estorna, só avisa — acertar no caixa)
//     - combustível: ENTRADA (Quant +, Vl_Total −, como os estornos antigos), estoque + e leitura − a diferença
//   motivo: obrigatório quando abasteceu menos ou desistiu. Admin e Operador podem.
// ============================================================
router.post('/:codigo/concluir-abastecimento', podeVer, async (req, res) => {
  if (!pode(req.usuario, 'op.abastecimento', 'alterar')) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode concluir abastecimento.' });
  const codigo = Number(req.params.codigo);
  const reais = numeroDoCorpo(req.body?.litros);
  const motivo = String(req.body?.motivo ?? '').replace(/\s+/g, ' ').trim();
  if (!Number.isInteger(codigo) || codigo <= 0) return res.status(400).json({ sucesso: false, mensagem: 'OS inválida' });
  if (!Number.isFinite(reais) || reais < 0 || reais >= 100000 || Math.abs(reais * 100 - Math.round(reais * 100)) > 1e-6) {
    return res.status(400).json({ sucesso: false, mensagem: 'Litros abastecidos: número de 0 em diante, com até 2 casas decimais.' });
  }
  if (motivo.length > 500) return res.status(400).json({ sucesso: false, mensagem: 'Motivo muito longo (máx. 500 caracteres).' });
  const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();

  let client;
  try {
    client = await getClient();
    await client.query(OS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
    const o = (await client.query(`
      SELECT "Código" AS codigo, "Num_Emb_PB" AS pb, "OS_obs" AS obs, "OS_Dt_Fechamento" IS NOT NULL AS fechada, "Tipo" AS tipo
      FROM public."P_BOAT_9_OS" WHERE "Código" = $1 FOR UPDATE`, [codigo])).rows[0];
    const recusa = !o ? 'OS não encontrada.' : o.fechada ? 'Esta OS já foi fechada (talvez no Access). Atualize a tela.'
      : (o.tipo !== 'OS' || !String(o.obs || '').includes('⛽')) ? 'Esta OS não é de abastecimento.' : null;
    if (recusa) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: recusa }); }
    const pb = n(o.pb);

    // ⛽ COMPLETAR TANQUE — V.2612091900: só agora se sabe quantos litros entraram.
    // Lança a saída de combustível e a linha na comanda (preço atual do litro) e fecha a OS. 0 litros = desistência (nada a estornar).
    if (String(o.obs || '').includes(MARCA_COMPLETAR)) {
      const cliente = Number((String(o.obs).match(/Completar tanque: cliente (\d+)/) || [])[1]);
      const tipo = (String(o.obs).match(/Abastecer \*([^*]+)\*/) || [])[1];
      if (!cliente || !tipo) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Não achei o cliente ou o combustível desta OS: conclua pela janela de OS.' }); }
      const desistiu = reais === 0;
      if (desistiu && motivo.replace(/\s/g, '').length < 5) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Informe o motivo da desistência (pelo menos 5 letras).' }); }
      const wppC = await grupoDoPedido(client, pb, req.body);
      if (wppC.erro) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: wppC.erro }); }
      let lanc = null, preco = null, total = null;
      if (!desistiu) {
        preco = (await client.query(SQL_PRECOS)).rows.map((x) => ({ tipo: x.tipo, preco: n(x.preco) })).find((x) => x.tipo === tipo)?.preco;
        if (!preco) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: `Combustível "${tipo}" sem preço cadastrado.` }); }
        total = Math.round(reais * preco * 100) / 100;
        lanc = await lancarCombustivelEComanda(client, { os: codigo, pb, cliente, tipo, preco, litros: reais, total, obs: 'tanque completado' });
      }
      const texto = desistiu ? `❌ DESISTÊNCIA DO ABASTECIMENTO: ${motivo}`
        : `Abastecidos ${fmtNum(reais)} L de ${tipo} (tanque completado) × R$ ${fmtNum(preco)} = R$ ${fmtNum(total)}${motivo && motivo !== 'Abastecimento realizado' ? '. ' + motivo : ''}`;
      const extras = lanc ? `lançado na comanda ${lanc.comanda}${lanc.nova ? ' (nova)' : ''} · ${fmtNum(reais)} L saíram do estoque` : 'nada lançado (completar tanque)';
      await client.query(`
        UPDATE public."P_BOAT_9_OS"
           SET "OS_Dt_Fechamento" = ${AGORA_ACCESS},
               "OS_obs_Fechamento" = concat_ws(E'\r\n', NULLIF(trim("OS_obs_Fechamento"), ''), to_char(${AGORA_LOCAL}, 'DD/MM/YYYY HH24:MI:SS'), $2::text)
         WHERE "Código" = $1 AND "OS_Dt_Fechamento" IS NULL`,
        [codigo, `${texto}\r\n(${desistiu ? 'desistência registrada' : 'concluída'} pelo site por ${quem} · ${extras})`]);
      if (wppC.grupo) {
        const e = (await client.query(`SELECT ${NOME_EMB()} AS nome, "Tipo_Embar" AS tipo FROM public."P_BOAT_1_Embarcacao" WHERE "Num_PB" = $1 ORDER BY "Código" LIMIT 1`, [pb])).rows[0] || {};
        const emb = `🛥 ${pb}) ${[String(e.tipo || '').toUpperCase(), String(e.nome || '').toUpperCase()].filter(Boolean).join(' - ')}`;
        const msg = desistiu
          ? [`❌ *ABASTECIMENTO CANCELADO* (OS ${codigo})`, '', emb, `⛽ Completar tanque de ${tipo} — não abastecido`, `_Motivo: ${motivo}_`].join('\n')
          : [`✅ *ABASTECIMENTO CONCLUÍDO* (OS ${codigo})`, '', emb, `⛽ Tanque completado: *${fmtNum(reais)} litros* de ${tipo}`,
             ...(motivo && motivo !== 'Abastecimento realizado' ? [`_${motivo}_`] : [])].join('\n');
        await enfileirarWpp(client, wppC.grupo, msg);
      }
      await client.query('COMMIT');
      console.log(`⛽ OS ${codigo} completar tanque ${desistiu ? 'DESISTÊNCIA' : `concluída: ${reais} L × ${preco} = ${total} → comanda ${lanc.comanda}`} — ${req.usuario.email}`);
      return res.json({ sucesso: true, completar: true, desistencia: desistiu, litros: reais, preco, total, comanda: lanc?.comanda ?? null, comanda_nova: !!lanc?.nova, wpp_enviado: !!wppC.grupo });
    }

    // o que foi lançado: saída de combustível da OS
    const mov = (await client.query(`
      SELECT "Tipo_comb" AS tipo, "Vl_Litro" AS preco, -sum("Quant") AS litros, max("Cod_proprietario") AS pessoa
      FROM public."P_BOAT_8_Combistivel_Mov" WHERE "Num_OS" = $1 GROUP BY 1, 2`, [codigo])).rows[0];
    if (!mov || !(Number(mov.litros) > 0)) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Não achei a saída de combustível desta OS: conclua pela janela de OS.' }); }
    const pedidos = Math.round(Number(mov.litros) * 100) / 100;
    const preco = Number(mov.preco);
    if (reais > pedidos) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: `Não dá para concluir com mais litros que o lançado (${fmtNum(pedidos)} L). Para mais combustível, registre outro abastecimento.` }); }
    const diff = Math.round((pedidos - reais) * 100) / 100;
    if (diff > 0 && motivo.replace(/\s/g, '').length < 5) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: reais === 0 ? 'Informe o motivo da desistência (pelo menos 5 letras).' : 'Informe o motivo da diferença de litros (pelo menos 5 letras).' }); }
    const wpp = await grupoDoPedido(client, pb, req.body);
    if (wpp.erro) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: wpp.erro }); }

    let estornoComanda = null, avisoComanda = null;
    if (diff > 0) {
      const valorDiff = Math.round(diff * preco * 100) / 100;
      // comanda: a linha do abastecimento ainda está aberta?
      const linha = (await client.query(`
        SELECT "Cod_Comanda" AS comanda, "Cliente_Cod" AS cliente, "Emb_Cod" AS emb FROM public."P_BOAT_z_12_Comandas"
        WHERE "OS_Cod" = $1 AND "Produto_Desc" ILIKE 'Abastecimento%' AND "Preco_Total" > 0 ORDER BY "Código" LIMIT 1`, [codigo])).rows[0];
      if (linha) {
        await client.query(`
          INSERT INTO public."P_BOAT_z_12_Comandas"
            ("Cod_Comanda", "Cliente_Cod", "Autorizado_Cod", "OS_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod", "Quant_Prod", "Preco_unit",
             "Preco_Total", "Pagamentos", "Produto_Desc", "Observacao", "Título", "Arquivada", "Fechada_Comanda")
          VALUES ($1, $2, $2, $3, $4, ${AGORA_LOCAL}, 0, $5, $6, $7, 0, $8, $9, 'CTG', false, false)`,
          [linha.comanda, linha.cliente, codigo, linha.emb, -diff, preco, -valorDiff, `Abastecimento ${mov.tipo} estorno`, `Estorno OS ${codigo} — ${motivo}`.slice(0, 250)]);
        estornoComanda = { comanda: n(linha.comanda), valor: valorDiff };
      } else {
        avisoComanda = `A comanda do abastecimento já foi fechada: o estorno de R$ ${fmtNum(valorDiff)} não foi lançado. Devolva ou dê crédito ao cliente pelo caixa.`;
      }
      // combustível: entrada da diferença (estoque volta, leitura desconta)
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_combustivel'))`);
      const ult = (await client.query(`
        SELECT COALESCE("Estoque_Atual", 0) AS est, COALESCE("Leitura_calculada", 0) AS leit
        FROM public."P_BOAT_8_Combistivel_Mov" WHERE "Tipo_comb" = $1 ORDER BY "Código" DESC LIMIT 1`, [mov.tipo])).rows[0] || { est: 0, leit: 0 };
      await client.query(`
        INSERT INTO public."P_BOAT_8_Combistivel_Mov"
          ("Num_OS", "Dt_OS", "Cod_Emb_PB", "Cod_proprietario", "Tipo_comb", "Vl_Litro", "Vl_Total", "Quant", "Estoque_Atual", "Leitura_calculada")
        VALUES ($1, ${AGORA_ACCESS}, $2, $3, $4, $5, $6, $7, $8, $9)`,
        [codigo, pb, mov.pessoa, mov.tipo, preco, -valorDiff, diff, Number(ult.est) + diff, Number(ult.leit) - diff]);
    }

    // fecha a OS (histórico igual ao fechamento normal)
    const desistiu = reais === 0;
    const texto = desistiu ? `❌ DESISTÊNCIA DO ABASTECIMENTO: ${motivo}`
      : diff > 0 ? `Abastecidos ${fmtNum(reais)} L de ${fmtNum(pedidos)} L lançados. ${motivo}`
      : (motivo || 'Abastecimento realizado');
    const extras = [estornoComanda ? `estorno de R$ ${fmtNum(estornoComanda.valor)} na comanda ${estornoComanda.comanda}` : '', diff > 0 ? `${fmtNum(diff)} L devolvidos ao estoque` : '', avisoComanda ? 'comanda já fechada: estorno NÃO lançado' : ''].filter(Boolean).join(' · ');
    await client.query(`
      UPDATE public."P_BOAT_9_OS"
         SET "OS_Dt_Fechamento" = ${AGORA_ACCESS},
             "OS_obs_Fechamento" = concat_ws(E'\\r\\n', NULLIF(trim("OS_obs_Fechamento"), ''), to_char(${AGORA_LOCAL}, 'DD/MM/YYYY HH24:MI:SS'), $2::text)
       WHERE "Código" = $1 AND "OS_Dt_Fechamento" IS NULL`,
      [codigo, `${texto}\r\n(${desistiu ? 'desistência registrada' : 'concluída'} pelo site por ${quem}${extras ? ' · ' + extras : ''})`]);

    if (wpp.grupo) {
      const e = (await client.query(`SELECT ${NOME_EMB()} AS nome, "Tipo_Embar" AS tipo FROM public."P_BOAT_1_Embarcacao" WHERE "Num_PB" = $1 ORDER BY "Código" LIMIT 1`, [pb])).rows[0] || {};
      const emb = `🛥 ${pb}) ${[String(e.tipo || '').toUpperCase(), String(e.nome || '').toUpperCase()].filter(Boolean).join(' - ')}`;
      const msg = desistiu
        ? [`❌ *ABASTECIMENTO CANCELADO* (OS ${codigo})`, '', emb, `⛽ ${fmtNum(pedidos)} L de ${mov.tipo} — não abastecido`, `_Motivo: ${motivo}_`].join('\n')
        : [`✅ *ABASTECIMENTO CONCLUÍDO* (OS ${codigo})`, '', emb, `⛽ *${fmtNum(reais)} litros* de ${mov.tipo}${diff > 0 ? ` (lançados ${fmtNum(pedidos)} L)` : ''}`,
           ...(motivo ? [`_${motivo}_`] : [])].join('\n');
      await enfileirarWpp(client, wpp.grupo, msg);
    }
    await client.query('COMMIT');
    console.log(`⛽ OS ${codigo} ${desistiu ? 'DESISTÊNCIA' : 'concluída'}: ${reais}/${pedidos} L${diff > 0 ? `, estorno ${diff} L` : ''} — ${req.usuario.email}`);
    res.json({ sucesso: true, desistencia: desistiu, litros: reais, pedidos, estornado: diff, estorno_comanda: estornoComanda, aviso: avisoComanda, wpp_enviado: !!wpp.grupo });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use OS_LIBERAR_GRAVACAO=sim no .env.' });
    console.error('❌ Erro ao concluir abastecimento:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao concluir o abastecimento. Nada foi gravado.' });
  } finally {
    if (client) client.release();
  }
});

// ============================================================
// NOVA OS (registro, sem cobrança) — V.2612020100
// POST /api/os/nova  { pb, cliente, descricao, deixar_aberta, enviar_wpp, grupo_id }
// Igual ao formulário "ORDEM_DE_SERVIÇO/REGISTRO" do Access, só a parte de registro:
//   OS Tipo 'OS' com o texto da mensagem; "deixar aberta" desmarcado = nasce FECHADA (o Access faz assim).
//   Sem combustível, sem comanda, sem conta a receber. Mensagem no grupo pelo robô (opcional, padrão marcado).
// ============================================================
router.post('/nova', podeVer, async (req, res) => {
  if (!podeEditar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode abrir OS.' });
  const pb = Number(req.body?.pb);
  const cliente = Number(req.body?.cliente);
  const descricao = String(req.body?.descricao ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
  const aberta = req.body?.deixar_aberta === true;
  if (!Number.isInteger(pb) || pb <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Embarcação inválida.' });
  if (!Number.isInteger(cliente) || cliente <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Escolha a pessoa (proprietário ou autorizado).' });
  if (descricao.replace(/\s/g, '').length < 5) return res.status(400).json({ sucesso: false, mensagem: 'Descreva o serviço (pelo menos 5 letras).' });
  if (descricao.length > 1500) return res.status(400).json({ sucesso: false, mensagem: 'Descrição muito longa (máx. 1500 caracteres).' });
  const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();

  let client;
  try {
    client = await getClient();
    await client.query(OS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
    const e = (await client.query(`
      SELECT e."Num_PB" AS pb, ${NOME_EMB('e')} AS nome, e."Tipo_Embar" AS tipo, e."Modelo" AS modelo, e."Pés" AS pes, e."Cor" AS cor, e."Cod_Cliente" AS dono
      FROM public."P_BOAT_1_Embarcacao" e WHERE e."Num_PB" = $1 ORDER BY e."Código" LIMIT 1`, [pb])).rows[0];
    if (!e) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Embarcação não encontrada.' }); }
    const pessoa = (await client.query(`
      SELECT c."Codigo" AS cod, c."Cliente_Nome" AS nome,
             (SELECT a."Gropo_letra" FROM public."P_BOAT_4_Autorizados" a
               WHERE a."Cod_Pessoa"::bigint = c."Codigo"::bigint AND a."Cod_Embarcacao"::bigint = $2
                 AND a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL ORDER BY a."Código" LIMIT 1) AS cota,
             (c."Codigo"::bigint = $3::bigint OR EXISTS (
                SELECT 1 FROM public."P_BOAT_4_Autorizados" a WHERE a."Cod_Pessoa"::bigint = c."Codigo"::bigint AND a."Cod_Embarcacao"::bigint = $2
                  AND a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL)) AS da_embarcacao
      FROM public."Cliente" c WHERE c."Codigo" = $1`, [cliente, pb, n(e.dono) || 0])).rows[0];
    if (!pessoa) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Cliente não encontrado.' }); }
    if (!pessoa.da_embarcacao) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Esta pessoa não é proprietária nem autorizada desta embarcação.' }); }
    const wpp = await grupoDoPedido(client, pb, req.body);
    if (wpp.erro) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: wpp.erro }); }

    // texto no formato da mensagem do Access (BuildMsgWPP_OS), sem combustível
    const mensagem = [
      '🗒️ORDEM_DE_SERVIÇO/REGISTRO', '',
      `🛥 ${pb}) Cota nº ${pessoa.cota || '-'})`,
      [String(e.tipo || '').toUpperCase(), String(e.nome || '').toUpperCase()].filter(Boolean).join(' - '),
      ...(e.modelo ? [String(e.modelo).toUpperCase()] : []),
      `Pés_${n(e.pes) || 0}${e.cor ? ' ' + String(e.cor).toUpperCase() : ''}`,
      `🙋 \`\`\`${pessoa.nome}\`\`\``, '',
      `✍ _${descricao.replace(/\n/g, '\r\n')}_`,
    ].join('\r\n');
    const agora = (await client.query(`SELECT to_char(${AGORA_LOCAL}, 'HH24:MI:SS') AS h`)).rows[0].h;
    const log = [...(wpp.grupo ? [`${agora} - Mensagem colocada na fila do robô para o grupo do WhatsApp.`] : []),
      `${agora} - OS gravada pelo site (${quem})${aberta ? ', deixada ABERTA' : ', registro (fechada)'}.`].join('\r\n');
    const os = n((await client.query(`
      INSERT INTO public."P_BOAT_9_OS" ("OS_Dt", "Num_Emb_PB", "Tipo", "OS_obs", "OS_Dt_Fechamento", "OS_obs_Fechamento")
      VALUES (${AGORA_ACCESS}, $1, 'OS', $2, ${aberta ? 'NULL' : AGORA_ACCESS}, $3) RETURNING "Código"`,
      [pb, `${mensagem}\r\n\r\n\r\n- - - - - logs da OS - - - - -\r\n\r\n${log}`, aberta ? null : `Registro (OS criada já fechada pelo site por ${quem})`])).rows[0]['Código']);
    await client.query(`UPDATE public."P_BOAT_9_OS" SET "OS_Numero" = "Código" WHERE "Código" = $1`, [os]);
    if (wpp.grupo) await enfileirarWpp(client, wpp.grupo, mensagem.replace(/\r\n/g, '\n'));
    await client.query('COMMIT');
    console.log(`📝 Nova OS ${os}: PB ${pb}, ${aberta ? 'aberta' : 'registro fechado'}${wpp.grupo ? ', mensagem na fila' : ''} — ${req.usuario.email}`);
    res.status(201).json({ sucesso: true, os, aberta, mensagem: mensagem.replace(/\r\n/g, '\n'), wpp_enviado: !!wpp.grupo });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use OS_LIBERAR_GRAVACAO=sim no .env.' });
    console.error('❌ Erro ao abrir OS:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao gravar a OS. Nada foi gravado.' });
  } finally {
    if (client) client.release();
  }
});

// ============================================================
// 🔁 ROTINA DE VERIFICAÇÃO: GERAR OS + FOLHAS — V.2612020400 (OS etapa 4, pedido do Ricardo em 01/12)
// Substitui o botão "EMITIR FOLHAS" do Access (PB_OS_mostra: GerarOS_Saidas_Pendentes + RELAT_FOLHAS),
// com as regras definidas pelo Ricardo:
//   - só embarcações de planos ATIVOS de CTG e Graciosa (Plano_A, Plano_B, Plano_A_ctg, Plano_B_ctg);
//   - candidatas: (a) tiveram SAÍDA (qualquer saída, mesmo na água) desde a última verificação, ou
//     (b) estão há mais de 15 dias sem atividade registrada (ou nunca tiveram), entre as que têm atividades cadastradas;
//   - abre OS só para as que NÃO têm nenhuma OS aberta, e no máximo UMA por embarcação;
//   - "última verificação" = data da última OS criada por esta rotina (texto começa com "🔁ROTINA").
//     Sem nenhuma ainda: a última geração de OS de saída do Access; sem ela, 7 dias atrás.
// Folhas (RELAT_FOLHAS): uma por embarcação ativa com OS aberta ou mais de 15 dias sem atividade.
// ============================================================
const PLANOS_ATIVOS = ['Plano_A', 'Plano_B', 'Plano_A_ctg', 'Plano_B_ctg'];
const DIAS_SEM_ATIV = 15;
const MARCA_ROTINA = '🔁ROTINA';
const localDoPlano = (p) => (/_ctg$/i.test(String(p || '')) ? 'CTG' : 'GRACIOSA');

async function ultimaVerificacao(db) {
  const r = (await db.query(`
    SELECT (SELECT max("OS_Dt") FROM public."P_BOAT_9_OS" WHERE "Tipo" = 'OS' AND "OS_obs" LIKE $1) AS rotina,
           (SELECT max("OS_Dt") FROM public."P_BOAT_9_OS" WHERE "Tipo" = 'SAIDA' AND "ID_Saida" IS NOT NULL) AS access`, [MARCA_ROTINA + '%'])).rows[0];
  const fonte = r.rotina ? 'rotina' : r.access ? 'access' : 'sete_dias';
  const q = (await db.query(`SELECT COALESCE($1::timestamptz, $2::timestamptz, ${AGORA_ACCESS} - interval '7 days') AS t`, [r.rotina, r.access])).rows[0].t;
  const txt = (await db.query(`SELECT to_char($1::timestamptz AT TIME ZONE 'UTC', 'DD/MM/YYYY HH24:MI') AS t`, [q])).rows[0].t;
  return { quando: q, texto: txt, fonte };
}

// Candidatas da rotina (não grava)
async function candidatasRotina(db) {
  const ult = await ultimaVerificacao(db);
  const r = await db.query(`
    WITH emb AS (
      SELECT DISTINCT ON (e."Num_PB") e."Num_PB" AS pb, ${NOME_EMB('e')} AS nome, e."Tipo_Embar" AS tipo, e."Plano_Contrato" AS plano
        FROM public."P_BOAT_1_Embarcacao" e WHERE e."Plano_Contrato" = ANY($2) ORDER BY e."Num_PB", e."Código"),
    sai AS (
      SELECT s."Cod_Emb_PB" AS pb, json_agg(json_build_object('id', s."ID", 'quando', to_char(s."Dt_Saída" AT TIME ZONE 'UTC', 'DD/MM HH24:MI'), 'cota', s."Grupo_Comp_letra")
                                             ORDER BY s."Dt_Saída") AS saidas
        FROM public."P_BOAT_z_10_Saida_Emb" s
       WHERE s."Dt_Saída" > $1 AND s."Dt_Saída" <= ${AGORA_ACCESS} AND s."Dt_Desistencia" IS NULL AND s."Dt_Cancela_saida" IS NULL
       GROUP BY 1),
    ati AS (
      SELECT a."Emb" AS pb, max(m."DT_atividade") AS ultima
        FROM public."SM_25_Emb_Ativ_Cadastradas" a LEFT JOIN public."SM_26_Emb_Ativ_Movimento" m ON m."Cod_Atividade" = a."Código"
       WHERE a."Data_Baixa_Cadastro" IS NULL GROUP BY 1),
    osa AS (
      SELECT o."Num_Emb_PB" AS pb, json_agg(json_build_object('codigo', o."Código", 'numero', COALESCE(o."OS_Numero", o."Código"),
                 'aberta', to_char(o."OS_Dt" AT TIME ZONE 'UTC', 'DD/MM/YYYY'), 'obs', left(regexp_replace(COALESCE(o."OS_obs", ''), '\\s+', ' ', 'g'), 90)) ORDER BY o."OS_Dt") AS abertas
        FROM public."P_BOAT_9_OS" o WHERE o."OS_Dt_Fechamento" IS NULL GROUP BY 1)
    SELECT emb.pb, emb.nome, emb.tipo, emb.plano, sai.saidas, osa.abertas,
           (ati.pb IS NOT NULL) AS tem_atividades,
           to_char(ati.ultima AT TIME ZONE 'UTC', 'DD/MM/YYYY') AS ultima_ativ,
           CASE WHEN ati.ultima IS NULL THEN NULL ELSE floor(extract(epoch FROM (${AGORA_ACCESS} - ati.ultima)) / 86400)::int END AS dias_sem_ativ
      FROM emb
      LEFT JOIN sai ON sai.pb = emb.pb
      LEFT JOIN ati ON ati.pb::double precision = emb.pb
      LEFT JOIN osa ON osa.pb = emb.pb
     WHERE sai.pb IS NOT NULL
        OR (ati.pb IS NOT NULL AND (ati.ultima IS NULL OR ati.ultima < ${AGORA_ACCESS} - make_interval(days => $3)))
     ORDER BY emb.pb`, [ult.quando, PLANOS_ATIVOS, DIAS_SEM_ATIV]);
  const lista = r.rows.map((x) => {
    const semAtiv = x.tem_atividades && (x.dias_sem_ativ === null || x.dias_sem_ativ > DIAS_SEM_ATIV);
    return { pb: n(x.pb), nome: x.nome, tipo: x.tipo, plano: x.plano, local: localDoPlano(x.plano),
             saidas: x.saidas || [], sem_atividade: semAtiv, nunca_atividade: semAtiv && x.dias_sem_ativ === null,
             dias_sem_ativ: n(x.dias_sem_ativ), ultima_ativ: x.ultima_ativ,
             os_abertas: (x.abertas || []).map((o) => ({ ...o, codigo: n(o.codigo), numero: n(o.numero) })),
             vai_abrir: !(x.abertas || []).length };
  });
  return { ultima: ult, lista };
}

function textoOSRotina(c, hojeBr, quem, hora) {
  const motivos = [];
  if (c.saidas.length) motivos.push(`• Saída(s) desde a última verificação: ${c.saidas.map((s) => `${s.quando}${s.cota ? ' (' + s.cota + ')' : ''}`).join(', ')}`);
  if (c.sem_atividade) motivos.push(c.nunca_atividade ? '• Nenhuma atividade registrada' : `• Sem atividade há ${c.dias_sem_ativ} dias (última em ${c.ultima_ativ})`);
  return [`${MARCA_ROTINA}_DE_VERIFICAÇÃO ${hojeBr}`, '',
    `🛥 ${c.pb}) ${[String(c.tipo || '').toUpperCase(), String(c.nome || '').toUpperCase()].filter(Boolean).join(' - ')}`,
    `📍 ${c.local === 'CTG' ? 'CTG' : 'GRACIOSA'} · ${c.plano}`, '', 'Motivo:', ...motivos,
    '', '', '- - - - - logs da OS - - - - -', '', `${hora} - OS gerada pela rotina do site (${quem}).`].join('\r\n');
}

// GET /api/os/rotina/previa — o que a rotina faria agora (não grava)
router.get('/rotina/previa', podeVer, async (req, res) => {
  try {
    const c = await candidatasRotina(pool);
    res.json({ sucesso: true, ...c, gravacao: await gravacaoLiberada(), pode_editar: pode(req.usuario, 'op.os.rotina', 'sim'), dias: DIAS_SEM_ATIV });
  } catch (erro) {
    console.error('❌ Erro na prévia da rotina de OS:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao conferir as embarcações.' });
  }
});

// POST /api/os/rotina — gera as OS (uma por embarcação candidata sem OS aberta)
router.post('/rotina', podeVer, async (req, res) => {
  if (!pode(req.usuario, 'op.os.rotina', 'sim')) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode gerar OS da rotina.' });
  const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();
  let client;
  try {
    client = await getClient();
    await client.query(OS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_rotina_os'))`);   // dois cliques ao mesmo tempo não duplicam
    const { ultima, lista } = await candidatasRotina(client);
    const t = (await client.query(`SELECT to_char(${AGORA_LOCAL}, 'DD/MM/YYYY') AS d, to_char(${AGORA_LOCAL}, 'HH24:MI:SS') AS h`)).rows[0];
    const criadas = [];
    for (const c of lista.filter((x) => x.vai_abrir)) {
      // confere de novo, já dentro da transação: nenhuma OS aberta para esta embarcação
      const tem = (await client.query(`SELECT 1 FROM public."P_BOAT_9_OS" WHERE "Num_Emb_PB" = $1 AND "OS_Dt_Fechamento" IS NULL LIMIT 1`, [c.pb])).rows.length;
      if (tem) continue;
      const os = n((await client.query(`
        INSERT INTO public."P_BOAT_9_OS" ("OS_Dt", "Num_Emb_PB", "Tipo", "OS_obs") VALUES (${AGORA_ACCESS}, $1, 'OS', $2) RETURNING "Código"`,
        [c.pb, textoOSRotina(c, t.d, quem, t.h)])).rows[0]['Código']);
      await client.query(`UPDATE public."P_BOAT_9_OS" SET "OS_Numero" = "Código" WHERE "Código" = $1`, [os]);
      criadas.push({ os, pb: c.pb, nome: c.nome, local: c.local });
    }
    await client.query('COMMIT');
    console.log(`🔁 Rotina de OS por ${req.usuario.email}: ${criadas.length} OS criada(s) (última verificação ${ultima.texto}, ${lista.length} candidata(s))`);
    res.json({ sucesso: true, criadas, candidatas: lista.length, ja_tinham: lista.filter((x) => !x.vai_abrir).length, ultima: ultima.texto });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use OS_LIBERAR_GRAVACAO=sim no .env.' });
    console.error('❌ Erro na rotina de OS:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao gerar as OS. Nada foi gravado.' });
  } finally { if (client) client.release(); }
});

// GET /api/os/folhas — folhas para imprimir (RELAT_FOLHAS): embarcações ativas com OS aberta ou > 15 dias sem atividade
router.get('/folhas', podeVer, async (req, res) => {
  try {
    const embs = (await pool.query(`
      WITH emb AS (
        SELECT DISTINCT ON (e."Num_PB") e."Num_PB" AS pb, e."Num_Embarc" AS inscricao, ${NOME_EMB('e')} AS nome, e."Tipo_Embar" AS tipo,
               e."Marca" AS marca, e."Modelo" AS modelo, e."Cor" AS cor, e."Motor_nome" AS motor, e."Plano_Contrato" AS plano, c."Cliente_Nome" AS cliente
          FROM public."P_BOAT_1_Embarcacao" e LEFT JOIN public."Cliente" c ON c."Codigo"::double precision = e."Cod_Cliente"
         WHERE e."Plano_Contrato" = ANY($1) ORDER BY e."Num_PB", e."Código"),
      ati AS (
        SELECT a."Emb" AS pb, max(m."DT_atividade") AS ultima
          FROM public."SM_25_Emb_Ativ_Cadastradas" a LEFT JOIN public."SM_26_Emb_Ativ_Movimento" m ON m."Cod_Atividade" = a."Código"
         WHERE a."Data_Baixa_Cadastro" IS NULL GROUP BY 1)
      SELECT emb.*, EXISTS (SELECT 1 FROM public."P_BOAT_9_OS" o WHERE o."Num_Emb_PB" = emb.pb AND o."OS_Dt_Fechamento" IS NULL) AS tem_os
        FROM emb LEFT JOIN ati ON ati.pb::double precision = emb.pb
       WHERE EXISTS (SELECT 1 FROM public."P_BOAT_9_OS" o WHERE o."Num_Emb_PB" = emb.pb AND o."OS_Dt_Fechamento" IS NULL)
          OR (ati.pb IS NOT NULL AND (ati.ultima IS NULL OR ati.ultima < ${AGORA_ACCESS} - make_interval(days => $2)))
       ORDER BY emb.pb`, [PLANOS_ATIVOS, DIAS_SEM_ATIV])).rows;
    const pbs = embs.map((e) => n(e.pb));
    const [os, ativs, equip] = await Promise.all([
      pool.query(`SELECT "Num_Emb_PB" AS pb, COALESCE("OS_Numero", "Código") AS numero, ${CLASSE.replace(/o\./g, '')} AS classe,
                         to_char("OS_Dt" AT TIME ZONE 'UTC', 'DD/MM/YYYY') AS aberta, left(regexp_replace(COALESCE("OS_obs", ''), '\\s+', ' ', 'g'), 140) AS obs
                    FROM public."P_BOAT_9_OS" WHERE "OS_Dt_Fechamento" IS NULL AND "Num_Emb_PB" = ANY($1) ORDER BY "OS_Dt"`, [pbs]),
      pool.query(`SELECT a."Emb" AS pb, a."Nome_Atividade" AS nome, a."Nome_Complemento" AS compl, a."Periodicidade_dias" AS periodicidade,
                         CASE WHEN max(m."DT_atividade") IS NULL THEN NULL ELSE floor(extract(epoch FROM (${AGORA_ACCESS} - max(m."DT_atividade"))) / 86400)::int END AS dias
                    FROM public."SM_25_Emb_Ativ_Cadastradas" a LEFT JOIN public."SM_26_Emb_Ativ_Movimento" m ON m."Cod_Atividade" = a."Código"
                   WHERE a."Data_Baixa_Cadastro" IS NULL AND a."Emb"::double precision = ANY($1::double precision[])
                   GROUP BY a."Emb", a."Código", a."Nome_Atividade", a."Nome_Complemento", a."Periodicidade_dias"
                   ORDER BY a."Emb", a."Nome_Atividade", a."Nome_Complemento" NULLS FIRST`, [pbs]),
      pool.query(`SELECT "Cod_Embarcacao" AS pb, "Quant_Equip" AS qtd, "Equipamento" AS item FROM public."P_BOAT_2_Embarc_Check_list"
                   WHERE "Dt_exclusao" IS NULL AND "Cod_Embarcacao" = ANY($1) ORDER BY "Cod_Embarcacao", "Equipamento"`, [pbs]),
    ]);
    const por = (rows) => rows.reduce((m, x) => { (m[n(x.pb)] = m[n(x.pb)] || []).push(x); return m; }, {});
    const pOs = por(os.rows), pAt = por(ativs.rows), pEq = por(equip.rows);
    const agora = (await pool.query(`SELECT to_char(${AGORA_LOCAL}, 'DD/MM/YYYY HH24:MI') AS t`)).rows[0].t;
    res.json({ sucesso: true, agora, dias: DIAS_SEM_ATIV,
      folhas: embs.map((e) => ({ ...e, pb: n(e.pb), local: localDoPlano(e.plano),
        os: (pOs[n(e.pb)] || []).map((o) => ({ numero: n(o.numero), classe: o.classe, aberta: o.aberta, obs: o.obs })),
        atividades: (pAt[n(e.pb)] || []).map((a) => ({ nome: [a.nome, a.compl].filter(Boolean).join(' '), periodicidade: n(a.periodicidade), dias: n(a.dias) })),
        equipamentos: (pEq[n(e.pb)] || []).map((q) => ({ qtd: n(q.qtd), item: q.item })) })) });
  } catch (erro) {
    console.error('❌ Erro ao montar as folhas:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao montar as folhas.' });
  }
});

// ------------------------------------------------------------
// GET /api/os/:codigo — OS completa + embarcação + saída de origem + checklist + outras OS abertas da embarcação
// ------------------------------------------------------------
router.get('/:codigo', podeVer, async (req, res) => {
  const codigo = Number(req.params.codigo);
  if (!Number.isInteger(codigo) || codigo <= 0) return res.status(400).json({ sucesso: false, mensagem: 'OS inválida' });
  try {
    const r = await pool.query(`
      SELECT o."Código" AS codigo, COALESCE(o."OS_Numero", o."Código") AS numero, ${CLASSE} AS classe, o."Tipo" AS tipo,
             ${LOC('o."OS_Dt"')} AS aberta_em, ${LOC('o."OS_Dt_Fechamento"')} AS fechada_em, ${DIAS_ABERTA} AS dias,
             o."OS_obs" AS obs, o."OS_obs_Fechamento" AS obs_fech, ${LOC('o."data_Agenda"')} AS agenda, o."ID_Saida" AS id_saida,
             o."Num_Emb_PB" AS pb, ${NOME_EMB('e')} AS embarcacao, e."Tipo_Embar" AS tipo_emb, e."Marca" AS marca, e."Modelo" AS modelo,
             e."Cor" AS cor, e."Plano_Contrato" AS plano, ${ONDE} AS onde,
             e."Cod_Cliente" AS dono_cod, c."Cliente_Nome" AS dono, c."Conjuge_Nome" AS apelido, c."Cliente_Telefone_Celular" AS dono_celular
      FROM public."P_BOAT_9_OS" o
      LEFT JOIN public."P_BOAT_1_Embarcacao" e ON e."Num_PB" = o."Num_Emb_PB"
      LEFT JOIN public."Cliente" c ON c."Codigo"::double precision = e."Cod_Cliente"
      WHERE o."Código" = $1`, [codigo]);
    if (!r.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'OS não encontrada' });
    const os = r.rows[0];
    const pb = n(os.pb);
    const [saida, ativs, outras] = await Promise.all([
      os.id_saida ? pool.query(`
        SELECT s."ID" AS id, ${LOC('s."Dt_Agendamento"')} AS agendamento, ${LOC('s."Dt_Saída"')} AS saida, ${LOC('s."Dt_Retorno"')} AS retorno,
               s."Grupo_Comp_letra" AS cota, ca."Cliente_Nome" AS autorizado, s."Colab_Responsavel" AS colaborador,
               s."Hora_Motor_Saida" AS hm_saida, s."Hora_Motor_Retorno" AS hm_retorno
        FROM public."P_BOAT_z_10_Saida_Emb" s
        LEFT JOIN public."Cliente" ca ON ca."Codigo"::double precision = s."Cod_Autorizado"
        WHERE s."ID" = $1`, [os.id_saida]) : { rows: [] },
      pb ? pool.query(`
        WITH mov AS (
          SELECT m."Cod_Atividade" AS cod, max(m."DT_atividade") AS d,
                 (array_agg(m."Paramentro_3_tab" ORDER BY m."DT_atividade" DESC))[1] AS resultado
          FROM public."SM_26_Emb_Ativ_Movimento" m
          WHERE m."Cod_Atividade" IN (SELECT "Código" FROM public."SM_25_Emb_Ativ_Cadastradas" WHERE "Emb" = $1 AND "Data_Baixa_Cadastro" IS NULL)
          GROUP BY 1)
        SELECT a."Código" AS id, a."Nome_Atividade" AS nome, a."Nome_Complemento" AS complemento, a."Periodicidade_dias" AS periodicidade,
               ${LOC('mov.d')} AS ultima, mov.resultado,
               CASE WHEN mov.d IS NULL THEN NULL ELSE floor(extract(epoch FROM (${AGORA_LOCAL} - (mov.d AT TIME ZONE 'UTC'))) / 86400)::int END AS dias,
               (a."Periodicidade_dias" IS NOT NULL AND (mov.d IS NULL OR (mov.d AT TIME ZONE 'UTC') < ${AGORA_LOCAL} - make_interval(days => a."Periodicidade_dias"))) AS vencida
        FROM public."SM_25_Emb_Ativ_Cadastradas" a
        LEFT JOIN mov ON mov.cod = a."Código"
        WHERE a."Emb" = $1 AND a."Data_Baixa_Cadastro" IS NULL
        ORDER BY a."Nome_Atividade", a."Nome_Complemento" NULLS FIRST`, [pb]) : { rows: [] },
      pb ? pool.query(`
        SELECT o."Código" AS codigo, COALESCE(o."OS_Numero", o."Código") AS numero, ${CLASSE} AS classe,
               ${LOC('o."OS_Dt"')} AS aberta_em, ${DIAS_ABERTA} AS dias, left(o."OS_obs", 120) AS obs
        FROM public."P_BOAT_9_OS" o
        WHERE o."Num_Emb_PB" = $1 AND o."OS_Dt_Fechamento" IS NULL AND o."Código" <> $2
        ORDER BY o."OS_Dt", o."Código"`, [pb, codigo]) : { rows: [] },
    ]);
    const s = saida.rows[0];
    const cotaOS = s?.cota || (String(os.obs || '').match(/Cota n[ºo°]\s*([A-Z0-9]+)/i) || [])[1] || (String(os.obs || '').match(/^\d+-([A-Z0-9]+)/i) || [])[1] || null;
    const grupos = pb ? await gruposDaEmb(pool, pb) : [];
    res.json({
      grupos, grupo_sugerido: grupoSugerido(grupos, cotaOS),
      sucesso: true,
      pode_editar: podeEditar(req.usuario),
      gravacao: await gravacaoLiberada(),
      // V.2612091900: completar tanque — preço atual do litro, para a prévia do valor na conclusão
      ...(String(os.obs || '').includes(MARCA_COMPLETAR) ? { completar: true, precos: (await pool.query(SQL_PRECOS)).rows.map((x) => ({ tipo: x.tipo, preco: n(x.preco) })) } : {}),
      os: { ...os, codigo: n(os.codigo), numero: n(os.numero), pb, dias: n(os.dias), id_saida: n(os.id_saida), dono_cod: n(os.dono_cod) },
      saida: s ? { ...s, id: n(s.id), hm_saida: n(s.hm_saida), hm_retorno: n(s.hm_retorno) } : null,
      atividades: ativs.rows.map((a) => ({ ...a, id: n(a.id), periodicidade: n(a.periodicidade), dias: n(a.dias) })),
      outras_abertas: outras.rows.map((o) => ({ ...o, codigo: n(o.codigo), numero: n(o.numero), dias: n(o.dias) })),
    });
  } catch (erro) {
    console.error('❌ Erro ao carregar a OS:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar a OS' });
  }
});

// ------------------------------------------------------------
// POST /api/os/:codigo/fechar
//   { texto: "o que foi feito", itens: [{ id, resultado, p1, p2 }], outras: [codigo, ...] }
// ------------------------------------------------------------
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
  return { ok: true, p1: p1.v, p2: p2.v, resultado: res, dec: !!(p1.dec || p2.dec) };
}
const intOuNulo = (v, max) => {
  if (v === null || v === undefined || String(v).trim() === '') return { ok: true, v: null };
  const x = Number(String(v).trim().replace(',', '.'));
  return Number.isInteger(x) && x >= 0 && x <= max ? { ok: true, v: x } : { ok: false };
};

router.post('/:codigo/fechar', podeVer, async (req, res) => {
  if (!podeEditar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode fechar OS.' });
  const codigo = Number(req.params.codigo);
  if (!Number.isInteger(codigo) || codigo <= 0) return res.status(400).json({ sucesso: false, mensagem: 'OS inválida' });

  const texto = String(req.body?.texto ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (texto.replace(/\s/g, '').length < 5) return res.status(400).json({ sucesso: false, mensagem: 'Descreva o que foi feito (pelo menos 5 letras).' });
  if (texto.length > 2000) return res.status(400).json({ sucesso: false, mensagem: 'Texto muito longo (máx. 2000 caracteres).' });

  const itensIn = Array.isArray(req.body?.itens) ? req.body.itens : [];
  if (itensIn.length > 80) return res.status(400).json({ sucesso: false, mensagem: 'Atividades demais de uma vez.' });
  const itens = [];
  const vistos = new Set();
  for (const it of itensIn) {
    const id = Number(it?.id);
    if (!Number.isInteger(id) || id <= 0 || vistos.has(id)) return res.status(400).json({ sucesso: false, mensagem: 'Lista de atividades inválida.' });
    vistos.add(id);
    const resultado = String(it?.resultado ?? '').replace(/\s+/g, ' ').trim();
    if (resultado.length > 60) return res.status(400).json({ sucesso: false, mensagem: 'Resultado muito longo (máx. 60 caracteres).' });
    const m = medidasChecklist(it?.p1, it?.p2, resultado || 'ok');
    if (!m.ok) return res.status(400).json({ sucesso: false, mensagem: 'Medidas: use números de 0 a 9999, com até 2 casas depois da vírgula (ou deixe em branco).' });
    itens.push({ id, resultado: m.resultado, p1: m.p1, p2: m.p2, dec: m.dec });
  }

  const outrasIn = Array.isArray(req.body?.outras) ? req.body.outras.map(Number) : [];
  if (outrasIn.length > 500 || outrasIn.some((c) => !Number.isInteger(c) || c <= 0 || c === codigo)) {
    return res.status(400).json({ sucesso: false, mensagem: 'Lista de OS inválida.' });
  }
  const codigos = [codigo, ...new Set(outrasIn)];
  const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();

  let client;
  try {
    client = await getClient();
    await client.query(OS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
    // Trava as OS e confere: todas abertas e da mesma embarcação (o Access pode ter fechado antes)
    const atual = await client.query(`
      SELECT "Código" AS codigo, "Num_Emb_PB" AS pb, "OS_Dt_Fechamento" IS NOT NULL AS fechada, "Tipo" AS tipo, "OS_obs" AS obs
      FROM public."P_BOAT_9_OS" WHERE "Código" = ANY($1::int[]) FOR UPDATE`, [codigos]);
    const principal = atual.rows.find((x) => n(x.codigo) === codigo);
    const recusa = !principal ? 'OS não encontrada.'
      : atual.rows.length !== codigos.length ? 'Alguma das OS marcadas não existe mais. Atualize a tela.'
      : atual.rows.some((x) => x.fechada) ? 'Alguma das OS já foi fechada (talvez no Access). Atualize a tela.'
      : atual.rows.some((x) => n(x.pb) !== n(principal.pb)) ? 'Só dá para fechar juntas OS da mesma embarcação.'
      : null;
    if (recusa) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Nada foi gravado: ' + recusa }); }
    const pb = n(principal.pb);
    // V.2612012230 (pedido do Ricardo): fechar OS só manda mensagem no grupo quando é OS de abastecimento (⛽)
    const ehAbastecimento = principal.tipo === 'OS' && String(principal.obs || '').includes('⛽');
    const wpp = ehAbastecimento ? await grupoDoPedido(client, pb, req.body) : { grupo: null };
    if (wpp.erro) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: wpp.erro }); }

    if (itens.length) {
      const ativas = new Set((await client.query(`
        SELECT "Código" AS id FROM public."SM_25_Emb_Ativ_Cadastradas" WHERE "Emb" = $1 AND "Data_Baixa_Cadastro" IS NULL`, [pb])).rows.map((x) => n(x.id)));
      if (itens.some((i) => !ativas.has(i.id))) {
        await client.query('ROLLBACK');
        return res.status(409).json({ sucesso: false, mensagem: 'Nada foi gravado: alguma atividade marcada não está mais no cadastro desta embarcação. Atualize a tela.' });
      }
      for (const i of itens) {
        await client.query(`
          INSERT INTO public."SM_26_Emb_Ativ_Movimento" ("Cod_Atividade", "Obs_Atividade", "Paramentro_1_tab", "Paramentro_2_tab", "Paramentro_3_tab", "DT_atividade")
          VALUES ($1, 'Fecha_OS', $2, $3, $4, ${AGORA_ACCESS})`, [i.id, i.p1, i.p2, i.resultado]);
      }
    }

    // Histórico igual ao Access: anterior + CRLF + data/hora + CRLF + texto (aqui com quem fechou)
    const fechou = await client.query(`
      UPDATE public."P_BOAT_9_OS"
         SET "OS_Dt_Fechamento" = ${AGORA_ACCESS},
             "OS_obs_Fechamento" = concat_ws(E'\\r\\n', NULLIF(trim("OS_obs_Fechamento"), ''),
                                             to_char(${AGORA_LOCAL}, 'DD/MM/YYYY HH24:MI:SS'),
                                             $2::text)
       WHERE "Código" = ANY($1::int[]) AND "OS_Dt_Fechamento" IS NULL`,
      [codigos, `${texto.replace(/\n/g, '\r\n')}\r\n(fechada pelo site por ${quem}${itens.length ? ` · checklist: ${itens.length} atividade(s)` : ''})`]);
    if (fechou.rowCount !== codigos.length) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Nada foi gravado: alguma OS mudou durante o fechamento. Atualize a tela.' }); }
    if (wpp.grupo) {
      // mensagem de conclusão para o grupo da embarcação
      const e = (await client.query(`SELECT ${NOME_EMB()} AS nome, "Tipo_Embar" AS tipo FROM public."P_BOAT_1_Embarcacao" WHERE "Num_PB" = $1 ORDER BY "Código" LIMIT 1`, [pb])).rows[0] || {};
      const nomes = itens.length ? (await client.query(`
        SELECT "Código" AS id, "Nome_Atividade" AS nome, "Nome_Complemento" AS compl FROM public."SM_25_Emb_Ativ_Cadastradas" WHERE "Código" = ANY($1::int[])`,
        [itens.map((i) => i.id)])).rows : [];
      const linhasCheck = itens.map((i) => {
        const a = nomes.find((x) => n(x.id) === i.id) || {};
        const med = i.dec ? '' : [i.p1, i.p2].filter((v) => v !== null).join(' / ');   // com decimal, o valor exato já está no resultado
        return `• ${[a.nome, a.compl].filter(Boolean).join(' ')}: ${i.resultado}${med ? ' (' + med + ')' : ''}`;
      });
      const msg = [`✅ *ORDEM DE SERVIÇO Nº ${codigo}${codigos.length > 1 ? ` (+${codigos.length - 1})` : ''} CONCLUÍDA*`, '',
        `🛥 ${pb}) ${[String(e.tipo || '').toUpperCase(), String(e.nome || '').toUpperCase()].filter(Boolean).join(' - ')}`,
        `🛠️ _${texto}_`, ...(linhasCheck.length ? ['', '✔ *Checklist:*', ...linhasCheck] : [])].join('\n');
      await enfileirarWpp(client, wpp.grupo, msg);
    }
    await client.query('COMMIT');
    console.log(`🛠️ OS ${codigos.join(', ')} (embarcação ${pb}) fechada(s) por ${req.usuario.email}; checklist: ${itens.length}`);
    res.json({ sucesso: true, fechadas: codigos.length, atividades: itens.length, wpp_enviado: !!wpp.grupo });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (erro.code === '25006') {
      return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar o fechamento de OS, use OS_LIBERAR_GRAVACAO=sim no .env.' });
    }
    console.error('❌ Erro ao fechar OS:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao fechar a OS. Nada foi gravado.' });
  } finally {
    if (client) client.release();
  }
});

// ------------------------------------------------------------
// POST /api/os/fechar-lote   { codigos: [...], texto }   — SÓ ADMINISTRADORES (V.2612011500)
// Fecha várias OS de uma vez (podem ser de embarcações diferentes), só com o texto:
// sem checklist, porque as atividades são de cada embarcação. Tudo ou nada.
// ------------------------------------------------------------
router.post('/fechar-lote', podeVer, async (req, res) => {
  if (!pode(req.usuario, 'op.os.fechar_lote', 'sim')) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode fechar OS em lote.' });
  const texto = String(req.body?.texto ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').trim();
  if (texto.replace(/\s/g, '').length < 5) return res.status(400).json({ sucesso: false, mensagem: 'Descreva o motivo do fechamento (pelo menos 5 letras).' });
  if (texto.length > 2000) return res.status(400).json({ sucesso: false, mensagem: 'Texto muito longo (máx. 2000 caracteres).' });
  const bruto = Array.isArray(req.body?.codigos) ? req.body.codigos.map(Number) : [];
  if (!bruto.length) return res.status(400).json({ sucesso: false, mensagem: 'Selecione pelo menos uma OS.' });
  if (bruto.length > 1000 || bruto.some((c) => !Number.isInteger(c) || c <= 0)) return res.status(400).json({ sucesso: false, mensagem: 'Lista de OS inválida (máx. 1000 de uma vez).' });
  const codigos = [...new Set(bruto)];
  const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();

  let client;
  try {
    client = await getClient();
    await client.query(OS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
    const atual = await client.query(`
      SELECT "Código" AS codigo, "OS_Dt_Fechamento" IS NOT NULL AS fechada
      FROM public."P_BOAT_9_OS" WHERE "Código" = ANY($1::int[]) FOR UPDATE`, [codigos]);
    const recusa = atual.rows.length !== codigos.length ? 'alguma das OS selecionadas não existe mais.'
      : atual.rows.some((x) => x.fechada) ? `${atual.rows.filter((x) => x.fechada).length} das OS selecionadas já foram fechadas (talvez no Access).`
      : null;
    if (recusa) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: `Nada foi gravado: ${recusa} Atualize a lista e selecione de novo.` }); }
    const r = await client.query(`
      UPDATE public."P_BOAT_9_OS"
         SET "OS_Dt_Fechamento" = ${AGORA_ACCESS},
             "OS_obs_Fechamento" = concat_ws(E'\\r\\n', NULLIF(trim("OS_obs_Fechamento"), ''),
                                             to_char(${AGORA_LOCAL}, 'DD/MM/YYYY HH24:MI:SS'),
                                             $2::text)
       WHERE "Código" = ANY($1::int[]) AND "OS_Dt_Fechamento" IS NULL`,
      [codigos, `${texto.replace(/\n/g, '\r\n')}\r\n(fechada em lote pelo site por ${quem} · ${codigos.length} OS)`]);
    if (r.rowCount !== codigos.length) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Nada foi gravado: alguma OS mudou durante o fechamento. Atualize a lista.' }); }
    await client.query('COMMIT');
    console.log(`🛠️ Lote: ${codigos.length} OS fechadas por ${req.usuario.email}: ${codigos.slice(0, 30).join(', ')}${codigos.length > 30 ? '…' : ''}`);
    res.json({ sucesso: true, fechadas: codigos.length });
  } catch (erro) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar o fechamento de OS, use OS_LIBERAR_GRAVACAO=sim no .env.' });
    console.error('❌ Erro ao fechar OS em lote:', erro);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao fechar as OS. Nada foi gravado.' });
  } finally {
    if (client) client.release();
  }
});

export default router;
