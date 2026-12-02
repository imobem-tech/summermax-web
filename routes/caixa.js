// ============================================================
// ROTAS DO CAIXA - V.2611302330
// Controle de caixa do Operacional (local CTG).
//
// LEITURA (sempre liberada):
//   P_BOAT_z_13_Caixa — uma linha por recebimento de comanda (o Access grava; o site também, ao receber).
//   Dia do caixa = "Data_ocorrencia" (o Access grava a data local à meia-noite UTC; no depósito é a data do depósito).
//   Mesmo filtro da tela "SALDO DE CAIXA" do Access: Comanda_Cod <> 0 e Título = local
//   (antes de 25/06/2026 o Título ficava vazio: conta como CTG).
//   Pix na maquininha: gravado na coluna Cartao_Debito com Historico = 'PIX_MAQUINA'
//   (o Access continua somando como débito; o site separa).
//
// GRAVAÇÃO (abertura, sangria/reforço, fechamento):
//   tabela própria do site P_BOAT_z_14_Caixa_Movimento (o Access não usa).
//   Nada é apagado: lançamento errado é CANCELADO (só administradores).
//   Cópia local: CAIXA_LIBERAR_GRAVACAO=sim libera só estas rotas no banco somente leitura.
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { autenticar } from '../middlewares/auth.js';
import { pode, podeAlgum } from '../config/acessos.js';   // V.2612021500: acesso por menu

const router = express.Router();

const LOCAL = 'CTG';
const TABELA_MOV = 'public."P_BOAT_z_14_Caixa_Movimento"';
const CAIXA_LIBERAR_GRAVACAO = String(process.env.CAIXA_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const ADMINS = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA'];
const NIVEIS_CAIXA = [...ADMINS, 'OPERADOR'];
const GRUPO_DONO = 1;

// Taxas da maquininha informadas pelo Ricardo em 30/11/2026 (aplicadas a todo o período consultado)
//   pct = % sobre o valor; fixo = R$ por transação
const TAXAS = {
    Cartao_Debito: { pct: 1.59, fixo: 0 },
    Cartao_Credito: { pct: 2.99, fixo: 0 },
    Pix_Maquina: { pct: 0, fixo: 0.30 },
    RS_Especie: { pct: 0, fixo: 0 },
    RS_Deposito: { pct: 0, fixo: 0.30 },   // Pix/depósito na conta: R$ 0,30 por transação (Ricardo, 01/12/2026)
    RS_Boleto: { pct: 0, fixo: 0 },
};
const FORMAS = ['RS_Especie', 'Cartao_Debito', 'Cartao_Credito', 'Pix_Maquina', 'RS_Deposito', 'RS_Boleto'];
// O que é conferido no fechamento (o depósito/pix na conta é conferido no extrato do banco)
const CONFERIDOS = { especie: 'RS_Especie', debito: 'Cartao_Debito', credito: 'Cartao_Credito', pix_maquina: 'Pix_Maquina' };

const podeVer = (req, res, next) => {
    if (req.usuario.nivel_acesso === 'SUPER_ADMIN' || req.usuario.id_grupo === GRUPO_DONO) return next();
    return res.status(403).json({ sucesso: false, mensagem: 'Acesso negado ao caixa' });
};
const podeGravar = (req, res, next) => {
    if (pode(req.usuario, 'op.caixa', 'alterar')) return next();
    return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não tem permissão para movimentar o caixa.' });
};
const soAdmin = (req, res, next) => {
    if (pode(req.usuario, 'op.caixa.cancelar', 'sim')) return next();
    return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode cancelar lançamentos do caixa.' });
};

const num = (v) => (v === null || v === undefined ? 0 : Number(v));
const centavos = (v) => Math.round(Number(v) * 100);
const r2 = (v) => Math.round(v * 100) / 100;
const ehData = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s));
const valorDigitado = (v) => {
    const s = String(v ?? '').trim();
    if (s === '') return NaN;
    return Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
};
const taxaDe = (forma, valor) => {
    const t = TAXAS[forma] || { pct: 0, fixo: 0 };
    return r2(valor * t.pct / 100 + (valor > 0 ? t.fixo : 0));
};

