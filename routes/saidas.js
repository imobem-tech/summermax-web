// ============================================================
// ROTAS DE SAÍDAS DE EMBARCAÇÃO - V.2611291100
// Painel de saídas pendentes (SOMENTE CONSULTA).
//
// Tabela: P_BOAT_z_10_Saida_Emb
//   Dt_Agendamento   horário previsto de saída
//   Dt_Saída         saiu de fato
//   Dt_Retorno       voltou
//   Dt_Desistencia   cliente desistiu
//   Dt_Cancela_saida saída cancelada
//   Check            check de saída: true = "OK" (pronta), false = "Em andamento"
//   Cod_Emb_PB       = P_BOAT_1_Embarcacao."Num_PB"
//
// Horários: o Access grava a hora LOCAL em colunas "com fuso", que o
// banco entende como UTC. Lendo em UTC, a hora fica igual à do Access.
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { NOME_EMB } from '../db/nomeEmb.js';   // nome de exibição (sem nome -> modelo + cor)
import { autenticar } from '../middlewares/auth.js';
import { pode, podeAlgum } from '../config/acessos.js';   // V.2612021500: acesso por menu
import { grupoDoPedido, enfileirarWpp } from './os.js';

const router = express.Router();

// Cópia local: o .env abre o banco em SOMENTE LEITURA. Com SAIDAS_LIBERAR_GRAVACAO=sim,
// só o registro de retorno grava (BEGIN READ WRITE); o resto do site local continua protegido.
const LIBERAR_GRAVACAO = String(process.env.SAIDAS_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
// OPERADOR = funcionário do acesso Operacional: também registra retornos (V.2611291400)
const NIVEIS_EDICAO = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA', 'OPERADOR'];
const podeEditarUsuario = (u) => pode(u, 'op.saidas', 'alterar');

async function situacaoBanco() {
    const r = await pool.query('SHOW default_transaction_read_only');
    const copiaLocal = r.rows[0].default_transaction_read_only === 'on';
    return { copiaLocal, gravacao: LIBERAR_GRAVACAO || !copiaLocal };
}

const GRUPO_DONO = 1;
const podeVer = (req, res, next) => {
    if (req.usuario.nivel_acesso === 'SUPER_ADMIN' || req.usuario.id_grupo === GRUPO_DONO) return next();
    return res.status(403).json({ sucesso: false, mensagem: 'Acesso negado às saídas' });
};

const LOCAL = (col) => `(${col} AT TIME ZONE 'UTC')`;
const TXT = (col) => `to_char(${col}, 'YYYY-MM-DD"T"HH24:MI:SS')`;

// ============================================================
// SAÍDAS PENDENTES: de hoje (desde 00:00) até amanhã às 12:00
// GET /api/saidas/pendentes
// ============================================================
router.get('/pendentes', autenticar, podeVer, async (req, res) => {
    try {
        const r = await pool.query(`
            WITH agora AS (SELECT (now() AT TIME ZONE 'America/Sao_Paulo') AS t)
            SELECT s."ID" AS id,
                   ${TXT(LOCAL('s."Dt_Agendamento"'))} AS agendamento,
                   ${TXT(LOCAL('s."Dt_Solicitacao"'))} AS solicitacao,
                   s."Cod_Emb_PB" AS pb,
                   ${NOME_EMB('e')} AS embarcacao, e."Tipo_Embar" AS tipo, e."Pés" AS pes,
                   e."Marca" AS marca, e."Modelo" AS modelo,
                   s."Cod_Proprietário" AS titular_cod, c1."Cliente_Nome" AS titular,
                   s."Cod_Autorizado" AS autorizado_cod, c2."Cliente_Nome" AS autorizado,
                   c2."Cliente_Telefone_Celular" AS celular,
                   s."Grupo_Comp_letra" AS cota,
                   s."Colab_Responsavel" AS colaborador,
                   COALESCE(s."Check", false) AS check_ok,
                   (${LOCAL('s."Dt_Agendamento"')})::date = (SELECT t FROM agora)::date AS hoje,
                   ab.abastecimentos
            FROM public."P_BOAT_z_10_Saida_Emb" s
            -- OS de abastecimento ABERTAS da embarcação (V.2612011800): aparecem no cartão, abaixo do horário
            LEFT JOIN LATERAL (
                SELECT json_agg(json_build_object(
                           'os', o."Código",
                           'litros', substring(o."OS_obs" from '⛽ - [*]([0-9.,]+) litros'),
                           'completar', o."OS_obs" LIKE '%⛽ - *Completar tanque*%',
                           'tipo', substring(o."OS_obs" from 'Abastecer [*]([^*]+)[*]'),
                           'quando', ${TXT(LOCAL('o."OS_Dt"'))},
                           'concluida_em', ${TXT(LOCAL('o."OS_Dt_Fechamento"'))},
                           'cancelado', COALESCE(o."OS_obs_Fechamento" LIKE '%DESISTÊNCIA DO ABASTECIMENTO%', false),
                           'litros_reais', substring(o."OS_obs_Fechamento" from 'Abastecidos ([0-9.,]+) L de')) ORDER BY o."OS_Dt") AS abastecimentos
                FROM public."P_BOAT_9_OS" o
                WHERE o."Num_Emb_PB" = s."Cod_Emb_PB" AND (o."OS_Dt_Fechamento" IS NULL OR ((o."OS_Dt_Fechamento" AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date
                       AND (o."OS_Dt" AT TIME ZONE 'UTC')::date >= (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1)) AND o."Tipo" = 'OS' AND o."OS_obs" LIKE '%⛽%'
            ) ab ON true
            LEFT JOIN public."P_BOAT_1_Embarcacao" e ON e."Num_PB" = s."Cod_Emb_PB"
            LEFT JOIN public."Cliente" c1 ON c1."Codigo"::double precision = s."Cod_Proprietário"
            LEFT JOIN public."Cliente" c2 ON c2."Codigo"::double precision = s."Cod_Autorizado"
            WHERE s."Dt_Saída" IS NULL
              AND s."Dt_Retorno" IS NULL
              AND s."Dt_Desistencia" IS NULL
              AND s."Dt_Cancela_saida" IS NULL
              AND ${LOCAL('s."Dt_Agendamento"')} >= date_trunc('day', (SELECT t FROM agora))
              AND ${LOCAL('s."Dt_Agendamento"')} <  date_trunc('day', (SELECT t FROM agora)) + interval '1 day 12 hours'
            ORDER BY s."Dt_Agendamento", e."Nome_Embar"
        `);
        const agora = await pool.query(`SELECT ${TXT(`now() AT TIME ZONE 'America/Sao_Paulo'`)} AS agora`);
        // Abastecimentos (V.2612012000): OS de abastecimento ABERTAS (com ou sem saída) + as CONCLUÍDAS HOJE que foram abertas hoje ou ontem (selo verde; não traz OS antigas fechadas em lote)
        const ab = await pool.query(`
            SELECT o."Código" AS os, o."Num_Emb_PB" AS pb, ${NOME_EMB('e')} AS embarcacao, e."Tipo_Embar" AS tipo_emb,
                   ${TXT(LOCAL('o."OS_Dt"'))} AS aberta_em, ${TXT(LOCAL('o."OS_Dt_Fechamento"'))} AS concluida_em,
                   COALESCE(o."OS_obs_Fechamento" LIKE '%DESISTÊNCIA DO ABASTECIMENTO%', false) AS cancelado,
                   substring(o."OS_obs_Fechamento" from 'Abastecidos ([0-9.,]+) L de') AS litros_reais,
                   substring(o."OS_obs" from '⛽ - [*]([0-9.,]+) litros') AS litros,
                   o."OS_obs" LIKE '%⛽ - *Completar tanque*%' AS completar,
                   substring(o."OS_obs" from 'Abastecer [*]([^*]+)[*]') AS combustivel,
                   substring(o."OS_obs" from '🙋 \`\`\`([^\`]+)\`\`\`') AS quem,
                   substring(o."OS_obs" from 'Cota n[ºo°] ?([A-Za-z0-9-]+)[)]') AS cota,
                   nullif(trim(both E'_ \\r\\n' from substring(o."OS_obs" from 'Abastecer [*][^*]+[*](.*?)_\\s*(?:\\r?\\n|$)')), '') AS obs,
                   (SELECT ${TXT(LOCAL('s2."Dt_Agendamento"'))} FROM public."P_BOAT_z_10_Saida_Emb" s2
                     WHERE s2."Cod_Emb_PB" = o."Num_Emb_PB" AND s2."Dt_Saída" IS NULL AND s2."Dt_Retorno" IS NULL
                       AND s2."Dt_Desistencia" IS NULL AND s2."Dt_Cancela_saida" IS NULL
                       AND ${LOCAL('s2."Dt_Agendamento"')} >= date_trunc('day', now() AT TIME ZONE 'America/Sao_Paulo')
                     ORDER BY s2."Dt_Agendamento" LIMIT 1) AS proxima_saida
            FROM public."P_BOAT_9_OS" o
            LEFT JOIN public."P_BOAT_1_Embarcacao" e ON e."Num_PB" = o."Num_Emb_PB"
            WHERE (o."OS_Dt_Fechamento" IS NULL OR ((o."OS_Dt_Fechamento" AT TIME ZONE 'UTC')::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date
                       AND (o."OS_Dt" AT TIME ZONE 'UTC')::date >= (now() AT TIME ZONE 'America/Sao_Paulo')::date - 1)) AND o."Tipo" = 'OS' AND o."OS_obs" LIKE '%⛽%'
            ORDER BY (o."OS_Dt_Fechamento" IS NOT NULL), o."OS_Dt"`);
        const n = (v) => (v === null || v === undefined ? null : Number(v));
        res.json({
            sucesso: true,
            agora: agora.rows[0].agora,
            abastecimentos: ab.rows.map((x) => ({ ...x, os: n(x.os), pb: n(x.pb) })),
            saidas: r.rows.map((x) => ({
                ...x, id: n(x.id), pb: n(x.pb), pes: n(x.pes), titular_cod: n(x.titular_cod), autorizado_cod: n(x.autorizado_cod),
            })),
        });
    } catch (erro) {
        console.error('❌ Erro ao listar saídas pendentes:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar as saídas pendentes' });
    }
});

