// ============================================================
// 📋 MENSALIDADES: tabela de preços e orçamento — V.2612021400
// O cálculo é sempre feito no servidor (/api/mensalidades/calcular). Quem pode alterar a tabela
// vê o orçamento e a comparação com a tabela que está editando (prévia), antes de gravar.
// ============================================================
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const brl = (v) => (v === null || v === undefined ? '—' : 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const numBR = (v) => (v === null || v === undefined ? '' : String(v).replace('.', ','));
const fmtData = (s) => (s ? s.slice(8, 10) + '/' + s.slice(5, 7) + '/' + s.slice(0, 4) : '');

async function api(url, corpo, metodo) {
    const op = { credentials: 'include' };
    if (corpo !== undefined) { op.method = metodo || 'POST'; op.headers = { 'Content-Type': 'application/json' }; op.body = JSON.stringify(corpo); }
    const r = await fetch(url, op);
    if (r.status === 401) { window.location.href = '/'; throw new Error('sessão expirada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
    return d;
}

const st = { info: null, cfg: null, ed: null, editando: false, timer: null, seq: 0, ultimo: null, pbCod: null, clienteCod: null, cmpCarregado: false };

// ---------- abas
function abrirAba(a) {
    document.querySelectorAll('.aba').forEach((b) => b.classList.toggle('active', b.dataset.aba === a));
    ['orc', 'tab', 'cmp', 'hist'].forEach((k) => { $('aba' + k[0].toUpperCase() + k.slice(1)).hidden = k !== a; });
    if (a === 'cmp') carregarComparar();
    if (a === 'hist') carregarHistorico();
    try { localStorage.setItem('ms_aba', a); } catch { /* sem armazenamento */ }
}

// ---------- tabela vigente
async function carregarTabela() {
    const d = await api('/api/mensalidades/tabela');
    st.info = d;
    st.cfg = d.config;
    st.ed = JSON.parse(JSON.stringify(d.config));
    st.editando = false;
    const av = [];
    if (!d.tabelas_criadas) av.push('<div class="ms-aviso">⚠️ As tabelas de mensalidades ainda não foram criadas no banco. Dá para calcular e copiar o texto com a <b>tabela de exemplo</b>, mas não dá para gravar a tabela nem guardar orçamentos.</div>');
    else if (d.exemplo) av.push('<div class="ms-aviso">⚠️ Ainda não há tabela de preços gravada: os cálculos usam a <b>tabela de exemplo</b>. Ajuste os valores na aba <b>📋 Tabela de preços</b> e grave a primeira versão.</div>');
    $('msAviso').innerHTML = av.join('');
    preencherSelects();
    desenharEditor();
    desenharVersoes();
}

function preencherSelects() {
    const c = st.editando ? st.ed : st.cfg;
    const manter = (id, html) => { const v = $(id).value; $(id).innerHTML = html; if ([...$(id).options].some((o) => o.value === v)) $(id).value = v; };
    manter('oTipo', '<option value="">— escolha —</option>' + st.info.tipos.map((t) => `<option>${t}</option>`).join(''));
    $('oCabDica').textContent = c.cabinada ? `(acima de ${c.cabinada.acima_de} pés: ${c.cabinada.tipo === 'pct' ? '+' + numBR(c.cabinada.valor) + '%' : '+' + brl(c.cabinada.valor)})` : '';
    manter('oPlano', c.planos.map((p) => `<option value="${p.chave}">${esc(p.nome)}</option>`).join(''));
    manter('oLocal', c.locais.map((l) => `<option value="${l.chave}">${esc(l.nome)}</option>`).join(''));
    manter('oPag', c.pagamentos.map((p) => `<option value="${p.chave}">${esc(p.nome)}${p.desconto ? ` (−${numBR(p.desconto)}%)` : ''}</option>`).join(''));
    const marcados = new Set([...document.querySelectorAll('#oAdds input:checked')].map((i) => i.value));
    $('oAdds').innerHTML = c.adicionais.map((a) => `<label><input type="checkbox" value="${esc(a.chave)}" ${marcados.has(a.chave) ? 'checked' : ''}> ${esc(a.nome)} <small class="ms-dica">(${a.tipo === 'pct' ? '+' + numBR(a.valor) + '%' : '+' + brl(a.valor)})</small></label>`).join('') || '<span class="ms-dica">Nenhum acréscimo na tabela.</span>';
}

// ---------- 🧮 orçamento
function entrada() {
    return {
        pb: st.pbCod, cliente_cod: st.clienteCod, cliente_nome: $('oCliente').value.trim(), nome_embarcacao: $('oNomeEmb').value.trim(),
        tipo: $('oTipo').value, cabinada: $('oCabinada').checked, pes: $('oPes').value.trim(), cotistas: $('oCotistas').value.trim() || '1',
        plano: $('oPlano').value, local: $('oLocal').value, pagamento: $('oPag').value,
        adicionais: [...document.querySelectorAll('#oAdds input:checked')].map((i) => i.value), obs: $('oObs').value.trim(),
    };
}
function agendarCalculo() { clearTimeout(st.timer); st.timer = setTimeout(calcularAgora, 250); }
async function calcularAgora() {
    const e = entrada(), meu = ++st.seq;
    st.ultimo = null; $('oCopiar').disabled = true; $('oGravar').disabled = true; $('oMsg').textContent = '';
    if (!e.tipo || !e.pes) { $('oResultado').innerHTML = 'Preencha tipo e tamanho.'; $('oTexto').value = ''; return; }
    try {
        const corpo = { entrada: e };
        if (st.editando) corpo.config = st.ed;
        const d = await api('/api/mensalidades/calcular', corpo);
        if (meu !== st.seq) return;
        st.ultimo = d;
        const r = d.resultado;
        $('oResultado').innerHTML = `
            ${d.previa ? '<div class="ms-aviso info">👁️ Prévia com a tabela que você está editando (ainda não gravada).</div>' : ''}
            <table class="ms-passos"><tbody>${r.passos.map((p) => `<tr><td>${esc(p.rot)}<small>${esc(p.det)}</small></td><td class="v">${p.soma && p.valor > 0 ? '+ ' : ''}${brl(p.valor)}</td></tr>`).join('')}</tbody></table>
            <div class="ms-total"><span>Mensalidade${r.desconto ? ` (${esc(r.pagamento_nome.toLowerCase())})` : ''}</span><b>${brl(r.valor_mensal)}</b></div>
            ${r.desconto ? `<div class="ms-sub"><span>Sem desconto</span><span>${brl(r.valor_sem_desconto)}</span></div><div class="ms-sub"><span>Total do período (${r.meses} meses)</span><span>${brl(r.total_periodo)}</span></div>` : ''}
            ${r.cotistas > 1 ? `<div class="ms-sub"><span>Por cotista (${r.cotistas})</span><span>${brl(r.por_cotista)}</span></div>` : ''}
            ${r.taxa_saida ? `<div class="ms-sub"><span>Cada saída</span><span>${brl(r.taxa_saida)}</span></div>` : ''}
            ${st.atualPb !== undefined && st.atualPb !== null && st.pbCod ? `<div class="ms-sub"><span>Paga hoje (contratos ativos)</span><span>${brl(st.atualPb)}</span></div>` : ''}
            ${st.reajPb && st.pbCod ? `<div class="ms-sub"><span>Paga hoje + reajuste padrão (${numBR(st.reajPb.pct)}%)</span><span>${brl(st.reajPb.novo)}</span></div>` : ''}`;
        $('oTexto').value = d.texto;
        $('oCopiar').disabled = false;
        $('oGravar').disabled = !st.info.pode_gravar || !st.info.tabelas_criadas || st.info.exemplo || d.previa;
        $('oGravar').title = d.previa ? 'Grave a tabela antes de guardar orçamentos com ela' : st.info.exemplo ? 'Grave primeiro a tabela de preços' : '';
    } catch (err) {
        if (meu !== st.seq) return;
        $('oResultado').innerHTML = `<span class="erro">${esc(err.message)}</span>`; $('oTexto').value = '';
    }
}
async function puxarEmbarcacao() {
    const pb = Number($('oPb').value.trim());
    if (!pb) { $('oPbInfo').innerHTML = '<span class="erro">Digite o número da embarcação.</span>'; return; }
    $('oPbInfo').textContent = 'Buscando…';
    try {
        const d = await api('/api/mensalidades/embarcacao/' + pb);
        st.pbCod = d.pb; st.clienteCod = d.dono_cod; st.atualPb = d.atual; st.reajPb = d.reajuste;
        $('oCliente').value = d.dono || '';
        $('oNomeEmb').value = d.nome || '';
        $('oTipo').value = d.tipo;
        $('oPes').value = d.pes ? numBR(d.pes) : '';
        $('oCotistas').value = d.cotistas;
        $('oPlano').value = d.plano; $('oLocal').value = d.local;
        $('oPbInfo').innerHTML = `🚤 <b>${d.pb}</b> ${esc(d.nome || '')} · ${esc(d.plano_cadastro || 'sem plano')} · ${d.cotistas} cotista(s)` +
            (d.atual !== null ? ` · paga hoje <b>${brl(d.atual)}</b>` : '') +
            (d.reajuste ? ` · com o reajuste padrão (${numBR(d.reajuste.pct)}%): <b>${brl(d.reajuste.novo)}</b>` : '') +
            (d.pes ? '' : ' · <span class="erro">sem o tamanho em pés no cadastro: digite aqui</span>');
        if (!d.pes) $('oPes').focus();
        agendarCalculo();
    } catch (err) { $('oPbInfo').innerHTML = `<span class="erro">${esc(err.message)}</span>`; }
}
async function copiarTexto() {
    const t = $('oTexto').value;
    try { await navigator.clipboard.writeText(t); }
    catch { $('oTexto').select(); document.execCommand('copy'); }
    $('oMsg').className = 'ms-msg ok'; $('oMsg').textContent = '✅ Texto copiado: cole no WhatsApp';
}
async function gravarOrcamento() {
    const b = $('oGravar'); b.disabled = true;
    try {
        const d = await api('/api/mensalidades/orcamentos', { entrada: entrada() });
        $('oMsg').className = 'ms-msg ok'; $('oMsg').textContent = `✅ Orçamento nº ${d.id} guardado.`;
    } catch (err) { b.disabled = false; $('oMsg').className = 'ms-msg erro'; $('oMsg').textContent = '❌ ' + err.message; }
}

// ---------- 📋 editor da tabela
const inp = (attrs, v, cls = 'campo num') => `<input class="${cls}" ${attrs} value="${esc(numBR(v))}" inputmode="decimal" ${st.info.pode_tabela ? '' : 'disabled'}>`;
const txt = (attrs, v, max = 60) => `<input class="campo" ${attrs} value="${esc(v ?? '')}" maxlength="${max}" ${st.info.pode_tabela ? '' : 'disabled'}>`;
function desenharEditor() {
    const c = st.ed, pode = st.info.pode_tabela;
    const t = st.info.tabela;
    $('tCab').innerHTML = (t ? `Tabela vigente: versão <b>${t.id}</b>, desde <b>${fmtData(t.vigencia)}</b>${t.obs ? ' · ' + esc(t.obs) : ''} (gravada por ${esc(t.criado_por || '?')} em ${esc(t.criado_em)}).`
        : 'Mostrando a <b>tabela de exemplo</b> (nenhuma versão gravada).') +
        (pode ? ' Ao mudar um valor, o orçamento e a comparação já mostram a prévia. Nada muda até você <b>gravar uma nova versão</b>.' : ' Seu usuário só pode consultar a tabela.');
    $('tFaixas').innerHTML = `<table class="ms-ed"><thead><tr><th>Até (pés)</th><th>R$ por pé</th><th></th></tr></thead><tbody>${c.faixas.map((f, i) => {
        const ult = i === c.faixas.length - 1;
        return `<tr><td>${ult ? '<span class="ms-dica">acima disso</span>' : inp(`data-f="${i}" data-k="ate"`, f.ate)}</td><td>${inp(`data-f="${i}" data-k="valor_pe"`, f.valor_pe)}</td>
            <td>${pode && c.faixas.length > 1 ? `<button class="x" data-del-faixa="${i}" title="Tirar faixa">✕</button>` : ''}</td></tr>`;
    }).join('')}</tbody></table>`;
    const vpt = c.valor_pe_tipo || {};
    $('tMinimos').innerHTML = `<table class="ms-ed"><thead><tr><th>Tipo</th><th>Mínimo R$</th><th>R$ por pé próprio</th></tr></thead><tbody>${st.info.tipos.map((tp) =>
        `<tr><td>${tp}</td><td>${inp(`data-min="${tp}"`, c.minimos[tp])}</td><td>${inp(`data-vpt="${tp}"`, vpt[tp] ?? '')}</td></tr>`).join('')}</tbody></table>`;
    const cb = c.cabinada || { acima_de: 26, tipo: 'pct', valor: 0 };
    $('tCabinada').innerHTML = `<table class="ms-ed"><tbody><tr><td><b>Cabinada</b> acima de</td><td>${inp('data-cb="acima_de"', cb.acima_de)}</td><td>pés:</td>
        <td><select class="campo" data-cb="tipo" ${pode ? '' : 'disabled'}><option value="pct" ${cb.tipo === 'pct' ? 'selected' : ''}>% sobre o valor</option><option value="fixo" ${cb.tipo === 'fixo' ? 'selected' : ''}>R$ fixo</option></select></td>
        <td>${inp('data-cb="valor"', cb.valor)}</td></tr></tbody></table>`;
    $('tPlanos').innerHTML = `<table class="ms-ed"><thead><tr><th>Plano</th><th>% do valor base</th><th>R$ por saída</th><th>O que inclui (vai no orçamento)</th></tr></thead><tbody>${c.planos.map((p, i) =>
        `<tr><td>${txt(`data-p="${i}" data-k="nome"`, p.nome)}</td><td>${inp(`data-p="${i}" data-k="pct"`, p.pct)}</td><td>${inp(`data-p="${i}" data-k="taxa_saida"`, p.taxa_saida)}</td><td>${txt(`data-p="${i}" data-k="inclui"`, p.inclui, 300)}</td></tr>`).join('')}</tbody></table>`;
    $('tLocais').innerHTML = `<table class="ms-ed"><thead><tr><th>Local</th><th>Fator (1 = igual)</th></tr></thead><tbody>${c.locais.map((l, i) =>
        `<tr><td>${txt(`data-l="${i}" data-k="nome"`, l.nome, 40)}</td><td>${inp(`data-l="${i}" data-k="fator"`, l.fator)}</td></tr>`).join('')}</tbody></table>`;
    $('tPag').innerHTML = `<table class="ms-ed"><tbody><tr><td>R$ por cotista a partir do 2º</td><td>${inp('data-g="cotista_adicional"', c.cotista_adicional)}</td></tr>
        ${c.pagamentos.map((p, i) => `<tr><td>${esc(p.nome)} · desconto %</td><td>${inp(`data-pg="${i}" data-k="desconto"`, p.desconto)}</td></tr>`).join('')}</tbody></table>`;
    $('tAdds').innerHTML = `<table class="ms-ed"><thead><tr><th>Acréscimo</th><th>Tipo</th><th>Valor</th><th></th></tr></thead><tbody>${c.adicionais.map((a, i) =>
        `<tr><td>${txt(`data-a="${i}" data-k="nome"`, a.nome)}</td>
            <td><select class="campo" data-a="${i}" data-k="tipo" ${pode ? '' : 'disabled'}><option value="pct" ${a.tipo === 'pct' ? 'selected' : ''}>% sobre o valor</option><option value="fixo" ${a.tipo === 'fixo' ? 'selected' : ''}>R$ fixo</option></select></td>
            <td>${inp(`data-a="${i}" data-k="valor"`, a.valor)}</td><td>${pode ? `<button class="x" data-del-add="${i}" title="Tirar">✕</button>` : ''}</td></tr>`).join('') || '<tr><td class="ms-dica">Nenhum.</td></tr>'}</tbody></table>`;
    const rj = c.reajuste || [];
    $('tReaj').innerHTML = `<table class="ms-ed"><thead><tr><th>Mensalidade atual</th><th>Abaixo de (R$)</th><th>Reajuste %</th><th></th></tr></thead><tbody>${rj.map((f, i) => {
        const ult = i === rj.length - 1, de = i ? rj[i - 1].ate : 0;
        return `<tr><td class="ms-dica">${ult ? `a partir de ${brl(de)}` : `de ${brl(de)}`}</td><td>${ult ? '<span class="ms-dica">—</span>' : inp(`data-rj="${i}" data-k="ate"`, f.ate)}</td>
            <td>${inp(`data-rj="${i}" data-k="pct"`, f.pct)}</td><td>${pode && rj.length > 1 ? `<button class="x" data-del-reaj="${i}" title="Tirar faixa">✕</button>` : ''}</td></tr>`;
    }).join('')}</tbody></table>`;
    $('tGeral').innerHTML = `<table class="ms-ed"><tbody>
        <tr><td>Nome da empresa no orçamento</td><td>${txt('data-g="empresa"', c.empresa)}</td></tr>
        <tr><td>Validade do orçamento (dias)</td><td>${inp('data-g="validade_dias"', c.validade_dias)}</td></tr>
        <tr><td>Arredondar a mensalidade para reais inteiros</td><td><input type="checkbox" data-g="arredondar" ${c.arredondar ? 'checked' : ''} ${pode ? '' : 'disabled'}></td></tr></tbody></table>`;
    ['tAddFaixa', 'tAddAdd', 'tAddReaj', 'tGravar'].forEach((id) => { $(id).hidden = !pode; });
    $('tVig').disabled = !pode; $('tObs').disabled = !pode;
    if (!$('tVig').value) $('tVig').value = st.info.hoje;
}
function lerEditor(ev) {
    const el = ev.target, c = st.ed, k = el.dataset.k;
    const n = (v) => { const x = Number(String(v).trim().replace(',', '.')); return Number.isFinite(x) ? x : v; };
    if (el.dataset.f !== undefined) c.faixas[+el.dataset.f][k] = n(el.value);
    else if (el.dataset.min !== undefined) c.minimos[el.dataset.min] = n(el.value);
    else if (el.dataset.vpt !== undefined) { c.valor_pe_tipo = c.valor_pe_tipo || {}; if (el.value.trim() === '') delete c.valor_pe_tipo[el.dataset.vpt]; else c.valor_pe_tipo[el.dataset.vpt] = n(el.value); }
    else if (el.dataset.cb !== undefined) { c.cabinada = c.cabinada || { acima_de: 26, tipo: 'pct', valor: 0 }; c.cabinada[el.dataset.cb] = el.dataset.cb === 'tipo' ? el.value : n(el.value); }
    else if (el.dataset.p !== undefined) c.planos[+el.dataset.p][k] = ['pct', 'taxa_saida'].includes(k) ? n(el.value) : el.value;
    else if (el.dataset.l !== undefined) c.locais[+el.dataset.l][k] = k === 'fator' ? n(el.value) : el.value;
    else if (el.dataset.pg !== undefined) c.pagamentos[+el.dataset.pg][k] = n(el.value);
    else if (el.dataset.a !== undefined) c.adicionais[+el.dataset.a][k] = k === 'valor' ? n(el.value) : el.value;
    else if (el.dataset.rj !== undefined) c.reajuste[+el.dataset.rj][k] = n(el.value);
    else if (el.dataset.g !== undefined) c[el.dataset.g] = el.type === 'checkbox' ? el.checked : (el.dataset.g === 'empresa' ? el.value : n(el.value));
    else return;
    mudouEditor();
}
function mudouEditor() {
    st.editando = true;
    $('tMsg').className = 'ms-msg'; $('tMsg').textContent = 'Alterações não gravadas.';
    preencherSelects();
    agendarCalculo();
    st.cmpCarregado = false;
}
async function gravarTabela() {
    if (!window.confirm(`Gravar esta tabela como nova versão, valendo a partir de ${fmtData($('tVig').value)}?\n\nOs orçamentos passam a usar estes valores a partir dessa data. Os contratos atuais não mudam.`)) return;
    const b = $('tGravar'); b.disabled = true;
    try {
        const d = await api('/api/mensalidades/tabela', { vigencia: $('tVig').value, obs: $('tObs').value.trim(), config: st.ed });
        $('tObs').value = '';
        await carregarTabela();
        $('tMsg').className = 'ms-msg ok'; $('tMsg').textContent = `✅ Versão ${d.id} gravada.`;
        agendarCalculo(); st.cmpCarregado = false;
    } catch (err) { $('tMsg').className = 'ms-msg erro'; $('tMsg').textContent = '❌ ' + err.message; }
    finally { b.disabled = false; }
}
function desenharVersoes() {
    const v = st.info.versoes || [];
    $('tVersoes').innerHTML = v.length ? `<table class="ms-lista"><thead><tr><th>Versão</th><th>Vale a partir de</th><th>Observação</th><th>Gravada por</th><th></th></tr></thead><tbody>${v.map((x) =>
        `<tr><td>${x.id}${st.info.tabela?.id === x.id ? ' <b>(vigente)</b>' : ''}</td><td>${fmtData(x.vigencia)}</td><td>${esc(x.obs || '')}</td><td>${esc(x.criado_por || '')}<small>${esc(x.criado_em)}</small></td>
        <td>${st.info.pode_tabela ? `<button class="btn btn-sec ms-mini" data-carregar="${x.id}">Abrir no editor</button>` : ''}</td></tr>`).join('')}</tbody></table>` : 'Nenhuma versão gravada ainda.';
}
async function carregarVersao(id) {
    try {
        const d = await api('/api/mensalidades/tabela/' + id);
        st.ed = d.config; desenharEditor(); mudouEditor();
        $('tMsg').textContent = `Versão ${id} aberta no editor (grave para criar uma nova versão com ela).`;
    } catch (err) { $('tMsg').className = 'ms-msg erro'; $('tMsg').textContent = '❌ ' + err.message; }
}

// ---------- 📊 comparar com os contratos
async function carregarComparar() {
    if (st.cmpCarregado) return;
    st.cmpCarregado = true;
    $('cResumo').textContent = 'Calculando…'; $('cTabela').innerHTML = '';
    try {
        const d = st.editando ? await api('/api/mensalidades/comparar', { config: st.ed }) : await api('/api/mensalidades/comparar');
        const com = d.com.filter((x) => x.atual !== null && x.atual > 0 && x.tabela !== null).sort((a, b) => b.dif - a.dif);
        const somaA = com.reduce((s, x) => s + x.atual, 0), somaT = com.reduce((s, x) => s + x.tabela, 0);
        const sobe = com.filter((x) => x.dif > 0).length, desce = com.filter((x) => x.dif < 0).length;
        const todos = [...d.com, ...d.sem].filter((x) => x.atual > 0 && x.reajustado);
        const rjA = todos.reduce((s, x) => s + x.atual, 0), rjN = todos.reduce((s, x) => s + x.reajustado, 0);
        $('cResumo').innerHTML = `${d.previa ? '<div class="ms-aviso info">👁️ Prévia com a tabela que você está editando.</div>' : d.exemplo ? '<div class="ms-aviso">Usando a tabela de exemplo.</div>' : ''}
            <div class="ms-kpis">
                <div class="ms-kpi"><small>Comparadas</small><b>${com.length}</b></div>
                <div class="ms-kpi"><small>Pagam hoje (soma)</small><b>${brl(somaA)}</b></div>
                <div class="ms-kpi"><small>Pela tabela (soma)</small><b>${brl(somaT)}</b></div>
                <div class="ms-kpi"><small>Diferença</small><b class="${somaT - somaA > 0 ? 'mais' : 'menos'}">${somaT - somaA > 0 ? '+' : ''}${brl(somaT - somaA)}</b></div>
                <div class="ms-kpi"><small>Subiriam / desceriam</small><b>${sobe} / ${desce}</b></div>
            </div>
            <div class="ms-kpis">
                <div class="ms-kpi"><small>Reajuste padrão: contratos</small><b>${todos.length}</b></div>
                <div class="ms-kpi"><small>Hoje (soma)</small><b>${brl(rjA)}</b></div>
                <div class="ms-kpi"><small>Com o reajuste (soma)</small><b>${brl(rjN)}</b></div>
                <div class="ms-kpi"><small>Aumento da receita</small><b class="mais">+${brl(rjN - rjA)} (${rjA ? numBR((100 * (rjN / rjA - 1)).toFixed(1)) : 0}%)</b></div>
            </div>
            <p>Só entram as embarcações ativas com o <b>tamanho em pés</b> no cadastro e mensalidade nos contratos ativos. O cálculo usa o plano do cadastro, pagamento mensal e sem acréscimos.
            <b>${d.sem.length}</b> embarcações ativas estão <b>sem os pés</b> (lista no fim) e ${d.com.length - com.length} têm pés mas nenhuma mensalidade nos contratos.</p>`;
        const linha = (x) => `<tr class="clic" data-abrir-pb="${x.pb}" title="Abrir a embarcação ${x.pb}"><td class="n"><b>${x.pb}</b></td><td>${esc(x.nome || '')}<small>${esc(x.dono || '')}</small></td><td>${esc(x.tipo)}</td>
            <td class="n">${x.pes ?? ''}</td><td>${esc(x.plano_cadastro || '')}</td><td class="n">${x.cotistas}</td><td class="n">${brl(x.atual)}</td>
            <td class="n">${x.reajustado ? `${brl(x.reajustado)}<small>+${numBR(x.reajuste_pct)}%</small>` : ''}</td>
            ${x.pes !== undefined ? `<td class="n">${brl(x.tabela)}</td><td class="n ${x.dif > 0 ? 'mais' : x.dif < 0 ? 'menos' : ''}">${x.dif === null ? '' : (x.dif > 0 ? '+' : '') + brl(x.dif)}</td>` : '<td></td><td></td>'}</tr>`;
        $('cTabela').innerHTML = `<table class="ms-lista"><thead><tr><th class="n">Nº</th><th>Embarcação</th><th>Tipo</th><th class="n">Pés</th><th>Plano</th><th class="n">Cotistas</th><th class="n">Paga hoje</th><th class="n">Com reajuste</th><th class="n">Pela tabela</th><th class="n">Diferença</th></tr></thead>
            <tbody>${com.map(linha).join('') || '<tr><td colspan="10">Nenhuma embarcação com pés e mensalidade.</td></tr>'}</tbody></table>
            <h3 class="ms-h3-texto">Sem o tamanho em pés no cadastro (${d.sem.length}) <span class="ms-dica">· clique para abrir e preencher em ✏️ Atualizar cadastro</span></h3>
            <table class="ms-lista"><thead><tr><th class="n">Nº</th><th>Embarcação</th><th>Tipo</th><th class="n">Pés</th><th>Plano</th><th class="n">Cotistas</th><th class="n">Paga hoje</th><th class="n">Com reajuste</th><th></th><th></th></tr></thead>
            <tbody>${d.sem.map(linha).join('')}</tbody></table>`;
    } catch (err) { st.cmpCarregado = false; $('cResumo').innerHTML = `<span class="erro">❌ ${esc(err.message)}</span>`; }
}

// ---------- 🗂️ orçamentos feitos
async function carregarHistorico() {
    $('hLista').textContent = 'Carregando…';
    try {
        const d = await api('/api/mensalidades/orcamentos');
        if (d.tabelas_criadas === false) { $('hLista').textContent = 'As tabelas de mensalidades ainda não foram criadas no banco.'; return; }
        $('hLista').innerHTML = d.orcamentos.length ? `<table class="ms-lista"><thead><tr><th class="n">Nº</th><th>Quando</th><th>Cliente</th><th>Embarcação</th><th>Plano</th><th class="n">Mensalidade</th><th>Por</th></tr></thead><tbody>${d.orcamentos.map((o) =>
            `<tr class="clic" data-hist="${o.id}"><td class="n">${o.id}</td><td>${esc(o.quando)}</td><td>${esc(o.cliente_nome || '')}</td>
                <td>${o.num_pb ? `<b>${o.num_pb}</b> ` : ''}${esc(o.resultado?.tipo || '')} ${o.resultado?.pes ? o.resultado.pes + ' pés' : ''}</td>
                <td>${esc(o.resultado?.plano_nome || '')} · ${esc(o.resultado?.local_nome || '')}</td><td class="n">${brl(o.valor_mensal)}</td><td>${esc(o.criado_por || '')}</td></tr>
             <tr data-hist-texto="${o.id}" hidden><td colspan="7"><div class="ms-hist-texto">${esc(o.texto || '')}</div>
                <button class="btn btn-sec ms-mini" data-hist-copiar="${o.id}">📋 Copiar texto</button></td></tr>`).join('')}</tbody></table>` : 'Nenhum orçamento guardado ainda.';
        st.hist = d.orcamentos;
    } catch (err) { $('hLista').innerHTML = `<span class="erro">❌ ${esc(err.message)}</span>`; }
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

    // orçamento
    $('abaOrc').addEventListener('input', (ev) => { if (ev.target.id === 'oPb') return; agendarCalculo(); });
    $('abaOrc').addEventListener('change', (ev) => { if (ev.target.id === 'oPb') return; agendarCalculo(); });
    $('oPuxar').addEventListener('click', puxarEmbarcacao);
    $('oPb').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); puxarEmbarcacao(); } });
    $('oPb').addEventListener('input', () => { if (!$('oPb').value.trim()) { st.pbCod = null; st.clienteCod = null; st.atualPb = null; st.reajPb = null; $('oPbInfo').textContent = ''; } });
    $('oCopiar').addEventListener('click', copiarTexto);
    $('oGravar').addEventListener('click', gravarOrcamento);

    // tabela
    $('abaTab').addEventListener('input', (ev) => { if (ev.target.closest('#tVig, #tObs')) return; lerEditor(ev); });
    $('abaTab').addEventListener('change', (ev) => { if (ev.target.tagName === 'SELECT' || ev.target.type === 'checkbox') lerEditor(ev); });
    $('abaTab').addEventListener('click', (ev) => {
        const df = ev.target.closest('[data-del-faixa]'); if (df) { st.ed.faixas.splice(+df.dataset.delFaixa, 1); st.ed.faixas[st.ed.faixas.length - 1].ate = null; desenharEditor(); mudouEditor(); return; }
        const dr = ev.target.closest('[data-del-reaj]'); if (dr) { st.ed.reajuste.splice(+dr.dataset.delReaj, 1); st.ed.reajuste[st.ed.reajuste.length - 1].ate = null; desenharEditor(); mudouEditor(); return; }
        const da = ev.target.closest('[data-del-add]'); if (da) { st.ed.adicionais.splice(+da.dataset.delAdd, 1); desenharEditor(); mudouEditor(); return; }
        const cv = ev.target.closest('[data-carregar]'); if (cv) { carregarVersao(+cv.dataset.carregar); return; }
    });
    $('tAddFaixa').addEventListener('click', () => {
        const f = st.ed.faixas, ult = f[f.length - 1], ant = f.length > 1 ? f[f.length - 2].ate : 0;
        f.splice(f.length - 1, 0, { ate: (Number(ant) || 0) + 4, valor_pe: ult.valor_pe });
        desenharEditor(); mudouEditor();
    });
    $('tAddAdd').addEventListener('click', () => { st.ed.adicionais.push({ chave: '', nome: 'Novo acréscimo', tipo: 'fixo', valor: 0 }); desenharEditor(); mudouEditor(); });
    $('tAddReaj').addEventListener('click', () => {
        const f = st.ed.reajuste || (st.ed.reajuste = [{ ate: null, pct: 15 }]), ult = f[f.length - 1], ant = f.length > 1 ? f[f.length - 2].ate : 0;
        f.splice(f.length - 1, 0, { ate: (Number(ant) || 0) + 200, pct: ult.pct });
        desenharEditor(); mudouEditor();
    });
    $('tGravar').addEventListener('click', gravarTabela);

    // comparar e histórico
    $('cTabela').addEventListener('click', (ev) => { const tr = ev.target.closest('[data-abrir-pb]'); if (tr) window.open('/embarcacoes.html?pb=' + tr.dataset.abrirPb, '_blank'); });
    $('hLista').addEventListener('click', async (ev) => {
        const cp = ev.target.closest('[data-hist-copiar]');
        if (cp) { const o = st.hist.find((x) => x.id === +cp.dataset.histCopiar); try { await navigator.clipboard.writeText(o.texto); cp.textContent = '✅ Copiado'; } catch { /* ignora */ } return; }
        const tr = ev.target.closest('[data-hist]'); if (tr) { const t = document.querySelector(`[data-hist-texto="${tr.dataset.hist}"]`); t.hidden = !t.hidden; }
    });

    try { await carregarTabela(); }
    catch (err) { $('msAviso').innerHTML = `<div class="ms-aviso">❌ ${esc(err.message)}</div>`; return; }
    // Dentro do Operacional (?embed=op) ou sem o menu administrativo: só Orçamento e Orçamentos feitos (V.2612021700)
    const soOrcamento = document.body.classList.contains('ms-embed') || !st.info.pode_admin;
    if (soOrcamento) document.querySelectorAll('[data-so-admin]').forEach((b) => b.remove());
    let aba = 'orc'; try { aba = localStorage.getItem('ms_aba') || 'orc'; } catch { /* sem armazenamento */ }
    abrirAba((soOrcamento ? ['orc', 'hist'] : ['orc', 'tab', 'cmp', 'hist']).includes(aba) ? aba : 'orc');
});
