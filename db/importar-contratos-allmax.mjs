// V.2612091143
// ============================================================
// IMPORTACAO DOS CONTRATOS DE COTA DA ALLMAX
// ============================================================
//
// FONTES, em ordem de confianca:
//   1. P_BOAT_4_Autorizados (Vlr_mensal > 1) -> QUEM tem QUAL cota e
//      por quanto. E a fonte de verdade da cota, por regra do Diniz.
//   2. VENDAS-COTAS\_IMPORTACAO-2026-12-09\_CONFERENCIA-IMPORTACAO.csv
//      -> o contrato em papel: data de assinatura, valor total, prazo.
//      Casado pelo CPF.
//
// O QUE GRAVA: um contrato por cota ocupada, com ate dois itens:
//   - CESSAO_USO_COTA  (valor total, regra FRACAO_PRAZO)
//   - ADMIN_COTA       (mensalidade, regra MENSAL)
//
// Tudo entra como status RASCUNHO e origem IMPORTADO, para conferencia.
// Desfazer:  DELETE FROM contrato WHERE origem = 'IMPORTADO';
// (contrato_item e fiscal_competencia caem por ON DELETE CASCADE)
//
// Uso:
//   node db/importar-contratos-allmax.mjs            -> so simula
//   node db/importar-contratos-allmax.mjs --gravar   -> grava
// ============================================================

import 'dotenv/config';
import pg from 'pg';
import { readFileSync } from 'node:fs';

const GRAVAR = process.argv.includes('--gravar');
const CSV = 'D:/OneDrive/SUMMER_DZ/ALLMAX/COMPARTILHADO/VENDAS-COTAS/_IMPORTACAO-2026-12-09/_CONFERENCIA-IMPORTACAO.csv';
const ID_EMPRESA_ALLMAX = 1;
const PRAZO_PADRAO = 60;   // meses, contrato padrao de cessao de cota

const so = (v) => String(v ?? '').replace(/\D/g, '');

// ---------- 1. o contrato em papel ----------
// ATENCAO: a coluna "valores" tem ponto-e-virgula DENTRO de aspas
// ("90000.00;60000.00;495.00"). split(';') cru desloca todas as colunas
// seguintes e o campo tipo nunca chega como COTA. Parser com aspas:
function campos(linha) {
    const out = [];
    let cur = '', aspas = false;
    for (const ch of linha) {
        if (ch === '"') aspas = !aspas;
        else if (ch === ';' && !aspas) { out.push(cur); cur = ''; }
        else cur += ch;
    }
    out.push(cur);
    return out.map((c) => c.trim());
}

function lerCsv() {
    const linhas = readFileSync(CSV, 'utf8').split(/\r?\n/).filter((l) => l.trim());
    const cab = campos(linhas[0].replace(/^\uFEFF/, ''));
    return linhas.slice(1).map((l) => {
        const c = campos(l);
        return Object.fromEntries(cab.map((k, i) => [k, c[i] ?? '']));
    });
}

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

// ---------- 2. quem ocupa cada cota, hoje ----------
const ocupacao = (await pool.query(`
    SELECT c.id_cota, c.num_pb, c.letra, c.codigo, c.vlr_mensal,
           a."Cod_Pessoa"              AS codigo_cliente,
           a."Gropo_letra"             AS codigo_orig,
           a."Dt_Autorizacao"::date    AS dt_autorizacao,
           a."Dt_1a"::date             AS dt_primeira,
           cl."Cliente_Nome"           AS nome,
           regexp_replace(COALESCE(cl."Cliente_CPF",''), '[^0-9]', '', 'g') AS cpf
      FROM cota c
      JOIN "P_BOAT_4_Autorizados" a
        ON a."Cod_Embarcacao" = c.num_pb
       AND upper(left(trim(a."Gropo_letra"), 1)) = c.letra
       AND a."Vlr_mensal" > 1
       AND a."Dt_Desautorizacao" IS NULL
       AND a."Dt_Cancelamento"   IS NULL
      LEFT JOIN "Cliente" cl ON cl."Codigo" = a."Cod_Pessoa"
     ORDER BY c.num_pb, c.letra`)).rows;