async function hojeSP(db = pool) {
    return (await db.query(`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS d`)).rows[0].d;
}
async function tabelaExiste(db = pool) {
    return !!(await db.query(`SELECT to_regclass('${TABELA_MOV}') AS t`)).rows[0].t;
}

// Linhas de recebimento do caixa num intervalo de dias [de, ate], uma por forma de pagamento
const SQL_RECEB = `
    SELECT x."Código" AS id,
           to_char((x."Data_ocorrencia" AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS dia,
           (x."Data_lancamento" AT TIME ZONE 'UTC') AS lanc,
           x."Comanda_Cod"::bigint AS comanda,
           CASE WHEN f.forma = 'Cartao_Debito' AND upper(COALESCE(x."Historico", '')) = 'PIX_MAQUINA' THEN 'Pix_Maquina' ELSE f.forma END AS forma,
           f.valor::float8 AS valor
    FROM public."P_BOAT_z_13_Caixa" x
    CROSS JOIN LATERAL (VALUES ('RS_Especie', x."RS_Especie"), ('Cartao_Debito', x."Cartao_Debito"), ('Cartao_Credito', x."Cartao_Credito"),
                               ('RS_Deposito', x."RS_Deposito"), ('RS_Boleto', x."RS_Boleto")) AS f(forma, valor)
    WHERE COALESCE(x."Título", $3) = $3
      AND COALESCE(x."Comanda_Cod", 0) <> 0
      AND x."Data_ocorrencia" >= ($1::date::timestamp AT TIME ZONE 'UTC')
      AND x."Data_ocorrencia" <  (($2::date + 1)::timestamp AT TIME ZONE 'UTC')
      AND COALESCE(f.valor, 0) <> 0`;

function totaisVazios() {
    return Object.fromEntries(FORMAS.map((f) => [f, { qtd: 0, bruto: 0, taxa: 0, liquido: 0 }]));
}
function somar(tot, forma, valor) {
    const t = tot[forma] || (tot[forma] = { qtd: 0, bruto: 0, taxa: 0, liquido: 0 });
    const tx = taxaDe(forma, valor);
    t.qtd += valor > 0 ? 1 : 0;
    t.bruto = r2(t.bruto + valor);
    t.taxa = r2(t.taxa + tx);
    t.liquido = r2(t.bruto - t.taxa);
    return tx;
}

// Movimentos válidos (não cancelados) de um dia → abertura, sangrias, reforços, fechamento
function resumoMov(movs) {
    const ok = movs.filter((m) => !m.cancelado_em);
    const abertura = ok.find((m) => m.tipo === 'ABERTURA') || null;
    const fechamento = ok.find((m) => m.tipo === 'FECHAMENTO') || null;
    const sangrias = r2(ok.filter((m) => m.tipo === 'SANGRIA').reduce((s, m) => s + num(m.especie), 0));
    const reforcos = r2(ok.filter((m) => m.tipo === 'REFORCO').reduce((s, m) => s + num(m.especie), 0));
    return { abertura, fechamento, sangrias, reforcos };
}
function esperadoDe(tot, mv) {
    const ab = mv.abertura ? num(mv.abertura.especie) : 0;
    return {
        abertura: ab, sangrias: mv.sangrias, reforcos: mv.reforcos,
        especie: r2(ab + tot.RS_Especie.bruto + mv.reforcos - mv.sangrias),
        debito: tot.Cartao_Debito.bruto, credito: tot.Cartao_Credito.bruto,
        pix_maquina: tot.Pix_Maquina.bruto, pix_deposito: tot.RS_Deposito.bruto,
    };
}
const movJSON = (m) => ({
    id: m.id, tipo: m.tipo, especie: num(m.especie), debito: m.debito === null ? null : num(m.debito),
    credito: m.credito === null ? null : num(m.credito), pix_maquina: m.pix_maquina === null ? null : num(m.pix_maquina),
    esperado: m.esperado, obs: m.obs, criado_em: m.criado_em, criado_por_nome: m.criado_por_nome,
    cancelado_em: m.cancelado_em, cancelado_por_nome: m.cancelado_por_nome, motivo_cancelamento: m.motivo_cancelamento,
});

