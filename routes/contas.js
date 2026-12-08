// ============================================================
// ROTAS DE CONTAS A RECEBER - V.2612081950
// API de gerenciamento de contas
// Alteração: Baixa manual CANCELA cobrança no Asaas (não mais receiveInCash)
// V.2612031500: geração de parcelas pela web (prévia + gravação em uma transação),
//               substituindo o formulário Access "02-15-Gera_Conta_Dados".
// V.2612081950: baixa em grupo (POST /cancelar-lote) — só parcela em aberto,
//               transação única, Asaas depois do commit.
// ============================================================

import express from 'express';
import pool from '../db/connection.js';
import { autenticar } from '../middlewares/auth.js';
import { calcularParcelas, espelhoValores, linhaRastro, moedaBR, LIMITES } from '../shared/contas-parcelas.js';
import { alertarAdm, textoAlertaGerarContas, textoAlertaReparcelamento, textoAlertaBaixaLote } from '../shared/alerta-adm.js';

const router = express.Router();

// Cópia local trabalha sobre o banco de produção: só grava com a trava aberta.
const CONTAS_LIBERAR_GRAVACAO = String(process.env.CONTAS_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';

async function gravacaoLiberada() {
    if (CONTAS_LIBERAR_GRAVACAO) return true;
    const r = await pool.query('SHOW default_transaction_read_only');
    return r.rows[0].default_transaction_read_only !== 'on';
}

// Data e hora oficiais em America/Sao_Paulo (o servidor pode rodar em UTC)
const hojeBR = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });   // YYYY-MM-DD
const agoraBR = () => new Date().toLocaleString('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false,
});

// ============================================================
// MARCAR CONTA COMO PAGA
// POST /api/contas/:codigo/marcar-paga
// ============================================================
router.post('/:codigo/marcar-paga', autenticar, async (req, res) => {
    try {
        const { codigo } = req.params;
        const { dataPagamento, valorPago, formaPagamento, observacoes } = req.body;

        // Validações (observações é opcional)
        if (!dataPagamento || !valorPago || !formaPagamento) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Campos obrigatórios: dataPagamento, valorPago, formaPagamento'
            });
        }

        // 1. Buscar conta atual (com Portador para manter ID do Asaas)
        const contaResult = await pool.query(`
            SELECT "Observacões_Pagamento", "Portador", "agendamento_obs", "Centro_Custo"
            FROM public."Contas_Receber"
            WHERE "Codigo" = $1
        `, [codigo]);

        if (contaResult.rows.length === 0) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Conta não encontrada'
            });
        }

        const obsAnterior = contaResult.rows[0].Observacões_Pagamento || '';

        // 2. Buscar data/hora atual do servidor em GMT-3 (America/Sao_Paulo)
        const agora = new Date();
        const dataHoraBrasil = agora.toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        });

        // 3. Nome do usuário logado
        console.log('📍 DADOS DO USUÁRIO:', {
            completo: req.usuario,
            nome: req.usuario?.nome,
            id: req.usuario?.id_usuario
        });
        const nomeUsuario = req.usuario?.nome || 'Sistema';

        // 4. Formatar valor
        const valorFormatado = parseFloat(valorPago).toLocaleString('pt-BR', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2
        });

        // 5. Formatar data de pagamento informada
        const dataPgtoFormatada = new Date(dataPagamento + 'T00:00:00').toLocaleDateString('pt-BR');

        // 6. Montar nova observação no formato especificado
        let novaObservacao = '';

        if (obsAnterior && obsAnterior.trim()) {
            novaObservacao = obsAnterior + '\n\n';
        }

        novaObservacao += '-----------------------\n';
        novaObservacao += `${dataHoraBrasil} - ${nomeUsuario}\n`;
        novaObservacao += `Data Pgto ${dataPgtoFormatada} Forma: ${formaPagamento} Vlr: R$ ${valorFormatado}\n`;

        // Adicionar observações do usuário se fornecidas
        if (observacoes && observacoes.trim()) {
            novaObservacao += '\n';
            novaObservacao += observacoes;
        }

        // 7. Atualizar conta (NUNCA sobrescrever o campo Portador!)
        const updateQuery = `
            UPDATE public."Contas_Receber"
            SET
                "Data_Pagamento" = $1,
                "Total" = $2,
                "Observacões_Pagamento" = $3
            WHERE "Codigo" = $4
            RETURNING *
        `;

        const params = [dataPagamento, valorPago, novaObservacao, codigo];
        const result = await pool.query(updateQuery, params);

        // 8. Tentar fazer baixa no Asaas (se houver integração)
        let asaasResult = null;
        let asaasMotivoNaoBaixado = null;
        const paymentId = contaResult.rows[0].Portador; // Usar o Portador ANTES do update
        const linkAsaas = contaResult.rows[0].agendamento_obs;

        if (paymentId && paymentId.startsWith('pay_')) {
            try {
                const isProduction = linkAsaas && linkAsaas.includes('www.asaas.com');

                // Buscar API Key do Centro de Custo
                const centroCusto = contaResult.rows[0].Centro_Custo;
                const apiKeyResult = await pool.query(`
                    SELECT "API_Key"
                    FROM public."Centros_Custos"
                    WHERE CAST("Codigo_Texto" AS TEXT) = CAST($1 AS TEXT)
                `, [centroCusto]);

                if (apiKeyResult.rows.length > 0 && apiKeyResult.rows[0].API_Key) {
                    const apiKey = apiKeyResult.rows[0].API_Key;

                    // PRIMEIRO: Consultar estado da cobrança
                    const consultaUrl = isProduction
                        ? `https://www.asaas.com/api/v3/payments/${paymentId}`
                        : `https://sandbox.asaas.com/api/v3/payments/${paymentId}`;

                    console.log('🔍 CONSULTANDO ESTADO DA COBRANÇA NO ASAAS:');
                    console.log('   URL:', consultaUrl);

                    const consultaResponse = await fetch(consultaUrl, {
                        headers: {
                            'access_token': apiKey,
                            'Content-Type': 'application/json'
                        }
                    });

                    if (consultaResponse.ok) {
                        const cobranca = await consultaResponse.json();
                        console.log('   Status:', cobranca.status);
                        console.log('   Deleted:', cobranca.deleted);

                        // VERIFICAR SE FOI DELETADA/CANCELADA
                        if (cobranca.deleted === true) {
                            console.log('⚠️ COBRANÇA JÁ REMOVIDA - Apenas baixa local realizada');
                            asaasMotivoNaoBaixado = 'Cobrança já estava cancelada no Asaas';
                        } else {
                            // Cobrança ativa - CANCELAR no Asaas
                            const apiUrl = isProduction
                                ? `https://www.asaas.com/api/v3/payments/${paymentId}`
                                : `https://sandbox.asaas.com/api/v3/payments/${paymentId}`;

                            console.log('🚫 CANCELANDO COBRANÇA NO ASAAS:');
                            console.log('   URL:', apiUrl);
                            console.log('   Payment ID:', paymentId);
                            console.log('   Motivo: Baixa manual via web');

                            const asaasResponse = await fetch(apiUrl, {
                                method: 'DELETE',
                                headers: {
                                    'access_token': apiKey
                                }
                            });

                            console.log('📡 RESPOSTA ASAAS:');
                            console.log('   Status:', asaasResponse.status);
                            console.log('   OK?', asaasResponse.ok);

                            if (asaasResponse.ok) {
                                asaasResult = await asaasResponse.json();
                                console.log('✅ COBRANÇA CANCELADA:', asaasResult);
                            } else {
                                const errorText = await asaasResponse.text();
                                console.log('❌ ERRO AO CANCELAR:');
                                console.log('   Status:', asaasResponse.status);
                                console.log('   Resposta:', errorText);

                                try {
                                    const errorJson = JSON.parse(errorText);
                                    asaasMotivoNaoBaixado = errorJson.errors?.[0]?.description || 'Erro desconhecido ao cancelar';
                                } catch {
                                    asaasMotivoNaoBaixado = 'Erro ao comunicar com Asaas';
                                }
                            }
                        }
                    } else {
                        console.log('❌ ERRO AO CONSULTAR COBRANÇA:', consultaResponse.status);
                        asaasMotivoNaoBaixado = 'Erro ao consultar estado da cobrança no Asaas';
                    }
                } else {
                    console.log('❌ API KEY NÃO ENCONTRADA para baixa');
                    asaasMotivoNaoBaixado = 'API Key não encontrada para este Centro de Custo';
                }
            } catch (asaasError) {
                console.error('Erro ao baixar no Asaas:', asaasError);
                asaasMotivoNaoBaixado = asaasError.message || 'Erro ao comunicar com Asaas';
            }
        }

        // Montar resumo detalhado das alterações
        const resumo = {
            bancoLocal: {
                alterado: true,
                campos: {
                    'Data de Pagamento': dataPgtoFormatada,
                    'Valor Pago': `R$ ${valorFormatado}`,
                    'Forma de Pagamento': formaPagamento,
                    'Observações': 'Atualizada com histórico do pagamento'
                }
            },
            asaas: asaasResult ? {
                alterado: true,
                acao: 'Cobrança cancelada no Asaas',
                status: asaasResult.deleted ? 'CANCELADA' : asaasResult.status,
                paymentId: paymentId
            } : {
                alterado: false,
                motivo: asaasMotivoNaoBaixado ||
                    (paymentId && paymentId.startsWith('pay_')
                        ? 'Erro ao comunicar com Asaas'
                        : 'Conta sem integração Asaas')
            }
        };

        res.json({
            sucesso: true,
            mensagem: 'Pagamento registrado com sucesso',
            conta: result.rows[0],
            resumo
        });

    } catch (error) {
        console.error('Erro ao marcar como paga:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao registrar pagamento',
            erro: error.message
        });
    }
});

