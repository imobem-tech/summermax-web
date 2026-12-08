// ============================================================
// COMANDAS — CONSULTA POR CLIENTE
// V.2611181900
// Versão 1: só leitura. Lançar, receber e fechar continuam no Access.
// ============================================================

const DIAS_PARADA = 90; // comanda sem lançamento há mais que isso = "parada"

const FORMAS = {
    Cartao_Debito: 'Débito', Cartao_Credito: 'Crédito', RS_Especie: 'Espécie', RS_Deposito: 'Depósito', RS_Boleto: 'Boleto',
};

// ---------- Estado ----------
const st = {
    abertas: [],
    ord: { col: 'ultimo', dir: -1 },
    clienteAtual: null,
    ficha: null,           // últimos dados carregados da ficha do cliente
    agrupar: (() => { try { return localStorage.getItem('cmd_agrupar') === '1'; } catch { return false; } })(),
};

// ---------- Utilidades ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtBRL = (v) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmtQtd = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
// As datas vêm do banco já no horário local, sem fuso ("2026-11-18T14:30:00")
const fmtData = (d) => (d ? d.slice(8, 10) + '/' + d.slice(5, 7) + '/' + d.slice(0, 4) : '—');
const fmtDataHora = (d) => (d ? fmtData(d) + ' ' + d.slice(11, 16) : '—');
const diasDesde = (d) => (d ? (Date.now() - new Date(d).getTime()) / 86400000 : Infinity);
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
const nomeForma = (f) => (f ? FORMAS[f] || f : '');
const r2 = (v) => Math.round((v || 0) * 100) / 100;

function classeSaldo(v) {
    if (Math.abs(v) < 0.005) return 'saldo-zero';
    return v > 0 ? 'saldo-pos' : 'saldo-neg';
}

function toast(msg, tipo = '', ms = 5000) {
    const t = $('toast');
    t.className = 'toast ' + tipo;
    t.innerHTML = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { t.hidden = true; }, ms);
}

async function api(url) {
    const r = await fetch(url, { credentials: 'include' });
    if (r.status === 401) { window.location.href = '/'; throw new Error('Sessão expirada'); }
    const dados = await r.json().catch(() => ({}));
    if (!r.ok || dados.sucesso === false) throw new Error(dados.mensagem || 'Erro ao consultar o servidor');
    return dados;
}

// ---------- Alertas de uma comanda aberta ----------
function alertasDe(c) {
    const a = [];
    if (c.tipo === 'sem_cadastro') a.push(['erro', 'Sem cliente', 'O código de cliente desta comanda não existe no cadastro.']);
    if (c.tem_encerramento || c.marcada_fechada) a.push(['erro', 'Fechamento incompleto', 'Tem marca de encerrada/fechada, mas continua entre as abertas.']);
    if (c.linhas_incompletas > 0) a.push(['erro', 'Linha incompleta', 'Há lançamento sem produto ou sem valor.']);
    if (c.saldo < -0.005) a.push(['erro', 'Pago a mais', 'Os pagamentos passam do consumo.']);
    else if (Math.abs(c.saldo) < 0.005 && c.itens > 0) a.push(['aviso', 'Quitada, não fechada', 'O saldo é zero, mas a comanda não foi fechada.']);
    if (diasDesde(c.ultimo) > DIAS_PARADA) a.push(['aviso', 'Parada', `Sem lançamento há mais de ${DIAS_PARADA} dias.`]);
    if (c.tipo === 'estoque') a.push(['info', 'Estoque', 'Movimento de estoque lançado como comanda, não é cliente.']);
    if (c.tipo === 'interno') a.push(['info', 'Interno', 'Cliente interno (caixa, genérico ou gasto).']);
    return a;
}
const htmlAlertas = (a) => `<div class="alertas">${a.map(([t, txt, tit]) => `<span class="al al-${t}" title="${esc(tit)}">${esc(txt)}</span>`).join('')}</div>`;

