// ============================================================
// CLIENTES.JS - V.2612081950
// JavaScript da tela de clientes
// ============================================================

let clienteAtual = null;
let contaAtual = null;  // Conta atualmente aberta no modal de detalhes
let timeoutBusca = null;

// Parcelas da última consulta de Contas a Receber e o filtro usado,
// para o modal de Resumo somar exatamente o que está na tela
let contasExibidas = [];
let filtroContasAtual = { dataDe: '', dataAte: '', status: '' };

// SELEÇÃO: cada linha da tabela tem caixa de marcação. Ao filtrar, TODAS
// nascem marcadas; o operador desmarca o que não quer. O Resumo, a simulação
// e o reparcelamento trabalham só sobre o que está marcado — e é a mesma
// seleção que vai servir para a baixa em lote.
let contasSelecionadas = new Set();   // códigos (número) marcados

// Regra de encargos (a mesma da coluna "Atual" da tabela)
const RC_MULTA = 0.02;      // 2% de multa sobre o valor
const RC_JUROS_DIA = 0.0015; // 0,15% de juros de mora por dia de atraso

// PAGA x BAIXADA: a baixa administrativa usa os MESMOS campos do pagamento
// (Data_Pagamento preenchida), mas com o campo Total zerado, nulo ou com
// centavos simbólicos. Não existe coluna que marque a baixa, então o valor
// de Total é o único critério: acima de R$ 1,00 houve dinheiro de verdade.
// Até R$ 1,00 (inclusive), nulo ou zero, a parcela foi BAIXADA e o Total
// dela não soma como pagamento.
const RC_MIN_PAGO = 1;
function rcFoiPaga(conta) {
    return !!conta.data_pagamento && rcNum(conta.pago) > RC_MIN_PAGO;
}
function rcFoiBaixada(conta) {
    return !!conta.data_pagamento && rcNum(conta.pago) <= RC_MIN_PAGO;
}

// ============================================================
// INICIALIZAÇÃO
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    verificarAutenticacao();
    carregarDadosUsuario();
    inicializarEventos();
});

// ============================================================
// VERIFICAR AUTENTICAÇÃO
// ============================================================
async function verificarAutenticacao() {
    try {
        const token = localStorage.getItem('token');

        if (!token) {
            window.location.href = '/';
            return;
        }

        const response = await fetch('/api/auth/me', {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            localStorage.removeItem('token');
            localStorage.removeItem('usuario');
            window.location.href = '/';
            return;
        }

        const data = await response.json();
        document.getElementById('userName').textContent = data.nome;

    } catch (error) {
        console.error('Erro ao verificar autenticação:', error);
        localStorage.removeItem('token');
        localStorage.removeItem('usuario');
        window.location.href = '/';
    }
}

// ============================================================
// CARREGAR DADOS DO USUÁRIO
// ============================================================
async function carregarDadosUsuario() {
    try {
        const token = localStorage.getItem('token');

        if (!token) return;

        const response = await fetch('/api/auth/me', {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (response.ok) {
            const data = await response.json();
            document.getElementById('userName').textContent = data.nome;
        }
    } catch (error) {
        console.error('Erro ao carregar dados do usuário:', error);
    }
}

// ============================================================
// INICIALIZAR EVENTOS
// ============================================================
function inicializarEventos() {
    // Busca por código
    const inputCodigo = document.getElementById('inputCodigo');
    inputCodigo.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') {
            buscarPorCodigo(inputCodigo.value);
        }
    });

    // Busca por nome (autocomplete)
    const inputNome = document.getElementById('inputNome');
    inputNome.addEventListener('input', (e) => {
        clearTimeout(timeoutBusca);
        const termo = e.target.value.trim();

        if (termo.length >= 3) {
            timeoutBusca = setTimeout(() => {
                buscarPorNome(termo);
            }, 300); // Aguarda 300ms após parar de digitar
        } else {
            esconderAutocomplete();
        }
    });

    // Navegação com teclado no autocomplete
    inputNome.addEventListener('keydown', (e) => {
        navegarAutocomplete(e);
    });

    // Fechar autocomplete ao clicar fora
    document.addEventListener('click', (e) => {
        if (!e.target.closest('.search-field')) {
            esconderAutocomplete();
        }
    });

    // Botão voltar
    document.getElementById('btnVoltar').addEventListener('click', () => {
        voltarParaBusca();
    });

    // Tabs
    document.querySelectorAll('.tab-button').forEach(btn => {
        btn.addEventListener('click', () => {
            mudarTab(btn.dataset.tab);
        });
    });

    // Botão Ver Contas
    document.getElementById('btnVerContas').addEventListener('click', () => {
        mudarTab('contas');
    });

    // Logout
    document.getElementById('btnLogout').addEventListener('click', logout);
}

// ============================================================
// BUSCAR POR CÓDIGO
// ============================================================
async function buscarPorCodigo(codigo) {
    if (!codigo) {
        alert('Digite um código válido');
        return;
    }

    try {
        const token = localStorage.getItem('token');

        const response = await fetch(`/api/clientes/${codigo}`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            if (response.status === 404) {
                alert('Cliente não encontrado');
            } else {
                alert('Erro ao buscar cliente');
            }
            return;
        }

        const data = await response.json();
        mostrarCliente(data.cliente);

    } catch (error) {
        console.error('Erro:', error);
        alert('Erro ao buscar cliente');
    }
}

// ============================================================
// BUSCAR POR NOME (AUTOCOMPLETE)
// ============================================================
async function buscarPorNome(termo) {
    try {
        const token = localStorage.getItem('token');

        const response = await fetch(`/api/clientes/buscar?nome=${encodeURIComponent(termo)}`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            throw new Error('Erro na busca');
        }

        const data = await response.json();
        mostrarResultadosAutocomplete(data.clientes, data.total);

    } catch (error) {
        console.error('Erro:', error);
        esconderAutocomplete();
    }
}

// ============================================================
// MOSTRAR RESULTADOS AUTOCOMPLETE
// ============================================================
function mostrarResultadosAutocomplete(clientes, total) {
    const container = document.getElementById('autocompleteResults');

    if (!clientes || clientes.length === 0) {
        container.innerHTML = '<div class="autocomplete-vazio">Nenhum cliente encontrado</div>';
        container.classList.add('show');
        return;
    }

    let html = `<div class="autocomplete-header">${total} cliente${total > 1 ? 's' : ''} encontrado${total > 1 ? 's' : ''}</div>`;

    clientes.forEach((cliente, index) => {
        html += `
            <div class="autocomplete-item ${index === 0 ? 'active' : ''}"
                 onclick="selecionarCliente(${cliente.Codigo})"
                 data-codigo="${cliente.Codigo}">
                <div class="autocomplete-nome">👤 ${cliente.Cliente_Nome}</div>
                <div class="autocomplete-info">
                    Código: ${cliente.Codigo} •
                    CPF: ${formatarCPF(cliente.Cliente_CPF) || 'Não informado'}
                </div>
            </div>
        `;
    });

    container.innerHTML = html;
    container.classList.add('show');
}

// ============================================================
// ESCONDER AUTOCOMPLETE
// ============================================================
function esconderAutocomplete() {
    const container = document.getElementById('autocompleteResults');
    container.classList.remove('show');
    container.innerHTML = '';
}

// ============================================================
// NAVEGAR AUTOCOMPLETE COM TECLADO
// ============================================================
function navegarAutocomplete(e) {
    const container = document.getElementById('autocompleteResults');
    const items = container.querySelectorAll('.autocomplete-item');

    if (items.length === 0) return;

    let currentIndex = Array.from(items).findIndex(item => item.classList.contains('active'));

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        currentIndex = (currentIndex + 1) % items.length;
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        currentIndex = currentIndex <= 0 ? items.length - 1 : currentIndex - 1;
    } else if (e.key === 'Enter') {
        e.preventDefault();
        if (currentIndex >= 0) {
            const codigo = items[currentIndex].dataset.codigo;
            selecionarCliente(parseInt(codigo));
        }
        return;
    } else {
        return;
    }

    items.forEach((item, index) => {
        item.classList.toggle('active', index === currentIndex);
    });
}

// ============================================================
// SELECIONAR CLIENTE
// ============================================================
async function selecionarCliente(codigo) {
    esconderAutocomplete();
    await buscarPorCodigo(codigo);
}

// ============================================================
// MOSTRAR DETALHES DO CLIENTE
// ============================================================
function mostrarCliente(cliente) {
    clienteAtual = cliente;

    // Esconder busca, mostrar detalhes
    document.getElementById('searchSection').style.display = 'none';
    document.getElementById('clienteDetalhes').style.display = 'block';

    // Header
    document.getElementById('clienteNome').textContent = cliente.Cliente_Nome || 'Nome não informado';
    document.getElementById('clienteCodigoHeader').textContent = `- Código: ${cliente.Codigo || '0000'}`;

    // Resumo (placeholder - depois conectar com API real)
    document.getElementById('resumoAberto').textContent = 'R$ 0,00';
    document.getElementById('resumoSaidas').textContent = '0';
    document.getElementById('resumoStatus').textContent = 'ADIMPLENTE';

    // Dados
    document.getElementById('dadoNome').textContent = cliente.Cliente_Nome || '-';
    document.getElementById('dadoCodigo').textContent = cliente.Codigo || '-';
    document.getElementById('dadoCpf').textContent = formatarCPF(cliente.Cliente_CPF) || '-';
    document.getElementById('dadoApelido').textContent = cliente.Cliente_Apelido || '-';
    document.getElementById('dadoEmitirCobranca').textContent = cliente.Alerta_Emite_Carta ? '✅ SIM' : '❌ NÃO';
    document.getElementById('dadoDiasAntes').textContent = cliente.Plano_Pgto || '7';

    // Contato
    document.getElementById('dadoEmail').textContent = cliente.Cliente_e_mail || '-';
    document.getElementById('dadoTelefone').textContent = formatarTelefone(cliente.Cliente_Telefone_fixo) || '-';
    document.getElementById('dadoCelular').textContent = formatarTelefone(cliente.Cliente_Telefone_Celular) || '-';

    // Endereço
    document.getElementById('dadoEndereco').textContent = cliente.Cliente_Endereco || '-';
    document.getElementById('dadoBairro').textContent = cliente.Cliente_Bairro || '-';
    document.getElementById('dadoCidade').textContent =
        `${cliente.Cliente_Cidade || '-'} / ${cliente.Cliente_UF || '-'}`;
    document.getElementById('dadoCep').textContent = formatarCEP(cliente.Cliente_CEP) || '-';

    // Observações - Usar renderizador de histórico
    renderizarObservacoes(cliente.Cliente_Obs || '');

    // Limpar inputs
    document.getElementById('inputCodigo').value = '';
    document.getElementById('inputNome').value = '';

    // Carregar dados das tabs
    carregarContasReceber(cliente.Codigo);
    carregarSaidas(cliente.Codigo);
}

// ============================================================
// VOLTAR PARA BUSCA
// ============================================================
function voltarParaBusca() {
    document.getElementById('searchSection').style.display = 'block';
    document.getElementById('clienteDetalhes').style.display = 'none';
    clienteAtual = null;

    // Voltar para tab Dados
    mudarTab('dados');
}

// ============================================================
// MUDAR TAB
// ============================================================
function mudarTab(tabName) {
    // Atualizar botões
    document.querySelectorAll('.tab-button').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === tabName);
    });

    // Atualizar conteúdo
    document.querySelectorAll('.tab-pane').forEach(pane => {
        pane.style.display = 'none';
        pane.classList.remove('active');
    });

    const paneAtivo = document.getElementById(`tab${capitalize(tabName)}`);
    if (paneAtivo) {
        paneAtivo.style.display = 'block';
        paneAtivo.classList.add('active');
    }
}

