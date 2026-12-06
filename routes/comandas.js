// ============================================================
// ROTAS DE COMANDAS - V.2611181900
// Versão 1: SOMENTE CONSULTA.
// Lê as mesmas tabelas que o Access usa no formulário
// "PB_10-02-Comanda_aberta":
//   P_BOAT_z_12_Comandas        comandas abertas (itens e pagamentos)
//   P_BOAT_z_12_Comandas_Fecha  comandas fechadas (cópia feita no fechamento)
//   P_BOAT_z_13_Caixa           lançamentos de caixa de cada recebimento
//
// Como o Access grava:
//   - item:       linha com Preco_Total positivo
//   - pagamento:  linha com Produto_Cod = 2, Preco_Total negativo,
//                 Pagamentos = valor e Produto_Desc "PAGAMENTO <forma>"
//   - fechamento: copia as linhas para _Fecha e apaga das abertas
// Os clientes "ESTOQUE ..." não são clientes: são movimentos de estoque
// lançados como comandas (entrada = linha negativa).
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { NOME_EMB } from '../db/nomeEmb.js';   // nome de exibição (sem nome -> modelo + cor)
import { SALDO_ESTOQUE_SQL } from '../db/estoqueSaldo.js';   // saldo de estoque (abertas + fechadas)
import { autenticar } from '../middlewares/auth.js';
import { pode, podeAlgum } from '../config/acessos.js';   // V.2612021500: acesso por menu
import { sangriaDoVale, caixaHojeFechado } from './caixa.js';

const router = express.Router();

// Mesmo acesso da tela de Produtos: grupo SUMMERMAX (dono das comandas) ou SUPER_ADMIN
const GRUPO_DONO = 1;
const podeVer = (req, res, next) => {
    if (req.usuario.nivel_acesso === 'SUPER_ADMIN' || req.usuario.id_grupo === GRUPO_DONO) return next();
    return res.status(403).json({ sucesso: false, mensagem: 'Acesso negado às comandas' });
};

// Linha de pagamento (o Access usa o produto 2; versões antigas só preenchiam "Pagamentos")
const EH_PGTO = `(c."Produto_Cod" = 2 OR COALESCE(c."Pagamentos", 0) <> 0)`;
// Forma de pagamento limpa (há registros antigos gravados como ="RS_Especie")
const FORMA = `NULLIF(regexp_replace(COALESCE(c."Forma_Pgto", substring(c."Produto_Desc" from '^PAGAMENTO\\s+(.*)$')), '[="\\s]', '', 'g'), '')`;
// Tipo do "cliente": estoque, interno (caixa, genérico, gasto) ou cliente
const TIPO_CLIENTE = `CASE
    WHEN cl."Codigo" IS NULL THEN 'sem_cadastro'
    WHEN cl."Cliente_Nome" ILIKE 'ESTOQUE%' THEN 'estoque'
    WHEN cl."Cliente_Nome" ~* '^(CAIXA |CLIENTE GENERICO|GASTO )' THEN 'interno'
    ELSE 'cliente' END`;
const DATA = (col) => `to_char(${col}, 'YYYY-MM-DD"T"HH24:MI:SS')`;
// O Access grava a hora local também nas colunas "com fuso" do caixa, e o banco
// as entende como UTC. Lendo em UTC, a hora volta a ser a que o Access mostra.
const DATA_CAIXA = (col) => DATA(`${col} AT TIME ZONE 'UTC'`);

// Embarcações ligadas a um cliente: como dono (Cod_Cliente) ou autorizado/cotista ativo
const EMB_DO_CLIENTE = (cli) => `(
    SELECT string_agg(DISTINCT e."Nome_Embar", ', ' ORDER BY e."Nome_Embar")
    FROM public."P_BOAT_1_Embarcacao" e
    WHERE COALESCE(e."Nome_Embar", '') <> ''
      AND (e."Cod_Cliente"::bigint = ${cli}
           OR EXISTS (SELECT 1 FROM public."P_BOAT_4_Autorizados" aut
                      WHERE aut."Cod_Pessoa"::bigint = ${cli} AND aut."Cod_Embarcacao"::bigint = e."Num_PB"::bigint
                        AND aut."Dt_Desautorizacao" IS NULL AND aut."Dt_Cancelamento" IS NULL)))`;

const num = (v) => (v === null || v === undefined ? null : Number(v));
const so = (s) => String(s ?? '').replace(/\D/g, '');

function itemDaLinha(r) {
    return {
        id: num(r.id), data: r.data, produto_cod: num(r.produto_cod), descricao: r.descricao,
        quant: num(r.quant), unit: num(r.unit), total: num(r.total), obs: r.obs || null,
        pagamento: r.pagamento, forma: r.forma || null, local: r.local || null, os: num(r.os), emb: num(r.emb),
    };
}

// ============================================================
// COMANDAS ABERTAS (resumo de todas)
// GET /api/comandas/abertas
// ============================================================
router.get('/abertas', autenticar, podeVer, async (req, res) => {
    try {
        const r = await pool.query(`
            WITH base AS (
            SELECT c."Cliente_Cod" AS cliente_cod, cl."Cliente_Nome" AS cliente_nome, ${TIPO_CLIENTE} AS tipo,
                   c."Cod_Comanda" AS comanda,
                   mode() WITHIN GROUP (ORDER BY c."Título") AS local,
                   count(*) FILTER (WHERE NOT ${EH_PGTO}) AS itens,
                   COALESCE(sum(c."Preco_Total") FILTER (WHERE NOT ${EH_PGTO}), 0) AS consumo,
                   COALESCE(-sum(c."Preco_Total") FILTER (WHERE ${EH_PGTO}), 0) AS pago,
                   COALESCE(sum(c."Preco_Total"), 0) AS saldo,
                   ${DATA('min(c."Data_Lancamento")')} AS desde,
                   ${DATA('max(c."Data_Lancamento")')} AS ultimo,
                   count(c."DT_Encerramento") > 0 AS tem_encerramento,
                   bool_or(COALESCE(c."Fechada_Comanda", false)) AS marcada_fechada,
                   count(*) FILTER (WHERE c."Preco_Total" IS NULL OR c."Produto_Cod" IS NULL) AS linhas_incompletas,
                   array_agg(DISTINCT c."Emb_Cod") FILTER (WHERE COALESCE(c."Emb_Cod", 0) <> 0) AS embs,
                   bool_or(COALESCE(cl."Alerta_Ativo", false)) AS funcionario   -- cliente marcado como funcionário
            FROM public."P_BOAT_z_12_Comandas" c
            LEFT JOIN public."Cliente" cl ON cl."Codigo" = c."Cliente_Cod"
            GROUP BY c."Cliente_Cod", cl."Cliente_Nome", cl."Codigo", c."Cod_Comanda"
            )
            -- Embarcação: a registrada na comanda; se não houver, as do cliente
            SELECT b.*, CASE WHEN b.embs IS NOT NULL THEN
                       (SELECT string_agg(DISTINCT e."Nome_Embar", ', ') FROM public."P_BOAT_1_Embarcacao" e
                         WHERE e."Num_PB"::bigint = ANY (b.embs) AND COALESCE(e."Nome_Embar", '') <> '')
                   ELSE ${EMB_DO_CLIENTE('b.cliente_cod')} END AS embarcacoes
            FROM base b
            ORDER BY b.ultimo DESC NULLS LAST
        `);
        res.json({
            sucesso: true,
            comandas: r.rows.map((x) => ({
                ...x, cliente_cod: num(x.cliente_cod), comanda: num(x.comanda), itens: num(x.itens),
                consumo: num(x.consumo), pago: num(x.pago), saldo: num(x.saldo), linhas_incompletas: num(x.linhas_incompletas),
            })),
        });
    } catch (erro) {
        console.error('❌ Erro ao listar comandas abertas:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar comandas abertas' });
    }
});

