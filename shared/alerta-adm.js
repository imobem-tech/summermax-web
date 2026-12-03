// ============================================================
// ALERTA CRÍTICO AO GRUPO ADM — V.2612031500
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

// V.2612031500