// ============================================================
// LISTA DE COMANDAS ABERTAS
// ============================================================
async function carregarAbertas() {
    try {
        const d = await api('/api/comandas/abertas');
        st.abertas = d.comandas.map((c) => ({ ...c, alertas: alertasDe(c) }));
        // Locais (marinas) existentes
        const locais = [...new Set(st.abertas.map((c) => c.local).filter(Boolean))].sort();
        const sel = $('fLocal');
        const atual = sel.value;
        sel.innerHTML = '<option value="">Todos os locais</option>' + locais.map((l) => `<option value="${esc(l)}">${esc(l)}</option>`).join('');
        sel.value = locais.includes(atual) ? atual : '';
        renderAbertas();
    } catch (e) {
        $('corpoAbertas').innerHTML = `<tr><td colspan="11" class="vazio">❌ ${esc(e.message)}</td></tr>`;
    }
}

function filtradas() {
    const busca = semAcento($('fBusca').value.trim());
    const tipo = $('fTipo').value;
    const alerta = $('fAlerta').value;
    const local = $('fLocal').value;
    return st.abertas.filter((c) => {
        if (tipo === 'cliente' && c.tipo !== 'cliente') return false;
        if (tipo === 'outros' && c.tipo === 'cliente') return false;
        if (local && c.local !== local) return false;
        if (alerta === '*' && !c.alertas.some(([t]) => t !== 'info')) return false;
        if (busca) {
            const alvo = semAcento(`${c.cliente_nome} ${c.comanda} ${c.cliente_cod} ${c.embarcacoes || ''}`);
            if (!alvo.includes(busca)) return false;
        }
        return true;
    });
}

function renderKpis(lista) {
    const clientes = lista.filter((c) => c.tipo === 'cliente');
    const aReceber = clientes.reduce((s, c) => s + Math.max(c.saldo, 0), 0);
    const comAlerta = st.abertas.filter((c) => c.alertas.some(([t]) => t !== 'info'));
    const paradas = clientes.filter((c) => diasDesde(c.ultimo) > DIAS_PARADA);
    const hoje = new Date().toISOString().slice(0, 10);
    const movHoje = clientes.filter((c) => (c.ultimo || '').slice(0, 10) === hoje);
    $('kpis').innerHTML = `
        <div class="kpi"><div class="kpi-rot">Comandas de clientes</div><div class="kpi-val">${clientes.length}</div><div class="kpi-sub">abertas na lista atual</div></div>
        <div class="kpi"><div class="kpi-rot">A receber</div><div class="kpi-val">${fmtBRL(aReceber)}</div><div class="kpi-sub">soma dos saldos positivos</div></div>
        <div class="kpi"><div class="kpi-rot">Movimentadas hoje</div><div class="kpi-val">${movHoje.length}</div><div class="kpi-sub">com lançamento hoje</div></div>
        <div class="kpi kpi-alerta clicavel" id="kpiParadas" title="Mostrar só as comandas com alerta"><div class="kpi-rot">Paradas</div><div class="kpi-val">${paradas.length}</div><div class="kpi-sub">sem lançamento há ${DIAS_PARADA}+ dias</div></div>
        <div class="kpi kpi-erro clicavel" id="kpiAlertas" title="Mostrar só as comandas com alerta"><div class="kpi-rot">Com alerta</div><div class="kpi-val">${comAlerta.length}</div><div class="kpi-sub">de ${st.abertas.length} comandas no banco</div></div>`;
    ['kpiParadas', 'kpiAlertas'].forEach((id) => $(id).addEventListener('click', () => {
        $('fAlerta').value = '*'; $('fTipo').value = ''; renderAbertas();
    }));
}

