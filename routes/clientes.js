// ============================================================
// ROTAS DE CLIENTES - V.2612081920
// API de gerenciamento de clientes
// V.2612031623: aba Contas a Receber em ordem crescente de vencimento
// V.2612081920: filtro de status "canceladas" (quitadas sem dinheiro: Total <= R$ 1,00)
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { NOME_EMB } from '../db/nomeEmb.js';   // nome de exibição (sem nome -> modelo + cor)
import { autenticar } from '../middlewares/auth.js';
import { pode, podeAlgum } from '../config/acessos.js';   // V.2612021500: acesso por menu

const router = express.Router();

// ============================================================
// ATUALIZAR CONTATOS E ENDEREÇO DO CLIENTE (ficha do Operacional) — V.2611301100
// PUT /api/clientes/:codigo/contato   body: { novo: {campo: valor}, original: {campo: valor} }
// - Só os campos abaixo (nome e CPF ficam travados: Asaas e contratos).
// - Grava só se o valor no banco ainda for o "original" (o Access pode ter mudado no meio-tempo).
// - Registra a alteração no fim das observações do cliente (quem e quando).
// - Cópia local: o .env abre o banco em SOMENTE LEITURA; CLIENTES_LIBERAR_GRAVACAO=sim libera só esta rota.
// ============================================================
const CLIENTES_LIBERAR_GRAVACAO = String(process.env.CLIENTES_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const NIVEIS_EDICAO_CLIENTE = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA', 'OPERADOR'];
const CAMPOS_CONTATO = {
    celular: { col: 'Cliente_Telefone_Celular', rotulo: 'celular' },
    email: { col: 'Outros_Email', rotulo: 'e-mail' },
    apelido: { col: 'Conjuge_Nome', rotulo: 'apelido' },   // a coluna "Conjuge_Nome" é usada como apelido
    endereco: { col: 'Cliente_Endereço', rotulo: 'endereço' },
    bairro: { col: 'Cliente_Bairro_Descrição', rotulo: 'bairro' },
    cidade: { col: 'Cliente_Cidade', rotulo: 'cidade' },
    uf: { col: 'Cliente_UF', rotulo: 'UF' },
    cep: { col: 'Cliente_CEP', rotulo: 'CEP' },
    observacoes: { col: 'Cliente_Observações', rotulo: 'observações' },
    // Iguais ao formulário 06-04-CPF_CLIENTE do Access (V.2611301200)
    emite_cobranca: { col: 'Alerta_Emite_Carta', rotulo: 'emitir cobrança' },
    dias_antes: { col: 'Plano_Pgto', rotulo: 'dias antes' },
};
// País → DDI, tamanho do DDD e do número (mesmas máscaras do Access)
const PAISES_FONE = {
    '+55': { ddd: 2, num: 9 }, '+54': { ddd: 2, num: 9 }, '+598': { ddd: 2, num: 8 }, '+595': { ddd: 2, num: 8 },
    '+591': { ddd: 2, num: 8 }, '+1': { ddd: 3, num: 7 }, '+33': { ddd: 1, num: 9 }, '+351': { ddd: 0, num: 9 }, '+34': { ddd: 0, num: 9 },
};

// Normaliza e valida; devolve { valor } ou { erro }
function normalizarContato(campo, bruto) {
    if (campo === 'emite_cobranca') {
        if (bruto === true || bruto === 'true') return { valor: true };
        if (bruto === false || bruto === 'false') return { valor: false };
        return { erro: 'Emitir cobrança: valor inválido.' };
    }
    if (campo === 'dias_antes') {
        const s = String(bruto ?? '').trim();
        if (!/^\d{1,2}$/.test(s)) return { erro: 'Dias antes: informe um número de 0 a 99.' };
        return { valor: String(Number(s)) };
    }
    if (campo === 'celular' && bruto && typeof bruto === 'object') {
        // { ddi: '+55', ddd: '63', numero: '98488-7445' } → '+5563984887445' (como o Access grava)
        const ddi = '+' + String(bruto.ddi ?? '').replace(/\D/g, '');
        const ddd = String(bruto.ddd ?? '').replace(/\D/g, '');
        const numero = String(bruto.numero ?? '').replace(/\D/g, '');
        if (ddi === '+' && !ddd && !numero) return { valor: '' };
        if (ddi.length < 2 || ddi.length > 5) return { erro: 'DDI inválido.' };
        const regra = PAISES_FONE[ddi];
        if (regra) {
            if (ddd.length !== regra.ddd) return { erro: `DDD deve ter ${regra.ddd} dígito(s) para ${ddi}.` };
            if (numero.length !== regra.num) return { erro: `O número deve ter ${regra.num} dígitos para ${ddi}.` };
        } else if (numero.length < 6 || (ddd + numero).length > 14) {
            return { erro: 'Número de celular inválido.' };
        }
        return { valor: ddi + ddd + numero };
    }
    let v = String(bruto ?? '').replace(/\r\n/g, '\n');
    if (campo !== 'observacoes') v = v.replace(/\s+/g, ' ').trim(); else v = v.trim();
    if (v === '') return { valor: '' };
    switch (campo) {
        case 'celular': {
            let d = v.replace(/\D/g, '');
            if (d.length >= 12 && d.startsWith('55')) d = d.slice(2);
            if (d.length !== 10 && d.length !== 11) return { erro: 'Celular inválido: informe DDD + número (10 ou 11 dígitos).' };
            return { valor: '+55' + d };   // mesmo formato dos cadastros atuais
        }
        case 'email':
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { erro: 'E-mail inválido.' };
            return { valor: v.toLowerCase() };
        case 'uf':
            if (!/^[A-Za-z]{2}$/.test(v)) return { erro: 'UF deve ter 2 letras (ex.: TO).' };
            return { valor: v.toUpperCase() };
        case 'cep': {
            const d = v.replace(/\D/g, '');
            if (d.length !== 8) return { erro: 'CEP deve ter 8 dígitos.' };
            return { valor: d };
        }
        case 'observacoes':
            if (v.length > 4000) return { erro: 'Observações muito longas (máx. 4000 caracteres).' };
            return { valor: v };
        default:
            if (v.length > 200) return { erro: `O campo ${CAMPOS_CONTATO[campo].rotulo} passou de 200 caracteres.` };
            return { valor: v };
    }
}

// ============================================================
// MARCAR / DESMARCAR FUNCIONÁRIO — V.2611302359
// PUT /api/clientes/:codigo/funcionario  { funcionario: true|false }
// Usa a coluna "Alerta_Ativo" (estava sem uso: false em todos os clientes, nenhum formulário do Access lê).
// Funcionário: comanda com botões "Vale" e "Baixa em folha". Só administradores marcam.
// ============================================================
const ADMINS_CLIENTE = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA'];
router.put('/:codigo/funcionario', autenticar, async (req, res) => {
    if (!pode(req.usuario, 'cad.clientes.funcionario', 'sim')) {
        return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode marcar funcionários.' });
    }
    const codigo = Number(req.params.codigo);
    const valor = req.body?.funcionario;
    if (!Number.isInteger(codigo)) return res.status(400).json({ sucesso: false, mensagem: 'Código de cliente inválido' });
    if (typeof valor !== 'boolean') return res.status(400).json({ sucesso: false, mensagem: 'Informe se é funcionário (sim ou não).' });
    let client;
    try {
        client = await getClient();
        await client.query(CLIENTES_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const r = await client.query(`
            UPDATE public."Cliente" SET "Alerta_Ativo" = $2, "upd_ctrl" = (now() AT TIME ZONE 'America/Sao_Paulo')
            WHERE "Codigo" = $1 AND COALESCE("Alerta_Ativo", false) <> $2`, [codigo, valor]);
        await client.query('COMMIT');
        console.log(`👷 Cliente ${codigo}: funcionário = ${valor} (${r.rowCount ? 'alterado' : 'sem mudança'}) — ${req.usuario.email}`);
        res.json({ sucesso: true, funcionario: valor, alterado: r.rowCount > 0 });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') {
            return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado.' });
        }
        console.error('❌ Erro ao marcar funcionário:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao gravar. Nada foi alterado.' });
    } finally {
        if (client) client.release();
    }
});

