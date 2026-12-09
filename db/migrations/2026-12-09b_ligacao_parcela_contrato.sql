-- V.2612090641
-- ============================================================
-- LIGACAO PARCELA <-> CONTRATO / COMPETENCIA
-- ============================================================
--
-- MOTIVO:
-- A migracao 2026-12-08c criou "Contas_Receber".id_contrato e
-- .id_contrato_item como colunas SOLTAS, sem FOREIGN KEY. Ou seja:
-- nada impedia gravar um id_contrato inexistente, e apagar um
-- contrato deixava parcelas apontando para o vazio. Falha corrigida
-- aqui.
--
-- FALTAVA TAMBEM a ligacao parcela -> competencia fiscal. Sem ela
-- nao da para responder "esta parcela corresponde a qual nota?",
-- que e o fecho do modelo contrato -> competencia -> nota.
--
-- NEM TODA CONTA TERA CONTRATO (rateio de som, orcamento avulso,
-- taxa, acerto). Por isso a ligacao e OPCIONAL e existe o campo
-- fiscal_vinculo, que distingue tres coisas hoje indistinguiveis:
--   PENDENTE     - ainda nao analisada (default)
--   VINCULADO    - ligada a um contrato
--   SEM_CONTRATO - analisada e nao tem contrato, por natureza
--   IGNORADO     - fora do escopo fiscal (acerto, estorno, erro)
-- Sem esse campo, "id_contrato IS NULL" significaria ao mesmo tempo
-- "ainda nao olhei" e "nao tem mesmo", e a conciliacao nunca fecharia.
--
-- CARDINALIDADE id_competencia:
-- Uma competencia pode ser quitada por VARIAS parcelas (lote IMOBEM:
-- 240 parcelas, uma nota na escritura). Uma parcela nao se reparte
-- entre competencias. Logo N parcelas -> 1 competencia, que e o que
-- esta coluna expressa. Se um dia uma parcela precisar cobrir varias
-- competencias, entra tabela de ligacao; hoje nao ocorre.
--
-- ============================================================

BEGIN;

-- ---------- 1. FKs que faltaram em 2026-12-08c ----------

ALTER TABLE "Contas_Receber"
    DROP CONSTRAINT IF EXISTS cr_id_contrato_fk,
    DROP CONSTRAINT IF EXISTS cr_id_contrato_item_fk,
    DROP CONSTRAINT IF EXISTS cr_id_competencia_fk;

-- Limpa eventual lixo antes de impor a FK (hoje: 0 linhas ligadas)
UPDATE "Contas_Receber" cr SET id_contrato = NULL
 WHERE cr.id_contrato IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM contrato c WHERE c.id_contrato = cr.id_contrato);

UPDATE "Contas_Receber" cr SET id_contrato_item = NULL
 WHERE cr.id_contrato_item IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM contrato_item i WHERE i.id_item = cr.id_contrato_item);

ALTER TABLE "Contas_Receber"
    ADD CONSTRAINT cr_id_contrato_fk
        FOREIGN KEY (id_contrato) REFERENCES contrato (id_contrato) ON DELETE SET NULL,
    ADD CONSTRAINT cr_id_contrato_item_fk
        FOREIGN KEY (id_contrato_item) REFERENCES contrato_item (id_item) ON DELETE SET NULL;

-- ---------- 2. Ligacao com a competencia fiscal ----------

ALTER TABLE "Contas_Receber"
    ADD COLUMN IF NOT EXISTS id_competencia integer;

ALTER TABLE "Contas_Receber"
    ADD CONSTRAINT cr_id_competencia_fk
        FOREIGN KEY (id_competencia) REFERENCES fiscal_competencia (id_competencia) ON DELETE SET NULL;

-- ---------- 3. Estado da conciliacao ----------

ALTER TABLE "Contas_Receber"
    ADD COLUMN IF NOT EXISTS fiscal_vinculo varchar(20) NOT NULL DEFAULT 'PENDENTE',
    ADD COLUMN IF NOT EXISTS fiscal_vinculo_obs text;

ALTER TABLE "Contas_Receber"
    DROP CONSTRAINT IF EXISTS cr_fiscal_vinculo_ck;

ALTER TABLE "Contas_Receber"
    ADD CONSTRAINT cr_fiscal_vinculo_ck CHECK (
        fiscal_vinculo IN ('PENDENTE','VINCULADO','SEM_CONTRATO','IGNORADO')
    );

-- Coerencia: VINCULADO exige contrato; os outros estados exigem ausencia dele
ALTER TABLE "Contas_Receber"
    DROP CONSTRAINT IF EXISTS cr_fiscal_vinculo_coerencia_ck;

ALTER TABLE "Contas_Receber"
    ADD CONSTRAINT cr_fiscal_vinculo_coerencia_ck CHECK (
        (fiscal_vinculo = 'VINCULADO' AND id_contrato IS NOT NULL)
        OR (fiscal_vinculo <> 'VINCULADO' AND id_contrato IS NULL)
    );