// ============================================================
// ADICIONAR OBSERVAÇÃO
// POST /api/contas/:codigo/observacao
// ============================================================
router.post('/:codigo/observacao', autenticar, async (req, res) => {
    try {
        const { codigo } = req.params;
        const { observacao } = req.body;

        if (!observacao || !observacao.trim()) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Observação é obrigatória'
            });
        }

        // 1. Buscar observações atuais
        const result = await pool.query(`
            SELECT "Observações"
            FROM public."Contas_Receber"
            WHERE "Codigo" = $1
        `, [codigo]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Conta não encontrada'
            });
        }

        const obsAnterior = result.rows[0].Observações || '';

        // 2. Buscar data/hora atual em GMT-3
        const agora = new Date();
        const dataHoraBrasil = agora.toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        });

        // 3. Nome do usuário
        const nomeUsuario = req.usuario?.nome || 'Sistema';

        // 4. Montar nova observação (MAIS RECENTE NO TOPO)
        let novaObservacao = '';

        // NOVO REGISTRO NO TOPO
        novaObservacao += '-----------------------\n';
        novaObservacao += `${dataHoraBrasil} - ${nomeUsuario}\n`;
        novaObservacao += '\n';
        novaObservacao += observacao.trim();

        // REGISTROS ANTERIORES EMBAIXO
        if (obsAnterior && obsAnterior.trim()) {
            novaObservacao += '\n\n' + obsAnterior;
        }

        // 5. Atualizar no banco
        await pool.query(`
            UPDATE public."Contas_Receber"
            SET "Observações" = $1
            WHERE "Codigo" = $2
        `, [novaObservacao, codigo]);

        res.json({
            sucesso: true,
            mensagem: 'Observação salva com sucesso'
        });

    } catch (error) {
        console.error('Erro ao salvar observação:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao salvar observação',
            erro: error.message
        });
    }
});

// ============================================================
// ADICIONAR OBSERVAÇÃO DE PAGAMENTO
// ============================================================
router.post('/:codigo/observacao-pagamento', autenticar, async (req, res) => {
    try {
        const { codigo } = req.params;
        const { observacao } = req.body;

        if (!observacao || !observacao.trim()) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Observação é obrigatória'
            });
        }

        // 1. Buscar observações atuais
        const result = await pool.query(`
            SELECT "Observacões_Pagamento"
            FROM public."Contas_Receber"
            WHERE "Codigo" = $1
        `, [codigo]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Conta não encontrada'
            });
        }

        const obsAnterior = result.rows[0].Observacões_Pagamento || '';

        // 2. Buscar data/hora atual em GMT-3
        const agora = new Date();
        const dataHoraBrasil = agora.toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        });

        // 3. Nome do usuário
        const nomeUsuario = req.usuario?.nome || 'Sistema';

        // 4. Montar nova observação (MAIS RECENTE NO TOPO)
        let novaObservacao = '';

        // NOVO REGISTRO NO TOPO
        novaObservacao += '-----------------------\n';
        novaObservacao += `${dataHoraBrasil} - ${nomeUsuario}\n`;
        novaObservacao += '\n';
        novaObservacao += observacao.trim();

        // REGISTROS ANTERIORES EMBAIXO
        if (obsAnterior && obsAnterior.trim()) {
            novaObservacao += '\n\n' + obsAnterior;
        }

        // 5. Atualizar no banco
        await pool.query(`
            UPDATE public."Contas_Receber"
            SET "Observacões_Pagamento" = $1
            WHERE "Codigo" = $2
        `, [novaObservacao, codigo]);

        res.json({
            sucesso: true,
            mensagem: 'Observação de pagamento salva com sucesso'
        });

    } catch (error) {
        console.error('Erro ao salvar observação de pagamento:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao salvar observação de pagamento',
            erro: error.message
        });
    }
});

