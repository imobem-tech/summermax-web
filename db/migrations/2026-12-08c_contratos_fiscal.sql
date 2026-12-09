-- ============================================================
-- CONTRATOS E COMPETÊNCIAS FISCAIS — V.2612082142
--
-- Por quê: hoje a nota fiscal não tem de onde nascer. "Contas_Receber" guarda
-- o que se cobra, não o que se vende: a cessão de uso das cotas da ALLMAX
-- (R$ 209 mil por cotista) NÃO EXISTE em conta nenhuma — lá só estão as
-- mensalidades de administração de ~R$ 500. Se a nota saísse do recebimento,
-- a receita principal da ALLMAX nunca seria tributada.
--
-- Decisão (08/12/2026): a nota nasce do CONTRATO + COMPETÊNCIA, nunca do
-- recebimento. O contrato diz o que foi vendido; a competência diz em que mês
-- aquilo vira fato gerador; a conta diz quando entra o dinheiro. São três
-- coisas distintas e o sistema passa a tratá-las assim.
--
-- Modelo da ALLMAX (contrato ZATH 01, orientação do contador):
--   cessão de uso de cota = locação de bem móvel, 1/60 do contrato por mês,
--   sem ISS (item 3.01 da LC 116 foi VETADO + Súmula Vinculante 31 do STF).
--   A mensalidade de administração é serviço separado (item 17.12), com ISS.
--
-- Nada aqui altera tabela existente além de DUAS colunas novas, nulas, em
-- "Contas_Receber". Idempotente: pode rodar mais de uma vez.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. CATÁLOGO DE NATUREZAS FISCAIS
--    O "tipo de negócio" do ponto de vista da nota: que documento sai,
--    sob que item da lista, com ou sem ISS, e em que ritmo.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fiscal_natureza (
  id_natureza              SERIAL PRIMARY KEY,
  codigo                   VARCHAR(30)  NOT NULL,
  nome                     VARCHAR(120) NOT NULL,
  documento                VARCHAR(20)  NOT NULL,
  base_legal               TEXT,
  item_lista_servico       VARCHAR(10),
  cod_tributacao_municipio VARCHAR(20),
  cod_nacional             VARCHAR(20),
  cnbs                     VARCHAR(12),
  iss_incide               BOOLEAN      NOT NULL DEFAULT true,
  aliquota_iss             NUMERIC(5,2),
  local_incidencia         VARCHAR(20)  NOT NULL DEFAULT 'SEDE',
  regra_competencia        VARCHAR(30)  NOT NULL,
  obrigatorio_desde        DATE,
  exige_inscricao_estadual BOOLEAN      NOT NULL DEFAULT false,
  observacao               TEXT,
  ativo                    BOOLEAN      NOT NULL DEFAULT true,
  CONSTRAINT fiscal_natureza_codigo_uk UNIQUE (codigo),
  CONSTRAINT fiscal_natureza_doc_ck CHECK (documento IN ('NFSE','NFE_ABI','NFCE','NFE','RECIBO','SEM_NOTA')),
  CONSTRAINT fiscal_natureza_local_ck CHECK (local_incidencia IN ('SEDE','PRESTACAO','IMOVEL')),
  CONSTRAINT fiscal_natureza_regra_ck CHECK (regra_competencia IN
      ('FRACAO_PRAZO','MENSAL','POR_PARCELA','NA_ESCRITURA','NA_ENTREGA','NAO_SE_APLICA'))
);

COMMENT ON TABLE  public.fiscal_natureza IS 'Como cada tipo de negócio vira documento fiscal. Catálogo, não cadastro do usuário.';
COMMENT ON COLUMN public.fiscal_natureza.regra_competencia IS
  'FRACAO_PRAZO = valor total ÷ prazo, uma competência por mês (cessão de cota, 1/60) | '
  'MENSAL = valor fixo por mês enquanto o contrato vive (administração, guarda) | '
  'POR_PARCELA = cada parcela recebida é um fato gerador | '
  'NA_ESCRITURA = documento único na lavratura (venda de lote) | '
  'NA_ENTREGA = no ato (bar)';