router.put('/:codigo/contato', autenticar, async (req, res) => {
    if (!podeAlgum(req.usuario, ['cad.clientes', 'op.clientes'], 'alterar')) {
        return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não tem permissão para alterar clientes.' });
    }
    const codigo = Number(req.params.codigo);
    if (!Number.isInteger(codigo)) return res.status(400).json({ sucesso: false, mensagem: 'Código de cliente inválido' });
    const novo = req.body?.novo || {}, original = req.body?.original || {};
    const campos = Object.keys(novo);
    if (!campos.length) return res.status(400).json({ sucesso: false, mensagem: 'Nada para alterar.' });
    const valores = {};
    for (const k of campos) {
        if (!CAMPOS_CONTATO[k]) return res.status(400).json({ sucesso: false, mensagem: `Campo não permitido: ${k}` });
        if (!(k in original)) return res.status(400).json({ sucesso: false, mensagem: `Falta o valor original de ${k}.` });
        const n = normalizarContato(k, novo[k]);
        if (n.erro) return res.status(400).json({ sucesso: false, mensagem: n.erro, campo: k });
        valores[k] = n.valor;
    }

    let client;
    try {
        client = await getClient();
        await client.query(CLIENTES_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const cols = Object.values(CAMPOS_CONTATO).map((c) => `"${c.col}"`).join(', ');
        const atual = (await client.query(`SELECT ${cols} FROM public."Cliente" WHERE "Codigo" = $1 FOR UPDATE`, [codigo])).rows[0];
        if (!atual) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Cliente não encontrado' }); }

        // Conflito: alguém (Access, robô) mudou o campo depois que a ficha foi aberta
        const norm = (x) => String(x ?? '').trim();
        const conflitos = campos.filter((k) => norm(atual[CAMPOS_CONTATO[k].col]) !== norm(original[k]));
        if (conflitos.length) {
            await client.query('ROLLBACK');
            return res.status(409).json({
                sucesso: false,
                mensagem: `Nada foi gravado: ${conflitos.map((k) => CAMPOS_CONTATO[k].rotulo).join(', ')} foi alterado por outra pessoa (talvez no Access) depois que a ficha foi aberta. Abra a ficha de novo e confira.`,
            });
        }
        const mudou = campos.filter((k) => norm(atual[CAMPOS_CONTATO[k].col]) !== String(valores[k]));
        if (!mudou.length) { await client.query('ROLLBACK'); return res.json({ sucesso: true, alterados: [] }); }

        // Registro no fim das observações: [30/11/2026 10:30 · Sara] Cadastro alterado pelo site: celular, e-mail
        const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();
        const sets = mudou.map((k, i) => `"${CAMPOS_CONTATO[k].col}" = $${i + 2}`);
        const params = [codigo, ...mudou.map((k) => valores[k])];
        const obsBase = mudou.includes('observacoes') ? valores.observacoes : norm(atual['Cliente_Observações']);
        const registro = `[${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })} · ${quem}] Cadastro alterado pelo site: ${mudou.map((k) => CAMPOS_CONTATO[k].rotulo).join(', ')}`;
        params.push((obsBase ? obsBase + '\n' : '') + registro);
        const pObs = `$${params.length}`;
        const setsSemObs = sets.filter((s) => !s.startsWith('"Cliente_Observações"'));
        await client.query(`
            UPDATE public."Cliente"
               SET ${[...setsSemObs, `"Cliente_Observações" = ${pObs}`, `"upd_ctrl" = (now() AT TIME ZONE 'America/Sao_Paulo')`].join(', ')}
             WHERE "Codigo" = $1`, params);
        await client.query('COMMIT');
        console.log(`👥 Cliente ${codigo} alterado por ${req.usuario.email}: ${mudou.join(', ')}`);
        res.json({ sucesso: true, alterados: mudou });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') {
            return res.status(503).json({
                sucesso: false,
                mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar só o cadastro de clientes, use CLIENTES_LIBERAR_GRAVACAO=sim no .env.',
            });
        }
        console.error('❌ Erro ao alterar cliente:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao alterar o cliente' });
    } finally {
        if (client) client.release();
    }
});

