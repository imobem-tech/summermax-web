-- V.2612090755
-- ============================================================
-- A COTA COMO ATIVO, E O HISTORICO DE CADA UMA
-- ============================================================
--
-- PEDIDO DO DINIZ (09/12/2026):
-- "algumas contas tem cessao, outras tem avenca de troca de embarcacao,
--  acho que precisa criar um historico, inclusive de cada cota, para o
--  caso de cessao/troca_titularidade"
--
-- O PROBLEMA DO DESENHO ANTERIOR:
-- contrato.num_pb e contrato.cota eram campos SOLTOS. Se o cotista troca
-- de embarcacao, o contrato antigo some e o historico se perde. Nao havia
-- como responder "quem ja foi dono da cota 573-U1" nem "por quais barcos
-- o cliente 4228 passou".
--
-- O DESENHO CERTO separa tres coisas hoje confundidas:
--   cota           -> o ATIVO. 16 por embarcacao. Existe independente de
--                     quem a detem e de haver contrato.
--   cota_movimento -> o HISTORICO. Um registro por evento.
--   contrato       -> a CESSAO da cota a um cotista, por um periodo.
--                     Uma cota tem VARIOS contratos ao longo do tempo.
--
-- OS DADOS JA PROVAM QUE ISSO ACONTECE (levantamento de 09/12/2026):
--   - 12 codigos de cota com MAIS DE UM cliente = cessoes de titularidade
--     573-Q1 (4221, 4236) | 576-E1 (4211, 4234) | 576-I1 (4228, 4371)
--     573-D1 (4334, 4372, 1000000) | 573-T1 e 573-T2 (4239, 4248)
--     576-D1 (4281, 4362) | 576-T1 (4297, 4298) | 586-E2 (4240, 4293)
--     576-Y1 (4236, 4364) | 151-Q1 (3327, 4255)
--   - o cliente 4228 aparece nas embarcacoes 573, 576 E 684
--     = troca de embarcacao
--   - a pasta de contratos confirma: "-2a_cota", "ADENDO_576",
--     "re-ratificacao_Johnny_assinado.pdf"
--
-- MAPA EMBARCACAO (confirmado pelo Diniz em 09/12/2026):
--   ZATH 1 = 573 | ZATH 2 = 576 | ZATH 3 = 586
--   JET 01 / MOTO AQUATICA = 684
--
-- ============================================================

BEGIN;

-- ---------- 1. A COTA COMO ATIVO ----------

CREATE TABLE IF NOT EXISTS cota (
    id_cota        serial PRIMARY KEY,
    num_pb         integer      NOT NULL,
    letra          varchar(2)   NOT NULL,
    codigo         varchar(12)  GENERATED ALWAYS AS (num_pb::text || '-' || letra) STORED,
    tnu            numeric(6,3),
    situacao       varchar(16)  NOT NULL DEFAULT 'DISPONIVEL',
    observacao     text,
    criado_em      timestamp    DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo'),
    CONSTRAINT cota_uk        UNIQUE (num_pb, letra),
    CONSTRAINT cota_letra_ck  CHECK (letra ~ '^[A-Z]$'),
    CONSTRAINT cota_sit_ck    CHECK (situacao IN ('DISPONIVEL','OCUPADA','SUSPENSA','BAIXADA'))
);

COMMENT ON TABLE  cota IS
    'A cota como ATIVO: embarcacao + letra (ex. 573-U). 16 por embarcacao. Nao e o contrato.';
COMMENT ON COLUMN cota.letra IS
    'Identifica a cota dentro da embarcacao. A PB 573 tem exatamente 16 letras, batendo com as 16 cotas.';
COMMENT ON COLUMN cota.codigo IS
    'Codigo legivel, montado pelo banco: 573-U. O sufixo numerico das descricoes (573-U1, 573-U2) e a RENOVACAO do contrato, nao faz parte da cota.';

CREATE INDEX IF NOT EXISTS cota_num_pb_ix ON cota (num_pb);

-- ---------- 2. O HISTORICO ----------

CREATE TABLE IF NOT EXISTS cota_movimento (
    id_movimento      serial PRIMARY KEY,
    id_cota           integer   NOT NULL REFERENCES cota (id_cota),
    data              date      NOT NULL,
    tipo              varchar(24) NOT NULL,
    cliente_de        integer,
    cliente_para      integer,
    id_cota_destino   integer   REFERENCES cota (id_cota),
    id_contrato       integer   REFERENCES contrato (id_contrato) ON DELETE SET NULL,
    valor             numeric(14,2),
    taxa_transferencia numeric(14,2),
    documento         varchar(200),
    observacao        text,
    criado_em         timestamp DEFAULT (now() AT TIME ZONE 'America/Sao_Paulo'),
    criado_por        varchar(60),

    CONSTRAINT cota_mov_tipo_ck CHECK (tipo IN (
        'VENDA_ORIGINAL',     -- a ALLMAX cede a cota a um cotista pela primeira vez
        'CESSAO',             -- um cotista transfere a cota a outro
        'TROCA_EMBARCACAO',   -- o cotista troca de barco (usa id_cota_destino)
        'RENOVACAO',          -- novo contrato para o MESMO cotista na MESMA cota
        'RESCISAO',           -- o contrato termina e a cota volta a ficar livre
        'RETORNO_ADMIN'       -- a cota volta para a ALLMAX
    )),

    -- Cada tipo exige os seus campos. Sem isso o historico fica ambiguo.
    CONSTRAINT cota_mov_coerencia_ck CHECK (
        CASE tipo
            WHEN 'VENDA_ORIGINAL'   THEN cliente_para IS NOT NULL AND cliente_de IS NULL
            WHEN 'CESSAO'           THEN cliente_para IS NOT NULL AND cliente_de IS NOT NULL
            WHEN 'TROCA_EMBARCACAO' THEN cliente_para IS NOT NULL AND id_cota_destino IS NOT NULL
            WHEN 'RENOVACAO'        THEN cliente_para IS NOT NULL
            WHEN 'RESCISAO'         THEN cliente_de  IS NOT NULL
            WHEN 'RETORNO_ADMIN'    THEN cliente_de  IS NOT NULL
            ELSE true
        END
    ),
    -- Numa troca, o destino tem de ser outra cota
    CONSTRAINT cota_mov_destino_ck CHECK (id_cota_destino IS NULL OR id_cota_destino <> id_cota)
);