// ============================================================
// CANCELAR COBRANÇA
// POST /api/contas/:codigo/cancelar
// ============================================================
router.post('/:codigo/cancelar', autenticar, async (req, res) => {
    try {
        const { codigo } = req.params;
        const { motivo, cancelarAsaas } = req.body;

        // Validações
        if (!motivo || !motivo.trim()) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Motivo é obrigatório'
            });
        }

        // 1. Buscar conta atual
        const contaResult = await pool.query(`
            SELECT "Codigo", "Portador", "agendamento_obs", "Centro_Custo", "Observacões_Pagamento", "Descrição", "Valor"
            FROM public."Contas_Receber"
            WHERE "Codigo" = $1
        `, [codigo]);

        if (contaResult.rows.length === 0) {
            return res.status(404).json({
                sucesso: false,
                mensagem: 'Conta não encontrada'
            });
        }

        const conta = contaResult.rows[0];
        const paymentId = conta.Portador;
        const linkAsaas = conta.agendamento_obs;

        // 2. Registrar cancelamento no banco local
        const agora = new Date();
        const dataHoraBrasil = agora.toLocaleString('pt-BR', {
            timeZone: 'America/Sao_Paulo',
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            hour12: false
        });

        const nomeUsuario = req.usuario?.nome || 'Sistema';

        // Montar observação de cancelamento
        const obsAnterior = conta.Observacões_Pagamento || '';
        let novaObservacao = '';

        novaObservacao += '-----------------------\n';
        novaObservacao += `${dataHoraBrasil} - ${nomeUsuario}\n`;
        novaObservacao += '🚫 COBRANÇA CANCELADA\n';
        novaObservacao += '\n';
        novaObservacao += `Motivo: ${motivo.trim()}`;

        if (obsAnterior && obsAnterior.trim()) {
            novaObservacao += '\n\n' + obsAnterior;
        }

        // Atualizar banco (registrar cancelamento)
        // IMPORTANTE: Mantém Data_Vencimento original - registra Data_Pagamento da baixa
        const dataCancelamento = new Date().toISOString().split('T')[0]; // Data atual YYYY-MM-DD

        await pool.query(`
            UPDATE public."Contas_Receber"
            SET "Data_Pagamento" = $1,
                "Total" = NULL,
                "Observacões_Pagamento" = $2
            WHERE "Codigo" = $3
        `, [dataCancelamento, novaObservacao, codigo]);

        // 3. Tentar cancelar no Asaas (se solicitado e houver integração)
        let asaasResult = null;
        let asaasMotivoNaoCancelado = null;

        if (cancelarAsaas && paymentId && paymentId.startsWith('pay_')) {
            try {
                const isProduction = linkAsaas && linkAsaas.includes('www.asaas.com');

                // Buscar API Key
                const apiKeyResult = await pool.query(`
                    SELECT "API_Key"
                    FROM public."Centros_Custos"
                    WHERE CAST("Codigo_Texto" AS TEXT) = CAST($1 AS TEXT)
                `, [conta.Centro_Custo]);

                if (apiKeyResult.rows.length > 0 && apiKeyResult.rows[0].API_Key) {
                    const apiKey = apiKeyResult.rows[0].API_Key;

                    // Cancelar no Asaas
                    const apiUrl = isProduction
                        ? `https://www.asaas.com/api/v3/payments/${paymentId}`
                        : `https://sandbox.asaas.com/api/v3/payments/${paymentId}`;

                    console.log('🚫 CANCELANDO NO ASAAS:', paymentId);

                    const asaasResponse = await fetch(apiUrl, {
                        method: 'DELETE',
                        headers: {
                            'access_token': apiKey,
                            'Content-Type': 'application/json'
                        }
                    });

                    if (asaasResponse.ok) {
                        asaasResult = await asaasResponse.json();
                        console.log('✅ CANCELADA NO ASAAS:', asaasResult);
                    } else {
                        const errorText = await asaasResponse.text();
                        console.log('❌ ERRO AO CANCELAR:', errorText);

                        try {
                            const errorJson = JSON.parse(errorText);
                            asaasMotivoNaoCancelado = errorJson.errors?.[0]?.description || 'Erro ao cancelar no Asaas';
                        } catch {
                            asaasMotivoNaoCancelado = 'Erro ao comunicar com Asaas';
                        }
                    }
                } else {
                    asaasMotivoNaoCancelado = 'API Key não encontrada para este Centro de Custo';
                }
            } catch (asaasError) {
                console.error('Erro ao cancelar no Asaas:', asaasError);
                asaasMotivoNaoCancelado = asaasError.message || 'Erro ao comunicar com Asaas';
            }
        }

        // Montar resumo
        const resumo = {
            bancoLocal: {
                alterado: true,
                acao: 'Cobrança marcada como cancelada'
            },
            asaas: asaasResult ? {
                alterado: true,
                acao: 'Cobrança cancelada no Asaas',
                status: asaasResult.deleted ? 'CANCELADA' : asaasResult.status,
                paymentId: paymentId
            } : {
                alterado: false,
                motivo: asaasMotivoNaoCancelado ||
                    (cancelarAsaas
                        ? (paymentId && paymentId.startsWith('pay_')
                            ? 'Erro ao comunicar com Asaas'
                            : 'Conta sem integração Asaas')
                        : 'Cancelamento no Asaas não solicitado')
            }
        };

        res.json({
            sucesso: true,
            mensagem: 'Cobrança cancelada com sucesso',
            resumo
        });

    } catch (error) {
        console.error('Erro ao cancelar cobrança:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao cancelar cobrança',
            erro: error.message
        });
    }
});

// ============================================================
// GERAÇÃO DE PARCELAS — OPÇÕES DA TELA
// GET /api/contas/gerar/opcoes
// Empresas contabilizáveis (sem o "-TODAS") já com o centro de custo de destino.
// Empresa escolhida → Contas_Receber."Empresa";
// Centros_Custos."Centro_Custo_banco" → Contas_Receber."Centro_Custo" (amarrado, sem exceção).
// ============================================================
router.get('/gerar/opcoes', autenticar, async (req, res) => {
    try {
        const r = await pool.query(`
            SELECT c."Codigo" AS codigo,
                   c."Descrição" AS descricao,
                   CAST(c."Centro_Custo_banco" AS TEXT) AS centro_custo,
                   d."Descrição" AS centro_custo_nome
            FROM public."Centros_Custos" c
            LEFT JOIN public."Centros_Custos" d
                   ON CAST(d."Codigo_Texto" AS TEXT) = CAST(c."Centro_Custo_banco" AS TEXT)
            WHERE COALESCE(c."Inativo", false) = false
              AND c."Codigo" <> 0
            ORDER BY c."Codigo"
        `);
        res.json({ sucesso: true, empresas: r.rows, limites: LIMITES, gravacao: await gravacaoLiberada() });
    } catch (error) {
        console.error('Erro ao carregar opções da geração de contas:', error);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar as opções' });
    }
});

// ============================================================
// GERAÇÃO DE PARCELAS — PRÉVIA (não grava nada)
// POST /api/contas/gerar-previa
// ============================================================
router.post('/gerar-previa', autenticar, async (req, res) => {
    const calc = calcularParcelas(req.body);

    // Formulário ainda pela metade: em vez de 400 seco, devolve o que já dá para
    // dizer — o par valor da parcela ↔ valor total — para a tela responder na hora.
    if (!calc.ok) {
        const espelho = espelhoValores(req.body);
        if (espelho) return res.json({ sucesso: true, parcial: true, ...espelho, erros: calc.erros });
        return res.status(400).json({ sucesso: false, mensagem: calc.erros[0], erros: calc.erros });
    }

    // Sem empresa escolhida a prévia completa sai do mesmo jeito; só não grava.
    const semEmpresa = !Number.isInteger(Number(req.body.empresa)) || Number(req.body.empresa) <= 0;
    if (semEmpresa) {
        return res.json({
            sucesso: true, ...calc, gravacao: false,
            faltaEmpresa: true,
            avisos: [...(calc.avisos || []), 'Escolha a empresa que vai contabilizar para poder gravar.'],
        });
    }

    try {
        const extra = await dadosDoLote(req.body);
        res.json({ sucesso: true, ...calc, ...extra, gravacao: await gravacaoLiberada() });
    } catch (error) {
        console.error('Erro na prévia da geração de contas:', error);
        res.status(error.status || 500).json({ sucesso: false, mensagem: error.mensagem || 'Erro ao calcular a prévia' });
    }
});

