-- ============================================================
-- BASE DE CÁLCULO POR COMISSÃO + DADOS OFICIAIS DOS CNPJs — V.2612090621
--
-- Duas coisas, pedidas pelo Diniz em 09/12/2026:
--
-- 1) BASE DE CÁLCULO REDUZIDA À COMISSÃO.
--    A ALLMAX é ADMINISTRADORA: o contrato lhe dá 20% sobre toda a
--    administração, inclusive hora/motor, e 20% de sobretaxa nos orçamentos
--    de conserto. Quando ela age por conta e ordem do cotista (mandato), o
--    que é receita dela é a comissão, não o bruto que passa pela conta.
--
--    Fundamento: LC 123/2006, art. 3º, §1º — na operação em CONTA ALHEIA o
--    que entra na receita bruta é o RESULTADO (a comissão), não o movimento;
--    Resolução CGSN 140/2018 repete, falando em corretagem e comissões;
--    SC Cosit nº 76/2026 — quem arrecada e repassa valores de terceiros tem
--    como receita a contraprestação pelo serviço, ainda que os valores
--    transitem provisoriamente pelo seu caixa;
--    Súmula 524 do STJ — no ISS, a base é só a taxa de agenciamento QUANDO o
--    serviço é de intermediação; se a empresa executa o serviço, a base é o
--    valor todo.
--
--    ⚠️ A redução NÃO é automática: depende de mandato escrito, documento do
--    fornecedor em nome do cotista e prestação de contas (art. 668 do Código
--    Civil). Por isso a coluna nasce com os requisitos escritos na natureza e
--    o item guarda o BRUTO ao lado da comissão — se a fiscalização não aceitar
--    o mandato, o número cheio está lá, sem refazer nada.
--
-- 2) DADOS OFICIAIS DOS TRÊS CNPJs, lidos dos comprovantes da Receita.
--    Corrige o que eu havia deduzido do contrato social: a ALLMAX fica em
--    PORTO NACIONAL (não Palmas) e o bairro da IMOBEM é Loteamento Jardim
--    Eldorado (não Luzimangues). O município do prestador decide o ISS do
--    item 17.12.
--
-- Idempotente: pode rodar mais de uma vez.
-- ============================================================

BEGIN;

-- ------------------------------------------------------------
-- 1. BASE DE CÁLCULO NA NATUREZA FISCAL
-- ------------------------------------------------------------
ALTER TABLE public.fiscal_natureza ADD COLUMN IF NOT EXISTS base_calculo        VARCHAR(20) NOT NULL DEFAULT 'INTEGRAL';
ALTER TABLE public.fiscal_natureza ADD COLUMN IF NOT EXISTS percentual_padrao   NUMERIC(5,2);
ALTER TABLE public.fiscal_natureza ADD COLUMN IF NOT EXISTS requisitos_comissao TEXT;

ALTER TABLE public.fiscal_natureza DROP CONSTRAINT IF EXISTS fiscal_natureza_base_ck;
ALTER TABLE public.fiscal_natureza ADD CONSTRAINT fiscal_natureza_base_ck
  CHECK (base_calculo IN ('INTEGRAL', 'COMISSAO'));

COMMENT ON COLUMN public.fiscal_natureza.base_calculo IS
  'INTEGRAL = tributa o valor cheio | COMISSAO = tributa só a remuneração do mandatário (LC 123 art. 3º §1º "conta alheia"; Súmula 524 do STJ).';
COMMENT ON COLUMN public.fiscal_natureza.requisitos_comissao IS
  'O que precisa existir para a base reduzida se sustentar. Fica escrito aqui para quem for emitir não esquecer.';