// ============================================================
// CARREGAR CONTAS A RECEBER
// ============================================================
async function carregarContasReceber(codigoCliente) {
    if (!codigoCliente) return;

    // Definir data de hoje como padrão
    const hoje = new Date().toISOString().split('T')[0];
    document.getElementById('filtroDataAte').value = hoje;

    // Carregar vencidas por padrão
    await filtrarContas(codigoCliente);

    // Event listener para botão filtrar
    document.getElementById('btnFiltrarContas').onclick = () => {
        filtrarContas(codigoCliente);
    };
}

async function filtrarContas(codigoCliente) {
    const container = document.getElementById('listaContas');
    container.innerHTML = '<p class="loading">Carregando</p>';

    try {
        const token = localStorage.getItem('token');
        const dataDe = document.getElementById('filtroDataDe').value;
        const dataAte = document.getElementById('filtroDataAte').value;
        const status = document.getElementById('filtroStatus').value;

        // Guarda o filtro para o modal de Resumo mostrar o que está sendo somado
        filtroContasAtual = { dataDe, dataAte, status };

        let url = `/api/clientes/${codigoCliente}/contas?status=${status}`;
        if (dataDe) url += `&dataDe=${dataDe}`;
        if (dataAte) url += `&dataAte=${dataAte}`;

        const response = await fetch(url, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            throw new Error('Erro ao carregar contas');
        }

        const data = await response.json();
        mostrarContas(data.contas);

    } catch (error) {
        console.error('Erro:', error);
        contasExibidas = [];
        atualizarBotaoResumo();
        container.innerHTML = '<p class="texto-vazio">Erro ao carregar contas</p>';
    }
}

function mostrarContas(contas) {
    const container = document.getElementById('listaContas');

    // Guarda o que foi listado para o modal de Resumo
    contasExibidas = Array.isArray(contas) ? contas : [];

    // Toda consulta nova nasce com tudo marcado
    contasSelecionadas = new Set(contasExibidas.map(c => Number(c.Codigo)));
    atualizarBotaoResumo();

    if (!contas || contas.length === 0) {
        container.innerHTML = '<p class="texto-vazio">Nenhuma conta encontrada</p>';
        return;
    }

    let html = `
        <div class="sel-barra">
            <span class="sel-contador" id="selContador"></span>
            <div class="sel-acoes">
                <button type="button" class="btn-sel" onclick="marcarTodasContas(true)">☑ Marcar todas</button>
                <button type="button" class="btn-sel" onclick="marcarTodasContas(false)">☐ Desmarcar todas</button>
            </div>
        </div>
        <div class="tabela-contas-container">
            <table class="tabela-contas">
                <thead>
                    <tr>
                        <th class="col-sel">
                            <input type="checkbox" id="chkTodasContas" title="Marcar ou desmarcar todas"
                                   onchange="marcarTodasContas(this.checked)">
                        </th>
                        <th>Conta</th>
                        <th>Descrição</th>
                        <th>Vencimento</th>
                        <th>Atual</th>
                        <th>Valor</th>
                        <th>DT_PGTO</th>
                        <th>Pago</th>
                        <th>Link_Asaas</th>
                        <th>Ações</th>
                    </tr>
                </thead>
                <tbody>
    `;

    contas.forEach(conta => {
        const diasAtraso = rcDiasAtraso(conta.data_vencimento);

        // Calcular ATUAL: Valor + 2% multa + 0,15% juros ao dia de atraso
        const encargos = rcEncargosConta(conta);
        const valorAtual = rcNum(conta.valor) + encargos.multa + encargos.juros;

        const linkAsaas = conta.link_asaas
            ? `<a href="${conta.link_asaas}" target="_blank" style="color: #667eea; text-decoration: none;">🔗 Ver</a>`
            : '-';

        // Formatar Pago: "-" se for 0 ou null
        const valorPago = conta.pago && parseFloat(conta.pago) > 0
            ? `R$ ${formatarValor(conta.pago)}`
            : '-';

        const cod = Number(conta.Codigo);
        html += `
            <tr class="linha-conta" data-conta="${cod}">
                <td class="col-sel">
                    <input type="checkbox" class="chk-conta" value="${cod}" checked
                           onchange="alternarContaSelecionada(${cod}, this.checked)">
                </td>
                <td>${conta.Codigo}</td>
                <td>${conta.descricao || '-'}</td>
                <td>${formatarData(conta.data_vencimento)}</td>
                <td class="${!conta.data_pagamento && diasAtraso > 0 ? 'valor-negativo' : ''}">R$ ${formatarValor(valorAtual)}</td>
                <td>R$ ${formatarValor(conta.valor)}</td>
                <td>${conta.data_pagamento ? formatarData(conta.data_pagamento) : '-'}</td>
                <td>${valorPago}</td>
                <td>${linkAsaas}</td>
                <td><button class="btn-detalhes" onclick="verDetalhesConta(${conta.Codigo})">📋 Detalhes</button></td>
            </tr>
        `;
    });

    html += `
                </tbody>
            </table>
        </div>
    `;

    container.innerHTML = html;
    atualizarContadorSelecao();
}

// ============================================================
// SELEÇÃO DE PARCELAS NA TABELA — V.2612081950
// Tudo o que totaliza (Resumo, simulação, reparcelamento) usa rcContasMarcadas().
// ============================================================

// As parcelas marcadas, na ordem em que estão na tela
function rcContasMarcadas() {
    if (!Array.isArray(contasExibidas)) return [];
    return contasExibidas.filter(c => contasSelecionadas.has(Number(c.Codigo)));
}

function alternarContaSelecionada(codigo, marcado) {
    const cod = Number(codigo);
    if (marcado) contasSelecionadas.add(cod);
    else contasSelecionadas.delete(cod);
    atualizarContadorSelecao();
}

function marcarTodasContas(marcado) {
    contasSelecionadas = marcado
        ? new Set(contasExibidas.map(c => Number(c.Codigo)))
        : new Set();
    document.querySelectorAll('.chk-conta').forEach(chk => { chk.checked = marcado; });
    atualizarContadorSelecao();
}

// Contador, estado da caixa-mestra e linhas apagadas
function atualizarContadorSelecao() {
    const total = contasExibidas.length;
    const marcadas = rcContasMarcadas().length;

    const contador = document.getElementById('selContador');
    if (contador) {
        contador.textContent = marcadas === total
            ? `${total} parcela(s) — todas marcadas`
            : `${marcadas} de ${total} parcela(s) marcada(s)`;
        contador.classList.toggle('sel-parcial', marcadas !== total);
    }

    // caixa-mestra: marcada / vazia / traço quando é seleção parcial
    const mestre = document.getElementById('chkTodasContas');
    if (mestre) {
        mestre.checked = marcadas > 0 && marcadas === total;
        mestre.indeterminate = marcadas > 0 && marcadas < total;
    }

    // linha desmarcada fica apagada, para a seleção ser visível de relance
    document.querySelectorAll('.linha-conta').forEach(tr => {
        const cod = Number(tr.dataset.conta);
        tr.classList.toggle('linha-fora', !contasSelecionadas.has(cod));
    });

    atualizarBotaoResumo();
}

// ============================================================
// RESUMO / TOTALIZADORES DA CONSULTA DE CONTAS A RECEBER
// V.2612081135
// Soma exatamente as parcelas listadas na consulta atual.
// ============================================================

// Número seguro.
// ATENÇÃO: o PostgreSQL devolve NUMERIC como TEXTO com ponto decimal ("269.24").
// Só tratar como formato brasileiro (1.234,56) quando houver vírgula — apagar
// o ponto de "269.24" multiplicaria o valor por 100.
function rcNum(v) {
    if (v === null || v === undefined || v === '') return 0;
    if (typeof v === 'number') return isNaN(v) ? 0 : v;

    let s = String(v).trim().replace(/\s/g, '').replace(/R\$/i, '');
    if (s.includes(',')) {
        // formato brasileiro: ponto separa milhar, virgula e o decimal
        s = s.replace(/\./g, '').replace(',', '.');
    }
    // sem virgula: ja vem com ponto decimal (banco ou JS)
    const n = parseFloat(s);
    return isNaN(n) ? 0 : n;
}