// ============================================================
// BUSCAR CLIENTE (nome, código, CPF ou celular)
// GET /api/comandas/clientes?q=texto
// ============================================================
router.get('/clientes', autenticar, podeVer, async (req, res) => {
    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json({ sucesso: true, clientes: [] });
    try {
        const digitos = so(q);
        const r = await pool.query(`
            WITH achados AS (
                SELECT cl."Codigo", cl."Cliente_Nome", cl."Cliente_Telefone_Celular", cl."Cliente_CPF"
                FROM public."Cliente" cl
                WHERE cl."Cliente_Nome" ILIKE '%' || $1 || '%'
                   OR ($2 <> '' AND cl."Codigo"::text = $2)
                   OR (length($2) >= 4 AND regexp_replace(COALESCE(cl."Cliente_CPF", ''), '\\D', '', 'g') LIKE $2 || '%')
                   OR (length($2) >= 4 AND regexp_replace(COALESCE(cl."Cliente_Telefone_Celular", ''), '\\D', '', 'g') LIKE '%' || $2 || '%')
                ORDER BY (cl."Cliente_Nome" ILIKE $1 || '%') DESC, cl."Cliente_Nome"
                LIMIT 30
            )
            SELECT a."Codigo" AS codigo, a."Cliente_Nome" AS nome, a."Cliente_Telefone_Celular" AS celular, a."Cliente_CPF" AS cpf,
                   (SELECT count(DISTINCT c."Cod_Comanda") FROM public."P_BOAT_z_12_Comandas" c WHERE c."Cliente_Cod" = a."Codigo") AS abertas,
                   (SELECT COALESCE(sum(c."Preco_Total"), 0) FROM public."P_BOAT_z_12_Comandas" c WHERE c."Cliente_Cod" = a."Codigo") AS saldo,
                   (SELECT ${DATA('max(f."Data_Lancamento")')} FROM public."P_BOAT_z_12_Comandas_Fecha" f WHERE f."Cliente_Cod" = a."Codigo") AS ultima_fechada,
                   ${EMB_DO_CLIENTE('a."Codigo"::bigint')} AS embarcacoes
            FROM achados a
            ORDER BY (a."Cliente_Nome" ILIKE $1 || '%') DESC, a."Cliente_Nome"
        `, [q, digitos]);
        res.json({
            sucesso: true,
            clientes: r.rows.map((x) => ({ ...x, codigo: num(x.codigo), abertas: num(x.abertas), saldo: num(x.saldo) })),
        });
    } catch (erro) {
        console.error('❌ Erro ao buscar cliente:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao buscar cliente' });
    }
});

// ============================================================
// FICHA DO CLIENTE: comandas abertas (com itens) + histórico de fechadas
// GET /api/comandas/cliente/:codigo
// ============================================================
router.get('/cliente/:codigo', autenticar, podeVer, async (req, res) => {
    const codigo = Number(req.params.codigo);
    if (!Number.isInteger(codigo)) return res.status(400).json({ sucesso: false, mensagem: 'Código de cliente inválido' });
    try {
        const [cli, emb, abertas, fechadas] = await Promise.all([
            pool.query(`SELECT "Codigo" AS codigo, "Cliente_Nome" AS nome, "Cliente_Telefone_Celular" AS celular,
                               "Cliente_CPF" AS cpf, ${TIPO_CLIENTE.replaceAll('cl.', '')} AS tipo,
                               COALESCE("Alerta_Ativo", false) AS funcionario
                        FROM public."Cliente" WHERE "Codigo" = $1`, [codigo]),
            pool.query(`SELECT e."Num_PB" AS numero, ${NOME_EMB('e')} AS nome, e."Tipo_Embar" AS tipo,
                               CASE WHEN e."Cod_Cliente"::bigint = $1 THEN 'dono' ELSE 'autorizado' END AS vinculo
                        FROM public."P_BOAT_1_Embarcacao" e
                        WHERE (e."Cod_Cliente"::bigint = $1
                           OR EXISTS (SELECT 1 FROM public."P_BOAT_4_Autorizados" aut
                                      WHERE aut."Cod_Pessoa"::bigint = $1 AND aut."Cod_Embarcacao"::bigint = e."Num_PB"::bigint
                                        AND aut."Dt_Desautorizacao" IS NULL AND aut."Dt_Cancelamento" IS NULL))
                          AND COALESCE(e."Plano_Contrato", '') <> 'Cancelado'   -- esconde embarcações com plano cancelado (pedido do Ricardo, 30/11/2026)
                        ORDER BY e."Nome_Embar"`, [codigo]),
            pool.query(`
                SELECT c."Código" AS id, c."Cod_Comanda" AS comanda, ${DATA('c."Data_Lancamento"')} AS data,
                       c."Produto_Cod" AS produto_cod, c."Produto_Desc" AS descricao, c."Quant_Prod" AS quant,
                       c."Preco_unit" AS unit, c."Preco_Total" AS total, c."Observacao" AS obs,
                       ${EH_PGTO} AS pagamento, ${FORMA} AS forma, c."Título" AS local, c."OS_Cod" AS os, c."Emb_Cod" AS emb
                FROM public."P_BOAT_z_12_Comandas" c
                WHERE c."Cliente_Cod" = $1
                ORDER BY c."Cod_Comanda" DESC, c."Data_Lancamento" DESC, c."Código" DESC`, [codigo]),   // itens: mais recente primeiro (pedido do Ricardo, 06/12/2026)
            pool.query(`
                SELECT c."Cod_Comanda" AS comanda, mode() WITHIN GROUP (ORDER BY c."Título") AS local,
                       ${DATA('min(c."Data_Lancamento")')} AS desde, ${DATA('max(c."Data_Lancamento")')} AS ultimo,
                       count(*) FILTER (WHERE NOT ${EH_PGTO}) AS itens,
                       COALESCE(sum(c."Preco_Total") FILTER (WHERE NOT ${EH_PGTO}), 0) AS consumo,
                       COALESCE(-sum(c."Preco_Total") FILTER (WHERE ${EH_PGTO}), 0) AS pago,
                       string_agg(DISTINCT ${FORMA}, ', ') FILTER (WHERE ${EH_PGTO}) AS formas
                FROM public."P_BOAT_z_12_Comandas_Fecha" c
                WHERE c."Cliente_Cod" = $1
                GROUP BY c."Cod_Comanda"
                ORDER BY max(c."Data_Lancamento") DESC
                LIMIT 30`, [codigo]),
        ]);
        if (!cli.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Cliente não encontrado' });

        // Agrupa as linhas abertas por comanda
        const mapa = new Map();
        for (const linha of abertas.rows) {
            const k = num(linha.comanda);
            if (!mapa.has(k)) mapa.set(k, { comanda: k, linhas: [] });
            mapa.get(k).linhas.push(itemDaLinha(linha));
        }
        res.json({
            sucesso: true,
            cliente: { ...cli.rows[0], codigo: num(cli.rows[0].codigo) },
            embarcacoes: emb.rows.map((e) => ({ ...e, numero: num(e.numero) })),
            abertas: [...mapa.values()],
            fechadas: fechadas.rows.map((f) => ({
                ...f, comanda: num(f.comanda), itens: num(f.itens), consumo: num(f.consumo), pago: num(f.pago),
            })),
        });
    } catch (erro) {
        console.error('❌ Erro ao carregar cliente das comandas:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar o cliente' });
    }
});

// ============================================================
// ITENS DE UMA COMANDA FECHADA + lançamentos de caixa
// GET /api/comandas/fechada/:comanda?cliente=123
// ============================================================
router.get('/fechada/:comanda', autenticar, podeVer, async (req, res) => {
    const comanda = Number(req.params.comanda);
    const cliente = Number(req.query.cliente);
    if (!Number.isInteger(comanda) || !Number.isInteger(cliente)) {
        return res.status(400).json({ sucesso: false, mensagem: 'Comanda ou cliente inválido' });
    }
    try {
        const [itens, caixa] = await Promise.all([
            pool.query(`
                SELECT c."Código" AS id, ${DATA('c."Data_Lancamento"')} AS data, c."Produto_Cod" AS produto_cod,
                       c."Produto_Desc" AS descricao, c."Quant_Prod" AS quant, c."Preco_unit" AS unit,
                       c."Preco_Total" AS total, c."Observacao" AS obs, ${EH_PGTO} AS pagamento, ${FORMA} AS forma,
                       c."Título" AS local, c."OS_Cod" AS os, c."Emb_Cod" AS emb
                FROM public."P_BOAT_z_12_Comandas_Fecha" c
                WHERE c."Cod_Comanda" = $1 AND c."Cliente_Cod" = $2
                ORDER BY c."Data_Lancamento" DESC, c."Código" DESC`, [comanda, cliente]),
            pool.query(`
                SELECT ${DATA_CAIXA('"Data_lancamento"')} AS data,
                       ${DATA_CAIXA('"Data_ocorrencia"')} AS ocorrencia,
                       "Cartao_Credito" AS credito, "Cartao_Debito" AS debito, "RS_Especie" AS especie,
                       "RS_Deposito" AS deposito, "RS_Boleto" AS boleto, "Título" AS local,
                       upper(COALESCE("Historico", '')) = 'PIX_MAQUINA' AS pix_maquina
                FROM public."P_BOAT_z_13_Caixa"
                WHERE "Comanda_Cod" = $1
                ORDER BY "Data_lancamento"`, [comanda]),
        ]);
        res.json({
            sucesso: true,
            itens: itens.rows.map(itemDaLinha),
            caixa: caixa.rows.map((x) => ({
                ...x, credito: num(x.credito), debito: num(x.debito), especie: num(x.especie), deposito: num(x.deposito), boleto: num(x.boleto),
            })),
        });
    } catch (erro) {
        console.error('❌ Erro ao carregar comanda fechada:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar a comanda' });
    }
});

