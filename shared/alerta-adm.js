// ============================================================
// ALERTA CRÍTICO AO GRUPO ADM — V.2612081950
// Regra do projeto: todo erro em processo que gera cobrança ou Contas a Receber
// precisa avisar o ADM, para que nenhuma receita se perca por erro silencioso.
//
// Aqui não há bot: a mensagem entra na fila `wpp_fila_agenda`, que o
// calendario-boat já consome e envia. O JID do grupo vem de GRUPO_ADM_JID.
// ============================================================

const GRUPO_ADM = String(process.env.GRUPO_ADM_JID || '556332258473-1556910161@g.us').trim();

/**
 * Enfileira um alerta crítico. Nunca lança: um erro aqui não pode
 * atrapalhar a resposta ao usuário nem esconder o erro original.
 */
export async function alertarAdm(db, mensagem) {
    try {
        if (!GRUPO_ADM || !mensagem) return false;
        await db.query(
            `INSERT INTO public.wpp_fila_agenda (grupo_id, mensagem, status, criado_em)
             VALUES ($1, $2, 'pendente', NOW() AT TIME ZONE 'America/Sao_Paulo')`,
            [GRUPO_ADM, String(mensagem).slice(0, 4000)]
        );
        return true;
    } catch (e) {
        console.error('⚠️ Não foi possível enfileirar o alerta do ADM:', e.message);
        return false;
    }
}

/**
 * Alerta de falha ao gerar contas a receber, no formato padrão do projeto.
 */
export function textoAlertaGerarContas({ cliente, nomeCliente, empresa, centroCusto, descricao, qtdParcelas, valor, usuario, erro }) {
    return [
        '🚨 *ERRO CRÍTICO - CONTAS NÃO GERADAS*',
        '',
        '⚠️ *AÇÃO MANUAL NECESSÁRIA*',
        '',
        '*Tipo:* Geração de parcelas em Contas a Receber (web)',
        `*Cliente:* ${cliente}${nomeCliente ? ` - ${nomeCliente}` : ''}`,
        `*Descrição:* ${descricao || '-'}`,
        `*Parcelas:* ${qtdParcelas || '-'}`,
        `*Valor base:* R$ ${valor || '-'}`,
        `*Empresa:* ${empresa ?? '-'}   *Centro de Custo:* ${centroCusto ?? '-'}`,
        `*Usuário:* ${usuario || 'Sistema'}`,
        '',
        `*Erro:* ${erro}`,
        '',
        '⚠️ *VERIFICAR E GERAR AS PARCELAS MANUALMENTE*',
        '',
        'V.2612031500',
    ].join('\n');
}

/**
 * Alerta de falha ao REPARCELAR. Dois casos, bem diferentes:
 *
 *  - falhou a transação: nada foi gravado, o cliente segue devendo as antigas.
 *  - falhou só o cancelamento no Asaas: as parcelas novas existem e as antigas
 *    foram baixadas, mas a cobrança velha continua viva lá. É o caso perigoso,
 *    porque o cliente pode pagar uma cobrança que não vale mais.
 */