COMMENT ON COLUMN public.fiscal_natureza.cod_nacional IS
  'Código da tabela nacional de serviços (obrigatória a partir de 01/01/2027). 99.04.01 = locação de bem móvel — CONFERIR na tabela oficial antes de emitir.';
COMMENT ON COLUMN public.fiscal_natureza.local_incidencia IS
  'Onde o ISS é devido: SEDE do prestador (regra geral) | PRESTACAO (item 11.01 — onde a embarcação é guardada) | IMOVEL';

-- ------------------------------------------------------------
-- 2. CONTRATO
--    Um contrato por cliente/negócio. É ele que faz a nota existir,
--    mesmo que o cliente nunca pague.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.contrato (
  id_contrato          SERIAL PRIMARY KEY,
  id_empresa           INTEGER      NOT NULL REFERENCES public.mae_empresa (id_empresa),
  codigo_cliente       INTEGER      NOT NULL,
  numero               VARCHAR(40),
  data_assinatura      DATE         NOT NULL,
  prazo_meses          INTEGER,
  data_inicio_fruicao  DATE,
  valor_total          NUMERIC(14,2),
  num_pb               INTEGER,
  cota                 VARCHAR(20),
  qtd_tnu              NUMERIC(6,3),
  tnu_total            INTEGER,
  status               VARCHAR(20)  NOT NULL DEFAULT 'RASCUNHO',
  origem               VARCHAR(20)  NOT NULL DEFAULT 'MANUAL',
  conferido            BOOLEAN      NOT NULL DEFAULT false,
  conferido_em         TIMESTAMP,
  conferido_por        VARCHAR(80),
  observacao           TEXT,
  criado_em            TIMESTAMP    DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo'),
  criado_por           VARCHAR(80),
  atualizado_em        TIMESTAMP,
  atualizado_por       VARCHAR(80),
  id_grupo             INTEGER      DEFAULT 1,
  CONSTRAINT contrato_status_ck CHECK (status IN ('RASCUNHO','ATIVO','QUITADO','RESCINDIDO','CANCELADO')),
  CONSTRAINT contrato_origem_ck CHECK (origem IN ('MANUAL','IMPORTADO')),
  CONSTRAINT contrato_prazo_ck  CHECK (prazo_meses IS NULL OR (prazo_meses BETWEEN 1 AND 480))
);

COMMENT ON TABLE  public.contrato IS 'Contrato de negócio. A nota fiscal nasce daqui + da competência, nunca do recebimento.';
COMMENT ON COLUMN public.contrato.data_inicio_fruicao IS
  'Quando o cessionário passou a poder usar o bem. Na ALLMAX é a data da 1ª cota daquela embarcação: é ela que define o divisor (60 meses contados do início do grupo, não da assinatura deste contrato).';
COMMENT ON COLUMN public.contrato.num_pb IS 'P_BOAT_1_Embarcacao."Num_PB" (566, 573, 576, 586) — é o número que as descrições de Contas_Receber já usam entre colchetes, NÃO o "Código" da tabela.';
COMMENT ON COLUMN public.contrato.qtd_tnu IS 'Quantas TNU (cotas) este contrato comprou. 16 TNU = embarcação inteira; 1 TNU = 6,25%.';
COMMENT ON COLUMN public.contrato.conferido IS 'Contrato importado em massa só vira fonte de nota depois de alguém abrir e validar um a um.';

CREATE INDEX IF NOT EXISTS contrato_cliente_ix  ON public.contrato (codigo_cliente);
CREATE INDEX IF NOT EXISTS contrato_empresa_ix  ON public.contrato (id_empresa, status);
CREATE INDEX IF NOT EXISTS contrato_num_pb_ix   ON public.contrato (num_pb) WHERE num_pb IS NOT NULL;

-- Não deixa cadastrar duas vezes a mesma cota da mesma embarcação
DROP INDEX IF EXISTS public.contrato_cota_uk;
CREATE UNIQUE INDEX contrato_cota_uk
  ON public.contrato (num_pb, upper(btrim(cota)))
  WHERE num_pb IS NOT NULL AND cota IS NOT NULL AND status IN ('RASCUNHO','ATIVO');

