-- V.2612092220 — Ricardo (09/12/2026)
-- 📄 PDF no disparo nos grupos do WhatsApp: a tabela das imagens do disparo passa a aceitar PDF
-- (até 10 MB, controlado no site) e guarda o nome do arquivo, que aparece no WhatsApp.
-- O robô (calendario-boat, wpp/fila.js) envia PDF como documento e imagem como foto.

ALTER TABLE public.disparo_imagem DROP CONSTRAINT IF EXISTS disparo_imagem_tipo_check;
ALTER TABLE public.disparo_imagem ADD CONSTRAINT disparo_imagem_tipo_check
  CHECK (tipo IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf'));
ALTER TABLE public.disparo_imagem ADD COLUMN IF NOT EXISTS nome text;

-- Desfazer: ALTER TABLE public.disparo_imagem DROP COLUMN nome;
--           (e voltar o CHECK sem 'application/pdf', depois de apagar os PDFs)
