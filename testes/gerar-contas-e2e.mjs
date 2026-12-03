// ============================================================
// TESTE DE PONTA A PONTA — GERAR CONTAS PELA WEB — V.2612031600
//
// Sobe o servidor numa porta própria, entra com um usuário admin,
// exercita as rotas e GRAVA UM LOTE DE VERDADE no banco configurado
// no .env (hoje: produção). Ao final apaga o que criou.
//
// Rodar:
//   node testes/gerar-contas-e2e.mjs
//   node testes/gerar-contas-e2e.mjs --manter           (deixa o lote gravado para você ver na tela)
//   node testes/gerar-contas-e2e.mjs --cliente 4253 --empresa 8 --parcelas 6
//   node testes/gerar-contas-e2e.mjs --apagar-lote 59260   (apaga um lote deixado por --manter)
//
// Padrão: cliente 3327 (JOSE DINIZ NOVELLO), empresa 2 (NÃO CONTABILIZÁVEL),
// 3 parcelas de R$ 1,00 — de propósito, para não sujar receita de empresa real.
// Nunca apaga conta com pagamento ou com cobrança no Asaas.
// ============================================================

import { spawn } from 'node:child_process';
import dotenv from 'dotenv';
import pg from 'pg';
import { gerarToken } from '../config/jwt.js';

dotenv.config();

// ---------- argumentos
const arg = (nome, padrao) => {
    const i = process.argv.indexOf(`--${nome}`);
    return i > -1 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : padrao;
};
const tem = (nome) => process.argv.includes(`--${nome}`);

const CLIENTE = Number(arg('cliente', 3327));
const EMPRESA = Number(arg('empresa', 2));
const PARCELAS = Number(arg('parcelas', 3));
const PORTA = Number(arg('porta', 3099));
const MANTER = tem('manter');
const APAGAR_LOTE = arg('apagar-lote', null);

const pool = new pg.Pool({
    host: process.env.DB_HOST, port: process.env.DB_PORT, database: process.env.DB_NAME,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, ssl: { rejectUnauthorized: false },
});

let falhas = 0;
const ok = (nome, cond, extra = '') => {
    console.log((cond ? '  OK   ' : 'FALHA  ') + nome + (cond ? '' : `  >> ${extra}`));
    if (!cond) falhas++;
};
const moeda = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2 });

// ---------- apagar um lote (modo avulso)
async function apagarLote(lote) {
    const r = await pool.query(`
        DELETE FROM public."Contas_Receber"
        WHERE "Observações" LIKE $1 AND "Portador" IS NULL AND "Data_Pagamento" IS NULL
        RETURNING "Codigo"`, [`%Lote_${lote}%`]);
    console.log(`Lote ${lote}: ${r.rowCount} parcela(s) apagada(s)${r.rowCount ? ' — ' + r.rows.map((x) => x.Codigo).join(', ') : ''}`);
    const sobrou = await pool.query(`SELECT "Codigo" FROM public."Contas_Receber" WHERE "Observações" LIKE $1`, [`%Lote_${lote}%`]);
    if (sobrou.rows.length) console.log('⚠️ ficaram (têm pagamento ou Asaas):', sobrou.rows.map((x) => x.Codigo).join(', '));
}

if (APAGAR_LOTE) {
    await apagarLote(APAGAR_LOTE);
    await pool.end();
    process.exit(0);
}

// ---------- sobe o servidor
console.log('============================================================');
console.log(` TESTE PONTA A PONTA — porta ${PORTA} — banco ${process.env.DB_NAME}`);
console.log(` cliente ${CLIENTE} · empresa ${EMPRESA} · ${PARCELAS} parcela(s) de R$ 1,00`);
console.log('============================================================\n');

const servidor = spawn(process.execPath, ['server.js'], {
    env: { ...process.env, PORT: String(PORTA) },
    cwd: new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'),
    stdio: ['ignore', 'pipe', 'pipe'],
});
let logServidor = '';
servidor.stdout.on('data', (d) => { logServidor += d; });
servidor.stderr.on('data', (d) => { logServidor += d; });

