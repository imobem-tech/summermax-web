-- ⛽ Tanques de combustível: leitura, compra e transferência CTG ↔ Graciosa — 09/12/2026 ("sim" do Ricardo)
-- Tabela NOVA, só usada pelo site (tela ⛽ Combustível do administrativo). Não mexe em nenhuma tabela existente nem no Access.
-- Os abastecimentos continuam em P_BOAT_8_Combistivel_Mov (lançados pelo Operacional); o saldo do tanque é calculado:
--   saldo esperado = última leitura + compras + transferências recebidas − enviadas − abastecimentos do local desde a leitura
-- Local do abastecimento: plano atual da embarcação (terminado em _ctg = CTG; os demais = Graciosa).

CREATE TABLE IF NOT EXISTS public.comb_tanque_mov (
  id             serial PRIMARY KEY,
  natureza       text          NOT NULL CHECK (natureza IN ('leitura', 'compra', 'transferencia')),
  local          text          NOT NULL CHECK (local IN ('CTG', 'GRACIOSA')),           -- leitura/compra: o tanque; transferência: ORIGEM
  local_destino  text          CHECK (local_destino IN ('CTG', 'GRACIOSA')),            -- só na transferência
  tipo_comb      text          NOT NULL,                                                -- Gasolina, Diesel (mesmos nomes de P_BOAT_7_Combistivel)
  litros         numeric(10,2) NOT NULL CHECK (litros >= 0),                            -- leitura: volume lido no tanque
  data_hora      timestamptz   NOT NULL,                                                -- quando foi lido / recebido / transferido
  vl_litro       numeric(10,4),                                                         -- compra (opcional)
  valor_total    numeric(12,2),                                                         -- compra (opcional)
  fornecedor     text,
  nota           text,
  obs            text,
  criado_em      timestamptz   NOT NULL DEFAULT now(),
  criado_por     text,
  excluido_em    timestamptz,                                                           -- excluir não apaga: marca (fica o histórico)
  excluido_por   text,
  CHECK ((natureza = 'transferencia') = (local_destino IS NOT NULL)),
  CHECK (local_destino IS NULL OR local_destino <> local),
  CHECK (natureza = 'leitura' OR litros > 0)
);
CREATE INDEX IF NOT EXISTS idx_comb_tanque_data ON public.comb_tanque_mov (tipo_comb, data_hora) WHERE excluido_em IS NULL;