async function lerMovimentos(db, de, ate) {
    if (!(await tabelaExiste(db))) return null;
    return (await db.query(`
        SELECT id, to_char(dia, 'YYYY-MM-DD') AS dia, tipo, especie, debito, credito, pix_maquina, esperado, obs,
               to_char(criado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI') AS criado_em, criado_por_nome,
               to_char(cancelado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI') AS cancelado_em, cancelado_por_nome, motivo_cancelamento
        FROM ${TABELA_MOV} WHERE local = $3 AND dia BETWEEN $1 AND $2 ORDER BY criado_em, id`, [de, ate, LOCAL])).rows;
}

async function montarDia(db, dia) {
    const receb = (await db.query(`
        WITH cx AS (${SQL_RECEB}),
        pg AS (
            SELECT "Cod_Comanda" AS comanda, "Cliente_Cod" AS cliente, "Data_Lancamento" AS dl FROM public."P_BOAT_z_12_Comandas"
            WHERE "Cod_Comanda" IN (SELECT comanda FROM cx)
            UNION ALL
            SELECT "Cod_Comanda", "Cliente_Cod", "Data_Lancamento" FROM public."P_BOAT_z_12_Comandas_Fecha"
            WHERE "Cod_Comanda" IN (SELECT comanda FROM cx))
        SELECT cx.*, to_char(cx.lanc, 'YYYY-MM-DD"T"HH24:MI') AS hora, k.cliente, cl."Cliente_Nome" AS cliente_nome
        FROM cx
        LEFT JOIN LATERAL (SELECT pg.cliente FROM pg WHERE pg.comanda = cx.comanda
                           ORDER BY abs(extract(epoch FROM pg.dl - cx.lanc)) NULLS LAST LIMIT 1) k ON true
        LEFT JOIN public."Cliente" cl ON cl."Codigo" = k.cliente
        ORDER BY cx.lanc, cx.id`, [dia, dia, LOCAL])).rows;

    const tot = totaisVazios();
    const recebimentos = receb.map((r) => {
        const taxa = somar(tot, r.forma, num(r.valor));
        return { id: r.id, hora: r.hora, comanda: num(r.comanda), cliente: r.cliente === null ? null : num(r.cliente), cliente_nome: r.cliente_nome, forma: r.forma, valor: num(r.valor), taxa };
    });
    const movs = await lerMovimentos(db, dia, dia);
    const mv = resumoMov(movs || []);
    // Funcionários (só informação, não entram nos totais do caixa): baixas em folha e vales lançados no dia
    const func = (await db.query(`
        SELECT x.comanda, x.cliente, cl."Cliente_Nome" AS nome, to_char(x.dl, 'YYYY-MM-DD"T"HH24:MI') AS hora,
               CASE WHEN x.forma = 'Baixa_Folha' THEN 'FOLHA' WHEN x.obs ~* '^ *vale +esp' THEN 'VALE_ESPECIE'
                    WHEN x.obs ~* '^ *vale +pix' THEN 'VALE_PIX' ELSE 'VALE' END AS tipo,
               abs(x.total)::float8 AS valor
        FROM (SELECT "Cod_Comanda" AS comanda, "Cliente_Cod" AS cliente, "Data_Lancamento" AS dl, "Forma_Pgto" AS forma, "Observacao" AS obs, "Preco_Total" AS total, "Título" AS local
              FROM public."P_BOAT_z_12_Comandas"
              UNION ALL
              SELECT "Cod_Comanda", "Cliente_Cod", "Data_Lancamento", "Forma_Pgto", "Observacao", "Preco_Total", "Título"
              FROM public."P_BOAT_z_12_Comandas_Fecha") x
        LEFT JOIN public."Cliente" cl ON cl."Codigo" = x.cliente
        WHERE x.dl >= $1::date AND x.dl < $1::date + 1 AND COALESCE(x.local, $2) = $2
          AND (x.forma = 'Baixa_Folha' OR x.obs ~* '^ *vale')
        ORDER BY x.dl`, [dia, LOCAL])).rows.map((r) => ({ ...r, comanda: num(r.comanda), cliente: num(r.cliente), valor: num(r.valor) }));
    return { recebimentos, totais: tot, movimentos: movs ? movs.map(movJSON) : [], tabela_ok: movs !== null, mv, esperado: esperadoDe(tot, mv), funcionarios: func };
}