// ============================================================
// GRAVAÇÃO (V.2611302300): lançar produto e receber pagamento
// Igual ao formulário "PB_10-02-Comanda_aberta" do Access (Comando8_Click e Botão_recebimento_Click):
//   - item:        linha em P_BOAT_z_12_Comandas com o preço do cadastro do produto
//   - pagamento:   linha Produto_Cod 2, valor negativo, "PAGAMENTO <forma>" + lançamento em P_BOAT_z_13_Caixa
//   - quitou:      copia as linhas para P_BOAT_z_12_Comandas_Fecha (Fechada_Comanda = true) e apaga das abertas
// Diferenças de propósito em relação ao Access:
//   - número de comanda nova = maior entre abertas, fechadas e caixa + 1 (o Access olha só as abertas e repete números)
//   - preço sempre lido do banco; recebimento recusado se o saldo mudou desde que a tela foi aberta
//   - pagamento acima do saldo só em espécie (troco); no caixa entra só o valor da comanda, como no Access
// Local (Título): sempre CTG (decisão do Ricardo, 30/11/2026).
// Cópia local: COMANDAS_LIBERAR_GRAVACAO=sim libera só estas rotas no banco somente leitura.
// ============================================================
const COMANDAS_LIBERAR_GRAVACAO = String(process.env.COMANDAS_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const NIVEIS_GRAVAR_COMANDA = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA', 'OPERADOR'];
const LOCAL_PADRAO = 'CTG';
const GRUPOS_PRODUTO = { 1: 'PRODUTOS CONVENIÊNCIA', 2: 'SERVIÇOS/PRODUTOS TERCEIRO', 3: 'OFICINA YAHMAX', 5: 'OPERAÇÕES FINANCEIRAS' };
// Pix_Maquina (30/11/2026): na comanda fica Forma_Pgto 'Pix_Maquina'; no caixa entra na coluna Cartao_Debito com Historico 'PIX_MAQUINA'
// (o Access soma junto com o débito; a tela de Caixa do site separa)
const FORMAS_RECEBER = ['RS_Especie', 'Cartao_Debito', 'Cartao_Credito', 'Pix_Maquina', 'RS_Deposito'];
const PRODUTO_PAGAMENTO = 2;
const podeGravar = (req, res, next) => {
    if (pode(req.usuario, req.path.startsWith('/pdv') ? 'op.pdv' : 'op.comandas', 'alterar')) return next();
    return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não tem permissão para lançar em comandas.' });
};
const centavos = (v) => Math.round(Number(v) * 100);
function erroGravacao(res, erro, oque) {
    if (erro.code === '25006') {
        return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar as comandas, use COMANDAS_LIBERAR_GRAVACAO=sim no .env.' });
    }
    console.error(`❌ Erro ao ${oque}:`, erro);
    return res.status(500).json({ sucesso: false, mensagem: `Erro ao ${oque}. Nada foi gravado.` });
}

// Produtos para lançar (grupos do Access) com o estoque
// V.2612031100: saldo de abertas + fechadas (db/estoqueSaldo.js); a consulta 14-06 do Access somava só as abertas
// GET /api/comandas/produtos
router.get('/produtos', autenticar, podeVer, async (req, res) => {
    try {
        const r = await pool.query(`
            WITH est AS (SELECT cod, saldo AS estoque FROM (${SALDO_ESTOQUE_SQL('$1')}) s)
            SELECT DISTINCT ON (p."Codigo") p."Codigo" AS codigo, p."descrição" AS descricao, p."Grupo" AS grupo, p."Sub_Grupo" AS sub_grupo,
                   p."Preço_Venda" AS preco, COALESCE(p."Inativo", false) AS inativo, p."Código_Fabricante" AS fabricante, e.estoque
            FROM public."Produto" p LEFT JOIN est e ON e.cod = p."Codigo"
            WHERE p."Grupo" = ANY($2::int[]) AND p."Codigo" <> $3
            ORDER BY p."Codigo", p."ID"`, [LOCAL_PADRAO, Object.keys(GRUPOS_PRODUTO).map(Number), PRODUTO_PAGAMENTO]);
        res.json({
            sucesso: true,
            grupos: GRUPOS_PRODUTO,
            produtos: r.rows.map((p) => ({ ...p, codigo: num(p.codigo), grupo: num(p.grupo), sub_grupo: num(p.sub_grupo), preco: num(p.preco), estoque: num(p.estoque) })),
        });
    } catch (erro) {
        console.error('❌ Erro ao listar produtos da comanda:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os produtos' });
    }
});