// Cliente + centro de custo do lote. Lança { status, mensagem } quando algo não serve.
async function dadosDoLote(corpo) {
    const codigo = Number(corpo.codigoCliente);
    const empresa = Number(corpo.empresa);

    const cli = await pool.query(
        'SELECT "Codigo", "Cliente_Nome", "Cliente_CPF" FROM public."Cliente" WHERE "Codigo" = $1',
        [codigo]
    );
    if (!cli.rows.length) throw { status: 404, mensagem: 'Cliente não encontrado.' };

    const cc = await pool.query(`
        SELECT c."Codigo", c."Descrição", CAST(c."Centro_Custo_banco" AS TEXT) AS centro_custo,
               d."Descrição" AS centro_custo_nome
        FROM public."Centros_Custos" c
        LEFT JOIN public."Centros_Custos" d ON CAST(d."Codigo_Texto" AS TEXT) = CAST(c."Centro_Custo_banco" AS TEXT)
        WHERE c."Codigo" = $1 AND COALESCE(c."Inativo", false) = false AND c."Codigo" <> 0
    `, [empresa]);
    if (!cc.rows.length) throw { status: 400, mensagem: 'Empresa inválida para contabilizar.' };
    const centro = cc.rows[0];
    if (!centro.centro_custo) throw { status: 400, mensagem: `A empresa ${centro.Descrição} não tem centro de custo de destino cadastrado.` };

    return {
        cliente: { codigo: cli.rows[0].Codigo, nome: cli.rows[0].Cliente_Nome, cpf: cli.rows[0].Cliente_CPF },
        contabilizacao: {
            empresa: centro.Codigo,
            empresaNome: centro.Descrição,
            centroCusto: centro.centro_custo,
            centroCustoNome: centro.centro_custo_nome || centro.centro_custo,
        },
    };
}

// ============================================================
// GERAÇÃO DE PARCELAS — GRAVAÇÃO
// POST /api/contas/gerar       { ...mesmos campos da prévia, confirmarDuplicado? }
//
// Tudo em UMA transação. O código vem de vw_proximo_codigo (nextval),
// uma requisição POR PARCELA, de modo que dois usuários nunca pegam o mesmo.
// Erro em qualquer ponto = ROLLBACK (jamais apagar por faixa de códigos, como o Access fazia).
// ============================================================
router.post('/gerar', autenticar, async (req, res) => {
    const calc = calcularParcelas(req.body);
    if (!calc.ok) return res.status(400).json({ sucesso: false, mensagem: calc.erros[0], erros: calc.erros });

    const usuario = req.usuario?.nome || 'Sistema';
    let info;
    try {
        info = await dadosDoLote(req.body);
    } catch (error) {
        return res.status(error.status || 500).json({ sucesso: false, mensagem: error.mensagem || 'Erro ao validar o lote' });
    }

    if (!(await gravacaoLiberada())) {
        return res.status(423).json({
            sucesso: false,
            mensagem: 'Gravação bloqueada neste ambiente (CONTAS_LIBERAR_GRAVACAO). Nada foi gerado.',
        });
    }

    // Duplicidade: mesmo cliente + mesma descrição + mesmo 1º vencimento
    if (req.body.confirmarDuplicado !== true) {
        // pega tanto o lote gerado por aqui ("01/12 - texto") quanto conta de outra
        // origem com a descrição crua (ex.: mensalidade "ALLMAX_Embar: 573-I1")
        const dup = await pool.query(`
            SELECT "Codigo", to_char("Data_Conta", 'DD/MM/YYYY') AS data_conta
            FROM public."Contas_Receber"
            WHERE "Código_Cliente" = $1
              AND "Data_Vencimento" = $2
              AND ("Descrição" ILIKE '%' || $3 OR "Descrição" = $4)
            ORDER BY "Codigo" LIMIT 1
        `, [info.cliente.codigo, calc.parcelas[0].vencimento, ` - ${calc.entrada.descricao}`, calc.entrada.descricao]);
        if (dup.rows.length) {
            return res.status(409).json({
                sucesso: false,
                duplicado: true,
                mensagem: `Já existe conta igual para este cliente (código ${dup.rows[0].Codigo}, gerada em ${dup.rows[0].data_conta}). Gerar assim mesmo?`,
            });
        }
    }

    const cliente = await pool.connect();
    const dataConta = hojeBR();
    const idGrupo = Number(req.usuario?.id_grupo) || 1;
    let codigos = [];

    try {
        await cliente.query('BEGIN');

        // 1) um nextval por parcela (o lote é identificado pelo código da 1ª)
        for (let i = 0; i < calc.parcelas.length; i++) {
            const r = await cliente.query('SELECT proximo_codigo FROM public.vw_proximo_codigo');
            const cod = Number(r.rows[0].proximo_codigo);
            if (!Number.isInteger(cod) || cod <= 0) throw new Error('vw_proximo_codigo devolveu um código inválido');
            codigos.push(cod);
        }
        const lote = codigos[0];

        // 2) grava as parcelas
        const carimbo = `${agoraBR()} - ${usuario}`;
        for (const [i, p] of calc.parcelas.entries()) {
            const rastro = linhaRastro(calc, {
                lote,
                numero: p.numero,
                empresa: info.contabilizacao.empresa,
                centroCusto: info.contabilizacao.centroCusto,
            });
            let observacoes = `-----------------------\n${carimbo}\n${rastro}`;
            if (calc.entrada.observacao) observacoes += `\n\n${calc.entrada.observacao}`;

            await cliente.query(`
                INSERT INTO public."Contas_Receber"
                    ("Codigo", "CPF_CNPJ_CR", "Empresa", "Documento", "Descrição", "Código_Cliente",
                     "Data_Conta", "Data_Vencimento", "Valor", "Centro_Custo", "Observações", "id_grupo")
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
            `, [
                codigos[i],
                info.cliente.cpf || null,
                info.contabilizacao.empresa,
                String(codigos[i]),
                p.descricao,
                info.cliente.codigo,
                dataConta,
                p.vencimento,
                p.valor,
                info.contabilizacao.centroCusto,
                observacoes,
                idGrupo,
            ]);
        }

        await cliente.query('COMMIT');

        console.log(`✅ Lote ${lote}: ${calc.parcelas.length} parcela(s) para o cliente ${info.cliente.codigo} por ${usuario}`);
        res.json({
            sucesso: true,
            mensagem: `${calc.parcelas.length} parcela(s) gerada(s).`,
            lote,
            codigos,
            codigoInicial: codigos[0],
            codigoFinal: codigos[codigos.length - 1],
            qtdParcelas: calc.parcelas.length,
            total: calc.total,
            contabilizacao: info.contabilizacao,
        });
    } catch (error) {
        await cliente.query('ROLLBACK').catch(() => {});
        console.error('❌ Erro ao gerar parcelas:', error);

        await alertarAdm(pool, textoAlertaGerarContas({
            cliente: info.cliente.codigo,
            nomeCliente: info.cliente.nome,
            empresa: info.contabilizacao.empresa,
            centroCusto: info.contabilizacao.centroCusto,
            descricao: calc.entrada.descricao,
            qtdParcelas: calc.parcelas.length,
            valor: moedaBR(calc.base),
            usuario,
            erro: error.message || String(error),
        }));

        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao gerar as parcelas. Nada foi gravado e o ADM foi avisado.',
            erro: error.message,
        });
    } finally {
        cliente.release();
    }
});

// ============================================================
// REPARCELAMENTO — V.2612081709
//
// Gera o lote novo E baixa as parcelas antigas na MESMA transação: ou as duas
// coisas acontecem, ou nenhuma. Se gerasse as novas e falhasse a baixa, o
// cliente ficaria devendo duas vezes.
//
// A baixa segue a regra da casa (Data_Pagamento preenchida + Total NULL = foi
// baixada, não paga), a mesma que o resumo usa para separar paga de baixada.
//
// O Asaas fica FORA da transação, porque cancelar cobrança não é revertível:
// primeiro o banco fecha, depois as cobranças são canceladas uma a uma. O que
// falhar lá vira alerta no ADM e aviso na tela — o banco continua correto.
// ============================================================