// ============================================================
// CADASTRAR CLIENTE NOVO (Operacional: CPF/CNPJ não cadastrado) — V.2611302100
// POST /api/clientes/novo   body: { cpf, nome, dados: { celular: {ddi,ddd,numero}, email, apelido, ... } }
// Igual ao Access (06-03-CPF_CLIENTE → 06-04-CPF_CLIENTE, PersistirCliente):
//   - CPF/CNPJ validado pelo dígito verificador e gravado só com números
//   - Código = maior código + 1 (a coluna não tem sequência); tabela travada durante a conta
//   - nome com ao menos dois termos, um deles com 4+ letras; celular obrigatório
//   - Cliente_Data_Cadastro e upd_ctrl = agora (hora de Brasília, como o Now() do Access)
// ============================================================
function documentoValido(d) {
    if (d.length === 11) {
        if (/^(\d)\1{10}$/.test(d)) return false;
        const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
        return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
    }
    if (d.length === 14) {
        if (/^(\d)\1{13}$/.test(d)) return false;
        const dv = (n) => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
            let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * p[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
        return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
    }
    return false;
}
const nomeValido = (n) => n.includes(' ') && n.split(' ').some((p) => p.length >= 4);

router.post('/novo', autenticar, async (req, res) => {
    if (!podeAlgum(req.usuario, ['cad.clientes', 'op.clientes'], 'alterar')) {
        return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não tem permissão para cadastrar clientes.' });
    }
    const cpf = String(req.body?.cpf ?? '').replace(/\D/g, '');
    if (cpf.length !== 11 && cpf.length !== 14) return res.status(400).json({ sucesso: false, mensagem: 'Digite um CPF (11 números) ou CNPJ (14 números).' });
    if (!documentoValido(cpf)) return res.status(400).json({ sucesso: false, mensagem: `${cpf.length === 11 ? 'CPF' : 'CNPJ'} inválido (dígito verificador incorreto).` });
    const nome = String(req.body?.nome ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
    if (!nomeValido(nome)) return res.status(400).json({ sucesso: false, mensagem: 'Informe o nome completo (ao menos um dos nomes com 4 letras ou mais).', campo: 'nome' });
    if (nome.length > 200) return res.status(400).json({ sucesso: false, mensagem: 'Nome muito longo.', campo: 'nome' });

    const dados = req.body?.dados || {};
    const valores = {};
    for (const k of Object.keys(dados)) {
        if (!CAMPOS_CONTATO[k]) return res.status(400).json({ sucesso: false, mensagem: `Campo não permitido: ${k}` });
        const n = normalizarContato(k, dados[k]);
        if (n.erro) return res.status(400).json({ sucesso: false, mensagem: n.erro, campo: k });
        valores[k] = n.valor;
    }
    if (!valores.celular) return res.status(400).json({ sucesso: false, mensagem: 'Informe o celular do cliente (DDI, DDD e número).', campo: 'celular' });
    if (!('emite_cobranca' in valores)) valores.emite_cobranca = true;   // padrões do Access
    if (!valores.dias_antes) valores.dias_antes = '7';

    const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();
    const registro = `[${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' })} · ${quem}] Cliente cadastrado pelo site`;
    valores.observacoes = (valores.observacoes ? valores.observacoes + '\n' : '') + registro;

    let client;
    try {
        client = await getClient();
        await client.query(CLIENTES_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        // Trava novas inclusões/alterações por um instante: o código é "maior + 1" (como no Access)
        await client.query('LOCK TABLE public."Cliente" IN SHARE ROW EXCLUSIVE MODE');
        const ja = (await client.query(
            `SELECT "Codigo", "Cliente_Nome" FROM public."Cliente" WHERE regexp_replace(COALESCE("Cliente_CPF", ''), '\\D', '', 'g') = $1 ORDER BY "Codigo" LIMIT 1`, [cpf])).rows[0];
        if (ja) {
            await client.query('ROLLBACK');
            return res.status(409).json({ sucesso: false, mensagem: `Este documento já está cadastrado: ${ja.Codigo} · ${ja.Cliente_Nome}.`, codigo: ja.Codigo });
        }
        const novo = Number((await client.query('SELECT COALESCE(max("Codigo"), 0) + 1 AS n FROM public."Cliente"')).rows[0].n);
        const cols = ['Codigo', 'Cliente_Nome', 'Cliente_CPF'];
        const params = [novo, nome, cpf];
        for (const k of Object.keys(CAMPOS_CONTATO)) {
            cols.push(CAMPOS_CONTATO[k].col);
            params.push(k in valores ? valores[k] : '');   // o Access grava '' nos campos vazios
        }
        await client.query(`
            INSERT INTO public."Cliente" (${cols.map((c) => `"${c}"`).join(', ')}, "upd_ctrl", "Cliente_Data_Cadastro")
            VALUES (${params.map((_, i) => `$${i + 1}`).join(', ')}, (now() AT TIME ZONE 'America/Sao_Paulo'), (now() AT TIME ZONE 'America/Sao_Paulo'))`, params);
        await client.query('COMMIT');
        console.log(`👥 Cliente ${novo} cadastrado por ${req.usuario.email}`);
        res.status(201).json({ sucesso: true, codigo: novo });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') {
            return res.status(503).json({
                sucesso: false,
                mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar só o cadastro de clientes, use CLIENTES_LIBERAR_GRAVACAO=sim no .env.',
            });
        }
        console.error('❌ Erro ao cadastrar cliente:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao cadastrar o cliente' });
    } finally {
        if (client) client.release();
    }
});

// ============================================================
// BUSCAR CLIENTES POR NOME (AUTOCOMPLETE)
// GET /api/clientes/buscar?nome=XXX
// IMPORTANTE: Esta rota deve vir ANTES de /:codigo
// ============================================================
router.get('/buscar', autenticar, async (req, res) => {
    try {
        const { nome } = req.query;

        if (!nome || nome.length < 3) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Digite pelo menos 3 caracteres'
            });
        }

        // Busca usando ILIKE (case-insensitive) - TODOS os resultados
        const result = await pool.query(`
            SELECT
                "Codigo",
                "Cliente_Nome",
                "Cliente_CPF",
                "Cliente_Telefone_Celular"
            FROM public."Cliente"
            WHERE UPPER("Cliente_Nome") LIKE UPPER($1)
            ORDER BY "Cliente_Nome"
        `, [`%${nome}%`]);

        res.json({
            sucesso: true,
            clientes: result.rows,
            total: result.rows.length
        });

    } catch (error) {
        console.error('Erro na busca:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro na busca',
            erro: error.message
        });
    }
});

