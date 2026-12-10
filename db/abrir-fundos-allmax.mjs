// ============================================================
// abrir-fundos-allmax.mjs  -- V.2612092320
// ============================================================
// Abre os dois fundos das ZATH e traz o APORTE historico da provisao
// de revisao, parcela a parcela.
//
// O QUE ENTRA E O QUE NAO ENTRA
//   APORTES  -> calculados. Para cada parcela de Hora_MOTOR efetivamente
//               PAGA, o aporte e horas x hm_provisao_revisao da versao do
//               anexo vigente NAQUELA data. Cada movimento aponta para a
//               parcela de origem, entao da para saber quem aportou quanto.
//   SAIDAS   -> NAO entram. A classificacao motor x casco ainda nao existe
//               no extrato: o grupo "Manutencao Embarcacao S" mistura
//               revisao do motor (~39%) com bateria, estofado e som (~61%).
//               Decidir isso e do Diniz, nao meu. Enquanto nao houver a
//               categoria separada, o saldo aqui e ARRECADADO, nao DISPONIVEL.
//
//   PAGA = Total > R$ 1,00. Abaixo disso e baixa administrativa, nao dinheiro
//   (regra ja conhecida: 40% das quitadas da casa sao baixa, nao pagamento).
//
// O FUNDO E POR EMBARCACAO (id_cota NULL)
//   A revisao e da lancha, nao da cota. Como cada movimento guarda a parcela
//   de origem, e a parcela traz a cota na descricao (576-H4), a prestacao de
//   contas por cotista continua possivel sem duplicar fundo.
//
// O fundo RESERVA (R$ 100/dia) nasce VAZIO: ainda nao e cobrado de ninguem.
//
// USO:  node db/abrir-fundos-allmax.mjs            (simula)
//       node db/abrir-fundos-allmax.mjs --gravar
// DESFAZER: DELETE FROM public.fundo WHERE num_pb IN (573,576,586);
//           (fundo_movimento cai junto por ON DELETE CASCADE)
// ============================================================
import 'dotenv/config';
import pg from 'pg';

const PBS = [573, 576, 586];
const GRAVAR = process.argv.includes('--gravar');
const db = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