// Encargos de UMA parcela em aberto: multa 2% + mora 0,15% ao dia.
// Mesma regra da coluna "Atual" e do modal de resumo (public/js/clientes.js).
const REP_MULTA = 0.02;
const REP_JUROS_DIA = 0.0015;

function repEncargos(valor, dataVencimento, hojeISO) {
    const v = Number(valor) || 0;
    if (v <= 0 || !dataVencimento) return { multa: 0, juros: 0, dias: 0 };
    const venc = new Date(`${String(dataVencimento).slice(0, 10)}T00:00:00Z`);
    const hoje = new Date(`${hojeISO}T00:00:00Z`);
    const dias = Math.round((hoje - venc) / 86400000);
    if (dias <= 0) return { multa: 0, juros: 0, dias: 0 };
    return { multa: v * REP_MULTA, juros: v * REP_JUROS_DIA * dias, dias };
}

// Cancela a cobrança no Asaas. Nunca lança: devolve o motivo da falha.
async function cancelarNoAsaas({ codigo, portador, linkAsaas, centroCusto }) {
    if (!portador || !String(portador).startsWith('pay_')) {
        return { codigo, cancelado: false, semCobranca: true };
    }
    const paymentId = String(portador);
    try {
        const chave = await pool.query(
            `SELECT "API_Key" FROM public."Centros_Custos"
             WHERE CAST("Codigo_Texto" AS TEXT) = CAST($1 AS TEXT)`,
            [centroCusto]
        );
        const apiKey = chave.rows[0]?.API_Key;
        if (!apiKey) {
            return { codigo, paymentId, cancelado: false, motivo: 'Centro de custo sem API Key cadastrada' };
        }

        const producao = linkAsaas && String(linkAsaas).includes('www.asaas.com');
        const base = producao ? 'https://www.asaas.com/api/v3' : 'https://sandbox.asaas.com/api/v3';

        // já cancelada? então não há o que fazer
        const consulta = await fetch(`${base}/payments/${paymentId}`, {
            headers: { access_token: apiKey, 'Content-Type': 'application/json' },
        });
        if (consulta.ok) {
            const cobranca = await consulta.json();
            if (cobranca.deleted === true) {
                return { codigo, paymentId, cancelado: true, jaEstavaCancelada: true };
            }
            if (cobranca.status === 'RECEIVED' || cobranca.status === 'CONFIRMED') {
                return { codigo, paymentId, cancelado: false, motivo: `Cobrança já ${cobranca.status} no Asaas — confira antes de cancelar` };
            }
        }

        const r = await fetch(`${base}/payments/${paymentId}`, {
            method: 'DELETE',
            headers: { access_token: apiKey },
        });
        if (r.ok) return { codigo, paymentId, cancelado: true };

        const texto = await r.text();
        let motivo = `HTTP ${r.status}`;
        try { motivo = JSON.parse(texto).errors?.[0]?.description || motivo; } catch { /* texto cru */ }
        return { codigo, paymentId, cancelado: false, motivo };
    } catch (e) {
        return { codigo, paymentId, cancelado: false, motivo: e.message || 'Falha de comunicação com o Asaas' };
    }
}

// Carrega as parcelas a baixar e confere que servem. `conexao` permite travá-las
// dentro da transação (FOR UPDATE), para ninguém mexer nelas no meio do caminho.
async function carregarParcelasParaBaixar(conexao, codigoCliente, codigos, travar = false) {
    const r = await conexao.query(`
        SELECT "Codigo", "Descrição" AS descricao, "Valor" AS valor,
               "Data_Vencimento" AS data_vencimento, "Data_Pagamento" AS data_pagamento,
               "Empresa" AS empresa, CAST("Centro_Custo" AS TEXT) AS centro_custo,
               "Portador" AS portador, "agendamento_obs" AS link_asaas,
               "Observacões_Pagamento" AS obs_pagamento
        FROM public."Contas_Receber"
        WHERE "Codigo" = ANY($1::int[]) AND "Código_Cliente" = $2
        ORDER BY "Data_Vencimento", "Codigo"
        ${travar ? 'FOR UPDATE' : ''}
    `, [codigos, codigoCliente]);

    const achados = r.rows.map(x => Number(x.Codigo));
    const sumidas = codigos.filter(c => !achados.includes(Number(c)));
    if (sumidas.length) {
        throw { status: 404, mensagem: `Parcela(s) não encontrada(s) para este cliente: ${sumidas.join(', ')}.` };
    }

    // Entre a consulta na tela e o clique, alguém pode ter dado baixa ou
    // registrado pagamento. Nesse caso o reparcelamento não pode seguir.
    const jaQuitadas = r.rows.filter(x => x.data_pagamento);
    if (jaQuitadas.length) {
        throw {
            status: 409,
            mensagem: `${jaQuitadas.length} parcela(s) deixaram de estar em aberto enquanto você montava o reparcelamento (${jaQuitadas.map(x => x.Codigo).join(', ')}). Refaça a consulta.`,
        };
    }

    return r.rows;
}

// Carrega as parcelas de uma BAIXA EM GRUPO. Diferente do reparcelamento, aqui
// nada é gerado e cada baixa é independente: uma parcela que já está quitada não
// invalida o lote, apenas fica de fora. Decidido com o Diniz em 08/12/2026 —
// "apenas eu posso dar baixa em parcela em aberto". Assim o usuário pode filtrar
// por "Todas", marcar o que quiser, e só o que está em aberto é atingido.
async function separarParaBaixaEmGrupo(conexao, codigoCliente, codigos, travar = false) {
    const r = await conexao.query(`
        SELECT "Codigo", "Descrição" AS descricao, "Valor" AS valor,
               "Data_Vencimento" AS data_vencimento, "Data_Pagamento" AS data_pagamento,
               "Total" AS pago, CAST("Centro_Custo" AS TEXT) AS centro_custo,
               "Portador" AS portador, "agendamento_obs" AS link_asaas,
               "Observacões_Pagamento" AS obs_pagamento
        FROM public."Contas_Receber"
        WHERE "Codigo" = ANY($1::int[]) AND "Código_Cliente" = $2
        ORDER BY "Data_Vencimento", "Codigo"
        ${travar ? 'FOR UPDATE' : ''}
    `, [codigos, codigoCliente]);

    const achados = r.rows.map(x => Number(x.Codigo));
    const sumidas = codigos.filter(c => !achados.includes(Number(c)));
    if (sumidas.length) {
        throw { status: 404, mensagem: `Parcela(s) não encontrada(s) para este cliente: ${sumidas.join(', ')}.` };
    }

    const abertas = r.rows.filter(x => !x.data_pagamento);
    const ignoradas = r.rows.filter(x => x.data_pagamento);
    return { abertas, ignoradas };
}

// Nome do cliente, só para o alerta do ADM e para as mensagens
async function nomeDoCliente(codigo) {
    try {
        const r = await pool.query(
            'SELECT "Cliente_Nome" AS nome FROM public."Cliente" WHERE "Codigo" = $1',
            [codigo]
        );
        return r.rows[0]?.nome || null;
    } catch {
        return null;
    }
}

