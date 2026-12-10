// ============================================================
// 📦 ESTOQUE — V.2612031100
// Saldos (com o histórico de cada produto), entrada de mercadoria, saída sem venda e contagem (ajuste).
// Quem grava e confere é o servidor (/api/estoque). Dentro do Operacional: ?embed=op.
// ============================================================
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => (v === null || v === undefined ? '—' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const qtd = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
const dataCurta = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(2, 4)}` : '—');
const dataHora = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)} ${s.slice(11, 16)}` : '—');
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const lerNum = (v) => { const t = String(v ?? '').trim(); return t === '' ? NaN : Number(t.includes(',') ? t.replace(/\./g, '').replace(',', '.') : t); };
const CHAVE_RASCUNHO = 'es_contagem_rascunho';

async function api(url, corpo) {
    const op = { credentials: 'include' };
    if (corpo !== undefined) { op.method = 'POST'; op.headers = { 'Content-Type': 'application/json' }; op.body = JSON.stringify(corpo); }
    const r = await fetch(url, op);
    if (r.status === 401) { window.location.href = '/'; throw new Error('sessão expirada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
    return d;
}

const st = { d: null, prods: [], porCod: new Map(), entrada: [], saida: [], contagem: {}, histCod: null };

// ---------- abas
function abrirAba(a) {
    document.querySelectorAll('.aba').forEach((b) => b.classList.toggle('active', b.dataset.aba === a));
    ['saldos', 'entrada', 'saida', 'contagem'].forEach((k) => { $('aba' + k[0].toUpperCase() + k.slice(1)).hidden = k !== a; });
    if (a === 'contagem') desenharContagem();
    try { localStorage.setItem('es_aba', a); } catch { /* sem armazenamento */ }
}

// ---------- carga
async function carregar() {
    const d = await api('/api/estoque');
    st.d = d;
    st.prods = d.produtos;
    st.porCod = new Map(d.produtos.map((p) => [p.codigo, p]));
    const opts = Object.entries(d.grupos).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('') + '<option value="">Todos os grupos</option>';
    for (const id of ['sGrupo', 'cGrupo']) { const v = $(id).value || '1'; $(id).innerHTML = opts; $(id).value = v; }
    if (!$('xMotivo').options.length) $('xMotivo').innerHTML = '<option value="">— escolha —</option>' + d.motivos_saida.map((m) => `<option>${esc(m)}</option>`).join('');
    desenharSaldos();
    if (!$('abaContagem').hidden) desenharContagem();
    if (st.histCod) abrirHistorico(st.histCod);
}

const alerta = (p) => p.saldo < 0 || (p.minimo > 0 && p.saldo <= p.minimo);
const combina = (p, q) => {
    if (!q) return true;
    const t = semAcento(q);
    return semAcento(p.descricao).includes(t) || String(p.codigo) === q.trim() || (p.barras && String(p.barras).includes(q.trim()));
};

// ---------- 📦 saldos
function desenharSaldos() {
    const q = $('sBusca').value.trim(), g = $('sGrupo').value, soAlerta = $('sAlerta').checked, inat = $('sInativos').checked;
    const lista = st.prods.filter((p) => (inat || !p.inativo) && (!g || String(p.grupo) === g) && (!soAlerta || alerta(p)) && combina(p, q))
        .sort((a, b) => String(a.descricao).localeCompare(String(b.descricao), 'pt-BR'));
    const base = st.prods.filter((p) => !p.inativo && (!g || String(p.grupo) === g));
    const nNeg = base.filter((p) => p.saldo < 0).length, nMin = base.filter((p) => p.saldo >= 0 && p.minimo > 0 && p.saldo <= p.minimo).length;
    const corte = new Date(Date.now() - 90 * 864e5).toISOString().slice(0, 10);
    const nSemCont = base.filter((p) => !p.ult_contagem || p.ult_contagem < corte).length;
    $('sResumo').innerHTML = `<span>${base.length} produtos ativos</span>
        <span class="${nNeg ? 'neg' : ''}">${nNeg} com saldo negativo</span>
        <span class="${nMin ? 'baixo' : ''}">${nMin} no mínimo ou abaixo</span>
        <span>${nSemCont} sem contagem nos últimos 90 dias</span>`;
    $('sTabela').innerHTML = `<thead><tr><th class="n">Cód.</th><th>Produto</th><th class="n">Saldo</th><th class="n">Mín.</th><th class="n">Vendas 30 dias</th><th>Últ. entrada</th><th>Últ. contagem</th></tr></thead>
        <tbody>${lista.map((p) => `<tr class="clic ${st.histCod === p.codigo ? 'sel' : ''}" data-hist="${p.codigo}">
            <td class="n">${p.codigo}</td>
            <td>${esc(p.descricao)}${p.inativo ? ' <span class="es-tag">inativo</span>' : ''}${p.barras ? `<small>${esc(p.barras)}</small>` : ''}</td>
            <td class="n"><b class="${p.saldo < 0 ? 'neg' : alerta(p) ? 'baixo' : ''}">${qtd(p.saldo)}</b></td>
            <td class="n">${p.minimo ? qtd(p.minimo) : ''}</td>
            <td class="n">${p.vendas_30d ? qtd(p.vendas_30d) : ''}</td>
            <td>${dataCurta(p.ult_entrada)}${p.ult_custo ? `<small>${brl(p.ult_custo)}</small>` : ''}</td>
            <td>${dataCurta(p.ult_contagem)}</td></tr>`).join('') || '<tr><td colspan="7" class="es-vazio">Nenhum produto.</td></tr>'}</tbody>`;
}

const NOME_TIPO = { entrada: '📥 Entrada', saida: '📤 Saída', ajuste: '⚖️ Ajuste', transferencia: '🔁 Transferência', venda: '🧾 Venda', devolucao: '↩️ Devolução' };
async function abrirHistorico(cod) {
    st.histCod = cod;
    document.querySelectorAll('#sTabela tr.sel').forEach((t) => t.classList.remove('sel'));
    document.querySelector(`#sTabela tr[data-hist="${cod}"]`)?.classList.add('sel');
    const p = st.porCod.get(cod);
    $('sHist').hidden = false;
    $('sHist').innerHTML = `<h3>📜 ${cod} · ${esc(p?.descricao || '')}</h3>Carregando…`;
    try {
        const d = await api('/api/estoque/produto/' + cod);
        $('sHist').innerHTML = `<div class="es-hist-topo"><h3>📜 ${cod} · ${esc(p?.descricao || '')} — saldo ${qtd(d.saldo)}</h3>
                <button class="btn btn-sec es-mini" data-fechar-hist>Fechar</button></div>
            <div class="es-tabela-caixa"><table class="es-tabela"><thead><tr><th>Quando</th><th>Movimento</th><th>Cliente / comanda</th><th class="n">Qtd.</th><th class="n">Saldo depois</th><th>Observação</th></tr></thead>
            <tbody>${d.movimentos.map((m) => `<tr><td>${dataHora(m.data)}</td><td>${NOME_TIPO[m.tipo] || m.tipo}</td>
                <td>${esc(m.cliente || m.cliente_cod)}<small>comanda ${m.comanda ?? '—'}</small></td>
                <td class="n ${m.mov > 0 ? 'pos' : m.mov < 0 ? 'neg' : ''}">${m.mov > 0 ? '+' : ''}${qtd(m.mov)}</td>
                <td class="n">${qtd(m.saldo_depois)}</td><td class="es-obs">${esc(m.obs || '')}</td></tr>`).join('') || '<tr><td colspan="6" class="es-vazio">Sem movimentos.</td></tr>'}</tbody></table></div>
            ${d.movimentos.length >= 150 ? '<div class="es-dica">Mostrando os 150 movimentos mais recentes.</div>' : ''}`;
    } catch (e) { $('sHist').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; }
}

// ---------- escolher produto (entrada e saída)
function ligarPicker(busca, lista, aoEscolher) {
    let achados = [];
    const desenhar = () => {
        const q = $(busca).value.trim();
        if (!q) { $(lista).hidden = true; return; }
        achados = st.prods.filter((p) => !p.inativo && combina(p, q)).sort((a, b) => String(a.descricao).localeCompare(String(b.descricao), 'pt-BR')).slice(0, 12);
        $(lista).innerHTML = achados.map((p, i) => `<li data-i="${i}"><b>${p.codigo}</b> ${esc(p.descricao)} <span>saldo ${qtd(p.saldo)}</span></li>`).join('') || '<li class="vazio">Nenhum produto.</li>';
        $(lista).hidden = false;
    };
    const escolher = (p) => { if (!p) return; aoEscolher(p); $(busca).value = ''; $(lista).hidden = true; };
    $(busca).addEventListener('input', desenhar);
    $(busca).addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); escolher(achados[0]); } });
    $(lista).addEventListener('click', (ev) => { const li = ev.target.closest('li[data-i]'); if (li) escolher(achados[+li.dataset.i]); });
}

