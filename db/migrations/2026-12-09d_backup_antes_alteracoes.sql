-- V.2612090736
-- ============================================================
-- BACKUP DAS TABELAS ANTES DAS ALTERACOES DE 09/12/2026
-- ============================================================
--
-- MOTIVO: pedido do Diniz antes de (a) alterar em massa a descricao
-- das 7.978 contas do DOCE VIDA e (b) importar os contratos.
--
-- Copias COMPLETAS, dentro do proprio banco, no schema bkp.
-- Restaurar e um UPDATE ... FROM a partir da copia (receita no fim
-- deste arquivo). Nao use DROP/CREATE para restaurar: as FKs novas
-- (cr_id_contrato_fk, cr_id_competencia_fk) seriam perdidas.
--
-- ============================================================

BEGIN;

CREATE SCHEMA IF NOT EXISTS bkp;

-- Contas_Receber INTEIRA (42.451 linhas) - e a tabela que sera alterada
DROP TABLE IF EXISTS bkp."cr_2612090736";
CREATE TABLE bkp."cr_2612090736" AS SELECT * FROM "Contas_Receber";

-- Indice para a restauracao ser rapida
CREATE UNIQUE INDEX cr_2612090736_pk ON bkp."cr_2612090736" ("ID");

-- Tabelas do modelo fiscal (hoje pequenas, mas a importacao vai enche-las)
DROP TABLE IF EXISTS bkp."contrato_2612090736";
CREATE TABLE bkp."contrato_2612090736" AS SELECT * FROM contrato;

DROP TABLE IF EXISTS bkp."contrato_item_2612090736";
CREATE TABLE bkp."contrato_item_2612090736" AS SELECT * FROM contrato_item;

DROP TABLE IF EXISTS bkp."fiscal_competencia_2612090736";
CREATE TABLE bkp."fiscal_competencia_2612090736" AS SELECT * FROM fiscal_competencia;

DROP TABLE IF EXISTS bkp."fiscal_natureza_2612090736";
CREATE TABLE bkp."fiscal_natureza_2612090736" AS SELECT * FROM fiscal_natureza;

-- Cliente: vamos criar JOSE MARTINS FILHO e talvez outros
DROP TABLE IF EXISTS bkp."cliente_2612090736";
CREATE TABLE bkp."cliente_2612090736" AS SELECT * FROM "Cliente";

COMMENT ON SCHEMA bkp IS 'Copias de seguranca pontuais. Cada tabela traz a data/hora aaMMddHHmm no nome.';

COMMIT;

-- ============================================================
-- COMO RESTAURAR
-- ============================================================
--
-- 1) Desfazer SO a segunda linha da descricao do DOCE VIDA:
--
--    UPDATE "Contas_Receber" cr
--       SET "Descrição" = b."Descrição"
--      FROM bkp."cr_2612090736" b
--     WHERE cr."ID" = b."ID"
--       AND cr."Descrição" IS DISTINCT FROM b."Descrição";
--
-- 2) Desfazer os vinculos de contrato criados pela importacao:
--
--    UPDATE "Contas_Receber" cr
--       SET id_contrato      = b.id_contrato,
--           id_contrato_item = b.id_contrato_item,
--           id_competencia   = b.id_competencia,
--           fiscal_vinculo   = b.fiscal_vinculo
--      FROM bkp."cr_2612090736" b
--     WHERE cr."ID" = b."ID";
--
-- 3) Apagar contratos importados (as competencias caem por CASCADE):
--
--    DELETE FROM contrato WHERE origem = 'IMPORTADO';
--
-- 4) Conferir que a restauracao fechou:
--
--    SELECT COUNT(*) AS divergentes
--      FROM "Contas_Receber" cr
--      JOIN bkp."cr_2612090736" b USING ("ID")
--     WHERE cr."Descrição" IS DISTINCT FROM b."Descrição"
--        OR cr.id_contrato IS DISTINCT FROM b.id_contrato;
--
-- ============================================================