-- ------------------------------------------------------------
-- 2. O BRUTO AO LADO DA COMISSÃO
--    "valor" é sempre o TRIBUTÁVEL; "valor_bruto" é o que de fato se moveu.
-- ------------------------------------------------------------
ALTER TABLE public.contrato_item      ADD COLUMN IF NOT EXISTS percentual_comissao NUMERIC(5,2);
ALTER TABLE public.contrato_item      ADD COLUMN IF NOT EXISTS valor_bruto         NUMERIC(14,2);
ALTER TABLE public.fiscal_competencia ADD COLUMN IF NOT EXISTS valor_bruto         NUMERIC(14,2);

ALTER TABLE public.contrato_item DROP CONSTRAINT IF EXISTS contrato_item_comissao_ck;
ALTER TABLE public.contrato_item ADD CONSTRAINT contrato_item_comissao_ck
  CHECK (percentual_comissao IS NULL OR percentual_comissao BETWEEN 0 AND 100);

COMMENT ON COLUMN public.fiscal_competencia.valor_bruto IS
  'O valor que passou pela conta. "valor" é o tributável. Em base INTEGRAL os dois são iguais; em COMISSAO, valor = bruto × percentual.';
COMMENT ON COLUMN public.contrato_item.percentual_comissao IS
  'Remuneração do mandatário prevista em contrato. Na ALLMAX, 20% sobre a administração e sobre os orçamentos de conserto.';

-- ------------------------------------------------------------
-- 3. HORA/MOTOR: passa a ser tributada só sobre os 20%
-- ------------------------------------------------------------
UPDATE public.fiscal_natureza SET
  nome = 'Hora/motor de embarcação em cotas (administração)',
  base_calculo = 'COMISSAO',
  percentual_padrao = 20,
  regra_competencia = 'POR_PARCELA',
  base_legal = 'Operação em conta alheia: LC 123/2006 art. 3º §1º e Resolução CGSN 140/2018 art. 2º §4º. '
            || 'SC Cosit nº 76/2026 (quem arrecada e repassa tem como receita a contraprestação). '
            || 'ISS: Súmula 524 do STJ — base restrita à taxa quando o serviço é de intermediação.',
  requisitos_comissao =
    'Para a base ficar nos 20%, TODOS os pontos precisam valer: '
    || '(1) o contrato dizer expressamente que a ALLMAX age EM NOME E POR CONTA do cotista (mandato, art. 653 do CC); '
    || '(2) a nota do combustível, da marina e da manutenção sair em nome do COTISTA (ou do condomínio de cotistas), nunca da ALLMAX; '
    || '(3) prestação de contas periódica e documentada (art. 668 do CC); '
    || '(4) o dinheiro de terceiros ficar segregado, de preferência em conta vinculada; '
    || '(5) a ALLMAX não embutir margem no custo repassado. '
    || 'PONTO FRÁGIL HOJE: a cláusula 2ª §1º do contrato ZATH 01 diz que a administradora contrata a marina EM NOME PRÓPRIO, '
    || 'e a hora/motor é cobrada por TABELA FIXA (R$ 35,64 por 0,1h), não por custo efetivo. Tabela fixa é preço, não reembolso. '
    || 'Ajustar a redação do contrato antes de 01/01/2027.',
  observacao = 'ALLMAX. Remuneração contratual de 20% sobre toda a administração, inclusive hora/motor (informado pelo Diniz em 09/12/2026).'
WHERE codigo = 'HORA_MOTOR';

-- ------------------------------------------------------------
-- 4. NOVA NATUREZA: orçamento e execução de conserto
-- ------------------------------------------------------------
INSERT INTO public.fiscal_natureza
  (codigo, nome, documento, base_legal, item_lista_servico, cod_tributacao_municipio,
   iss_incide, local_incidencia, regra_competencia, base_calculo, percentual_padrao,
   requisitos_comissao, observacao)