// Lançar produto (em comanda aberta do cliente, ou abrindo uma nova)
// POST /api/comandas/lancar  { cliente, comanda|null, emb, produto, quant, obs }
router.post('/lancar', autenticar, podeVer, podeGravar, async (req, res) => {
    const cliente = Number(req.body?.cliente);
    const comandaPedida = req.body?.comanda === null || req.body?.comanda === undefined || req.body?.comanda === '' ? null : Number(req.body.comanda);
    const produto = Number(req.body?.produto);
    const quant = Number(String(req.body?.quant ?? '').replace(',', '.'));
    const obs = String(req.body?.obs ?? '').replace(/\s+/g, ' ').trim();
    if (!Number.isInteger(cliente) || cliente <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Cliente inválido.' });
    if (comandaPedida !== null && !Number.isInteger(comandaPedida)) return res.status(400).json({ sucesso: false, mensagem: 'Comanda inválida.' });
    if (!Number.isInteger(produto) || produto === PRODUTO_PAGAMENTO) return res.status(400).json({ sucesso: false, mensagem: 'Escolha um produto.' });
    // quantidade positiva com no máximo 2 casas (a coluna é numeric(12,2))
    if (!Number.isFinite(quant) || quant <= 0 || quant >= 1e8 || Math.abs(quant * 100 - Math.round(quant * 100)) > 1e-6) {
        return res.status(400).json({ sucesso: false, mensagem: 'Quantidade inválida: use um número positivo com até 2 casas decimais.' });
    }
    if (obs.length > 250) return res.status(400).json({ sucesso: false, mensagem: 'Observação muito longa (máx. 250 caracteres).' });

    let client;
    try {
        client = await getClient();
        await client.query(COMANDAS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const cli = (await client.query(`SELECT "Codigo" FROM public."Cliente" WHERE "Codigo" = $1`, [cliente])).rows[0];
        if (!cli) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Cliente não encontrado.' }); }
        const p = (await client.query(`
            SELECT "Codigo", "descrição", "Preço_Venda" FROM public."Produto"
            WHERE "Codigo" = $1 AND "Grupo" = ANY($2::int[]) ORDER BY "ID" LIMIT 1`, [produto, Object.keys(GRUPOS_PRODUTO).map(Number)])).rows[0];
        if (!p) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Produto não encontrado.' }); }
        const unit = Math.round(Number(p['Preço_Venda'] || 0) * 100) / 100;
        const total = Math.round(unit * quant * 100) / 100;

        let comanda = comandaPedida, emb = 0;
        if (comanda !== null) {
            // a comanda precisa continuar aberta e ser deste cliente
            const k = (await client.query(`
                SELECT count(*) AS n, mode() WITHIN GROUP (ORDER BY "Emb_Cod") FILTER (WHERE COALESCE("Emb_Cod", 0) <> 0) AS emb
                FROM public."P_BOAT_z_12_Comandas" WHERE "Cod_Comanda" = $1 AND "Cliente_Cod" = $2`, [comanda, cliente])).rows[0];
            if (!Number(k.n)) {
                await client.query('ROLLBACK');
                return res.status(409).json({ sucesso: false, mensagem: `A comanda ${comanda} não está mais aberta para este cliente (talvez tenha sido fechada no Access). Atualize a tela.` });
            }
            emb = Number(k.emb || 0);
        } else {
            // comanda nova: só uma de cada vez (trava curta) e número que nunca foi usado
            await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_nova_comanda'))`);
            comanda = Number((await client.query(`
                SELECT GREATEST(
                    (SELECT COALESCE(max("Cod_Comanda"), 0) FROM public."P_BOAT_z_12_Comandas"),
                    (SELECT COALESCE(max("Cod_Comanda"), 0) FROM public."P_BOAT_z_12_Comandas_Fecha"),
                    (SELECT COALESCE(max("Comanda_Cod"), 0) FROM public."P_BOAT_z_13_Caixa")) + 1 AS n`)).rows[0].n);
            const embPedida = Number(req.body?.emb || 0);
            if (embPedida) {
                const ok = (await client.query(`
                    SELECT 1 FROM public."P_BOAT_1_Embarcacao" e
                    WHERE e."Num_PB"::bigint = $1 AND (e."Cod_Cliente"::bigint = $2 OR EXISTS (
                        SELECT 1 FROM public."P_BOAT_4_Autorizados" a WHERE a."Cod_Pessoa"::bigint = $2 AND a."Cod_Embarcacao"::bigint = e."Num_PB"::bigint
                          AND a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL))`, [embPedida, cliente])).rowCount;
                if (!ok) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Embarcação não pertence a este cliente.' }); }
                emb = embPedida;
            }
        }
        const ins = await client.query(`
            INSERT INTO public."P_BOAT_z_12_Comandas"
                ("Cod_Comanda", "Cliente_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod", "Quant_Prod", "Preco_unit", "Preco_Total",
                 "Produto_Desc", "Observacao", "Título", "Pagamentos", "Arquivada", "Fechada_Comanda")
            VALUES ($1, $2, $3, (now() AT TIME ZONE 'America/Sao_Paulo'), $4, $5, $6, $7, $8, $9, $10, 0, false, false)
            RETURNING "Código"`, [comanda, cliente, emb, produto, quant, unit, total, p['descrição'], obs, LOCAL_PADRAO]);
        await client.query('COMMIT');
        console.log(`🧾 Comanda ${comanda} (cliente ${cliente}): ${quant} × ${p['descrição']} = ${total} — ${req.usuario.email}`);
        res.status(201).json({ sucesso: true, comanda, nova: comandaPedida === null, id: num(ins.rows[0]['Código']), descricao: p['descrição'], quant, unit, total });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'lançar o produto');
    } finally {
        if (client) client.release();
    }
});

// Receber pagamento (fecha a comanda se quitar)
// POST /api/comandas/receber  { cliente, comanda, forma, valor, saldo_visto, data_deposito, obs }
router.post('/receber', autenticar, podeVer, podeGravar, async (req, res) => {
    const cliente = Number(req.body?.cliente);
    const comanda = Number(req.body?.comanda);
    const forma = String(req.body?.forma ?? '');
    const valorC = centavos(String(req.body?.valor ?? '').replace(',', '.'));
    const saldoVistoC = centavos(req.body?.saldo_visto);
    const obs = String(req.body?.obs ?? '').replace(/\s+/g, ' ').trim();
    const dataDep = String(req.body?.data_deposito ?? '').trim();
    if (!Number.isInteger(cliente) || !Number.isInteger(comanda)) return res.status(400).json({ sucesso: false, mensagem: 'Cliente ou comanda inválida.' });
    if (forma === 'RS_Boleto') return res.status(400).json({ sucesso: false, mensagem: 'Boleto não está mais disponível para fechamento de comanda.' });
    if (!FORMAS_RECEBER.includes(forma)) return res.status(400).json({ sucesso: false, mensagem: 'Informe a forma de pagamento.' });
    if (!Number.isFinite(valorC) || valorC <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Informe o valor recebido.' });
    if (!Number.isFinite(saldoVistoC)) return res.status(400).json({ sucesso: false, mensagem: 'Saldo da tela não informado. Atualize a tela.' });
    if (forma === 'RS_Deposito' && !/^\d{4}-\d{2}-\d{2}$/.test(dataDep)) return res.status(400).json({ sucesso: false, mensagem: 'Informe a data do depósito.' });
    if (obs.length > 250) return res.status(400).json({ sucesso: false, mensagem: 'Observação muito longa (máx. 250 caracteres).' });

    let client;
    try {
        client = await getClient();
        await client.query(COMANDAS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const linhas = (await client.query(`
            SELECT "Código", "Preco_Total", "Emb_Cod" FROM public."P_BOAT_z_12_Comandas"
            WHERE "Cod_Comanda" = $1 AND "Cliente_Cod" = $2 FOR UPDATE`, [comanda, cliente])).rows;
        if (!linhas.length) {
            await client.query('ROLLBACK');
            return res.status(409).json({ sucesso: false, mensagem: `A comanda ${comanda} não está mais aberta (talvez tenha sido fechada no Access). Atualize a tela.` });
        }
        const saldoC = linhas.reduce((s, l) => s + centavos(l.Preco_Total || 0), 0);
        if (saldoC !== saldoVistoC) {
            await client.query('ROLLBACK');
            return res.status(409).json({ sucesso: false, mensagem: `Nada foi gravado: o saldo da comanda mudou (agora é R$ ${(saldoC / 100).toFixed(2).replace('.', ',')}). Alguém lançou algo no meio-tempo. Confira e receba de novo.` });
        }
        if (saldoC <= 0) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Esta comanda não tem saldo a receber.' }); }
        if (valorC > saldoC && forma !== 'RS_Especie') {
            await client.query('ROLLBACK');
            return res.status(400).json({ sucesso: false, mensagem: 'Valor maior que o saldo: só é permitido em espécie (com troco).' });
        }
        const contagem = {};
        for (const l of linhas) { const e = Number(l.Emb_Cod || 0); if (e) contagem[e] = (contagem[e] || 0) + 1; }
        const emb = Number(Object.entries(contagem).sort((a, b) => b[1] - a[1])[0]?.[0] || 0);
        const valor = valorC / 100;

        await client.query(`
            INSERT INTO public."P_BOAT_z_12_Comandas"
                ("Cod_Comanda", "Cliente_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod", "Quant_Prod", "Preco_unit", "Preco_Total",
                 "Produto_Desc", "Observacao", "Título", "Pagamentos", "Forma_Pgto", "Arquivada", "Fechada_Comanda")
            VALUES ($1, $2, $3, (now() AT TIME ZONE 'America/Sao_Paulo'), $4, 1, $5, $5, $6, $7, $8, $9, $10, false, false)`,
            [comanda, cliente, emb, PRODUTO_PAGAMENTO, -valor, 'PAGAMENTO ' + forma, obs, LOCAL_PADRAO, valor, forma]);
        // Caixa: o Access grava a hora local como se fosse UTC (a tela lê em UTC); em espécie entra só o valor da comanda (o resto é troco)
        const colCaixa = forma === 'Pix_Maquina' ? 'Cartao_Debito' : forma;
        const noCaixa = (f) => (colCaixa === f ? (f === 'RS_Especie' ? Math.min(valorC, saldoC) / 100 : valor) : 0);
        await client.query(`
            INSERT INTO public."P_BOAT_z_13_Caixa"
                ("Data_lancamento", "Data_ocorrencia", "Comanda_Cod", "Cartao_Credito", "Cartao_Debito", "RS_Especie", "RS_Deposito", "RS_Boleto", "Título", "Historico")
            VALUES (((now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'UTC'),
                    (COALESCE($1::date, (now() AT TIME ZONE 'America/Sao_Paulo')::date)::timestamp AT TIME ZONE 'UTC'),
                    $2, $3, $4, $5, $6, 0, $7, $8)`,
            [forma === 'RS_Deposito' ? dataDep : null, comanda, noCaixa('Cartao_Credito'), noCaixa('Cartao_Debito'), noCaixa('RS_Especie'), noCaixa('RS_Deposito'), LOCAL_PADRAO,
             forma === 'Pix_Maquina' ? 'PIX_MAQUINA' : null]);

        const residualC = saldoC - valorC;
        let fechou = false;
        if (residualC < 1) {
            // Quitou: copia para as fechadas (mesmas colunas do Access) e apaga das abertas
            const cols = `"Código", "Título", "Cod_Comanda", "Cliente_Cod", "Autorizado_Cod", "OS_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod",
                          "Quant_Prod", "Preco_unit", "Preco_Total", "Pagamentos", "Forma_Pgto", "Produto_Desc", "Observacao", "Arquivada"`;
            const cop = await client.query(`
                INSERT INTO public."P_BOAT_z_12_Comandas_Fecha" (${cols}, "Fechada_Comanda", "Tipo de Conteúdo")
                SELECT ${cols}, true, "Tipo de Conteúdo" FROM public."P_BOAT_z_12_Comandas"
                WHERE "Cod_Comanda" = $1 AND "Cliente_Cod" = $2`, [comanda, cliente]);
            const del = await client.query(`DELETE FROM public."P_BOAT_z_12_Comandas" WHERE "Cod_Comanda" = $1 AND "Cliente_Cod" = $2`, [comanda, cliente]);
            if (cop.rowCount !== del.rowCount) throw new Error(`fechamento inconsistente: copiou ${cop.rowCount}, apagaria ${del.rowCount}`);
            fechou = true;
        }
        await client.query('COMMIT');
        console.log(`💳 Comanda ${comanda} (cliente ${cliente}): recebido ${valor} em ${forma}${fechou ? ' — FECHADA' : ''} — ${req.usuario.email}`);
        res.status(201).json({ sucesso: true, comanda, fechou, residual: Math.max(residualC, 0) / 100, troco: residualC < 0 ? -residualC / 100 : 0 });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'receber o pagamento');
    } finally {
        if (client) client.release();
    }
});

// ============================================================
// FUNCIONÁRIOS (V.2611302359) — decisão do Ricardo, 30/11/2026
//   - funcionário = Cliente."Alerta_Ativo" (marcado na ficha do cliente, só administradores)
//   - VALE: item na comanda (produto 21, observação "VALE espécie"/"VALE Pix");
//           em espécie também vira SANGRIA automática no caixa de hoje (mesma transação)
//   - BAIXA EM FOLHA: pagamento com a forma "Baixa_Folha" (fica fora da lista de receber),
//           NÃO lança nada no caixa e fecha a comanda como o Access (copia para _Fecha e apaga das abertas)
// ============================================================
const ADMINS_CMD = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA'];
const PRODUTO_VALE = 21;              // "SERVIÇOS PROPRIO ou TERECEIRO" — o que já se usava para vale
const FORMA_FOLHA = 'Baixa_Folha';
const soAdminCmd = (req, res, next) => {
    if (pode(req.usuario, 'op.comandas.folha', 'sim')) return next();
    return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode dar baixa em folha.' });
};
const valorOk = (v) => Number.isFinite(v) && v > 0 && v < 1e7 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const valorDoCorpo = (v) => { const t = String(v ?? '').trim(); return t === '' ? NaN : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); };
const EH_VALE = `c."Observacao" ~* '^\\s*vale'`;

async function funcionarioDe(client, cliente) {
    return (await client.query(`SELECT "Codigo", "Cliente_Nome" AS nome, COALESCE("Alerta_Ativo", false) AS funcionario FROM public."Cliente" WHERE "Codigo" = $1`, [cliente])).rows[0];
}
// exportada: usada também pelo abastecimento (routes/os.js)
export async function numeroNovaComanda(client) {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_nova_comanda'))`);
    return Number((await client.query(`
        SELECT GREATEST(
            (SELECT COALESCE(max("Cod_Comanda"), 0) FROM public."P_BOAT_z_12_Comandas"),
            (SELECT COALESCE(max("Cod_Comanda"), 0) FROM public."P_BOAT_z_12_Comandas_Fecha"),
            (SELECT COALESCE(max("Comanda_Cod"), 0) FROM public."P_BOAT_z_13_Caixa")) + 1 AS n`)).rows[0].n);
}
async function fecharComanda(client, comanda, cliente) {
    const cols = `"Código", "Título", "Cod_Comanda", "Cliente_Cod", "Autorizado_Cod", "OS_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod",
                  "Quant_Prod", "Preco_unit", "Preco_Total", "Pagamentos", "Forma_Pgto", "Produto_Desc", "Observacao", "Arquivada"`;
    const cop = await client.query(`
        INSERT INTO public."P_BOAT_z_12_Comandas_Fecha" (${cols}, "Fechada_Comanda", "Tipo de Conteúdo")
        SELECT ${cols}, true, "Tipo de Conteúdo" FROM public."P_BOAT_z_12_Comandas"
        WHERE "Cod_Comanda" = $1 AND "Cliente_Cod" = $2`, [comanda, cliente]);
    const del = await client.query(`DELETE FROM public."P_BOAT_z_12_Comandas" WHERE "Cod_Comanda" = $1 AND "Cliente_Cod" = $2`, [comanda, cliente]);
    if (cop.rowCount !== del.rowCount) throw new Error(`fechamento inconsistente: copiou ${cop.rowCount}, apagaria ${del.rowCount}`);
}

// POST /api/comandas/vale  { cliente, comanda|null, valor, forma: 'RS_Especie'|'Pix', obs }
router.post('/vale', autenticar, podeVer, podeGravar, async (req, res) => {
    const cliente = Number(req.body?.cliente);
    const comandaPedida = req.body?.comanda === null || req.body?.comanda === undefined || req.body?.comanda === '' ? null : Number(req.body.comanda);
    const valor = valorDoCorpo(req.body?.valor);
    const forma = String(req.body?.forma || '');
    const obs = String(req.body?.obs ?? '').replace(/\s+/g, ' ').trim();
    if (!Number.isInteger(cliente) || cliente <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Cliente inválido.' });
    if (comandaPedida !== null && !Number.isInteger(comandaPedida)) return res.status(400).json({ sucesso: false, mensagem: 'Comanda inválida.' });
    if (!valorOk(valor)) return res.status(400).json({ sucesso: false, mensagem: 'Informe o valor do vale.' });
    if (valor > 5000) return res.status(400).json({ sucesso: false, mensagem: 'Vale acima de R$ 5.000,00: confira o valor.' });
    if (!['RS_Especie', 'Pix'].includes(forma)) return res.status(400).json({ sucesso: false, mensagem: 'Diga se o vale saiu em espécie (da gaveta) ou por Pix.' });
    if (obs.length > 200) return res.status(400).json({ sucesso: false, mensagem: 'Observação muito longa (máx. 200 caracteres).' });

    let client;
    try {
        client = await getClient();
        await client.query(COMANDAS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const f = await funcionarioDe(client, cliente);
        if (!f) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Cliente não encontrado.' }); }
        if (!f.funcionario) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Vale só para funcionários (marque o cliente como funcionário na ficha).' }); }
        const p = (await client.query(`SELECT "descrição" FROM public."Produto" WHERE "Codigo" = $1 ORDER BY "ID" LIMIT 1`, [PRODUTO_VALE])).rows[0];
        if (!p) { await client.query('ROLLBACK'); return res.status(500).json({ sucesso: false, mensagem: `Produto ${PRODUTO_VALE} (vale) não encontrado no cadastro. Nada foi gravado.` }); }

        let comanda = comandaPedida, emb = 0;
        if (comanda !== null) {
            const k = (await client.query(`
                SELECT count(*) AS n, mode() WITHIN GROUP (ORDER BY "Emb_Cod") FILTER (WHERE COALESCE("Emb_Cod", 0) <> 0) AS emb
                FROM public."P_BOAT_z_12_Comandas" WHERE "Cod_Comanda" = $1 AND "Cliente_Cod" = $2`, [comanda, cliente])).rows[0];
            if (!Number(k.n)) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: `A comanda ${comanda} não está mais aberta. Atualize a tela.` }); }
            emb = Number(k.emb || 0);
        } else {
            comanda = await numeroNovaComanda(client);
        }
        const rotulo = forma === 'RS_Especie' ? 'VALE espécie' : 'VALE Pix';
        await client.query(`
            INSERT INTO public."P_BOAT_z_12_Comandas"
                ("Cod_Comanda", "Cliente_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod", "Quant_Prod", "Preco_unit", "Preco_Total",
                 "Produto_Desc", "Observacao", "Título", "Pagamentos", "Arquivada", "Fechada_Comanda")
            VALUES ($1, $2, $3, (now() AT TIME ZONE 'America/Sao_Paulo'), $4, 1, $5, $5, $6, $7, $8, 0, false, false)`,
            [comanda, cliente, emb, PRODUTO_VALE, Math.round(valor * 100) / 100, p['descrição'], (rotulo + (obs ? ' — ' + obs : '')).slice(0, 250), LOCAL_PADRAO]);
        if (forma === 'RS_Especie') {
            const erro = await sangriaDoVale(client, { valor, obs: `Vale – ${f.nome} (comanda ${comanda})${obs ? ' — ' + obs : ''}`, usuario: req.usuario });
            if (erro) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: erro }); }
        }
        await client.query('COMMIT');
        console.log(`💸 Vale ${valor} (${forma}) para ${f.nome} — comanda ${comanda} — ${req.usuario.email}`);
        res.status(201).json({ sucesso: true, comanda, nova: comandaPedida === null });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'lançar o vale');
    } finally {
        if (client) client.release();
    }
});

