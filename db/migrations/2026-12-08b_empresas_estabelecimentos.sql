-- ============================================================
-- EMPRESAS: estabelecimentos do mesmo CNPJ + saneamento do cadastro
-- V.2612081717
--
-- POR QUE:
-- A migração 2026-12-08_empresas_fiscal.sql criou um índice único de CNPJ
-- entre empresas ativas. Isso impede o desenho que o negócio exige:
-- SUMMER precisa de DOIS cadastros (MENSALIDADES, centro 6, e COMANDAS,
-- centro 7) sob o MESMO CNPJ, porque são operações com numeração de nota,
-- item de serviço e conta Asaas distintos.
--
-- O QUE MUDA:
-- 1. O único de CNPJ sai; entra um único de NOME entre as ativas — que é o
--    que de fato teria evitado o acidente de 30/10 (insert-grupos-empresas.js
--    inseriu "ALLMAX" uma segunda vez; o CNPJ era fictício, então um único
--    de CNPJ nunca o teria pego).
-- 2. Saneia as 5 linhas: 3 CNPJs reais (IMOBEM, SUMMER, ALLMAX) em 4
--    cadastros, porque SUMMER se desdobra em dois estabelecimentos.
-- 3. Vincula cada centro de custo à sua pessoa jurídica, usando o critério
--    objetivo que já existe no banco: "Centro_Custo_banco", a conta Asaas
--    que emite a cobrança.
--
-- NADA É APAGADO: a duplicata vira inativa, não sai da tabela.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. Mesmo CNPJ pode se repetir
-- ------------------------------------------------------------
-- Um CNPJ repetido agora é legítimo: são estabelecimentos/operações da mesma
-- pessoa jurídica, cada um com sua série e numeração de nota.
DROP INDEX IF EXISTS public.mae_empresa_cnpj_uk;

COMMENT ON COLUMN public.mae_empresa.cnpj IS
  'Pode repetir entre cadastros ativos: estabelecimentos da mesma PJ (ex.: SUMMER MENSALIDADES e SUMMER COMANDAS). O nome é que é único.';

-- ------------------------------------------------------------
-- 2. Saneamento dos cadastros
--    (vem ANTES do índice único de nome: hoje existem duas ALLMAX ativas,
--     e o índice não poderia ser criado com elas assim)
-- ------------------------------------------------------------

-- 2.1 ALLMAX (id 1) é a única com dados reais pendurados:
--     1.095 clientes, 6 embarcações, 25 orçamentos. Fica como está.

-- 2.2 SUMMER CTG (id 2) -> SUMMER MENSALIDADES (centro 6)
UPDATE public.mae_empresa
   SET nome = 'SUMMER MENSALIDADES',
       tipo = COALESCE(tipo, 'MARINA'),
       ativo = TRUE
 WHERE id_empresa = 2;

-- 2.3 SUMMER GRACIOSA (id 3) -> SUMMER COMANDAS (centro 7)
UPDATE public.mae_empresa
   SET nome = 'SUMMER COMANDAS',
       tipo = COALESCE(tipo, 'MARINA'),
       ativo = TRUE
 WHERE id_empresa = 3;

-- 2.4 A duplicata de ALLMAX (id 4, criada em 30/10 pelo script de carga)
--     é reaproveitada como IMOBEM, que fatura R$ 774 mil/ano e não tinha
--     cadastro nenhum. O CNPJ fictício 00.000.000/0001-01 é zerado.
-- tipo = 'OUTRO' porque a constraint chk_tipo_empresa, que já existia, só
-- aceita GESTAO_COTAS, MARINA e OUTRO — e loteamento não é nenhum dos dois
-- primeiros. Não se mexe na constraint aqui: ela é anterior a este trabalho.
UPDATE public.mae_empresa
   SET nome = 'IMOBEM',
       cnpj = NULL,
       tipo = COALESCE(tipo, 'OUTRO'),
       ativo = TRUE
 WHERE id_empresa = 4;

-- 2.5 SUMMER MARINA (id 5) é a outra linha do mesmo script: sem uso, sem
--     centro de custo e sem operação própria. Inativa (não é apagada).
UPDATE public.mae_empresa
   SET cnpj = NULL,
       ativo = FALSE
 WHERE id_empresa = 5;

-- ------------------------------------------------------------
-- 3. Centro de custo -> pessoa jurídica
-- ------------------------------------------------------------
-- Critério: a conta Asaas que emite a cobrança ("Centro_Custo_banco").
--   banco 9 -> IMOBEM   (1 IMOBEM, 3 SOL NASCENTE 01-10,
--                        4 SOL NASCENTE 11-20, 5 DOCE VIDA, 9 IMOBEM Asaas)
--   banco 6 -> SUMMER   (6 MENSAL, 7 COMANDA) — um cadastro para cada
--   banco 8 -> ALLMAX   (8 ALLMAX)
UPDATE public."Centros_Custos" SET "id_empresa" = 4 WHERE "Codigo" IN (1, 3, 4, 5, 9);
UPDATE public."Centros_Custos" SET "id_empresa" = 2 WHERE "Codigo" = 6;
UPDATE public."Centros_Custos" SET "id_empresa" = 3 WHERE "Codigo" = 7;
UPDATE public."Centros_Custos" SET "id_empresa" = 1 WHERE "Codigo" = 8;

-- Centros que não representam operação e por isso não emitem nota:
--   0 "-TODAS"  = filtro de relatório
--   2 "NÃO CONTABILIZÁVEL" = lançamentos fora do resultado
UPDATE public."Centros_Custos" SET "id_empresa" = NULL WHERE "Codigo" IN (0, 2);

-- ------------------------------------------------------------
-- 4. Nome único entre as ativas (só agora, com o cadastro já saneado)
-- ------------------------------------------------------------
-- O nome é o que distingue os cadastros na tela e nos relatórios. Repetido,
-- ninguém sabe qual é qual — foi exatamente o que aconteceu com ALLMAX em
-- 30/10. É esta a trava que faltava, não a de CNPJ.
DROP INDEX IF EXISTS public.mae_empresa_nome_uk;
CREATE UNIQUE INDEX mae_empresa_nome_uk
  ON public.mae_empresa (upper(btrim(nome)))
  WHERE ativo IS TRUE;

COMMIT;

-- ------------------------------------------------------------
-- Conferência
-- ------------------------------------------------------------
-- SELECT e.id_empresa, e.nome, e.cnpj, e.ativo,
--        string_agg(cc."Codigo"::text || '-' || cc."Descrição", ', ' ORDER BY cc."Codigo") AS centros
--   FROM public.mae_empresa e
--   LEFT JOIN public."Centros_Custos" cc ON cc."id_empresa" = e.id_empresa
--  GROUP BY 1,2,3,4 ORDER BY 1;