// Sugestão de troco para a abertura: o que foi contado no último fechamento
async function ultimoFechamento(db, antesDe) {
    if (!(await tabelaExiste(db))) return null;
    const r = (await db.query(`
        SELECT to_char(dia, 'YYYY-MM-DD') AS dia, especie FROM ${TABELA_MOV}
        WHERE local = $2 AND tipo = 'FECHAMENTO' AND cancelado_em IS NULL AND dia < $1
        ORDER BY dia DESC, id DESC LIMIT 1`, [antesDe, LOCAL])).rows[0];
    return r ? { dia: r.dia, especie: num(r.especie) } : null;
}

// ------------------------------------------------------------
// GET /api/caixa/dia?data=YYYY-MM-DD  (padrão: hoje)
// ------------------------------------------------------------
router.get('/dia', autenticar, podeVer, async (req, res) => {
    try {
        const hoje = await hojeSP();
        const dia = req.query.data ? String(req.query.data) : hoje;
        if (!ehData(dia)) return res.status(400).json({ sucesso: false, mensagem: 'Data inválida.' });
        const d = await montarDia(pool, dia);
        const f = d.mv.fechamento;
        // Recebido depois do fechamento: o esperado de agora é diferente do que foi gravado no fechamento
        let depoisDoFechamento = null;
        if (f && f.esperado) {
            const dif = {};
            for (const k of Object.keys(CONFERIDOS)) {
                const v = r2(num(d.esperado[k]) - num(f.esperado[k]));
                if (Math.abs(v) >= 0.01) dif[k] = v;
            }
            if (Object.keys(dif).length) depoisDoFechamento = dif;
        }
        res.json({
            sucesso: true, dia, hoje, local: LOCAL, taxas: TAXAS,
            recebimentos: d.recebimentos, totais: d.totais, esperado: d.esperado,
            funcionarios: d.funcionarios,
            movimentos: d.movimentos, tabela_ok: d.tabela_ok, gravacao_liberada: CAIXA_LIBERAR_GRAVACAO || !/read_only=on/.test(process.env.PGOPTIONS || ''),   // no site (sem PGOPTIONS) sempre liberado
            aberto: !!d.mv.abertura, fechado: !!f, depois_do_fechamento: depoisDoFechamento,
            sugestao_abertura: d.mv.abertura ? null : await ultimoFechamento(pool, dia),
        });
    } catch (erro) {
        console.error('❌ Erro ao carregar o caixa do dia:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar o caixa' });
    }
});