// Converte 'YYYY-MM-DD' (ou ISO) em Date LOCAL à meia-noite — evita erro de 1 dia por fuso
function rcDataLocal(data) {
    if (!data) return null;
    const s = String(data);
    const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const d = new Date(s);
    return isNaN(d) ? null : new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

// Hoje à meia-noite, horário local (America/Sao_Paulo no navegador do usuário)
function rcHoje() {
    const h = new Date();
    return new Date(h.getFullYear(), h.getMonth(), h.getDate());
}

// Dias de atraso em relação a hoje (negativo = ainda vai vencer)
function rcDiasAtraso(dataVencimento) {
    const venc = rcDataLocal(dataVencimento);
    if (!venc) return 0;
    return Math.round((rcHoje() - venc) / 86400000);
}

// Multa (2%) + juros de mora (0,15% ao dia) de UMA parcela em aberto e vencida
function rcEncargosConta(conta) {
    const valor = rcNum(conta.valor);
    const dias = rcDiasAtraso(conta.data_vencimento);
    if (conta.data_pagamento || dias <= 0 || valor <= 0) {
        return { multa: 0, juros: 0, dias: dias > 0 ? dias : 0 };
    }
    return {
        multa: valor * RC_MULTA,
        juros: valor * RC_JUROS_DIA * dias,
        dias: dias
    };
}

// Habilita o botão de Resumo só quando há pelo menos uma parcela MARCADA
function atualizarBotaoResumo() {
    const btn = document.getElementById('btnResumoContas');
    if (!btn) return;
    const marcadas = rcContasMarcadas().length;
    btn.disabled = marcadas === 0;
    btn.title = marcadas === 0
        ? 'Marque ao menos uma parcela para ver o resumo'
        : `Totalizadores de ${marcadas} parcela(s) marcada(s)`;
}

// Núcleo do cálculo — devolve todos os totalizadores
function calcularResumoContas(contas) {
    const r = {
        qtdTotal: 0,
        // recebidas de verdade (Total > R$ 1,00)
        totalRecebido: 0, qtdRecebidas: 0, valorOriginalRecebido: 0,
        // baixadas (quitadas sem dinheiro)
        qtdBaixadas: 0, valorBaixado: 0,
        // em aberto
        totalAberto: 0, qtdAbertas: 0, totalAbertoCorrigido: 0, multa: 0, juros: 0,
        // vencidas
        qtdVencidas: 0, valorVencido: 0, somaDias: 0, somaDiasPonderada: 0,
        atrasoMedio: 0, atrasoPonderado: 0, maiorAtraso: 0,
        vencMaisAntiga: null, vencMaisRecente: null,
        // a vencer
        qtdAVencer: 0, valorAVencer: 0
    };

    (contas || []).forEach(conta => {
        r.qtdTotal++;
        const valor = rcNum(conta.valor);

        if (rcFoiPaga(conta)) {
            // PAGA de verdade: o dinheiro que entrou está no campo [Total]
            r.qtdRecebidas++;
            r.totalRecebido += rcNum(conta.pago);
            r.valorOriginalRecebido += valor;
            return;
        }

        if (rcFoiBaixada(conta)) {
            // BAIXADA: quitada sem dinheiro (repactuação, perdão, acerto).
            // O [Total] simbólico dela NÃO soma como pagamento.
            r.qtdBaixadas++;
            r.valorBaixado += valor;
            return;
        }

        // EM ABERTO
        r.qtdAbertas++;
        r.totalAberto += valor;

        const enc = rcEncargosConta(conta);
        r.multa += enc.multa;
        r.juros += enc.juros;
        r.totalAbertoCorrigido += valor + enc.multa + enc.juros;

        const dias = rcDiasAtraso(conta.data_vencimento);
        if (dias > 0) {
            // VENCIDA
            r.qtdVencidas++;
            r.valorVencido += valor;
            r.somaDias += dias;
            r.somaDiasPonderada += dias * valor;
            if (dias > r.maiorAtraso) r.maiorAtraso = dias;

            const venc = rcDataLocal(conta.data_vencimento);
            if (!r.vencMaisAntiga || venc < r.vencMaisAntiga) r.vencMaisAntiga = venc;
            if (!r.vencMaisRecente || venc > r.vencMaisRecente) r.vencMaisRecente = venc;
        } else {
            r.qtdAVencer++;
            r.valorAVencer += valor;
        }
    });

    // Prazo médio de atraso: simples (por parcela) e ponderado (pelo valor)
    r.atrasoMedio = r.qtdVencidas > 0 ? r.somaDias / r.qtdVencidas : 0;
    r.atrasoPonderado = r.valorVencido > 0 ? r.somaDiasPonderada / r.valorVencido : 0;
    r.diferencaRecebida = r.totalRecebido - r.valorOriginalRecebido;
    r.encargos = r.multa + r.juros;

    return r;
}

function rcMoeda(v) {
    return 'R$ ' + formatarValor(v);
}

function rcDias(v) {
    const n = Math.round(v);
    return n === 1 ? '1 dia' : `${n} dias`;
}

function rcDataBR(d) {
    if (!d) return '-';
    return d.toLocaleDateString('pt-BR');
}

const RC_STATUS_TEXTO = {
    vencidas: 'Vencidas (em aberto, vencimento anterior a hoje)',
    abertas: 'Abertas (sem pagamento)',
    quitadas: 'Quitadas (com pagamento, inclui as canceladas)',
    canceladas: 'Canceladas (quitadas sem entrada de dinheiro)',
    todas: 'Todas'
};

function abrirModalResumo() {
    if (!contasExibidas || contasExibidas.length === 0) {
        alert('Faça a consulta primeiro: o resumo soma as parcelas que estão na tela.');
        return;
    }

    // Só o que está MARCADO entra na conta
    const marcadas = rcContasMarcadas();
    if (marcadas.length === 0) {
        alert('Nenhuma parcela marcada. Marque ao menos uma para ver o resumo.');
        return;
    }

    const r = calcularResumoContas(marcadas);
    const set = (id, txt) => {
        const el = document.getElementById(id);
        if (el) el.textContent = txt;
    };

    // Contexto
    set('rcCliente', clienteAtual
        ? `${clienteAtual.Cliente_Nome || clienteAtual.nome || '-'} (${clienteAtual.Codigo})`
        : '-');
    const de = filtroContasAtual.dataDe ? formatarData(filtroContasAtual.dataDe) : 'sem data inicial';
    const ate = filtroContasAtual.dataAte ? formatarData(filtroContasAtual.dataAte) : 'sem data final';
    set('rcPeriodo', `${de} até ${ate}`);
    set('rcStatus', RC_STATUS_TEXTO[filtroContasAtual.status] || filtroContasAtual.status || '-');
    // deixa explícito quando o operador desmarcou alguma coisa
    set('rcQtdTotal', marcadas.length === contasExibidas.length
        ? String(r.qtdTotal)
        : `${r.qtdTotal} (de ${contasExibidas.length} na consulta)`);

    // Recebido (só o que teve dinheiro: Total > R$ 1,00)
    set('rcTotalRecebido', rcMoeda(r.totalRecebido));
    set('rcQtdRecebidas', String(r.qtdRecebidas));
    set('rcNotaRecebidas', r.qtdRecebidas > 0
        ? `ticket médio ${rcMoeda(r.totalRecebido / r.qtdRecebidas)}`
        : 'nenhuma parcela paga na consulta');
    set('rcValorOriginalRecebido', rcMoeda(r.valorOriginalRecebido));
    const sinal = r.diferencaRecebida >= 0 ? '+' : '−';
    set('rcDiferencaRecebida', `${sinal} ${rcMoeda(Math.abs(r.diferencaRecebida))}`);

    // Baixadas (quitadas sem dinheiro)
    set('rcQtdBaixadas', String(r.qtdBaixadas));
    set('rcValorBaixado', rcMoeda(r.valorBaixado));
    const quitadas = r.qtdRecebidas + r.qtdBaixadas;
    set('rcNotaBaixadas', quitadas > 0
        ? `${Math.round(r.qtdBaixadas / quitadas * 100)}% das quitadas saíram sem entrar dinheiro`
        : 'nenhuma parcela quitada na consulta');

    // Em aberto
    set('rcTotalAberto', rcMoeda(r.totalAberto));
    set('rcQtdAbertas', String(r.qtdAbertas));
    set('rcNotaAbertas', r.qtdAbertas > 0
        ? `${r.qtdVencidas} vencida(s) e ${r.qtdAVencer} a vencer (${rcMoeda(r.valorAVencer)})`
        : 'nenhuma parcela em aberto na consulta');
    set('rcTotalAbertoCorrigido', rcMoeda(r.totalAbertoCorrigido));
    set('rcEncargos', rcMoeda(r.encargos));
    set('rcEncargosDetalhe', `multa ${rcMoeda(r.multa)} + juros ${rcMoeda(r.juros)}`);

    // Atraso
    set('rcQtdVencidas', String(r.qtdVencidas));
    set('rcValorVencido', rcMoeda(r.valorVencido));
    set('rcAtrasoMedio', r.qtdVencidas > 0 ? rcDias(r.atrasoMedio) : '-');
    set('rcAtrasoPonderado', r.qtdVencidas > 0 ? rcDias(r.atrasoPonderado) : '-');
    set('rcVencMaisAntiga', rcDataBR(r.vencMaisAntiga));
    set('rcVencMaisRecente', rcDataBR(r.vencMaisRecente));
    set('rcMaiorAtraso', r.qtdVencidas > 0 ? rcDias(r.maiorAtraso) : '-');

    set('rcDataCalculo', rcHoje().toLocaleDateString('pt-BR'));

    // bloco de simulação de reparcelamento, sobre o que está em aberto E marcado
    rpIniciar(r, marcadas);

    document.getElementById('modalResumoContas').classList.add('show');
}

function fecharModalResumo() {
    document.getElementById('modalResumoContas').classList.remove('show');
}

// ============================================================
// SIMULAÇÃO DE REPARCELAMENTO DO QUE ESTÁ EM ABERTO
// V.2612081950
// O desconto incide SOBRE OS ENCARGOS; o principal não muda.
// Total a reparcelar = principal + (encargos − desconto),
// que é o mesmo que "Em aberto corrigido" − desconto, porque o
// corrigido já contém os encargos (somá-los de novo contaria em dobro).
// ============================================================

let rpResumo = null;              // resumo da consulta aberta no modal
let rpContasAbertas = [];         // as parcelas em aberto MARCADAS: as que serão baixadas
let rpUltimoCampo = 'qtd';        // qual dos dois o usuário digitou por último
let rpAtualizando = false;        // trava contra recursão entre os campos

function rpEl(id) { return document.getElementById(id); }

// Percentual de desconto digitado, limitado a 0..100
function rpPercentualDesconto() {
    const p = rcNum(rpEl('rpDesconto').value);
    if (!isFinite(p) || p < 0) return 0;
    return p > 100 ? 100 : p;
}

function rpEncargos()  { return rpResumo ? rpResumo.encargos : 0; }
function rpPrincipal() { return rpResumo ? rpResumo.totalAberto : 0; }
function rpValorDesconto() { return rpEncargos() * rpPercentualDesconto() / 100; }

// O que sobra para reparcelar, já com o desconto aplicado
function rpTotalReparcelar() {
    const t = rpPrincipal() + rpEncargos() - rpValorDesconto();
    return t > 0 ? t : 0;
}

// Teto de parcelas aceito pelo servidor (LIMITES.parcelas em shared/contas-parcelas.js)
const RP_MAX_PARCELAS = 360;

// Divide o total em N parcelas TODAS IGUAIS, trabalhando em CENTAVOS.
// Sem compensação de arredondamento (decidido com o Diniz em 08/12/2026):
// a última NÃO absorve a sobra, de modo que isto é exatamente o que a
// gravação faz — o gerador recebe o valor da parcela e multiplica por N.
// Por isso o total efetivo pode diferir do alvo em alguns centavos, e essa
// diferença é mostrada na conferência em vez de ser escondida.
function rpPlanoParcelas(total, n) {
    const totalCent = Math.round(total * 100);
    if (n < 1 || n > RP_MAX_PARCELAS || totalCent <= 0) return null;

    const valorCent = Math.round(totalCent / n);   // half-up, igual ao servidor
    if (valorCent <= 0) return null;

    return montarPlano(n, valorCent / 100, total);
}

// Plano com parcelas iguais a partir do valor e da quantidade
function montarPlano(n, valor, totalAlvo) {
    const efetivo = Math.round(valor * 100) * n / 100;
    return {
        n: n,
        valor: valor,
        total: efetivo,                                  // o que realmente vai ser gerado
        alvo: totalAlvo,
        diferenca: Math.round((efetivo - totalAlvo) * 100) / 100
    };
}

// Quantas parcelas de um valor dado cabem no total
function rpQtdPorValor(total, valorParcela) {
    const totalCent = Math.round(total * 100);
    const valorCent = Math.round(valorParcela * 100);
    if (totalCent <= 0 || valorCent <= 0) return 0;
    const n = Math.ceil(totalCent / valorCent);
    return n > RP_MAX_PARCELAS ? RP_MAX_PARCELAS : n;
}

// Recalcula tudo. origem: 'desconto' | 'qtd' | 'valor'
function rpRecalcular(origem) {
    if (rpAtualizando || !rpResumo) return;
    rpAtualizando = true;

    try {
        const encargos = rpEncargos();
        const desconto = rpValorDesconto();
        const total = rpTotalReparcelar();

        // 1. desconto
        rpEl('rpDescontoNota').textContent =
            `encargos ${rcMoeda(encargos)} − desconto ${rcMoeda(desconto)} = ${rcMoeda(encargos - desconto)}`;

        // 2. total a reparcelar
        rpEl('rpTotal').value = formatarValor(total);
        rpEl('rpTotalNota').textContent =
            `principal ${rcMoeda(rpPrincipal())} + encargos com desconto ${rcMoeda(encargos - desconto)}`;

        // 3 e 4. parcelas <-> valor da parcela
        if (origem === 'valor') rpUltimoCampo = 'valor';
        if (origem === 'qtd') rpUltimoCampo = 'qtd';

        let plano = null;

        if (rpUltimoCampo === 'valor') {
            const valorDigitado = rcNum(rpEl('rpValorParcela').value);
            const n = rpQtdPorValor(total, valorDigitado);
            if (n > 0) {
                rpEl('rpQtd').value = n;
                // mantém exatamente o valor digitado: todas as parcelas iguais a ele
                plano = montarPlano(n, valorDigitado, total);
            }
        } else {
            const n = parseInt(rpEl('rpQtd').value, 10);
            plano = rpPlanoParcelas(total, n);
            if (plano) rpEl('rpValorParcela').value = formatarValor(plano.valor);
        }

        rpDesenharPlano(plano);
    } finally {
        rpAtualizando = false;
    }
}

function rpDesenharPlano(plano) {
    const caixa = rpEl('rpPlano');
    const btn = rpEl('btnReparcelar');

    if (!plano || plano.n < 1 || plano.total <= 0) {
        caixa.innerHTML = '<p class="rp-plano-vazio">Informe o número de parcelas ou o valor de cada uma.</p>';
        rpEl('rpQtdNota').innerHTML = '&nbsp;';
        if (btn) btn.disabled = true;
        return;
    }

    if (btn) btn.disabled = false;

    rpEl('rpQtdNota').textContent = 'todas as parcelas iguais';

    // a diferença de centavos contra o total a reparcelar aparece, não é compensada
    const dif = plano.diferenca || 0;
    const notaDif = dif === 0
        ? ''
        : ` · <span class="rp-dif">${dif > 0 ? '+' : '−'} ${rcMoeda(Math.abs(dif))} ${dif > 0 ? 'acima' : 'abaixo'} do total a reparcelar</span>`;

    caixa.innerHTML = `
        <div class="rp-plano-linha"><strong>${plano.n} × ${rcMoeda(plano.valor)}</strong></div>
        <div class="rp-plano-conferencia">
            soma das parcelas: <strong>${rcMoeda(plano.total)}</strong>${notaDif} ·
            desconto concedido: <strong>${rcMoeda(rpValorDesconto())}</strong>
            (${formatarValor(rpPercentualDesconto())}% dos encargos) ·
            parcelas em aberto marcadas: <strong>${rpResumo.qtdAbertas}</strong>
        </div>
    `;
}

// Prepara o bloco toda vez que o modal abre.
// `marcadas` são as parcelas que entraram na conta; guardamos as EM ABERTO
// porque são exatamente as que o reparcelamento vai baixar.
function rpIniciar(resumo, marcadas) {
    rpResumo = resumo;
    rpUltimoCampo = 'qtd';
    rpContasAbertas = (marcadas || []).filter(c => !c.data_pagamento);

    const temAberto = resumo && resumo.qtdAbertas > 0 && resumo.totalAbertoCorrigido > 0;
    rpEl('rpCampos').style.display = temAberto ? '' : 'none';
    rpEl('rpVazio').style.display = temAberto ? 'none' : '';
    rpEl('rpPlano').style.display = temAberto ? '' : 'none';
    if (!temAberto) return;

    rpEl('rpDesconto').value = '0';
    rpEl('rpQtd').value = '1';
    rpRecalcular('qtd');
}

// Botão Reparcelar — NÃO grava nada: leva o que foi simulado para o formulário
// "Gerar contas", já preenchido. A gravação só acontece lá, no Confirmar.
async function rpReparcelar() {
    const n = parseInt(rpEl('rpQtd').value, 10);
    const total = rpTotalReparcelar();
    const plano = rpUltimoCampo === 'valor'
        ? montarPlano(n, rcNum(rpEl('rpValorParcela').value), total)
        : rpPlanoParcelas(total, n);

    if (!plano || !plano.n) {
        alert('Informe o número de parcelas ou o valor de cada uma.');
        return;
    }
    if (!rpContasAbertas.length) {
        alert('Nenhuma parcela em aberto marcada. Marque na tabela as parcelas que serão substituídas.');
        return;
    }
    if (typeof window.abrirGerarContasReparcelamento !== 'function') {
        alert('O formulário de geração de contas não está disponível nesta tela.');
        return;
    }

    const btn = rpEl('btnReparcelar');
    if (btn) { btn.disabled = true; btn.textContent = 'Carregando...'; }

    try {
        // Empresa, centro de custo e cobrança no Asaas só são buscados AGORA,
        // para não pesar cada consulta simples da aba.
        const resposta = await fetch('/api/contas/reparcelar/dados', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            },
            body: JSON.stringify({
                codigoCliente: clienteAtual ? clienteAtual.Codigo : null,
                codigos: rpContasAbertas.map(c => Number(c.Codigo))
            })
        });
        const dados = await resposta.json();
        if (!dados.sucesso) {
            alert(dados.mensagem || 'Não foi possível carregar os dados das parcelas.');
            return;
        }

        // o desconto combinado fica registrado na observação das duas pontas
        const observacao = [
            `Reparcelamento de ${dados.bloco.qtd} parcela(s).`,
            `Principal ${rcMoeda(dados.bloco.principal)} + encargos ${rcMoeda(dados.bloco.encargos)} = ${rcMoeda(dados.bloco.corrigido)}.`,
            rpPercentualDesconto() > 0
                ? `Desconto de ${formatarValor(rpPercentualDesconto())}% sobre os encargos (${rcMoeda(rpValorDesconto())}).`
                : 'Sem desconto nos encargos.'
        ].join(' ');

        fecharModalResumo();
        await window.abrirGerarContasReparcelamento({ dados, plano, observacao });
    } catch (e) {
        console.error(e);
        alert('Erro de comunicação ao preparar o reparcelamento.');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '🔁 Reparcelar'; }
    }
}