function renderAbertas() {
    const lista = filtradas();
    const { col, dir } = st.ord;
    lista.sort((a, b) => {
        const x = a[col], y = b[col];
        if (x === y) return 0;
        if (x === null || x === undefined) return 1;
        if (y === null || y === undefined) return -1;
        return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'pt-BR')) * dir;
    });
    document.querySelectorAll('#tabelaAbertas th[data-ord]').forEach((th) => {
        th.classList.toggle('ord-asc', th.dataset.ord === col && dir === 1);
        th.classList.toggle('ord-desc', th.dataset.ord === col && dir === -1);
    });
    renderKpis(lista);
    $('corpoAbertas').innerHTML = lista.length ? lista.map((c) => `
        <tr data-cliente="${c.cliente_cod ?? ''}">
            <td class="num">${c.comanda ?? '<span class="fraco">sem nº</span>'}</td>
            <td class="desc">${esc(c.cliente_nome || '(cliente ' + (c.cliente_cod ?? '?') + ' não cadastrado)')}</td>
            <td>${esc(c.embarcacoes || '')}</td>
            <td>${esc(c.local || '')}</td>
            <td class="num">${c.itens}</td>
            <td class="num">${fmtBRL(c.consumo)}</td>
            <td class="num">${c.pago ? fmtBRL(c.pago) : '<span class="fraco">—</span>'}</td>
            <td class="num ${classeSaldo(c.saldo)}">${fmtBRL(c.saldo)}</td>
            <td>${fmtData(c.desde)}</td>
            <td>${fmtDataHora(c.ultimo)}</td>
            <td>${htmlAlertas(c.alertas)}</td>
        </tr>`).join('') : '<tr><td colspan="11" class="vazio">Nenhuma comanda com esses filtros.</td></tr>';
    const soma = lista.reduce((s, c) => s + c.saldo, 0);
    $('rodapeAbertas').textContent = `${lista.length} de ${st.abertas.length} comandas abertas · saldo da lista: ${fmtBRL(soma)} · clique numa linha para ver a comanda`;
}

// ============================================================
// BUSCA DE CLIENTE
// ============================================================
let tBusca, buscaSeq = 0, focoRes = -1;
async function buscarClientes() {
    const q = $('buscaCliente').value.trim();
    const caixa = $('resultadosCliente');
    if (q.length < 2) { caixa.hidden = true; return; }
    const seq = ++buscaSeq;
    try {
        const d = await api('/api/comandas/clientes?q=' + encodeURIComponent(q));
        if (seq !== buscaSeq) return; // chegou uma busca mais nova
        focoRes = -1;
        caixa.innerHTML = d.clientes.length ? d.clientes.map((c) => `
            <div class="cmd-res" data-cliente="${c.codigo}">
                <div>
                    <div class="cmd-res-nome">${esc(c.nome)}</div>
                    <div class="cmd-res-sub">Cód. ${c.codigo}${c.celular ? ' · ' + esc(c.celular) : ''}${c.embarcacoes ? ' · 🚤 ' + esc(c.embarcacoes) : ''}</div>
                </div>
                <div class="cmd-res-dir">
                    ${c.abertas ? `<div><strong>${c.abertas}</strong> aberta${c.abertas > 1 ? 's' : ''} · <span class="${classeSaldo(c.saldo)}">${fmtBRL(c.saldo)}</span></div>` : '<div class="fraco">sem comanda aberta</div>'}
                    ${c.ultima_fechada ? `<div class="cmd-res-sub">última fechada ${fmtData(c.ultima_fechada)}</div>` : ''}
                </div>
            </div>`).join('') : '<div class="cmd-res-vazio">Nenhum cliente encontrado.</div>';
        caixa.hidden = false;
    } catch (e) {
        caixa.innerHTML = `<div class="cmd-res-vazio">❌ ${esc(e.message)}</div>`;
        caixa.hidden = false;
    }
}

function moverFoco(passo) {
    const itens = [...document.querySelectorAll('.cmd-res')];
    if (!itens.length) return;
    focoRes = (focoRes + passo + itens.length) % itens.length;
    itens.forEach((el, i) => el.classList.toggle('foco', i === focoRes));
    itens[focoRes].scrollIntoView({ block: 'nearest' });
}

// ============================================================
// FICHA DO CLIENTE
// ============================================================
// Junta os lançamentos do mesmo produto (pagamentos continuam um por linha, no fim)
function agruparPorItem(linhas) {
    const grupos = new Map();
    for (const l of linhas.filter((x) => !x.pagamento)) {
        const k = (l.produto_cod ?? '') + '|' + (l.descricao || '');
        if (!grupos.has(k)) grupos.set(k, { descricao: l.descricao, quant: 0, total: 0, unit: new Set(), datas: [], vezes: 0 });
        const g = grupos.get(k);
        g.quant += l.quant || 0;
        g.total += l.total || 0;
        if (l.unit !== null && l.unit !== undefined) g.unit.add(r2(l.unit));
        if (l.data) g.datas.push(l.data);
        g.vezes += 1;
    }
    return [...grupos.values()].sort((a, b) => ultimoLanc(b).localeCompare(ultimoLanc(a)) || b.total - a.total);
}
const ultimoLanc = (g) => g.datas.reduce((m, d) => (d > m ? d : m), '');   // agrupado: item lançado por último primeiro (pedido do Ricardo, 06/12/2026)