// ------------------------------------------------------------
// GET /api/caixa/periodo?de=YYYY-MM-DD&ate=YYYY-MM-DD  (máx. 93 dias; padrão: últimos 30)
// ------------------------------------------------------------
router.get('/periodo', autenticar, podeVer, async (req, res) => {
    try {
        const hoje = await hojeSP();
        const ate = req.query.ate ? String(req.query.ate) : hoje;
        const de = req.query.de ? String(req.query.de)
            : new Date(Date.parse(ate + 'T12:00:00Z') - 29 * 86400000).toISOString().slice(0, 10);
        if (!ehData(de) || !ehData(ate) || de > ate) return res.status(400).json({ sucesso: false, mensagem: 'Período inválido.' });
        if ((Date.parse(ate) - Date.parse(de)) / 86400000 > 92) return res.status(400).json({ sucesso: false, mensagem: 'Escolha um período de até 3 meses.' });

        const linhas = (await pool.query(SQL_RECEB, [de, ate, LOCAL])).rows;
        const movs = await lerMovimentos(pool, de, ate);
        const dias = {};
        const dDe = (dia) => dias[dia] || (dias[dia] = { dia, totais: totaisVazios(), movs: [] });
        const geral = totaisVazios();
        for (const l of linhas) { somar(dDe(l.dia).totais, l.forma, num(l.valor)); somar(geral, l.forma, num(l.valor)); }
        for (const m of movs || []) dDe(m.dia).movs.push(m);
        const lista = Object.values(dias).sort((a, b) => (a.dia < b.dia ? 1 : -1)).map((x) => {
            const mv = resumoMov(x.movs);
            const esperado = esperadoDe(x.totais, mv);
            let diferenca = null;
            if (mv.fechamento) {
                const e = mv.fechamento.esperado || esperado;
                diferenca = r2(Object.keys(CONFERIDOS).reduce((s, k) => s + (num(mv.fechamento[k]) - num(e[k])), 0));
            }
            const bruto = r2(Object.values(x.totais).reduce((s, t) => s + t.bruto, 0));
            const taxa = r2(Object.values(x.totais).reduce((s, t) => s + t.taxa, 0));
            return { dia: x.dia, totais: x.totais, bruto, taxa, liquido: r2(bruto - taxa), aberto: !!mv.abertura, fechado: !!mv.fechamento, diferenca, sangrias: mv.sangrias };
        });
        const bruto = r2(Object.values(geral).reduce((s, t) => s + t.bruto, 0));
        const taxa = r2(Object.values(geral).reduce((s, t) => s + t.taxa, 0));
        res.json({ sucesso: true, de, ate, hoje, taxas: TAXAS, dias: lista, geral: { totais: geral, bruto, taxa, liquido: r2(bruto - taxa) }, tabela_ok: movs !== null });
    } catch (erro) {
        console.error('❌ Erro ao carregar o período do caixa:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar o período' });
    }
});

// ============================================================
// GRAVAÇÃO
// ============================================================
function erroGravacao(res, erro, oque) {
    if (erro.code === '25006') {
        return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar o caixa, use CAIXA_LIBERAR_GRAVACAO=sim no .env.' });
    }
    if (erro.code === '42P01') {
        return res.status(503).json({ sucesso: false, mensagem: 'A tabela do controle de caixa ainda não foi criada no banco. Nada foi gravado.' });
    }
    if (erro.code === '23505') {
        return res.status(409).json({ sucesso: false, mensagem: 'Já existe esse lançamento para este dia (alguém gravou ao mesmo tempo). Atualize a tela.' });
    }
    console.error(`❌ Erro ao ${oque}:`, erro);
    return res.status(500).json({ sucesso: false, mensagem: `Erro ao ${oque}. Nada foi gravado.` });
}