// POST /api/comandas/baixa-folha  { cliente, comanda, saldo_visto }
router.post('/baixa-folha', autenticar, podeVer, soAdminCmd, async (req, res) => {
    const cliente = Number(req.body?.cliente);
    const comanda = Number(req.body?.comanda);
    const saldoVistoC = centavos(req.body?.saldo_visto);
    if (!Number.isInteger(cliente) || !Number.isInteger(comanda)) return res.status(400).json({ sucesso: false, mensagem: 'Cliente ou comanda inválida.' });
    if (req.body?.saldo_visto === undefined || req.body?.saldo_visto === null || !Number.isFinite(saldoVistoC)) return res.status(400).json({ sucesso: false, mensagem: 'Saldo da tela não informado. Atualize a tela.' });
    let client;
    try {
        client = await getClient();
        await client.query(COMANDAS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const f = await funcionarioDe(client, cliente);
        if (!f) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Cliente não encontrado.' }); }
        if (!f.funcionario) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'Baixa em folha só para funcionários.' }); }
        const linhas = (await client.query(`
            SELECT "Preco_Total", "Emb_Cod" FROM public."P_BOAT_z_12_Comandas"
            WHERE "Cod_Comanda" = $1 AND "Cliente_Cod" = $2 FOR UPDATE`, [comanda, cliente])).rows;
        if (!linhas.length) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: `A comanda ${comanda} não está mais aberta. Atualize a tela.` }); }
        const saldoC = linhas.reduce((s, l) => s + centavos(l.Preco_Total || 0), 0);
        if (saldoC !== saldoVistoC) {
            await client.query('ROLLBACK');
            return res.status(409).json({ sucesso: false, mensagem: `Nada foi gravado: o saldo da comanda ${comanda} mudou (agora é R$ ${(saldoC / 100).toFixed(2).replace('.', ',')}). Confira e tente de novo.` });
        }
        if (saldoC <= 0) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: `A comanda ${comanda} não tem saldo a descontar.` }); }
        const contagem = {};
        for (const l of linhas) { const e = Number(l.Emb_Cod || 0); if (e) contagem[e] = (contagem[e] || 0) + 1; }
        const emb = Number(Object.entries(contagem).sort((a, b) => b[1] - a[1])[0]?.[0] || 0);
        const valor = saldoC / 100;
        await client.query(`
            INSERT INTO public."P_BOAT_z_12_Comandas"
                ("Cod_Comanda", "Cliente_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod", "Quant_Prod", "Preco_unit", "Preco_Total",
                 "Produto_Desc", "Observacao", "Título", "Pagamentos", "Forma_Pgto", "Arquivada", "Fechada_Comanda")
            VALUES ($1, $2, $3, (now() AT TIME ZONE 'America/Sao_Paulo'), $4, 1, $5, $5, $6, $7, $8, $9, $10, false, false)`,
            [comanda, cliente, emb, PRODUTO_PAGAMENTO, -valor, 'PAGAMENTO ' + FORMA_FOLHA,
             `Desconto em folha — ${String(req.usuario.nome || req.usuario.email || '').slice(0, 60)}`, LOCAL_PADRAO, valor, FORMA_FOLHA]);
        await fecharComanda(client, comanda, cliente);
        await client.query('COMMIT');
        console.log(`📋 Baixa em folha: comanda ${comanda} de ${f.nome} — ${valor} — ${req.usuario.email}`);
        res.status(201).json({ sucesso: true, comanda, valor });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'dar baixa em folha');
    } finally {
        if (client) client.release();
    }
});

