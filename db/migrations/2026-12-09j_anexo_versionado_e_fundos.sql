-- ============================================================
-- 2026-12-09j_anexo_versionado_e_fundos.sql  -- V.2612092243
-- ============================================================
--
-- O QUE FAZ
--   1) Tira o ANEXO II da planilha e poe no banco, VERSIONADO por embarcacao.
--   2) Cria os DOIS FUNDOS que hoje existem de fato mas sem registro:
--      - REVISAO_MOTOR: o que a hora motor arrecada para as revisoes do
--        fabricante (00/06, 12/36/60, 24/48). Ja tem ~R$ 51 mil dentro.
--      - RESERVA: o fundo de R$ 100/dia de uso, para o eventual (polimento,
--        estofado, bateria, som) que a hora motor NAO cobre.
--   3) Separa, em cada hora motor, o que e REPASSE do que e RECEITA.
--
-- NADA E DESTRUTIVO: so cria tabelas e views novas. Desfazer no rodape.
--
-- DE ONDE VEM CADA PADRAO (lido do .xlsx, nao chutado)
--   ZATH_ANEXO_2026-09-26.xlsx, comparado com as outras 42 versoes:
--     E5  = D5*20%                 -> pct_limpeza = 20
--     G5  = 10+((D5+E5)/16*1.1)    -> vl_fixo_cota=10, cotas=16, agio=10%
--     G8  = G5*3                   -> fator_multipropriedade = 3
--     B49 = 156.12 + G8            -> ajuste_comercial = 156.12
--     G19 = F19 + B19              -> logistica 1,10 + aquisicao
--     F49 = G19 * 38               -> consumo_litro_hora = 38
--     F47 = G47/60                 -> prazo_meses = 60
--     E47 = F47/10                 -> horas_mes = 10   <<< o divisor que faltava
--     B47 = (E47) + 1.22           -> agio_manutencao_hora = 1.22
--
--   O 1,22 e o 156,12 NUNCA mudaram em 43 versoes (abr/2025 a set/2026),
--   enquanto o diesel foi 6,19 -> 7,59. Aqui viram campo com nome.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. ANEXO II VERSIONADO
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.anexo_tabela (
    id_anexo                SERIAL PRIMARY KEY,
    num_pb                  INTEGER NOT NULL,
    versao                  INTEGER NOT NULL,
    vigencia_inicio         DATE    NOT NULL,
    vigencia_fim            DATE,                 -- NULL = e a vigente
    -- marina
    qt_pes                  NUMERIC(10,2),
    vl_pe                   NUMERIC(10,2),
    pct_limpeza             NUMERIC(6,3)  DEFAULT 20,
    qtd_cotas               INTEGER       DEFAULT 16,
    pct_agio_marina         NUMERIC(6,3)  DEFAULT 10,
    vl_fixo_cota            NUMERIC(10,2) DEFAULT 10,
    fator_multipropriedade  NUMERIC(6,3)  DEFAULT 3,
    ajuste_comercial        NUMERIC(10,2) DEFAULT 0,
    -- combustivel
    vl_litro_aquisicao      NUMERIC(10,4),
    vl_litro_aditivo        NUMERIC(10,4) DEFAULT 0,
    vl_litro_logistica      NUMERIC(10,4) DEFAULT 0,   -- O AGIO: vira NOTA
    consumo_litro_hora      NUMERIC(10,3),
    data_cotacao_diesel     DATE,
    -- manutencao
    prazo_meses             INTEGER       DEFAULT 60,
    horas_mes               NUMERIC(10,3) DEFAULT 10,
    agio_manutencao_hora    NUMERIC(10,2) DEFAULT 0,   -- RESTRITO A GESTAO
    -- fundo de reserva
    fundo_reserva_dia       NUMERIC(10,2) DEFAULT 0,
    -- servicos avulsos da marina
    vl_limpeza_simples      NUMERIC(10,2),
    vl_limpeza_complexa     NUMERIC(10,2),
    vl_hora_fora_horario    NUMERIC(10,2),
    vl_resgate              NUMERIC(10,2),
    -- trilha
    observacao              TEXT,
    arquivo_origem          TEXT,
    criado_em               TIMESTAMP DEFAULT now(),
    criado_por              TEXT,
    CONSTRAINT anexo_versao_uk UNIQUE (num_pb, versao),
    CONSTRAINT anexo_horas_ck  CHECK (horas_mes  > 0),
    CONSTRAINT anexo_prazo_ck  CHECK (prazo_meses > 0),
    CONSTRAINT anexo_cotas_ck  CHECK (qtd_cotas  > 0),
    CONSTRAINT anexo_vig_ck    CHECK (vigencia_fim IS NULL OR vigencia_fim >= vigencia_inicio)
);