// Abre a transação travando o dia (um movimento de caixa por vez em cada dia)
async function iniciar(dia) {
    const client = await getClient();
    await client.query(CAIXA_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_caixa_' || $1 || '_' || $2))`, [LOCAL, dia]);
    return client;
}
const quem = (req) => [req.usuario.id_usuario ?? null, String(req.usuario.nome || req.usuario.email || '').slice(0, 120)];

// Dia permitido: operador só mexe no caixa de hoje; administrador também em dias passados (até 31 dias)
async function validarDia(req, diaPedido) {
    const hoje = await hojeSP();
    const dia = diaPedido ? String(diaPedido) : hoje;
    if (!ehData(dia)) return { erro: 'Data inválida.' };
    if (dia > hoje) return { erro: 'Não dá para movimentar o caixa de um dia que ainda não chegou.' };
    if (dia < hoje) {
        if (!pode(req.usuario, 'op.caixa.dias_anteriores', 'sim')) return { erro: 'Seu usuário não pode mexer no caixa de dias anteriores.' };
        if ((Date.parse(hoje) - Date.parse(dia)) / 86400000 > 31) return { erro: 'Só é possível mexer no caixa dos últimos 31 dias.' };
    }
    return { dia, hoje };
}

// POST /api/caixa/abrir  { data?, especie, obs }
router.post('/abrir', autenticar, podeVer, podeGravar, async (req, res) => {
    const v = await validarDia(req, req.body?.data);
    if (v.erro) return res.status(400).json({ sucesso: false, mensagem: v.erro });
    const especie = valorDigitado(req.body?.especie);
    const obs = String(req.body?.obs ?? '').replace(/\s+/g, ' ').trim();
    if (!Number.isFinite(especie) || especie < 0 || Math.abs(especie * 100 - Math.round(especie * 100)) > 1e-6) return res.status(400).json({ sucesso: false, mensagem: 'Informe o troco inicial em espécie (pode ser 0).' });
    if (especie > 100000) return res.status(400).json({ sucesso: false, mensagem: 'Valor alto demais para troco. Confira.' });
    if (obs.length > 250) return res.status(400).json({ sucesso: false, mensagem: 'Observação muito longa (máx. 250 caracteres).' });
    let client;
    try {
        client = await iniciar(v.dia);
        const mv = resumoMov(await lerMovimentos(client, v.dia, v.dia) || []);
        if (mv.fechamento) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'O caixa deste dia já foi fechado.' }); }
        if (mv.abertura) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'O caixa deste dia já foi aberto.' }); }
        const [id, nome] = quem(req);
        const r = await client.query(`
            INSERT INTO ${TABELA_MOV} (local, dia, tipo, especie, obs, criado_por, criado_por_nome)
            VALUES ($1, $2, 'ABERTURA', $3, $4, $5, $6) RETURNING id`, [LOCAL, v.dia, r2(especie), obs || null, id, nome]);
        await client.query('COMMIT');
        console.log(`💰 Caixa ${LOCAL} ${v.dia} ABERTO com ${r2(especie)} — ${req.usuario.email}`);
        res.status(201).json({ sucesso: true, id: r.rows[0].id });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'abrir o caixa');
    } finally { if (client) client.release(); }
});

// POST /api/caixa/movimento  { data?, tipo: 'SANGRIA'|'REFORCO', valor, obs }
router.post('/movimento', autenticar, podeVer, podeGravar, async (req, res) => {
    const v = await validarDia(req, req.body?.data);
    if (v.erro) return res.status(400).json({ sucesso: false, mensagem: v.erro });
    const tipo = String(req.body?.tipo || '').toUpperCase();
    const valor = valorDigitado(req.body?.valor);
    const obs = String(req.body?.obs ?? '').replace(/\s+/g, ' ').trim();
    if (!['SANGRIA', 'REFORCO'].includes(tipo)) return res.status(400).json({ sucesso: false, mensagem: 'Tipo inválido.' });
    if (!Number.isFinite(valor) || valor <= 0 || Math.abs(valor * 100 - Math.round(valor * 100)) > 1e-6) return res.status(400).json({ sucesso: false, mensagem: 'Informe o valor.' });
    if (valor > 100000) return res.status(400).json({ sucesso: false, mensagem: 'Valor alto demais. Confira.' });
    if (obs.length < 3) return res.status(400).json({ sucesso: false, mensagem: tipo === 'SANGRIA' ? 'Diga para onde foi o dinheiro (ex.: cofre, pagamento de fornecedor).' : 'Diga de onde veio o dinheiro.' });
    if (obs.length > 250) return res.status(400).json({ sucesso: false, mensagem: 'Observação muito longa (máx. 250 caracteres).' });
    let client;
    try {
        client = await iniciar(v.dia);
        const mv = resumoMov(await lerMovimentos(client, v.dia, v.dia) || []);
        if (mv.fechamento) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'O caixa deste dia já foi fechado.' }); }
        const [id, nome] = quem(req);
        const r = await client.query(`
            INSERT INTO ${TABELA_MOV} (local, dia, tipo, especie, obs, criado_por, criado_por_nome)
            VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`, [LOCAL, v.dia, tipo, r2(valor), obs, id, nome]);
        await client.query('COMMIT');
        console.log(`💰 Caixa ${LOCAL} ${v.dia} ${tipo} ${r2(valor)} (${obs}) — ${req.usuario.email}`);
        res.status(201).json({ sucesso: true, id: r.rows[0].id });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'registrar a ' + (tipo === 'SANGRIA' ? 'sangria' : 'entrada'));
    } finally { if (client) client.release(); }
});