// ============================================================
// CANCELAR EM GRUPO (baixa em lote) — V.2612081950
//
// Não gera parcela nenhuma: baixa as marcadas que estão EM ABERTO.
// O que já está quitado entre as marcadas fica intacto — em especial o
// Total de quem pagou de verdade. Decidido com o Diniz em 08/12/2026.
// ============================================================

let blDados = null;   // prévia devolvida pelo servidor

function blEl(id) { return document.getElementById(id); }

async function blAbrir() {
    const marcadas = rcContasMarcadas();
    if (!marcadas.length) {
        alert('Nenhuma parcela marcada. Marque na tabela o que você quer cancelar.');
        return;
    }
    if (!clienteAtual) {
        alert('Abra a ficha de um cliente primeiro.');
        return;
    }

    const btn = blEl('btnBaixaLote');
    if (btn) { btn.disabled = true; btn.textContent = 'Carregando...'; }

    try {
        const resposta = await fetch('/api/contas/cancelar-lote/dados', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            },
            body: JSON.stringify({
                codigoCliente: clienteAtual.Codigo,
                codigos: marcadas.map(c => Number(c.Codigo))
            })
        });
        const d = await resposta.json();
        if (!d.sucesso) {
            alert(d.mensagem || 'Não foi possível carregar os dados das parcelas.');
            return;
        }
        if (!d.qtdAbertas) {
            alert(`Nenhuma das ${d.marcadas} parcela(s) marcadas está em aberto.\n\nA baixa em grupo só atinge parcela em aberto — o que já está quitado não é alterado.`);
            return;
        }

        blDados = d;
        blEl('blResumo').innerHTML = [
            `<div class="bl-linha bl-forte"><span>Serão canceladas</span><b>${d.qtdAbertas} parcela(s)</b></div>`,
            `<div class="bl-linha bl-forte"><span>Valor</span><b>${rcMoeda(d.total)}</b></div>`,
            d.qtdIgnoradas
                ? `<div class="bl-linha bl-ignorado"><span>Já quitadas, ficam de fora</span><b>${d.qtdIgnoradas} parcela(s)</b></div>`
                : '',
            `<div class="bl-linha"><span>Com cobrança no Asaas</span><b>${d.qtdComAsaas}</b></div>`,
            d.gravacao === false
                ? '<div class="bl-linha bl-travado"><span>⚠️ Gravação bloqueada neste ambiente</span><b>nada será alterado</b></div>'
                : ''
        ].filter(Boolean).join('');

        const nota = blEl('blAsaasNota');
        if (nota) {
            nota.textContent = d.qtdComAsaas
                ? `${d.qtdComAsaas} cobrança(s) serão canceladas no Asaas — isso não tem volta`
                : 'nenhuma das parcelas tem cobrança no Asaas';
        }
        const chk = blEl('blAsaas');
        if (chk) { chk.disabled = !d.qtdComAsaas; chk.checked = d.qtdComAsaas > 0; }

        blEl('blMotivo').value = '';
        blEl('modalBaixaLote').classList.add('show');
        setTimeout(() => blEl('blMotivo').focus(), 50);
    } catch (e) {
        console.error(e);
        alert('Erro de comunicação ao preparar o cancelamento em grupo.');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '🚫 Cancelar em grupo'; }
    }
}

function blFechar() {
    blEl('modalBaixaLote').classList.remove('show');
    blDados = null;
}