COMMENT ON COLUMN public.anexo_tabela.vl_litro_logistica IS
    'Agio de logistica por litro (R$ 1,10 em todas as 43 versoes). E RECEITA da ALLMAX: entra na base da nota.';
COMMENT ON COLUMN public.anexo_tabela.agio_manutencao_hora IS
    'Era o "+1.22" solto na formula B47. Agio sobre manutencao, RESTRITO A GESTAO (nao sai no anexo do cliente). Sendo agio, e RECEITA: entra na base da nota.';
COMMENT ON COLUMN public.anexo_tabela.ajuste_comercial IS
    'Era o "156.12". Nasceu em 2025 como troco para a mensalidade fechar em R$ 495,00 redondo (338,88 + 156,12). Ficou parado quando o pe subiu de R$39 para R$46.';
COMMENT ON COLUMN public.anexo_tabela.fator_multipropriedade IS
    'Era o "x3" do G8. NAO e repasse de custo (a marina cobra o mesmo por 1 ou 16 donos): e remuneracao de administracao, ja tributada em ADMIN_COTA.';
COMMENT ON COLUMN public.anexo_tabela.horas_mes IS
    'Horas de uso previstas por mes. E o divisor do custo de manutencao e o parametro mais sensivel da tabela. Estava implicito no "/10" da celula E47.';

-- so uma versao vigente por embarcacao
CREATE UNIQUE INDEX IF NOT EXISTS anexo_vigente_uk
    ON public.anexo_tabela (num_pb) WHERE vigencia_fim IS NULL;

CREATE INDEX IF NOT EXISTS anexo_pb_ix ON public.anexo_tabela (num_pb, vigencia_inicio DESC);

-- as linhas de revisao do fabricante
CREATE TABLE IF NOT EXISTS public.anexo_item (
    id_item         SERIAL PRIMARY KEY,
    id_anexo        INTEGER NOT NULL REFERENCES public.anexo_tabela(id_anexo) ON DELETE CASCADE,
    ordem           INTEGER DEFAULT 0,
    descricao       TEXT NOT NULL,
    periodicidade   TEXT NOT NULL,                  -- '00/06', '12/36/60', '24/48'
    ocorrencias     INTEGER NOT NULL DEFAULT 1,     -- quantas vezes no prazo
    quantidade      NUMERIC(10,3) NOT NULL DEFAULT 1,
    valor_unitario  NUMERIC(12,2) NOT NULL,
    CONSTRAINT anexo_item_oc_ck  CHECK (ocorrencias > 0),
    CONSTRAINT anexo_item_qtd_ck CHECK (quantidade > 0)
);

CREATE INDEX IF NOT EXISTS anexo_item_ix ON public.anexo_item (id_anexo, ordem);