-- ------------------------------------------------------------
-- 3. ITENS DO CONTRATO
--    Um contrato tem pernas de naturezas fiscais DIFERENTES. O ZATH 01 tem
--    três: cessão de uso (sem ISS), administração (com ISS) e hora/motor.
--    Cada uma vira um documento diferente, por isso item separado.
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.contrato_item (
  id_item             SERIAL PRIMARY KEY,
  id_contrato         INTEGER      NOT NULL REFERENCES public.contrato (id_contrato) ON DELETE CASCADE,
  id_natureza         INTEGER      NOT NULL REFERENCES public.fiscal_natureza (id_natureza),
  descricao           VARCHAR(200) NOT NULL,
  valor_total         NUMERIC(14,2),
  valor_mensal        NUMERIC(14,2),
  qtd_competencias    INTEGER,
  inicio_competencia  DATE,
  fim_competencia     DATE,
  percentual_repasse  NUMERIC(5,2),
  gera_nota           BOOLEAN      NOT NULL DEFAULT true,
  ativo               BOOLEAN      NOT NULL DEFAULT true,
  observacao          TEXT,
  CONSTRAINT contrato_item_repasse_ck CHECK (percentual_repasse IS NULL OR percentual_repasse BETWEEN 0 AND 100)
);

COMMENT ON COLUMN public.contrato_item.percentual_repasse IS
  'Parte do valor repassada a terceiro (ex.: 40% da mensalidade vai para a marina). ATENÇÃO: repasse NÃO reduz a base de cálculo — COSIT 72/2020 e 247/2017. Guardado aqui só para gestão.';
COMMENT ON COLUMN public.contrato_item.gera_nota IS 'false = perna que entra em caixa mas não emite documento (decisão consciente, registrada).';

CREATE INDEX IF NOT EXISTS contrato_item_contrato_ix ON public.contrato_item (id_contrato);

-- ------------------------------------------------------------
-- 4. COMPETÊNCIAS A EMITIR
--    O calendário fiscal do contrato. Gerado pelo sistema a partir do item;
--    é esta tabela que responde "o que tenho que emitir em janeiro/2027".
-- ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.fiscal_competencia (
  id_competencia   SERIAL PRIMARY KEY,
  id_item          INTEGER      NOT NULL REFERENCES public.contrato_item (id_item) ON DELETE CASCADE,
  id_contrato      INTEGER      NOT NULL REFERENCES public.contrato (id_contrato) ON DELETE CASCADE,
  competencia      DATE         NOT NULL,
  numero           INTEGER,
  de_total         INTEGER,
  valor            NUMERIC(14,2) NOT NULL,
  situacao         VARCHAR(20)  NOT NULL DEFAULT 'PENDENTE',
  motivo           VARCHAR(160),
  id_documento     INTEGER,
  criado_em        TIMESTAMP DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo'),
  CONSTRAINT fiscal_competencia_uk UNIQUE (id_item, competencia),
  CONSTRAINT fiscal_competencia_sit_ck CHECK (situacao IN ('PENDENTE','EMITIDA','DISPENSADA','CANCELADA','ERRO')),
  CONSTRAINT fiscal_competencia_dia1_ck CHECK (EXTRACT(DAY FROM competencia) = 1)
);

COMMENT ON TABLE  public.fiscal_competencia IS 'Um mês de fato gerador. É o que deve virar nota, pago ou não pago.';
COMMENT ON COLUMN public.fiscal_competencia.competencia IS 'Sempre o dia 1º do mês de competência (dCompet da DPS).';
COMMENT ON COLUMN public.fiscal_competencia.motivo IS 'DISPENSADA: por quê (ex.: "anterior a 01/01/2027 — decisão de não emitir histórico").';

CREATE INDEX IF NOT EXISTS fiscal_competencia_pendente_ix
  ON public.fiscal_competencia (competencia, situacao) WHERE situacao = 'PENDENTE';
CREATE INDEX IF NOT EXISTS fiscal_competencia_contrato_ix ON public.fiscal_competencia (id_contrato);