function desenharItens(tipo) {
    const itens = st[tipo], tab = tipo === 'entrada' ? 'eItens' : 'xItens', btn = tipo === 'entrada' ? 'eGravar' : 'xGravar';
    $(tab).innerHTML = itens.length ? `<thead><tr><th>Produto</th><th class="n">Saldo hoje</th><th class="n">Quantidade</th>${tipo === 'entrada' ? '<th class="n">Custo unitário (R$)</th><th class="n">Total</th>' : ''}<th></th></tr></thead>
        <tbody>${itens.map((i, k) => {
            const p = st.porCod.get(i.produto), q = lerNum(i.quant), c = lerNum(i.custo);
            return `<tr><td><b>${i.produto}</b> ${esc(p?.descricao || '')}</td><td class="n">${qtd(p?.saldo)}</td>
                <td class="n"><input class="campo es-num" data-${tipo}-q="${k}" value="${esc(i.quant)}" inputmode="decimal"></td>
                ${tipo === 'entrada' ? `<td class="n"><input class="campo es-num" data-entrada-c="${k}" value="${esc(i.custo)}" inputmode="decimal"></td>
                <td class="n">${Number.isFinite(q) && Number.isFinite(c) ? brl(q * c) : ''}</td>` : ''}
                <td><button class="btn btn-sec es-mini" data-${tipo}-del="${k}" title="Tirar da lista">✕</button></td></tr>`;
        }).join('')}</tbody>` : '';
    $(btn).disabled = !itens.length;
}
const addItem = (tipo, p) => {
    if (st[tipo].some((i) => i.produto === p.codigo)) { focarQtd(tipo, st[tipo].findIndex((i) => i.produto === p.codigo)); return; }
    const custo = p.ult_custo || p.custo;
    st[tipo].push({ produto: p.codigo, quant: '', custo: tipo === 'entrada' && custo ? String(custo).replace('.', ',') : '' });
    desenharItens(tipo);
    focarQtd(tipo, st[tipo].length - 1);
};
const focarQtd = (tipo, k) => document.querySelector(`[data-${tipo}-q="${k}"]`)?.focus();