// ============================================================
// 📺 PAINEL TV — V.2612061300 (pedido do Ricardo, 06/12/2026: tela na Fire TV com mais informação)
// GET /api/saidas/hoje → as que VOLTARAM hoje (mais recente primeiro) e quantas SAÍRAM hoje. Só leitura.
// (pendentes e "na água" o painel pega de /pendentes e /retornos)
// ============================================================
router.get('/hoje', autenticar, podeVer, async (req, res) => {
    try {
        const r = await pool.query(`
            WITH agora AS (SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date AS d)
            SELECT s."ID" AS id, ${TXT(LOCAL('s."Dt_Saída"'))} AS saida, ${TXT(LOCAL('s."Dt_Retorno"'))} AS retorno,
                   s."Cod_Emb_PB" AS pb, ${NOME_EMB('e')} AS embarcacao, e."Tipo_Embar" AS tipo,
                   COALESCE(c2."Cliente_Nome", c1."Cliente_Nome") AS autorizado, s."Grupo_Comp_letra" AS cota, s."Colab_Responsavel" AS colaborador
            FROM public."P_BOAT_z_10_Saida_Emb" s
            LEFT JOIN public."P_BOAT_1_Embarcacao" e ON e."Num_PB" = s."Cod_Emb_PB"
            LEFT JOIN public."Cliente" c1 ON c1."Codigo"::double precision = s."Cod_Proprietário"
            LEFT JOIN public."Cliente" c2 ON c2."Codigo"::double precision = s."Cod_Autorizado"
            WHERE s."Dt_Desistencia" IS NULL AND s."Dt_Cancela_saida" IS NULL
              AND (${LOCAL('s."Dt_Retorno"')})::date = (SELECT d FROM agora)
            ORDER BY s."Dt_Retorno" DESC`);
        const n = (await pool.query(`
            SELECT count(*) AS n FROM public."P_BOAT_z_10_Saida_Emb" s
            WHERE s."Dt_Desistencia" IS NULL AND s."Dt_Cancela_saida" IS NULL
              AND (${LOCAL('s."Dt_Saída"')})::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date`)).rows[0].n;
        res.json({ sucesso: true, sairam_hoje: Number(n), voltaram: r.rows.map((x) => ({ ...x, id: Number(x.id), pb: x.pb === null ? null : Number(x.pb) })) });
    } catch (erro) {
        console.error('❌ Erro no painel de hoje:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar as saídas de hoje' });
    }
});

// ============================================================
// 📅 SAÍDAS FUTURAS — V.2612031300 (pedido do Ricardo, 03/12/2026)
// Todas as agendadas que ainda não saíram (nem foram canceladas), de hoje até ?dias (padrão 60, máx. 366)
// GET /api/saidas/futuras?dias=60
// ============================================================
router.get('/futuras', autenticar, podeVer, async (req, res) => {
    const dias = Math.min(366, Math.max(1, parseInt(req.query.dias, 10) || 60));
    try {
        const r = await pool.query(`
            WITH agora AS (SELECT (now() AT TIME ZONE 'America/Sao_Paulo') AS t)
            SELECT s."ID" AS id,
                   ${TXT(LOCAL('s."Dt_Agendamento"'))} AS agendamento,
                   ${TXT(LOCAL('s."Dt_Solicitacao"'))} AS solicitacao,
                   s."Cod_Emb_PB" AS pb,
                   ${NOME_EMB('e')} AS embarcacao, e."Tipo_Embar" AS tipo, e."Pés" AS pes,
                   e."Marca" AS marca, e."Modelo" AS modelo,
                   s."Cod_Proprietário" AS titular_cod, c1."Cliente_Nome" AS titular,
                   s."Cod_Autorizado" AS autorizado_cod, c2."Cliente_Nome" AS autorizado,
                   c2."Cliente_Telefone_Celular" AS celular,
                   s."Grupo_Comp_letra" AS cota,
                   s."Colab_Responsavel" AS colaborador,
                   COALESCE(s."Check", false) AS check_ok,
                   (${LOCAL('s."Dt_Agendamento"')})::date = (SELECT t FROM agora)::date AS hoje
            FROM public."P_BOAT_z_10_Saida_Emb" s
            LEFT JOIN LATERAL (SELECT * FROM public."P_BOAT_1_Embarcacao" e1 WHERE e1."Num_PB" = s."Cod_Emb_PB" ORDER BY e1."Código" LIMIT 1) e ON true
            LEFT JOIN public."Cliente" c1 ON c1."Codigo"::double precision = s."Cod_Proprietário"
            LEFT JOIN public."Cliente" c2 ON c2."Codigo"::double precision = s."Cod_Autorizado"
            WHERE s."Dt_Saída" IS NULL
              AND s."Dt_Retorno" IS NULL
              AND s."Dt_Desistencia" IS NULL
              AND s."Dt_Cancela_saida" IS NULL
              AND ${LOCAL('s."Dt_Agendamento"')} >= date_trunc('day', (SELECT t FROM agora))
              AND ${LOCAL('s."Dt_Agendamento"')} <  date_trunc('day', (SELECT t FROM agora)) + make_interval(days => $1::int)
            ORDER BY s."Dt_Agendamento", s."Cod_Emb_PB"
            LIMIT 1000`, [dias]);
        const agora = await pool.query(`SELECT ${TXT(`now() AT TIME ZONE 'America/Sao_Paulo'`)} AS agora`);
        const n = (v) => (v === null || v === undefined ? null : Number(v));
        res.json({
            sucesso: true, dias, agora: agora.rows[0].agora,
            saidas: r.rows.map((x) => ({ ...x, id: n(x.id), pb: n(x.pb), pes: n(x.pes), titular_cod: n(x.titular_cod), autorizado_cod: n(x.autorizado_cod) })),
        });
    } catch (erro) {
        console.error('❌ Erro ao listar saídas futuras:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar as saídas futuras' });
    }
});