// Resumo do bloco que vai ser baixado: principal, encargos de hoje e o corrigido
function resumirBloco(parcelas, hojeISO) {
    let principal = 0, multa = 0, juros = 0;
    for (const p of parcelas) {
        const v = Number(p.valor) || 0;
        principal += v;
        const e = repEncargos(v, p.data_vencimento, hojeISO);
        multa += e.multa;
        juros += e.juros;
    }
    const arred = (x) => Math.round(x * 100) / 100;
    return {
        qtd: parcelas.length,
        principal: arred(principal),
        multa: arred(multa),
        juros: arred(juros),
        encargos: arred(multa + juros),
        corrigido: arred(principal + multa + juros),
    };
}

// Lista de códigos legível, sem estourar o campo de observação
function listaCodigos(codigos, maximo = 40) {
    const ord = [...codigos].map(Number).sort((a, b) => a - b);
    if (ord.length <= maximo) return ord.join(', ');
    return `${ord.slice(0, maximo).join(', ')} … e mais ${ord.length - maximo} (de ${ord[0]} a ${ord[ord.length - 1]})`;
}

// ============================================================
// DADOS DAS PARCELAS ESCOLHIDAS — só no clique do Reparcelar
// POST /api/contas/reparcelar/dados   { codigoCliente, codigos: [] }
//
// A listagem da aba não traz Empresa, Centro de Custo nem Portador: seriam
// campos puxados a cada consulta simples, sem necessidade. Aqui vêm sob
// demanda, para pré-selecionar a empresa e saber o que há no Asaas.
// ============================================================
router.post('/reparcelar/dados', autenticar, async (req, res) => {
    const codigoCliente = Number(req.body.codigoCliente);
    const codigos = Array.isArray(req.body.codigos) ? req.body.codigos.map(Number).filter(Number.isInteger) : [];

    if (!Number.isInteger(codigoCliente) || codigoCliente <= 0) {
        return res.status(400).json({ sucesso: false, mensagem: 'Cliente inválido.' });
    }
    if (!codigos.length) {
        return res.status(400).json({ sucesso: false, mensagem: 'Marque ao menos uma parcela em aberto.' });
    }
    if (codigos.length > LIMITES.parcelas) {
        return res.status(400).json({ sucesso: false, mensagem: `Não dá para reparcelar mais de ${LIMITES.parcelas} parcelas de uma vez.` });
    }

    try {
        const hojeISO = hojeBR();
        const parcelas = await carregarParcelasParaBaixar(pool, codigoCliente, codigos, false);

        // empresa: só pré-seleciona quando TODAS vêm da mesma
        const empresas = [...new Set(parcelas.map(p => p.empresa).filter(e => e !== null && e !== undefined))];
        const comCobranca = parcelas.filter(p => p.portador && String(p.portador).startsWith('pay_'));

        // descrição sugerida: a da parcela mais antiga, sem o sufixo de parcela
        // ("…QUADRA_01 - 10/140" vira "…QUADRA_01"), senão a numeração dobraria
        const maisAntiga = parcelas[0];
        const descricaoSugerida = String(maisAntiga?.descricao || '')
            .replace(/\s*[-–]\s*\d{1,3}\s*\/\s*\d{1,3}\s*$/, '')    // sufixo " - 10/140"
            .replace(/^\s*\d{1,3}\s*\/\s*\d{1,3}\s*[-–]\s*/, '')     // prefixo "01/60 - "
            .trim();

        res.json({
            sucesso: true,
            bloco: resumirBloco(parcelas, hojeISO),
            descricaoSugerida,
            empresaUnica: empresas.length === 1 ? empresas[0] : null,
            empresasDistintas: empresas.length,
            asaas: { comCobranca: comCobranca.length, codigos: comCobranca.map(p => Number(p.Codigo)) },
            parcelas: parcelas.map(p => ({
                codigo: Number(p.Codigo),
                descricao: p.descricao,
                valor: Number(p.valor) || 0,
                vencimento: p.data_vencimento,
                empresa: p.empresa,
                centroCusto: p.centro_custo,
                temCobrancaAsaas: !!(p.portador && String(p.portador).startsWith('pay_')),
            })),
            calculadoEm: hojeISO,
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ sucesso: false, mensagem: error.mensagem });
        console.error('Erro ao carregar dados do reparcelamento:', error);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar os dados das parcelas.' });
    }
});