// ============================================================
// FICHA RESUMIDA DO CLIENTE (janela "Clientes" do Operacional) — V.2611301900
// GET /api/clientes/:codigo/ficha
// Só cadastro, contatos, embarcações e resumo das comandas abertas.
// Sem contas a receber / Asaas. Só leitura.
// ============================================================
router.get('/:codigo/ficha', autenticar, async (req, res) => {
    const codigo = Number(req.params.codigo);
    if (!Number.isInteger(codigo)) return res.status(400).json({ sucesso: false, mensagem: 'Código de cliente inválido' });
    try {
        const [cli, emb, com] = await Promise.all([
            pool.query(`
                SELECT "Codigo" AS codigo, "Cliente_Nome" AS nome, "Cliente_CPF" AS cpf,
                       "Cliente_Telefone_Celular" AS celular, "Outros_Email" AS email,
                       "Cliente_Endereço" AS endereco, "Cliente_Bairro_Descrição" AS bairro,
                       "Cliente_Cidade" AS cidade, "Cliente_UF" AS uf, "Cliente_CEP" AS cep,
                       "Conjuge_Nome" AS conjuge,   -- usado como APELIDO do cliente
                       "Alerta_Emite_Carta" AS emite_cobranca, "Plano_Pgto" AS dias_antes, "Cliente_Observações" AS observacoes,
                       COALESCE("Alerta_Ativo", false) AS funcionario,   -- Alerta_Ativo = "é funcionário" (decisão do Ricardo, 30/11/2026)
                       to_char("Cliente_Data_Cadastro", 'YYYY-MM-DD') AS cadastro
                FROM public."Cliente" WHERE "Codigo" = $1`, [codigo]),
            pool.query(`
                SELECT e."Num_PB" AS numero, ${NOME_EMB('e')} AS nome, e."Tipo_Embar" AS tipo,
                       CASE WHEN e."Cod_Cliente"::bigint = $1 THEN 'dono' ELSE 'autorizado' END AS vinculo
                FROM public."P_BOAT_1_Embarcacao" e
                WHERE (e."Cod_Cliente"::bigint = $1
                   OR EXISTS (SELECT 1 FROM public."P_BOAT_4_Autorizados" aut
                              WHERE aut."Cod_Pessoa"::bigint = $1 AND aut."Cod_Embarcacao"::bigint = e."Num_PB"::bigint
                                AND aut."Dt_Desautorizacao" IS NULL AND aut."Dt_Cancelamento" IS NULL))
                  AND COALESCE(e."Plano_Contrato", '') <> 'Cancelado'   -- esconde embarcações com plano cancelado (pedido do Ricardo, 30/11/2026)
                ORDER BY (e."Cod_Cliente"::bigint = $1) DESC, e."Nome_Embar"`, [codigo]),
            pool.query(`
                SELECT count(DISTINCT "Cod_Comanda") AS abertas, COALESCE(sum("Preco_Total"), 0) AS saldo,
                       to_char(max("Data_Lancamento"), 'YYYY-MM-DD') AS ultimo
                FROM public."P_BOAT_z_12_Comandas" WHERE "Cliente_Cod" = $1`, [codigo]),
        ]);
        if (!cli.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Cliente não encontrado' });
        const c = com.rows[0];
        res.json({
            sucesso: true,
            cliente: cli.rows[0],
            embarcacoes: emb.rows.map((e) => ({ ...e, numero: Number(e.numero) })),
            comandas: { abertas: Number(c.abertas), saldo: Number(c.saldo), ultimo: c.ultimo },
        });
    } catch (error) {
        console.error('Erro ao carregar ficha do cliente:', error);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar o cliente' });
    }
});

// ============================================================
// CONTAS A RECEBER — RESUMO SÓ PARA VISUALIZAR (janela "Clientes" do Operacional) — V.2611301930
// GET /api/clientes/:codigo/contas-resumo
// Totais + vencidas (todas, até 300) + próximas a vencer (24) + últimas pagas (24).
// Só leitura: nada de Asaas, nada de alteração.
// ============================================================
router.get('/:codigo/contas-resumo', autenticar, async (req, res) => {
    const codigo = Number(req.params.codigo);
    if (!Number.isInteger(codigo)) return res.status(400).json({ sucesso: false, mensagem: 'Código de cliente inválido' });
    const CAMPOS = `"Codigo" AS codigo, "Descrição" AS descricao, "Valor" AS valor, "Total" AS pago,
                    to_char("Data_Vencimento", 'YYYY-MM-DD') AS vencimento, to_char("Data_Pagamento", 'YYYY-MM-DD') AS pagamento,
                    CASE WHEN "agendamento_obs" ILIKE 'http%' THEN "agendamento_obs" END AS link`;
    const LIMITE = 24;
    try {
        const [tot, venc, prox, pagas] = await Promise.all([
            pool.query(`
                SELECT count(*) FILTER (WHERE "Data_Pagamento" IS NULL AND "Data_Vencimento"::date < CURRENT_DATE) AS n_vencidas,
                       COALESCE(sum("Valor") FILTER (WHERE "Data_Pagamento" IS NULL AND "Data_Vencimento"::date < CURRENT_DATE), 0) AS v_vencidas,
                       count(*) FILTER (WHERE "Data_Pagamento" IS NULL AND "Data_Vencimento"::date >= CURRENT_DATE) AS n_proximas,
                       COALESCE(sum("Valor") FILTER (WHERE "Data_Pagamento" IS NULL AND "Data_Vencimento"::date >= CURRENT_DATE), 0) AS v_proximas,
                       count(*) FILTER (WHERE "Data_Pagamento" IS NOT NULL) AS n_pagas
                FROM public."Contas_Receber" WHERE "Código_Cliente" = $1`, [codigo]),
            pool.query(`SELECT ${CAMPOS} FROM public."Contas_Receber"
                        WHERE "Código_Cliente" = $1 AND "Data_Pagamento" IS NULL AND "Data_Vencimento"::date < CURRENT_DATE
                        ORDER BY "Data_Vencimento", "Codigo" LIMIT 300`, [codigo]),
            pool.query(`SELECT ${CAMPOS} FROM public."Contas_Receber"
                        WHERE "Código_Cliente" = $1 AND "Data_Pagamento" IS NULL AND "Data_Vencimento"::date >= CURRENT_DATE
                        ORDER BY "Data_Vencimento", "Codigo" LIMIT ${LIMITE}`, [codigo]),
            pool.query(`SELECT ${CAMPOS} FROM public."Contas_Receber"
                        WHERE "Código_Cliente" = $1 AND "Data_Pagamento" IS NOT NULL
                        ORDER BY "Data_Pagamento" DESC, "Codigo" DESC LIMIT ${LIMITE}`, [codigo]),
        ]);
        const t = tot.rows[0];
        const linha = (r) => ({ ...r, codigo: Number(r.codigo), valor: Number(r.valor), pago: r.pago === null ? null : Number(r.pago) });
        res.json({
            sucesso: true,
            resumo: {
                vencidas: { qtd: Number(t.n_vencidas), valor: Number(t.v_vencidas) },
                proximas: { qtd: Number(t.n_proximas), valor: Number(t.v_proximas) },
                pagas: { qtd: Number(t.n_pagas) },
            },
            vencidas: venc.rows.map(linha),
            proximas: prox.rows.map(linha),
            pagas: pagas.rows.map(linha),
        });
    } catch (error) {
        console.error('Erro ao carregar contas do cliente:', error);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar as contas' });
    }
});

// ============================================================
// BUSCAR CLIENTE POR CÓDIGO
// GET /api/clientes/:codigo
// ============================================================
router.get('/:codigo', autenticar, async (req, res) => {
    try {
        const { codigo } = req.params;

        const result = await pool.query(`
            SELECT *
            FROM public."Cliente"
            WHERE "Codigo" = $1
        `, [codigo]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Cliente não encontrado'
            });
        }

        res.json({
            sucesso: true,
            cliente: result.rows[0]
        });

    } catch (error) {
        console.error('Erro ao buscar cliente:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar cliente',
            erro: error.message
        });
    }
});