function linhasAgrupadas(linhas) {
    const itens = agruparPorItem(linhas).map((g) => {
        g.datas.sort();
        const ini = fmtData(g.datas[0]), fim = fmtData(g.datas[g.datas.length - 1]);
        const periodo = ini === fim ? ini : `${ini} a ${fim}`;
        const precos = [...g.unit].sort((a, b) => a - b);
        const unit = precos.length === 1 ? fmtBRL(precos[0])
            : precos.length ? `<span title="O preço mudou entre os lançamentos">${fmtBRL(precos[0])} a ${fmtBRL(precos[precos.length - 1])}</span>` : '—';
        return `<tr class="${g.total < 0 ? 'linha-credito' : ''}">
            <td><span class="cmd-vezes" title="Lançado ${g.vezes} vez(es)">${g.vezes}×</span>${periodo}</td>
            <td class="desc">${esc(g.descricao || '(sem descrição)')}</td>
            <td class="num">${fmtQtd(r2(g.quant))}</td>
            <td class="num">${unit}</td>
            <td class="num">${fmtBRL(r2(g.total))}</td>
        </tr>`;
    }).join('');
    return itens + linhasSoltas(linhas.filter((l) => l.pagamento));
}

function linhasItens(linhas) {
    return st.agrupar ? linhasAgrupadas(linhas) : linhasSoltas(linhas);
}

function linhasSoltas(linhas) {
    return linhas.map((l) => {
        const cls = l.pagamento ? 'linha-pgto' : (l.total < 0 ? 'linha-credito' : '');
        const desc = l.pagamento ? `💳 Pagamento${l.forma ? ' — ' + esc(nomeForma(l.forma)) : ''}` : esc(l.descricao || '(sem descrição)');
        return `<tr class="${cls}">
            <td>${fmtDataHora(l.data)}</td>
            <td class="desc">${desc}${l.obs ? `<div class="fraco">${esc(l.obs)}</div>` : ''}</td>
            <td class="num">${l.pagamento ? '' : fmtQtd(l.quant)}</td>
            <td class="num">${l.pagamento ? '' : fmtBRL(l.unit)}</td>
            <td class="num">${fmtBRL(l.total)}</td>
        </tr>`;
    }).join('');
}

function totaisDe(linhas) {
    const consumo = r2(linhas.filter((l) => !l.pagamento).reduce((s, l) => s + (l.total || 0), 0));
    const pago = r2(-linhas.filter((l) => l.pagamento).reduce((s, l) => s + (l.total || 0), 0));
    return { consumo, pago, saldo: r2(consumo - pago) };
}

const cabecalhoItens = () => `<thead><tr><th>${st.agrupar ? 'Lançamentos' : 'Data'}</th><th>Produto</th><th class="num">Qtd</th><th class="num">Unit.</th><th class="num">Total</th></tr></thead>`;

async function abrirCliente(codigo) {
    if (codigo === '' || codigo === null || codigo === undefined) { toast('Esta comanda não tem cliente cadastrado.', 'aviso'); return; }
    $('resultadosCliente').hidden = true;
    try {
        const d = await api('/api/comandas/cliente/' + encodeURIComponent(codigo));
        st.clienteAtual = d.cliente.codigo;
        st.ficha = d;
        renderFicha();
        $('telaLista').hidden = true;
        $('telaCliente').hidden = false;
        window.scrollTo(0, 0);
        history.replaceState(null, '', '#cliente=' + d.cliente.codigo);
    } catch (e) {
        toast('❌ ' + esc(e.message), 'erro');
    }
}