-- O item, quando informado, tem de pertencer ao contrato informado.
-- CHECK nao enxerga outra tabela, entao fica como trigger.
CREATE OR REPLACE FUNCTION cr_valida_item_do_contrato() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.id_contrato_item IS NOT NULL THEN
        IF NEW.id_contrato IS NULL THEN
            RAISE EXCEPTION 'id_contrato_item informado sem id_contrato (conta %)', NEW."ID";
        END IF;
        IF NOT EXISTS (SELECT 1 FROM contrato_item i
                        WHERE i.id_item = NEW.id_contrato_item
                          AND i.id_contrato = NEW.id_contrato) THEN
            RAISE EXCEPTION 'item % nao pertence ao contrato % (conta %)',
                NEW.id_contrato_item, NEW.id_contrato, NEW."ID";
        END IF;
    END IF;

    IF NEW.id_competencia IS NOT NULL THEN
        IF NOT EXISTS (SELECT 1 FROM fiscal_competencia fc
                        WHERE fc.id_competencia = NEW.id_competencia
                          AND fc.id_contrato = NEW.id_contrato) THEN
            RAISE EXCEPTION 'competencia % nao pertence ao contrato % (conta %)',
                NEW.id_competencia, NEW.id_contrato, NEW."ID";
        END IF;
    END IF;

    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS cr_valida_item_do_contrato_tg ON "Contas_Receber";
CREATE TRIGGER cr_valida_item_do_contrato_tg
    BEFORE INSERT OR UPDATE OF id_contrato, id_contrato_item, id_competencia
    ON "Contas_Receber"
    FOR EACH ROW EXECUTE FUNCTION cr_valida_item_do_contrato();

-- ---------- 4. Indices de navegacao ----------

CREATE INDEX IF NOT EXISTS cr_id_contrato_ix
    ON "Contas_Receber" (id_contrato) WHERE id_contrato IS NOT NULL;

CREATE INDEX IF NOT EXISTS cr_id_competencia_ix
    ON "Contas_Receber" (id_competencia) WHERE id_competencia IS NOT NULL;

CREATE INDEX IF NOT EXISTS cr_fiscal_vinculo_ix
    ON "Contas_Receber" (fiscal_vinculo, "Empresa") WHERE fiscal_vinculo = 'PENDENTE';

-- ---------- 5. Visao de conciliacao ----------
-- Responde "quanto falta vincular, por empresa", que e a pergunta
-- que a tela de conciliacao precisa fazer a cada abertura.

CREATE OR REPLACE VIEW vw_conciliacao_fiscal AS
SELECT cr."Empresa"                                    AS centro_custo,
       cr.fiscal_vinculo,
       COUNT(*)                                        AS parcelas,
       SUM(COALESCE(cr."Total", cr."Valor", 0))        AS valor,
       MIN(cr."Data_Vencimento")                       AS primeiro_venc,
       MAX(cr."Data_Vencimento")                       AS ultimo_venc
FROM "Contas_Receber" cr
GROUP BY cr."Empresa", cr.fiscal_vinculo;

-- ---------- 6. Documentacao do codigo de cota ----------
-- Descoberto na analise de 09/12/2026 sobre as 2.466 contas da ALLMAX:
-- o codigo real da cota e {num_pb}-{LETRA}{SUFIXO}, ex. 573-U1.
--   LETRA  = identifica a cota dentro da embarcacao. A PB 573 tem
--            exatamente 16 letras (A,D,E,F,G,H,I,P,Q,R,S,T,U,W,X,Y),
--            batendo com as 16 cotas por embarcacao.
--   SUFIXO = renovacao/temporada do mesmo cotista naquela cota
--            (573-T1 e 573-T2 sao do mesmo par de clientes;
--             576-D1/D2, 576-G1/G2, 576-Y1/Y2, 586-W1/W2 idem).
-- A descricao ANTIGA ("ALLMAX- Embarc. [573] Cota_1") gravou so o
-- sufixo e PERDEU a letra - por isso 9 clientes distintos aparecem
-- como "Cota_1". Essas 233 parcelas precisam da letra recuperada
-- pelo cliente + embarcacao antes de virarem contrato.
-- A cota e um ATIVO (16 por barco); o contrato e a CESSAO dela a um
-- cotista por um periodo. Transferencia de cota (12 casos: 573-Q1,
-- 576-E1, 576-I1, 576-T1, 586-E2, ...) gera contrato novo e o
-- anterior vira RESCINDIDO - o indice contrato_cota_uk ja permite
-- isso, pois so barra duplicata entre RASCUNHO/ATIVO.
-- NAO sao cotas: 576-Z2 (12 clientes, 1 parcela cada = rateio
-- coletivo) e os *-X4 do cliente 4138.

COMMENT ON COLUMN contrato.cota IS
    'Codigo da cota no formato LETRA+SUFIXO, ex. U1 em 573-U1. A letra identifica a cota (16 por embarcacao); o sufixo e a renovacao do cotista.';

COMMENT ON COLUMN "Contas_Receber".id_contrato IS
    'Contrato que originou a parcela. NULL quando a conta nao tem contrato (rateio, orcamento avulso, taxa) - ver fiscal_vinculo.';

COMMENT ON COLUMN "Contas_Receber".id_competencia IS
    'Competencia fiscal que esta parcela quita. Varias parcelas podem apontar para a mesma competencia (lote: 240 parcelas, 1 nota na escritura).';

COMMENT ON COLUMN "Contas_Receber".fiscal_vinculo IS
    'PENDENTE (nao analisada) | VINCULADO (tem contrato) | SEM_CONTRATO (analisada, nao tem por natureza) | IGNORADO (fora do escopo fiscal).';

COMMIT;
