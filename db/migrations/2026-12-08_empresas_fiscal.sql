-- ============================================================
-- EMPRESAS: dados fiscais, vínculo com centro de custo e segredos
-- V.2612080858
--
-- Por quê: a emissão de nota fiscal (NFS-e/NF-e) exige dados do emitente que
-- não existem em lugar nenhum hoje. "mae_empresa" tinha só nome e um CNPJ
-- fictício; "Centros_Custos" é centro de custo contábil, não pessoa jurídica.
--
-- Decisão (08/12/2026): mae_empresa passa a ser a dona dos dados fiscais.
-- "Centros_Custos" NÃO é alterada na sua estrutura atual nem nos seus dados —
-- ela só ganha a coluna "id_empresa" para dizer a qual PJ cada CC pertence.
-- Motivo de não abandonar a CC agora: ~43 mil linhas de "Contas_Receber"
-- apontam para ela, o Access tem tabelas vinculadas por ODBC e o bot
-- calendario-boat lê a API_Key do Asaas dela em produção.
--
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. mae_empresa: identificação fiscal
-- ------------------------------------------------------------
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS nome_fantasia           VARCHAR(120);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS inscricao_municipal     VARCHAR(30);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS inscricao_estadual      VARCHAR(30);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS regime_tributario       VARCHAR(30);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS optante_simples         BOOLEAN DEFAULT false;
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS incentivo_fiscal        BOOLEAN DEFAULT false;
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS cnae_principal          VARCHAR(10);

-- ------------------------------------------------------------
-- 2. mae_empresa: endereço do emitente
--    end_codigo_ibge é OBRIGATÓRIO na DPS da NFS-e nacional
-- ------------------------------------------------------------
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS end_logradouro          VARCHAR(150);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS end_numero              VARCHAR(20);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS end_complemento         VARCHAR(60);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS end_bairro              VARCHAR(80);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS end_municipio           VARCHAR(80);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS end_uf                  CHAR(2);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS end_cep                 VARCHAR(9);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS end_codigo_ibge         VARCHAR(7);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS telefone                VARCHAR(20);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS email                   VARCHAR(120);

-- ------------------------------------------------------------
-- 3. mae_empresa: parâmetros de emissão
-- ------------------------------------------------------------
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS emite_nfse              BOOLEAN DEFAULT false;
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS nfse_ambiente           VARCHAR(20) DEFAULT 'RESTRITA';
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS nfse_provedor           VARCHAR(30);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS nfse_serie              VARCHAR(5);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS nfse_proximo_numero     INTEGER;
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS item_lista_servico      VARCHAR(10);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS cod_tributacao_municipio VARCHAR(20);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS aliquota_iss            NUMERIC(5,2);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS certificado_arquivo     VARCHAR(200);
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS certificado_validade    DATE;
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS observacoes_fiscais     TEXT;
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS atualizado_em           TIMESTAMP;
ALTER TABLE public.mae_empresa ADD COLUMN IF NOT EXISTS usuario_atualizacao     INTEGER;

-- Regime tributário: só os valores previstos (NULL = ainda não informado)
ALTER TABLE public.mae_empresa DROP CONSTRAINT IF EXISTS mae_empresa_regime_ck;
ALTER TABLE public.mae_empresa ADD CONSTRAINT mae_empresa_regime_ck
  CHECK (regime_tributario IS NULL OR regime_tributario IN
         ('MEI', 'SIMPLES_NACIONAL', 'LUCRO_PRESUMIDO', 'LUCRO_REAL', 'IMUNE_ISENTA'));

-- Ambiente de emissão: produção ou produção restrita (testes)
ALTER TABLE public.mae_empresa DROP CONSTRAINT IF EXISTS mae_empresa_ambiente_ck;
ALTER TABLE public.mae_empresa ADD CONSTRAINT mae_empresa_ambiente_ck
  CHECK (nfse_ambiente IS NULL OR nfse_ambiente IN ('PRODUCAO', 'RESTRITA'));

-- Um CNPJ não pode se repetir entre empresas ATIVAS (inativas ficam livres,
-- porque hoje há linhas duplicadas de ALLMAX e SUMMER a sanear pela tela)
DROP INDEX IF EXISTS public.mae_empresa_cnpj_uk;
CREATE UNIQUE INDEX mae_empresa_cnpj_uk
  ON public.mae_empresa (regexp_replace(cnpj, '[^0-9]', '', 'g'))
  WHERE ativo IS TRUE AND cnpj IS NOT NULL AND cnpj <> '';

-- ------------------------------------------------------------
-- 4. Centros_Custos: a qual pessoa jurídica cada centro pertence
--    (coluna NOVA — a coluna "Empresa" existente é redundante com "Codigo"
--     e é lida pelo Access e pelo bot, por isso não se toca nela)
-- ------------------------------------------------------------
ALTER TABLE public."Centros_Custos" ADD COLUMN IF NOT EXISTS "id_empresa" INTEGER;

ALTER TABLE public."Centros_Custos" DROP CONSTRAINT IF EXISTS centros_custos_id_empresa_fk;
ALTER TABLE public."Centros_Custos" ADD CONSTRAINT centros_custos_id_empresa_fk
  FOREIGN KEY ("id_empresa") REFERENCES public.mae_empresa (id_empresa)
  ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS centros_custos_id_empresa_ix
  ON public."Centros_Custos" ("id_empresa");

-- ------------------------------------------------------------
-- 5. Segredos por empresa (API keys, tokens, senha do certificado)
--    Tabela separada de propósito: o valor nunca sai pela API; a tela
--    mostra só os 4 últimos caracteres.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.mae_empresa_segredo (
  id                   SERIAL PRIMARY KEY,
  id_empresa           INTEGER NOT NULL REFERENCES public.mae_empresa (id_empresa) ON DELETE CASCADE,
  chave                VARCHAR(40) NOT NULL,
  valor                TEXT NOT NULL,
  ultimos4             VARCHAR(4),
  atualizado_em        TIMESTAMP DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo'),
  usuario_atualizacao  INTEGER,
  CONSTRAINT mae_empresa_segredo_uk UNIQUE (id_empresa, chave)
);

COMMENT ON TABLE  public.mae_empresa_segredo IS 'Credenciais por empresa. O valor NUNCA é devolvido pela API — só ultimos4.';
COMMENT ON COLUMN public.mae_empresa_segredo.chave IS 'asaas_api_key | nfse_token | certificado_senha';

-- ------------------------------------------------------------
-- 6. mae_config: chave única por grupo/empresa
--    (a tabela já existia como chave/valor; faltava a garantia de unicidade)
-- ------------------------------------------------------------
DROP INDEX IF EXISTS public.mae_config_chave_uk;
CREATE UNIQUE INDEX mae_config_chave_uk
  ON public.mae_config (COALESCE(id_grupo, 0), COALESCE(id_empresa, 0), chave);

COMMIT;