function renderFicha() {
    const d = st.ficha;
    if (!d) return;
    {
        const c = d.cliente;
        $('fichaCliente').innerHTML = `
            <h3>${esc(c.nome)}</h3>
            <div><span class="rot">Código</span>${c.codigo}</div>
            ${c.celular ? `<div><span class="rot">Celular</span>${esc(c.celular)}</div>` : ''}
            ${c.cpf ? `<div><span class="rot">CPF</span>${esc(c.cpf)}</div>` : ''}
            <div><span class="rot">Embarcações</span>${d.embarcacoes.length ? d.embarcacoes.map((e) => esc(e.nome || ('nº ' + e.numero)) + (e.vinculo === 'autorizado' ? ' <span class="fraco">(autorizado)</span>' : '')).join(', ') : '—'}</div>`;

        $('abertasCliente').innerHTML = d.abertas.length ? d.abertas.map((cmd) => {
            const t = totaisDe(cmd.linhas);
            const datas = cmd.linhas.map((l) => l.data).filter(Boolean).sort();
            const local = cmd.linhas.find((l) => l.local)?.local;
            return `<div class="cmd-comanda">
                <div class="cmd-comanda-topo">
                    <strong>Comanda ${cmd.comanda ?? '(sem nº)'}</strong>
                    ${local ? `<span class="chip">${esc(local)}</span>` : ''}
                    <span class="fraco">aberta em ${fmtData(datas[0])} · último lançamento ${fmtDataHora(datas[datas.length - 1])}</span>
                </div>
                <div class="tabela-caixa"><table class="tabela tab-itens">${cabecalhoItens()}<tbody>${linhasItens(cmd.linhas)}</tbody></table></div>
                <div class="cmd-totais">
                    <div><span>Consumo</span>${fmtBRL(t.consumo)}</div>
                    <div><span>Pago</span>${fmtBRL(t.pago)}</div>
                    <div class="saldo-final"><span>Saldo</span><strong class="${classeSaldo(t.saldo)}">${fmtBRL(t.saldo)}</strong></div>
                </div>
            </div>`;
        }).join('') : '<div class="aviso aviso-info">Nenhuma comanda aberta para este cliente.</div>';

        $('corpoFechadas').innerHTML = d.fechadas.length ? d.fechadas.map((f) => `
            <tr class="cmd-fechada" data-comanda="${f.comanda}">
                <td class="num">${f.comanda}</td>
                <td>${fmtData(f.desde)}${f.ultimo && f.ultimo.slice(0, 10) !== (f.desde || '').slice(0, 10) ? ' a ' + fmtData(f.ultimo) : ''}</td>
                <td>${esc(f.local || '')}</td>
                <td class="num">${f.itens}</td>
                <td class="num">${fmtBRL(f.consumo)}</td>
                <td class="num">${fmtBRL(f.pago)}</td>
                <td>${esc((f.formas || '').split(', ').map(nomeForma).join(', '))}</td>
                <td class="fraco">ver itens ▸</td>
            </tr>`).join('') : '<tr><td colspan="8" class="vazio">Nenhuma comanda fechada.</td></tr>';
    }
}

async function alternarFechada(tr) {
    const prox = tr.nextElementSibling;
    if (prox && prox.classList.contains('cmd-detalhe')) { prox.remove(); tr.lastElementChild.textContent = 'ver itens ▸'; return; }
    tr.lastElementChild.textContent = 'carregando…';
    try {
        const d = await api(`/api/comandas/fechada/${tr.dataset.comanda}?cliente=${st.clienteAtual}`);
        const caixa = d.caixa.map((x) => {
            const partes = [['Débito', x.debito], ['Crédito', x.credito], ['Espécie', x.especie], ['Depósito', x.deposito], ['Boleto', x.boleto]]
                .filter(([, v]) => v).map(([n, v]) => `${n} ${fmtBRL(v)}`);
            return `${fmtDataHora(x.data)}: ${partes.join(' + ') || 'R$ 0,00'}${x.local ? ' (' + esc(x.local) + ')' : ''}`;
        });
        const det = document.createElement('tr');
        det.className = 'cmd-detalhe';
        det.innerHTML = `<td colspan="8">
            <table class="tabela tab-itens">${cabecalhoItens()}<tbody>${linhasItens(d.itens)}</tbody></table>
            <div class="cmd-caixa-linhas">${caixa.length ? '🧾 Caixa: ' + caixa.join(' · ') : 'Sem lançamento no caixa para esta comanda.'}</div>
        </td>`;
        tr.after(det);
        tr.lastElementChild.textContent = 'fechar ▾';
    } catch (e) {
        tr.lastElementChild.textContent = 'ver itens ▸';
        toast('❌ ' + esc(e.message), 'erro');
    }
}

