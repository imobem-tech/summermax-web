-- 📋 Mensalidades: tabela de preços (com versões) e orçamentos — 02/12/2026 (item 40)
-- Tabelas NOVAS, só usadas pelo site. Não mexem em nenhuma tabela existente nem no Access.

CREATE TABLE IF NOT EXISTS public.mens_tabela_precos (
  id          serial PRIMARY KEY,
  vigencia    date        NOT NULL,              -- vale a partir desta data (vale a mais nova já vigente)
  config      jsonb       NOT NULL,              -- faixas, mínimos, planos, locais, acréscimos, cotista, pagamentos
  obs         text,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  criado_por  text
);
CREATE INDEX IF NOT EXISTS idx_mens_tabela_vigencia ON public.mens_tabela_precos (vigencia DESC, id DESC);

CREATE TABLE IF NOT EXISTS public.mens_orcamento (
  id            serial PRIMARY KEY,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  criado_por    text,
  tabela_id     integer REFERENCES public.mens_tabela_precos(id),
  cod_cliente   integer,                          -- Cliente."Codigo" (quando veio de uma embarcação)
  cliente_nome  text,
  num_pb        integer,                          -- P_BOAT_1_Embarcacao."Num_PB" (opcional)
  entrada       jsonb       NOT NULL,             -- o que foi preenchido
  resultado     jsonb       NOT NULL,             -- passos do cálculo e valores
  valor_mensal  numeric(12,2),
  texto         text                              -- texto do WhatsApp
);
CREATE INDEX IF NOT EXISTS idx_mens_orcamento_criado ON public.mens_orcamento (id DESC);
