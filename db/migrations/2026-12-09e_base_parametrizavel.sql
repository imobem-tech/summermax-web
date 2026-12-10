-- V.2612090736
-- ============================================================
-- BASE DE CALCULO PARAMETRIZAVEL POR CONTRATO
-- ============================================================
--
-- PEDIDO DO DINIZ (09/12/2026):
-- "quero deixar parametrizavel, para eventualmente eu alterar isso
--  para 6% ou para cheio"
--
-- O QUE JA ERA PARAMETRIZAVEL:
--   - fiscal_natureza.percentual_padrao  (o padrao da natureza)
--   - contrato_item.percentual_comissao  (sobrepoe por contrato)
--
-- O QUE FALTAVA (e entra aqui):
--   - contrato_item.base_calculo -> permite trocar COMISSAO <-> INTEGRAL
--     em UM contrato, sem mexer na natureza nem nos outros contratos.
--
-- Sem esta coluna, trocar para "cheio" obrigaria a alterar a natureza,
-- o que mudaria TODOS os contratos dela de uma vez. Agora a decisao e
-- por contrato, e a natureza so da o padrao.
--
-- COMO MUDAR, depois desta migracao:
--   a) so este contrato para 6%:
--      UPDATE contrato_item SET percentual_comissao = 6 WHERE id_item = X;
--   b) so este contrato para o valor CHEIO:
--      UPDATE contrato_item SET base_calculo = 'INTEGRAL' WHERE id_item = X;
--   c) voltar ao padrao da natureza:
--      UPDATE contrato_item SET base_calculo = NULL, percentual_comissao = NULL
--       WHERE id_item = X;
--   d) mudar o padrao de TODOS os futuros:
--      UPDATE fiscal_natureza SET percentual_padrao = 10 WHERE codigo = '...';
--
-- Nada precisa ser recalculado: o modelo grava valor_bruto (movimentado)
-- e valor (tributavel) lado a lado em contrato_item e fiscal_competencia.
--
-- ============================================================

BEGIN;

-- ---------- 1. base_calculo por item de contrato ----------

ALTER TABLE contrato_item
    ADD COLUMN IF NOT EXISTS base_calculo varchar(10);

ALTER TABLE contrato_item
    DROP CONSTRAINT IF EXISTS contrato_item_base_ck;

ALTER TABLE contrato_item
    ADD CONSTRAINT contrato_item_base_ck CHECK (
        base_calculo IS NULL OR base_calculo IN ('INTEGRAL','COMISSAO')
    );

COMMENT ON COLUMN contrato_item.base_calculo IS
    'Sobrepoe fiscal_natureza.base_calculo SO neste contrato. NULL = usa o padrao da natureza.';

COMMENT ON COLUMN contrato_item.percentual_comissao IS
    'Sobrepoe fiscal_natureza.percentual_padrao SO neste contrato. NULL = usa o padrao da natureza.';

-- ---------- 2. Visao que resolve a base efetiva ----------
-- Evita repetir o COALESCE em cada consulta e em cada rota.

CREATE OR REPLACE VIEW vw_contrato_item_efetivo AS
SELECT i.id_item,
       i.id_contrato,
       i.id_natureza,
       i.descricao,
       i.valor_total,
       i.valor_mensal,
       i.valor_bruto,
       i.qtd_competencias,
       i.inicio_competencia,
       i.fim_competencia,
       i.gera_nota,
       i.ativo,
       n.codigo                                            AS natureza_codigo,
       n.nome                                              AS natureza_nome,
       n.documento,
       n.regra_competencia,
       COALESCE(i.base_calculo, n.base_calculo)            AS base_efetiva,
       COALESCE(i.percentual_comissao, n.percentual_padrao) AS percentual_efetivo,
       (i.base_calculo IS NOT NULL
        OR i.percentual_comissao IS NOT NULL)              AS tem_sobreposicao
FROM contrato_item i
JOIN fiscal_natureza n ON n.id_natureza = i.id_natureza;

COMMENT ON VIEW vw_contrato_item_efetivo IS
    'Item de contrato com a base e o percentual JA resolvidos: o do contrato quando existe, senao o da natureza.';

-- ---------- 3. SOL NASCENTE: 6% -> 10% ----------
--
-- DIVERGENCIA REGISTRADA: a minuta do Contrato de Gestao de Carteira de
-- 20/03/2012 enviada em 09/12/2026 diz, na clausula 6a, "o percentual de
-- 6% (seis por cento)". O Diniz informou 10% e determinou 10%.
-- Como o documento enviado e MINUTA, e provavel que a via assinada traga
-- 10%. CONFERIR O CONTRATO ASSINADO: e ele que sustenta a base perante o
-- fisco, e uma divergencia entre o percentual praticado e o contratado e
-- exatamente o tipo de coisa que derruba a tese da base reduzida.

UPDATE fiscal_natureza
   SET percentual_padrao = 10.00,
       nome = 'Gestao de carteira de clientes imobiliarios (honorarios de 10%)',
       observacao = observacao
           || E'\n\n--- PERCENTUAL (09/12/2026) ---'
           || E'\nDefinido em 10% por determinacao do Diniz.'
           || E'\nATENCAO: a MINUTA de 20/03/2012 enviada diz 6% na clausula 6a.'
           || E'\nConferir a via ASSINADA - o percentual praticado precisa bater'
           || E'\ncom o contratado, senao a base reduzida fica vulneravel.'
           || E'\nPara trocar: fiscal_natureza.percentual_padrao (padrao geral) ou'
           || E'\ncontrato_item.percentual_comissao (so um contrato).'
 WHERE codigo = 'GESTAO_CARTEIRA';

COMMIT;