const naturezas = Object.fromEntries(
    (await pool.query(`SELECT id_natureza, codigo FROM fiscal_natureza`)).rows
        .map((n) => [n.codigo, n.id_natureza]));

// ARMADILHA: a coluna "prazo" do CSV e ambigua. Nos contratos de 2025 ela
// traz o prazo da CESSAO ("5 anos"); nos de 2026, o prazo de PAGAMENTO do
// saldo ("6 meses"). Gravar 6 faria a nota sair 1/6 em vez de 1/60 - erro
// fiscal de 10x. Por isso so aceito o prazo do papel quando ele vem em ANOS;
// no resto fica o padrao de 60 e o texto original vai para a observacao.
function lerPrazo(txt) {
    const s = String(txt ?? '').toLowerCase();
    const m = s.match(/([0-9]+)/);
    if (m && s.includes('ano')) return Number(m[1]) * 12;
    return PRAZO_PADRAO;
}

// ARMADILHA 2: algumas pastas guardam o contrato de OUTRA pessoa (a do
// Ulisses/576 tem o docx do Diogo), e dai o valor extraido nao e dele.
// Se o nome do arquivo tem nome de pessoa e nenhuma palavra bate com o
// cliente da pasta, o valor entra como nulo para conferencia manual.
const GENERICO = new Set(['contrato', 'termo', 'de', 'cessao', 'cessão', 'direitos', 'e',
    'obrigacoes', 'obrigações', 'zath', 'jet', 'moto', 'aquatica', 'aquática', 'cota',
    'docx', 'pdf', 'ok', 'focker', 'allmax', 'da', 'do', 'das', 'dos', 'em', 'para']);

const palavras = (s) => String(s ?? '').toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .split(/[^a-z]+/).filter((w) => w.length >= 3 && !GENERICO.has(w));

function docxDeOutro(docx, cliente) {
    const noArquivo = palavras(docx);
    const doCliente = new Set(palavras(cliente));
    if (noArquivo.length < 2) return false;            // nome de arquivo generico
    return !noArquivo.some((w) => doCliente.has(w));   // nenhuma palavra em comum
}

const papel = lerCsv().filter((p) => p.tipo === 'COTA' && so(p.cpf));
// mais recente primeiro: o contrato vigente ganha do antigo
papel.sort((a, b) => String(b.data_contrato || b.data_pasta).localeCompare(
                     String(a.data_contrato || a.data_pasta)));

function acharPapel(cpf, numPb) {
    return papel.find((p) => so(p.cpf) === cpf && String(p.num_pb) === String(numPb))
        || papel.find((p) => so(p.cpf) === cpf) || null;
}

// ---------- 3. casar ----------
const prontos = [], semPapel = [];
for (const o of ocupacao) {
    const p = o.cpf ? acharPapel(o.cpf, o.num_pb) : null;
    const suspeito = p ? docxDeOutro(p.docx, p.cliente_pasta) : false;
    const reg = {
        ...o,
        data_assinatura: suspeito ? null : (p?.data_contrato || p?.data_pasta || null),
        // valor nulo quando o papel e de outra pessoa: nao chuto valor de cota
        valor_total: !p || suspeito || !p.valor_maximo ? null : Number(p.valor_maximo),
        pasta: p?.pasta || null,
        docx: p?.docx || null,
        suspeito,
        pb_divergente: p && String(p.num_pb) !== String(o.num_pb) ? p.num_pb : null,
        prazo: lerPrazo(p?.prazo),
        prazo_papel: p?.prazo || null,
        // a fruicao comeca na 1a cobranca registrada, senao na autorizacao
        inicio_fruicao: o.dt_primeira || o.dt_autorizacao,
    };
    (p ? prontos : semPapel).push(reg);
}

const todos = [...prontos, ...semPapel];

