// ============================================================
// ⚠️ PENDÊNCIAS DO OPERACIONAL — V.2612021800 (só leitura)
// GET /api/pendencias  -> { total, grupos: [{ chave, titulo, dica, itens: [...] }] }
//
// 1) Hora Motor das embarcações ALLMAX (proprietário 4255), saídas desde PENDENCIAS_HM_DESDE (padrão 01/03/2026,
//    quando o Access passou a gerar as cobranças de hora motor):
//    - saiu sem a Hora Motor de Saída
//    - voltou sem a Hora Motor de Retorno (o retorno pelo site ainda não pede a HM; o Access pede)
//    - tem as duas, usou (retorno > saída), mas não há a conta "Hora_MOTOR {PB}-{cota} {data da saída} ...h"
//      (mesma descrição que o formulário Hora_MOTOR_retorno do Access grava no Contas_Receber)
// Datas: o Access grava a hora local como se fosse UTC -> ler com AT TIME ZONE 'UTC'.
// ============================================================

import express from 'express';
import pool from '../db/connection.js';
import { NOME_EMB } from '../db/nomeEmb.js';   // nome de exibição (sem nome -> modelo + cor)
import { autenticar } from '../middlewares/auth.js';

const router = express.Router();
router.use(autenticar);

const COD_ALLMAX = 4255;
// Saída em que o AUTORIZADO é a própria ALLMAX não gera cobrança (pedido do Ricardo, 02/12/2026):
// 4138 = ALLMAX GESTAO DE COTAS LTDA, 4255 = ALLMAX COMPARTILHADAS COMO PROPRIETARIA. A Hora Motor continua sendo pedida.
const AUTORIZADOS_SEM_COBRANCA = [4138, 4255];
const HM_DESDE = /^\d{4}-\d{2}-\d{2}$/.test(process.env.PENDENCIAS_HM_DESDE || '') ? process.env.PENDENCIAS_HM_DESDE : '2026-11-15';   // pedido do Ricardo (02/12/2026): ignorar as anteriores a 15/11/2026
const n = (v) => (v === null || v === undefined ? null : Number(v));

async function pendenciasHoraMotor() {
  const r = await pool.query(`
    WITH s AS (
      SELECT s."ID" AS id, s."Cod_Emb_PB" AS pb, s."Grupo_Comp_letra" AS cota, s."Cod_Autorizado" AS aut,
             (s."Dt_Saída" AT TIME ZONE 'UTC') AS saida, (s."Dt_Retorno" AT TIME ZONE 'UTC') AS retorno,
             s."Hora_Motor_Saida" AS hms, s."Hora_Motor_Retorno" AS hmr, s."Colab_Responsavel" AS colab
        FROM public."P_BOAT_z_10_Saida_Emb" s
       WHERE s."Cod_Proprietário" = $1 AND s."Dt_Saída" IS NOT NULL
         AND s."Dt_Desistencia" IS NULL AND s."Dt_Cancela_saida" IS NULL
         AND (s."Dt_Saída" AT TIME ZONE 'UTC') >= $2::date)
    SELECT s.*, to_char(s.saida, 'YYYY-MM-DD"T"HH24:MI') AS saida_txt, to_char(s.retorno, 'YYYY-MM-DD"T"HH24:MI') AS retorno_txt,
           (SELECT ${NOME_EMB('e')} FROM public."P_BOAT_1_Embarcacao" e WHERE e."Num_PB" = s.pb ORDER BY e."Código" LIMIT 1) AS embarcacao,
           (SELECT c."Cliente_Nome" FROM public."Cliente" c WHERE c."Codigo" = s.aut) AS autorizado,
           EXISTS (SELECT 1 FROM public."Contas_Receber" cr
                    WHERE cr."Descrição" LIKE 'Hora_MOTOR ' || s.pb::int || '-' || coalesce(s.cota, '') || ' ' || to_char(s.saida, 'DD/MM/YYYY') || ' %') AS cobrado
      FROM s
     ORDER BY s.saida DESC`, [COD_ALLMAX, HM_DESDE]);
  const semSaida = [], semRetorno = [], semCobranca = [];
  for (const x of r.rows) {
    const it = {
      id: n(x.id), pb: n(x.pb), cota: x.cota, embarcacao: x.embarcacao, autorizado: x.autorizado, colaborador: x.colab,
      saida: x.saida_txt, retorno: x.retorno_txt, hm_saida: n(x.hms), hm_retorno: n(x.hmr),
      horas: x.hms !== null && x.hmr !== null ? Math.round((Number(x.hmr) - Number(x.hms)) * 10) / 10 : null,
    };
    if (x.hms === null) semSaida.push(it);
    else if (x.retorno_txt && x.hmr === null) semRetorno.push(it);
    else if (x.hmr !== null && Number(x.hmr) > Number(x.hms) && !x.cobrado && !AUTORIZADOS_SEM_COBRANCA.includes(Number(x.aut))) semCobranca.push(it);
  }
  return [
    { chave: 'hm_sem_saida', titulo: 'ALLMAX: saída sem Hora Motor', dica: 'Informe a Hora Motor de Saída (no Access, na saída da embarcação).', itens: semSaida },
    { chave: 'hm_sem_retorno', titulo: 'ALLMAX: retorno sem Hora Motor', dica: 'No Access: Retornaram hoje → Hora Motor de retorno → Gerar cobrança.', itens: semRetorno },
    { chave: 'hm_sem_cobranca', titulo: 'ALLMAX: Hora Motor sem cobrança', dica: 'Tem as duas horas, mas não achei a conta "Hora_MOTOR" desta saída. Gere a cobrança no Access ou confira se foi lançada com outra descrição.', itens: semCobranca },
  ];
}

router.get('/', async (req, res) => {
  try {
    const grupos = await pendenciasHoraMotor();
    res.json({ sucesso: true, desde: HM_DESDE, total: grupos.reduce((s, g) => s + g.itens.length, 0), grupos });
  } catch (e) {
    console.error('❌ Erro ao listar pendências:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar as pendências' });
  }
});

export default router;