async function blConfirmar() {
    if (!blDados || !clienteAtual) { blFechar(); return; }

    const motivo = blEl('blMotivo').value.trim();
    if (!motivo) {
        alert('Informe o motivo do cancelamento. Ele fica gravado na observação de todas as parcelas do grupo.');
        blEl('blMotivo').focus();
        return;
    }

    const cancelarAsaas = blEl('blAsaas').checked && blDados.qtdComAsaas > 0;

    const texto = [
        '⚠️ CANCELAR EM GRUPO',
        '',
        `VAI BAIXAR ${blDados.qtdAbertas} parcela(s), ${rcMoeda(blDados.total)}`,
        blDados.qtdIgnoradas ? `NÃO MEXE em ${blDados.qtdIgnoradas} parcela(s) já quitada(s)` : null,
        cancelarAsaas
            ? `VAI CANCELAR ${blDados.qtdComAsaas} cobrança(s) no Asaas`
            : 'NÃO mexe no Asaas',
        '',
        `Motivo: ${motivo}`,
        '',
        'Isto não tem desfazer. Confirma?'
    ].filter(Boolean).join('\n');

    if (!confirm(texto)) return;

    const btn = blEl('blConfirmar');
    if (btn) { btn.disabled = true; btn.textContent = 'Cancelando...'; }

    try {
        const resposta = await fetch('/api/contas/cancelar-lote', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${localStorage.getItem('token')}`
            },
            body: JSON.stringify({
                codigoCliente: clienteAtual.Codigo,
                codigos: blDados.codigosAbertas,
                motivo,
                cancelarAsaas
            })
        });
        const r = await resposta.json();

        if (!r.sucesso) {
            alert(r.mensagem || 'Não foi possível cancelar as parcelas.');
            return;
        }

        const aviso = [
            `✅ ${r.qtdBaixadas} parcela(s) cancelada(s) — ${rcMoeda(r.total)}`,
            `Lote da baixa: Baixa_lote_${r.lote}`,
            r.qtdIgnoradas ? `${r.qtdIgnoradas} já estavam quitadas e não foram tocadas.` : null,
            r.asaas && r.asaas.solicitado
                ? `Asaas: ${r.asaas.canceladas} cobrança(s) cancelada(s).`
                : null,
            r.asaas && r.asaas.pendentes && r.asaas.pendentes.length
                ? `\n⚠️ ${r.asaas.pendentes.length} cobrança(s) NÃO foram canceladas no Asaas e seguem ativas:\n` +
                  r.asaas.pendentes.slice(0, 10).map(p => `  • conta ${p.codigo}: ${p.motivo}`).join('\n') +
                  '\n\nO banco já está correto. O ADM foi avisado.'
                : null
        ].filter(Boolean).join('\n');

        alert(aviso);

        blFechar();
        fecharModalResumo();
        // filtrarContas e não carregarContasReceber: este refaz a consulta
        // mantendo o período e o status que o usuário escolheu.
        await filtrarContas(clienteAtual.Codigo);
    } catch (e) {
        console.error(e);
        alert('Erro de comunicação. Confira na tela se as parcelas foram canceladas antes de tentar de novo.');
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '🚫 Cancelar as parcelas'; }
    }
}

// Liga os campos do reparcelamento assim que a página carrega
document.addEventListener('DOMContentLoaded', () => {
    const d = document.getElementById('rpDesconto');
    const q = document.getElementById('rpQtd');
    const v = document.getElementById('rpValorParcela');
    if (!d || !q || !v) return;

    d.addEventListener('input', () => rpRecalcular('desconto'));
    q.addEventListener('input', () => rpRecalcular('qtd'));
    v.addEventListener('input', () => rpRecalcular('valor'));

    // ao sair do campo, normaliza o que foi digitado
    v.addEventListener('blur', () => {
        const n = rcNum(v.value);
        if (n > 0) { v.value = formatarValor(n); }
    });
    d.addEventListener('blur', () => {
        d.value = formatarValor(rpPercentualDesconto());
        rpRecalcular('desconto');
    });
});

// Texto do resumo para colar em WhatsApp, e-mail ou planilha
function copiarResumoContas() {
    const marcadas = rcContasMarcadas();
    const r = calcularResumoContas(marcadas);
    const nome = clienteAtual ? (clienteAtual.Cliente_Nome || clienteAtual.nome || '') : '';
    const de = filtroContasAtual.dataDe ? formatarData(filtroContasAtual.dataDe) : 'inicio';
    const ate = filtroContasAtual.dataAte ? formatarData(filtroContasAtual.dataAte) : 'hoje';

    const texto = [
        `RESUMO CONTAS A RECEBER — ${nome}`,
        `Periodo (vencimento): ${de} a ${ate} | Status: ${RC_STATUS_TEXTO[filtroContasAtual.status] || '-'}`,
        `Parcelas consideradas: ${r.qtdTotal}${marcadas.length === contasExibidas.length ? '' : ` (marcadas, de ${contasExibidas.length} na consulta)`}`,
        ``,
        `RECEBIDO (parcelas com pagamento acima de R$ 1,00)`,
        `Total recebido: ${rcMoeda(r.totalRecebido)} em ${r.qtdRecebidas} parcela(s)`,
        `Valor original das pagas: ${rcMoeda(r.valorOriginalRecebido)}`,
        ``,
        `BAIXADAS (quitadas sem entrada de dinheiro)`,
        `Valor baixado: ${rcMoeda(r.valorBaixado)} em ${r.qtdBaixadas} parcela(s)`,
        ``,
        `EM ABERTO`,
        `Total em aberto: ${rcMoeda(r.totalAberto)} em ${r.qtdAbertas} parcela(s)`,
        `Em aberto corrigido: ${rcMoeda(r.totalAbertoCorrigido)} (multa 2% + mora 0,15%/dia)`,
        `Encargos: ${rcMoeda(r.encargos)} (multa ${rcMoeda(r.multa)} + juros ${rcMoeda(r.juros)})`,
        ``,
        `ATRASO DAS VENCIDAS`,
        `Vencidas: ${r.qtdVencidas} parcela(s) — ${rcMoeda(r.valorVencido)}`,
        `Prazo medio simples: ${r.qtdVencidas > 0 ? rcDias(r.atrasoMedio) : '-'}`,
        `Prazo medio ponderado pelo valor: ${r.qtdVencidas > 0 ? rcDias(r.atrasoPonderado) : '-'}`,
        `Maior atraso: ${r.qtdVencidas > 0 ? rcDias(r.maiorAtraso) : '-'}`,
        ``,
        `Calculado em ${rcHoje().toLocaleDateString('pt-BR')} — V.2612081950`
    ].join('\n');

    const aviso = () => {
        const btn = document.querySelector('#modalResumoContas .modal-footer .btn-modal-cancelar');
        if (!btn) return;
        const original = btn.textContent;
        btn.textContent = '✅ Copiado!';
        setTimeout(() => { btn.textContent = original; }, 2000);
    };

    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(texto).then(aviso).catch(() => alert(texto));
    } else {
        alert(texto);
    }
}

function formatarData(data) {
    if (!data) return '-';

    // Se for apenas data (YYYY-MM-DD), não fazer conversão de timezone
    if (typeof data === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(data)) {
        const [ano, mes, dia] = data.split('-');
        return `${dia}/${mes}/${ano}`;
    }

    // Caso contrário, usar conversão normal
    const d = new Date(data);
    return d.toLocaleDateString('pt-BR');
}

function formatarValor(valor) {
    if (!valor) return '0,00';
    return parseFloat(valor).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// ============================================================
// CARREGAR SAÍDAS
// ============================================================
async function carregarSaidas(codigoCliente) {
    const container = document.getElementById('listaSaidas');
    container.innerHTML = '<p class="loading">Carregando</p>';

    try {
        // TODO: Implementar API de saídas
        setTimeout(() => {
            container.innerHTML = '<p class="texto-vazio">Funcionalidade em desenvolvimento</p>';
        }, 500);

    } catch (error) {
        console.error('Erro:', error);
        container.innerHTML = '<p class="texto-vazio">Erro ao carregar saídas</p>';
    }
}

// ============================================================
// FORMATAÇÃO
// ============================================================
function formatarCPF(cpf) {
    if (!cpf) return null;
    const numeros = cpf.toString().replace(/\D/g, '');
    if (numeros.length !== 11) return cpf;
    return numeros.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
}

function formatarCEP(cep) {
    if (!cep) return null;
    const numeros = cep.toString().replace(/\D/g, '');
    if (numeros.length !== 8) return cep;
    return numeros.replace(/(\d{5})(\d{3})/, '$1-$2');
}

function formatarTelefone(tel) {
    if (!tel) return null;
    const numeros = tel.toString().replace(/\D/g, '');

    if (numeros.length === 11) {
        return numeros.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
    } else if (numeros.length === 10) {
        return numeros.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
    }

    return tel;
}

function capitalize(str) {
    return str.charAt(0).toUpperCase() + str.slice(1);
}

// ============================================================
// VER DETALHES DA CONTA
// ============================================================
async function verDetalhesConta(codigoConta) {
    try {
        const modal = document.getElementById('modalDetalhesConta');
        modal.classList.add('show');

        // Resetar dados
        limparModalDetalhes();

        // Buscar detalhes completos
        const token = localStorage.getItem('token');
        const response = await fetch(`/api/clientes/${clienteAtual.Codigo}/contas/${codigoConta}/detalhes`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            throw new Error('Erro ao buscar detalhes');
        }

        const data = await response.json();
        preencherModalDetalhes(data.conta);

        // Buscar dados do Asaas
        buscarDadosAsaasDetalhes(codigoConta);

        // Inicializar tabs
        inicializarModalTabs();

        /*
        // Listener para sincronizar Asaas (REMOVIDO - botão não existe mais)
        document.getElementById('btnSincronizarAsaas').onclick = () => {
            sincronizarComAsaas(codigoConta);
        };
        */

    } catch (error) {
        console.error('Erro ao abrir detalhes:', error);
        alert('Erro ao carregar detalhes da conta');
    }
}

function limparModalDetalhes() {
    // Limpar todos os campos
    document.querySelectorAll('#modalDetalhesConta span[id^="det"]').forEach(el => {
        el.textContent = '-';
    });
    document.querySelectorAll('#modalDetalhesConta span[id^="asaas"]').forEach(el => {
        el.textContent = '-';
    });
    document.getElementById('detObservacoes').innerHTML = '<p>Sem observações</p>';
    document.getElementById('detObservacoesPagamento').innerHTML = '<p>Sem observações de pagamento</p>';
}

function preencherModalDetalhes(conta) {
    // Salvar conta atual globalmente para uso em outras funções
    contaAtual = conta;

    const hoje = new Date();
    const dataVenc = new Date(conta.Data_Vencimento);
    const diasAtraso = Math.floor((hoje - dataVenc) / (1000 * 60 * 60 * 24));

    // ===== PREENCHER CABEÇALHO (IGUAL À TABELA) =====
    document.getElementById('cabCodigoCliente').textContent = conta.Código_Cliente || '-';
    document.getElementById('cabCentroCusto').textContent = conta.Centro_Custo || '-';
    document.getElementById('cabCodigo').textContent = conta.Codigo;
    document.getElementById('cabDescricao').textContent = conta.Descrição || '-';
    document.getElementById('cabVencimento').textContent = formatarData(conta.Data_Vencimento);
    document.getElementById('cabValor').textContent = `R$ ${formatarValor(conta.Valor)}`;

    // Calcular valores
    let valorAtual = parseFloat(conta.Valor);
    let multa = 0;
    let juros = 0;

    if (!conta.Data_Pagamento && diasAtraso > 0) {
        multa = valorAtual * 0.02;
        juros = valorAtual * 0.0015 * diasAtraso;
        valorAtual = valorAtual + multa + juros;
    }

    const valorPago = conta.Total ? parseFloat(conta.Total) : 0;
    const saldoDevedor = valorAtual - valorPago;

    // Completar cabeçalho
    document.getElementById('cabValorAtual').textContent = `R$ ${formatarValor(valorAtual)}`;
    document.getElementById('cabDataPgto').textContent = conta.Data_Pagamento ? formatarData(conta.Data_Pagamento) : '-';
    document.getElementById('cabPago').textContent = valorPago > 0 ? `R$ ${formatarValor(valorPago)}` : '-';

    // Status - APENAS CRITÉRIO MATEMÁTICO
    const cabStatusEl = document.getElementById('cabStatus');

    if (conta.Data_Pagamento && conta.Total && parseFloat(conta.Total) > 0) {
        // Tem Data_Pagamento E Total → QUITADA
        cabStatusEl.textContent = 'QUITADA';
        cabStatusEl.className = 'status-badge status-quitada';
    } else if (diasAtraso > 0) {
        // Venceu e não está paga → VENCIDA
        cabStatusEl.textContent = 'VENCIDA';
        cabStatusEl.className = 'status-badge status-vencida';
    } else {
        // Caso contrário → ABERTA
        cabStatusEl.textContent = 'ABERTA';
        cabStatusEl.className = 'status-badge status-aberta';
    }

    // ========================================
    // CONTROLE DE BOTÕES DE AÇÃO
    // ========================================

    // 💰 Botão "Marcar como Paga" - desabilitar se já estiver paga
    const btnMarcarPaga = document.getElementById('btnMarcarPaga');
    const btnCancelarCobranca = document.getElementById('btnCancelarCobranca');
    const contaQuitada = conta.Data_Pagamento || (conta.Total && parseFloat(conta.Total) >= parseFloat(conta.Valor));

    console.log('🔍 DEBUG - Status da conta:');
    console.log('   Data_Pagamento:', conta.Data_Pagamento);
    console.log('   Total:', conta.Total);
    console.log('   Valor:', conta.Valor);
    console.log('   Observações_Pagamento:', conta.Observacões_Pagamento);
    console.log('   ✅ contaQuitada?', contaQuitada);

    if (contaQuitada) {
        // Já está paga - desabilitar AMBOS botões
        btnMarcarPaga.disabled = true;
        btnMarcarPaga.classList.add('btn-construcao');
        btnMarcarPaga.style.opacity = '0.4';
        btnMarcarPaga.style.cursor = 'not-allowed';

        if (btnCancelarCobranca) {
            btnCancelarCobranca.disabled = true;
            btnCancelarCobranca.classList.add('btn-construcao');
            btnCancelarCobranca.style.opacity = '0.4';
            btnCancelarCobranca.style.cursor = 'not-allowed';
        }
    } else {
        // Ainda não está paga - habilitar botão "Marcar como Paga"
        btnMarcarPaga.disabled = false;
        btnMarcarPaga.classList.remove('btn-construcao');
        btnMarcarPaga.style.opacity = '1';
        btnMarcarPaga.style.cursor = 'pointer';
    }

    // ========================================
    // BOTÃO "CANCELAR COBRANÇA"
    // Habilitar se NÃO estiver quitada
    // ========================================
    if (!contaQuitada && btnCancelarCobranca) {
        btnCancelarCobranca.disabled = false;
        btnCancelarCobranca.classList.remove('btn-construcao');
        btnCancelarCobranca.style.opacity = '1';
        btnCancelarCobranca.style.cursor = 'pointer';
    }

    // ========================================
    // ELEMENTOS DA ABA "GERAL" FORAM REMOVIDOS
    // Comentados pois não existem mais no HTML
    // ========================================

    /*
    // Identificação
    document.getElementById('detCodigo').textContent = `#${conta.Codigo}`;
    document.getElementById('detDescricao').textContent = conta.Descrição || '-';
    document.getElementById('detCliente').textContent =
        conta.Cliente_Nome ? `[${conta.Código_Cliente}] ${conta.Cliente_Nome}` : '-';
    document.getElementById('detCpfCnpj').textContent =
        conta.CPF_CNPJ_CR ? formatarCPF(conta.CPF_CNPJ_CR) : '-';
    document.getElementById('detCentroCusto').textContent = conta.centro_custo_nome || conta.Centro_Custo || '-';
    document.getElementById('detNroVenda').textContent = conta.Nro_Venda || '-';

    // Valores
    document.getElementById('detValorOriginal').textContent = `R$ ${formatarValor(conta.Valor)}`;
    const multaJurosTotal = multa + juros;
    document.getElementById('detMultaJuros').textContent = multaJurosTotal > 0 ? `R$ ${formatarValor(multaJurosTotal)}` : '-';
    document.getElementById('detDiasAtraso').textContent = diasAtraso > 0 ? `${diasAtraso} dias` : '-';

    const valorAtualEl = document.getElementById('detValorAtual');
    valorAtualEl.textContent = `R$ ${formatarValor(valorAtual)}`;
    valorAtualEl.className = 'valor-grande' + (diasAtraso > 0 && !conta.Data_Pagamento ? ' valor-negativo' : '');

    document.getElementById('detValorPago').textContent = valorPago > 0 ? `R$ ${formatarValor(valorPago)}` : '-';

    const saldoEl = document.getElementById('detSaldoDevedor');
    saldoEl.textContent = `R$ ${formatarValor(saldoDevedor)}`;
    saldoEl.className = 'valor-grande' + (saldoDevedor > 0 ? ' valor-negativo' : ' valor-positivo');

    document.getElementById('detPortador').textContent = conta.Portador || '-';

    // Datas
    document.getElementById('detDataEmissao').textContent = formatarData(conta.Data_Conta);
    document.getElementById('detDataVencimento').textContent = formatarData(conta.Data_Vencimento);
    document.getElementById('detDataPagamento').textContent =
        conta.Data_Pagamento ? formatarData(conta.Data_Pagamento) : 'NÃO PAGO';

    // Status
    const detStatusEl = document.getElementById('detStatus');
    let statusClass = 'status-aberta';
    let statusTexto = 'ABERTA';

    if (conta.Data_Pagamento) {
        statusClass = 'status-quitada';
        statusTexto = 'QUITADA';
    } else if (diasAtraso > 0) {
        statusClass = 'status-vencida';
        statusTexto = `VENCIDA (${diasAtraso} dias)`;
    }

    if (detStatusEl) {
        detStatusEl.className = `status-badge ${statusClass}`;
        detStatusEl.textContent = statusTexto;
    }
    */

    /*
    // Asaas básico (REMOVIDO - aba Asaas não existe mais)
    if (conta.agendamento_obs && conta.agendamento_obs.includes('asaas.com')) {
        const linkEl = document.getElementById('asaasLink');
        linkEl.href = conta.agendamento_obs;
        linkEl.textContent = '🔗 Abrir no Asaas';

        document.getElementById('asaasId').textContent = conta.agendamento_obs.split('/').pop();
        document.getElementById('asaasLinhaDigitavel').textContent = conta.Boleto_Linha_Digitável || '-';
    }
    */

    // Observações (MANTIDO - aba Observações ainda existe)
    if (conta.Observações && conta.Observações.trim()) {
        document.getElementById('detObservacoes').innerHTML =
            `<p>${conta.Observações.replace(/\n/g, '<br>')}</p>`;
    } else {
        document.getElementById('detObservacoes').innerHTML =
            `<p style="color: #9ca3af; font-style: italic;">Sem observações</p>`;
    }

    if (conta.Observacões_Pagamento && conta.Observacões_Pagamento.trim()) {
        document.getElementById('detObservacoesPagamento').innerHTML =
            `<p>${conta.Observacões_Pagamento.replace(/\n/g, '<br>')}</p>`;
    } else {
        document.getElementById('detObservacoesPagamento').innerHTML =
            `<p style="color: #9ca3af; font-style: italic;">Sem observações</p>`;
    }

    /*
    // Documento (REMOVIDO - não existe mais na aba Observações)
    document.getElementById('detDocumento').textContent = conta.Documento || '-';
    */
}

/*
// ============================================================
// FUNÇÃO REMOVIDA - ABA ASAAS NÃO EXISTE MAIS
// ============================================================
async function sincronizarComAsaas(codigoConta) {
    const btnSync = document.getElementById('btnSincronizarAsaas');
    const btnTextoOriginal = btnSync.textContent;

    try {
        btnSync.disabled = true;
        btnSync.textContent = '⏳ Sincronizando...';

        const token = localStorage.getItem('token');
        const response = await fetch(`/api/clientes/${clienteAtual.Codigo}/contas/${codigoConta}/asaas`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.mensagem || 'Erro ao sincronizar');
        }

        const data = await response.json();
        preencherDadosAsaas(data.asaas, data.ambiente, data.ultimaSincronizacao);

        alert('✅ Sincronizado com sucesso!');

    } catch (error) {
        console.error('Erro ao sincronizar:', error);
        alert(`❌ Erro: ${error.message}`);
    } finally {
        btnSync.disabled = false;
        btnSync.textContent = btnTextoOriginal;
    }
}
*/

/*
function preencherDadosAsaas(asaas, ambiente, ultimaSync) {
    // Status
    const statusEl = document.getElementById('asaasStatus');
    const statusMap = {
        'PENDING': { class: 'status-aberta', text: 'AGUARDANDO' },
        'CONFIRMED': { class: 'status-quitada', text: 'CONFIRMADO' },
        'RECEIVED': { class: 'status-quitada', text: 'RECEBIDO' },
        'OVERDUE': { class: 'status-vencida', text: 'VENCIDO' },
        'REFUNDED': { class: 'status-badge', text: 'ESTORNADO' }
    };

    const statusInfo = statusMap[asaas.status] || { class: 'status-badge', text: asaas.status };
    statusEl.className = `status-badge ${statusInfo.class}`;
    statusEl.textContent = statusInfo.text;

    document.getElementById('asaasAmbiente').textContent = ambiente;
    document.getElementById('asaasMetodo').textContent = asaas.billingType || '-';
    document.getElementById('asaasValor').textContent =
        asaas.value ? `R$ ${formatarValor(asaas.value)}` : '-';
    document.getElementById('asaasDataConfirmacao').textContent =
        asaas.confirmedDate ? formatarData(asaas.confirmedDate) : '-';
    document.getElementById('asaasMulta').textContent =
        asaas.fine && asaas.fine.value ? `R$ ${formatarValor(asaas.fine.value)}` : '-';
    document.getElementById('asaasJuros').textContent =
        asaas.interest && asaas.interest.value ? `R$ ${formatarValor(asaas.interest.value)}` : '-';

    // PIX
    if (asaas.pixQrCodeId || asaas.pixCopyPaste) {
        const pixSection = document.getElementById('asaasPix');
        pixSection.style.display = 'block';

        if (asaas.pixCopyPaste) {
            document.getElementById('pixCopyPaste').value = asaas.pixCopyPaste;
        }

        // TODO: Exibir QR Code se tiver pixQrCodeId
    }

    // Última sincronização
    const dataSync = new Date(ultimaSync);
    document.getElementById('ultimaSincronizacao').textContent =
        `Última sincronização: ${dataSync.toLocaleString('pt-BR')}`;
}
*/

function fecharModalDetalhes() {
    const modal = document.getElementById('modalDetalhesConta');
    modal.classList.remove('show');
}

function inicializarModalTabs() {
    const tabs = document.querySelectorAll('.modal-tab, .modal-tab-compact');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            const targetTab = tab.dataset.modalTab;

            // Atualizar botões
            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');

            // Atualizar conteúdo
            document.querySelectorAll('.modal-tab-content').forEach(content => {
                content.classList.remove('active');
            });
            document.getElementById(`modalTab${capitalize(targetTab)}`).classList.add('active');
        });
    });
}