VALUES
  ('ORCAMENTO_SERVICO',
   'Orçamento e contratação de conserto (sobretaxa de 20%)',
   'NFSE',
   'Se a ALLMAX apenas INTERMEDEIA o conserto, a base é a sobretaxa (Súmula 524 do STJ; LC 123 art. 3º §1º). '
   || 'Se ela EXECUTA o conserto, é prestadora e a base é o valor todo — item 14.01 da LC 116/2003.',
   '14.01', NULL, true, 'SEDE', 'POR_PARCELA', 'COMISSAO', 20,
   'ATENÇÃO — esta é a hipótese mais arriscada das três. A Súmula 524 do STJ separa INTERMEDIAR de EXECUTAR: '
   || 'quem contrata o serviço em nome do cliente tributa só a taxa; quem executa com mão de obra própria tributa tudo. '
   || 'O Diniz descreveu que a ALLMAX "presta orçamentos de consertos E OS EXECUTA" — se a execução é com pessoal próprio '
   || 'ou em nome próprio, a base é o valor cheio e os 20% não bastam. '
   || 'Separar no contrato e na operação: o que é CONTRATADO DE TERCEIRO em nome do cliente (base = 20%) '
   || 'e o que a ALLMAX FAZ ELA MESMA (base = integral).',
   'ALLMAX. Sobretaxa de 20% sobre orçamentos de conserto (informado pelo Diniz em 09/12/2026).')
ON CONFLICT (codigo) DO NOTHING;

-- ------------------------------------------------------------
-- 5. DADOS OFICIAIS — comprovantes de inscrição da Receita Federal
-- ------------------------------------------------------------

-- ALLMAX GESTAO DE COTAS LTDA — aberta em 18/03/2022, ME, PORTO NACIONAL/TO
UPDATE public.mae_empresa SET
    razao_social    = 'ALLMAX GESTAO DE COTAS LTDA',
    nome_fantasia   = 'ALLMAX GESTAO DE COTAS',
    cnpj            = '45.703.081/0001-24',
    cnae_principal  = '7490-1/04',
    regime_tributario = COALESCE(regime_tributario, 'SIMPLES_NACIONAL'),
    optante_simples = true,
    end_logradouro  = 'LOT PORTEIRA, CHÁCARA BLOCO-03, LUZIMANGUES',
    end_numero      = 'SN',
    end_complemento = 'LOTE 21',
    end_bairro      = 'ZONA RURAL',
    end_municipio   = 'PORTO NACIONAL',
    end_uf          = 'TO',
    end_cep         = '77502-000',
    email           = COALESCE(email, 'allmaxgestaodecotas@gmail.com'),
    telefone        = COALESCE(telefone, '(54) 9922-2166'),
    observacoes_fiscais =
      'CNAEs ativos: 7490-1/04 intermediação e agenciamento (principal) · 5590-6/99 alojamentos · '
      || '6821-8/02 corretagem aluguel · 6822-6/00 gestão imobiliária · 7719-5/01 locação de embarcações SEM fins recreativos · '
      || '7721-7/00 aluguel de equipamentos recreativos · 8211-3/00 apoio administrativo. '
      || 'O 7490-1/04 sustenta a base reduzida à comissão de 20%. O 7721-7/00 é o CNAE que cobre a cessão de uso das cotas '
      || '(o 7719-5/01 exclui fins recreativos e NÃO serve para cota de lazer). '
      || 'ISS do item 17.12 é devido em PORTO NACIONAL, sede do prestador.'
  WHERE id_empresa = 1;

-- SUMMER NAUTICA LTDA — aberta em 06/02/2025, ME, PALMAS/TO (ids 2 e 3)
UPDATE public.mae_empresa SET
    razao_social    = 'SUMMER NAUTICA LTDA',
    nome_fantasia   = 'SUMMER NAUTICA',
    cnpj            = '59.338.067/0001-83',
    cnae_principal  = '9329-8/99',
    regime_tributario = COALESCE(regime_tributario, 'SIMPLES_NACIONAL'),
    optante_simples = true,
    end_logradouro  = 'Q ALC 311 SUL, AVENIDA NS 15A',
    end_numero      = 'SN',
    end_complemento = 'QUADRA ALC SO 55 LOTE 32, QUIOSQUE LAGO',
    end_bairro      = 'AREA DE CLUBES',
    end_municipio   = 'PALMAS',
    end_uf          = 'TO',
    end_cep         = '77249-899',
    email           = COALESCE(email, 'summer.boat@yahoo.com'),
    telefone        = COALESCE(telefone, '(63) 8488-7445')
  WHERE id_empresa IN (2, 3);