// ============================================================
// LISTAR TODOS OS CLIENTES (COM PAGINAÇÃO)
// GET /api/clientes?page=1&limit=50
// ============================================================
router.get('/', autenticar, async (req, res) => {
    try {
        const page = parseInt(req.query.page) || 1;
        const limit = parseInt(req.query.limit) || 50;
        const offset = (page - 1) * limit;

        const result = await pool.query(`
            SELECT
                "Codigo",
                "Cliente_Nome",
                "Cliente_CPF",
                "Cliente_Telefone_Celular",
                "Cliente_e_mail",
                "Cliente_Cidade",
                "Cliente_UF"
            FROM public."Cliente"
            ORDER BY "Cliente_Nome"
            LIMIT $1 OFFSET $2
        `, [limit, offset]);

        const countResult = await pool.query(`
            SELECT COUNT(*) as total
            FROM public."Cliente"
        `);

        const total = parseInt(countResult.rows[0].total);
        const totalPages = Math.ceil(total / limit);

        res.json({
            sucesso: true,
            clientes: result.rows,
            paginacao: {
                page,
                limit,
                total,
                totalPages
            }
        });

    } catch (error) {
        console.error('Erro ao listar clientes:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao listar clientes',
            erro: error.message
        });
    }
});

// ============================================================
// CRIAR NOVO CLIENTE
// POST /api/clientes
// ============================================================
router.post('/', autenticar, async (req, res) => {
    try {
        const {
            nome,
            cpf,
            email,
            telefone,
            celular,
            endereco,
            bairro,
            cidade,
            uf,
            cep,
            observacoes
        } = req.body;

        // TODO: Implementar validações
        // TODO: Implementar geração automática de código

        res.status(501).json({
            sucesso: false,
            mensagem: 'Funcionalidade em desenvolvimento'
        });

    } catch (error) {
        console.error('Erro ao criar cliente:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao criar cliente',
            erro: error.message
        });
    }
});