function copiarPixCopyPaste() {
    const input = document.getElementById('pixCopyPaste');
    input.select();
    document.execCommand('copy');
    alert('✅ Código PIX copiado!');
}

// Fechar modal ao clicar fora
window.addEventListener('click', (event) => {
    const modal = document.getElementById('modalDetalhesConta');
    if (event.target === modal) {
        fecharModalDetalhes();
    }

    const modalPag = document.getElementById('modalMarcarPaga');
    if (event.target === modalPag) {
        fecharModalPagamento();
    }
});

// ============================================================
// MARCAR CONTA COMO PAGA
// ============================================================
let contaAtualPagamento = null;

async function abrirModalPagamento() {
    // Usar dados da variável global contaAtual (elementos foram removidos)
    if (!contaAtual) {
        alert('⚠️ Erro: nenhuma conta selecionada!');
        return;
    }

    const codigoConta = contaAtual.Codigo;
    const valorOriginal = `R$ ${formatarValor(contaAtual.Valor)}`;
    const descricao = contaAtual.Descrição || '-';

    contaAtualPagamento = {
        codigo: codigoConta,
        valor: valorOriginal,
        descricao: descricao
    };

    // Preencher campos do modal
    document.getElementById('pagConta').textContent = `#${codigoConta} - ${descricao}`;
    document.getElementById('pagValor').textContent = valorOriginal;

    // Preencher data de hoje
    const hoje = new Date().toISOString().split('T')[0];
    document.getElementById('pagDataPagamento').value = hoje;

    // Preencher valor sugerido (sem formatação R$)
    const valorNumerico = valorOriginal.replace('R$', '').replace(/\./g, '').replace(',', '.').trim();
    document.getElementById('pagValorPago').value = valorNumerico;

    // Limpar observações
    document.getElementById('pagObservacoes').value = '';

    // Resetar status Asaas
    document.getElementById('asaasStatusPagamento').style.display = 'block';
    document.getElementById('asaasDadosPagamento').style.display = 'none';
    document.getElementById('asaasSemIntegracao').style.display = 'none';

    // Abrir modal
    document.getElementById('modalMarcarPaga').classList.add('show');

    // Buscar dados do Asaas
    await buscarDadosAsaasPagamento(codigoConta);
}

async function buscarDadosAsaasDetalhes(codigoConta) {
    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`/api/clientes/${clienteAtual.Codigo}/contas/${codigoConta}/asaas`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            // ELEMENTOS REMOVIDOS - aba Asaas não existe mais
            // document.getElementById('detAsaasCarregando').style.display = 'none';
            // document.getElementById('detAsaasSemIntegracao').style.display = 'block';
            console.log('❌ Erro ao buscar Asaas:', response.status);
            return;
        }

        const data = await response.json();
        const asaas = data.asaas;

        // 🔍 VALIDAÇÃO: Verificar se externalReference bate com a conta
        console.log('📋 VALIDAÇÃO ASAAS:', {
            ContaBanco: codigoConta,
            ExternalRef: asaas.externalReference,
            PaymentID: asaas.id,
            Bate: asaas.externalReference == codigoConta
        });

        // ⚠️ ALERTA se não bater
        if (asaas.externalReference != codigoConta) {
            console.warn('⚠️ DADOS DO ASAAS SÃO DE OUTRA CONTA!');
            console.warn('   Conta atual:', codigoConta);
            console.warn('   External Ref:', asaas.externalReference);
            alert(`⚠️ ATENÇÃO: Os dados do Asaas são de outra conta!\n\nConta atual: ${codigoConta}\nExternal Reference: ${asaas.externalReference}`);
        }

        // Verificar se foi deletada primeiro
        let statusInfo;
        if (asaas.deleted === true) {
            statusInfo = { class: 'status-badge', text: 'CANCELADA', aviso: true };
        } else {
            const statusMap = {
                'PENDING': { class: 'status-aberta', text: 'AGUARDANDO' },
                'CONFIRMED': { class: 'status-quitada', text: 'CONFIRMADO' },
                'RECEIVED': { class: 'status-quitada', text: 'RECEBIDO' },
                'OVERDUE': { class: 'status-vencida', text: 'VENCIDO' }
            };
            statusInfo = statusMap[asaas.status] || { class: 'status-badge', text: asaas.status };
        }

        /*
        // Elementos da aba GERAL removidos - comentados
        document.getElementById('detAsaasStatus').className = `status-badge ${statusInfo.class}`;
        document.getElementById('detAsaasStatus').textContent = statusInfo.text;
        document.getElementById('detAsaasAvisoCancelada').style.display = statusInfo.aviso ? 'block' : 'none';

        document.getElementById('detAsaasId').textContent = asaas.id || '-';
        document.getElementById('detAsaasValor').textContent = asaas.value ? `R$ ${formatarValor(asaas.value)}` : '-';
        document.getElementById('detAsaasVencimento').textContent = asaas.dueDate ? formatarData(asaas.dueDate) : '-';
        document.getElementById('detAsaasForma').textContent = asaas.billingType || '-';
        document.getElementById('detAsaasLink').href = asaas.invoiceUrl || '#';

        document.getElementById('detAsaasCarregando').style.display = 'none';
        document.getElementById('detAsaasDados').style.display = 'block';
        */

        // Popular aba AÇÕES (MANTIDO)
        document.getElementById('acoesAsaasStatus').className = `status-badge ${statusInfo.class}`;
        document.getElementById('acoesAsaasStatus').textContent = statusInfo.text;
        document.getElementById('acoesAsaasAvisoCancelada').style.display = statusInfo.aviso ? 'block' : 'none';

        document.getElementById('acoesAsaasId').textContent = asaas.id || '-';
        document.getElementById('acoesAsaasValor').textContent = asaas.value ? `R$ ${formatarValor(asaas.value)}` : '-';
        document.getElementById('acoesAsaasVencimento').textContent = asaas.dueDate ? formatarData(asaas.dueDate) : '-';
        document.getElementById('acoesAsaasForma').textContent = asaas.billingType || '-';
        document.getElementById('acoesAsaasLink').href = asaas.invoiceUrl || '#';

        document.getElementById('acoesAsaasCarregando').style.display = 'none';
        document.getElementById('acoesAsaasDados').style.display = 'block';

    } catch (error) {
        console.error('Erro ao buscar Asaas (detalhes):', error);
        /*
        // Elementos da aba GERAL removidos
        document.getElementById('detAsaasCarregando').style.display = 'none';
        document.getElementById('detAsaasSemIntegracao').style.display = 'block';
        */
        // Aba ações (MANTIDO)
        document.getElementById('acoesAsaasCarregando').style.display = 'none';
        document.getElementById('acoesAsaasSemIntegracao').style.display = 'block';
    }
}

