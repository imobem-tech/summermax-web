-- V.2612090727
-- ============================================================
-- NATUREZAS FISCAIS DOS LOTEAMENTOS DE TERCEIROS DA IMOBEM
-- ============================================================
--
-- DOCE VIDA e SOL NASCENTE sao juridicamente OPOSTOS. Os contratos
-- foram lidos em 09/12/2026 e nao admitem tratamento uniforme:
--
--   DOCE VIDA  -> a IMOBEM VENDEU. Contrato de Cessao de Direitos de
--                 11/04/2014: cede onerosamente a ASSOCIACAO DOS
--                 MORADORES DOCE VIDA (CNPJ 20.023.358/0001-47) por
--                 R$ 2.000.000,00 em 140 meses, juros 0,5% a.m.
--                 O imovel foi havido de ANTONIO SOARES BATISTA
--                 (contrato de 03/01/2014) -> o que se paga a ele e
--                 CUSTO DE AQUISICAO, nao repasse de mandato.
--                 Receita INTEGRAL da IMOBEM. Carga ~5,93%.
--
--   SOL NASCENTE -> a IMOBEM GERE carteira alheia. Contrato de Gestao
--                 de Carteira de 20/03/2012 com JOSE MARTINS FILHO
--                 (CPF 024.984.641-15, pessoa fisica). Honorarios de
--                 6% sobre o efetivamente recebido (clausula 6a) mais
--                 R$ 4,70 por conta liquidada (clausula 7a).
--                 Receita = so os honorarios. Carga ~14,33% a 16,33%.
--
-- ============================================================

BEGIN;

-- ---------- 1. SOL NASCENTE: gestao de carteira (mandato) ----------
--
-- Base reduzida aos honorarios. O contrato tem TODOS os requisitos que
-- a Receita e o STJ exigem do mandato - diferente do caso HORA_MOTOR da
-- ALLMAX, onde faltava mandato expresso e havia tabela fixa de preco.

INSERT INTO fiscal_natureza (
    codigo, nome, documento, item_lista_servico, iss_incide,
    local_incidencia, regra_competencia, base_calculo, percentual_padrao,
    base_legal, requisitos_comissao, observacao, ativo
) VALUES (
    'GESTAO_CARTEIRA',
    'Gestao de carteira de clientes imobiliarios (honorarios de 6%)',
    'NFSE',
    '17.12',
    true,
    'SEDE',
    'POR_PARCELA',   -- remunera sobre o EFETIVAMENTE RECEBIDO (clausula 6a)
    'COMISSAO',
    6.00,
    'LC 116/2003 item 17.12. Sumula 524 STJ (ISS sobre a comissao quando '
    || 'o servico e de intermediacao/administracao, nao de execucao). '
    || 'SC Cosit 165/2021 e 40/2017: valor que apenas transita por conta e '
    || 'ordem de terceiro nao integra a receita bruta. Arts. 653 e 668 do CC.',
    'Contrato de Gestao de Carteira de 20/03/2012 - requisitos JA ATENDIDOS:'
    || E'\n- Clausula 1a: objeto limitado (cadastro, boleto, redirecionamento, relatorio)'
    || E'\n- Clausula 4a par.unico: DESAUTORIZADA a receber em caixa'
    || E'\n- Clausula 5a: repasse obrigatorio ate o 10o dia do mes seguinte'
    || E'\n- Clausula 6a: honorarios de 6% sobre o recebido, juros e capital'
    || E'\n- Clausula 9a: relatorio mensal = PRESTACAO DE CONTAS'
    || E'\n- Clausula 10a: exclui intermediacao imobiliaria e cobranca'
    || E'\n- Clausula 11a: "a CONTRATADA restara tao somente o onus fiscal sobre'
    || E'\n  os recebimentos auferidos a titulo de honorarios"'
    || E'\n- Clausula 13a: "mera prestadora de servico intermediario"'
    || E'\n'
    || E'\nDEFEITOS A CORRIGIR EM ADITIVO:'
    || E'\n- Clausula 11a tem ERRO DE REMISSAO: diz "honorarios, estipulados na'
    || E'\n  Clausula 5a", mas os honorarios estao na 6a (a 5a e o repasse).'
    || E'\n  E justamente a clausula que fixa a base tributavel.'
    || E'\n- Contrato de 2012 por prazo indeterminado: confirmar vigencia.'
    || E'\n- "Condominio Voluntario Rural" nao e loteamento regularizado'
    || E'\n  (parcelamento de solo rural tem regra propria - INCRA).',
    'Os R$ 4,70 por conta liquidada (clausula 7a) sao RECEITA PROPRIA, nao '
    || 'reembolso: o par. unico dispensa prestacao de contas sobre as tarifas e '
    || 'admite que nao coincidam com o gasto real. Lancar como item separado, '
    || 'base INTEGRAL. '
    || 'ISS de Palmas: aliquota geral 5%, mas ha indicacao de 3% para '
    || 'administracao de imoveis - CONFIRMAR na LC Municipal 285/2013. '
    || 'ATENCAO: se o Diniz decidir tributar o valor CHEIO, basta trocar '
    || 'base_calculo para INTEGRAL - o modelo ja guarda valor_bruto e valor '
    || 'lado a lado, nada precisa ser refeito.',
    true
)
ON CONFLICT (codigo) DO UPDATE SET
    nome = EXCLUDED.nome,
    documento = EXCLUDED.documento,
    item_lista_servico = EXCLUDED.item_lista_servico,
    iss_incide = EXCLUDED.iss_incide,
    local_incidencia = EXCLUDED.local_incidencia,
    regra_competencia = EXCLUDED.regra_competencia,
    base_calculo = EXCLUDED.base_calculo,
    percentual_padrao = EXCLUDED.percentual_padrao,
    base_legal = EXCLUDED.base_legal,
    requisitos_comissao = EXCLUDED.requisitos_comissao,
    observacao = EXCLUDED.observacao,
    ativo = true;