-- ------------------------------------------------------------
-- 2. OS DERIVADOS - view, nunca coluna (foi assim que o 1,22 se perdeu)
-- ------------------------------------------------------------
CREATE OR REPLACE VIEW public.vw_anexo_calculado AS
WITH manut AS (
    SELECT id_anexo, sum(quantidade * valor_unitario * ocorrencias) AS total_prazo
      FROM public.anexo_item GROUP BY id_anexo
)
SELECT a.id_anexo, a.num_pb, a.versao, a.vigencia_inicio, a.vigencia_fim,
       (a.vigencia_fim IS NULL) AS vigente,

       -- marina
       round(a.qt_pes * a.vl_pe, 2)                                    AS marina_guarda,
       round(a.qt_pes * a.vl_pe * a.pct_limpeza / 100, 2)              AS marina_limpeza,
       round(a.qt_pes * a.vl_pe * (1 + a.pct_limpeza / 100), 2)        AS marina_total,

       -- mensalidade (ADMIN_COTA)
       round(a.vl_fixo_cota
             + (a.qt_pes * a.vl_pe * (1 + a.pct_limpeza/100) / a.qtd_cotas)
               * (1 + a.pct_agio_marina/100), 2)                       AS mensal_unidade,
       round(a.ajuste_comercial
             + a.fator_multipropriedade
               * (a.vl_fixo_cota
                  + (a.qt_pes * a.vl_pe * (1 + a.pct_limpeza/100) / a.qtd_cotas)
                    * (1 + a.pct_agio_marina/100)), 2)                 AS mensalidade,

       -- combustivel
       round(a.vl_litro_aquisicao + a.vl_litro_aditivo, 4)             AS litro_custo,
       round(a.vl_litro_logistica, 4)                                  AS litro_agio,
       round(a.vl_litro_aquisicao + a.vl_litro_aditivo
             + a.vl_litro_logistica, 4)                                AS litro_total,
       round((a.vl_litro_aquisicao + a.vl_litro_aditivo
              + a.vl_litro_logistica) * a.consumo_litro_hora, 2)       AS combustivel_hora,

       -- manutencao
       COALESCE(m.total_prazo, 0)                                      AS manutencao_prazo,
       round(COALESCE(m.total_prazo,0) / a.prazo_meses, 2)             AS manutencao_mes,
       round(COALESCE(m.total_prazo,0) / a.prazo_meses / a.horas_mes
             + a.agio_manutencao_hora, 3)                              AS manutencao_hora,

       -- HORA MOTOR
       round((a.vl_litro_aquisicao + a.vl_litro_aditivo + a.vl_litro_logistica)
               * a.consumo_litro_hora
             + COALESCE(m.total_prazo,0) / a.prazo_meses / a.horas_mes
             + a.agio_manutencao_hora, 2)                              AS hora_motor,

       -- A SEPARACAO FISCAL: o que e repasse e o que e nota
       round(a.vl_litro_logistica * a.consumo_litro_hora
             + a.agio_manutencao_hora, 2)                              AS hm_base_nota,
       round((a.vl_litro_aquisicao + a.vl_litro_aditivo) * a.consumo_litro_hora, 2)
                                                                       AS hm_repasse_combustivel,
       round(COALESCE(m.total_prazo,0) / a.prazo_meses / a.horas_mes, 2)
                                                                       AS hm_provisao_revisao,
       a.fundo_reserva_dia
  FROM public.anexo_tabela a
  LEFT JOIN manut m ON m.id_anexo = a.id_anexo;

COMMENT ON VIEW public.vw_anexo_calculado IS
    'Derivados do ANEXO II. hm_base_nota = o que vira nota (logistica + agio de manutencao); hm_repasse_combustivel e hm_provisao_revisao = valores de terceiros.';

-- ------------------------------------------------------------
-- 3. OS DOIS FUNDOS
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fundo (
    id_fundo    SERIAL PRIMARY KEY,
    tipo        TEXT    NOT NULL,
    num_pb      INTEGER NOT NULL,
    id_cota     INTEGER REFERENCES public.cota(id_cota) ON DELETE SET NULL,
    aberto_em   DATE    NOT NULL DEFAULT CURRENT_DATE,
    encerrado_em DATE,
    observacao  TEXT,
    CONSTRAINT fundo_tipo_ck CHECK (tipo IN ('REVISAO_MOTOR', 'RESERVA')),
    CONSTRAINT fundo_uk UNIQUE (tipo, num_pb, id_cota)
);

COMMENT ON TABLE public.fundo IS
    'REVISAO_MOTOR: arrecadado dentro da hora motor para as revisoes do ANEXO II (previsivel). RESERVA: R$/dia de uso para o eventual que a hora motor nao cobre (polimento, estofado, bateria, som). Nenhum dos dois e receita: sao valores de terceiros.';
COMMENT ON COLUMN public.fundo.id_cota IS
    'NULL = saldo da embarcacao inteira. Preenchido = parte daquela cota, para prestacao de contas e devolucao no fim do contrato.';