export function textoAlertaReparcelamento({ cliente, nomeCliente, lote, qtdNovas, qtdBaixadas, valor, usuario, erro, asaasPendentes }) {
    const soAsaas = Array.isArray(asaasPendentes) && asaasPendentes.length > 0 && !erro;

    const linhas = [
        soAsaas
            ? '🚨 *COBRANÇA ANTIGA SEGUE ATIVA NO ASAAS*'
            : '🚨 *ERRO CRÍTICO - REPARCELAMENTO NÃO GRAVADO*',
        '',
        '⚠️ *AÇÃO MANUAL NECESSÁRIA*',
        '',
        '*Tipo:* Reparcelamento de Contas a Receber (web)',
        `*Cliente:* ${cliente}${nomeCliente ? ` - ${nomeCliente}` : ''}`,
    ];

    if (soAsaas) {
        linhas.push(
            `*Lote novo:* ${lote} (${qtdNovas} parcela(s), total R$ ${valor || '-'})`,
            `*Parcelas baixadas:* ${qtdBaixadas}`,
            `*Usuário:* ${usuario || 'Sistema'}`,
            '',
            `*Cobranças que NÃO foram canceladas no Asaas:* ${asaasPendentes.length}`,
            ...asaasPendentes.slice(0, 15).map(p => `  • conta ${p.codigo} (${p.paymentId}): ${p.motivo}`),
            asaasPendentes.length > 15 ? `  • ... e mais ${asaasPendentes.length - 15}` : null,
            '',
            '⚠️ *CANCELAR ESSAS COBRANÇAS NO ASAAS MANUALMENTE*',
            'O banco já está correto: as parcelas novas foram geradas e as antigas,',
            'baixadas. O risco é o cliente pagar uma cobrança que não vale mais.',
        );
    } else {
        linhas.push(
            `*Parcelas novas pretendidas:* ${qtdNovas || '-'}`,
            `*Parcelas a baixar:* ${qtdBaixadas || '-'}`,
            `*Total do reparcelamento:* R$ ${valor || '-'}`,
            `*Usuário:* ${usuario || 'Sistema'}`,
            '',
            `*Erro:* ${erro}`,
            '',
            '⚠️ *NADA FOI GRAVADO: NEM AS PARCELAS NOVAS, NEM A BAIXA DAS ANTIGAS*',
            'O cliente continua devendo as parcelas originais.',
        );
    }

    linhas.push('', 'V.2612081950');
    // Só as linhas condicionais que viraram null saem. As vazias são o espaçamento
    // da mensagem e precisam ficar — filtrá-las grudava o alerta todo num bloco só.
    return linhas.filter(l => l !== null && l !== undefined).join('\n');
}

/**
 * Alerta de falha na BAIXA EM GRUPO (cancelamento em lote).
 * Mesmos dois casos do reparcelamento, com a diferença de que aqui nada é gerado:
 *
 *  - falhou a transação: nenhuma parcela foi baixada, o cliente segue devendo todas.
 *  - falhou só o Asaas: as parcelas estão baixadas no banco, mas a cobrança segue
 *    viva lá e o cliente pode pagar algo que já foi cancelado internamente.
 */
export function textoAlertaBaixaLote({ cliente, nomeCliente, lote, qtd, valor, motivo, usuario, erro, asaasPendentes }) {
    const soAsaas = Array.isArray(asaasPendentes) && asaasPendentes.length > 0 && !erro;

    const linhas = [
        soAsaas
            ? '🚨 *COBRANÇA CANCELADA NO SISTEMA SEGUE ATIVA NO ASAAS*'
            : '🚨 *ERRO CRÍTICO - BAIXA EM GRUPO NÃO GRAVADA*',
        '',
        '⚠️ *AÇÃO MANUAL NECESSÁRIA*',
        '',
        '*Tipo:* Cancelamento em grupo de Contas a Receber (web)',
        `*Cliente:* ${cliente}${nomeCliente ? ` - ${nomeCliente}` : ''}`,
        `*Parcelas:* ${qtd || '-'}   *Valor:* R$ ${valor || '-'}`,
        `*Motivo informado:* ${motivo || '-'}`,
        `*Usuário:* ${usuario || 'Sistema'}`,
    ];

    if (soAsaas) {
        linhas.push(
            `*Lote da baixa:* Baixa_lote_${lote}`,
            '',
            `*Cobranças que NÃO foram canceladas no Asaas:* ${asaasPendentes.length}`,
            ...asaasPendentes.slice(0, 15).map(p => `  • conta ${p.codigo} (${p.paymentId}): ${p.motivo}`),
            asaasPendentes.length > 15 ? `  • ... e mais ${asaasPendentes.length - 15}` : null,
            '',
            '⚠️ *CANCELAR ESSAS COBRANÇAS NO ASAAS MANUALMENTE*',
            'O banco já está correto: as parcelas foram baixadas. O risco é o',
            'cliente pagar uma cobrança que o sistema já considera cancelada.',
        );
    } else {
        linhas.push(
            '',
            `*Erro:* ${erro}`,
            '',
            '⚠️ *NENHUMA PARCELA FOI BAIXADA*',
            'O cliente continua devendo todas elas.',
        );
    }

    linhas.push('', 'V.2612081950');
    return linhas.filter(l => l !== null && l !== undefined).join('\n');
}

// V.2612081950
