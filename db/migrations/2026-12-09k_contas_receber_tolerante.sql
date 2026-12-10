-- ============================================================
-- 2026-12-09k_contas_receber_tolerante.sql  -- V.2612092319
-- ============================================================
--
-- POR QUE EXISTE
--   Auditoria de 09/12/2026 nas alteracoes que Contas_Receber sofreu hoje.
--   A pergunta do Diniz: as outras aplicacoes (Access por ODBC, robo do
--   WhatsApp, Asaas, rotas do Ricardo) continuam conseguindo gerar parcela?
--
--   Resposta: SIM para quem nao conhece as colunas novas. Mas achei UM
--   caso que quebra de verdade, e e justo o do Access.
--
-- O CASO QUE QUEBRA
--   fiscal_vinculo e NOT NULL DEFAULT 'PENDENTE'. O default so vale quando
--   a coluna e OMITIDA. O Access, com a tabela vinculada ATUALIZADA, manda
--   todas as colunas que conhece, e manda NULL EXPLICITO nas vazias.
--   Testado contra o banco real:
--
--     INSERT ... (fiscal_vinculo) VALUES (NULL)   -> FALHA
--     UPDATE ... SET fiscal_vinculo = NULL        -> FALHA
--
--   Hoje nao quebra ninguem porque os links do Access sao anteriores a
--   coluna. Quebra no dia em que alguem clicar em "Atualizar vinculos" -
--   e ai o erro aparece longe daqui, sem ninguem ligar uma coisa a outra.
--
-- O QUE ESTA MIGRACAO FAZ
--   Ensina a trigger que ja existe a consertar o NULL em vez de recusar:
--     1) fiscal_vinculo NULL  -> 'PENDENTE'
--     2) id_contrato informado com fiscal_vinculo ainda 'PENDENTE'
--        -> 'VINCULADO' (o CHECK de coerencia exige isso; sem o ajuste,
--           qualquer codigo novo que preencha id_contrato e esqueca o
--           fiscal_vinculo leva um erro que nao explica nada)
--
--   NADA e afrouxado: o NOT NULL, o CHECK de valores e o CHECK de
--   coerencia continuam todos de pe. A trigger so chega antes deles.
--
-- NAO MUDA NENHUMA LINHA EXISTENTE. So a funcao da trigger.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION public.cr_valida_item_do_contrato()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    -- (1) NULL explicito no fiscal_vinculo: o Access manda assim quando o
    --     campo esta vazio no formulario. Vale o mesmo que omitir.
    IF NEW.fiscal_vinculo IS NULL THEN
        NEW.fiscal_vinculo := 'PENDENTE';
    END IF;

    -- (2) quem informa id_contrato esta vinculando: poupa o CHECK de
    --     coerencia de derrubar codigo que so esqueceu de dizer isso.
    IF NEW.id_contrato IS NOT NULL AND NEW.fiscal_vinculo = 'PENDENTE' THEN
        NEW.fiscal_vinculo := 'VINCULADO';
    END IF;

    -- daqui para baixo, identico ao que ja estava valendo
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
$function$;

COMMENT ON FUNCTION public.cr_valida_item_do_contrato() IS
    'Valida contrato/item/competencia da parcela e tolera NULL explicito em fiscal_vinculo, que e como o Access manda campo vazio por ODBC.';

COMMIT;

-- ============================================================
-- DESFAZER: reinstalar a versao sem os dois IF do topo
--           (a de 2026-12-09, migracao "d").
-- ============================================================
