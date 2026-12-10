-- V.2612091135
-- ============================================================
-- A COTA PASSA A NASCER DE P_BOAT_4_Autorizados
-- ============================================================
--
-- REGRA DADA PELO DINIZ (09/12/2026):
-- "precisamos considerar cotas aqueles que na tabela de autorizados
--  tenha valor de cobranca, os demais nao sao"
--
-- O QUE MUDA: na migracao 09g as cotas foram extraidas das DESCRICOES
-- de Contas_Receber - fonte fraca, que trouxe 46 cotas, entre elas
-- lixo (PB 151, PB 627) e letras que nunca foram cota.
-- Agora a fonte e P_BOAT_4_Autorizados com "Vlr_mensal" > 1, que e o
-- cadastro de verdade.
--
-- ERRO QUE QUASE PASSOU: "Cod_Embarcacao" nessa tabela JA E o Num_PB
-- (573, 576, 586, 684). Fazer join com P_BOAT_1_Embarcacao."Código"
-- corrompe tudo - o PB 573 vira o 631. NAO FAZER ESSE JOIN.
--
-- "Gropo_letra" traz LETRA + SUFIXO (U1, U2, D1, Q4):
--   LETRA  = a cota (o ativo)
--   SUFIXO = a renovacao do contrato, NAO faz parte da cota
-- O valor "11" e preenchimento generico, nao e cota (244 linhas).
--
-- CORTE EM R$ 1,00, nao em zero: a PB 627 chama-se "TESTE" e tem 4
-- autorizados a R$ 0,01 - os UNICOS valores entre 0 e 1 do banco todo.
-- R$ 0,01 nao e cobranca; e o mesmo criterio que o projeto ja usa para
-- separar baixa de pagamento em Contas_Receber.
-- Tambem ficam de fora as embarcacoes chamadas TESTE e ZZZZ (PB 666).
--
-- RESULTADO DA REGRA:
--   PB 573 ZATH 1: 14 com valor (13 vigentes), R$ 550,44
--   PB 576 ZATH 2: 16 com valor (12 vigentes), R$ 550,44
--   PB 586 ZATH 3:  6 com valor ( 4 vigentes), R$ 550,44
--   PB 684 JET 01:  3 com valor ( 3 vigentes), R$ 199,00
--   PB 151 e 627 : ZERO com valor -> NAO SAO COTAS (some a anomalia)
--
-- ============================================================

BEGIN;

-- ---------- 1. De onde veio cada cota ----------

ALTER TABLE cota
    ADD COLUMN IF NOT EXISTS origem        varchar(20) NOT NULL DEFAULT 'AUTORIZADO',
    ADD COLUMN IF NOT EXISTS vlr_mensal    numeric(14,2);

ALTER TABLE cota DROP CONSTRAINT IF EXISTS cota_origem_ck;
ALTER TABLE cota ADD CONSTRAINT cota_origem_ck
    CHECK (origem IN ('AUTORIZADO','DESCRICAO','MANUAL'));

COMMENT ON COLUMN cota.origem IS
    'AUTORIZADO = confirmada por P_BOAT_4_Autorizados com Vlr_mensal > 0 (a regra). DESCRICAO = so apareceu em descricao de parcela, NAO e cota.';
COMMENT ON COLUMN cota.vlr_mensal IS
    'Mensalidade de administracao vigente, de P_BOAT_4_Autorizados.';

-- ---------- 2. Apaga o que a fonte fraca trouxe ----------
-- Seguro: nenhum contrato aponta para cota ainda (contrato esta vazio).

DELETE FROM cota_movimento;

DELETE FROM cota c
 WHERE NOT EXISTS (
     SELECT 1 FROM "P_BOAT_4_Autorizados" a
      WHERE a."Cod_Embarcacao" = c.num_pb
        AND a."Vlr_mensal" > 1
        AND upper(left(trim(a."Gropo_letra"), 1)) = c.letra
        AND trim(a."Gropo_letra") ~ '^[A-Za-z]'
 );

-- Embarcacoes de teste nunca sao cota, mesmo com valor de cobranca:
-- a PB 666 chama-se "ZZZZ" e tem um autorizado de R$ 300,00.
DELETE FROM cota c
 USING "P_BOAT_1_Embarcacao" e
 WHERE e."Num_PB" = c.num_pb
   AND upper(trim(e."Nome_Embar")) IN ('TESTE','ZZZZ');

-- ---------- 3. Cria/atualiza pela regra ----------

INSERT INTO cota (num_pb, letra, origem, vlr_mensal, observacao)
SELECT a."Cod_Embarcacao",
       upper(left(trim(a."Gropo_letra"), 1)),
       'AUTORIZADO',
       MAX(a."Vlr_mensal"),
       'Confirmada por P_BOAT_4_Autorizados (Vlr_mensal > 0) em 09/12/2026'
  FROM "P_BOAT_4_Autorizados" a
 WHERE a."Vlr_mensal" > 1
   AND a."Gropo_letra" IS NOT NULL
   AND trim(a."Gropo_letra") ~ '^[A-Za-z]'     -- descarta "11", "21", "31"...
   AND NOT EXISTS (SELECT 1 FROM "P_BOAT_1_Embarcacao" e
                    WHERE e."Num_PB" = a."Cod_Embarcacao"
                      AND upper(trim(e."Nome_Embar")) IN ('TESTE','ZZZZ'))
 GROUP BY 1, 2