// GET /api/comandas/folha — funcionários e suas comandas abertas: consumo, vales e total a descontar (só administradores)
router.get('/folha', autenticar, podeVer, soAdminCmd, async (req, res) => {
    try {
        const r = await pool.query(`
            SELECT cl."Codigo" AS cliente, cl."Cliente_Nome" AS nome, c."Cod_Comanda" AS comanda,
                   ${DATA('min(c."Data_Lancamento")')} AS desde,
                   COALESCE(sum(c."Preco_Total") FILTER (WHERE NOT ${EH_PGTO} AND NOT COALESCE(${EH_VALE}, false)), 0) AS consumo,
                   COALESCE(sum(c."Preco_Total") FILTER (WHERE NOT ${EH_PGTO} AND COALESCE(${EH_VALE}, false)), 0) AS vales,
                   COALESCE(-sum(c."Preco_Total") FILTER (WHERE ${EH_PGTO}), 0) AS pago,
                   COALESCE(sum(c."Preco_Total"), 0) AS saldo
            FROM public."Cliente" cl
            LEFT JOIN public."P_BOAT_z_12_Comandas" c ON c."Cliente_Cod" = cl."Codigo"
            WHERE COALESCE(cl."Alerta_Ativo", false)
            GROUP BY cl."Codigo", cl."Cliente_Nome", c."Cod_Comanda"
            ORDER BY cl."Cliente_Nome", c."Cod_Comanda"`);
        res.json({
            sucesso: true,
            linhas: r.rows.map((x) => ({
                cliente: num(x.cliente), nome: x.nome, comanda: num(x.comanda), desde: x.desde,
                consumo: num(x.consumo), vales: num(x.vales), pago: num(x.pago), saldo: num(x.saldo),
            })),
        });
    } catch (erro) {
        console.error('❌ Erro ao carregar a folha:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar a folha' });
    }
});

// POST /api/comandas/fechar-zerada  { cliente, comanda }  — V.2611302359
// Fecha a comanda com saldo exatamente zero (ex.: zerada com "DESCONTO EM PRODUTO/SERVIÇO").
// Não grava pagamento nem caixa: só copia para _Fecha e apaga das abertas, como o Access faz ao quitar.
router.post('/fechar-zerada', autenticar, podeVer, podeGravar, async (req, res) => {
    const cliente = Number(req.body?.cliente);
    const comanda = Number(req.body?.comanda);
    if (!Number.isInteger(cliente) || !Number.isInteger(comanda)) return res.status(400).json({ sucesso: false, mensagem: 'Cliente ou comanda inválida.' });
    let client;
    try {
        client = await getClient();
        await client.query(COMANDAS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const linhas = (await client.query(`
            SELECT "Preco_Total" FROM public."P_BOAT_z_12_Comandas"
            WHERE "Cod_Comanda" = $1 AND "Cliente_Cod" = $2 FOR UPDATE`, [comanda, cliente])).rows;
        if (!linhas.length) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: `A comanda ${comanda} não está mais aberta. Atualize a tela.` }); }
        const saldoC = linhas.reduce((s, l) => s + centavos(l.Preco_Total || 0), 0);
        if (saldoC !== 0) {
            await client.query('ROLLBACK');
            return res.status(409).json({ sucesso: false, mensagem: `Nada foi feito: o saldo da comanda ${comanda} não é zero (R$ ${(saldoC / 100).toFixed(2).replace('.', ',')}). Atualize a tela.` });
        }
        await fecharComanda(client, comanda, cliente);
        await client.query('COMMIT');
        console.log(`✔ Comanda ${comanda} (cliente ${cliente}) fechada com saldo zero — ${req.usuario.email}`);
        res.json({ sucesso: true, comanda });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'fechar a comanda');
    } finally {
        if (client) client.release();
    }
});

