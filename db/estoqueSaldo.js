// ============================================================
// Saldo de estoque — V.2612031100
// Saldo = -(soma de Quant_Prod) de TODAS as linhas de comanda do local (abertas E fechadas).
// Venda = linha positiva; entrada = linha negativa (cliente ESTOQUE ENTRADA); saída = positiva (ESTOQUE SAIDA);
// ajuste = diferença da contagem (ESTOQUE AJUSTE).
// Antes (consulta 14-06 do Access) somava só as abertas: ao fechar a comanda do cliente a venda saía da conta
// e o estoque "voltava" (ex.: 1.458 águas em 03/12/2026). Decisão do Ricardo, 03/12/2026: abertas + fechadas,
// começando por uma contagem geral.
// Uso: WITH est AS (${SALDO_ESTOQUE_SQL('$1')}) ...   -> colunas (cod, saldo)
// ============================================================
export const SALDO_ESTOQUE_SQL = (paramLocal) => `
    SELECT m.cod, -sum(m.q) AS saldo FROM (
        SELECT "Produto_Cod" AS cod, "Quant_Prod" AS q FROM public."P_BOAT_z_12_Comandas" WHERE "Título" = ${paramLocal}
        UNION ALL
        SELECT "Produto_Cod", "Quant_Prod" FROM public."P_BOAT_z_12_Comandas_Fecha" WHERE "Título" = ${paramLocal}
    ) m WHERE m.cod IS NOT NULL GROUP BY m.cod`;