-- ---------- 2. SOL NASCENTE: tarifa bancaria repassada ----------
-- Item separado porque NAO e comissao: e preco fixo por conta liquidada,
-- tributado INTEGRALMENTE.

INSERT INTO fiscal_natureza (
    codigo, nome, documento, item_lista_servico, iss_incide,
    local_incidencia, regra_competencia, base_calculo,
    base_legal, observacao, ativo
) VALUES (
    'TARIFA_POR_CONTA',
    'Tarifa por conta liquidada na gestao de carteira (R$ 4,70)',
    'NFSE',
    '17.12',
    true,
    'SEDE',
    'POR_PARCELA',
    'INTEGRAL',
    'LC 116/2003 item 17.12.',
    'Clausula 7a do contrato de 20/03/2012: R$ 4,70 por conta liquidada, '
    || 'reajustavel pelo IGPM se superar 20%. O par. unico ISENTA de prestar '
    || 'contas e admite que o valor NAO coincida com a tarifa real - por isso '
    || 'e receita propria tributada por inteiro, e nao reembolso.',
    true
)
ON CONFLICT (codigo) DO UPDATE SET
    nome = EXCLUDED.nome, observacao = EXCLUDED.observacao, ativo = true;

-- ---------- 3. DOCE VIDA: cessao de direitos possessorios ----------
--
-- SEM_NOTA porque a alienacao ocorreu em 11/04/2014, muito antes da
-- obrigatoriedade da NF-e ABI modelo 77 (01/03/2027). O fato gerador do
-- documento ja passou; o que continua ocorrendo e apenas o RECEBIMENTO
-- das parcelas, que gera tributacao sem gerar nota.
-- As competencias nascem DISPENSADA e servem para apurar IRPJ/CSLL/
-- PIS/COFINS, nao para emitir documento.

INSERT INTO fiscal_natureza (
    codigo, nome, documento, iss_incide, local_incidencia,
    regra_competencia, base_calculo,
    base_legal, observacao, ativo
) VALUES (
    'CESSAO_DIREITOS_POSSE',
    'Cessao onerosa de direitos possessorios sobre imovel',
    'SEM_NOTA',
    false,           -- nao e servico: nao ha ISS
    'IMOVEL',
    'POR_PARCELA',   -- receita reconhecida conforme o recebimento
    'INTEGRAL',
    'Lei 9.249/95 art. 15 caput (presuncao 8% IRPJ) e art. 20 (12% CSLL) - '
    || 'atividade imobiliaria. Art. 15 par. 4o (incluido pela Lei 11.196/2005): '
    || 'a presuncao alcanca tambem a RECEITA FINANCEIRA quando decorre da '
    || 'comercializacao de imoveis e e apurada por indices previstos em '
    || 'contrato - caso dos juros de 0,5% a.m. da clausula 4a. Sem esse '
    || 'dispositivo os juros seriam adicionados INTEGRALMENTE a base (~34%).',
    'Contrato de 11/04/2014, IMOBEM -> ASSOCIACAO DOS MORADORES DOCE VIDA. '
    || 'Carga efetiva apurada: 5,93% (COFINS sozinha supera IRPJ+CSLL, porque '
    || 'PIS/COFINS incidem sobre a receita cheia e IRPJ/CSLL so sobre 8% e 12%). '
    || E'\n'
    || E'\nMAIOR RISCO: a clausula 6a diz que ha "inexistencia de dominio sobre a'
    || E'\narea" - cedeu-se apenas a POSSE. Se o fisco entender que cessao de'
    || E'\nposse nao e "venda de imovel", reclassifica a presuncao de 8% para 32%'
    || E'\ne a carga TRIPLICA. Avaliar com o contador antes de apurar.'
    || E'\n'
    || E'\nBOLETO: a clausula 5a OBRIGA a IMOBEM a emitir as fichas de compensacao'
    || E'\naos associados, entao o fluxo de cobranca nao muda (trocar por boleto'
    || E'\nunico a associacao exigiria aditivo). Mas o boleto deve dizer "por conta'
    || E'\ne ordem da Associacao dos Moradores Doce Vida", porque a clausula 5a'
    || E'\npar. unico declara que a IMOBEM "fica isenta de qualquer compromisso com'
    || E'\nos associados". Emitir ficha nao e emitir nota.',
    true
)
ON CONFLICT (codigo) DO UPDATE SET
    nome = EXCLUDED.nome,
    documento = EXCLUDED.documento,
    iss_incide = EXCLUDED.iss_incide,
    local_incidencia = EXCLUDED.local_incidencia,
    regra_competencia = EXCLUDED.regra_competencia,
    base_calculo = EXCLUDED.base_calculo,
    base_legal = EXCLUDED.base_legal,
    observacao = EXCLUDED.observacao,
    ativo = true;

COMMIT;