// Valor atipico: o extrator pega o MAIOR numero do documento, e as vezes
// esse numero e uma soma (Alberto 324.000 = 165.000 + 159.000). O documento
// e da pessoa certa, entao o valor fica gravado - mas sinalizado, e o
// contrato nasce RASCUNHO/nao-conferido, de modo que nada e emitido antes.
function mediana(v) {
    const s = v.slice().sort((a, b) => a - b);
    if (!s.length) return 0;
    const m = Math.floor(s.length / 2);
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
// Agrupado por TIPO de ativo, nao por embarcacao: a cota do JET (45 mil,
// mensal 199) nao se compara com a da ZATH (110 mil, mensal 550), mas as
// tres ZATH sao o mesmo produto. Por PB a amostra fica com 4 valores e os
// proprios outliers puxam a mediana - foi o que escondeu os 324k e os 390k.
const tipo = (r) => (Number(r.vlr_mensal) >= 400 ? 'ZATH' : 'JET');
const medPorTipo = {};
for (const t of new Set(todos.map(tipo))) {
    medPorTipo[t] = mediana(todos.filter((r) => tipo(r) === t && r.valor_total > 0)
        .map((r) => r.valor_total));
}
for (const r of todos) {
    const med = medPorTipo[tipo(r)] || 0;
    r.valor_atipico = r.valor_total > 0 && med > 0
        && (r.valor_total > med * 2 || r.valor_total < med * 0.4) ? med : null;
}
console.log(`cotas ocupadas ............... ${ocupacao.length}`);
console.log(`com contrato em papel ........ ${prontos.length}`);
console.log(`SEM contrato em papel ........ ${semPapel.length}`);
console.log(`papel de outra pessoa ........ ${todos.filter((r) => r.suspeito).length}`);
console.log(`prazo do papel ignorado ...... ${todos.filter((r) => r.prazo_papel
    && !String(r.prazo_papel).toLowerCase().includes('ano')).length} (nao vinha em anos)`);
console.log(`COM valor de venda ........... ${todos.filter((r) => r.valor_total > 0).length}`);

console.log(`\n${'COTA'.padEnd(8)}${'CLI'.padEnd(7)}${'ASSINAT.'.padEnd(12)}${'VALOR'.padStart(12)}`
    + `  ${'MENSAL'.padStart(8)}  ${'PZ'.padStart(3)}  NOME`);
console.log('-'.repeat(100));
for (const r of todos.sort((a, b) => a.codigo.localeCompare(b.codigo))) {
    const v = r.valor_total ? r.valor_total.toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '--';
    console.log(`${r.codigo.padEnd(8)}${String(r.codigo_cliente).padEnd(7)}`
        + `${String(r.data_assinatura || '--').padEnd(12)}${v.padStart(12)}  `
        + `${Number(r.vlr_mensal).toFixed(2).padStart(8)}  ${String(r.prazo).padStart(3)}  `
        + `${String(r.nome || '?').slice(0, 32)}`
        + (r.pasta ? '' : '   [sem papel]')
        + (r.suspeito ? `   [papel e de OUTRA pessoa: ${r.docx}]` : '')
        + (r.pb_divergente && !r.suspeito ? `   [papel e da PB ${r.pb_divergente}]` : '')
        + (r.prazo_papel && !String(r.prazo_papel).toLowerCase().includes('ano')
            ? `   [papel dizia "${r.prazo_papel}" - parcelamento, nao cessao]` : '')
        + (r.valor_atipico ? `   [valor atipico: mediana da PB e `
            + `${r.valor_atipico.toLocaleString('pt-BR')}]` : ''));
}

if (!GRAVAR) {
    console.log('\n>>> SIMULACAO. Para gravar: node db/importar-contratos-allmax.mjs --gravar');
    await pool.end();
    process.exit(0);
}

// ---------- 4. gravar ----------
const cli = await pool.connect();
let nContratos = 0, nItens = 0;
try {
    await cli.query('BEGIN');

    const jaTem = await cli.query(`SELECT COUNT(*) n FROM contrato WHERE origem='IMPORTADO'`);
    if (Number(jaTem.rows[0].n) > 0) {
        throw new Error(`Ja existem ${jaTem.rows[0].n} contratos IMPORTADOS. `
            + `Apague antes:  DELETE FROM contrato WHERE origem='IMPORTADO';`);
    }

    for (const r of todos) {
        // a observacao e o roteiro de conferencia: diz de onde veio e o que
        // nao deu para confirmar, para o Diniz resolver na tela de contratos
        const notas = ['Importado de P_BOAT_4_Autorizados em 09/12/2026.'];
        if (r.pasta) notas.push(`Pasta: ${r.pasta}`);
        else notas.push('SEM contrato em papel na base VENDAS-COTAS - conferir.');
        if (r.suspeito) notas.push(`CONFERIR VALOR: a pasta guarda o documento de outra `
            + `pessoa (${r.docx}), por isso o valor de venda ficou em branco.`);
        if (r.pb_divergente && !r.suspeito) notas.push(`CONFERIR: o papel e da embarcacao `
            + `${r.pb_divergente}, mas a cota ocupada e da ${r.num_pb} - possivel troca de embarcacao.`);
        if (r.prazo_papel && !String(r.prazo_papel).toLowerCase().includes('ano')) {
            notas.push(`Prazo gravado como ${PRAZO_PADRAO} meses (padrao): o papel dizia `
                + `"${r.prazo_papel}", que e o prazo de pagamento do saldo, nao o da cessao.`);
        }
        if (r.valor_atipico) notas.push(`CONFERIR VALOR: R$ ${r.valor_total.toLocaleString('pt-BR')} `
            + `foge da mediana da embarcacao (R$ ${r.valor_atipico.toLocaleString('pt-BR')}). `
            + `O extrator pega o maior numero do documento e pode ter pego uma soma.`);
        if (!r.valor_total) notas.push('Sem valor de venda: o item de CESSAO_USO_COTA nao '
            + 'foi criado, so o de administracao. Lancar o valor para a nota sair em 1/60.');

        const ct = await cli.query(`
            INSERT INTO contrato (id_empresa, codigo_cliente, numero, data_assinatura,
                                  prazo_meses, data_inicio_fruicao, valor_total,
                                  num_pb, cota, id_cota, status, origem, conferido, observacao)
            VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'RASCUNHO','IMPORTADO',false,$11)
            RETURNING id_contrato`,
            [ID_EMPRESA_ALLMAX, r.codigo_cliente, r.codigo_orig,
             r.data_assinatura || r.dt_autorizacao, r.prazo, r.inicio_fruicao,
             r.valor_total, r.num_pb, r.codigo_orig, r.id_cota, notas.join(' ')]);
        const id = ct.rows[0].id_contrato;
        nContratos++;

        if (r.valor_total > 0) {
            await cli.query(`
                INSERT INTO contrato_item (id_contrato, id_natureza, descricao, valor_total,
                                           inicio_competencia, qtd_competencias, gera_nota, ativo)
                VALUES ($1,$2,$3,$4,$5,$6,true,true)`,
                [id, naturezas.CESSAO_USO_COTA,
                 `Cessao de uso da cota ${r.codigo_orig} da embarcacao ${r.num_pb}`,
                 r.valor_total, r.inicio_fruicao, r.prazo]);
            nItens++;
        }
        if (r.vlr_mensal > 1) {
            await cli.query(`
                INSERT INTO contrato_item (id_contrato, id_natureza, descricao, valor_mensal,
                                           inicio_competencia, gera_nota, ativo)
                VALUES ($1,$2,$3,$4,$5,true,true)`,
                [id, naturezas.ADMIN_COTA,
                 `Administracao da cota ${r.codigo_orig} da embarcacao ${r.num_pb}`,
                 r.vlr_mensal, r.inicio_fruicao]);
            nItens++;
        }
        await cli.query(`UPDATE cota_movimento SET id_contrato=$1
                          WHERE id_cota=$2 AND tipo IN ('VENDA_ORIGINAL','CESSAO','RENOVACAO')
                            AND cliente_para=$3 AND id_contrato IS NULL`,
            [id, r.id_cota, r.codigo_cliente]);
    }

    await cli.query('COMMIT');
    console.log(`\n>>> GRAVADO: ${nContratos} contratos, ${nItens} itens (RASCUNHO / IMPORTADO)`);
    console.log('    Desfazer:  DELETE FROM contrato WHERE origem = \'IMPORTADO\';');
} catch (e) {
    await cli.query('ROLLBACK');
    console.error('\nFALHOU, nada foi gravado:', e.message);
    process.exitCode = 1;
} finally {
    cli.release();
    await pool.end();
}
