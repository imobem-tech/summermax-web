// ============================================================
// Nome de exibição da embarcação — V.2612021930
// Pedido do Ricardo (02/12/2026): embarcação sem nome (comum em motos aquáticas)
// aparece pelo MODELO e a COR; sem modelo e cor, pela MARCA.
// Só para MOSTRAR: o cadastro não muda e a tela de edição continua lendo "Nome_Embar" puro.
// Uso (dentro de template literal SQL): ${NOME_EMB('e')} AS nome   — ou NOME_EMB() sem apelido de tabela
// ============================================================
export const NOME_EMB = (a = '') => {
  const c = (col) => (a ? `${a}."${col}"` : `"${col}"`);
  return `COALESCE(NULLIF(trim(${c('Nome_Embar')}), ''),
                   NULLIF(concat_ws(' ', NULLIF(trim(${c('Modelo')}), ''), NULLIF(trim(${c('Cor')}), '')), ''),
                   NULLIF(trim(${c('Marca')}), ''))`;
};
