// ============================================================
// ⛽ CONTROLE DE COMBUSTÍVEL — V.2612092100
// Pedido do Ricardo (09/12/2026): no administrativo, tabela de controle do combustível dividida entre CTG e Graciosa.
// Só consulta (/api/combustivel). Cartões por local + listas Por dia, Por embarcação e Lançamentos.
// V.2612092200: 🛢️ tanques — leitura do volume, compra e transferência CTG ↔ Graciosa (/api/combustivel/tanques),
//   saldo esperado de cada tanque e diferença de cada leitura.
// ============================================================
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const lt = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 0, maximumFractionDigits: 2 }) + ' L';
const num = (v) => Number(v || 0).toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const dia = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '—');
const DSEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const diaSem = (s) => DSEM[new Date(s.slice(0, 10) + 'T12:00:00').getDay()];
const LOCAIS = { CTG: 'CTG', GRACIOSA: 'Graciosa' };
const r2 = (v) => Math.round(v * 100) / 100;

const st = { d: null, tq: null, aba: 'dia', csv: null, novo: null };
try { st.aba = localStorage.getItem('cb_aba') || 'dia'; } catch { /* sem armazenamento */ }

async function api(url, corpo) {
    const op = { credentials: 'include' };
    if (corpo !== undefined) { op.method = 'POST'; op.headers = { 'Content-Type': 'application/json' }; op.body = JSON.stringify(corpo); }
    const r = await fetch(url, op);
    if (r.status === 401) { window.location.href = '/'; throw new Error('sessão expirada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
    return d;
}

// ---------- período
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
function periodo(p) {
    const h = new Date();
    if (p === 'mes') return [iso(new Date(h.getFullYear(), h.getMonth(), 1)), iso(h)];
    if (p === 'ant') return [iso(new Date(h.getFullYear(), h.getMonth() - 1, 1)), iso(new Date(h.getFullYear(), h.getMonth(), 0))];
    if (p === '30') return [iso(new Date(h.getTime() - 29 * 864e5)), iso(h)];
    return [iso(new Date(h.getFullYear(), 0, 1)), iso(h)];
}

async function carregar() {
    const de = $('cbDe').value, ate = $('cbAte').value;
    $('cbMsg').innerHTML = '';
    $('cbTabela').innerHTML = '<tbody><tr><td class="es-vazio">Carregando…</td></tr></tbody>';
    try {
        [st.d, st.tq] = await Promise.all([api(`/api/combustivel?de=${de}&ate=${ate}`), api(`/api/combustivel/tanques?de=${de}&ate=${ate}`)]);
        $('tqBotoes').hidden = !st.tq.pode_editar;
        const tipos = [...new Set(st.d.linhas.map((l) => l.tipo))].sort();
        const v = $('cbTipo').value;
        $('cbTipo').innerHTML = '<option value="">Todos os combustíveis</option>' + tipos.map((t) => `<option>${esc(t)}</option>`).join('');
        if (tipos.includes(v)) $('cbTipo').value = v;
        desenhar();
    } catch (e) {
        $('cbMsg').innerHTML = `<div class="es-aviso">${esc(e.message)}</div>`;
        $('cbTabela').innerHTML = '';
    }
}

// linhas do tipo escolhido (todas as datas do período)
const doTipo = () => st.d.linhas.filter((l) => !$('cbTipo').value || l.tipo === $('cbTipo').value);
const consumo = (l) => l.natureza !== 'entrada';

// ---------- cartões CTG / Graciosa / Total
function totais(ls) {
    const t = { litros: 0, valor: 0, n: 0, dev: 0, embs: new Set(), abertas: 0 };
    for (const l of ls) {
        t.litros += l.litros; t.valor += l.valor;
        if (l.natureza === 'abastecimento') { t.n++; if (l.pb) t.embs.add(l.pb); if (l.os_aberta) t.abertas++; } else t.dev += -l.litros;
    }
    return t;
}
function cartao(titulo, cls, t, extra = '') {
    return `<div class="cb-cartao ${cls}">
        <h3>${titulo}</h3>
        <div class="cb-litros">${lt(r2(t.litros))}</div>
        <div class="cb-valor">${brl(t.valor)}</div>
        <div class="cb-det">${t.n} abastecimento${t.n === 1 ? '' : 's'} · ${t.embs.size} embarcaç${t.embs.size === 1 ? 'ão' : 'ões'}</div>
        ${t.dev > 0 ? `<div class="cb-det">devolvido: ${lt(r2(t.dev))}</div>` : ''}
        ${t.abertas ? `<div class="cb-det cb-aberta">${t.abertas} OS ainda aberta${t.abertas === 1 ? '' : 's'}</div>` : ''}
        ${extra}</div>`;
}
function desenharCartoes() {
    const ls = doTipo().filter(consumo);
    const ctg = totais(ls.filter((l) => l.local === 'CTG')), gra = totais(ls.filter((l) => l.local === 'GRACIOSA')), tot = totais(ls);
    const pct = (t) => (tot.litros > 0 ? `<div class="cb-pct">${Math.round((t.litros / tot.litros) * 100)}% dos litros</div>` : '');
    const ent = doTipo().filter((l) => l.natureza === 'entrada').reduce((s, l) => s - l.litros, 0);
    const precos = (st.d.precos || []).filter((p) => !$('cbTipo').value || p.tipo === $('cbTipo').value).map((p) => `${esc(p.tipo)} ${brl(p.preco)}/L`).join(' · ');
    $('cbCartoes').innerHTML = cartao('📍 CTG', 'ctg', ctg, pct(ctg)) + cartao('📍 Graciosa', 'gra', gra, pct(gra))
        + cartao('⛽ Total', 'tot', tot, `<div class="cb-pct">${dia(st.d.de)} a ${dia(st.d.ate)}${precos ? ` · preço atual: ${precos}` : ''}</div>`
            + (ent ? `<div class="cb-det">entradas (compra) lançadas: ${lt(r2(ent))}</div>` : ''));
}

// ---------- listas
const filtroLocal = (l) => !$('cbLocal').value || l.local === $('cbLocal').value;
function combina(l, q) {
    if (!q) return true;
    const t = semAcento(q);
    return [l.embarcacao, l.cliente, l.tipo_emb].some((x) => semAcento(x).includes(t)) || String(l.pb ?? '') === q.trim() || String(l.os ?? '') === q.trim();
}

function tabelaDia() {
    const ls = doTipo().filter(consumo);
    const m = new Map();
    for (const l of ls) {
        const k = l.data.slice(0, 10);
        const x = m.get(k) || { CTG: { l: 0, v: 0, n: 0 }, GRACIOSA: { l: 0, v: 0, n: 0 } };
        const y = x[l.local]; y.l += l.litros; y.v += l.valor; if (l.natureza === 'abastecimento') y.n++;
        m.set(k, x);
    }
    const dias = [...m.entries()].sort((a, b) => b[0].localeCompare(a[0]));
    const cel = (y) => `<td class="n">${y.l ? lt(r2(y.l)) : ''}${y.n ? `<small>${y.n}×</small>` : ''}</td><td class="n">${y.v ? brl(y.v) : ''}</td>`;
    const soma = { CTG: { l: 0, v: 0, n: 0 }, GRACIOSA: { l: 0, v: 0, n: 0 } };
    dias.forEach(([, x]) => ['CTG', 'GRACIOSA'].forEach((k) => { soma[k].l += x[k].l; soma[k].v += x[k].v; soma[k].n += x[k].n; }));
    const linha = (rot, x, cls = '') => `<tr class="${cls}"><td>${rot}</td>${cel(x.CTG)}${cel(x.GRACIOSA)}
        <td class="n"><b>${lt(r2(x.CTG.l + x.GRACIOSA.l))}</b></td><td class="n"><b>${brl(x.CTG.v + x.GRACIOSA.v)}</b></td></tr>`;
    st.csv = [['Data', 'CTG litros', 'CTG R$', 'Graciosa litros', 'Graciosa R$', 'Total litros', 'Total R$'],
        ...dias.map(([k, x]) => [dia(k), r2(x.CTG.l), r2(x.CTG.v), r2(x.GRACIOSA.l), r2(x.GRACIOSA.v), r2(x.CTG.l + x.GRACIOSA.l), r2(x.CTG.v + x.GRACIOSA.v)])];
    return `<thead><tr><th rowspan="2">Data</th><th colspan="2" class="c cb-ctg">📍 CTG</th><th colspan="2" class="c cb-gra">📍 Graciosa</th><th colspan="2" class="c">Total</th></tr>
        <tr><th class="n">Litros</th><th class="n">Valor</th><th class="n">Litros</th><th class="n">Valor</th><th class="n">Litros</th><th class="n">Valor</th></tr></thead>
        <tbody>${dias.map(([k, x]) => linha(`${dia(k)} <small>${diaSem(k)}</small>`, x)).join('') || '<tr><td colspan="7" class="es-vazio">Nenhum abastecimento no período.</td></tr>'}</tbody>
        ${dias.length ? `<tfoot>${linha('<b>Total do período</b>', soma, 'cb-total')}</tfoot>` : ''}`;
}

function tabelaEmb() {
    const q = $('cbBusca').value.trim();
    const ls = doTipo().filter(consumo).filter(filtroLocal).filter((l) => combina(l, q));
    const m = new Map();
    for (const l of ls) {
        const k = l.pb ?? 'x';
        const x = m.get(k) || { pb: l.pb, embarcacao: l.embarcacao, tipo_emb: l.tipo_emb, local: l.local, clientes: new Set(), l: 0, v: 0, n: 0, ult: '' };
        x.l += l.litros; x.v += l.valor; if (l.natureza === 'abastecimento') x.n++;
        if (l.cliente) x.clientes.add(l.cliente);
        if (l.data > x.ult) x.ult = l.data;
        m.set(k, x);
    }
    const lista = [...m.values()].sort((a, b) => b.l - a.l);
    const tl = lista.reduce((s, x) => s + x.l, 0), tv = lista.reduce((s, x) => s + x.v, 0), tn = lista.reduce((s, x) => s + x.n, 0);
    st.csv = [['Local', 'PB', 'Embarcação', 'Cliente', 'Abastecimentos', 'Litros', 'Valor', 'Último'],
        ...lista.map((x) => [LOCAIS[x.local] || x.local, x.pb ?? '', x.embarcacao || '', [...x.clientes].join(' / '), x.n, r2(x.l), r2(x.v), dia(x.ult)])];
    return `<thead><tr><th>Local</th><th>Embarcação</th><th>Cliente</th><th class="n">Abast.</th><th class="n">Litros</th><th class="n">Valor</th><th>Último</th></tr></thead>
        <tbody>${lista.map((x) => `<tr><td><span class="cb-loc ${x.local === 'CTG' ? 'ctg' : 'gra'}">${LOCAIS[x.local] || x.local}</span></td>
            <td><span class="r-cod">${x.pb ?? ''}</span> ${esc(x.embarcacao || '')}<small>${esc(x.tipo_emb || '')}</small></td>
            <td>${esc([...x.clientes].join(' / '))}</td><td class="n">${x.n}</td><td class="n"><b>${lt(r2(x.l))}</b></td><td class="n">${brl(x.v)}</td><td>${dia(x.ult)}</td></tr>`).join('')
            || '<tr><td colspan="7" class="es-vazio">Nenhum abastecimento.</td></tr>'}</tbody>
        ${lista.length ? `<tfoot><tr class="cb-total"><td colspan="3"><b>${lista.length} embarcaç${lista.length === 1 ? 'ão' : 'ões'}</b></td><td class="n"><b>${tn}</b></td><td class="n"><b>${lt(r2(tl))}</b></td><td class="n"><b>${brl(tv)}</b></td><td></td></tr></tfoot>` : ''}`;
}

const NAT = { abastecimento: '⛽ Abastecimento', devolucao: '↩️ Devolução', entrada: '📥 Entrada (compra)' };
function tabelaLanc() {
    const q = $('cbBusca').value.trim();
    const loc = $('cbLocal').value;
    const ls = doTipo().filter((l) => (loc ? l.local === loc : true)).filter((l) => combina(l, q));
    st.csv = [['Data', 'Hora', 'OS', 'OS aberta', 'Local', 'PB', 'Embarcação', 'Cliente', 'Combustível', 'Movimento', 'Litros', 'R$/L', 'Valor'],
        ...ls.map((l) => [dia(l.data), l.data.slice(11, 16), l.os ?? '', l.os_aberta ? 'sim' : '', LOCAIS[l.local] || 'Entrada', l.pb ?? '', l.embarcacao || '', l.cliente || '', l.tipo, NAT[l.natureza].replace(/^\S+ /, ''), l.litros, l.vl_litro, l.valor])];
    return `<thead><tr><th>Data</th><th>OS</th><th>Local</th><th>Embarcação</th><th>Cliente</th><th>Movimento</th><th class="n">Litros</th><th class="n">R$/L</th><th class="n">Valor</th></tr></thead>
        <tbody>${ls.map((l) => `<tr class="${l.natureza !== 'abastecimento' ? 'cb-dev' : ''}">
            <td>${dia(l.data)}<small>${l.data.slice(11, 16)}</small></td>
            <td>${l.os ?? ''}${l.os_aberta ? ' <span class="es-tag cb-tag-ab">aberta</span>' : ''}</td>
            <td>${l.local === 'ENTRADA' ? '—' : `<span class="cb-loc ${l.local === 'CTG' ? 'ctg' : 'gra'}">${LOCAIS[l.local]}</span>`}</td>
            <td>${l.pb ? `<span class="r-cod">${l.pb}</span> ${esc(l.embarcacao || '')}` : ''}</td>
            <td>${esc(l.cliente || '')}</td>
            <td>${NAT[l.natureza]}<small>${esc(l.tipo)}</small></td>
            <td class="n"><b class="${l.litros < 0 ? 'neg' : ''}">${lt(l.litros)}</b></td>
            <td class="n">${l.vl_litro ? num(l.vl_litro) : ''}</td>
            <td class="n">${l.valor ? brl(l.valor) : ''}</td></tr>`).join('') || '<tr><td colspan="9" class="es-vazio">Nenhum lançamento.</td></tr>'}</tbody>`;
}

function desenhar() {
    if (!st.d) return;
    document.querySelectorAll('.cb-barra .aba').forEach((b) => b.classList.toggle('active', b.dataset.aba === st.aba));
    $('cbLocal').disabled = st.aba === 'dia'; $('cbBusca').disabled = st.aba === 'dia';
    desenharCartoes();
    desenharTanques();
    $('cbTabela').innerHTML = st.aba === 'emb' ? tabelaEmb() : st.aba === 'lanc' ? tabelaLanc() : st.aba === 'tanque' ? tabelaTanque() : tabelaDia();
}

// ---------- 🛢️ tanques
const dh = (s) => (s ? `${dia(s)} ${s.slice(11, 16)}` : '—');
const sinal = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + lt(Math.abs(v));
function desenharTanques() {
    if (!st.tq) { $('tqCartoes').innerHTML = ''; return; }
    const tipo = $('cbTipo').value;
    const lista = st.tq.tanques.filter((x) => !tipo || x.tipo === tipo);
    $('tqCartoes').innerHTML = lista.map((x) => {
        const u = x.ultima, d = x.desde;
        const linhas = [d.compras ? `+ ${lt(d.compras)} de compra` : '', d.recebido ? `+ ${lt(d.recebido)} recebidos` : '', d.enviado ? `− ${lt(d.enviado)} enviados` : '', `− ${lt(d.abastecido)} abastecidos`].filter(Boolean);
        return `<div class="cb-cartao ${x.local === 'CTG' ? 'ctg' : 'gra'}">
            <h3>📍 ${LOCAIS[x.local]} · ${esc(x.tipo)}</h3>
            ${u ? `<div class="cb-litros ${x.saldo < 0 ? 'neg' : ''}">${lt(x.saldo)}</div><div class="cb-det">saldo esperado agora</div>
                <div class="cb-det">Última leitura: <b>${lt(u.litros)}</b> em ${dh(u.data)}${u.criado_por ? ` · ${esc(u.criado_por)}` : ''}</div>
                <div class="cb-det">Desde então: ${linhas.join(' · ')}</div>`
            : `<div class="cb-litros cb-sem">sem leitura</div><div class="cb-det">Lance a primeira leitura do tanque para o sistema começar a calcular o saldo.</div>`}
        </div>`;
    }).join('');
}

const NAT_TQ = { leitura: '📏 Leitura', compra: '📥 Compra', transferencia: '🔁 Transferência' };
function tabelaTanque() {
    const loc = $('cbLocal').value, q = semAcento($('cbBusca').value.trim()), tipo = $('cbTipo').value;
    const ls = (st.tq?.movimentos || []).filter((m) => (!tipo || m.tipo === tipo) && (!loc || m.local === loc || m.local_destino === loc)
        && (!q || [m.fornecedor, m.nota, m.obs, m.criado_por].some((x) => semAcento(x).includes(q))));
    const det = (m) => [m.natureza === 'compra' && m.valor_total ? `${brl(m.valor_total)}${m.vl_litro ? ` (${brl(m.vl_litro)}/L)` : ''}` : '',
        m.fornecedor ? esc(m.fornecedor) : '', m.nota ? `NF ${esc(m.nota)}` : '', m.obs ? esc(m.obs) : ''].filter(Boolean).join(' · ');
    const local = (m) => (m.natureza === 'transferencia' ? `${LOCAIS[m.local]} → ${LOCAIS[m.local_destino]}` : LOCAIS[m.local]);
    st.csv = [['Data', 'Hora', 'Movimento', 'Local', 'Combustível', 'Litros', 'Esperado', 'Diferença', 'R$/L', 'Valor', 'Fornecedor', 'Nota', 'Observação', 'Lançado por'],
        ...ls.map((m) => [dia(m.data), m.data.slice(11, 16), NAT_TQ[m.natureza].replace(/^\S+ /, ''), local(m), m.tipo, m.litros, m.esperado ?? '', m.diferenca ?? '', m.vl_litro ?? '', m.valor_total ?? '', m.fornecedor || '', m.nota || '', m.obs || '', m.criado_por || ''])];
    const pe = st.tq?.pode_editar;
    return `<thead><tr><th>Data</th><th>Movimento</th><th>Local</th><th class="n">Litros</th><th class="n">Esperado</th><th class="n">Diferença</th><th>Detalhe</th><th>Lançado por</th>${pe ? '<th></th>' : ''}</tr></thead>
        <tbody>${ls.map((m) => `<tr>
            <td>${dia(m.data)}<small>${m.data.slice(11, 16)}</small></td>
            <td>${NAT_TQ[m.natureza]}<small>${esc(m.tipo)}</small></td>
            <td>${m.natureza === 'transferencia' ? `<span class="cb-loc ${m.local === 'CTG' ? 'ctg' : 'gra'}">${LOCAIS[m.local]}</span> → <span class="cb-loc ${m.local_destino === 'CTG' ? 'ctg' : 'gra'}">${LOCAIS[m.local_destino]}</span>` : `<span class="cb-loc ${m.local === 'CTG' ? 'ctg' : 'gra'}">${LOCAIS[m.local]}</span>`}</td>
            <td class="n"><b>${lt(m.litros)}</b></td>
            <td class="n">${m.natureza === 'leitura' ? (m.esperado === null || m.esperado === undefined ? '<small>1ª leitura</small>' : lt(m.esperado)) : ''}</td>
            <td class="n">${m.natureza === 'leitura' && m.diferenca !== null && m.diferenca !== undefined ? `<b class="${m.diferenca < 0 ? 'neg' : m.diferenca > 0 ? 'pos' : ''}">${sinal(m.diferenca)}</b>` : ''}</td>
            <td class="es-obs">${det(m)}</td>
            <td>${esc(m.criado_por || '')}<small>${dh(m.criado_em)}</small></td>
            ${pe ? `<td><button class="btn btn-sec es-mini" data-excluir="${m.id}" title="Excluir (fica no histórico como excluído)">🗑️</button></td>` : ''}</tr>`).join('')
            || `<tr><td colspan="${pe ? 9 : 8}" class="es-vazio">Nenhuma leitura, compra ou transferência no período.</td></tr>`}</tbody>`;
}

// formulário
function abrirNovo(nat) {
    st.novo = nat;
    $('tqTitulo').textContent = { leitura: '📏 Leitura do volume do tanque', compra: '📥 Compra de combustível (entrada no tanque)', transferencia: '🔁 Transferência entre CTG e Graciosa' }[nat];
    $('tqLocalTxt').textContent = nat === 'transferencia' ? 'Origem (sai de)' : 'Tanque';
    $('tqDestRot').hidden = nat !== 'transferencia';
    $('tqLitrosTxt').textContent = nat === 'leitura' ? 'Litros lidos no tanque' : nat === 'compra' ? 'Litros recebidos' : 'Litros transferidos';
    document.querySelectorAll('.tq-compra').forEach((e) => { e.hidden = nat !== 'compra'; });
    const tipos = st.tq?.tipos?.length ? st.tq.tipos : ['Gasolina'];
    const tv = $('cbTipo').value || 'Gasolina';
    $('tqTipo').innerHTML = tipos.map((x) => `<option${x === tv ? ' selected' : ''}>${esc(x)}</option>`).join('');
    if ($('cbLocal').value) $('tqLocal').value = $('cbLocal').value;
    ['tqLitros', 'tqVl', 'tqTot', 'tqForn', 'tqNota', 'tqObs'].forEach((id) => { $(id).value = ''; });
    $('tqData').value = st.tq?.agora || '';
    $('tqMsg').textContent = ''; $('tqMsg').className = 'es-msg';
    $('tqGravar').disabled = false;
    atualizarPrevia();
    $('tqModal').hidden = false;
    setTimeout(() => $('tqLitros').focus(), 50);
}
const fecharNovo = () => { $('tqModal').hidden = true; st.novo = null; };
// mesma leitura do servidor: "1.000" = mil; vírgula decimal; "35.5" = 35,5
const lerLitros = (v) => { const s = String(v ?? '').trim().replace(/\s/g, ''); if (!s) return NaN;
    return (s.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(s)) ? Number(s.replace(/\./g, '').replace(',', '.')) : Number(s); };
function atualizarPrevia() {
    const nat = st.novo; if (!nat) return;
    const outro = $('tqLocal').value === 'CTG' ? 'GRACIOSA' : 'CTG';
    $('tqDest').value = LOCAIS[outro];
    const tq = (l) => st.tq?.tanques.find((x) => x.local === l && x.tipo === $('tqTipo').value);
    const litros = lerLitros($('tqLitros').value);
    const a = tq($('tqLocal').value);
    let txt = '';
    if (nat === 'leitura') {
        if (!a || !a.ultima) txt = 'Primeira leitura deste tanque: a partir dela o sistema calcula o saldo.';
        else if ($('tqData').value && $('tqData').value < a.ultima.data.slice(0, 16)) txt = `Leitura com data antes da última (${dh(a.ultima.data)}): a comparação é refeita na ordem das datas.`;
        else {
            txt = `Saldo esperado agora: <b>${lt(a.saldo)}</b>.`;
            if ($('tqLitros').value.trim() && Number.isFinite(litros)) { const dif = Math.round((litros - a.saldo) * 100) / 100; txt += ` Diferença desta leitura: <b class="${dif < 0 ? 'neg' : dif > 0 ? 'pos' : ''}">${sinal(dif)}</b>${dif < 0 ? ' (falta combustível em relação ao lançado)' : dif > 0 ? ' (sobra em relação ao lançado)' : ''}.`; }
        }
    } else if (nat === 'transferencia') {
        const b = tq(outro);
        txt = `Sai do tanque ${LOCAIS[$('tqLocal').value]}${a?.ultima ? ` (esperado ${lt(a.saldo)})` : ''} e entra no ${LOCAIS[outro]}${b?.ultima ? ` (esperado ${lt(b.saldo)})` : ''}.`;
    } else {
        const vl = lerLitros($('tqVl').value), tot = lerLitros($('tqTot').value);
        if (litros > 0 && vl > 0 && !$('tqTot').value.trim()) txt = `Total: <b>${brl(litros * vl)}</b>.`;
        else if (litros > 0 && tot > 0 && !$('tqVl').value.trim()) txt = `Sai a <b>${brl(tot / litros)}</b> por litro.`;
    }
    $('tqPrevia').innerHTML = txt;
}
async function gravarNovo() {
    const nat = st.novo; if (!nat) return;
    const outro = $('tqLocal').value === 'CTG' ? 'GRACIOSA' : 'CTG';
    const corpo = { natureza: nat, local: $('tqLocal').value, local_destino: nat === 'transferencia' ? outro : undefined, tipo_comb: $('tqTipo').value,
        litros: $('tqLitros').value, data_hora: $('tqData').value, vl_litro: $('tqVl').value, valor_total: $('tqTot').value,
        fornecedor: $('tqForn').value, nota: $('tqNota').value, obs: $('tqObs').value };
    $('tqGravar').disabled = true; $('tqMsg').className = 'es-msg'; $('tqMsg').textContent = 'Gravando…';
    try {
        const r = await api('/api/combustivel/tanques', corpo);
        fecharNovo();
        const aviso = nat === 'leitura' && r.diferenca !== null && r.diferenca !== undefined ? ` Diferença para o esperado: ${sinal(r.diferenca)}.` : '';
        $('cbMsg').innerHTML = `<div class="es-aviso info">✅ ${NAT_TQ[nat].replace(/^\S+ /, '')} gravada.${aviso}</div>`;
        await carregar();
        $('cbMsg').innerHTML = `<div class="es-aviso info">✅ ${NAT_TQ[nat].replace(/^\S+ /, '')} gravada.${aviso}</div>`;
    } catch (e) {
        $('tqMsg').className = 'es-msg erro'; $('tqMsg').textContent = e.message; $('tqGravar').disabled = false;
    }
}
async function excluirMov(id) {
    const m = st.tq?.movimentos.find((x) => x.id === id); if (!m) return;
    if (!confirm(`Excluir ${NAT_TQ[m.natureza].replace(/^\S+ /, '').toLowerCase()} de ${lt(m.litros)} (${dh(m.data)})?\nFica no histórico como excluído e o saldo é recalculado.`)) return;
    try { await api(`/api/combustivel/tanques/${id}/excluir`, {}); await carregar(); } catch (e) { alert(e.message); }
}

// ---------- planilha (CSV com ; e vírgula decimal, abre direto no Excel)
function baixarCsv() {
    if (!st.csv) return;
    const cel = (v) => { const s = typeof v === 'number' ? String(v).replace('.', ',') : String(v ?? ''); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const txt = '﻿' + st.csv.map((r) => r.map(cel).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
    a.download = `combustivel_${st.aba}_${st.d.de}_${st.d.ate}.csv`;
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- início
(function iniciar() {
    try { const u = JSON.parse(localStorage.getItem('usuario')); if (u?.nome) $('nomeUsuario').textContent = u.nome; } catch { /* sem armazenamento */ }
    $('btnLogout').addEventListener('click', async () => {
        try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch { /* ignora */ }
        try { localStorage.removeItem('usuario'); } catch { /* ignora */ }
        window.location.href = '/';
    });
    const [de, ate] = periodo('mes');
    $('cbDe').value = de; $('cbAte').value = ate;
    document.querySelectorAll('[data-per]').forEach((b) => b.addEventListener('click', () => {
        const [d1, d2] = periodo(b.dataset.per); $('cbDe').value = d1; $('cbAte').value = d2; carregar();
    }));
    $('cbDe').addEventListener('change', carregar);
    $('cbAte').addEventListener('change', carregar);
    $('cbTipo').addEventListener('change', desenhar);
    $('cbLocal').addEventListener('change', desenhar);
    $('cbBusca').addEventListener('input', desenhar);
    $('cbCsv').addEventListener('click', baixarCsv);
    document.querySelectorAll('[data-novo]').forEach((b) => b.addEventListener('click', () => abrirNovo(b.dataset.novo)));
    ['tqFechar', 'tqCancelar'].forEach((id) => $(id).addEventListener('click', fecharNovo));
    $('tqModal').addEventListener('click', (e) => { if (e.target === $('tqModal')) fecharNovo(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('tqModal').hidden) fecharNovo(); });
    ['tqLocal', 'tqTipo', 'tqLitros', 'tqData', 'tqVl', 'tqTot'].forEach((id) => $(id).addEventListener('input', atualizarPrevia));
    $('tqGravar').addEventListener('click', gravarNovo);
    $('tqLitros').addEventListener('keydown', (e) => { if (e.key === 'Enter') gravarNovo(); });
    $('cbTabela').addEventListener('click', (e) => { const b = e.target.closest('[data-excluir]'); if (b) excluirMov(Number(b.dataset.excluir)); });
    document.querySelectorAll('.cb-barra .aba').forEach((b) => b.addEventListener('click', () => {
        st.aba = b.dataset.aba; try { localStorage.setItem('cb_aba', st.aba); } catch { /* ignora */ }
        desenhar();
    }));
    carregar();
})();