async function gravarMov(tipo) {
    const msg = tipo === 'entrada' ? 'eMsg' : 'xMsg', btn = tipo === 'entrada' ? 'eGravar' : 'xGravar';
    const itens = st[tipo];
    const ruim = itens.find((i) => !(lerNum(i.quant) > 0));
    if (ruim) { $(msg).innerHTML = `<span class="erro">Informe a quantidade de ${esc(st.porCod.get(ruim.produto)?.descricao)}.</span>`; return; }
    const corpo = tipo === 'entrada'
        ? { itens: itens.map((i) => ({ produto: i.produto, quant: i.quant, custo: i.custo })), obs: $('eObs').value }
        : { itens: itens.map((i) => ({ produto: i.produto, quant: i.quant })), motivo: $('xMotivo').value, obs: $('xObs').value };
    if (tipo === 'saida' && !corpo.motivo) { $(msg).innerHTML = '<span class="erro">Escolha o motivo da saída.</span>'; return; }
    const resumo = itens.map((i) => `${i.quant} × ${st.porCod.get(i.produto)?.descricao}`).join('\n');
    if (!confirm(`Gravar ${tipo === 'entrada' ? 'ENTRADA' : 'SAÍDA (' + corpo.motivo + ')'} de:\n\n${resumo}`)) return;
    $(btn).disabled = true; $(msg).textContent = 'Gravando…';
    try {
        await api('/api/estoque/' + tipo, corpo);
        st[tipo] = [];
        if (tipo === 'entrada') $('eObs').value = ''; else { $('xObs').value = ''; $('xMotivo').value = ''; }
        desenharItens(tipo);
        $(msg).innerHTML = `<span class="ok">✅ ${tipo === 'entrada' ? 'Entrada' : 'Saída'} gravada (${itens.length} produto${itens.length === 1 ? '' : 's'}).</span>`;
        await carregar();
    } catch (e) { $(msg).innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; $(btn).disabled = !st[tipo].length; }
}

