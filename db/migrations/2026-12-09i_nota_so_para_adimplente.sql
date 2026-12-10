-- V.2612091205
-- ============================================================
-- A NOTA SÓ SAI PARA CLIENTE ADIMPLENTE
-- ============================================================
--
-- REGRA DO DINIZ (09/12/2026): "só quero emitir NF para cliente
-- adimplente; gerou conta, passou o vencimento e não pagou, não gera NF".
--
-- Isto INVERTE o que esta estrutura dizia até agora. O comentário da
-- fiscal_competencia era "É o que deve virar nota, pago ou não pago" —
-- regime de competência puro. Passa a valer: competência + adimplência.
--
-- POR QUE O GATE É O CONTRATO, E NÃO A PARCELA DA COMPETÊNCIA:
-- não há correspondência 1:1 entre competência e parcela. A cessão de uso
-- de uma cota dura 60 meses (60 competências de 1/60), mas o preço é
-- parcelado em 30 vezes. Não existe "a parcela de março". Por isso a
-- pergunta certa não é "esta competência foi paga?", e sim "este contrato
-- está em dia?".
--
-- ARMADILHA QUE ISTO EVITA — BAIXA NÃO É PAGAMENTO:
-- a baixa administrativa usa os MESMOS campos do pagamento
-- (Data_Pagamento preenchida), mudando só o Total, que fica zerado, nulo
-- ou com centavos simbólicos. São 11.955 parcelas assim na base, 40% das
-- quitadas. Se o gatilho fosse "tem Data_Pagamento", sairia nota para
-- quem nunca pagou um real. Aqui vale o valor: Total > 1,00 é pagamento;
-- o resto é dívida resolvida no papel, sem receita — e sem nota.
--
-- Na dúvida, não emite. Emitir nota indevida faz nascer tributo sobre
-- receita que não existiu, e desfazer isso depois é bem pior.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. A SITUAÇÃO NOVA
--    PENDENTE          = competência ocorreu, ainda não avaliada
--    AGUARDANDO_PAGTO  = competência ocorreu, mas o contrato está em
--                        atraso: a nota fica retida até o cliente pagar
-- ------------------------------------------------------------
ALTER TABLE public.fiscal_competencia DROP CONSTRAINT IF EXISTS fiscal_competencia_sit_ck;
ALTER TABLE public.fiscal_competencia ADD  CONSTRAINT fiscal_competencia_sit_ck CHECK (
    situacao IN ('PENDENTE','AGUARDANDO_PAGTO','EMITIDA','DISPENSADA','CANCELADA','ERRO'));

ALTER TABLE public.fiscal_competencia
    ADD COLUMN IF NOT EXISTS liberada_em TIMESTAMP;

COMMENT ON TABLE public.fiscal_competencia IS
    'Um mês de fato gerador. Só vira nota se o contrato estiver adimplente '
    '(regra do Diniz, 09/12/2026): competência que ocorreu mas tem parcela '
    'vencida sem pagamento fica AGUARDANDO_PAGTO até o cliente pagar.';

COMMENT ON COLUMN public.fiscal_competencia.liberada_em IS
    'Quando o contrato ficou adimplente e esta competência virou apta a emitir.';