async function buscarDadosAsaasPagamento(codigoConta) {
    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`/api/clientes/${clienteAtual.Codigo}/contas/${codigoConta}/asaas`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            // Sem integração Asaas
            document.getElementById('asaasStatusPagamento').style.display = 'none';
            document.getElementById('asaasSemIntegracao').style.display = 'block';
            return;
        }

        const data = await response.json();
        const asaas = data.asaas;

        // Armazenar ID do Asaas para usar na baixa
        contaAtualPagamento.asaasId = asaas.id;
        contaAtualPagamento.ambiente = data.ambiente;

        // Preencher dados
        // ⚠️ IMPORTANTE: Verificar PRIMEIRO se foi deletada/cancelada
        let statusInfo;

        if (asaas.deleted === true) {
            // Cobrança foi CANCELADA/EXCLUÍDA no Asaas
            statusInfo = {
                class: 'status-badge',
                text: 'CANCELADA',
                aviso: true
            };
        } else {
            // Cobrança ativa - verificar status normal
            const statusMap = {
                'PENDING': { class: 'status-aberta', text: 'AGUARDANDO' },
                'CONFIRMED': { class: 'status-quitada', text: 'CONFIRMADO' },
                'RECEIVED': { class: 'status-quitada', text: 'RECEBIDO' },
                'OVERDUE': { class: 'status-vencida', text: 'VENCIDO' },
                'CANCELED': { class: 'status-badge', text: 'CANCELADA', aviso: true }
            };
            statusInfo = statusMap[asaas.status] || { class: 'status-badge', text: asaas.status };
        }

        const statusEl = document.getElementById('asaasPagStatus');
        statusEl.className = `status-badge ${statusInfo.class}`;
        statusEl.textContent = statusInfo.text;

        // Mostrar aviso se cobrança está cancelada
        const avisoEl = document.getElementById('asaasAvisoCancelada');
        if (avisoEl) {
            avisoEl.style.display = statusInfo.aviso ? 'block' : 'none';
        }

        document.getElementById('asaasPagId').textContent = asaas.id || '-';
        document.getElementById('asaasPagValor').textContent =
            asaas.value ? `R$ ${formatarValor(asaas.value)}` : '-';
        document.getElementById('asaasPagVencimento').textContent =
            asaas.dueDate ? formatarData(asaas.dueDate) : '-';
        document.getElementById('asaasPagForma').textContent = asaas.billingType || '-';

        // Mostrar Data de Pagamento e Valor Líquido se existirem
        if (asaas.paymentDate) {
            document.getElementById('asaasPagDataPagamento').textContent = formatarData(asaas.paymentDate);
            document.getElementById('asaasPagDataPagamentoField').style.display = 'block';
        } else {
            document.getElementById('asaasPagDataPagamentoField').style.display = 'none';
        }

        if (asaas.netValue) {
            document.getElementById('asaasPagValorLiquido').textContent = `R$ ${formatarValor(asaas.netValue)}`;
            document.getElementById('asaasPagValorLiquidoField').style.display = 'block';
        } else {
            document.getElementById('asaasPagValorLiquidoField').style.display = 'none';
        }

        const linkEl = document.getElementById('asaasPagLink');
        linkEl.href = asaas.invoiceUrl || '#';

        // Mostrar dados
        document.getElementById('asaasStatusPagamento').style.display = 'none';
        document.getElementById('asaasDadosPagamento').style.display = 'block';

    } catch (error) {
        console.error('Erro ao buscar Asaas:', error);
        document.getElementById('asaasStatusPagamento').style.display = 'none';
        document.getElementById('asaasSemIntegracao').style.display = 'block';
    }
}

function fecharModalPagamento() {
    document.getElementById('modalMarcarPaga').classList.remove('show');
    contaAtualPagamento = null;
}

async function confirmarPagamento() {
    try {
        // Validar campos
        const dataPagamento = document.getElementById('pagDataPagamento').value;
        const valorPago = document.getElementById('pagValorPago').value;
        const observacoes = document.getElementById('pagObservacoes').value.trim();
        const formaPagamento = document.getElementById('pagPortador').value;

        if (!dataPagamento || !valorPago || !formaPagamento) {
            alert('⚠️ Preencha todos os campos obrigatórios!');
            return;
        }

        if (parseFloat(valorPago) <= 0) {
            alert('⚠️ O valor pago deve ser maior que zero!');
            return;
        }

        // Confirmar ação
        if (!confirm('✅ Confirma o registro deste pagamento manual?')) {
            return;
        }

        // Enviar para API
        const token = localStorage.getItem('token');
        const response = await fetch(`/api/contas/${contaAtualPagamento.codigo}/marcar-paga`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                dataPagamento,
                valorPago: parseFloat(valorPago),
                formaPagamento,
                observacoes
            })
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.mensagem || 'Erro ao registrar pagamento');
        }

        const data = await response.json();

        // Mensagem de sucesso detalhada
        let mensagem = '✅ PAGAMENTO REGISTRADO COM SUCESSO!\n\n';

        // Detalhes do Banco Local
        if (data.resumo && data.resumo.bancoLocal) {
            mensagem += '📊 ALTERADO NO BANCO DE DADOS:\n';
            const campos = data.resumo.bancoLocal.campos;
            for (const [campo, valor] of Object.entries(campos)) {
                mensagem += `   • ${campo}: ${valor}\n`;
            }
            mensagem += '\n';
        }

        // Detalhes do Asaas
        if (data.resumo && data.resumo.asaas) {
            if (data.resumo.asaas.alterado) {
                mensagem += '🏦 ALTERADO NO ASAAS:\n';
                mensagem += `   • Ação: ${data.resumo.asaas.acao}\n`;
                mensagem += `   • Status: ${data.resumo.asaas.status}\n`;
                mensagem += `   • Payment ID: ${data.resumo.asaas.paymentId}\n`;
            } else {
                mensagem += '⚠️ ASAAS:\n';
                mensagem += `   • Não alterado - ${data.resumo.asaas.motivo}\n`;
            }
            mensagem += '\n';
        }

        mensagem += '💡 Para ver esta conta novamente, mude o filtro para "Quitadas" ou "Todas".';

        alert(mensagem);

        // Fechar modais e recarregar lista
        fecharModalPagamento();
        fecharModalDetalhes();

        // Recarregar contas
        if (clienteAtual) {
            filtrarContas(clienteAtual.Codigo);
        }

    } catch (error) {
        console.error('Erro ao registrar pagamento:', error);
        alert(`❌ Erro: ${error.message}`);
    }
}

// ============================================================
// ADICIONAR OBSERVAÇÃO — removido em 08/12/2026 (V.2612081950)
//
// Aqui existiam abrirModalObservacao(), fecharModalObservacao() e
// salvarObservacao() para a observação de UMA CONTA, no modal #modalObservacao.
// Os MESMOS três nomes são declarados mais abaixo para a observação do
// CLIENTE (#modalAdicionarObservacao), e em script de navegador a última
// declaração vence: estas aqui nunca chegavam a rodar. O modal que elas
// abriam também saiu do HTML — ninguém o abria.
//
// A observação por conta continua existindo, pela aba "📝 Observações" do
// modal de detalhes: adicionarObservacaoGeral() e adicionarObservacaoPagamento(),
// logo abaixo. A rota POST /api/contas/:codigo/observacao segue no servidor.
// ============================================================

// ============================================================
// ADICIONAR OBSERVAÇÕES (DIRETO NA ABA)
// ============================================================
async function adicionarObservacaoGeral() {
    try {
        const obsTexto = document.getElementById('obsGeralTexto').value.trim();

        if (!obsTexto) {
            alert('⚠️ Digite uma observação!');
            return;
        }

        if (!contaAtual) {
            alert('⚠️ Erro: conta não identificada!');
            return;
        }

        const token = localStorage.getItem('token');
        const response = await fetch(`/api/contas/${contaAtual.Codigo}/observacao`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ observacao: obsTexto })
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.mensagem || 'Erro ao salvar observação');
        }

        // Limpar textarea
        document.getElementById('obsGeralTexto').value = '';

        // Recarregar detalhes
        await verDetalhesConta(contaAtual.Codigo);

        alert('✅ Observação adicionada com sucesso!');
    } catch (error) {
        console.error('Erro ao adicionar observação:', error);
        alert(`❌ Erro: ${error.message}`);
    }
}

async function adicionarObservacaoPagamento() {
    try {
        const obsTexto = document.getElementById('obsPagamentoTexto').value.trim();

        if (!obsTexto) {
            alert('⚠️ Digite uma observação de pagamento!');
            return;
        }

        if (!contaAtual) {
            alert('⚠️ Erro: conta não identificada!');
            return;
        }

        const token = localStorage.getItem('token');
        const response = await fetch(`/api/contas/${contaAtual.Codigo}/observacao-pagamento`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ observacao: obsTexto })
        });

        if (!response.ok) {
            const error = await response.json();
            throw new Error(error.mensagem || 'Erro ao salvar observação de pagamento');
        }

        // Limpar textarea
        document.getElementById('obsPagamentoTexto').value = '';

        // Recarregar detalhes
        await verDetalhesConta(contaAtual.Codigo);

        alert('✅ Observação de pagamento adicionada com sucesso!');
    } catch (error) {
        console.error('Erro ao adicionar observação de pagamento:', error);
        alert(`❌ Erro: ${error.message}`);
    }
}

// ============================================================
// CANCELAR COBRANÇA
// ============================================================
let contaAtualCancelamento = null;

function abrirModalCancelamento() {
    console.log('🔴 CLIQUE NO BOTÃO CANCELAR DETECTADO!');
    console.log('   contaAtual:', contaAtual);

    // Usar dados da variável global contaAtual
    if (!contaAtual) {
        alert('⚠️ Erro: nenhuma conta selecionada!');
        return;
    }

    const codigoConta = contaAtual.Codigo;
    const valorOriginal = `R$ ${formatarValor(contaAtual.Valor)}`;
    const descricao = contaAtual.Descrição || '-';

    contaAtualCancelamento = {
        codigo: codigoConta,
        valor: valorOriginal,
        descricao: descricao
    };

    // Preencher campos do modal
    document.getElementById('cancelConta').textContent = `#${codigoConta} - ${descricao}`;
    document.getElementById('cancelValor').textContent = valorOriginal;

    // Limpar campos
    document.getElementById('cancelMotivo').value = '';
    document.getElementById('cancelAsaas').checked = true;

    // Restaurar botão de confirmação (pode ter ficado "Cancelando..." da cobrança anterior)
    resetarBotaoCancelamento();

    // Mostrar loading do Asaas (o conteúdo pode ter sido trocado por mensagem de erro antes)
    const asaasStatus = document.getElementById('asaasStatusCancelamento');
    asaasStatus.innerHTML = '<div class="loading-asaas">⏳ Buscando dados do Asaas...</div>';
    asaasStatus.style.display = 'block';
    document.getElementById('asaasDadosCancelamento').style.display = 'none';
    document.getElementById('asaasAvisoCanceladaCancel').style.display = 'none';

    // Abrir modal
    const modal = document.getElementById('modalCancelarCobranca');
    console.log('🔍 Modal encontrado?', !!modal);
    if (modal) {
        modal.classList.add('show');
        console.log('✅ MODAL ABERTO!');

        // Buscar dados do Asaas
        buscarDadosAsaasCancelamento(codigoConta);
    } else {
        console.error('❌ MODAL NÃO ENCONTRADO NO HTML!');
    }
}

