// ============================================================
// ROTAS DE PRODUTOS - V.2611172000
// Área de trabalho da tabela "Produto": preço de venda, custo,
// estoque mínimo, código de barras, ativo/inativo e grupo/subgrupo
// (produtos de venda, funcionários e itens internos).
//
// A tabela também é editada pelo sistema Access. Para um não
// sobrescrever o outro, cada gravação só acontece se o valor no
// banco ainda for o mesmo de quando a tela foi aberta.
//
// Cópia local: o .env abre o banco em modo SOMENTE LEITURA. Com
// PRODUTOS_LIBERAR_GRAVACAO=sim, só ESTA rota grava (BEGIN READ WRITE);
// o resto do site local continua protegido.
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { autenticar, autorizar } from '../middlewares/auth.js';
import { pode, podeAlgum } from '../config/acessos.js';   // V.2612021500: acesso por menu
import { SALDO_ESTOQUE_SQL } from '../db/estoqueSaldo.js';   // V.2612081100: estoque atual = o mesmo saldo da tela de Estoque

const router = express.Router();

const LIBERAR_GRAVACAO = String(process.env.PRODUTOS_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';

// Só usuários do grupo SUMMERMAX (dono da tabela Produto) ou SUPER_ADMIN.
const GRUPO_DONO = 1;
const podeVer = (req, res, next) => {
    if (req.usuario.nivel_acesso === 'SUPER_ADMIN' || req.usuario.id_grupo === GRUPO_DONO) return next();
    return res.status(403).json({ sucesso: false, mensagem: 'Acesso negado à tabela de produtos' });
};
const NIVEIS_EDICAO = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA'];
const podeEditar = (req, res, next) => (pode(req.usuario, 'cad.produtos', 'alterar') ? next() : res.status(403).json({ sucesso: false, erro: 'Acesso negado', mensagem: 'Seu usuário pode só consultar os produtos.' }));

// Tipos de item (pela situação ATUAL no banco)
const SQL_FUNC = `"descrição" ILIKE 'REC/ATIVIDADE%'`;
const SQL_VENDA = `("Grupo" = 1 AND NOT ${SQL_FUNC})`;

// Campos editáveis: nome na API -> coluna, tipo e em que itens pode mudar
//   venda = produtos de venda; func = funcionários; todos = qualquer item
const CAMPOS = {
    preco_venda:    { coluna: '"Preço_Venda"',       tipo: 'double precision', onde: 'venda' },
    custo:          { coluna: '"custo"',             tipo: 'double precision', onde: 'venda' },
    estoque_minimo: { coluna: '"Estoque_Mínimo"',    tipo: 'double precision', onde: 'venda' },
    codigo_barras:  { coluna: '"Código_Fabricante"', tipo: 'varchar',          onde: 'venda' },
    inativo:        { coluna: '"Inativo"',           tipo: 'boolean',          onde: 'venda_func' },
    grupo:          { coluna: '"Grupo"',             tipo: 'double precision', onde: 'todos' },
    sub_grupo:      { coluna: '"Sub_Grupo"',         tipo: 'double precision', onde: 'todos' },
    descricao:      { coluna: '"descrição"',         tipo: 'varchar',          onde: 'venda' },
    // Família = onde fica a etiqueta: 1 geladeira, 2 balcão, 3 freezer, 0 nenhuma (funcionários e itens internos)
    familia:        { coluna: '"Família"',           tipo: 'double precision', onde: 'venda' },
};
const FAMILIAS = [0, 1, 2, 3];
const RESTRICAO = { venda: SQL_VENDA, venda_func: `(${SQL_VENDA} OR ${SQL_FUNC})`, todos: 'TRUE' };

// Situação do banco: cópia local (abre em somente leitura pelo PGOPTIONS) e se esta rota grava
async function situacaoBanco() {
    const r = await pool.query('SHOW default_transaction_read_only');
    const copiaLocal = r.rows[0].default_transaction_read_only === 'on';
    return { copiaLocal, gravacao: LIBERAR_GRAVACAO || !copiaLocal };
}

// ============================================================
// LISTAR PRODUTOS + VENDAS + SAÍDAS DOS FUNCIONÁRIOS
// GET /api/produtos
// ============================================================
router.get('/', autenticar, podeVer, async (req, res) => {
    try {
        const produtos = await pool.query(`
            -- As entradas de estoque são lançadas nas comandas como linhas negativas
            -- nos clientes "ESTOQUE ENTRADA/SAIDA/AJUSTE/TRANSFERENCIA". Elas não são venda.
            -- V.2612081100 (pedido do Ricardo, 08/12/2026): "Est. atual" deixou de ser o campo Produto."Estoque_Atual"
            -- (número antigo do Access, ninguém atualiza) e passou a ser o saldo da tela de Estoque: comandas abertas
            -- e fechadas do local CTG (entradas, vendas, saídas e contagens). Só nos grupos que têm estoque (1, 2 e 3,
            -- menos pagamento e vale), iguais aos da tela de Estoque; nos outros fica vazio.
            WITH saldo AS (${SALDO_ESTOQUE_SQL('$1')}),
            estoque AS (
                SELECT "Codigo" AS cli FROM public."Cliente" WHERE "Cliente_Nome" ILIKE 'ESTOQUE%'
            ), v AS (
                SELECT "Produto_Cod" AS cod, "Quant_Prod" AS q, "Preco_unit" AS pu,
                       "Preco_Total" AS pt, "Data_Lancamento" AS dt, "Cliente_Cod" AS cli
                FROM public."P_BOAT_z_12_Comandas"
                UNION ALL
                SELECT "Produto_Cod", "Quant_Prod", "Preco_unit", "Preco_Total", "Data_Lancamento", "Cliente_Cod"
                FROM public."P_BOAT_z_12_Comandas_Fecha"
            ), vc AS (
                SELECT v.*, (v.cli IN (SELECT cli FROM estoque)) IS TRUE AS eh_estoque FROM v WHERE v.cod IS NOT NULL
            ), vs AS (
                SELECT cod,
                       -- vendas a clientes, já descontando devoluções/estornos
                       SUM(q)  FILTER (WHERE NOT eh_estoque AND dt >= now() - interval '12 months') AS qtd_12m,
                       SUM(pt) FILTER (WHERE NOT eh_estoque AND dt >= now() - interval '12 months') AS fat_12m,
                       MAX(dt) FILTER (WHERE NOT eh_estoque AND q > 0) AS ult_venda,
                       (array_agg(pu ORDER BY dt DESC NULLS LAST) FILTER (WHERE NOT eh_estoque AND q > 0))[1] AS ult_preco,
                       -- unidades que entraram no estoque nos últimos 12 meses
                       SUM(-q) FILTER (WHERE eh_estoque AND q < 0 AND dt >= now() - interval '12 months') AS entradas_12m
                FROM vc
                GROUP BY cod
            )
            SELECT p."ID" AS id, p."Codigo" AS codigo, p."descrição" AS descricao,
                   p."Grupo" AS grupo, p."Sub_Grupo" AS sub_grupo, p."Família" AS familia,
                   p."Preço_Venda" AS preco_venda, p."custo" AS custo,
                   p."Estoque_Mínimo" AS estoque_minimo,
                   CASE WHEN p."Grupo" IN (1, 2, 3) AND p."Codigo" NOT IN (2, 21) THEN COALESCE(sd.saldo, 0) END AS estoque_atual,
                   p."Código_Fabricante" AS codigo_barras, p."Inativo" AS inativo,
                   p."Vencimento" AS vencimento, p."Modificado" AS modificado,
                   -- custo = 2 que veio da importação de 2017 (não é custo real)
                   (p."custo" = 2 AND p."upd_ctrl" < '2018-01-01') IS TRUE AS custo_legado,
                   vs.qtd_12m, vs.fat_12m, vs.ult_venda, vs.ult_preco, vs.entradas_12m
            FROM public."Produto" p
            LEFT JOIN vs ON vs.cod = p."Codigo"
            LEFT JOIN saldo sd ON sd.cod = p."Codigo"
            ORDER BY p."descrição"
        `, ['CTG']);

        // Saídas de embarcação por colaborador (o nome é texto livre na saída)
        const saidas = await pool.query(`
            SELECT UPPER(TRIM("Colab_Responsavel")) AS nome,
                   COUNT(*) AS total,
                   COUNT(*) FILTER (WHERE "Dt_Saída" >= now() - interval '90 days') AS ult_90d,
                   MAX("Dt_Saída") AS ultima
            FROM public."P_BOAT_z_10_Saida_Emb"
            WHERE "Colab_Responsavel" IS NOT NULL AND TRIM("Colab_Responsavel") <> ''
            GROUP BY 1
        `);

        const banco = await situacaoBanco();
        res.json({
            sucesso: true,
            produtos: produtos.rows,
            saidas_colaboradores: saidas.rows,
            pode_editar: pode(req.usuario, 'cad.produtos', 'alterar'),
            gravacao_liberada: banco.gravacao,
            copia_local: banco.copiaLocal,
        });
    } catch (error) {
        console.error('Erro ao listar produtos:', error);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar produtos', erro: error.message });
    }
});

// Converte e valida o valor novo de um campo. Retorna { ok, valor } ou { ok:false, erro }.
function normalizar(campo, valor) {
    if (campo === 'inativo') {
        if (typeof valor !== 'boolean') return { ok: false, erro: 'ativo/inativo inválido' };
        return { ok: true, valor };
    }
    if (campo === 'codigo_barras') {
        if (valor === null || valor === '') return { ok: true, valor: null };
        const s = String(valor).trim();
        if (!/^[0-9A-Za-z.\-]{1,50}$/.test(s)) return { ok: false, erro: 'código de barras inválido' };
        return { ok: true, valor: s };
    }
    if (campo === 'descricao') {
        const s = String(valor ?? '').replace(/\s+/g, ' ').trim();
        if (s.length < 2 || s.length > 70) return { ok: false, erro: 'o nome deve ter de 2 a 70 letras' };
        if (/^REC\/ATIVIDADE/i.test(s)) return { ok: false, erro: 'nome de produto não pode começar com "REC/ATIVIDADE" (é o padrão de funcionário)' };
        return { ok: true, valor: s };
    }
    if (campo === 'familia') {
        const n = Number(valor);
        if (!FAMILIAS.includes(n)) return { ok: false, erro: 'família deve ser 0 (nenhuma), 1 (geladeira), 2 (balcão) ou 3 (freezer)' };
        return { ok: true, valor: n };
    }
    if (campo === 'grupo' || campo === 'sub_grupo') {
        const n = Number(valor);
        if (!Number.isInteger(n) || n < 0 || n > 99) return { ok: false, erro: 'grupo/subgrupo deve ser um número inteiro de 0 a 99' };
        return { ok: true, valor: n };
    }
    // numéricos
    if (valor === null || valor === '') return { ok: true, valor: null };
    const n = Number(valor);
    if (!Number.isFinite(n) || n < 0) return { ok: false, erro: 'valor numérico inválido (não pode ser negativo)' };
    if (n > 1000000) return { ok: false, erro: 'valor muito alto' };
    return { ok: true, valor: Math.round(n * 100) / 100 };
}

// ============================================================
// SALVAR ALTERAÇÕES EM LOTE
// PUT /api/produtos
// Corpo: { alteracoes: [ { id, campos: { preco_venda: { de, para }, ... } } ] }
// Tudo ou nada: se um item foi alterado por fora (Access), nada é gravado.
// ============================================================
router.put('/', autenticar, podeVer, podeEditar, async (req, res) => {
    const alteracoes = Array.isArray(req.body?.alteracoes) ? req.body.alteracoes : [];
    if (alteracoes.length === 0) {
        return res.status(400).json({ sucesso: false, mensagem: 'Nenhuma alteração enviada' });
    }
    if (alteracoes.length > 500) {
        return res.status(400).json({ sucesso: false, mensagem: 'Alterações demais de uma vez (máx. 500)' });
    }

    // Validar tudo antes de abrir a transação
    const comandos = [];
    for (const alt of alteracoes) {
        const id = Number(alt?.id);
        if (!Number.isInteger(id)) return res.status(400).json({ sucesso: false, mensagem: 'ID de item inválido' });
        const sets = [];
        const conds = [];
        const restricoes = new Set();
        const params = [id];
        for (const [campo, mud] of Object.entries(alt.campos || {})) {
            const def = CAMPOS[campo];
            if (!def) return res.status(400).json({ sucesso: false, mensagem: `Campo não editável: ${campo}` });
            const norm = normalizar(campo, mud?.para);
            if (!norm.ok) return res.status(400).json({ sucesso: false, mensagem: `Item ${id}: ${norm.erro}` });
            params.push(norm.valor);
            sets.push(`${def.coluna} = $${params.length}::${def.tipo}`);
            params.push(mud?.de ?? null);
            conds.push(`${def.coluna} IS NOT DISTINCT FROM $${params.length}::${def.tipo}`);
            restricoes.add(RESTRICAO[def.onde]);
        }
        if (sets.length === 0) continue;
        comandos.push({
            id,
            sql: `UPDATE public."Produto"
                  SET ${sets.join(', ')}, "Modificado" = now()
                  WHERE "ID" = $1 AND ${[...restricoes].join(' AND ')} AND ${conds.join(' AND ')}`,
            params,
        });
    }

    // Conferir se o tipo de cada item permite os campos pedidos (mensagem clara antes de gravar)
    try {
        const ids = comandos.map((c) => c.id);
        const tipos = await pool.query(`
            SELECT "ID" AS id, "descrição" AS descricao,
                   ${SQL_VENDA} AS venda, ${SQL_FUNC} AS func
            FROM public."Produto" WHERE "ID" = ANY($1::int[])
        `, [ids]);
        const porId = new Map(tipos.rows.map((t) => [t.id, t]));
        for (const alt of alteracoes) {
            const t = porId.get(Number(alt.id));
            if (!t) return res.status(404).json({ sucesso: false, mensagem: `Item ${alt.id} não existe mais na tabela` });
            for (const campo of Object.keys(alt.campos || {})) {
                const onde = CAMPOS[campo].onde;
                const ok = onde === 'todos' || (onde === 'venda' && t.venda) || (onde === 'venda_func' && (t.venda || t.func));
                if (!ok) {
                    return res.status(400).json({
                        sucesso: false,
                        mensagem: `"${t.descricao}": o campo ${campo} não pode ser alterado neste tipo de item (${t.func ? 'funcionário' : 'item interno'}). ${t.func ? 'Em funcionário só mudam o grupo e a situação (ativo/inativo).' : 'Em item interno só muda o grupo.'}`,
                    });
                }
            }
        }

        // Nome novo não pode repetir o de outro item (nem entre os próprios itens enviados)
        const nomes = alteracoes.filter((a) => a.campos?.descricao).map((a) => ({ id: Number(a.id), nome: normalizar('descricao', a.campos.descricao.para).valor }));
        const vistos = new Map();
        for (const n of nomes) {
            const k = n.nome.toUpperCase();
            if (vistos.has(k)) return res.status(400).json({ sucesso: false, mensagem: `O nome "${n.nome}" foi usado em dois produtos.` });
            vistos.set(k, n.id);
        }
        if (nomes.length) {
            const dup = await pool.query(`
                SELECT "ID" AS id, "Codigo" AS codigo, "descrição" AS descricao FROM public."Produto"
                WHERE UPPER(TRIM("descrição")) = ANY($1::text[]) AND NOT ("ID" = ANY($2::int[]))
                LIMIT 1`, [[...vistos.keys()], nomes.map((n) => n.id)]);
            if (dup.rowCount) {
                const d = dup.rows[0];
                return res.status(400).json({ sucesso: false, mensagem: `Já existe outro item com o nome "${d.descricao}" (código ${d.codigo}).` });
            }
        }
    } catch (error) {
        console.error('Erro ao conferir itens:', error);
        return res.status(500).json({ sucesso: false, mensagem: 'Erro ao conferir os itens', erro: error.message });
    }

    let client;
    try {
        client = await getClient();
        await client.query(LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const conflitos = [];
        for (const cmd of comandos) {
            const r = await client.query(cmd.sql, cmd.params);
            if (r.rowCount === 0) conflitos.push(cmd.id);
        }

        if (conflitos.length > 0) {
            await client.query('ROLLBACK');
            const atuais = await client.query(`
                SELECT "ID" AS id, "descrição" AS descricao, "Grupo" AS grupo, "Sub_Grupo" AS sub_grupo,
                       "Família" AS familia, "Preço_Venda" AS preco_venda, "custo" AS custo,
                       "Estoque_Mínimo" AS estoque_minimo, "Código_Fabricante" AS codigo_barras,
                       "Inativo" AS inativo
                FROM public."Produto" WHERE "ID" = ANY($1::int[])
            `, [conflitos]);
            return res.status(409).json({
                sucesso: false,
                mensagem: 'Alguns itens foram alterados por outra pessoa (ou pelo Access) depois que a tela foi aberta. Nada foi gravado.',
                conflitos: atuais.rows,
            });
        }

        await client.query('COMMIT');
        console.log(`📦 Produtos alterados por ${req.usuario.email}: ${JSON.stringify(alteracoes)}`);
        res.json({ sucesso: true, gravados: comandos.length });
    } catch (error) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        // 25006 = banco em modo somente leitura (cópia local de testes)
        if (error.code === '25006') {
            return res.status(503).json({
                sucesso: false,
                mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar só esta tela, use PRODUTOS_LIBERAR_GRAVACAO=sim no .env.',
            });
        }
        console.error('Erro ao salvar produtos:', error);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao salvar produtos', erro: error.message });
    } finally {
        if (client) client.release();
    }
});

// ============================================================
// CADASTRAR ITEM NOVO
// POST /api/produtos
// Corpo: { tipo: 'venda' | 'func' | 'interno', descricao, grupo, sub_grupo,
//          preco_venda, custo, estoque_minimo, codigo_barras, marcador }
// Segue o padrão dos cadastros feitos pelo Access. ID e Código = maior + 1
// (o contador automático de ID do banco está atrasado em relação à tabela).
// ============================================================
const ACCESS_USUARIO = 9;   // "Criado por"/"Modificado por" usados pelo Access em todos os registros

router.post('/', autenticar, podeVer, podeEditar, async (req, res) => {
    const b = req.body || {};
    const tipo = b.tipo;
    if (!['venda', 'func', 'interno'].includes(tipo)) {
        return res.status(400).json({ sucesso: false, mensagem: 'Tipo de item inválido' });
    }

    // Nome
    // Mantém como foi digitado (ex.: "269ml"); nome de funcionário vai em maiúsculas, como os demais
    let nome = String(b.descricao || '').replace(/\s+/g, ' ').trim();
    nome = nome.replace(/^REC\/ATIVIDADE PART\.\s*/i, '');
    if (tipo === 'func') nome = nome.toUpperCase();
    if (nome.length < 2 || nome.length > 70) {
        return res.status(400).json({ sucesso: false, mensagem: 'Informe um nome com 2 a 70 letras' });
    }
    const descricao = tipo === 'func' ? `REC/ATIVIDADE PART. ${nome}` : nome;

    // Grupo, preço e demais campos por tipo
    let grupo, sub, preco, custo = null, estMin = 0, barras = '0', familia = 0;
    const inteiro = (v) => Number.isInteger(Number(v)) && Number(v) >= 0 && Number(v) <= 99;
    if (tipo === 'func') {
        grupo = 2; sub = 9; preco = 1;
    } else {
        if (!inteiro(b.grupo) || !inteiro(b.sub_grupo)) return res.status(400).json({ sucesso: false, mensagem: 'Escolha o grupo' });
        grupo = Number(b.grupo); sub = Number(b.sub_grupo);
        if (tipo === 'venda') {
            if (grupo !== 1) return res.status(400).json({ sucesso: false, mensagem: 'Produto de venda tem de ficar num grupo 1.x' });
            const p = normalizar('preco_venda', b.preco_venda);
            if (!p.ok || p.valor === null || p.valor <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Informe o preço de venda (maior que zero)' });
            preco = p.valor;
            const c = normalizar('custo', b.custo);
            if (!c.ok) return res.status(400).json({ sucesso: false, mensagem: 'Custo inválido' });
            custo = c.valor;
            const e = normalizar('estoque_minimo', b.estoque_minimo);
            if (!e.ok) return res.status(400).json({ sucesso: false, mensagem: 'Estoque mínimo inválido' });
            estMin = e.valor ?? 0;
            const cb = normalizar('codigo_barras', b.codigo_barras);
            if (!cb.ok) return res.status(400).json({ sucesso: false, mensagem: 'Código de barras inválido' });
            barras = cb.valor ?? '0';
            // Etiqueta: 1 geladeira, 2 balcão (padrão: bebidas 1.0/1.1 na geladeira, o resto no balcão)
            familia = b.familia === undefined || b.familia === null ? (sub <= 1 ? 1 : 2) : Number(b.familia);
            if (![1, 2, 3].includes(familia)) return res.status(400).json({ sucesso: false, mensagem: 'Escolha onde fica a etiqueta: geladeira, balcão ou freezer' });
        } else {
            if (grupo === 1) return res.status(400).json({ sucesso: false, mensagem: 'Item interno não pode ficar no grupo 1 (produtos de venda)' });
            if (![1, -1].includes(Number(b.marcador))) return res.status(400).json({ sucesso: false, mensagem: 'Escolha o marcador: +1 (entrada) ou −1 (saída)' });
            preco = Number(b.marcador);
        }
    }

    let client;
    try {
        client = await getClient();
        await client.query(LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        // Trava a tabela por um instante para o ID/Código não repetir (nem com o Access)
        await client.query('LOCK TABLE public."Produto" IN SHARE ROW EXCLUSIVE MODE');

        const dup = await client.query(
            `SELECT "Codigo" AS codigo, "descrição" AS descricao, "Inativo" AS inativo FROM public."Produto"
             WHERE UPPER(TRIM("descrição")) = UPPER($1) LIMIT 1`, [descricao]);
        if (dup.rowCount) {
            await client.query('ROLLBACK');
            const d = dup.rows[0];
            return res.status(409).json({
                sucesso: false,
                mensagem: `Já existe "${d.descricao}" (código ${d.codigo}${d.inativo ? ', inativo' : ''}). ${d.inativo ? 'Reative o cadastro existente em vez de criar outro.' : 'Use um nome diferente.'}`,
            });
        }

        const prox = (await client.query(
            `SELECT COALESCE(MAX("ID"), 0) + 1 AS id, COALESCE(MAX("Codigo"), 0) + 1 AS codigo FROM public."Produto"`)).rows[0];

        const ins = await client.query(`
            INSERT INTO public."Produto" (
                "ID", "Codigo", "Empresa", "Data_Cadastro", "Grupo", "Sub_Grupo", "Família",
                "Preço_Venda", "custo", "Estoque_Mínimo", "Estoque_Atual", "Estoque_Previsto",
                "Inativo", "descrição", "Código_Fabricante", "Tipo",
                "Criado", "Modificado", "Criado por", "Modificado por"
            ) VALUES (
                $1, $2, 1, ((now() AT TIME ZONE 'America/Sao_Paulo')::date::timestamp AT TIME ZONE 'UTC'), $3, $4, $11,
                $5, $6, $7, 0, 0,
                false, $8, $9, 0,
                now(), now(), $10, $10
            ) RETURNING "ID" AS id, "Codigo" AS codigo
        `, [prox.id, prox.codigo, grupo, sub, preco, custo, estMin, descricao, barras, ACCESS_USUARIO, familia]);

        await client.query('COMMIT');
        const novo = ins.rows[0];
        console.log(`➕ Item criado por ${req.usuario.email}: ${descricao} (ID ${novo.id}, código ${novo.codigo}, grupo ${grupo}.${sub})`);
        res.status(201).json({ sucesso: true, id: novo.id, codigo: novo.codigo, descricao });
    } catch (error) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (error.code === '25006') {
            return res.status(503).json({
                sucesso: false,
                mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar só esta tela, use PRODUTOS_LIBERAR_GRAVACAO=sim no .env.',
            });
        }
        console.error('Erro ao cadastrar item:', error);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao cadastrar o item', erro: error.message });
    } finally {
        if (client) client.release();
    }
});

export default router;

// V.2611172000