async function main() {
    const cli = await db.connect();
    try {
        await cli.query('BEGIN');

        // 1. os fundos
        const ids = {};
        for (const pb of PBS) {
            for (const tipo of ['REVISAO_MOTOR', 'RESERVA']) {
                const r = await cli.query(
                    `INSERT INTO public.fundo (tipo, num_pb, id_cota, aberto_em, observacao)
                     VALUES ($1, $2, NULL, $3, $4)
                     ON CONFLICT (tipo, num_pb, id_cota) DO UPDATE SET observacao = EXCLUDED.observacao
                     RETURNING id_fundo`,
                    [tipo, pb, '2025-07-20',
                     tipo === 'REVISAO_MOTOR'
                        ? 'Provisao das revisoes do fabricante, arrecadada dentro da hora motor (ANEXO II). Aberto em 09/12/2026 com o historico recalculado parcela a parcela.'
                        : 'Fundo de reserva para o eventual que a hora motor nao cobre (polimento, estofado, bateria, som). R$/dia de uso. Ainda NAO cobrado: nasce vazio.']);
                ids[`${tipo}_${pb}`] = r.rows[0].id_fundo;
            }
        }
        console.log(`fundos abertos: ${Object.keys(ids).length}`);

        // 2. aportes: cada parcela de HM paga, pela tabela vigente na data do passeio
        const ins = await cli.query(`
            WITH hm AS (
              SELECT cr."Codigo" AS id_parcela,
                     (regexp_match(cr."Descrição", '^Hora_MOTOR ([0-9]+)-([A-Z0-9]+)'))[1]::int AS pb,
                     (regexp_match(cr."Descrição", '^Hora_MOTOR [0-9]+-([A-Z0-9]+)'))[1] AS cota,
                     replace((regexp_match(cr."Descrição", '([0-9]+[.,][0-9]+)h'))[1], ',', '.')::numeric AS horas,
                     to_date((regexp_match(cr."Descrição", '([0-9]{2}/[0-9]{2}/[0-9]{4})'))[1], 'DD/MM/YYYY') AS dia,
                     cr."Data_Pagamento"::date AS pago_em,
                     cr."Total"::numeric AS total
                FROM public."Contas_Receber" cr
               WHERE cr."Empresa" = 8
                 AND cr."Descrição" LIKE 'Hora_MOTOR%'
                 AND cr."Data_Pagamento" IS NOT NULL
                 AND cr."Total"::numeric > 1)
            INSERT INTO public.fundo_movimento
                   (id_fundo, data, tipo, valor, descricao, id_parcela, criado_por)
            SELECT f.id_fundo,
                   COALESCE(hm.pago_em, hm.dia),
                   'APORTE',
                   round(hm.horas * v.hm_provisao_revisao, 2),
                   'Provisao de revisao na hora motor · cota ' || COALESCE(hm.cota, '?')
                     || ' · ' || hm.horas || 'h x R$ ' || round(v.hm_provisao_revisao, 2)
                     || ' (anexo v' || v.versao || ')',
                   hm.id_parcela,
                   'Abertura 2026-12-09'
              FROM hm
              JOIN public.vw_anexo_calculado v
                ON v.num_pb = hm.pb
               AND hm.dia >= v.vigencia_inicio
               AND (v.vigencia_fim IS NULL OR hm.dia <= v.vigencia_fim)
              JOIN public.fundo f
                ON f.num_pb = hm.pb AND f.tipo = 'REVISAO_MOTOR' AND f.id_cota IS NULL
             WHERE hm.pb = ANY($1::int[])
               AND hm.horas > 0
               AND round(hm.horas * v.hm_provisao_revisao, 2) > 0
            RETURNING id_mov`, [PBS]);
        console.log(`aportes gravados: ${ins.rowCount}`);

        const saldo = await cli.query(`
            SELECT tipo, num_pb, movimentos, entrou, saiu, saldo, ultimo_movimento
              FROM public.vw_fundo_saldo ORDER BY tipo, num_pb`);
        console.log('\n--- SALDO DOS FUNDOS ---');
        console.table(saldo.rows);

        // decomposicao de TUDO que a hora motor paga arrecadou
        const dec = await cli.query(`
            WITH hm AS (
              SELECT (regexp_match(cr."Descrição", '^Hora_MOTOR ([0-9]+)-'))[1]::int AS pb,
                     replace((regexp_match(cr."Descrição", '([0-9]+[.,][0-9]+)h'))[1], ',', '.')::numeric AS horas,
                     to_date((regexp_match(cr."Descrição", '([0-9]{2}/[0-9]{2}/[0-9]{4})'))[1], 'DD/MM/YYYY') AS dia,
                     cr."Total"::numeric AS total
                FROM public."Contas_Receber" cr
               WHERE cr."Empresa" = 8 AND cr."Descrição" LIKE 'Hora_MOTOR%'
                 AND cr."Data_Pagamento" IS NOT NULL AND cr."Total"::numeric > 1)
            SELECT count(*) AS parcelas,
                   round(sum(hm.horas), 1) AS horas,
                   round(sum(hm.total), 2) AS recebido_de_fato,
                   round(sum(hm.horas * v.hm_repasse_combustivel), 2) AS repasse_combustivel,
                   round(sum(hm.horas * v.hm_provisao_revisao), 2) AS provisao_revisao,
                   round(sum(hm.horas * v.hm_base_nota), 2) AS base_de_nota
              FROM hm JOIN public.vw_anexo_calculado v
                ON v.num_pb = hm.pb AND hm.dia >= v.vigencia_inicio
               AND (v.vigencia_fim IS NULL OR hm.dia <= v.vigencia_fim)
             WHERE hm.pb = ANY($1::int[]) AND hm.horas > 0`, [PBS]);
        console.log('\n--- A HORA MOTOR PAGA, DECOMPOSTA ---');
        console.table(dec.rows);

        const tot = await cli.query(`
            SELECT round(sum(saldo), 2) AS total_arrecadado
              FROM public.vw_fundo_saldo WHERE tipo = 'REVISAO_MOTOR'`);
        console.log(`\nprovisao de revisao arrecadada: R$ ${tot.rows[0].total_arrecadado}`);
        console.log('(ARRECADADO, nao disponivel: as saidas ainda nao foram classificadas)');

        if (GRAVAR) { await cli.query('COMMIT'); console.log('\nCOMMIT: gravado em producao.'); }
        else { await cli.query('ROLLBACK'); console.log('\nROLLBACK: nada gravado (use --gravar).'); }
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
