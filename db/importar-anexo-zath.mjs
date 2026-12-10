// ============================================================
// importar-anexo-zath.mjs  -- V.2612092305
// ============================================================
// Carrega as versoes do ANEXO II (lidas dos .xlsx pelo extrator Python)
// para anexo_tabela/anexo_item, nas tres ZATH: 573, 576 e 586.
//
// POR QUE AS TRES RECEBEM A MESMA TABELA
//   As parcelas provam que o anexo e da EMBARCACAO, nao do contrato: em
//   nov/dez de 2026 todo cotista das tres paga R$ 367,77/h, tenha assinado
//   em 2025 ou em 2026. Logo, uma versao vigente por embarcacao.
//
// A REGRA DO DINIZ (09/12/2026)
//   "considera todos os anexos, assinados ou nao, e naqueles que nao tem
//    anexo, os valores do anexo com data imediatamente anterior ao contrato"
//   -> e exatamente o que a vigencia encadeada faz sozinha.
//
// CONSTANTES QUE NAO ESTAO NO .xlsx (vem da analise de 09/12)
//   horas_mes = 10            (o "/10" da celula E47)
//   prazo_meses = 60          (o "/60" da celula F47)
//   ajuste_comercial = 156,12 (o troco do R$ 495,00 de 2025)
//   fator_multipropriedade=3  (o "x3" do G8)
//   pct_agio_marina = 10      (o "*1.1" do G5)
//   vl_fixo_cota = 10         (o "10+" do G5)
//   pct_limpeza = 20          (o "*20%" do E5)
//   qtd_cotas = 16            (o "/16" do G5; confirmado pelos 6,25% no extrato)
//
// USO:  node db/importar-anexo-zath.mjs            (so mostra o que faria)
//       node db/importar-anexo-zath.mjs --gravar   (grava)
// DESFAZER: DELETE FROM public.anexo_tabela WHERE num_pb IN (573,576,586);
//           (anexo_item cai junto por ON DELETE CASCADE)
// ============================================================
import 'dotenv/config';
import pg from 'pg';
import { readFileSync } from 'node:fs';

const JSON_VERSOES = process.env.ANEXO_JSON
    || 'C:/Users/NOTEBOOK/AppData/Local/Temp/claude/s/465763729803/scratchpad/versoes_anexo.json';
const PBS = [573, 576, 586];
const GRAVAR = process.argv.includes('--gravar');

const PRAZO_MESES = 60;
const HORAS_MES = 10;
const AJUSTE_COMERCIAL = 156.12;
const FATOR_MULTI = 3;
const PCT_AGIO_MARINA = 10;
const VL_FIXO_COTA = 10;
const PCT_LIMPEZA = 20;
const QTD_COTAS = 16;

const versoes = JSON.parse(readFileSync(JSON_VERSOES, 'utf8'));
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

// o agio de manutencao e o que sobra entre o B47 da planilha e a conta pura
function agioManutencao(v) {
    const puro = (v.manut_total || 0) / PRAZO_MESES / HORAS_MES;
    if (typeof v.manut_hora === 'number' && v.manut_hora > 0) {
        const d = v.manut_hora - puro;
        if (d > -1 && d < 10) return Number(d.toFixed(2));   // plausivel
    }
    return 1.22;                                              // o valor das 43 versoes
}