-- ------------------------------------------------------------
-- 5. LIGAÇÃO DA PARCELA COM O CONTRATO
--    Nulas: as ~43 mil contas antigas seguem funcionando sem contrato.
-- ------------------------------------------------------------
ALTER TABLE public."Contas_Receber" ADD COLUMN IF NOT EXISTS "id_contrato"      INTEGER;
ALTER TABLE public."Contas_Receber" ADD COLUMN IF NOT EXISTS "id_contrato_item" INTEGER;

CREATE INDEX IF NOT EXISTS contas_receber_contrato_ix
  ON public."Contas_Receber" ("id_contrato") WHERE "id_contrato" IS NOT NULL;

COMMENT ON COLUMN public."Contas_Receber"."id_contrato" IS
  'De que contrato esta parcela veio. NULL = conta avulsa ou anterior ao cadastro de contratos. Sem FK de propósito: a conta não pode sumir se o contrato for apagado.';

-- ------------------------------------------------------------
-- 6. SEED DAS NATUREZAS FISCAIS
--    Os seis negócios do grupo, com a fundamentação de cada enquadramento.
-- ------------------------------------------------------------
INSERT INTO public.fiscal_natureza
  (codigo, nome, documento, base_legal, item_lista_servico, cod_tributacao_municipio,
   cod_nacional, iss_incide, local_incidencia, regra_competencia, obrigatorio_desde,
   exige_inscricao_estadual, observacao)
VALUES
  ('CESSAO_USO_COTA',
   'Cessão de uso de cota de embarcação',
   'NFSE',
   'Locação de bem móvel. Item 3.01 da LC 116/2003 foi VETADO e a Súmula Vinculante 31 do STF afasta o ISS sobre locação de bem móvel. Sem código municipal para emitir em 2026; a tabela nacional passa a valer em 01/01/2027.',
   NULL, NULL, '99.04.01', false, 'SEDE', 'FRACAO_PRAZO', '2027-01-01', false,
   'ALLMAX. Valor do contrato dividido pelo prazo (1/60 ao mês), conforme orientação do contador. Exige que o contrato segmente claramente a cessão da administração — é o que a SV 31 pede. CONFERIR o código 99.04.01 na tabela nacional oficial antes da primeira emissão.'),

  ('ADMIN_COTA',
   'Administração de embarcação em cotas',
   'NFSE',
   'Item 17.12 da lista da LC 116/2003 — administração em geral, inclusive de bens e negócios de terceiros.',
   '17.12', '171201', NULL, true, 'SEDE', 'MENSAL', NULL, false,
   'ALLMAX. Serviço separado da cessão. O repasse de 40% à marina NÃO reduz a base: COSIT 72/2020 e 247/2017 — custo cobrado do tomador integra o preço, salvo mandato com nota em nome do cliente e prestação de contas.'),

  ('GUARDA_EMBARCACAO',
   'Guarda de embarcação (vaga em marina)',
   'NFSE',
   'Item 11.01 da lista da LC 116/2003 — guarda e estacionamento de embarcações. ISS devido no município onde a embarcação é guardada (art. 3º, XVIII).',
   '11.01', '110102', NULL, true, 'PRESTACAO', 'MENSAL', NULL, false,
   'SUMMER MENSALIDADES. Apesar de o contrato se chamar "locação de vaga", a cláusula 06 inclui lavagem, limpeza e responsabilidade por furto: é prestação de serviço, com ISS — e já devida hoje, não a partir de 2027.'),

  ('VENDA_LOTE',
   'Compromisso de compra e venda de lote urbano',
   'NFE_ABI',
   'Alienação onerosa de bem imóvel. NF-e modelo 77 (ABI) instituída pelo Ato Conjunto RFB/CGIBS nº 7/2026, obrigatória a partir de 01/03/2027.',
   NULL, NULL, NULL, false, 'IMOVEL', 'NA_ESCRITURA', '2027-03-01', false,
   'IMOBEM. Não é serviço: não há ISS nem NFS-e. Documento único pela operação, não por parcela — as 240 parcelas do contrato são financiamento, não 240 fatos geradores.'),

  ('LOCACAO_IMOVEL',
   'Locação de imóvel próprio',
   'NFSE',
   'Locação de bem imóvel não consta da lista da LC 116/2003: não há ISS. Receita de aluguel, sem nota de serviço.',
   NULL, NULL, NULL, false, 'IMOVEL', 'MENSAL', NULL, false,
   'IMOBEM. Objeto social prevê aluguel de imóveis próprios e de terceiros. Locação de IMÓVEL é caso diferente da locação de bem MÓVEL da ALLMAX: aqui nem a tabela nacional de 2027 alcança.'),

  ('BAR_CONSUMO',
   'Venda de alimentos e bebidas no bar',
   'NFCE',
   'Circulação de mercadoria: ICMS, não ISS. NFC-e modelo 65.',
   NULL, NULL, NULL, false, 'PRESTACAO', 'NA_ENTREGA', NULL, true,
   'SUMMER COMANDAS. CNAE 5611-2/04 do contrato social. ATENÇÃO: exige inscrição estadual, que a empresa ainda não tem (informado em 08/12/2026). Enquanto não houver, não há como emitir NFC-e regularmente.'),

  ('HORA_MOTOR',
   'Hora/motor de embarcação em cotas',
   'NFSE',
   'Valor cobrado do cotista por hora de uso. Enquadramento ainda em aberto.',
   NULL, NULL, NULL, false, 'SEDE', 'POR_PARCELA', NULL, false,
   'ALLMAX. PENDENTE DE DECISÃO: é cobrado por tabela fixa (R$ 35,64 por 0,1h), não por custo efetivo, e a administradora contrata a marina em nome próprio (cláusula 2ª §1º). Por COSIT 72/2020 isso integra o preço do serviço e é receita tributável, não mero repasse. Confirmar com o contador antes de 01/01/2027.')