// ============================================================
// ATUALIZAR CLIENTE
// PUT /api/clientes/:codigo
// ============================================================
router.put('/:codigo', autenticar, async (req, res) => {
    try {
        const { codigo } = req.params;

        // TODO: Implementar atualização

        res.status(501).json({
            sucesso: false,
            mensagem: 'Funcionalidade em desenvolvimento'
        });

    } catch (error) {
        console.error('Erro ao atualizar cliente:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao atualizar cliente',
            erro: error.message
        });
    }
});

// ============================================================
// BUSCAR CONTAS A RECEBER DO CLIENTE COM FILTROS
// GET /api/clientes/:codigo/contas?status=vencidas&dataDe=...&dataAte=...
// ============================================================
router.get('/:codigo/contas', autenticar, async (req, res) => {
    try {
        const { codigo } = req.params;
        const { status, dataDe, dataAte } = req.query;

        let whereConditions = ['"Código_Cliente" = $1'];
        let params = [codigo];
        let paramIndex = 2;

        // Filtro por status
        if (status === 'vencidas') {
            // Vencidas: vencimento < hoje E sem pagamento
            whereConditions.push('"Data_Vencimento" < CURRENT_DATE');
            whereConditions.push('"Data_Pagamento" IS NULL');
        } else if (status === 'abertas') {
            // Abertas: sem pagamento
            whereConditions.push('"Data_Pagamento" IS NULL');
        } else if (status === 'quitadas') {
            // Quitadas: com pagamento (inclui as canceladas — a coluna "Pago" distingue)
            whereConditions.push('"Data_Pagamento" IS NOT NULL');
        } else if (status === 'canceladas') {
            // Canceladas (baixa administrativa): a baixa usa os MESMOS campos do pagamento
            // — Data_Pagamento preenchida — mas sem dinheiro de verdade: Total nulo, zero
            // ou com centavos simbólicos. Não existe coluna que marque a baixa, então o
            // valor de Total é o único critério, o mesmo RC_MIN_PAGO = 1 de public/js/clientes.js.
            whereConditions.push('"Data_Pagamento" IS NOT NULL');
            whereConditions.push('COALESCE("Total", 0) <= 1');
        }
        // 'todas' não adiciona filtro

        // Filtro por data inicial
        if (dataDe) {
            whereConditions.push(`"Data_Vencimento" >= $${paramIndex}`);
            params.push(dataDe);
            paramIndex++;
        }

        // Filtro por data final
        if (dataAte) {
            whereConditions.push(`"Data_Vencimento" <= $${paramIndex}`);
            params.push(dataAte);
            paramIndex++;
        }

        const result = await pool.query(`
            SELECT
                "Codigo",
                "Descrição" as descricao,
                "Valor" as valor,
                "Data_Vencimento" as data_vencimento,
                "Data_Pagamento" as data_pagamento,
                "agendamento_obs" as link_asaas,
                "Total" as pago
            FROM public."Contas_Receber"
            WHERE ${whereConditions.join(' AND ')}
            ORDER BY "Data_Vencimento", "Codigo"
        `, params);

        res.json({
            sucesso: true,
            contas: result.rows,
            total: result.rows.length
        });

    } catch (error) {
        console.error('Erro ao buscar contas:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar contas',
            erro: error.message
        });
    }
});