-- ------------------------------------------------------------
-- 2. A ADIMPLÊNCIA DE CADA CONTRATO
--    Uma linha por contrato, com o porquê em números.
-- ------------------------------------------------------------
CREATE OR REPLACE VIEW public.vw_contrato_adimplencia AS
WITH p AS (
    SELECT cr."id_contrato"                                                  AS id_contrato,
           COUNT(*)                                                          AS parcelas,
           -- pagamento de verdade: a baixa (Total <= 1,00) não entra
           COUNT(*) FILTER (WHERE cr."Data_Pagamento" IS NOT NULL
                              AND COALESCE(cr."Total",0) > 1)                AS pagas,
           COUNT(*) FILTER (WHERE cr."Data_Pagamento" IS NOT NULL
                              AND COALESCE(cr."Total",0) <= 1)               AS baixadas,
           -- em atraso: venceu e não entrou dinheiro (baixa conta como atraso,
           -- porque não houve receita - na dúvida, não emite)
           COUNT(*) FILTER (WHERE cr."Data_Vencimento"
                                  < (now() AT TIME ZONE 'America/Sao_Paulo')::date
                              AND (cr."Data_Pagamento" IS NULL
                                   OR COALESCE(cr."Total",0) <= 1))          AS em_atraso,
           SUM(cr."Valor") FILTER (WHERE cr."Data_Vencimento"
                                  < (now() AT TIME ZONE 'America/Sao_Paulo')::date
                              AND (cr."Data_Pagamento" IS NULL
                                   OR COALESCE(cr."Total",0) <= 1))          AS valor_em_atraso,
           MIN(cr."Data_Vencimento") FILTER (WHERE cr."Data_Vencimento"
                                  < (now() AT TIME ZONE 'America/Sao_Paulo')::date
                              AND (cr."Data_Pagamento" IS NULL
                                   OR COALESCE(cr."Total",0) <= 1))          AS vencida_mais_antiga,
           SUM(cr."Total") FILTER (WHERE COALESCE(cr."Total",0) > 1)         AS total_recebido
      FROM public."Contas_Receber" cr
     WHERE cr."id_contrato" IS NOT NULL
     GROUP BY cr."id_contrato"
)
SELECT c.id_contrato,
       c.codigo_cliente,
       c.num_pb,
       c.cota,
       c.status,
       COALESCE(p.parcelas, 0)        AS parcelas,
       COALESCE(p.pagas, 0)           AS pagas,
       COALESCE(p.baixadas, 0)        AS baixadas,
       COALESCE(p.em_atraso, 0)       AS em_atraso,
       p.valor_em_atraso,
       p.vencida_mais_antiga,
       p.total_recebido,
       (now() AT TIME ZONE 'America/Sao_Paulo')::date
           - p.vencida_mais_antiga    AS dias_de_atraso,
       CASE
           WHEN p.id_contrato IS NULL        THEN 'SEM_PARCELA'
           WHEN COALESCE(p.em_atraso,0) > 0  THEN 'INADIMPLENTE'
           WHEN COALESCE(p.pagas,0)     = 0  THEN 'SEM_RECEBIMENTO'
           ELSE 'ADIMPLENTE'
       END                            AS situacao_cliente,
       -- é isto que libera a nota
       (p.id_contrato IS NOT NULL
        AND COALESCE(p.em_atraso,0) = 0
        AND COALESCE(p.pagas,0)     > 0)  AS pode_emitir
  FROM public.contrato c
  LEFT JOIN p ON p.id_contrato = c.id_contrato;

COMMENT ON VIEW public.vw_contrato_adimplencia IS
    'Adimplência por contrato, com o porquê em números. pode_emitir = sem '
    'parcela vencida em aberto E com pelo menos um recebimento real '
    '(Total > 1,00). SEM_PARCELA e SEM_RECEBIMENTO não emitem: contrato '
    'ainda não cobrado, ou cobrado e nunca pago.';

-- ------------------------------------------------------------
-- 3. O QUE PODE VIRAR NOTA HOJE
--    A fila de emissão. Quem não está aqui, não sai.
-- ------------------------------------------------------------
CREATE OR REPLACE VIEW public.vw_competencia_apta AS
SELECT fc.id_competencia,
       fc.id_contrato,
       fc.id_item,
       fc.competencia,
       fc.valor,
       fc.situacao,
       a.codigo_cliente,
       a.num_pb,
       a.cota,
       a.situacao_cliente,
       a.em_atraso,
       a.valor_em_atraso,
       a.dias_de_atraso,
       n.codigo       AS natureza,
       n.documento,
       (a.pode_emitir AND fc.situacao IN ('PENDENTE','AGUARDANDO_PAGTO')
                      AND c.conferido)                          AS apta,
       CASE
           WHEN NOT c.conferido         THEN 'contrato ainda não conferido'
           WHEN NOT a.pode_emitir       THEN 'cliente ' || lower(a.situacao_cliente)
           WHEN fc.situacao = 'EMITIDA' THEN 'já emitida'
           ELSE NULL
       END                                                      AS por_que_nao
  FROM public.fiscal_competencia fc
  JOIN public.contrato c                 ON c.id_contrato = fc.id_contrato
  JOIN public.vw_contrato_adimplencia a  ON a.id_contrato = fc.id_contrato
  JOIN public.contrato_item i            ON i.id_item     = fc.id_item
  JOIN public.fiscal_natureza n          ON n.id_natureza = i.id_natureza;

COMMENT ON VIEW public.vw_competencia_apta IS
    'A fila de emissão. apta = competência ocorrida + contrato conferido + '
    'cliente adimplente. por_que_nao diz o que falta, para a tela explicar '
    'em vez de só esconder.';

COMMIT;

-- ============================================================
-- DESFAZER
-- ============================================================
-- DROP VIEW IF EXISTS public.vw_competencia_apta;
-- DROP VIEW IF EXISTS public.vw_contrato_adimplencia;
-- ALTER TABLE public.fiscal_competencia DROP COLUMN IF EXISTS liberada_em;
-- ALTER TABLE public.fiscal_competencia DROP CONSTRAINT fiscal_competencia_sit_ck;
-- ALTER TABLE public.fiscal_competencia ADD CONSTRAINT fiscal_competencia_sit_ck
--   CHECK (situacao IN ('PENDENTE','EMITIDA','DISPENSADA','CANCELADA','ERRO'));
