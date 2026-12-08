-- 👥 RH: escala de funcionários e afastamentos — 06/12/2026 (item 47, "sim" do Ricardo)
-- Tabelas NOVAS, só usadas pelo site. Não mexem em nenhuma tabela existente nem no Access.
-- Os funcionários são os produtos do grupo 2 / subgrupo 9 ("REC/ATIVIDADE PART. <nome>").
-- Setor e local ficam no próprio Produto (campos que não eram usados):
--   "Classe"     = setor  (1 = Pátio, 2 = Administrativo)
--   "Fabricante" = local  (1 = CTG,   2 = Graciosa)

CREATE TABLE IF NOT EXISTS public.rh_escala (
  id           serial PRIMARY KEY,
  cod_produto  integer     NOT NULL,              -- Produto."Codigo" (grupo 2 / subgrupo 9)
  tipo         text        NOT NULL CHECK (tipo IN ('padrao', 'ajuste')),
  data         date        NOT NULL,              -- padrão: vale a partir deste dia; ajuste: o dia ajustado
  situacao     text        CHECK (situacao IN ('trabalho', 'folga')),   -- só no ajuste
  hora_ini     time,                              -- horário (padrão ou do dia ajustado)
  hora_fim     time,
  padrao       jsonb,                             -- só no padrão: {modelo:'semanal', folgas:[0..6]} | {modelo:'ciclo', trabalha:N, folga:M, inicio:'AAAA-MM-DD'} | {modelo:'fora'}
  obs          text,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  criado_por   text,
  UNIQUE (cod_produto, tipo, data)
);
CREATE INDEX IF NOT EXISTS idx_rh_escala_data ON public.rh_escala (data);

CREATE TABLE IF NOT EXISTS public.rh_afastamento (
  id           serial PRIMARY KEY,
  cod_produto  integer     NOT NULL,              -- Produto."Codigo"
  tipo         text        NOT NULL CHECK (tipo IN ('ferias', 'atestado', 'falta', 'licenca', 'outro')),
  inicio       date        NOT NULL,
  fim          date        NOT NULL CHECK (fim >= inicio),
  obs          text,
  criado_em    timestamptz NOT NULL DEFAULT now(),
  criado_por   text,
  excluido_em  timestamptz,                       -- excluir não apaga: marca (fica o histórico)
  excluido_por text
);
CREATE INDEX IF NOT EXISTS idx_rh_afast_periodo ON public.rh_afastamento (inicio, fim) WHERE excluido_em IS NULL;
