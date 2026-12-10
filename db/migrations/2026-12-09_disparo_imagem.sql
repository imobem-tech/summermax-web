-- V.2612092130 — Ricardo (09/12/2026)
-- 🖼️ Imagem no disparo nos grupos do WhatsApp (item 53).
-- O site reduz a imagem no navegador e guarda aqui UMA vez por disparo; cada mensagem da fila
-- (wpp_fila_agenda) começa com a marca [imagem:<id>] e o robô (calendario-boat, wpp/fila.js)
-- busca a imagem nesta tabela e envia como foto, com o resto do texto de legenda.
-- Tabela NOVA: não mexe em nenhuma tabela existente.

CREATE TABLE IF NOT EXISTS public.disparo_imagem (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo        text        NOT NULL CHECK (tipo IN ('image/jpeg', 'image/png', 'image/webp')),
  dados       bytea       NOT NULL,
  tamanho     integer     NOT NULL,
  criado_em   timestamptz NOT NULL DEFAULT now(),
  criado_por  text
);

-- Desfazer: DROP TABLE public.disparo_imagem;
--   (antes, cancelar/remover da wpp_fila_agenda as mensagens 'agendado'/'pendente' que começam com [imagem:)