UPDATE public.mae_empresa SET
    observacoes_fiscais =
      'CNAEs ativos: 9329-8/99 recreação e lazer (principal) · 5611-2/04 bares. '
      || 'FALTA um CNAE de GUARDA DE EMBARCAÇÃO: o objeto social diz "serviços de guarda de embarcações", '
      || 'mas nenhum CNAE reflete isso, e é essa a atividade que gera o ISS do item 11.01. Confirmar o código com o contador. '
      || 'HERANÇA: por decisão do Diniz em 09/12/2026, o histórico do centro de custo 6 pertence a esta empresa para efeito de '
      || 'relatório e conta corrente. Fiscalmente, porém, a PJ só existe desde 06/02/2025: NÃO se emite nota de competência anterior a essa data.'
  WHERE id_empresa = 2;

UPDATE public.mae_empresa SET
    observacoes_fiscais =
      'CNAEs ativos: 9329-8/99 recreação e lazer (principal) · 5611-2/04 bares. '
      || 'O bar vende mercadoria e exigiria NFC-e, que depende de INSCRIÇÃO ESTADUAL — a empresa não tem (informado em 08/12/2026). '
      || 'Enquanto não houver IE, não há como emitir NFC-e regularmente. Providenciar junto à SEFAZ/TO.'
  WHERE id_empresa = 3;

-- IMOBEM IMOVEIS LTDA — aberta em 16/10/2007, porte DEMAIS (fora do Simples), PORTO NACIONAL/TO
UPDATE public.mae_empresa SET
    razao_social    = 'IMOBEM IMOVEIS LTDA',
    nome_fantasia   = 'IMOBEM',
    cnpj            = '09.148.523/0001-54',
    cnae_principal  = '6810-2/01',
    optante_simples = false,
    end_logradouro  = 'R 01',
    end_numero      = 'SN',
    end_complemento = 'QUADRA 0001 LOTE 0008',
    end_bairro      = 'LOTEAMENTO JARDIM ELDORADO',
    end_municipio   = 'PORTO NACIONAL',
    end_uf          = 'TO',
    end_cep         = '77500-000',
    telefone        = COALESCE(telefone, '(63) 8488-7445'),
    observacoes_fiscais =
      'Porte DEMAIS no CNPJ: NÃO é ME nem EPP, portanto está FORA do Simples Nacional — confirmar com o contador se é '
      || 'Lucro Presumido ou Real, porque muda o cálculo da venda de lote. '
      || 'CNAEs ativos: 6810-2/01 compra e venda de imóveis próprios (principal) · 6810-2/03 loteamento · 6810-2/02 aluguel de imóveis próprios · '
      || '6821-8/01 e 6821-8/02 corretagem · 4120-4/00 construção · 4110-7/00 incorporação · 6463-8/00 participação · '
      || '4744-0/99, 4742-3/00 e 4753-9/00 COMÉRCIO VAREJISTA de material de construção, elétrico e eletrodomésticos. '
      || 'ATENÇÃO: esses três CNAEs de comércio exigiriam INSCRIÇÃO ESTADUAL e emissão de NF-e modelo 55. '
      || 'Se a empresa não exerce mais essas atividades, vale dar baixa neles para não gerar obrigação acessória à toa.'
  WHERE id_empresa = 4;

COMMIT;

-- ============================================================
-- Conferência depois de rodar:
--   SELECT codigo, base_calculo, percentual_padrao, regra_competencia FROM fiscal_natureza ORDER BY id_natureza;
--   SELECT id_empresa, nome, razao_social, cnpj, end_municipio, cnae_principal FROM mae_empresa ORDER BY id_empresa;
-- ============================================================