function voltarLista() {
    st.clienteAtual = null;
    $('telaCliente').hidden = true;
    $('telaLista').hidden = false;
    history.replaceState(null, '', location.pathname);
}

// ============================================================
// INÍCIO
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
    let usuario = null;
    try { usuario = JSON.parse(localStorage.getItem('usuario')); } catch { /* sem armazenamento */ }
    if (!usuario) { window.location.href = '/'; return; }
    $('nomeUsuario').textContent = usuario.nome;
    $('btnLogout').addEventListener('click', async () => {
        try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch { /* ignora */ }
        try { localStorage.removeItem('usuario'); } catch { /* ignora */ }
        window.location.href = '/';
    });

    // Busca de cliente
    const busca = $('buscaCliente');
    busca.addEventListener('input', () => { clearTimeout(tBusca); tBusca = setTimeout(buscarClientes, 250); });
    busca.addEventListener('focus', () => { if (busca.value.trim().length >= 2) buscarClientes(); });
    busca.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') { e.preventDefault(); moverFoco(1); }
        else if (e.key === 'ArrowUp') { e.preventDefault(); moverFoco(-1); }
        else if (e.key === 'Enter') {
            const el = document.querySelectorAll('.cmd-res')[Math.max(focoRes, 0)];
            if (el) abrirCliente(el.dataset.cliente);
        } else if (e.key === 'Escape') { $('resultadosCliente').hidden = true; }
    });
    $('resultadosCliente').addEventListener('click', (e) => {
        const el = e.target.closest('.cmd-res');
        if (el) abrirCliente(el.dataset.cliente);
    });
    document.addEventListener('click', (e) => { if (!e.target.closest('.cmd-busca')) $('resultadosCliente').hidden = true; });

    // Lista
    $('fBusca').addEventListener('input', renderAbertas);
    ['fTipo', 'fAlerta', 'fLocal'].forEach((id) => $(id).addEventListener('change', renderAbertas));
    document.querySelectorAll('#tabelaAbertas th[data-ord]').forEach((th) => th.addEventListener('click', () => {
        const col = th.dataset.ord;
        st.ord = { col, dir: st.ord.col === col ? -st.ord.dir : (['saldo', 'consumo', 'pago', 'itens', 'ultimo', 'desde'].includes(col) ? -1 : 1) };
        renderAbertas();
    }));
    $('corpoAbertas').addEventListener('click', (e) => {
        const tr = e.target.closest('tr[data-cliente]');
        if (tr) abrirCliente(tr.dataset.cliente);
    });

    // Ficha
    $('btnVoltar').addEventListener('click', voltarLista);
    $('chkAgrupar').checked = st.agrupar;
    $('chkAgrupar').addEventListener('change', () => {
        st.agrupar = $('chkAgrupar').checked;
        try { localStorage.setItem('cmd_agrupar', st.agrupar ? '1' : '0'); } catch { /* sem armazenamento */ }
        renderFicha(); // os detalhes de comandas fechadas abertos se fecham; basta clicar de novo
    });
    $('corpoFechadas').addEventListener('click', (e) => {
        const tr = e.target.closest('tr.cmd-fechada');
        if (tr) alternarFechada(tr);
    });
    $('btnRecarregar').addEventListener('click', async () => {
        await carregarAbertas();
        if (st.clienteAtual !== null) await abrirCliente(st.clienteAtual);
        toast('Dados atualizados.', 'ok', 2000);
    });

    carregarAbertas().then(() => {
        const m = location.hash.match(/cliente=(\d+)/);
        if (m) abrirCliente(m[1]);
    });
});