CREATE TABLE IF NOT EXISTS public.fundo_movimento (
    id_mov       SERIAL PRIMARY KEY,
    id_fundo     INTEGER NOT NULL REFERENCES public.fundo(id_fundo) ON DELETE CASCADE,
    data         DATE    NOT NULL DEFAULT CURRENT_DATE,
    tipo         TEXT    NOT NULL,
    valor        NUMERIC(14,2) NOT NULL,     -- + entra, - sai
    descricao    TEXT,
    -- de onde veio / para onde foi
    id_parcela   BIGINT,                     -- Contas_Receber."Codigo"
    id_extrato   INTEGER REFERENCES public.bank_extratos(id) ON DELETE SET NULL,
    id_orcamento INTEGER,
    criado_em    TIMESTAMP DEFAULT now(),
    criado_por   TEXT,
    CONSTRAINT fundo_mov_tipo_ck CHECK (tipo IN ('APORTE','USO','DEVOLUCAO','AJUSTE','SALDO_INICIAL')),
    CONSTRAINT fundo_mov_sinal_ck CHECK (
        (tipo IN ('APORTE','SALDO_INICIAL') AND valor > 0) OR
        (tipo IN ('USO','DEVOLUCAO')        AND valor < 0) OR
        (tipo = 'AJUSTE'))
);

CREATE INDEX IF NOT EXISTS fundo_mov_ix  ON public.fundo_movimento (id_fundo, data);
CREATE INDEX IF NOT EXISTS fundo_mov_ext ON public.fundo_movimento (id_extrato) WHERE id_extrato IS NOT NULL;

CREATE OR REPLACE VIEW public.vw_fundo_saldo AS
SELECT f.id_fundo, f.tipo, f.num_pb, f.id_cota, c.codigo AS cota,
       count(m.id_mov)                                            AS movimentos,
       COALESCE(sum(m.valor) FILTER (WHERE m.valor > 0), 0)        AS entrou,
       COALESCE(sum(-m.valor) FILTER (WHERE m.valor < 0), 0)       AS saiu,
       COALESCE(sum(m.valor), 0)                                   AS saldo,
       max(m.data)                                                 AS ultimo_movimento
  FROM public.fundo f
  LEFT JOIN public.cota c           ON c.id_cota  = f.id_cota
  LEFT JOIN public.fundo_movimento m ON m.id_fundo = f.id_fundo
 WHERE f.encerrado_em IS NULL
 GROUP BY f.id_fundo, f.tipo, f.num_pb, f.id_cota, c.codigo;

COMMENT ON VIEW public.vw_fundo_saldo IS
    'Saldo de cada fundo. Enquanto o saldo nao for conferivel aqui, os ~R$ 51 mil de provisao sao deducao minha, nao numero da empresa.';

-- ------------------------------------------------------------
-- 4. A PARCELA DE HORA MOTOR APONTA PARA A VERSAO QUE A GEROU
-- ------------------------------------------------------------
ALTER TABLE public."Contas_Receber"
    ADD COLUMN IF NOT EXISTS id_anexo INTEGER REFERENCES public.anexo_tabela(id_anexo);

COMMENT ON COLUMN public."Contas_Receber".id_anexo IS
    'Versao do ANEXO II que gerou a parcela. Sem isso, a cobranca de agosto so se defende com a tabela de hoje.';

CREATE INDEX IF NOT EXISTS cr_anexo_ix ON public."Contas_Receber" (id_anexo) WHERE id_anexo IS NOT NULL;

COMMIT;

-- ============================================================
-- DESFAZER (nenhum dado antigo e tocado)
-- ------------------------------------------------------------
-- ALTER TABLE public."Contas_Receber" DROP COLUMN IF EXISTS id_anexo;
-- DROP VIEW  IF EXISTS public.vw_fundo_saldo;
-- DROP VIEW  IF EXISTS public.vw_anexo_calculado;
-- DROP TABLE IF EXISTS public.fundo_movimento;
-- DROP TABLE IF EXISTS public.fundo;
-- DROP TABLE IF EXISTS public.anexo_item;
-- DROP TABLE IF EXISTS public.anexo_tabela;
-- ============================================================