// ============================================================
// PDV — VENDA RÁPIDA DE BALCÃO — V.2612012300
// Igual ao uso do Access: uma COMANDA DO DIA do "CLIENTE GENERICO CTG" (código 3651), em que cada venda
// lança os itens E o pagamento na hora (linha PAGAMENTO + P_BOAT_z_13_Caixa, como em /receber).
// A comanda fica aberta com saldo zero durante o dia e é fechada no fim do dia (botão "Fechar comanda do dia").
// Comanda do dia = comanda ABERTA do cliente 3651 cujo primeiro lançamento é de hoje; sem ela, número novo.
// Caixa de hoje já fechado: não vende (o lançamento iria para um caixa fechado).
// ============================================================
const CLIENTE_PDV = 3651;   // CLIENTE GENERICO CTG

// ============================================================
// CANCELAR PRODUTO DA COMANDA (estorno) — V.2612062300 (pedido do Ricardo, 06/12/2026)
// POST /api/comandas/cancelar-item  { cliente, id, motivo }
// Nada é apagado: entra uma linha igual com quantidade e total NEGATIVOS (o estoque volta sozinho, porque o saldo
// soma Quant_Prod) e a observação "CANCELADO item <id> — <motivo> (<quem>)". É assim que se sabe que já foi cancelado.
// Mesmo dia: quem pode lançar na comanda. Dias anteriores: só com a ação op.comandas.cancelar_anteriores.
// Não cancela: pagamento, estorno/crédito, lançamento de OS (abastecimento: cancela pela OS), vale, PDV e estoque.
// ============================================================
const MARCA_CANCELADO = (id) => `CANCELADO item ${id}`;
router.post('/cancelar-item', autenticar, podeVer, podeGravar, async (req, res) => {
    const cliente = Number(req.body?.cliente), id = Number(req.body?.id);
    const motivo = String(req.body?.motivo ?? '').replace(/\s+/g, ' ').trim();
    if (!Number.isInteger(cliente) || !Number.isInteger(id)) return res.status(400).json({ sucesso: false, mensagem: 'Item inválido.' });
    if (motivo.replace(/\s/g, '').length < 3) return res.status(400).json({ sucesso: false, mensagem: 'Informe o motivo do cancelamento.' });
    let client;
    try {
        client = await getClient();
        await client.query(COMANDAS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const l = (await client.query(`
            SELECT c.*, ${EH_PGTO} AS pgto, ${EH_VALE} AS vale, cl."Cliente_Nome" AS cli_nome,
                   (c."Data_Lancamento"::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date) AS hoje
            FROM public."P_BOAT_z_12_Comandas" c LEFT JOIN public."Cliente" cl ON cl."Codigo" = c."Cliente_Cod"
            WHERE c."Código" = $1 AND c."Cliente_Cod" = $2 FOR UPDATE OF c`, [id, cliente])).rows[0];
        const recusa = async (st, msg) => { await client.query('ROLLBACK').catch(() => {}); return res.status(st).json({ sucesso: false, mensagem: msg }); };
        if (!l) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'Este item não está mais numa comanda aberta (talvez a comanda tenha sido fechada). Atualize a tela.' }); }
        if (l.pgto) return await recusa(400, 'Pagamento não se cancela por aqui.');
        if (!(Number(l.Preco_Total) > 0) || !(Number(l.Quant_Prod) > 0)) return await recusa(400, 'Só dá para cancelar um produto lançado (este item já é um estorno ou crédito).');
        if (Number(l.OS_Cod || 0)) return await recusa(400, `Este item é da OS ${l.OS_Cod}: corrija pela própria OS.`);
        if (l.vale) return await recusa(400, 'Vale não se cancela por aqui (ele também mexeu no caixa).');
        if (cliente === CLIENTE_PDV) return await recusa(400, 'Venda de balcão (PDV) não se cancela por aqui.');
        if (/^ESTOQUE/i.test(l.cli_nome || '')) return await recusa(400, 'Movimento de estoque: corrija pela tela de Estoque.');
        if (!l.hoje && !pode(req.usuario, 'op.comandas.cancelar_anteriores', 'sim')) {
            return await recusa(403, 'Só dá para cancelar produtos lançados hoje. Para dias anteriores, peça a um administrador.');
        }
        const ja = (await client.query(`
            SELECT 1 FROM public."P_BOAT_z_12_Comandas" WHERE "Cod_Comanda" = $1 AND "Cliente_Cod" = $2 AND "Observacao" LIKE $3`,
            [l.Cod_Comanda, cliente, MARCA_CANCELADO(id) + ' %'])).rowCount;
        if (ja) return await recusa(409, 'Este produto já foi cancelado. Atualize a tela.');
        const quemNome = String(req.usuario.nome || req.usuario.email || '').trim();
        const obs = `${MARCA_CANCELADO(id)} — ${motivo} (${quemNome})`.slice(0, 250);
        await client.query(`
            INSERT INTO public."P_BOAT_z_12_Comandas"
                ("Cod_Comanda", "Cliente_Cod", "Autorizado_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod", "Quant_Prod", "Preco_unit", "Preco_Total",
                 "Produto_Desc", "Observacao", "Título", "Pagamentos", "Arquivada", "Fechada_Comanda")
            VALUES ($1, $2, $3, $4, (now() AT TIME ZONE 'America/Sao_Paulo'), $5, $6, $7, $8, $9, $10, $11, 0, false, false)`,
            [l.Cod_Comanda, cliente, l.Autorizado_Cod, l.Emb_Cod, l.Produto_Cod, -Number(l.Quant_Prod), l.Preco_unit, -Number(l.Preco_Total),
             l.Produto_Desc, obs, l['Título'] || LOCAL_PADRAO]);
        await client.query('COMMIT');
        console.log(`✖ Comanda ${l.Cod_Comanda} (cliente ${cliente}): cancelado item ${id} ${l.Quant_Prod} × ${l.Produto_Desc} = ${l.Preco_Total} — ${motivo} — ${req.usuario.email}`);
        res.json({ sucesso: true, comanda: num(l.Cod_Comanda), descricao: l.Produto_Desc, total: num(l.Preco_Total) });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'cancelar o produto');
    } finally {
        if (client) client.release();
    }
});
const COMANDA_DO_DIA = `
    SELECT "Cod_Comanda" AS comanda FROM public."P_BOAT_z_12_Comandas"
    WHERE "Cliente_Cod" = $1 GROUP BY 1
    HAVING min("Data_Lancamento")::date = (now() AT TIME ZONE 'America/Sao_Paulo')::date
    ORDER BY 1 DESC LIMIT 1`;

// GET /api/comandas/pdv — comanda do dia, vendas de hoje, totais por forma, mais vendidos e situação do caixa
router.get('/pdv', autenticar, podeVer, async (req, res) => {
    try {
        const cli = (await pool.query(`SELECT "Codigo", "Cliente_Nome" AS nome FROM public."Cliente" WHERE "Codigo" = $1`, [CLIENTE_PDV])).rows[0];
        const cmd = (await pool.query(COMANDA_DO_DIA, [CLIENTE_PDV])).rows[0];
        const linhas = cmd ? (await pool.query(`
            SELECT "Código" AS id, ${DATA('"Data_Lancamento"')} AS quando, "Produto_Cod" AS produto, "Produto_Desc" AS descricao,
                   "Quant_Prod" AS quant, "Preco_unit" AS unit, "Preco_Total" AS total, "Forma_Pgto" AS forma, "Observacao" AS obs
            FROM public."P_BOAT_z_12_Comandas" WHERE "Cliente_Cod" = $1 AND "Cod_Comanda" = $2 ORDER BY "Data_Lancamento", "Código"`,
            [CLIENTE_PDV, cmd.comanda])).rows : [];
        // outras comandas abertas do 3651 (de dias anteriores, esquecidas abertas)
        const antigas = (await pool.query(`
            SELECT "Cod_Comanda" AS comanda, min("Data_Lancamento")::date AS dia, round(sum("Preco_Total")::numeric, 2) AS saldo
            FROM public."P_BOAT_z_12_Comandas" WHERE "Cliente_Cod" = $1 GROUP BY 1
            HAVING min("Data_Lancamento")::date < (now() AT TIME ZONE 'America/Sao_Paulo')::date ORDER BY 2`, [CLIENTE_PDV])).rows;
        const top = (await pool.query(`
            WITH v AS (SELECT "Produto_Cod" AS cod, count(*) AS n FROM public."P_BOAT_z_12_Comandas_Fecha"
                       WHERE "Cliente_Cod" = $1 AND "Produto_Cod" <> $2 AND "Data_Lancamento" > now() - interval '60 days' GROUP BY 1)
            SELECT DISTINCT ON (p."Codigo") p."Codigo" AS codigo, p."descrição" AS descricao, p."Preço_Venda" AS preco, v.n
            FROM v JOIN public."Produto" p ON p."Codigo" = v.cod
            WHERE NOT COALESCE(p."Inativo", false) AND abs(COALESCE(p."Preço_Venda", 0)) <> 1 AND p."Grupo" = ANY($3::int[])
            ORDER BY p."Codigo", p."ID"`, [CLIENTE_PDV, PRODUTO_PAGAMENTO, Object.keys(GRUPOS_PRODUTO).map(Number)])).rows
            .sort((a, b) => Number(b.n) - Number(a.n)).slice(0, 18);
        const caixaFechado = await caixaHojeFechado(pool);
        res.json({
            sucesso: true, cliente: { codigo: CLIENTE_PDV, nome: cli?.nome || 'CLIENTE GENERICO CTG' },
            comanda: cmd ? num(cmd.comanda) : null, caixa_fechado: caixaFechado,
            linhas: linhas.map((l) => ({ ...l, id: num(l.id), produto: num(l.produto), quant: num(l.quant), unit: num(l.unit), total: num(l.total) })),
            antigas: antigas.map((a) => ({ comanda: num(a.comanda), dia: a.dia, saldo: num(a.saldo) })),
            mais_vendidos: top.map((p) => ({ codigo: num(p.codigo), descricao: p.descricao, preco: num(p.preco) })),
        });
    } catch (erro) {
        console.error('❌ Erro ao carregar o PDV:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar o PDV' });
    }
});