async function main() {
    console.log(`${versoes.length} versoes · ${PBS.length} embarcacoes · ${GRAVAR ? 'GRAVANDO' : 'SIMULACAO'}\n`);

    const cli = await db.connect();
    try {
        await cli.query('BEGIN');
        let nTab = 0, nIt = 0;

        for (const pb of PBS) {
            for (const v of versoes) {
                const agio = agioManutencao(v);
                const r = await cli.query(
                    `INSERT INTO public.anexo_tabela
                       (num_pb, versao, vigencia_inicio, vigencia_fim,
                        qt_pes, vl_pe, pct_limpeza, qtd_cotas, pct_agio_marina,
                        vl_fixo_cota, fator_multipropriedade, ajuste_comercial,
                        vl_litro_aquisicao, vl_litro_aditivo, vl_litro_logistica,
                        consumo_litro_hora, prazo_meses, horas_mes, agio_manutencao_hora,
                        observacao, arquivo_origem, criado_por)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22)
                     RETURNING id_anexo`,
                    [pb, v.versao, v.vigencia_inicio, v.vigencia_fim,
                     v.qt_pes, v.vl_pe, PCT_LIMPEZA, QTD_COTAS, PCT_AGIO_MARINA,
                     VL_FIXO_COTA, FATOR_MULTI, AJUSTE_COMERCIAL,
                     v.diesel, v.aditivo ?? 0, v.logistica,
                     v.consumo_lh, PRAZO_MESES, HORAS_MES, agio,
                     `Importado do .xlsx em 09/12/2026. ${v.origens} arquivo(s) com estes valores.`
                        + ` horas_mes e prazo_meses vieram da analise das formulas, nao da planilha.`,
                     v.primeira_origem, 'Importacao 2026-12-09']);
                nTab++;
                for (const [i, it] of v.itens.entries()) {
                    await cli.query(
                        `INSERT INTO public.anexo_item
                           (id_anexo, ordem, descricao, periodicidade, ocorrencias, quantidade, valor_unitario)
                         VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                        [r.rows[0].id_anexo, i, it.descricao, it.periodicidade,
                         it.ocorrencias, it.quantidade, it.unitario]);
                    nIt++;
                }
            }
        }

        console.log(`gravado: ${nTab} versoes, ${nIt} itens\n`);

        const conf = await cli.query(
            `SELECT num_pb, versao, vigencia_inicio, vigencia_fim, vigente,
                    manutencao_hora, combustivel_hora, hora_motor, mensalidade,
                    hm_base_nota, hm_repasse_combustivel, hm_provisao_revisao
               FROM public.vw_anexo_calculado WHERE num_pb = 576 ORDER BY versao`);
        console.log('--- PB 576, como a view calcula ---');
        console.table(conf.rows);

        // PROVA REAL: a taxa cobrada em cada periodo bate com a versao vigente?
        const prova = await cli.query(`
            WITH hm AS (
              SELECT (regexp_match(cr."Descrição", '^Hora_MOTOR ([0-9]+)-'))[1]::int AS pb,
                     (regexp_match(cr."Descrição", '([0-9]+[.,][0-9]+)h'))[1] AS horas,
                     cr."Valor"::numeric AS valor,
                     (regexp_match(cr."Descrição", '([0-9]{2}/[0-9]{2}/[0-9]{4})'))[1] AS dia
                FROM public."Contas_Receber" cr
               WHERE cr."Empresa" = 8 AND cr."Descrição" LIKE 'Hora_MOTOR%'),
            t AS (
              SELECT pb, to_date(dia, 'DD/MM/YYYY') AS data,
                     round(valor / NULLIF(replace(horas, ',', '.')::numeric, 0), 2) AS taxa
                FROM hm WHERE horas IS NOT NULL AND pb IS NOT NULL AND dia IS NOT NULL)
            SELECT v.versao, v.vigencia_inicio::date AS de,
                   round(v.hora_motor, 2) AS tabela,
                   count(*) AS parcelas,
                   count(*) FILTER (WHERE abs(t.taxa - v.hora_motor) <= 0.02) AS exato,
                   count(*) FILTER (WHERE abs(t.taxa - v.hora_motor) <= v.hora_motor * 0.01) AS ate_1pct,
                   round(avg(t.taxa), 2) AS media_cobrada,
                   round(avg(t.taxa) - avg(v.hora_motor), 2) AS diferenca
              FROM t
              JOIN public.vw_anexo_calculado v
                ON v.num_pb = t.pb
               AND t.data >= v.vigencia_inicio
               AND (v.vigencia_fim IS NULL OR t.data <= v.vigencia_fim)
             WHERE t.pb IN (573, 576, 586)
             GROUP BY v.versao, v.vigencia_inicio, v.hora_motor
             ORDER BY v.versao`);
        console.log('\n--- PROVA: taxa cobrada x tabela vigente na data ---');
        console.table(prova.rows);
        const tot = prova.rows.reduce((a, r) => a + Number(r.parcelas), 0);
        const ok = prova.rows.reduce((a, r) => a + Number(r.exato), 0);
        const perto = prova.rows.reduce((a, r) => a + Number(r.ate_1pct), 0);
        console.log(`  exatas: ${ok}/${tot} (${tot ? (100 * ok / tot).toFixed(1) : 0}%)`
            + ` · dentro de 1%: ${perto}/${tot} (${tot ? (100 * perto / tot).toFixed(1) : 0}%)`);
        console.log('  Ate set/2026 a cobranca era ARREDONDADA a mao (289,87 virava 290,00);'
            + '\n  de 11/09/2026 em diante passou a usar o valor cheio da tabela.');

        if (GRAVAR) {
            await cli.query('COMMIT');
            console.log('\nCOMMIT: gravado em producao.');
        } else {
            await cli.query('ROLLBACK');
            console.log('\nROLLBACK: nada foi gravado (rode com --gravar).');
        }
    } catch (e) {
        await cli.query('ROLLBACK').catch(() => {});
        console.error('ERRO:', e.message);
        process.exitCode = 1;
    } finally {
        cli.release();
        await db.end();
    }
}

main();