function fecharModalCancelamento() {
    document.getElementById('modalCancelarCobranca').classList.remove('show');
    contaAtualCancelamento = null;
    resetarBotaoCancelamento();
}

function resetarBotaoCancelamento() {
    const btnConfirmar = document.getElementById('btnConfirmarCancelamento');
    if (btnConfirmar) {
        btnConfirmar.disabled = false;
        btnConfirmar.textContent = '❌ Confirmar Cancelamento';
    }
}

async function buscarDadosAsaasCancelamento(codigoConta) {
    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`/api/clientes/${clienteAtual.Codigo}/contas/${codigoConta}/asaas`, {
            headers: {
                'Authorization': `Bearer ${token}`
            }
        });

        if (!response.ok) {
            // Sem integração Asaas
            document.getElementById('asaasStatusCancelamento').innerHTML = '<p style="color: #6b7280;">Sem integração com Asaas</p>';
            return;
        }

        const data = await response.json();
        const asaas = data.asaas;

        // Ocultar loading e mostrar dados
        document.getElementById('asaasStatusCancelamento').style.display = 'none';
        document.getElementById('asaasDadosCancelamento').style.display = 'block';

        // Preencher status
        let statusInfo;
        if (asaas.deleted === true) {
            statusInfo = { class: 'status-badge', text: 'CANCELADA', aviso: true };
            document.getElementById('asaasAvisoCanceladaCancel').style.display = 'block';
        } else {
            const statusMap = {
                'PENDING': { class: 'status-aberta', text: 'AGUARDANDO' },
                'CONFIRMED': { class: 'status-quitada', text: 'CONFIRMADO' },
                'RECEIVED': { class: 'status-quitada', text: 'RECEBIDO' },
                'OVERDUE': { class: 'status-vencida', text: 'VENCIDO' }
            };
            statusInfo = statusMap[asaas.status] || { class: 'status-badge', text: asaas.status };
            document.getElementById('asaasAvisoCanceladaCancel').style.display = 'none';
        }

        document.getElementById('asaasCancelStatus').textContent = statusInfo.text;
        document.getElementById('asaasCancelStatus').className = `status-badge ${statusInfo.class}`;

        // Preencher outros campos
        document.getElementById('asaasCancelId').textContent = asaas.id || '-';
        document.getElementById('asaasCancelValor').textContent = asaas.value ? `R$ ${asaas.value.toFixed(2)}` : '-';
        document.getElementById('asaasCancelVencimento').textContent = asaas.dueDate ? formatarData(asaas.dueDate) : '-';

    } catch (error) {
        console.error('Erro ao buscar Asaas (cancelamento):', error);
        document.getElementById('asaasStatusCancelamento').innerHTML = '<p style="color: #ef4444;">Erro ao buscar dados do Asaas</p>';
    }
}

async function confirmarCancelamento() {
    try {
        const motivo = document.getElementById('cancelMotivo').value.trim();
        const cancelarAsaas = document.getElementById('cancelAsaas').checked;

        // Validações
        if (!motivo) {
            alert('⚠️ Por favor, informe o motivo do cancelamento!');
            document.getElementById('cancelMotivo').focus();
            return;
        }

        if (!contaAtualCancelamento) {
            alert('⚠️ Erro: nenhuma conta selecionada!');
            return;
        }

        // Confirmar ação
        const confirma = confirm(`⚠️ ATENÇÃO!\n\nDeseja realmente CANCELAR esta cobrança?\n\nConta: #${contaAtualCancelamento.codigo}\nValor: ${contaAtualCancelamento.valor}\n\n${cancelarAsaas ? '✓ Será cancelada no Asaas também' : '✗ NÃO será cancelada no Asaas'}`);

        if (!confirma) {
            return;
        }

        // Guardar o código antes de fechar o modal (fecharModalCancelamento zera contaAtualCancelamento)
        const codigoCancelado = contaAtualCancelamento.codigo;

        // Desabilitar botão
        const btnConfirmar = document.getElementById('btnConfirmarCancelamento');
        btnConfirmar.disabled = true;
        btnConfirmar.textContent = '⏳ Cancelando...';

        // Enviar requisição
        const token = localStorage.getItem('token');
        const response = await fetch(`/api/contas/${codigoCancelado}/cancelar`, {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                motivo: motivo,
                cancelarAsaas: cancelarAsaas
            })
        });

        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.mensagem || 'Erro ao cancelar cobrança');
        }

        // Fechar modal
        fecharModalCancelamento();

        // Mostrar resultado
        let mensagem = '✅ Cobrança cancelada com sucesso!\n\n';

        if (data.resumo) {
            mensagem += '📋 RESUMO:\n\n';

            if (data.resumo.bancoLocal?.alterado) {
                mensagem += '✓ Registro local atualizado\n';
            }

            if (data.resumo.asaas?.alterado) {
                mensagem += `✓ Cancelada no Asaas (${data.resumo.asaas.status})\n`;
            } else if (data.resumo.asaas?.motivo) {
                mensagem += `⚠️ Asaas: ${data.resumo.asaas.motivo}\n`;
            }
        }

        alert(mensagem);

        // Recarregar lista de contas
        await carregarContasReceber(clienteAtual.Codigo);

        // Recarregar detalhes (se modal ainda aberto; ele é aberto com a classe "show")
        if (document.getElementById('modalDetalhesConta').classList.contains('show')) {
            await verDetalhesConta(codigoCancelado);
        }

    } catch (error) {
        console.error('Erro ao cancelar cobrança:', error);
        alert(`❌ Erro ao cancelar: ${error.message}`);
    } finally {
        // Sempre reabilitar o botão, com sucesso ou erro
        resetarBotaoCancelamento();
    }
}

// ============================================================
// LOGOUT
// ============================================================
async function logout() {
    try {
        await fetch('/api/auth/logout', { method: 'POST' });
    } catch (error) {
        console.error('Erro no logout:', error);
    } finally {
        window.location.href = '/';
    }
}

// ============================================================
// OBSERVAÇÕES DO CLIENTE
// ============================================================

// Abrir modal de observação
function abrirModalObservacao() {
    if (!clienteAtual) {
        alert('Nenhum cliente selecionado!');
        return;
    }

    document.getElementById('inputNovaObservacao').value = '';
    document.getElementById('modalAdicionarObservacao').classList.add('show');
    setTimeout(() => {
        document.getElementById('inputNovaObservacao').focus();
    }, 100);
}

// Fechar modal de observação
function fecharModalObservacao() {
    document.getElementById('modalAdicionarObservacao').classList.remove('show');
}

// Salvar observação
async function salvarObservacao() {
    const texto = document.getElementById('inputNovaObservacao').value.trim();

    if (!texto) {
        alert('Digite uma observação!');
        return;
    }

    if (!clienteAtual) {
        alert('Nenhum cliente selecionado!');
        return;
    }

    try {
        const token = localStorage.getItem('token');
        const response = await fetch(`/api/clientes/${clienteAtual.Codigo}/observacoes`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}`
            },
            body: JSON.stringify({ observacao: texto })
        });

        if (!response.ok) {
            throw new Error('Erro ao salvar observação');
        }

        const data = await response.json();

        if (data.sucesso) {
            // Atualizar observações do cliente
            clienteAtual.Observações = data.observacoes;

            // Renderizar histórico atualizado
            renderizarObservacoes(data.observacoes);

            // Fechar modal
            fecharModalObservacao();

            alert('✅ Observação salva com sucesso!');
        } else {
            alert('Erro ao salvar observação: ' + data.mensagem);
        }

    } catch (error) {
        console.error('Erro ao salvar observação:', error);
        alert('Erro ao salvar observação. Tente novamente.');
    }
}

// Renderizar observações como histórico
function renderizarObservacoes(observacoes) {
    const container = document.getElementById('dadoObservacoes');

    if (!observacoes || observacoes.trim() === '') {
        container.innerHTML = '<p class="texto-vazio">Sem observações</p>';
        return;
    }

    // Dividir observações por quebra de linha dupla (padrão de incremento)
    const entradas = observacoes.split('\n\n').filter(e => e.trim());

    if (entradas.length === 0) {
        container.innerHTML = '<p class="texto-vazio">Sem observações</p>';
        return;
    }

    // Renderizar cada entrada como um card
    let html = '';
    entradas.forEach(entrada => {
        const linhas = entrada.split('\n');
        const primeiraLinha = linhas[0];
        const restante = linhas.slice(1).join('\n');

        // Extrair data/hora/usuário da primeira linha
        // Formato esperado: "[29/10/2026 23:45 - João Silva]"
        const match = primeiraLinha.match(/\[(.+?) - (.+?)\]/);

        if (match) {
            const dataHora = match[1];
            const usuario = match[2];

            html += `
                <div class="obs-entry">
                    <div class="obs-meta">
                        <span class="obs-usuario">👤 ${usuario}</span>
                        <span class="obs-data">📅 ${dataHora}</span>
                    </div>
                    <div class="obs-texto">${restante}</div>
                </div>
            `;
        } else {
            // Sem formato especial, exibir como texto simples
            html += `
                <div class="obs-entry">
                    <div class="obs-texto">${entrada}</div>
                </div>
            `;
        }
    });

    container.innerHTML = html;
}

// Mapear botões laterais
document.addEventListener('DOMContentLoaded', () => {
    // Botão adicionar observação
    const btnAdicionarObs = document.getElementById('btnAdicionarObservacao');
    if (btnAdicionarObs) {
        btnAdicionarObs.addEventListener('click', abrirModalObservacao);
    }

    // Botões laterais (mapear para funções existentes)
    const btnVerContasLateral = document.getElementById('btnVerContasLateral');
    const btnNovaSaidaLateral = document.getElementById('btnNovaSaidaLateral');
    const btnWhatsAppLateral = document.getElementById('btnWhatsAppLateral');

    if (btnVerContasLateral) {
        btnVerContasLateral.addEventListener('click', () => {
            mudarTab('contas');
        });
    }

    if (btnNovaSaidaLateral) {
        btnNovaSaidaLateral.addEventListener('click', () => {
            alert('🚧 Funcionalidade em desenvolvimento');
        });
    }

    if (btnWhatsAppLateral) {
        btnWhatsAppLateral.addEventListener('click', () => {
            if (!clienteAtual) return;

            const celular = clienteAtual.Celular;
            if (celular) {
                const numero = celular.replace(/\D/g, '');
                window.open(`https://wa.me/55${numero}`, '_blank');
            } else {
                alert('Cliente não possui celular cadastrado');
            }
        });
    }

    // Fechar modal ao clicar fora
    const modalObs = document.getElementById('modalAdicionarObservacao');
    if (modalObs) {
        modalObs.addEventListener('click', (e) => {
            if (e.target === modalObs) {
                fecharModalObservacao();
            }
        });
    }

    // Atalho ESC para fechar modal
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const modalObs = document.getElementById('modalAdicionarObservacao');
            if (modalObs && modalObs.classList.contains('show')) {
                fecharModalObservacao();
            }
        }
    });
});

// V.2610300018

// Debug: Confirmar que funções foram carregadas
console.log('✅ CLIENTES.JS CARREGADO - V.2612081950');
console.log('✅ Função abrirModalObservacao existe?', typeof abrirModalObservacao === 'function');
console.log('✅ Função salvarObservacao existe?', typeof salvarObservacao === 'function');