const URL_BASE = `http://localhost:${PORTA}`;
async function esperarServidor() {
    for (let i = 0; i < 40; i++) {
        try {
            const r = await fetch(`${URL_BASE}/login.html`);
            if (r.ok) return true;
        } catch { /* ainda subindo */ }
        await new Promise((r) => setTimeout(r, 400));
    }
    return false;
}

// ---------- token de um admin existente (não cria nem altera usuário)
async function token() {
    const r = await pool.query(`
        SELECT id_usuario, nome, email, nivel_acesso, id_grupo, id_empresa
        FROM public.mae_usuario
        WHERE ativo = true AND nivel_acesso IN ('SUPER_ADMIN', 'MASTER_GRUPO')
        ORDER BY id_usuario LIMIT 1`);
    if (!r.rows.length) throw new Error('nenhum usuário admin ativo');
    const u = r.rows[0];
    console.log(`entrando como: ${u.nome} (${u.nivel_acesso})\n`);
    return gerarToken({ id_usuario: u.id_usuario, nome: u.nome, email: u.email, nivel_acesso: u.nivel_acesso, id_grupo: u.id_grupo, id_empresa: u.id_empresa });
}

let TK = '';
const api = async (caminho, corpo) => {
    const r = await fetch(URL_BASE + caminho, {
        method: corpo ? 'POST' : 'GET',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TK}` },
        body: corpo ? JSON.stringify(corpo) : undefined,
    });
    return { status: r.status, dados: await r.json() };
};

const hoje = new Date();
const daquiAMeses = (n) => {
    const d = new Date(Date.UTC(hoje.getUTCFullYear(), hoje.getUTCMonth() + n, 10));
    return d.toISOString().slice(0, 10);
};

let loteCriado = null;

try {
    if (!(await esperarServidor())) throw new Error('o servidor não subiu:\n' + logServidor);
    TK = await token();

    // ---------- 1. opções
    console.log('1) OPÇÕES — empresa escolhida → centro de custo gravado');
    const op = await api('/api/contas/gerar/opcoes');
    ok('responde', op.dados.sucesso === true, JSON.stringify(op.dados).slice(0, 200));
    const mapa = Object.fromEntries(op.dados.empresas.map((e) => [e.codigo, e.centro_custo]));
    op.dados.empresas.forEach((e) => console.log(`       ${e.codigo} ${e.descricao} → CC ${e.centro_custo} (${e.centro_custo_nome})`));
    ok('mapa confere com o combinado', JSON.stringify(mapa) === JSON.stringify({ 1: '9', 2: '9', 3: '9', 4: '9', 5: '9', 6: '6', 7: '6', 8: '8', 9: '9' }), JSON.stringify(mapa));
    ok('não oferece o "-TODAS"', !op.dados.empresas.some((e) => e.codigo === 0));

    // ---------- 2. prévia (exemplo C, o do reajuste silencioso)
    console.log('\n2) PRÉVIA — exemplo C (1º reajuste antes da 1ª parcela)');
    const c = await api('/api/contas/gerar-previa', {
        codigoCliente: CLIENTE, empresa: EMPRESA, descricao: 'Exemplo C',
        valorBase: '1.000,00', qtdParcelas: 12, dataPrimeira: '2027-06-10',
        periodoUnidade: 'meses', periodoPasso: 1,
        percentual: '7', reajusteMeses: 6, dataBase: '2026-12-03', proximoReajuste: '2027-01-01',
    });
    ok('base 1.000,00', c.dados.base === 1000, c.dados.base);
    ok('1ª parcela 1.070,00', c.dados.parcelas[0].valor === 1070, c.dados.parcelas[0].valor);
    ok('total 14.064,60', c.dados.total === 14064.6, c.dados.total);
    ok('avisa o reajuste silencioso', (c.dados.avisos || []).some((a) => a.includes('já chega reajustada')));
    console.log('       linha do tempo:');
    c.dados.linhaTempo.forEach((l) => console.log(`         ${l.dataBR}  ${l.tipo === 'base' ? 'data-base' : l.ordem + 'º reajuste'}  R$ ${moeda(l.valor)}${l.antesDaPrimeira ? '   ⬅ antes da 1ª parcela' : ''}`));

    // ---------- 3. prévia pelo total
    console.log('\n3) PRÉVIA — informando o TOTAL (12.000 em 12x, 7% a cada 6 meses)');
    const t = await api('/api/contas/gerar-previa', {
        codigoCliente: CLIENTE, empresa: EMPRESA, descricao: 'Pelo total', modoValor: 'total',
        valorTotal: '12.000,00', qtdParcelas: 12, dataPrimeira: '2026-12-10',
        periodoUnidade: 'meses', periodoPasso: 1,
        percentual: 7, reajusteMeses: 6, dataBase: '2026-12-03', proximoReajuste: '2027-06-03',
    });
    ok('base deduzida 966,18', t.dados.base === 966.18, t.dados.base);
    ok('total exato 12.000,00', t.dados.total === 12000, t.dados.total);
    ok('sobra de centavos na última', t.dados.parcelas[11].valor === 1033.87, t.dados.parcelas[11].valor);

    // ---------- 4. recusas
    console.log('\n4) RECUSAS');
    const casos = [
        ['descrição vazia', { codigoCliente: CLIENTE, empresa: EMPRESA, descricao: '', valorBase: 1, qtdParcelas: 2, dataPrimeira: daquiAMeses(1) }, 400],
        ['empresa 0 (-TODAS)', { codigoCliente: CLIENTE, empresa: 0, descricao: 'x', valorBase: 1, qtdParcelas: 2, dataPrimeira: daquiAMeses(1) }, 400],
        ['cliente inexistente', { codigoCliente: 999999, empresa: EMPRESA, descricao: 'x', valorBase: 1, qtdParcelas: 2, dataPrimeira: daquiAMeses(1) }, 404],
        ['500 parcelas', { codigoCliente: CLIENTE, empresa: EMPRESA, descricao: 'x', valorBase: 1, qtdParcelas: 500, dataPrimeira: daquiAMeses(1) }, 400],
        ['data 31/02', { codigoCliente: CLIENTE, empresa: EMPRESA, descricao: 'x', valorBase: 1, qtdParcelas: 2, dataPrimeira: '2027-02-31' }, 400],
        ['reajuste sem data-base', { codigoCliente: CLIENTE, empresa: EMPRESA, descricao: 'x', valorBase: 1, qtdParcelas: 2, dataPrimeira: daquiAMeses(1), percentual: 7, reajusteMeses: 6, dataBase: '', proximoReajuste: '' }, 400],
    ];
    for (const [nome, corpo, esperado] of casos) {
        const r = await api('/api/contas/gerar', corpo);
        ok(`${nome} → ${esperado}`, r.status === esperado, `veio ${r.status}: ${r.dados.mensagem}`);
        if (r.status === esperado) console.log(`         "${r.dados.mensagem}"`);
    }

    // ---------- 5. GRAVAÇÃO DE VERDADE
    const marca = `TESTE E2E ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}`;
    console.log(`\n5) GRAVAÇÃO REAL — ${PARCELAS} parcela(s) de R$ 1,00 no cliente ${CLIENTE}`);
    const lote = {
        codigoCliente: CLIENTE, empresa: EMPRESA, descricao: marca,
        valorBase: '1,00', qtdParcelas: PARCELAS, dataPrimeira: daquiAMeses(1),
        periodoUnidade: 'meses', periodoPasso: 1,
        percentual: '10', reajusteMeses: 1, dataBase: daquiAMeses(0), proximoReajuste: daquiAMeses(1),
        observacao: 'gravado pelo teste automático',
    };
    const g = await api('/api/contas/gerar', lote);
    ok('gravou', g.dados.sucesso === true, `${g.status}: ${g.dados.mensagem}`);
    if (g.dados.sucesso) {
        loteCriado = g.dados.lote;
        console.log(`       lote ${g.dados.lote} · códigos ${g.dados.codigoInicial} a ${g.dados.codigoFinal} · total R$ ${moeda(g.dados.total)}`);

        const linhas = await pool.query(`
            SELECT "Codigo", "Empresa", "Centro_Custo", "Descrição", "CPF_CNPJ_CR", "Documento",
                   to_char("Data_Conta",'DD/MM/YYYY') dt_conta, to_char("Data_Vencimento",'DD/MM/YYYY') venc, "Valor"
            FROM public."Contas_Receber" WHERE "Codigo" = ANY($1) ORDER BY "Codigo"`, [g.dados.codigos]);
        console.table(linhas.rows);
        ok('gravou todas as parcelas', linhas.rows.length === PARCELAS, linhas.rows.length);
        ok('Empresa = a escolhida', linhas.rows.every((l) => l.Empresa === EMPRESA));
        ok('Centro_Custo = Centro_Custo_banco', linhas.rows.every((l) => l.Centro_Custo === mapa[EMPRESA]), `esperado ${mapa[EMPRESA]}`);
        ok('Documento = Codigo', linhas.rows.every((l) => l.Documento === String(l.Codigo)));
        ok('CPF/CNPJ preenchido', linhas.rows.every((l) => !!l.CPF_CNPJ_CR));
        ok('descrição numerada', linhas.rows[0].Descrição.startsWith(`01/${String(PARCELAS).padStart(2, '0')} - `), linhas.rows[0].Descrição);

        const obs = await pool.query(`SELECT "Observações" FROM public."Contas_Receber" WHERE "Codigo" = $1`, [g.dados.codigoInicial]);
        console.log('       --- Observações da 1ª parcela ---');
        console.log(obs.rows[0].Observações.split('\n').map((l) => '       ' + l).join('\n'));
        ok('rastro tem o lote', obs.rows[0].Observações.includes(`Lote_${g.dados.lote}`));
        ok('rastro tem a observação digitada', obs.rows[0].Observações.includes('gravado pelo teste automático'));

        // ---------- 6. duplicidade
        console.log('\n6) DUPLICIDADE — repetindo o mesmo lote');
        const d1 = await api('/api/contas/gerar', lote);
        ok('recusa com 409', d1.status === 409 && d1.dados.duplicado === true, `${d1.status}: ${d1.dados.mensagem}`);
        console.log(`       "${d1.dados.mensagem}"`);
        const d2 = await api('/api/contas/gerar', { ...lote, confirmarDuplicado: true });
        ok('grava quando confirmado', d2.dados.sucesso === true, d2.dados.mensagem);
        if (d2.dados.sucesso) {
            console.log(`       segundo lote ${d2.dados.lote} (será apagado junto)`);
            const r = await pool.query(`DELETE FROM public."Contas_Receber" WHERE "Codigo" = ANY($1) AND "Portador" IS NULL AND "Data_Pagamento" IS NULL`, [d2.dados.codigos]);
            console.log(`       segundo lote removido (${r.rowCount} linha(s))`);
        }
    }
} catch (e) {
    console.error('\n💥 ERRO NO TESTE:', e.message);
    falhas++;
} finally {
    // ---------- limpeza
    if (loteCriado && !MANTER) {
        console.log('\n7) LIMPEZA');
        await apagarLote(loteCriado);
    } else if (loteCriado) {
        console.log(`\n7) LOTE MANTIDO: ${loteCriado} — abra a ficha do cliente ${CLIENTE} para ver.`);
        console.log(`   Para apagar depois:  node testes/gerar-contas-e2e.mjs --apagar-lote ${loteCriado}`);
    }
    servidor.kill();
    await pool.end();
    console.log(falhas ? `\n>>> ${falhas} FALHA(S)` : '\n>>> TUDO CERTO');
    process.exit(falhas ? 1 : 0);
}

// V.2612031600