// ============================================================
// GRAVAÇÃO DO REPARCELAMENTO
// POST /api/contas/reparcelar
//   { ...mesmos campos de /gerar, codigosBaixar: [], confirmarDuplicado? }
// ============================================================
router.post('/reparcelar', autenticar, async (req, res) => {
    const calc = calcularParcelas(req.body);
    if (!calc.ok) return res.status(400).json({ sucesso: false, mensagem: calc.erros[0], erros: calc.erros });

    const codigosBaixar = Array.isArray(req.body.codigosBaixar)
        ? [...new Set(req.body.codigosBaixar.map(Number).filter(Number.isInteger))]
        : [];
    if (!codigosBaixar.length) {
        return res.status(400).json({ sucesso: false, mensagem: 'Nenhuma parcela foi marcada para baixa. O reparcelamento precisa substituir alguma coisa.' });
    }

    const usuario = req.usuario?.nome || 'Sistema';
    let info;
    try {
        info = await dadosDoLote(req.body);
    } catch (error) {
        return res.status(error.status || 500).json({ sucesso: false, mensagem: error.mensagem || 'Erro ao validar o lote' });
    }

    if (!(await gravacaoLiberada())) {
        return res.status(423).json({
            sucesso: false,
            mensagem: 'Gravação bloqueada neste ambiente (CONTAS_LIBERAR_GRAVACAO). Nada foi gerado nem baixado.',
        });
    }

    const conexao = await pool.connect();
    const hojeISO = hojeBR();
    const idGrupo = Number(req.usuario?.id_grupo) || 1;
    let parcelasBaixadas = [];
    let codigos = [];
    let lote = null;
    let bloco = null;

    try {
        await conexao.query('BEGIN');

        // 1) trava e revalida as parcelas a baixar (dentro da transação)
        parcelasBaixadas = await carregarParcelasParaBaixar(conexao, info.cliente.codigo, codigosBaixar, true);
        bloco = resumirBloco(parcelasBaixadas, hojeISO);

        // 2) códigos das parcelas novas, um nextval por parcela
        for (let i = 0; i < calc.parcelas.length; i++) {
            const r = await conexao.query('SELECT proximo_codigo FROM public.vw_proximo_codigo');
            const cod = Number(r.rows[0].proximo_codigo);
            if (!Number.isInteger(cod) || cod <= 0) throw new Error('vw_proximo_codigo devolveu um código inválido');
            codigos.push(cod);
        }
        lote = codigos[0];

        const carimbo = `${agoraBR()} - ${usuario}`;
        const descontoBloco = Math.round((bloco.corrigido - calc.total) * 100) / 100;

        // 3) grava as parcelas novas, com o rastro de onde vieram
        const origem = [
            `Reparc_lote_${lote}`,
            `Substitui ${bloco.qtd} parcela(s) baixada(s): ${listaCodigos(codigosBaixar)}`,
            `Principal R$ ${moedaBR(bloco.principal)} + encargos R$ ${moedaBR(bloco.encargos)} = R$ ${moedaBR(bloco.corrigido)}`,
            descontoBloco > 0
                ? `Desconto concedido R$ ${moedaBR(descontoBloco)}`
                : (descontoBloco < 0 ? `Acréscimo R$ ${moedaBR(-descontoBloco)}` : 'Sem desconto'),
        ].join('\n');

        for (const [i, p] of calc.parcelas.entries()) {
            const rastro = linhaRastro(calc, {
                lote,
                numero: p.numero,
                empresa: info.contabilizacao.empresa,
                centroCusto: info.contabilizacao.centroCusto,
            });
            let observacoes = `-----------------------\n${carimbo}\n🔁 REPARCELAMENTO\n${rastro}\n${origem}`;
            if (calc.entrada.observacao) observacoes += `\n\n${calc.entrada.observacao}`;

            await conexao.query(`
                INSERT INTO public."Contas_Receber"
                    ("Codigo", "CPF_CNPJ_CR", "Empresa", "Documento", "Descrição", "Código_Cliente",
                     "Data_Conta", "Data_Vencimento", "Valor", "Centro_Custo", "Observações", "id_grupo")
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
            `, [
                codigos[i],
                info.cliente.cpf || null,
                info.contabilizacao.empresa,
                String(codigos[i]),
                p.descricao,
                info.cliente.codigo,
                hojeISO,
                p.vencimento,
                p.valor,
                info.contabilizacao.centroCusto,
                observacoes,
                idGrupo,
            ]);
        }

        // 4) baixa as antigas: Data_Pagamento preenchida e Total NULL.
        //    É a assinatura de "quitada sem dinheiro" que o resumo reconhece.
        for (const p of parcelasBaixadas) {
            const v = Number(p.valor) || 0;
            const e = repEncargos(v, p.data_vencimento, hojeISO);
            const texto = [
                '-----------------------',
                carimbo,
                '🔁 BAIXADA POR REPARCELAMENTO',
                `Lote novo ${lote} — ${calc.parcelas.length} parcela(s) de R$ ${moedaBR(calc.base)} (total R$ ${moedaBR(calc.total)})`,
                `Esta parcela: valor R$ ${moedaBR(v)} + encargos R$ ${moedaBR(e.multa + e.juros)} = R$ ${moedaBR(v + e.multa + e.juros)}${e.dias ? ` (${e.dias} dia(s) de atraso)` : ''}`,
                `Bloco baixado: ${bloco.qtd} parcela(s), principal R$ ${moedaBR(bloco.principal)} + encargos R$ ${moedaBR(bloco.encargos)} = R$ ${moedaBR(bloco.corrigido)}`,
                descontoBloco > 0 ? `Desconto concedido no bloco: R$ ${moedaBR(descontoBloco)}` : null,
                calc.entrada.observacao ? `\n${calc.entrada.observacao}` : null,
            ].filter(Boolean).join('\n');

            const anterior = p.obs_pagamento && String(p.obs_pagamento).trim()
                ? `\n\n${p.obs_pagamento}`
                : '';

            await conexao.query(`
                UPDATE public."Contas_Receber"
                SET "Data_Pagamento" = $1,
                    "Total" = NULL,
                    "Observacões_Pagamento" = $2
                WHERE "Codigo" = $3
            `, [hojeISO, texto + anterior, p.Codigo]);
        }

        await conexao.query('COMMIT');
        console.log(`✅ Reparcelamento lote ${lote}: ${calc.parcelas.length} nova(s), ${parcelasBaixadas.length} baixada(s), cliente ${info.cliente.codigo} por ${usuario}`);
    } catch (error) {
        await conexao.query('ROLLBACK').catch(() => {});
        conexao.release();

        if (error.status) {
            return res.status(error.status).json({ sucesso: false, mensagem: error.mensagem });
        }

        console.error('❌ Erro ao reparcelar:', error);
        await alertarAdm(pool, textoAlertaReparcelamento({
            cliente: info.cliente.codigo,
            nomeCliente: info.cliente.nome,
            qtdNovas: calc.parcelas.length,
            qtdBaixadas: codigosBaixar.length,
            valor: moedaBR(calc.total),
            usuario,
            erro: error.message || String(error),
        }));

        return res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao reparcelar. NADA foi gravado: nem as parcelas novas, nem a baixa das antigas. O ADM foi avisado.',
            erro: error.message,
        });
    }

    conexao.release();

    // 5) banco fechado. Agora o Asaas, fora da transação: cancelar cobrança não
    //    é revertível, então nunca pode decidir o destino do que já foi gravado.
    const resultadosAsaas = [];
    for (const p of parcelasBaixadas) {
        resultadosAsaas.push(await cancelarNoAsaas({
            codigo: Number(p.Codigo),
            portador: p.portador,
            linkAsaas: p.link_asaas,
            centroCusto: p.centro_custo,
        }));
    }
    const pendentes = resultadosAsaas.filter(x => !x.cancelado && !x.semCobranca);
    const canceladas = resultadosAsaas.filter(x => x.cancelado);

    if (pendentes.length) {
        await alertarAdm(pool, textoAlertaReparcelamento({
            cliente: info.cliente.codigo,
            nomeCliente: info.cliente.nome,
            lote,
            qtdNovas: calc.parcelas.length,
            qtdBaixadas: parcelasBaixadas.length,
            valor: moedaBR(calc.total),
            usuario,
            asaasPendentes: pendentes,
        }));
    }

    res.json({
        sucesso: true,
        mensagem: `${calc.parcelas.length} parcela(s) gerada(s) e ${parcelasBaixadas.length} baixada(s).`,
        lote,
        codigos,
        codigoInicial: codigos[0],
        codigoFinal: codigos[codigos.length - 1],
        qtdParcelas: calc.parcelas.length,
        total: calc.total,
        baixadas: parcelasBaixadas.map(p => Number(p.Codigo)),
        bloco,
        contabilizacao: info.contabilizacao,
        asaas: {
            canceladas: canceladas.length,
            pendentes: pendentes.map(p => ({ codigo: p.codigo, motivo: p.motivo })),
        },
    });
});

// ============================================================
// BAIXA EM GRUPO — PRÉVIA
// POST /api/contas/cancelar-lote/dados   { codigoCliente, codigos: [] }
//
// Só leitura. Diz quantas das marcadas estão em aberto (as que serão baixadas),
// quantas já estão quitadas (ignoradas) e quantas têm cobrança viva no Asaas,
// para o pop-up mostrar isso ANTES de o usuário confirmar.
// ============================================================
router.post('/cancelar-lote/dados', autenticar, async (req, res) => {
    const codigoCliente = Number(req.body?.codigoCliente);
    const codigos = Array.isArray(req.body?.codigos)
        ? [...new Set(req.body.codigos.map(Number).filter(Number.isInteger))]
        : [];

    if (!Number.isInteger(codigoCliente) || codigoCliente <= 0) {
        return res.status(400).json({ sucesso: false, mensagem: 'Cliente inválido.' });
    }
    if (!codigos.length) {
        return res.status(400).json({ sucesso: false, mensagem: 'Marque ao menos uma parcela.' });
    }
    if (codigos.length > LIMITES.parcelas) {
        return res.status(400).json({ sucesso: false, mensagem: `Não dá para cancelar mais de ${LIMITES.parcelas} parcelas de uma vez.` });
    }

    try {
        const { abertas, ignoradas } = await separarParaBaixaEmGrupo(pool, codigoCliente, codigos);
        const comAsaas = abertas.filter(p => p.portador && String(p.portador).startsWith('pay_'));
        const total = abertas.reduce((s, p) => s + (Number(p.valor) || 0), 0);

        res.json({
            sucesso: true,
            marcadas: codigos.length,
            qtdAbertas: abertas.length,
            qtdIgnoradas: ignoradas.length,
            qtdComAsaas: comAsaas.length,
            total: Math.round(total * 100) / 100,
            codigosAbertas: abertas.map(p => Number(p.Codigo)),
            gravacao: await gravacaoLiberada(),
        });
    } catch (error) {
        if (error.status) return res.status(error.status).json({ sucesso: false, mensagem: error.mensagem });
        console.error('Erro ao montar a prévia da baixa em grupo:', error);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao carregar os dados das parcelas.' });
    }
});