ON CONFLICT (num_pb, letra) DO UPDATE
   SET origem     = 'AUTORIZADO',
       vlr_mensal = EXCLUDED.vlr_mensal;

-- ---------- 4. Situacao: ocupada quando ha autorizacao vigente ----------

UPDATE cota c
   SET situacao = CASE WHEN EXISTS (
           SELECT 1 FROM "P_BOAT_4_Autorizados" a
            WHERE a."Cod_Embarcacao" = c.num_pb
              AND upper(left(trim(a."Gropo_letra"), 1)) = c.letra
              AND a."Vlr_mensal" > 1
              AND a."Dt_Desautorizacao" IS NULL
              AND a."Dt_Cancelamento"   IS NULL
       ) THEN 'OCUPADA' ELSE 'DISPONIVEL' END;

-- ---------- 5. O HISTORICO, a partir das autorizacoes ----------
--
-- Cada linha de P_BOAT_4_Autorizados com valor vira um movimento.
-- O tipo sai da comparacao com a autorizacao anterior da MESMA cota:
--   primeira da cota ....................... VENDA_ORIGINAL
--   cliente diferente do anterior .......... CESSAO
--   mesmo cliente ........................... RENOVACAO
-- E quando a autorizacao foi encerrada, entra tambem a RESCISAO.

WITH base AS (
    SELECT a."Código"                                   id_aut,
           a."Cod_Embarcacao"                           num_pb,
           upper(left(trim(a."Gropo_letra"), 1))        letra,
           trim(a."Gropo_letra")                        codigo_orig,
           a."Cod_Pessoa"                               cliente,
           a."Vlr_mensal"                               vlr,
           a."Dt_Autorizacao"::date                     dt_aut,
           COALESCE(a."Dt_Desautorizacao", a."Dt_Cancelamento")::date dt_fim,
           a."Dt_Cancelamento" IS NOT NULL              cancelada,
           a."Obs"                                      obs
      FROM "P_BOAT_4_Autorizados" a
     WHERE a."Vlr_mensal" > 1
       AND a."Gropo_letra" IS NOT NULL
       AND trim(a."Gropo_letra") ~ '^[A-Za-z]'
       AND a."Dt_Autorizacao" IS NOT NULL
), com_anterior AS (
    SELECT b.*,
           LAG(b.cliente) OVER (PARTITION BY b.num_pb, b.letra ORDER BY b.dt_aut, b.id_aut) cliente_ant
      FROM base b
)
INSERT INTO cota_movimento (id_cota, data, tipo, cliente_de, cliente_para, valor, observacao, criado_por)
SELECT c.id_cota,
       x.dt_aut,
       CASE WHEN x.cliente_ant IS NULL          THEN 'VENDA_ORIGINAL'
            WHEN x.cliente_ant <> x.cliente     THEN 'CESSAO'
            ELSE 'RENOVACAO' END,
       CASE WHEN x.cliente_ant IS NOT NULL AND x.cliente_ant <> x.cliente
            THEN x.cliente_ant END,
       x.cliente,
       x.vlr,
       'Importado de P_BOAT_4_Autorizados #' || x.id_aut
         || ' (codigo ' || x.codigo_orig || ')'
         || COALESCE(' - ' || NULLIF(regexp_replace(x.obs, '[\r\n]+', ' ', 'g'), ''), ''),
       'importacao 09/12/2026'
  FROM com_anterior x
  JOIN cota c ON c.num_pb = x.num_pb AND c.letra = x.letra;

-- As encerradas geram tambem a rescisao
WITH base AS (
    SELECT a."Código" id_aut, a."Cod_Embarcacao" num_pb,
           upper(left(trim(a."Gropo_letra"), 1)) letra,
           a."Cod_Pessoa" cliente,
           COALESCE(a."Dt_Desautorizacao", a."Dt_Cancelamento")::date dt_fim,
           a."Dt_Cancelamento" IS NOT NULL cancelada
      FROM "P_BOAT_4_Autorizados" a
     WHERE a."Vlr_mensal" > 1
       AND a."Gropo_letra" IS NOT NULL
       AND trim(a."Gropo_letra") ~ '^[A-Za-z]'
       AND COALESCE(a."Dt_Desautorizacao", a."Dt_Cancelamento") IS NOT NULL
)
INSERT INTO cota_movimento (id_cota, data, tipo, cliente_de, valor, observacao, criado_por)
SELECT c.id_cota, b.dt_fim, 'RESCISAO', b.cliente, NULL,
       'Encerrada em P_BOAT_4_Autorizados #' || b.id_aut
         || CASE WHEN b.cancelada THEN ' (cancelamento)' ELSE ' (desautorizacao)' END,
       'importacao 09/12/2026'
  FROM base b
  JOIN cota c ON c.num_pb = b.num_pb AND c.letra = b.letra;

COMMIT;