// POST /api/caixa/fechar  { data?, especie, debito, credito, pix_maquina, obs, esperado_visto }
// O esperado é recalculado aqui; se mudou desde que a tela foi aberta, recusa (alguém recebeu no meio-tempo).
router.post('/fechar', autenticar, podeVer, podeGravar, async (req, res) => {
    const v = await validarDia(req, req.body?.data);
    if (v.erro) return res.status(400).json({ sucesso: false, mensagem: v.erro });
    const contado = {};
    for (const k of Object.keys(CONFERIDOS)) {
        const x = valorDigitado(req.body?.[k]);
        if (!Number.isFinite(x) || x < 0 || Math.abs(x * 100 - Math.round(x * 100)) > 1e-6) {
            return res.status(400).json({ sucesso: false, mensagem: `Informe o valor conferido de ${{ especie: 'espécie', debito: 'débito', credito: 'crédito', pix_maquina: 'Pix na maquininha' }[k]} (pode ser 0).` });
        }
        contado[k] = r2(x);
    }
    const obs = String(req.body?.obs ?? '').replace(/\s+/g, ' ').trim();
    if (obs.length > 500) return res.status(400).json({ sucesso: false, mensagem: 'Observação muito longa (máx. 500 caracteres).' });
    const visto = req.body?.esperado_visto || {};
    let client;
    try {
        client = await iniciar(v.dia);
        const d = await montarDia(client, v.dia);
        if (!d.tabela_ok) { await client.query('ROLLBACK'); return res.status(503).json({ sucesso: false, mensagem: 'A tabela do controle de caixa ainda não foi criada no banco. Nada foi gravado.' }); }
        if (d.mv.fechamento) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'O caixa deste dia já foi fechado.' }); }
        const mudou = Object.keys(CONFERIDOS).some((k) => centavos(d.esperado[k]) !== centavos(num(visto[k])));
        if (mudou) {
            await client.query('ROLLBACK');
            return res.status(409).json({ sucesso: false, mensagem: 'Nada foi gravado: entrou recebimento ou sangria depois que a tela foi aberta. Confira os valores esperados de novo e feche.' });
        }
        const dif = r2(Object.keys(CONFERIDOS).reduce((s, k) => s + contado[k] - d.esperado[k], 0));
        if (Math.abs(dif) >= 0.01 && obs.length < 3) {
            await client.query('ROLLBACK');
            return res.status(400).json({ sucesso: false, mensagem: 'Há diferença no caixa: explique na observação antes de fechar.' });
        }
        const [id, nome] = quem(req);
        const r = await client.query(`
            INSERT INTO ${TABELA_MOV} (local, dia, tipo, especie, debito, credito, pix_maquina, esperado, obs, criado_por, criado_por_nome)
            VALUES ($1, $2, 'FECHAMENTO', $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
            [LOCAL, v.dia, contado.especie, contado.debito, contado.credito, contado.pix_maquina,
             JSON.stringify({ ...d.esperado, taxas: Object.fromEntries(Object.entries(d.totais).map(([f, t]) => [f, t.taxa])) }), obs || null, id, nome]);
        await client.query('COMMIT');
        console.log(`💰 Caixa ${LOCAL} ${v.dia} FECHADO — diferença ${dif} — ${req.usuario.email}`);
        res.status(201).json({ sucesso: true, id: r.rows[0].id, diferenca: dif });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'fechar o caixa');
    } finally { if (client) client.release(); }
});

// POST /api/caixa/cancelar  { id, motivo }  — só administradores; nada é apagado
router.post('/cancelar', autenticar, podeVer, soAdmin, async (req, res) => {
    const id = Number(req.body?.id);
    const motivo = String(req.body?.motivo ?? '').replace(/\s+/g, ' ').trim();
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Lançamento inválido.' });
    if (motivo.length < 3) return res.status(400).json({ sucesso: false, mensagem: 'Informe o motivo do cancelamento.' });
    if (motivo.length > 250) return res.status(400).json({ sucesso: false, mensagem: 'Motivo muito longo (máx. 250 caracteres).' });
    let client;
    try {
        client = await getClient();
        await client.query(CAIXA_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const m = (await client.query(`SELECT id, to_char(dia, 'YYYY-MM-DD') AS dia, tipo, cancelado_em FROM ${TABELA_MOV} WHERE id = $1 AND local = $2 FOR UPDATE`, [id, LOCAL])).rows[0];
        if (!m) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Lançamento não encontrado.' }); }
        if (m.cancelado_em) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Este lançamento já está cancelado.' }); }
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_caixa_' || $1 || '_' || $2))`, [LOCAL, m.dia]);
        if (m.tipo !== 'FECHAMENTO') {
            const fechado = (await client.query(`SELECT 1 FROM ${TABELA_MOV} WHERE local = $1 AND dia = $2 AND tipo = 'FECHAMENTO' AND cancelado_em IS NULL`, [LOCAL, m.dia])).rowCount;
            if (fechado) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'O caixa deste dia está fechado: cancele (reabra) o fechamento primeiro.' }); }
        }
        const [, nome] = quem(req);
        await client.query(`UPDATE ${TABELA_MOV} SET cancelado_em = now(), cancelado_por = $2, cancelado_por_nome = $3, motivo_cancelamento = $4 WHERE id = $1`,
            [id, req.usuario.id_usuario ?? null, nome, motivo]);
        await client.query('COMMIT');
        console.log(`💰 Caixa ${LOCAL} ${m.dia}: ${m.tipo} #${id} CANCELADO (${motivo}) — ${req.usuario.email}`);
        res.json({ sucesso: true });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'cancelar o lançamento');
    } finally { if (client) client.release(); }
});

