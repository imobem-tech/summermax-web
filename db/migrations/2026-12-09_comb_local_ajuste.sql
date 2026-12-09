-- V.2612092110 — Ricardo (09/12/2026)
-- ⛽ Ajuste do LOCAL de um abastecimento na tela Combustível.
-- Normalmente o local vem do plano atual da embarcação (terminado em _ctg = CTG; os demais = Graciosa).
-- Quando um abastecimento foi feito no outro local, grava-se aqui a OS e o local certo;
-- todos os movimentos dessa OS em P_BOAT_8_Combistivel_Mov (abastecimento e estornos) passam a contar nesse local.
-- Tabela NOVA: não mexe em nenhuma tabela existente.

CREATE TABLE IF NOT EXISTS public.comb_local_ajuste (
  num_os      integer     PRIMARY KEY,
  local       text        NOT NULL CHECK (local IN ('CTG', 'GRACIOSA')),
  obs         text,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  criado_por  text
);

-- Primeiro ajuste (pedido do Ricardo): OS 48047, embarcação 292 (SUMMER, Eventual), 09/12/2026 17:33, 3,57 L, abastecida no CTG.
INSERT INTO public.comb_local_ajuste (num_os, local, obs, criado_por)
VALUES (48047, 'CTG', 'Embarcação 292 (Eventual) abastecida no CTG em 09/12/2026 17:33', 'Ricardo')
ON CONFLICT (num_os) DO NOTHING;

-- Desfazer: DROP TABLE public.comb_local_ajuste;