// ============================================================
// BUSCAR DETALHES COMPLETOS DE UMA CONTA
// GET /api/clientes/:codigo/contas/:codigoConta/detalhes
// ============================================================
router.get('/:codigo/contas/:codigoConta/detalhes', autenticar, async (req, res) => {
    try {
        const { codigoConta } = req.params;

        const result = await pool.query(`
            SELECT
                cr.*,
                c."Cliente_Nome",
                c."Cliente_CPF",
                c."Cliente_Telefone_Celular"
            FROM public."Contas_Receber" cr
            LEFT JOIN public."Cliente" c ON cr."Código_Cliente" = c."Codigo"
            WHERE cr."Codigo" = $1
        `, [codigoConta]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Conta não encontrada'
            });
        }

        res.json({
            sucesso: true,
            conta: result.rows[0]
        });

    } catch (error) {
        console.error('Erro ao buscar detalhes:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar detalhes',
            erro: error.message
        });
    }
});

// ============================================================
// SINCRONIZAR CONTA COM ASAAS
// GET /api/clientes/:codigo/contas/:codigoConta/asaas
// ============================================================
router.get('/:codigo/contas/:codigoConta/asaas', autenticar, async (req, res) => {
    try {
        const { codigoConta } = req.params;

        // 1. Buscar conta no banco
        console.log('🔍 PASSO 1: Buscar conta', codigoConta);
        const contaResult = await pool.query(`
            SELECT
                "Codigo",
                "Portador",
                "agendamento_obs",
                "Centro_Custo"
            FROM public."Contas_Receber"
            WHERE "Codigo" = $1
        `, [codigoConta]);

        if (contaResult.rows.length === 0) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Conta não encontrada'
            });
        }

        const conta = contaResult.rows[0];
        const paymentId = conta.Portador; // ID do pagamento está no campo Portador
        const linkAsaas = conta.agendamento_obs;

        console.log('✅ CONTA:', {
            Codigo: conta.Codigo,
            Portador: conta.Portador,
            Centro_Custo: conta.Centro_Custo,
            Link: conta.agendamento_obs
        });

        if (!paymentId || !paymentId.startsWith('pay_')) {
            console.log('❌ PAYMENT ID INVÁLIDO:', paymentId);
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Conta sem integração Asaas ou ID inválido',
                debug: {
                    paymentId,
                    link: linkAsaas
                }
            });
        }

        console.log('✅ Payment ID válido:', paymentId);

        // 3. Buscar API Key do Centro de Custo
        console.log('🔍 PASSO 2: Buscar API Key para Centro Custo:', conta.Centro_Custo);
        const apiKeyResult = await pool.query(`
            SELECT "Codigo", "Codigo_Texto", "Descrição", "API_Key"
            FROM public."Centros_Custos"
            WHERE CAST("Codigo_Texto" AS TEXT) = CAST($1 AS TEXT)
        `, [conta.Centro_Custo]);

        if (apiKeyResult.rows.length === 0 || !apiKeyResult.rows[0].API_Key) {
            console.log('❌ API KEY NÃO ENCONTRADA para Centro Custo:', conta.Centro_Custo);
            return res.status(400).json({
                sucesso: false,
                mensagem: 'API Key do Asaas não encontrada para este Centro de Custo',
                debug: {
                    centroCusto: conta.Centro_Custo
                }
            });
        }

        const apiKey = apiKeyResult.rows[0].API_Key;
        console.log('✅ API KEY ENCONTRADA:', {
            Codigo: apiKeyResult.rows[0].Codigo,
            Empresa: apiKeyResult.rows[0].Descrição,
            API_Key: apiKey.substring(0, 20) + '...'
        });

        // 4. Determinar URL da API (produção ou sandbox)
        const isProduction = linkAsaas && linkAsaas.includes('www.asaas.com');
        const apiUrl = isProduction
            ? `https://www.asaas.com/api/v3/payments/${paymentId}`
            : `https://sandbox.asaas.com/api/v3/payments/${paymentId}`;

        console.log('🔍 PASSO 3: Chamar API Asaas');
        console.log('   Ambiente:', isProduction ? 'PRODUÇÃO' : 'SANDBOX');
        console.log('   URL:', apiUrl);

        // 5. Buscar dados no Asaas
        const asaasResponse = await fetch(apiUrl, {
            headers: {
                'access_token': apiKey,
                'Content-Type': 'application/json'
            }
        });

        if (!asaasResponse.ok) {
            const errorData = await asaasResponse.text();
            console.log('❌ ERRO API ASAAS:', asaasResponse.status, errorData);
            return res.status(500).json({
                sucesso: false,
                mensagem: 'Erro ao consultar Asaas',
                statusCode: asaasResponse.status,
                erro: errorData
            });
        }

        const asaasData = await asaasResponse.json();
        console.log('✅ DADOS ASAAS RECEBIDOS:', {
            id: asaasData.id,
            externalReference: asaasData.externalReference,
            status: asaasData.status,
            value: asaasData.value
        });

        // 🔍 VALIDAÇÃO: Comparar externalReference com Codigo da conta
        console.log('📋 VALIDAÇÃO DE CRUZAMENTO:');
        console.log('   Conta solicitada (Codigo):', codigoConta);
        console.log('   External Reference (Asaas):', asaasData.externalReference);
        console.log('   ✅ Bateu?', asaasData.externalReference == codigoConta);

        if (asaasData.externalReference != codigoConta) {
            console.warn('⚠️⚠️⚠️ ALERTA: DADOS DE OUTRA CONTA! ⚠️⚠️⚠️');
            console.warn('   Payment ID usado:', paymentId);
            console.warn('   Conta esperada:', codigoConta);
            console.warn('   Conta do Asaas:', asaasData.externalReference);
        }

        // 6. Retornar dados combinados
        res.json({
            sucesso: true,
            asaas: asaasData,
            ambiente: isProduction ? 'PRODUÇÃO' : 'SANDBOX',
            ultimaSincronizacao: new Date().toISOString()
        });

    } catch (error) {
        console.error('❌ ERRO FATAL:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao sincronizar com Asaas',
            erro: error.message,
            stack: error.stack
        });
    }
});