// ============================================================
// RETORNOS PENDENTES: saiu e ainda não voltou (embarcações na água)
// GET /api/saidas/retornos
// ============================================================
router.get('/retornos', autenticar, podeVer, async (req, res) => {
    try {
        const [r, banco] = await Promise.all([pool.query(`
            SELECT s."ID" AS id,
                   ${TXT(LOCAL('s."Dt_Saída"'))} AS saida,
                   ${TXT(LOCAL('s."Dt_Agendamento"'))} AS agendamento,
                   s."Cod_Emb_PB" AS pb, ${NOME_EMB('e')} AS embarcacao, e."Tipo_Embar" AS tipo,
                   s."Cod_Proprietário" AS titular_cod, c1."Cliente_Nome" AS titular,
                   s."Cod_Autorizado" AS autorizado_cod, c2."Cliente_Nome" AS autorizado,
                   c2."Cliente_Telefone_Celular" AS celular,
                   s."Grupo_Comp_letra" AS cota, s."Colab_Responsavel" AS colaborador,
                   s."Hora_Motor_Saida" AS hm_saida
            FROM public."P_BOAT_z_10_Saida_Emb" s
            LEFT JOIN public."P_BOAT_1_Embarcacao" e ON e."Num_PB" = s."Cod_Emb_PB"
            LEFT JOIN public."Cliente" c1 ON c1."Codigo"::double precision = s."Cod_Proprietário"
            LEFT JOIN public."Cliente" c2 ON c2."Codigo"::double precision = s."Cod_Autorizado"
            WHERE s."Dt_Saída" IS NOT NULL
              AND s."Dt_Retorno" IS NULL
              AND s."Dt_Desistencia" IS NULL
              AND s."Dt_Cancela_saida" IS NULL
            ORDER BY s."Dt_Saída" DESC
        `), situacaoBanco()]);
        const n = (v) => (v === null || v === undefined ? null : Number(v));
        res.json({
            sucesso: true,
            gravacao: banco.gravacao,
            pode_editar: podeEditarUsuario(req.usuario),
            retornos: r.rows.map((x) => ({
                ...x, id: n(x.id), pb: n(x.pb), titular_cod: n(x.titular_cod), autorizado_cod: n(x.autorizado_cod), hm_saida: n(x.hm_saida),
            })),
        });
    } catch (erro) {
        console.error('❌ Erro ao listar retornos pendentes:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os retornos pendentes' });
    }
});

// ============================================================
// REGISTRAR RETORNO
// POST /api/saidas/:id/retorno   { retorno: "2026-11-29T15:40" }  (hora local de Brasília)
// Grava só "Dt_Retorno", igual ao Access e ao comando rrr do robô.
// ============================================================
router.post('/:id/retorno', autenticar, podeVer, async (req, res) => {
    if (!podeEditarUsuario(req.usuario)) {
        return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não tem permissão para registrar retornos.' });
    }
    const id = Number(req.params.id);
    const retorno = String(req.body?.retorno || '').trim();
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Saída inválida.' });
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(retorno)) {
        return res.status(400).json({ sucesso: false, mensagem: 'Data/hora de retorno inválida.' });
    }

    let client;
    try {
        client = await getClient();
        await client.query(LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');

        // Trava a linha e confere a situação atual (o Access ou o robô podem ter registrado antes)
        const atual = await client.query(`
            SELECT "ID", ${TXT(LOCAL('"Dt_Saída"'))} AS saida,
                   "Dt_Retorno" IS NOT NULL AS ja_retornou,
                   "Dt_Desistencia" IS NOT NULL AS desistiu,
                   "Dt_Cancela_saida" IS NOT NULL AS cancelada,
                   ($1::timestamp < ${LOCAL('"Dt_Saída"')}) AS antes_da_saida,
                   ($1::timestamp > (now() AT TIME ZONE 'America/Sao_Paulo') + interval '5 minutes') AS no_futuro
            FROM public."P_BOAT_z_10_Saida_Emb" WHERE "ID" = $2 FOR UPDATE`, [retorno, id]);
        const s = atual.rows[0];
        const recusa = !s ? 'Saída não encontrada.'
            : !s.saida ? 'Esta embarcação ainda não saiu.'
            : s.ja_retornou ? 'O retorno desta saída já foi registrado (talvez pelo Access ou pelo WhatsApp). Atualize a lista.'
            : s.desistiu ? 'Esta saída está marcada como desistência.'
            : s.cancelada ? 'Esta saída foi cancelada.'
            : s.antes_da_saida ? 'O horário de retorno não pode ser antes do horário de saída.'
            : s.no_futuro ? 'O horário de retorno não pode estar no futuro.'
            : null;
        if (recusa) {
            await client.query('ROLLBACK');
            return res.status(409).json({ sucesso: false, mensagem: recusa });
        }

        // Grava a hora local "como UTC", do mesmo jeito que o Access e o robô
        await client.query(`
            UPDATE public."P_BOAT_z_10_Saida_Emb"
               SET "Dt_Retorno" = ($1::timestamp AT TIME ZONE 'UTC')
             WHERE "ID" = $2 AND "Dt_Retorno" IS NULL`, [retorno, id]);

        // Aviso no grupo (V.2612020200): texto do comando "rrr" do robô (wpp/comandos/retorno.js),
        // SÓ no grupo da cota exata; sem ele, devolve o texto para copiar.
        let mensagem = null, grupos = [];
        if (req.body?.enviar_grupo) {
            const d = (await client.query(`
                SELECT s."Cod_Emb_PB" AS pb, s."Grupo_Comp_letra" AS cota, s."Cod_Autorizado" AS aut, c."Cliente_Nome" AS nome,
                       (SELECT COALESCE(sum(k."Preco_Total"), 0) FROM public."P_BOAT_z_12_Comandas" k WHERE k."Cliente_Cod" = s."Cod_Autorizado") AS comanda
                  FROM public."P_BOAT_z_10_Saida_Emb" s LEFT JOIN public."Cliente" c ON c."Codigo"::double precision = s."Cod_Autorizado"
                 WHERE s."ID" = $1`, [id])).rows[0];
            const cota = String(d.cota || '').trim().toUpperCase();
            if (cota) grupos = (await client.query(`SELECT grupowppid AS id FROM public.wpp_grupos_agenda
                WHERE pb = $1 AND UPPER(COALESCE(cota, '')) = $2 AND COALESCE(grupowppid, '') <> ''`, [d.pb, cota])).rows;
            const [dia, hora] = [retorno.slice(8, 10) + '/' + retorno.slice(5, 7), retorno.slice(11, 16)];
            const comanda = Number(d.comanda) > 1 ? Number(d.comanda) : null;
            const quem = String(req.usuario.nome || '').trim();
            mensagem = `${CABECALHO_MARUJO}
✅ RETORNO_${retorno.slice(8, 10)}${hora.replace(':', '')}
${dia} ${hora}
${d.nome || 'Autorizado: ' + d.aut}
`
                + (quem ? `${quem}
` : '') + `Emb ${Number(d.pb)}-${d.cota || ''}`
                + (comanda ? `

*Comanda aberta R$ ${comanda.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}*` : '');
            for (const g of grupos) await enfileirarWpp(client, g.id, mensagem);
        }
        await client.query('COMMIT');
        console.log(`⚓ Retorno registrado por ${req.usuario.email}: saída ${id} às ${retorno}${grupos.length ? ' · aviso no grupo' : ''}`);
        res.json({ sucesso: true, id, retorno, grupos: grupos.length, mensagem });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') {
            return res.status(503).json({
                sucesso: false,
                mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar só os retornos, use SAIDAS_LIBERAR_GRAVACAO=sim no .env.',
            });
        }
        console.error('❌ Erro ao registrar retorno:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao registrar o retorno' });
    } finally {
        if (client) client.release();
    }
});

// ============================================================
// 📲 MENSAGEM "CONTROLE DE ATIVIDADES" PARA O GRUPO SUMMER CONTROLE — V.2612020300
// Igual ao botão "Whats CONTROLE" do Access (PB_06_Embarcacao_Saidas_Aberto + macro Colaborador_Responsavel):
//   "🚜_CONTROLE_DE_ATIVIDADES" e, para cada saída pendente COM colaborador e ainda NÃO pronta:
//   *COLABORADOR* / *PB*   Local_*CTG|GRACIOSA* / ```Tip_Marca-Nome / Autorizado(10) dd/mm_ddd_hh:nn```
// Opções (desligadas = igual ao Access): incluir sem colaborador, incluir abastecimentos pendentes. Prontas NUNCA entram.
// O site só coloca a mensagem na fila do robô. Grupo FIXO por enquanto (cadastrar no banco depois: ideia 33).
// ============================================================
const GRUPO_CONTROLE = { id: '556332258473-1556977816@g.us', nome: 'SUMMER CONTROLE' };
const DIAS_SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];