// ------------------------------------------------------------
// Usado pela comanda (vale em espécie a funcionário): sangria automática no caixa de hoje,
// dentro da MESMA transação da comanda. Devolve uma mensagem de erro (string) se não puder.
// ------------------------------------------------------------
// Caixa de HOJE já fechado? (usado pelo PDV) — V.2612012300
export async function caixaHojeFechado(db = pool) {
    if (!(await tabelaExiste(db))) return false;
    const dia = await hojeSP(db);
    return !!(await db.query(`SELECT 1 FROM ${TABELA_MOV} WHERE local = $1 AND dia = $2 AND tipo = 'FECHAMENTO' AND cancelado_em IS NULL`, [LOCAL, dia])).rowCount;
}

export async function sangriaDoVale(client, { valor, obs, usuario }) {
    if (!CAIXA_LIBERAR_GRAVACAO && process.env.PGOPTIONS && /read_only=on/.test(process.env.PGOPTIONS)) {
        return 'Vale em espécie mexe no caixa: a gravação do caixa está desligada nesta cópia (CAIXA_LIBERAR_GRAVACAO). Nada foi gravado.';
    }
    if (!(await tabelaExiste(client))) return 'Vale em espécie precisa do controle de caixa, que ainda não foi ativado (falta a tabela). Nada foi gravado.';
    const dia = await hojeSP(client);
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_caixa_' || $1 || '_' || $2))`, [LOCAL, dia]);
    const fechado = (await client.query(`SELECT 1 FROM ${TABELA_MOV} WHERE local = $1 AND dia = $2 AND tipo = 'FECHAMENTO' AND cancelado_em IS NULL`, [LOCAL, dia])).rowCount;
    if (fechado) return 'O caixa de hoje já foi fechado: não dá para tirar vale em espécie. Use Pix ou peça para reabrir o caixa. Nada foi gravado.';
    await client.query(`
        INSERT INTO ${TABELA_MOV} (local, dia, tipo, especie, obs, criado_por, criado_por_nome)
        VALUES ($1, $2, 'SANGRIA', $3, $4, $5, $6)`,
        [LOCAL, dia, r2(valor), String(obs).slice(0, 250), usuario.id_usuario ?? null, String(usuario.nome || usuario.email || '').slice(0, 120)]);
    return null;
}

export default router;