// ============================================================
// ADICIONAR OBSERVAÇÃO AO CLIENTE
// POST /api/clientes/:codigo/observacoes
// ============================================================
router.post('/:codigo/observacoes', autenticar, async (req, res) => {
    try {
        const { codigo } = req.params;
        const { observacao } = req.body;

        if (!observacao || !observacao.trim()) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Observação não pode estar vazia'
            });
        }

        // Buscar cliente
        const clienteResult = await pool.query(`
            SELECT "Codigo", "Cliente_Obs"
            FROM public."Cliente"
            WHERE "Codigo" = $1
        `, [codigo]);

        if (clienteResult.rows.length === 0) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Cliente não encontrado'
            });
        }

        const cliente = clienteResult.rows[0];
        const obsAtuais = cliente.Cliente_Obs || '';

        // Formatar nova observação com data, hora e usuário
        const agora = new Date();
        const dataHora = agora.toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });

        const usuarioNome = req.usuario?.nome || 'Sistema';

        // Construir nova entrada de observação
        const novaEntrada = `[${dataHora} - ${usuarioNome}]\n${observacao.trim()}`;

        // Adicionar no topo (nova observação primeiro)
        const observacoesAtualizadas = obsAtuais.trim()
            ? `${novaEntrada}\n\n${obsAtuais}`
            : novaEntrada;

        // Atualizar no banco
        await pool.query(`
            UPDATE public."Cliente"
            SET "Cliente_Obs" = $1
            WHERE "Codigo" = $2
        `, [observacoesAtualizadas, codigo]);

        res.json({
            sucesso: true,
            mensagem: 'Observação adicionada com sucesso',
            observacoes: observacoesAtualizadas
        });

    } catch (error) {
        console.error('Erro ao adicionar observação:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao adicionar observação',
            erro: error.message
        });
    }
});

export default router;

// V.2610300002