router.get('/controle', autenticar, podeVer, async (req, res) => {
    const semColab = req.query.sem_colab === '1', abast = req.query.abast === '1';   // prontas NUNCA entram (como no Access)
    try {
        const r = await pool.query(`
            WITH agora AS (SELECT (now() AT TIME ZONE 'America/Sao_Paulo') AS t)
            SELECT s."ID" AS id, s."Cod_Emb_PB" AS pb, ${TXT(LOCAL('s."Dt_Agendamento"'))} AS agendamento,
                   ${NOME_EMB('e')} AS nome, e."Tipo_Embar" AS tipo, e."Marca" AS marca, e."Plano_Contrato" AS plano,
                   COALESCE(c2."Cliente_Nome", c1."Cliente_Nome") AS autorizado, s."Colab_Responsavel" AS colab, COALESCE(s."Check", false) AS pronta
            FROM public."P_BOAT_z_10_Saida_Emb" s
            LEFT JOIN public."P_BOAT_1_Embarcacao" e ON e."Num_PB" = s."Cod_Emb_PB"
            LEFT JOIN public."Cliente" c1 ON c1."Codigo"::double precision = s."Cod_Proprietário"
            LEFT JOIN public."Cliente" c2 ON c2."Codigo"::double precision = s."Cod_Autorizado"
            WHERE s."Dt_Saída" IS NULL AND s."Dt_Retorno" IS NULL AND s."Dt_Desistencia" IS NULL AND s."Dt_Cancela_saida" IS NULL
              AND ${LOCAL('s."Dt_Agendamento"')} >= date_trunc('day', (SELECT t FROM agora))
              AND ${LOCAL('s."Dt_Agendamento"')} <  date_trunc('day', (SELECT t FROM agora)) + interval '1 day 12 hours'
            ORDER BY s."Dt_Agendamento", e."Nome_Embar"`);
        const itens = r.rows.filter((x) => (semColab || String(x.colab || '').trim()) && !x.pronta);
        const blocos = itens.map((x) => {
            const d = new Date(x.agendamento);
            const quando = `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}_${DIAS_SEM[d.getDay()]}_${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
            const local = /ctg$/i.test(String(x.plano || '')) ? '*CTG*' : '*GRACIOSA*';
            const colab = String(x.colab || '').trim() ? `*${String(x.colab).trim()}*` : '*⚠️ SEM COLABORADOR*';
            const emb = `${String(x.tipo || '').trim().slice(0, 3)}_${String(x.marca || '').trim()}-${String(x.nome || '').trim()}`;
            return [colab, `*${Number(x.pb)}*   Local_${local}`, '```' + emb, `${String(x.autorizado || '-').trim().slice(0, 10)} ${quando}` + '```'].join('\n');
        });
        let ab = [];
        if (abast) {
            ab = (await pool.query(`
                SELECT o."Num_Emb_PB" AS pb, ${NOME_EMB('e')} AS nome,
                       substring(o."OS_obs" from '⛽ - [*]([0-9.,]+) litros') AS litros, substring(o."OS_obs" from 'Abastecer [*]([^*]+)[*]') AS tipo,
                       o."OS_obs" LIKE '%⛽ - *Completar tanque*%' AS completar
                FROM public."P_BOAT_9_OS" o LEFT JOIN public."P_BOAT_1_Embarcacao" e ON e."Num_PB" = o."Num_Emb_PB"
                WHERE o."OS_Dt_Fechamento" IS NULL AND o."Tipo" = 'OS' AND o."OS_obs" LIKE '%⛽%' ORDER BY o."OS_Dt"`)).rows;
        }
        const partes = ['🚜_CONTROLE_DE_ATIVIDADES', ''];
        if (blocos.length) partes.push(blocos.join('\n\n'));
        else partes.push('_Nenhuma saída pendente para listar._');
        if (ab.length) partes.push('', '⛽ *ABASTECIMENTOS PENDENTES*', ...ab.map((a) => `*${Number(a.pb)}* ${String(a.nome || '').trim()} · ${a.completar ? 'completar tanque' : (a.litros || '?') + ' L'} ${a.tipo || ''}`.trim()));
        res.json({ sucesso: true, grupo: GRUPO_CONTROLE.nome, mensagem: partes.join('\n'), saidas: blocos.length, total_pendentes: r.rows.length, abastecimentos: ab.length });
    } catch (erro) {
        console.error('❌ Erro ao montar o CONTROLE:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao montar a mensagem' });
    }
});

// POST /api/saidas/controle/enviar  { mensagem }  → fila do robô, grupo SUMMER CONTROLE
router.post('/controle/enviar', autenticar, podeVer, async (req, res) => {
    if (!podeEditarUsuario(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode enviar mensagens.' });
    const mensagem = String(req.body?.mensagem ?? '').replace(/\r\n?/g, '\n').trim();
    if (mensagem.length < 10) return res.status(400).json({ sucesso: false, mensagem: 'Mensagem vazia.' });
    if (mensagem.length > 6000) return res.status(400).json({ sucesso: false, mensagem: 'Mensagem muito longa (máx. 6000 caracteres).' });
    let client;
    try {
        client = await getClient();
        await client.query(LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        await enfileirarWpp(client, GRUPO_CONTROLE.id, mensagem);
        await client.query('COMMIT');
        console.log(`📲 CONTROLE enviado para a fila (${mensagem.length} caracteres) — ${req.usuario.email}`);
        res.json({ sucesso: true, grupo: GRUPO_CONTROLE.nome });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi enviado. Use SAIDAS_LIBERAR_GRAVACAO=sim no .env.' });
        console.error('❌ Erro ao enviar o CONTROLE:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao enviar a mensagem' });
    } finally { if (client) client.release(); }
});

// ============================================================
// COLABORADOR RESPONSÁVEL — V.2612020200
// GET  /api/saidas/colaboradores           a MESMA lista do Access (combo Colaborador_x do PB_06_Embarcacao_Saidas_Aberto):
//                                          Produto grupo 2 / subgrupo 9 ("REC/ATIVIDADE PART. <nome>"), nome = Mid(descrição, 21, 28)
// POST /api/saidas/:id/colaborador { nome } grava "Colab_Responsavel" (nome vazio = sem colaborador). Admin e Operador.
// ============================================================
const SQL_COLABS = `SELECT DISTINCT trim(substr("descrição", 21, 28)) AS nome FROM public."Produto"
                    WHERE "Grupo" = 2 AND "Sub_Grupo" = 9 AND COALESCE(trim(substr("descrição", 21, 28)), '') <> '' ORDER BY 1`;
router.get('/colaboradores', autenticar, podeVer, async (req, res) => {
    try {
        const r = await pool.query(SQL_COLABS);
        res.json({ sucesso: true, colaboradores: r.rows.map((x) => ({ nome: x.nome, local: '' })) });
    } catch (erro) {
        console.error('❌ Erro ao listar colaboradores:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os colaboradores' });
    }
});
router.post('/:id/colaborador', autenticar, podeVer, async (req, res) => {
    if (!podeEditarUsuario(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode alterar a saída.' });
    const id = Number(req.params.id);
    const nome = String(req.body?.nome ?? '').trim();
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Saída inválida.' });
    let client;
    try {
        client = await getClient();
        await client.query(LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        if (nome) {
            const ok = (await client.query(SQL_COLABS)).rows.some((x) => x.nome === nome);
            if (!ok) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Colaborador não está na lista (Produtos "REC/ATIVIDADE PART.").' }); }
        }
        const r = await client.query(`
            UPDATE public."P_BOAT_z_10_Saida_Emb" SET "Colab_Responsavel" = $2
             WHERE "ID" = $1 AND "Dt_Saída" IS NULL AND "Dt_Desistencia" IS NULL AND "Dt_Cancela_saida" IS NULL
            RETURNING "ID"`, [id, nome || null]);
        if (!r.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Esta saída já saiu ou foi cancelada. Atualize a tela.' }); }
        await client.query('COMMIT');
        console.log(`👷 Saída ${id}: colaborador ${nome || '(nenhum)'} — ${req.usuario.email}`);
        res.json({ sucesso: true, id, colaborador: nome || null });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Use SAIDAS_LIBERAR_GRAVACAO=sim no .env.' });
        console.error('❌ Erro ao gravar colaborador:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao gravar o colaborador' });
    } finally { if (client) client.release(); }
});

// ============================================================
// MARCAR PRONTA (check de saída) — V.2612012200
// POST /api/saidas/:id/pronta  { pronta: true|false }
// Campo "Check" da saída (no Access: caixa "OK" / "Em andamento"). Admin e Operador.
// ============================================================
router.post('/:id/pronta', autenticar, podeVer, async (req, res) => {
    if (!podeEditarUsuario(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode marcar a saída.' });
    const id = Number(req.params.id);
    const pronta = req.body?.pronta === true;
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Saída inválida.' });
    let client;
    try {
        client = await getClient();
        await client.query(LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const r = await client.query(`
            UPDATE public."P_BOAT_z_10_Saida_Emb" SET "Check" = $2
             WHERE "ID" = $1 AND "Dt_Saída" IS NULL AND "Dt_Desistencia" IS NULL AND "Dt_Cancela_saida" IS NULL
            RETURNING "ID"`, [id, pronta]);
        if (!r.rowCount) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Esta saída já saiu ou foi cancelada. Atualize a tela.' }); }
        await client.query('COMMIT');
        console.log(`⚓ Saída ${id} marcada como ${pronta ? 'PRONTA' : 'em preparação'} por ${req.usuario.email}`);
        res.json({ sucesso: true, id, pronta });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Use SAIDAS_LIBERAR_GRAVACAO=sim no .env.' });
        console.error('❌ Erro ao marcar saída:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao marcar a saída' });
    } finally { if (client) client.release(); }
});

// ============================================================
// CANCELAR SAÍDA (desistência) — V.2612012200
// POST /api/saidas/:id/cancelar  { motivo, enviar_wpp, grupo_id }
// Igual ao Access (PB_06_DECIDA_cancela): Dt_Desistencia = agora (hora local como o Access grava) e fecha
// a OS da saída com o motivo (Tipo 'SAÍDA' criada no agendamento, achada pela "Previsão Saída" deste horário,
// ou a OS 'SAIDA' ligada pelo ID_Saida). Só antes de sair. Mensagem no grupo no mesmo formato do app dos cotistas.
// ============================================================
router.post('/:id/cancelar', autenticar, podeVer, async (req, res) => {
    if (!podeEditarUsuario(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode cancelar saídas.' });
    const id = Number(req.params.id);
    const motivo = String(req.body?.motivo ?? '').replace(/\s+/g, ' ').trim();
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Saída inválida.' });
    if (motivo.replace(/\s/g, '').length < 5) return res.status(400).json({ sucesso: false, mensagem: 'Informe o motivo do cancelamento (pelo menos 5 letras).' });
    if (motivo.length > 500) return res.status(400).json({ sucesso: false, mensagem: 'Motivo muito longo (máx. 500 caracteres).' });
    const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();
    let client;
    try {
        client = await getClient();
        await client.query(LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const s = (await client.query(`
            SELECT "ID" AS id, "Cod_Emb_PB" AS pb, "Cod_Autorizado" AS aut, "Grupo_Comp_letra" AS cota,
                   ${TXT(LOCAL('"Dt_Agendamento"'))} AS agendamento, to_char(${LOCAL('"Dt_Agendamento"')}, 'DD/MM/YYYY HH24:MI') AS ag_br,
                   "Dt_Saída" IS NOT NULL AS saiu, "Dt_Desistencia" IS NOT NULL AS desistiu, "Dt_Cancela_saida" IS NOT NULL AS cancelada
            FROM public."P_BOAT_z_10_Saida_Emb" WHERE "ID" = $1 FOR UPDATE`, [id])).rows[0];
        const recusa = !s ? 'Saída não encontrada.' : s.saiu ? 'Esta embarcação já saiu do pátio: não dá para cancelar.'
            : (s.desistiu || s.cancelada) ? 'Esta saída já foi cancelada. Atualize a tela.' : null;
        if (recusa) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: recusa }); }
        const pb = Number(s.pb);
        const wpp = await grupoDoPedido(client, pb, req.body);
        if (wpp.erro) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: wpp.erro }); }

        await client.query(`
            UPDATE public."P_BOAT_z_10_Saida_Emb"
               SET "Dt_Desistencia" = ((now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'UTC')
             WHERE "ID" = $1`, [id]);
        const agoraBr = (await client.query(`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI:SS') AS t`)).rows[0].t;
        const osFechadas = await client.query(`
            UPDATE public."P_BOAT_9_OS"
               SET "OS_Dt_Fechamento" = ((now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'UTC'),
                   "OS_obs_Fechamento" = concat_ws(E'\r\n', NULLIF(trim("OS_obs_Fechamento"), ''), $3::text)
             WHERE "OS_Dt_Fechamento" IS NULL AND "Num_Emb_PB" = $1
               AND (("Tipo" = 'SAÍDA' AND "OS_obs" LIKE '%Previsão Saída: ' || $2 || '%') OR ("Tipo" IN ('SAIDA', 'SAÍDA') AND "ID_Saida" = $4))
            RETURNING "Código"`, [pb, s.ag_br, `${motivo}-${agoraBr} (saída cancelada pelo site por ${quem})`, id]);

        if (wpp.grupo) {
            const msg = ['🚫 DESISTÊNCIA DE AGENDAMENTO', `PB: ${pb} Grupo: ${s.cota || '-'}`, `Autorizado: ${s.aut ?? '-'}`,
                `Dt. Agendada: ${s.ag_br}`, `Dt. Desistência: ${agoraBr.slice(0, 16)}`, `Motivo: ${motivo}`].join('\n');
            await enfileirarWpp(client, wpp.grupo, msg);
        }
        await client.query('COMMIT');
        console.log(`🚫 Saída ${id} (PB ${pb}) cancelada por ${req.usuario.email}: ${motivo} · OS fechadas: ${osFechadas.rows.map((r) => r['Código']).join(', ') || 'nenhuma'}`);
        res.json({ sucesso: true, id, os_fechadas: osFechadas.rows.map((r) => Number(r['Código'])), wpp_enviado: !!wpp.grupo });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Use SAIDAS_LIBERAR_GRAVACAO=sim no .env.' });
        console.error('❌ Erro ao cancelar saída:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao cancelar a saída. Nada foi gravado.' });
    } finally { if (client) client.release(); }
});

// ============================================================
// AGENDAR SAÍDA PELO PAINEL DA EMBARCAÇÃO — V.2612020000
// Mesmas regras e mensagens do calendário (calendario-boat: api/agendar.js e
// api/inadimplencia_cliente.js), com o funcionário no lugar do cotista:
//   - contas vencidas do autorizado: lista na tela; > 9 dias de atraso bloqueia o
//     OPERADOR (o administrador pode liberar, confirmando). As "Contas em Aberto"
//     vão para o privado do cliente e para o grupo ESPELHO FINANCEIRO, pela fila do robô;
//   - duas saídas da embarcação no mesmo dia: proibido;
//   - limite da cota (último dígito, ex.: X4 = 4) e horário mínimo (ALLMAX 11h,
//     SUMMER 9h / 11h para amanhã pedido depois das 15h): só avisam, com confirmação;
//   - grava em P_BOAT_z_10_Saida_Emb como o calendário e manda "🚤 NOVO AGENDAMENTO"
//     SÓ no grupo cadastrado com a cota exata (pb + cota). Diferente do calendário, NÃO
//     cai nos grupos sem cota (pedido do Ricardo, 01/12): sem grupo da cota, o site avisa
//     e oferece a mensagem para copiar.
// A previsão do tempo que o robô manda no agendamento do mesmo dia não é enviada daqui.
// ============================================================
const ADMINS_SAIDA = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA'];
const COD_ALLMAX = 4255;
const CABECALHO_MARUJO = '```Olá, sou o seu\nAssistente Virtual``` *Marujo⚓*\n```--------------------------```';
const VERSAO_WPP_AGENDA = process.env.VERSAO_WPP || 'Allmax®2604232353';
const ESPELHO_FINANCEIRO_ID = process.env.ESPELHO_FINANCEIRO_ID || '120363424805097946@g.us';
const DIAS_SEMANA = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const dataBr = (iso) => String(iso).split('-').reverse().join('/');
const diaSemana = (iso) => { const [a, m, d] = String(iso).split('-').map(Number); return DIAS_SEMANA[new Date(a, m - 1, d).getDay()]; };
const valorBr = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const limiteDaCota = (cota) => { const m = String(cota || '').match(/(\d)$/); return m ? Number(m[1]) : 0; };
function jidDoCelular(tel) {
    const t = String(tel || '').replace(/\D+/g, '');
    if (!t) return null;
    let j = t.startsWith('55') ? t : '55' + t;
    if (j.length === 12) j = j.slice(0, 4) + '9' + j.slice(4);
    return j + '@s.whatsapp.net';
}
function pedidoAgenda(q) {
    const pb = Number(q?.pb), autorizado = Number(q?.autorizado);
    const cota = String(q?.cota ?? '').trim().toUpperCase();
    const data = String(q?.data ?? '').trim(), hora = String(q?.hora ?? '').trim().slice(0, 5);
    if (!Number.isInteger(pb) || pb <= 0) return { erro: 'Embarcação inválida.' };
    if (!Number.isInteger(autorizado) || autorizado <= 0) return { erro: 'Escolha quem vai sair (autorizado).' };
    if (!/^[A-Z0-9]{1,4}$/.test(cota)) return { erro: 'Informe a cota (ex.: 11, E1, X4).' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return { erro: 'Informe a data da saída.' };
    if (!/^\d{2}:\d{2}$/.test(hora)) return { erro: 'Informe a hora da saída (HH:MM).' };
    return { pb, autorizado, cota, data, hora };
}

// Tudo o que o calendário confere, sem gravar nada
async function analisarAgenda(db, p) {
    const t = (await db.query(`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD') AS hoje,
        to_char((now() AT TIME ZONE 'America/Sao_Paulo') + interval '1 day', 'YYYY-MM-DD') AS amanha,
        extract(hour FROM now() AT TIME ZONE 'America/Sao_Paulo')::int AS hora,
        extract(dow FROM now() AT TIME ZONE 'America/Sao_Paulo')::int AS dow`)).rows[0];
    const e = (await db.query(`SELECT "Num_PB" AS pb, "Nome_Embar" AS nome, "Cod_Cliente" AS dono FROM public."P_BOAT_1_Embarcacao" WHERE "Num_PB" = $1 ORDER BY "Código" LIMIT 1`, [p.pb])).rows[0];
    if (!e) return { erro: 'Embarcação não encontrada.' };
    const aut = (await db.query(`SELECT "Codigo" AS cod, "Cliente_Nome" AS nome, "Cliente_Telefone_Celular" AS celular FROM public."Cliente" WHERE "Codigo" = $1`, [p.autorizado])).rows[0];
    if (!aut) return { erro: 'Autorizado não encontrado no cadastro de clientes.' };
    if (p.data < t.hoje) return { erro: 'A data da saída já passou.' };

    // contas vencidas (mesma consulta do calendário: qualquer conta vencida e não paga)
    const contas = (await db.query(`
        SELECT "Descrição" AS descricao, "Valor" AS valor, to_char("Data_Vencimento", 'DD/MM/YYYY') AS vencimento,
               COALESCE(NULLIF(trim("agendamento_obs"), ''), '') AS link,
               ($2::date - "Data_Vencimento"::date) AS dias
          FROM public."Contas_Receber"
         WHERE "Código_Cliente" = $1 AND "Data_Pagamento" IS NULL AND "Data_Vencimento"::date < $2::date
         ORDER BY "Data_Vencimento"`, [p.autorizado, t.hoje])).rows.map((c) => ({ ...c, valor: Number(c.valor), dias: Number(c.dias) }));
    const diasAtraso = contas.length ? Math.max(...contas.map((c) => c.dias)) : 0;

    const conflito = (await db.query(`
        SELECT "ID" AS id, to_char("Dt_Agendamento" AT TIME ZONE 'UTC', 'HH24:MI') AS hora, "Grupo_Comp_letra" AS cota
          FROM public."P_BOAT_z_10_Saida_Emb"
         WHERE "Cod_Emb_PB" = $1 AND ("Dt_Agendamento" AT TIME ZONE 'UTC')::date = $2::date
           AND "Dt_Desistencia" IS NULL AND "Dt_Cancela_saida" IS NULL LIMIT 1`, [p.pb, p.data])).rows[0] || null;

    const limite = limiteDaCota(p.cota);
    const contingencia = p.data === t.hoje && t.dow >= 2 && t.dow <= 4;
    const futuras = (await db.query(`
        SELECT to_char(("Dt_Agendamento" AT TIME ZONE 'UTC')::date, 'YYYY-MM-DD') AS d
          FROM public."P_BOAT_z_10_Saida_Emb"
         WHERE "Cod_Emb_PB" = $1 AND "Cod_Autorizado" = $2 AND "Grupo_Comp_letra" = $3
           AND ("Dt_Agendamento" AT TIME ZONE 'UTC')::date >= $4::date
           AND "Dt_Desistencia" IS NULL AND "Dt_Cancela_saida" IS NULL ORDER BY 1`, [p.pb, p.autorizado, p.cota, t.hoje])).rows.map((r) => r.d);

    const allmax = Number(e.dono) === COD_ALLMAX;
    const horaMinima = allmax ? 11 : (p.data === t.amanha && t.hora >= 15 ? 11 : 9);
    const avisos = [];
    if (!limite) avisos.push(`A cota "${p.cota}" não termina em número: o calendário não aceitaria este agendamento.`);
    else if (!contingencia && futuras.length >= limite) avisos.push(`Limite da cota ${p.cota} (${limite}) atingido: ${[...new Set(futuras)].map(dataBr).join(', ')}.`);
    if (Number(p.hora.slice(0, 2)) < horaMinima) avisos.push(`Cliente ${allmax ? 'ALLMAX' : 'SUMMER'}: pelo calendário, o horário seria a partir de ${String(horaMinima).padStart(2, '0')}:00.`);

    // grupo do WhatsApp: só o da cota exata (pb + cota). Sem ele, nada vai para grupo nenhum.
    const grupos = (await db.query(`SELECT grupowppid AS id, nomegrupowpp AS nome FROM public.wpp_grupos_agenda
        WHERE pb = $1 AND UPPER(COALESCE(cota, '')) = $2 AND COALESCE(grupowppid, '') <> '' ORDER BY nomegrupowpp`, [p.pb, p.cota])).rows;

    return { hoje: t.hoje, emb: { pb: Number(e.pb), nome: e.nome, dono: Number(e.dono) }, aut: { cod: Number(aut.cod), nome: aut.nome, celular: aut.celular, jid: jidDoCelular(aut.celular) },
             contas, diasAtraso, bloqueado: diasAtraso > 9, conflito, limite, futuras, contingencia, horaMinima, avisos, grupos };
}

function msgNovoAgendamento(p, codigo) {
    return `${CABECALHO_MARUJO}\n🚤 NOVO AGENDAMENTO\nPB: ${p.pb}\nGrupo: ${p.cota}\nAutorizado: ${p.autorizado}\nData: ${dataBr(p.data)} - ${diaSemana(p.data)}\nHora: ${p.hora}\nCódigo: ${codigo}\n\n${VERSAO_WPP_AGENDA}`;
}
// "Contas em Aberto": privado do cliente e espelho gerencial (textos do api/inadimplencia_cliente.js)
function msgsContas(a, p, bloqueado) {
    const status = bloqueado ? 'BLOQUEADO' : 'liberado';
    const atraso = `⚠️ Atraso de ${a.diasAtraso} dias. Caso ainda não tenha regularizado o débito, faça para garantir a manutenção do agendamento.`;
    const fatura = (f) => [`*${f.descricao}*`, `  | Valor Original: R$ ${valorBr(f.valor)}`, `  | Vencimento: ${f.vencimento}`,
        ...(String(f.link || '').trim() ? ['  | Link:', `  | ${String(f.link).trim()}`] : [])].join('\n');
    const privado = ['*ALLMAX COTAS*', '*SUMMER NÁUTICA*', '', `Agendamento para ${dataBr(p.data)} ${status}`, '', atraso, '',
        '⚠️ *Informações sobre Contas em Aberto*', '', ...a.contas.map((f) => fatura(f) + '\n'),
        '_Caso não reconheça a conta, favor comunicar, para que se proceda o ajuste/baixa._',
        '_Desconsidere caso já tenha quitado, a baixa bancária pode demorar até 2 dias._'].join('\n');
    const espelho = `*SAÍDA - ${p.pb}-${p.cota}*\n👤 *${a.aut.nome || 'Cód. ' + p.autorizado}* (Cód. ${p.autorizado})\n📱 ${a.aut.celular || 'sem telefone'}\n\n` +
        `Agendamento para ${dataBr(p.data)} ${status}\n\n${atraso}\n\n⚠️ *Informações sobre Contas em Aberto*\n\n` + a.contas.map(fatura).join('\n\n');
    return { privado, espelho };
}
async function enfileirarContas(db, a, p, bloqueado) {
    const m = msgsContas(a, p, bloqueado);
    if (a.aut.jid) await enfileirarWpp(db, a.aut.jid, m.privado);
    await enfileirarWpp(db, ESPELHO_FINANCEIRO_ID, m.espelho);
    return { privado: !!a.aut.jid, espelho: true };
}

// GET /api/saidas/agendar/analise?pb&autorizado&cota&data&hora — não grava
router.get('/agendar/analise', autenticar, podeVer, async (req, res) => {
    const p = pedidoAgenda(req.query);
    if (p.erro) return res.status(400).json({ sucesso: false, mensagem: p.erro });
    try {
        const a = await analisarAgenda(pool, p);
        if (a.erro) return res.status(400).json({ sucesso: false, mensagem: a.erro });
        const { gravacao } = await situacaoBanco();
        const admin = pode(req.usuario, 'op.saidas.liberar_atraso', 'sim');
        res.json({ sucesso: true, ...a, aut: { cod: a.aut.cod, nome: a.aut.nome, celular: a.aut.celular, tem_celular: !!a.aut.jid }, admin, gravacao,
                   pode_editar: podeEditarUsuario(req.usuario) && pode(req.usuario, 'op.saidas.agendar', 'sim'), mensagem: msgNovoAgendamento(p, '(gerado ao gravar)') });
    } catch (erro) {
        console.error('❌ Erro ao analisar agendamento:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao conferir o agendamento.' });
    }
});

// POST /api/saidas/agendar { pb, autorizado, cota, data, hora, enviar_grupo, avisar_contas, confirmar_avisos, liberar_bloqueio }
router.post('/agendar', autenticar, podeVer, async (req, res) => {
    if (!podeEditarUsuario(req.usuario) || !pode(req.usuario, 'op.saidas.agendar', 'sim')) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode agendar saídas.' });
    const p = pedidoAgenda(req.body);
    if (p.erro) return res.status(400).json({ sucesso: false, mensagem: p.erro });
    const admin = pode(req.usuario, 'op.saidas.liberar_atraso', 'sim');
    let client;
    try {
        client = await getClient();
        await client.query(LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        await client.query(`LOCK TABLE public."P_BOAT_z_10_Saida_Emb" IN EXCLUSIVE MODE`);   // como o calendário
        const a = await analisarAgenda(client, p);
        const recusa = async (s, m) => { await client.query('ROLLBACK').catch(() => {}); return res.status(s).json({ sucesso: false, mensagem: m }); };
        if (a.erro) return recusa(400, a.erro);
        if (a.conflito) return recusa(409, `Nada foi gravado: a embarcação ${p.pb} já tem saída agendada para ${dataBr(p.data)} (${a.conflito.hora}, cota ${a.conflito.cota || '-'}).`);
        if (a.bloqueado && !admin) return recusa(403, `Agendamento suspenso: ${a.diasAtraso} dias de atraso (mais de 9). Só um administrador pode liberar.`);
        if (a.bloqueado && !req.body?.liberar_bloqueio) return recusa(409, `Nada foi gravado: ${a.diasAtraso} dias de atraso. Confirme a liberação do bloqueio.`);
        if (a.avisos.length && !req.body?.confirmar_avisos) return recusa(409, 'Nada foi gravado: confirme os avisos. ' + a.avisos.join(' '));

        const codigo = Number((await client.query(`SELECT COALESCE(MAX("Código"), 0) + 1 AS n FROM public."P_BOAT_z_10_Saida_Emb"`)).rows[0].n);
        const nova = await client.query(`
            INSERT INTO public."P_BOAT_z_10_Saida_Emb"
                ("Código", "Cod_Emb_PB", "Cod_Proprietário", "Cod_Autorizado", "Dt_Solicitacao", "Dt_Agendamento", "Grupo_Comp_letra", "updated_at")
            VALUES ($1, $2, $3, $4, ((now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'UTC'),
                    ($5::timestamp AT TIME ZONE 'UTC'), $6, (now() AT TIME ZONE 'America/Sao_Paulo'))
            RETURNING "ID" AS id`, [codigo, p.pb, a.emb.dono || COD_ALLMAX, p.autorizado, `${p.data} ${p.hora}:00`, p.cota]);
        const enviarGrupo = req.body?.enviar_grupo !== false;
        if (enviarGrupo) for (const g of a.grupos) await enfileirarWpp(client, g.id, msgNovoAgendamento(p, codigo));
        const contasAvisadas = a.contas.length && req.body?.avisar_contas !== false ? await enfileirarContas(client, a, p, false) : null;
        await client.query('COMMIT');
        console.log(`⚓ Saída agendada pelo site: PB ${p.pb} cota ${p.cota} autorizado ${p.autorizado} em ${p.data} ${p.hora} (código ${codigo}) por ${req.usuario.email}` +
            `${a.bloqueado ? ` · BLOQUEIO LIBERADO (${a.diasAtraso} dias)` : ''}${a.avisos.length ? ' · avisos confirmados' : ''}`);
        res.status(201).json({ sucesso: true, id: Number(nova.rows[0].id), codigo, grupos: enviarGrupo ? a.grupos.length : 0, contas: contasAvisadas,
                               mensagem: msgNovoAgendamento(p, codigo) });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Use SAIDAS_LIBERAR_GRAVACAO=sim no .env.' });
        console.error('❌ Erro ao agendar saída:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao agendar a saída. Nada foi gravado.' });
    } finally { if (client) client.release(); }
});

// POST /api/saidas/agendar/avisar-contas { pb, autorizado, cota, data, hora } — quando o Operador foi bloqueado:
// manda as "Contas em Aberto" (agendamento BLOQUEADO) ao cliente e ao espelho, como o calendário faz.
router.post('/agendar/avisar-contas', autenticar, podeVer, async (req, res) => {
    if (!podeEditarUsuario(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode enviar avisos.' });
    const p = pedidoAgenda(req.body);
    if (p.erro) return res.status(400).json({ sucesso: false, mensagem: p.erro });
    let client;
    try {
        client = await getClient();
        await client.query(LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const a = await analisarAgenda(client, p);
        if (a.erro || !a.contas.length) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: a.erro || 'Este autorizado não tem contas vencidas.' }); }
        const r = await enfileirarContas(client, a, p, a.bloqueado);
        await client.query('COMMIT');
        console.log(`📲 Contas em aberto do cliente ${p.autorizado} (PB ${p.pb}) enviadas pela fila por ${req.usuario.email}`);
        res.json({ sucesso: true, ...r });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi enviado. Use SAIDAS_LIBERAR_GRAVACAO=sim no .env.' });
        console.error('❌ Erro ao avisar contas:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao enviar o aviso. Nada foi enviado.' });
    } finally { if (client) client.release(); }
});

// ============================================================
// 🚤 CONFIRMAR SAÍDA PELO PAINEL — V.2612020100
// Igual ao comando "saída" do robô (calendario-boat: wpp/comandos/saida.js):
//   - só saída agendada para HOJE, ainda não saída, sem desistência/cancelamento;
//   - grava Dt_Saída = agora (hora local "como UTC", como o robô e o Access), o colaborador
//     responsável e a Hora Motor de Saída (OBRIGATÓRIA para ALLMAX, proprietário 4255);
//   - marca a OS de SAÍDA aberta da embarcação com "Decida ou cancelamento em_<data hora>  " (como o robô);
//   - aviso "*Saída confirmada*" (texto do robô) SÓ no grupo da cota exata; sem ele, devolve o texto para copiar.
// ============================================================
async function infoConfirmarSaida(db, id, travar = false) {
    const s = (await db.query(`
        SELECT s."ID" AS id, s."Cod_Emb_PB" AS pb, s."Cod_Proprietário" AS dono, s."Grupo_Comp_letra" AS cota,
               s."Colab_Responsavel" AS colaborador, s."Hora_Motor_Saida" AS hm_saida,
               to_char(${LOCAL('s."Dt_Agendamento"')}, 'DD/MM/YYYY HH24:MI') AS ag_br,
               (${LOCAL('s."Dt_Agendamento"')})::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date AS hoje,
               s."Dt_Saída" IS NOT NULL AS saiu, s."Dt_Desistencia" IS NOT NULL AS desistiu, s."Dt_Cancela_saida" IS NOT NULL AS cancelada,
               (SELECT ${NOME_EMB('e')} FROM public."P_BOAT_1_Embarcacao" e WHERE e."Num_PB" = s."Cod_Emb_PB" ORDER BY e."Código" LIMIT 1) AS embarcacao
          FROM public."P_BOAT_z_10_Saida_Emb" s WHERE s."ID" = $1 ${travar ? 'FOR UPDATE OF s' : ''}`, [id])).rows[0];
    if (!s) return null;
    const cota = String(s.cota || '').trim().toUpperCase();
    const grupos = cota ? (await db.query(`SELECT grupowppid AS id, nomegrupowpp AS nome FROM public.wpp_grupos_agenda
        WHERE pb = $1 AND UPPER(COALESCE(cota, '')) = $2 AND COALESCE(grupowppid, '') <> '' ORDER BY nomegrupowpp`, [s.pb, cota])).rows : [];
    // V.2612092000: último HM de retorno da embarcação (mesma consulta do robô, buscarUltimoHMRetorno)
    const ult = (await db.query(`
        SELECT s2."ID" AS id, s2."Hora_Motor_Retorno" AS hm, to_char(${LOCAL('s2."Dt_Agendamento"')}, 'DD/MM/YYYY') AS dia, s2."Grupo_Comp_letra" AS cota
          FROM public."P_BOAT_z_10_Saida_Emb" s2
         WHERE s2."Cod_Emb_PB" = $1 AND s2."Dt_Desistencia" IS NULL AND s2."Dt_Cancela_saida" IS NULL AND s2."Hora_Motor_Retorno" IS NOT NULL
         ORDER BY s2."Dt_Agendamento" DESC LIMIT 1`, [s.pb])).rows[0];
    return { ...s, id: Number(s.id), pb: Number(s.pb), dono: Number(s.dono), hm_saida: s.hm_saida === null ? null : Number(s.hm_saida),
             allmax: Number(s.dono) === COD_ALLMAX, grupos,
             ultimo_hm: ult ? { id: Number(ult.id), hm: Number(ult.hm), dia: ult.dia, cota: ult.cota } : null };
}
// Crítica da HM de saída — igual ao robô (criticarHMSaida, hora_motor.js V.2606251045):
// a HM de saída tem de ficar entre o último HM de retorno e ele + 0,1; fora disso o registro é bloqueado (aviso só na tela, sem WhatsApp).
const fmtHM = (v) => Number(v).toFixed(1).replace('.', ',');
function criticarHMSaida(s, hm) {
    if (hm === null || !s.ultimo_hm) return null;
    const ant = s.ultimo_hm.hm, diff = Number((hm - ant).toFixed(1));
    if (diff >= 0 && diff <= 0.1) return null;
    return { ant, diff, ate: Number((ant + 0.1).toFixed(1)) };
}
function msgSaidaConfirmada(s, quandoBr, colaborador, hm) {
    return `*Saída confirmada* — ${quandoBr}\n\n*${s.pb}-${s.cota || ''}*\n` + (String(s.embarcacao || '').trim() ? `${String(s.embarcacao).trim()}\n` : '') +
        `Colaborador: ${colaborador}` + (hm !== null && hm !== undefined ? `\nHora Motor Saída: ${String(hm).replace('.', ',')}` : '');
}

// GET /api/saidas/:id/confirmar-info — dados para a janela "Confirmar saída" (não grava)
router.get('/:id/confirmar-info', autenticar, podeVer, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Saída inválida.' });
    try {
        const s = await infoConfirmarSaida(pool, id);
        if (!s) return res.status(404).json({ sucesso: false, mensagem: 'Saída não encontrada.' });
        const { gravacao } = await situacaoBanco();
        res.json({ sucesso: true, saida: s, gravacao, pode_editar: podeEditarUsuario(req.usuario) });
    } catch (erro) {
        console.error('❌ Erro ao carregar a saída para confirmar:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar a saída.' });
    }
});