// ---------- ⚖️ contagem
function salvarRascunho() { try { localStorage.setItem(CHAVE_RASCUNHO, JSON.stringify(st.contagem)); } catch { /* sem armazenamento */ } }
function lerRascunho() { try { st.contagem = JSON.parse(localStorage.getItem(CHAVE_RASCUNHO) || '{}') || {}; } catch { st.contagem = {}; } }
const preenchidos = () => Object.entries(st.contagem).filter(([, v]) => String(v).trim() !== '' && Number.isFinite(lerNum(v)) && lerNum(v) >= 0);

function difTexto(p, v) {
    const c = lerNum(v);
    if (String(v ?? '').trim() === '') return '';
    if (!Number.isFinite(c) || c < 0) return '<span class="erro">inválido</span>';
    const d = Math.round((c - p.saldo) * 100) / 100;
    return d === 0 ? '<span class="ok">confere</span>' : `<b class="${d > 0 ? 'pos' : 'neg'}">${d > 0 ? '+' : ''}${qtd(d)}</b>`;
}
// V.2612081000 (pedido do Ricardo, 08/12/2026): ocultar os já contados hoje; mostrar inativos e ativar/desativar
const hojeSP = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });   // AAAA-MM-DD
const digitado = (p) => String(st.contagem[p.codigo] ?? '').trim() !== '';
function desenharContagem() {
    if (!st.d) return;
    const q = $('cBusca').value.trim(), g = $('cGrupo').value, so = $('cSoPreench').checked;
    const ocultarHoje = $('cOcultarHoje').checked, inat = $('cInativos').checked, hoje = hojeSP(), ativar = !!st.d.pode_ativar;
    const base = st.prods.filter((p) => (inat || !p.inativo) && (!g || String(p.grupo) === g) && combina(p, q) && (!so || digitado(p)));
    // o que já foi digitado continua na lista, mesmo contado hoje
    const lista = base.filter((p) => !ocultarHoje || digitado(p) || String(p.ult_contagem || '').slice(0, 10) !== hoje)
        .sort((a, b) => (a.inativo - b.inativo) || String(a.descricao).localeCompare(String(b.descricao), 'pt-BR'));
    const nOcultos = base.length - lista.length;
    const btn = (p) => (p.inativo
        ? `<button type="button" class="btn btn-sec es-ativ ativar" data-ativo="${p.codigo}" data-para="1" title="Volta a aparecer nas comandas e no PDV">Ativar</button>`
        : `<button type="button" class="btn btn-sec es-ativ" data-ativo="${p.codigo}" data-para="0" title="Some das comandas e do PDV. Saldo e histórico não mudam">Desativar</button>`);
    $('cTabela').innerHTML = `<thead><tr><th class="n">Cód.</th><th>Produto</th><th class="n">Sistema</th><th class="n">Contado</th><th class="n">Diferença</th><th>Últ. contagem</th>${ativar ? '<th></th>' : ''}</tr></thead>
        <tbody>${lista.map((p) => `<tr class="${p.inativo ? 'es-inativo' : ''}"><td class="n">${p.codigo}</td><td>${esc(p.descricao)}${p.inativo ? ' <span class="es-tag">inativo</span>' : ''}</td><td class="n">${qtd(p.saldo)}</td>
            <td class="n"><input class="campo es-num" data-cont="${p.codigo}" value="${esc(st.contagem[p.codigo] ?? '')}" inputmode="decimal"></td>
            <td class="n" data-dif="${p.codigo}">${difTexto(p, st.contagem[p.codigo])}</td><td>${String(p.ult_contagem || '').slice(0, 10) === hoje ? '<b class="ok">hoje</b>' : dataCurta(p.ult_contagem)}</td>
            ${ativar ? `<td class="n">${btn(p)}</td>` : ''}</tr>`).join('') || `<tr><td colspan="${ativar ? 7 : 6}" class="es-vazio">Nenhum produto.</td></tr>`}</tbody>
        ${nOcultos ? `<tfoot><tr><td colspan="${ativar ? 7 : 6}" class="es-vazio">${nOcultos} produto${nOcultos === 1 ? '' : 's'} já contado${nOcultos === 1 ? '' : 's'} hoje (escondido${nOcultos === 1 ? '' : 's'}).</td></tr></tfoot>` : ''}`;
    atualizarBotaoContagem();
}
async function mudarAtivo(b) {
    const cod = Number(b.dataset.ativo), ativo = b.dataset.para === '1', p = st.porCod.get(cod);
    if (!p) return;
    const aviso = ativo ? `Ativar ${p.descricao}?\n\nVolta a aparecer no "Lançar produto" das comandas e no PDV.`
        : `Desativar ${p.descricao}?\n\nSome do "Lançar produto" das comandas e do PDV. O saldo (${qtd(p.saldo)}) e o histórico não mudam, e dá para ativar de novo aqui.`;
    if (!confirm(aviso)) return;
    b.disabled = true;
    try {
        await api('/api/estoque/ativo', { produto: cod, ativo });
        $('cMsg').innerHTML = `<span class="ok">✅ ${esc(p.descricao)} ${ativo ? 'ativado' : 'desativado'}.</span>`;
        await carregar();
        desenharContagem();
    } catch (e) { b.disabled = false; $('cMsg').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; }
}
function atualizarBotaoContagem() {
    const n = preenchidos().length;
    $('cGravar').disabled = !n;
    $('cGravar').textContent = n ? `Gravar contagem (${n} produto${n === 1 ? '' : 's'})` : 'Gravar contagem';
}
async function gravarContagem() {
    const itens = preenchidos().map(([cod, v]) => ({ produto: Number(cod), contado: v })).filter((i) => st.porCod.has(i.produto));
    if (!itens.length) return;
    const difs = itens.filter((i) => Math.round((lerNum(i.contado) - st.porCod.get(i.produto).saldo) * 100) !== 0);
    if (!confirm(`Gravar a contagem de ${itens.length} produto(s)?\n\n${difs.length} com diferença (vira ESTOQUE AJUSTE) e ${itens.length - difs.length} que conferem.`)) return;
    $('cGravar').disabled = true; $('cMsg').textContent = 'Gravando…';
    try {
        const d = await api('/api/estoque/contagem', { itens, obs: $('cObs').value });
        const nDif = d.resultado.filter((r) => r.diferenca !== 0).length;
        st.contagem = {}; salvarRascunho(); $('cObs').value = '';
        $('cMsg').innerHTML = `<span class="ok">✅ Contagem gravada: ${d.resultado.length} produto(s), ${nDif} ajustado(s).</span>`;
        await carregar();
        desenharContagem();
    } catch (e) { $('cMsg').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; atualizarBotaoContagem(); }
}

