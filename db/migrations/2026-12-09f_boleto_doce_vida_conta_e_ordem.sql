-- V.2612090736
-- ============================================================
-- DOCE VIDA: segunda linha "por conta e ordem" na descrição
-- ============================================================
--
-- PEDIDO DO DINIZ (09/12/2026): "basta adicionar na descrição das
-- contas do DOCE VIDA, como uma segunda linha (quebra de linha +
-- dizeres), que passa a constar no boleto".
--
-- POR QUÊ: o contrato de 11/04/2014, cláusula 5ª § único, declara que
-- a IMOBEM "fica isenta de qualquer compromisso com os associados,
-- uma vez que a relação jurídica ora pactuada é estritamente entre as
-- partes contratantes". O boleto em nome da IMOBEM contra o associado
-- sugere uma relação direta que o próprio contrato nega. A segunda
-- linha corrige o documento sem mexer no fluxo de cobrança.
--
-- NÃO muda o fluxo: a cláusula 5ª OBRIGA a IMOBEM a emitir as fichas
-- de compensação aos associados. Trocar por boleto único à associação
-- exigiria aditivo contratual. Emitir ficha não é emitir nota.
--
-- ALCANCE: todas as 7.978 contas do CC 5, como pedido. Destas, 1.645
-- estão em aberto e 656 têm vencimento futuro - são as que ainda vão
-- gerar boleto. As demais recebem a linha por consistência documental.
--
-- SEGURANÇA:
--   - só altera quem AINDA NÃO tem a linha (idempotente: rodar de novo
--     não duplica)
--   - preserva a descrição original integralmente, só acrescenta
--   - cópia completa em bkp."cr_2612090736" (42.451 linhas)
--   - para desfazer:
--       UPDATE "Contas_Receber" cr SET "Descrição" = b."Descrição"
--         FROM bkp."cr_2612090736" b
--        WHERE cr."ID" = b."ID" AND cr."Empresa" = 5;
--
-- ============================================================

BEGIN;

-- Guarda: não rodar se o backup não existir
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.tables
                    WHERE table_schema='bkp' AND table_name='cr_2612090736') THEN
        RAISE EXCEPTION 'Backup bkp.cr_2612090736 nao encontrado. Rode 2026-12-09d primeiro.';
    END IF;
END $$;

UPDATE "Contas_Receber"
   SET "Descrição" = "Descrição" || E'\npor conta e ordem da Associação dos Moradores Doce Vida'
 WHERE "Empresa" = 5
   AND "Descrição" IS NOT NULL
   AND "Descrição" NOT LIKE '%conta e ordem%';

-- Confere o resultado antes de confirmar
DO $$
DECLARE
    v_com    bigint;
    v_sem    bigint;
    v_dupli  bigint;
BEGIN
    SELECT COUNT(*) FILTER (WHERE "Descrição" LIKE '%conta e ordem%'),
           COUNT(*) FILTER (WHERE "Descrição" NOT LIKE '%conta e ordem%'),
           COUNT(*) FILTER (WHERE (length("Descrição")
                  - length(replace("Descrição",'conta e ordem',''))) / 13 > 1)
      INTO v_com, v_sem, v_dupli
      FROM "Contas_Receber" WHERE "Empresa" = 5;

    RAISE NOTICE 'DOCE VIDA: % com a linha, % sem, % duplicadas', v_com, v_sem, v_dupli;

    IF v_dupli > 0 THEN
        RAISE EXCEPTION 'A linha foi duplicada em % contas - abortado', v_dupli;
    END IF;
END $$;

COMMIT;