// ============================================================
// BAIXA EM GRUPO — GRAVAÇÃO
// POST /api/contas/cancelar-lote   { codigoCliente, codigos: [], motivo, cancelarAsaas }
//
// Baixa administrativa de várias parcelas de uma vez: Data_Pagamento preenchida
// e Total NULL, a mesma assinatura de "quitada sem dinheiro" que o resumo e o
// filtro "Canceladas" reconhecem. NÃO gera parcela nenhuma.
//
// Só atinge parcela EM ABERTO. O que já estava quitado entre as marcadas fica
// intacto — em especial o Total de quem pagou de verdade, que não pode ser
// apagado por um clique em lote.
//
// Transação única: ou baixa todas, ou nenhuma. O Asaas vem depois do COMMIT,
// porque cancelar cobrança não tem volta e não pode decidir o destino do que
// já foi gravado.
// ============================================================
router.post('/cancelar-lote', autenticar, async (req, res) => {
    const codigoCliente = Number(req.body?.codigoCliente);
    const codigos = Array.isArray(req.body?.codigos)
        ? [...new Set(req.body.codigos.map(Number).filter(Number.isInteger))]
        : [];
    const motivo = String(req.body?.motivo || '').trim();
    const cancelarAsaas = req.body?.cancelarAsaas !== false;   // padrão: cancela

    if (!Number.isInteger(codigoCliente) || codigoCliente <= 0) {
        return res.status(400).json({ sucesso: false, mensagem: 'Cliente inválido.' });
    }
    if (!codigos.length) {
        return res.status(400).json({ sucesso: false, mensagem: 'Marque ao menos uma parcela para cancelar.' });
    }
    if (codigos.length > LIMITES.parcelas) {
        return res.status(400).json({ sucesso: false, mensagem: `Não dá para cancelar mais de ${LIMITES.parcelas} parcelas de uma vez.` });
    }
    if (!motivo) {
        return res.status(400).json({ sucesso: false, mensagem: 'Informe o motivo do cancelamento.' });
    }
    if (motivo.length > 500) {
        return res.status(400).json({ sucesso: false, mensagem: 'O motivo está muito longo (máximo de 500 caracteres).' });
    }

    if (!(await gravacaoLiberada())) {
        return res.status(423).json({
            sucesso: false,
            mensagem: 'Gravação bloqueada neste ambiente (CONTAS_LIBERAR_GRAVACAO). Nada foi baixado.',
        });
    }

    const usuario = req.usuario?.nome || 'Sistema';
    const nomeCliente = await nomeDoCliente(codigoCliente);
    const conexao = await pool.connect();
    const hojeISO = hojeBR();
    let baixadas = [];
    let ignoradas = [];
    let lote = null;
    let totalBaixado = 0;

    try {
        await conexao.query('BEGIN');

        // 1) trava e separa: só as em aberto são baixadas
        const sep = await separarParaBaixaEmGrupo(conexao, codigoCliente, codigos, true);
        baixadas = sep.abertas;
        ignoradas = sep.ignoradas;

        if (!baixadas.length) {
            await conexao.query('ROLLBACK');
            conexao.release();
            return res.status(409).json({
                sucesso: false,
                mensagem: `Nenhuma das ${codigos.length} parcela(s) marcadas está em aberto. Nada foi alterado.`,
                qtdIgnoradas: ignoradas.length,
            });
        }

        // 2) o lote é o menor código baixado: serve de identificador para achar
        //    o grupo inteiro depois, e para um eventual desfazer
        lote = Math.min(...baixadas.map(p => Number(p.Codigo)));
        totalBaixado = Math.round(baixadas.reduce((s, p) => s + (Number(p.valor) || 0), 0) * 100) / 100;

        const carimbo = `${agoraBR()} - ${usuario}`;
        const cabecalho = [
            '-----------------------',
            carimbo,
            `🚫 COBRANÇA CANCELADA EM GRUPO (Baixa_lote_${lote})`,
            '',
            `Motivo: ${motivo}`,
            `${baixadas.length} parcela(s) canceladas juntas · total R$ ${moedaBR(totalBaixado)}`,
            `Parcelas do lote: ${listaCodigos(baixadas.map(p => Number(p.Codigo)))}`,
        ].join('\n');

        for (const p of baixadas) {
            const texto = `${cabecalho}\nEsta parcela: R$ ${moedaBR(Number(p.valor) || 0)}`;
            const anterior = p.obs_pagamento && String(p.obs_pagamento).trim()
                ? `\n\n${p.obs_pagamento}`
                : '';

            await conexao.query(`
                UPDATE public."Contas_Receber"
                SET "Data_Pagamento" = $1,
                    "Total" = NULL,
                    "Observacões_Pagamento" = $2
                WHERE "Codigo" = $3 AND "Data_Pagamento" IS NULL
            `, [hojeISO, texto + anterior, p.Codigo]);
        }

        await conexao.query('COMMIT');
        console.log(`✅ Baixa em grupo lote ${lote}: ${baixadas.length} parcela(s), R$ ${moedaBR(totalBaixado)}, cliente ${codigoCliente} por ${usuario}`);
    } catch (error) {
        await conexao.query('ROLLBACK').catch(() => {});
        conexao.release();

        if (error.status) {
            return res.status(error.status).json({ sucesso: false, mensagem: error.mensagem });
        }

        console.error('❌ Erro na baixa em grupo:', error);
        await alertarAdm(pool, textoAlertaBaixaLote({
            cliente: codigoCliente,
            nomeCliente,
            qtd: codigos.length,
            valor: moedaBR(totalBaixado),
            motivo,
            usuario,
            erro: error.message || String(error),
        }));

        return res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao cancelar em grupo. NENHUMA parcela foi baixada. O ADM foi avisado.',
            erro: error.message,
        });
    }

    conexao.release();

    // 3) banco fechado. Agora o Asaas, fora da transação.
    const resultadosAsaas = [];
    if (cancelarAsaas) {
        for (const p of baixadas) {
            resultadosAsaas.push(await cancelarNoAsaas({
                codigo: Number(p.Codigo),
                portador: p.portador,
                linkAsaas: p.link_asaas,
                centroCusto: p.centro_custo,
            }));
        }
    }
    const pendentes = resultadosAsaas.filter(x => !x.cancelado && !x.semCobranca);
    const canceladasAsaas = resultadosAsaas.filter(x => x.cancelado);

    if (pendentes.length) {
        await alertarAdm(pool, textoAlertaBaixaLote({
            cliente: codigoCliente,
            nomeCliente,
            lote,
            qtd: baixadas.length,
            valor: moedaBR(totalBaixado),
            motivo,
            usuario,
            asaasPendentes: pendentes,
        }));
    }

    res.json({
        sucesso: true,
        mensagem: `${baixadas.length} parcela(s) cancelada(s).`,
        lote,
        qtdBaixadas: baixadas.length,
        qtdIgnoradas: ignoradas.length,
        total: totalBaixado,
        baixadas: baixadas.map(p => Number(p.Codigo)),
        ignoradas: ignoradas.map(p => Number(p.Codigo)),
        asaas: {
            solicitado: cancelarAsaas,
            canceladas: canceladasAsaas.length,
            pendentes: pendentes.map(p => ({ codigo: p.codigo, motivo: p.motivo })),
        },
    });
});

export default router;

// V.2612081950