// ---------- início
document.addEventListener('DOMContentLoaded', async () => {
    try { const u = JSON.parse(localStorage.getItem('usuario')); if (u?.nome) $('nomeUsuario').textContent = u.nome; } catch { /* sem armazenamento */ }
    $('btnLogout').addEventListener('click', async () => {
        try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch { /* ignora */ }
        try { localStorage.removeItem('usuario'); } catch { /* ignora */ }
        window.location.href = '/';
    });
    document.querySelectorAll('.aba').forEach((b) => b.addEventListener('click', () => abrirAba(b.dataset.aba)));

    // saldos
    ['sBusca', 'sGrupo', 'sAlerta', 'sInativos'].forEach((id) => $(id).addEventListener(id === 'sBusca' ? 'input' : 'change', desenharSaldos));
    $('sTabela').addEventListener('click', (ev) => { const tr = ev.target.closest('tr[data-hist]'); if (tr) abrirHistorico(+tr.dataset.hist); });
    $('sHist').addEventListener('click', (ev) => { if (ev.target.closest('[data-fechar-hist]')) { st.histCod = null; $('sHist').hidden = true; desenharSaldos(); } });

    // entrada e saída
    ligarPicker('eBusca', 'eLista', (p) => addItem('entrada', p));
    ligarPicker('xBusca', 'xLista', (p) => addItem('saida', p));
    for (const [tipo, tab] of [['entrada', 'eItens'], ['saida', 'xItens']]) {
        $(tab).addEventListener('input', (ev) => {
            const q = ev.target.dataset[tipo + 'Q'], c = ev.target.dataset.entradaC;
            if (q !== undefined) st[tipo][+q].quant = ev.target.value;
            if (c !== undefined) st[tipo][+c].custo = ev.target.value;
            if (tipo === 'entrada') {   // só o total da linha muda: não redesenha (o cursor fica onde está)
                const k = +(q ?? c), i = st.entrada[k], tot = ev.target.closest('tr').children[4];
                const vq = lerNum(i.quant), vc = lerNum(i.custo);
                tot.textContent = Number.isFinite(vq) && Number.isFinite(vc) ? brl(vq * vc) : '';
            }
        });
        $(tab).addEventListener('click', (ev) => { const b = ev.target.closest(`[data-${tipo}-del]`); if (b) { st[tipo].splice(+b.dataset[tipo + 'Del'], 1); desenharItens(tipo); } });
        $(tab).addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); $(tipo === 'entrada' ? 'eBusca' : 'xBusca').focus(); } });
    }
    $('eGravar').addEventListener('click', () => gravarMov('entrada'));
    $('xGravar').addEventListener('click', () => gravarMov('saida'));

    // contagem
    lerRascunho();
    try { $('cOcultarHoje').checked = localStorage.getItem('es_ocultarHoje') === '1'; } catch { /* sem armazenamento */ }
    $('cOcultarHoje').addEventListener('change', (ev) => { try { localStorage.setItem('es_ocultarHoje', ev.target.checked ? '1' : '0'); } catch { /* ignora */ } });
    ['cBusca', 'cGrupo', 'cSoPreench', 'cOcultarHoje', 'cInativos'].forEach((id) => $(id).addEventListener(id === 'cBusca' ? 'input' : 'change', desenharContagem));
    $('cTabela').addEventListener('click', (ev) => { const b = ev.target.closest('[data-ativo]'); if (b && !b.disabled) mudarAtivo(b); });
    $('cTabela').addEventListener('input', (ev) => {
        const cod = ev.target.dataset.cont; if (cod === undefined) return;
        st.contagem[cod] = ev.target.value; salvarRascunho();
        const p = st.porCod.get(+cod); document.querySelector(`[data-dif="${cod}"]`).innerHTML = difTexto(p, ev.target.value);
        atualizarBotaoContagem();
    });
    $('cTabela').addEventListener('keydown', (ev) => {   // Enter desce para o próximo produto
        if (ev.key !== 'Enter' || ev.target.dataset.cont === undefined) return;
        ev.preventDefault();
        const ins = [...document.querySelectorAll('#cTabela [data-cont]')], i = ins.indexOf(ev.target);
        ins[i + 1]?.focus(); ins[i + 1]?.select();
    });
    $('cLimpar').addEventListener('click', () => { if (confirm('Apagar tudo o que foi digitado na contagem?')) { st.contagem = {}; salvarRascunho(); desenharContagem(); } });
    $('cGravar').addEventListener('click', gravarContagem);

    try { await carregar(); }
    catch (e) { $('esAviso').innerHTML = `<div class="es-aviso">❌ ${esc(e.message)}</div>`; return; }
    if (!st.d.pode_entrada) document.querySelectorAll('[data-so-entrada]').forEach((b) => b.remove());
    if (!st.d.pode_saida) document.querySelectorAll('[data-so-saida]').forEach((b) => b.remove());
    if (!st.d.pode_ajuste) document.querySelectorAll('[data-so-ajuste]').forEach((b) => b.remove());
    const nNeg = st.prods.filter((p) => !p.inativo && p.grupo === 1 && p.saldo < 0).length;
    const nCont = st.prods.filter((p) => p.ult_contagem && p.ult_contagem >= '2026-12-01').length;
    if (!nCont && nNeg) $('esAviso').innerHTML = `<div class="es-aviso">⚠️ O saldo agora soma as comandas abertas <b>e fechadas</b>. Até a <b>contagem geral</b>, ${nNeg} produtos da conveniência aparecem com saldo negativo (entradas antigas que não foram lançadas).${st.d.pode_ajuste ? ' Use a aba <b>⚖️ Contagem</b>.' : ''}</div>`;
    let aba = 'saldos'; try { aba = localStorage.getItem('es_aba') || 'saldos'; } catch { /* sem armazenamento */ }
    abrirAba(document.querySelector(`.aba[data-aba="${aba}"]`) ? aba : 'saldos');
});