// POST /api/comandas/pdv/venda  { itens: [{ produto, quant }], forma }
router.post('/pdv/venda', autenticar, podeVer, podeGravar, async (req, res) => {
    const itens = Array.isArray(req.body?.itens) ? req.body.itens : [];
    const forma = String(req.body?.forma ?? '');
    if (!itens.length) return res.status(400).json({ sucesso: false, mensagem: 'A venda está vazia.' });
    if (itens.length > 60) return res.status(400).json({ sucesso: false, mensagem: 'Itens demais numa venda.' });
    if (!FORMAS_RECEBER.includes(forma)) return res.status(400).json({ sucesso: false, mensagem: 'Escolha a forma de pagamento.' });
    for (const it of itens) {
        const q = Number(it?.quant);
        if (!Number.isInteger(Number(it?.produto)) || Number(it.produto) === PRODUTO_PAGAMENTO) return res.status(400).json({ sucesso: false, mensagem: 'Produto inválido.' });
        if (!Number.isFinite(q) || q <= 0 || q >= 1e6 || Math.abs(q * 100 - Math.round(q * 100)) > 1e-6) return res.status(400).json({ sucesso: false, mensagem: 'Quantidade inválida.' });
    }
    let client;
    try {
        client = await getClient();
        await client.query(COMANDAS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        if (await caixaHojeFechado(client)) { await client.query('ROLLBACK'); return res.status(409).json({ sucesso: false, mensagem: 'O caixa de hoje já foi fechado: não dá para vender. Peça a um administrador para reabrir o caixa.' }); }
        // preços do cadastro (nunca do navegador)
        const cods = [...new Set(itens.map((i) => Number(i.produto)))];
        const prods = (await client.query(`
            SELECT DISTINCT ON ("Codigo") "Codigo" AS codigo, "descrição" AS descricao, "Preço_Venda" AS preco
            FROM public."Produto" WHERE "Codigo" = ANY($1::int[]) AND "Grupo" = ANY($2::int[]) ORDER BY "Codigo", "ID"`,
            [cods, Object.keys(GRUPOS_PRODUTO).map(Number)])).rows;
        const linhas = [];
        for (const it of itens) {
            const p = prods.find((x) => num(x.codigo) === Number(it.produto));
            if (!p) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: `Produto ${it.produto} não encontrado.` }); }
            const unit = Math.round(Number(p.preco || 0) * 100) / 100;
            const quant = Math.round(Number(it.quant) * 100) / 100;
            linhas.push({ codigo: num(p.codigo), descricao: p.descricao, unit, quant, total: Math.round(unit * quant * 100) / 100 });
        }
        const totalC = linhas.reduce((s, l) => s + centavos(l.total), 0);
        if (totalC <= 0) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'O total da venda precisa ser maior que zero.' }); }

        // comanda do dia (uma venda por vez para não criar duas comandas do dia)
        await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_pdv'))`);
        let comanda = num((await client.query(COMANDA_DO_DIA, [CLIENTE_PDV])).rows[0]?.comanda);
        const nova = !comanda;
        if (nova) comanda = await numeroNovaComanda(client);
        const nVenda = Number((await client.query(`
            SELECT count(*) AS n FROM public."P_BOAT_z_12_Comandas" WHERE "Cliente_Cod" = $1 AND "Cod_Comanda" = $2 AND "Produto_Cod" = $3`,
            [CLIENTE_PDV, comanda, PRODUTO_PAGAMENTO])).rows[0].n) + 1;
        const rotulo = `PDV venda ${nVenda}`;
        for (const l of linhas) {
            await client.query(`
                INSERT INTO public."P_BOAT_z_12_Comandas"
                    ("Cod_Comanda", "Cliente_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod", "Quant_Prod", "Preco_unit", "Preco_Total",
                     "Produto_Desc", "Observacao", "Título", "Pagamentos", "Arquivada", "Fechada_Comanda")
                VALUES ($1, $2, 0, (now() AT TIME ZONE 'America/Sao_Paulo'), $3, $4, $5, $6, $7, $8, $9, 0, false, false)`,
                [comanda, CLIENTE_PDV, l.codigo, l.quant, l.unit, l.total, l.descricao, rotulo, LOCAL_PADRAO]);
        }
        const valor = totalC / 100;
        await client.query(`
            INSERT INTO public."P_BOAT_z_12_Comandas"
                ("Cod_Comanda", "Cliente_Cod", "Emb_Cod", "Data_Lancamento", "Produto_Cod", "Quant_Prod", "Preco_unit", "Preco_Total",
                 "Produto_Desc", "Observacao", "Título", "Pagamentos", "Forma_Pgto", "Arquivada", "Fechada_Comanda")
            VALUES ($1, $2, 0, (now() AT TIME ZONE 'America/Sao_Paulo'), $3, 1, $4, $4, $5, $6, $7, $8, $9, false, false)`,
            [comanda, CLIENTE_PDV, PRODUTO_PAGAMENTO, -valor, 'PAGAMENTO ' + forma, rotulo, LOCAL_PADRAO, valor, forma]);
        const colCaixa = forma === 'Pix_Maquina' ? 'Cartao_Debito' : forma;
        const noCaixa = (f) => (colCaixa === f ? valor : 0);
        await client.query(`
            INSERT INTO public."P_BOAT_z_13_Caixa"
                ("Data_lancamento", "Data_ocorrencia", "Comanda_Cod", "Cartao_Credito", "Cartao_Debito", "RS_Especie", "RS_Deposito", "RS_Boleto", "Título", "Historico")
            VALUES (((now() AT TIME ZONE 'America/Sao_Paulo') AT TIME ZONE 'UTC'),
                    ((now() AT TIME ZONE 'America/Sao_Paulo')::date::timestamp AT TIME ZONE 'UTC'),
                    $1, $2, $3, $4, $5, 0, $6, $7)`,
            [comanda, noCaixa('Cartao_Credito'), noCaixa('Cartao_Debito'), noCaixa('RS_Especie'), noCaixa('RS_Deposito'), LOCAL_PADRAO,
             forma === 'Pix_Maquina' ? 'PIX_MAQUINA' : 'PDV']);
        await client.query('COMMIT');
        console.log(`🛒 PDV venda ${nVenda} na comanda ${comanda}${nova ? ' (nova do dia)' : ''}: ${linhas.length} item(ns) = ${valor} em ${forma} — ${req.usuario.email}`);
        res.status(201).json({ sucesso: true, comanda, comanda_nova: nova, venda: nVenda, total: valor, forma, itens: linhas });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        erroGravacao(res, erro, 'registrar a venda');
    } finally {
        if (client) client.release();
    }
});

export default router;