ON CONFLICT (codigo) DO NOTHING;

-- ------------------------------------------------------------
-- 7. DADOS FISCAIS REAIS DAS EMPRESAS
--    Vindos dos contratos sociais apresentados em 08/12/2026.
--    Só preenche o que ainda está vazio: não sobrescreve ajuste manual.
-- ------------------------------------------------------------
UPDATE public.mae_empresa SET
    cnpj           = COALESCE(cnpj, '45.703.081/0001-24')
  WHERE id_empresa = 1 AND nome = 'ALLMAX';

UPDATE public.mae_empresa SET
    cnpj           = COALESCE(cnpj, '59.338.067/0001-83'),
    nome_fantasia  = COALESCE(nome_fantasia, 'SUMMER NAUTICA'),
    end_municipio  = COALESCE(end_municipio, 'Palmas'),
    end_uf         = COALESCE(end_uf, 'TO'),
    end_logradouro = COALESCE(end_logradouro, 'Quadra ALC 311 Sul, Avenida NS 15A'),
    end_bairro     = COALESCE(end_bairro, 'Área de Clubes'),
    end_cep        = COALESCE(end_cep, '77249-899'),
    cnae_principal = COALESCE(cnae_principal, '9329-8/99'),
    regime_tributario = COALESCE(regime_tributario, 'SIMPLES_NACIONAL'),
    optante_simples   = true
  WHERE id_empresa IN (2, 3);

UPDATE public.mae_empresa SET
    cnpj           = COALESCE(cnpj, '09.148.523/0001-54'),
    nome_fantasia  = COALESCE(nome_fantasia, 'IMOBEM'),
    end_municipio  = COALESCE(end_municipio, 'Porto Nacional'),
    end_uf         = COALESCE(end_uf, 'TO'),
    end_logradouro = COALESCE(end_logradouro, 'Rua 001, Quadra 001, Lote 008'),
    end_bairro     = COALESCE(end_bairro, 'Luzimangues'),
    end_cep        = COALESCE(end_cep, '77500-000')
  WHERE id_empresa = 4 AND nome = 'IMOBEM';

COMMIT;

-- ============================================================
-- Conferência depois de rodar:
--   SELECT codigo, documento, iss_incide, regra_competencia FROM fiscal_natureza ORDER BY id_natureza;
--   SELECT id_empresa, nome, cnpj, end_municipio FROM mae_empresa ORDER BY id_empresa;
-- ============================================================