COMMENT ON TABLE cota_movimento IS
    'Historico de cada cota: venda original, cessao entre cotistas, troca de embarcacao, renovacao, rescisao.';
COMMENT ON COLUMN cota_movimento.taxa_transferencia IS
    'Taxa cobrada pela ALLMAX na cessao. Numa cessao entre cotistas a ALLMAX intermedia: a receita dela e a TAXA, nao o valor da cota.';
COMMENT ON COLUMN cota_movimento.documento IS
    'Arquivo que comprova o movimento, em VENDAS-COTAS.';

CREATE INDEX IF NOT EXISTS cota_mov_cota_ix    ON cota_movimento (id_cota, data);
CREATE INDEX IF NOT EXISTS cota_mov_cliente_ix ON cota_movimento (cliente_para);
CREATE INDEX IF NOT EXISTS cota_mov_de_ix      ON cota_movimento (cliente_de);

-- ---------- 3. Religar o contrato a cota ----------

ALTER TABLE contrato
    ADD COLUMN IF NOT EXISTS id_cota integer;

ALTER TABLE contrato
    DROP CONSTRAINT IF EXISTS contrato_id_cota_fk;

ALTER TABLE contrato
    ADD CONSTRAINT contrato_id_cota_fk
        FOREIGN KEY (id_cota) REFERENCES cota (id_cota);

CREATE INDEX IF NOT EXISTS contrato_id_cota_ix ON contrato (id_cota) WHERE id_cota IS NOT NULL;

COMMENT ON COLUMN contrato.id_cota IS
    'A cota cedida. num_pb e cota ficam por compatibilidade, mas id_cota e a ligacao boa.';

-- ---------- 4. Popular as cotas que os dados ja revelam ----------
-- Extraidas das descricoes de Contas_Receber do CC 8.
-- NAO entram: 576-Z (12 clientes com 1 parcela cada = rateio coletivo)
-- e os *-X4 do cliente 4138, que nao sao cotas.

INSERT INTO cota (num_pb, letra, observacao)
SELECT DISTINCT
       (regexp_match(cr."Descrição", '(\d{3})\s*-\s*([A-Za-z])\d'))[1]::int,
       upper((regexp_match(cr."Descrição", '(\d{3})\s*-\s*([A-Za-z])\d'))[2]),
       'Importada das descricoes de Contas_Receber em 09/12/2026'
  FROM "Contas_Receber" cr
 WHERE cr."Empresa" = 8
   AND cr."Descrição" ~ '\d{3}\s*-\s*[A-Za-z]\d'
   AND upper((regexp_match(cr."Descrição", '(\d{3})\s*-\s*([A-Za-z])\d'))[2]) <> 'Z'
ON CONFLICT (num_pb, letra) DO NOTHING;

-- ---------- 5. Visao do historico, legivel ----------

CREATE OR REPLACE VIEW vw_cota_historico AS
SELECT c.codigo                AS cota,
       c.num_pb,
       c.letra,
       c.situacao,
       m.data,
       m.tipo,
       m.cliente_de,
       cde.nome_de,
       m.cliente_para,
       cpa.nome_para,
       d.codigo                AS cota_destino,
       m.valor,
       m.taxa_transferencia,
       m.id_contrato,
       m.documento,
       m.observacao
  FROM cota c
  JOIN cota_movimento m ON m.id_cota = c.id_cota
  LEFT JOIN cota d ON d.id_cota = m.id_cota_destino
  LEFT JOIN LATERAL (SELECT cl."Cliente_Nome" AS nome_de
                       FROM "Cliente" cl WHERE cl."Codigo" = m.cliente_de) cde ON true
  LEFT JOIN LATERAL (SELECT cl."Cliente_Nome" AS nome_para
                       FROM "Cliente" cl WHERE cl."Codigo" = m.cliente_para) cpa ON true
 ORDER BY c.num_pb, c.letra, m.data;

COMMENT ON VIEW vw_cota_historico IS
    'Historico de cada cota com os nomes resolvidos: quem cedeu, quem recebeu, para qual cota foi.';

COMMIT;