// POST /api/saidas/:id/confirmar-saida { colaborador, hora_motor, enviar_grupo }
router.post('/:id/confirmar-saida', autenticar, podeVer, async (req, res) => {
    if (!podeEditarUsuario(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode confirmar saídas.' });
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Saída inválida.' });
    const colaborador = String(req.body?.colaborador ?? '').replace(/\s+/g, ' ').trim();
    if (!colaborador) return res.status(400).json({ sucesso: false, mensagem: 'Escolha o colaborador responsável pela saída.' });
    if (colaborador.length > 60) return res.status(400).json({ sucesso: false, mensagem: 'Nome do colaborador muito longo.' });
    const hmTxt = String(req.body?.hora_motor ?? '').trim().replace(',', '.');
    const hm = hmTxt === '' ? null : Number(hmTxt);
    if (hm !== null && (!Number.isFinite(hm) || hm < 0 || hm > 99999 || !/^\d+(\.\d)?$/.test(hmTxt))) {
        return res.status(400).json({ sucesso: false, mensagem: 'Hora Motor: use o formato 000,0 (uma casa decimal).' });
    }
    let client;
    try {
        client = await getClient();
        await client.query(LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const s = await infoConfirmarSaida(client, id, true);
        const recusa = !s ? 'Saída não encontrada.'
            : s.saiu ? 'A saída desta embarcação já foi confirmada (talvez pelo WhatsApp ou pelo Access). Atualize a tela.'
            : (s.desistiu || s.cancelada) ? 'Esta saída foi cancelada. Atualize a tela.'
            : !s.hoje ? `Esta saída está agendada para ${s.ag_br}: só dá para confirmar no dia (como no robô).`
            : (s.allmax && hm === null && s.hm_saida === null) ? 'Embarcação ALLMAX: informe a Hora Motor de Saída (formato 000,0).'
            : null;
        if (recusa) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: recusa }); }
        const crit = criticarHMSaida(s, hm);
        if (crit) {
            // bloqueia (nada da saída é gravado); o aviso fica só na tela (pedido do Ricardo, 09/12/2026: sem alerta no WhatsApp)
            await client.query('ROLLBACK');
            console.log(`🔴 HM de saída bloqueada (PB ${s.pb}, saída ${s.id}): ${hm} × último retorno ${crit.ant} — ${req.usuario.email}`);
            return res.status(409).json({ sucesso: false, hm_bloqueada: true, mensagem: `⚠️ Hora Motor de Saída não aceita: ${fmtHM(hm)}. O último HM de retorno desta embarcação é ${fmtHM(crit.ant)} (${s.ultimo_hm.dia}); o esperado é entre ${fmtHM(crit.ant)} e ${fmtHM(crit.ate)}. Confira o horímetro. Nada foi gravado.` });
        }

        const quandoBr = (await client.query(`SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI:SS') AS t`)).rows[0].t;
        await client.query(`
            UPDATE public."P_BOAT_z_10_Saida_Emb"
               SET "Dt_Saída" = ((now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'UTC'),
                   "Dt_Desistencia" = NULL,
                   "Colab_Responsavel" = $1,
                   "Hora_Motor_Saida" = COALESCE($2, "Hora_Motor_Saida")
             WHERE "ID" = $3 AND "Dt_Saída" IS NULL`, [colaborador, hm, id]);
        await client.query(`
            UPDATE public."P_BOAT_9_OS" SET "OS_obs_Fechamento" = $1
             WHERE "OS_Dt_Fechamento" IS NULL AND "Num_Emb_PB" = $2 AND "Tipo" = 'SAÍDA'`, [`Decida ou cancelamento em_${quandoBr}  `, s.pb]);
        const hmFinal = hm ?? s.hm_saida;
        const mensagem = msgSaidaConfirmada(s, quandoBr, colaborador, hmFinal);
        const enviar = req.body?.enviar_grupo !== false && s.grupos.length > 0;
        // V.2612092000: confirmação do valor da HM no grupo, com o texto do robô
        const msgHM = hm !== null ? `✅ *Hora Motor de Saída registrada: ${fmtHM(hm)}*\n\nEmb: ${s.pb} / Grupo: ${s.cota || '-'}` : '';
        if (enviar) for (const g of s.grupos) { await enfileirarWpp(client, g.id, mensagem); if (msgHM) await enfileirarWpp(client, g.id, msgHM); }
        await client.query('COMMIT');
        console.log(`🚤 Saída ${id} (PB ${s.pb}) confirmada pelo site por ${req.usuario.email} · colaborador ${colaborador}${hmFinal !== null ? ' · HM ' + hmFinal : ''}${enviar ? ' · aviso no grupo' : ''}`);
        res.json({ sucesso: true, id, quando: quandoBr, grupos: enviar ? s.grupos.length : 0, mensagem: msgHM ? `${mensagem}\n\n${msgHM}` : mensagem, hm_confirmada: msgHM ? fmtHM(hm) : null });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Use SAIDAS_LIBERAR_GRAVACAO=sim no .env.' });
        console.error('❌ Erro ao confirmar saída:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao confirmar a saída. Nada foi gravado.' });
    } finally { if (client) client.release(); }
});

export default router;
