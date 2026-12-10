// ============================================================
// PAINEL DE SAÍDAS PENDENTES (hoje + amanhã até 12h)
// V.2611291100 — somente consulta, atualiza a cada minuto
// ============================================================

const ATUALIZAR_MS = 60 * 1000;
const MIN_EM_BREVE = 30; // faltando até isso para o horário = "em breve"

const st = { saidas: [], difRelogio: 0 }; // difRelogio = hora do servidor - hora deste computador
// V.2612031330: a saída pode estar na aba Pendentes (st.saidas) ou só na aba Futuras (fut.lista)
const acharSaida = (id) => st.saidas.find((x) => x.id === id) || fut.lista.find((x) => x.id === id);
const mudarSaida = (id, campos) => [st.saidas, fut.lista].forEach((l) => l.filter((x) => x.id === id).forEach((x) => Object.assign(x, campos)));

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// Datas chegam como hora local sem fuso ("2026-11-29T11:00:00"): tratar como hora local deste navegador
const paraData = (s) => (s ? new Date(s) : null);
const hhmm = (d) => (d ? String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : '--:--');
const agora = () => new Date(Date.now() + st.difRelogio);
const nomeCurto = (s) => {
    const p = String(s || '').trim().split(/\s+/);
    return p.length <= 2 ? p.join(' ') : p[0] + ' ' + p[p.length - 1];
};
const tituloCase = (s) => String(s || '').toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
const dataLonga = (d) => d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });

function situacao(s) {
    const min = (paraData(s.agendamento) - agora()) / 60000;
    if (min < 0) return { cls: 'atrasada', tag: `<span class="sd-tag atraso">⏰ Atrasada ${formatarAtraso(-min)}</span>` };
    if (min <= MIN_EM_BREVE) return { cls: 'breve', tag: `<span class="sd-tag breve">⏳ Em ${Math.max(1, Math.round(min))} min</span>` };
    return { cls: '', tag: '' };
}
function formatarAtraso(min) {
    if (min < 60) return Math.round(min) + ' min';
    const h = Math.floor(min / 60), m = Math.round(min % 60);
    return h + 'h' + (m ? String(m).padStart(2, '0') : '');
}

// OS de abastecimento abertas da embarcação (V.2612011800)
// V.2612091900: "completar tanque" não tem litros até a conclusão
const litrosAbast = (a, ok) => (ok && a.litros_reais ? `${esc(a.litros_reais)} L${a.completar ? ' <small>tanque</small>' : ` <small>de ${esc(a.litros || '?')}</small>`}`
    : a.completar ? 'Completar <small>tanque</small>' : `${esc(a.litros || '?')} L`);
function abastecimentoHtml(s) {
    const ab = Array.isArray(s.abastecimentos) ? s.abastecimentos : [];
    if (!ab.length) return '';
    const h = agora();
    const hojeTxt = `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, '0')}-${String(h.getDate()).padStart(2, '0')}`;
    return ab.map((a) => {
        const dia = String(a.quando || '').slice(0, 10);
        const quando = dia && dia !== hojeTxt ? ` <small>${dia.slice(8, 10)}/${dia.slice(5, 7)}</small>` : '';
        const ok = !!a.concluida_em, canc = ok && a.cancelado;
        const litros = litrosAbast(a, ok);
        const titulo = canc ? `OS ${a.os}: desistência registrada às ${String(a.concluida_em).slice(11, 16)}` : ok ? `OS ${a.os} concluída às ${String(a.concluida_em).slice(11, 16)}` : `OS ${a.os} aberta: clique para concluir ou registrar desistência`;
        return `<button type="button" class="sd-abast ${canc ? 'cancel' : ok ? 'ok' : ''}" data-abast="${a.os}" title="${titulo}">${canc ? '✖' : ok ? '✅' : '⛽'} ${litros}<br><span>${canc ? 'cancelado' : esc(a.tipo || 'Combustível')}</span>${quando}</button>`;
    }).join('');
}

function cartao(s) {
    const sit = situacao(s);
    const quem = s.autorizado || s.titular || '(sem cliente)';
    const titularDiferente = s.titular && s.autorizado && s.titular_cod !== s.autorizado_cod;
    const tipo = [s.tipo && tituloCase(s.tipo), s.pes ? s.pes + ' pés' : '', [s.marca, s.modelo].filter(Boolean).join(' ')].filter(Boolean).join(' · ');
    return `<div class="sd-card ${sit.cls} ${s.check_ok ? 'pronta' : ''}">
        <div class="sd-card-hora">${hhmm(paraData(s.agendamento))}${abastecimentoHtml(s)}</div>
        <div class="sd-card-emb">${esc(String(s.embarcacao || '').trim() || 'Sem nome')}${s.pb ? `<span class="pb">PB ${s.pb}</span>` : ''}<button type="button" class="sd-tag sd-tag-btn sd-tag-cancela" data-cancelar="${s.id}" title="Cancelar esta saída (desistência)">✖ Cancelar</button></div>
        <div class="sd-card-tipo">${esc(tipo)}</div>
        <div class="sd-card-quem">🙋 ${esc(tituloCase(quem))}${titularDiferente ? ` <span class="tit">(titular: ${esc(tituloCase(nomeCurto(s.titular)))})</span>` : ''}${s.celular ? ` <span class="tit">· ${esc(s.celular)}</span>` : ''}</div>
        <div class="sd-card-pe">
            <button type="button" class="sd-tag sd-tag-btn ${s.check_ok ? 'ok' : 'prep'}" data-pronta="${s.id}" data-valor="${s.check_ok ? 0 : 1}" title="${s.check_ok ? 'Clique para voltar para Em preparação' : 'Clique para marcar como PRONTA (check de saída feito)'}">${s.check_ok ? '✅ Pronta' : '🔧 Em preparação'}</button>
            ${sit.tag}
            ${s.cota ? `<span class="sd-tag" title="Grupo / cota">Cota ${esc(s.cota)}</span>` : ''}
            <button type="button" class="sd-tag sd-tag-btn ${s.colaborador ? '' : 'sd-tag-vazio'}" data-colab="${s.id}" title="Escolher o colaborador responsável">👷 ${s.colaborador ? esc(tituloCase(s.colaborador)) : 'escolher'}</button>
            ${s.hoje ? `<button type="button" class="sd-tag sd-tag-btn sd-tag-saiu" data-saiu="${s.id}" title="Registrar que a embarcação SAIU agora (como o comando do robô)">🚤 Confirmar saída</button>` : ''}
        </div>
    </div>`;
}

// Cartão de abastecimento pendente (OS aberta), com ou sem saída — V.2612011930
function cartaoAbast(a) {
    const ab = paraData(a.aberta_em);
    const dias = Math.floor((agora() - ab) / 86400000);
    const quando = dias <= 0 ? 'hoje às ' + hhmm(ab) : dias === 1 ? 'ontem às ' + hhmm(ab) : `há ${dias} dias (${String(a.aberta_em).slice(8, 10)}/${String(a.aberta_em).slice(5, 7)})`;
    const prox = a.proxima_saida ? paraData(a.proxima_saida) : null;
    const hojeD = agora().toDateString();
    const saidaTxt = prox ? `⚓ saída ${prox.toDateString() === hojeD ? 'hoje' : String(a.proxima_saida).slice(8, 10) + '/' + String(a.proxima_saida).slice(5, 7)} às ${hhmm(prox)}` : 'sem saída agendada';
    const ok = !!a.concluida_em, canc = ok && a.cancelado;
    const litros = litrosAbast(a, ok);
    return `<div class="sd-card sd-card-abast ${canc ? 'cancelada' : ok ? 'concluida' : dias > 0 ? 'atrasada' : ''}">
        <div class="sd-card-hora">${canc ? '✖' : ok ? '✅' : '⛽'}<button type="button" class="sd-abast ${canc ? 'cancel' : ok ? 'ok' : ''}" data-abast="${a.os}" title="${canc ? 'Desistência' : ok ? 'Concluído' : 'Clique para concluir ou registrar desistência'}">${litros}<br><span>${canc ? 'cancelado' : esc(a.combustivel || 'Combustível')}</span></button></div>
        <div class="sd-card-emb">${esc(String(a.embarcacao || '').trim() || 'Sem nome')}${a.pb ? `<span class="pb">PB ${a.pb}</span>` : ''}</div>
        <div class="sd-card-tipo">${esc(tituloCase(a.tipo_emb || ''))}${a.obs ? ` · <b>${esc(a.obs)}</b>` : ''}</div>
        <div class="sd-card-quem">${a.quem ? '🙋 ' + esc(tituloCase(a.quem)) : ''}</div>
        <div class="sd-card-pe">
            <span class="sd-tag ${ok ? 'ok' : 'breve'}">OS ${a.os}</span>
            ${canc ? `<span class="sd-tag atraso">✖ desistência às ${String(a.concluida_em).slice(11, 16)}</span>` : ok ? `<span class="sd-tag ok">✔ concluído às ${String(a.concluida_em).slice(11, 16)}</span>` : `<span class="sd-tag">aberta ${quando}</span>`}
            <span class="sd-tag ${prox ? 'ok' : ''}">${saidaTxt}</span>
            ${a.cota ? `<span class="sd-tag">Cota ${esc(a.cota)}</span>` : ''}
        </div>
    </div>`;
}

// ---------- Ocultar/mostrar a seção de abastecimentos (lembrado neste computador) — V.2612012010 ----------
function ocultarAbast() { try { return localStorage.getItem('sd_ocultar_abast') === '1'; } catch { return false; } }
function alternarAbast() {
    try { localStorage.setItem('sd_ocultar_abast', ocultarAbast() ? '0' : '1'); } catch { /* sem armazenamento */ }
    render();
}

// ---------- Pronta / Cancelar saída — V.2612012200 ----------
async function postarSaida(url, corpo) {
    const r = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    if (r.status === 401) { (window.top || window).location.href = '/'; throw new Error('sessão expirada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
    return d;
}
async function marcarPronta(btn) {
    const id = Number(btn.dataset.pronta), pronta = btn.dataset.valor === '1';
    const s = acharSaida(id);
    if (!pronta && !window.confirm(`Voltar "${s?.embarcacao || 'esta saída'}" para EM PREPARAÇÃO?`)) return;
    btn.disabled = true;
    try {
        await postarSaida(`/api/saidas/${id}/pronta`, { pronta });
        mudarSaida(id, { check_ok: pronta });
        render();
        if (fut.carregado) renderFuturas();
        mostrarToast(pronta ? `✅ ${s?.embarcacao || 'Saída'} marcada como PRONTA` : `🔧 ${s?.embarcacao || 'Saída'} voltou para Em preparação`, 4000);
    } catch (e) { btn.disabled = false; mostrarToast('❌ ' + e.message, 8000); }
}
// ---------- 📲 Enviar CONTROLE (grupo SUMMER CONTROLE) — V.2612020300 ----------
async function montarControle() {
    const q = new URLSearchParams({ sem_colab: $('ctSemColab').checked ? 1 : 0, abast: $('ctAbast').checked ? 1 : 0 });
    $('ctAviso').textContent = 'Montando…';
    try {
        const r = await fetch('/api/saidas/controle?' + q, { credentials: 'include' });
        if (r.status === 401) { (window.top || window).location.href = '/'; return; }
        const d = await r.json();
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || 'erro');
        $('ctTexto').value = d.mensagem;
        $('ctGrupo').textContent = d.grupo;
        $('ctAviso').textContent = `${d.saidas} de ${d.total_pendentes} saída(s) pendente(s) na mensagem${d.abastecimentos ? ` · ${d.abastecimentos} abastecimento(s)` : ''}.`;
    } catch (e) { $('ctAviso').innerHTML = `<span class="sd-ab-erro">❌ ${esc(e.message)}</span>`; }
}
function abrirControle() {
    $('modalControle').hidden = false;
    try { ['ctSemColab', 'ctAbast'].forEach((id) => { $(id).checked = localStorage.getItem('sd_' + id) === '1'; }); } catch { /* sem armazenamento */ }
    montarControle();
}
async function copiarControle() {
    const t = $('ctTexto').value;
    try { await navigator.clipboard.writeText(t); $('ctAviso').textContent = '📋 Copiada: é só colar no grupo.'; }
    catch { $('ctTexto').select(); document.execCommand('copy'); $('ctAviso').textContent = '📋 Copiada.'; }
}
async function enviarControle() {
    const mensagem = $('ctTexto').value.trim();
    if (mensagem.length < 10) { $('ctAviso').innerHTML = '<span class="sd-ab-erro">Mensagem vazia.</span>'; return; }
    if (!window.confirm(`Enviar esta mensagem no grupo ${$('ctGrupo').textContent} pelo robô?`)) return;
    const btn = $('ctEnviar'); btn.disabled = true; btn.textContent = 'Enviando…';
    try {
        const d = await postarSaida('/api/saidas/controle/enviar', { mensagem });
        $('modalControle').hidden = true;
        mostrarToast(`📲 Mensagem na fila do robô: chega no ${d.grupo} em instantes.`, 6000);
    } catch (e) { $('ctAviso').innerHTML = `<span class="sd-ab-erro">❌ ${esc(e.message)}</span>`; }
    finally { btn.disabled = false; btn.textContent = '📲 Enviar pelo robô'; }
}

const colab = { id: null, lista: null };
async function abrirColab(id) {
    const s = acharSaida(id);
    if (!s) return;
    colab.id = id;
    $('modalColab').hidden = false;
    $('colabInfo').innerHTML = `<b>${esc(String(s.embarcacao || '').trim() || 'Sem nome')}</b> <span class="pb">PB ${s.pb}</span> · ⚓ ${hhmm(paraData(s.agendamento))}<br>Atual: <b>${s.colaborador ? esc(s.colaborador) : 'nenhum'}</b>`;
    $('colabAviso').textContent = '';
    $('colabLista').innerHTML = 'Carregando…';
    try {
        if (!colab.lista) {
            const r = await fetch('/api/saidas/colaboradores', { credentials: 'include' });
            const d = await r.json();
            if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || 'erro');
            colab.lista = d.colaboradores;
        }
        const atual = String(s.colaborador || '').trim().toUpperCase();
        $('colabLista').innerHTML = colab.lista.map((c) => `<button type="button" class="sd-colab ${c.nome.toUpperCase() === atual ? 'ativo' : ''}" data-colab-nome="${esc(c.nome)}">👷 ${esc(c.nome)}${c.local ? `<small>${esc(c.local)}</small>` : ''}</button>`).join('')
            + `<button type="button" class="sd-colab sd-colab-limpar" data-colab-nome="">✖ sem colaborador</button>`;
    } catch (e) { $('colabLista').innerHTML = `<span class="sd-ab-erro">❌ ${esc(e.message)}</span>`; }
}
async function gravarColab(nome) {
    const s = acharSaida(colab.id);
    $('colabAviso').textContent = 'Gravando…';
    try {
        await postarSaida(`/api/saidas/${colab.id}/colaborador`, { nome });
        mudarSaida(colab.id, { colaborador: nome || null });
        $('modalColab').hidden = true;
        render();
        if (fut.carregado) renderFuturas();
        mostrarToast(nome ? `👷 ${nome} responsável por ${s?.embarcacao || 'a saída'}` : 'Colaborador retirado', 4000);
    } catch (e) { $('colabAviso').innerHTML = `<span class="sd-ab-erro">❌ ${esc(e.message)}</span>`; }
}
const cx = { id: null };
async function abrirCancelar(id) {
    const s = acharSaida(id);
    if (!s) return;
    cx.id = id;
    $('modalCancela').hidden = false;
    $('cxInfo').innerHTML = `<b>${esc(String(s.embarcacao || '').trim() || 'Sem nome')}</b> <span class="pb">PB ${s.pb}</span><br>⚓ saída ${hhmm(paraData(s.agendamento))} · 🙋 ${esc(tituloCase(s.autorizado || s.titular || ''))}${s.cota ? ' · cota ' + esc(s.cota) : ''}`
        + ((s.abastecimentos || []).some((a) => !a.concluida_em) ? '<div class="sd-ab-aviso">⛽ Há abastecimento aberto para esta embarcação: se não for mais abastecer, registre a desistência dele no selo ⛽.</div>' : '');
    $('cxMotivo').value = ''; $('cxAviso').textContent = '';
    $('cxWppLinha').innerHTML = 'Carregando os grupos do WhatsApp…';
    $('cxConfirmar').disabled = false;
    try {
        const r = await fetch(`/api/os/grupos/${s.pb}?cota=${encodeURIComponent(s.cota || '')}`, { credentials: 'include' });
        const d = await r.json();
        const g = d.grupos || [];
        $('cxWppLinha').innerHTML = g.length
            ? `<label><input type="checkbox" id="cxWpp" checked> 📲 Avisar no grupo do WhatsApp</label>
               <select class="campo" id="cxGrupo"><option value="">— escolha o grupo —</option>${g.map((x) => `<option value="${esc(x.id)}" ${x.id === d.sugerido ? 'selected' : ''}>${esc(x.nome || 'grupo')}${x.cota ? ' · cota ' + esc(x.cota) : ''}</option>`).join('')}</select>`
            : '<span class="sd-ab-sem">Embarcação sem grupo de WhatsApp: não envia aviso.</span>';
    } catch { $('cxWppLinha').innerHTML = '<span class="sd-ab-sem">Não consegui carregar os grupos: o aviso não será enviado.</span>'; }
    $('cxMotivo').focus();
}
async function confirmarCancelar() {
    const motivo = $('cxMotivo').value.trim();
    if (motivo.replace(/\s/g, '').length < 5) { $('cxAviso').innerHTML = '<span class="sd-ab-erro">Informe o motivo (pelo menos 5 letras).</span>'; $('cxMotivo').focus(); return; }
    const enviar = !!$('cxWpp')?.checked;
    const grupo = enviar ? ($('cxGrupo')?.value || '') : '';
    if (enviar && !grupo) { $('cxAviso').innerHTML = '<span class="sd-ab-erro">Escolha o grupo do WhatsApp ou desmarque o aviso.</span>'; return; }
    const s = acharSaida(cx.id);
    if (!window.confirm(`CANCELAR a saída de ${s?.embarcacao || ''} às ${hhmm(paraData(s?.agendamento))}?\n\nMotivo: ${motivo}\nWhatsApp: ${enviar ? 'avisar no grupo' : 'NÃO avisar'}`)) return;
    const btn = $('cxConfirmar'); btn.disabled = true; btn.textContent = 'Cancelando…';
    try {
        const d = await postarSaida(`/api/saidas/${cx.id}/cancelar`, { motivo, enviar_wpp: enviar, grupo_id: grupo });
        $('modalCancela').hidden = true;
        mostrarToast(`✖ Saída cancelada${d.os_fechadas.length ? ` · OS ${d.os_fechadas.join(', ')} fechada(s)` : ''}${d.wpp_enviado ? ' · 📲 aviso enviado ao grupo' : ''}`, 7000);
        await carregar();
    } catch (e) { $('cxAviso').innerHTML = `<span class="sd-ab-erro">❌ ${esc(e.message)}</span>`; }
    finally { btn.disabled = false; btn.textContent = '✖ Cancelar a saída'; }
}

// ---------- 🚤 Confirmar saída — V.2612020100 (igual ao comando "saída" do robô) ----------
const sv = { id: null, info: null, msg: '' };
async function abrirConfirmarSaida(id) {
    const s = acharSaida(id);
    if (!s) return;
    sv.id = id; sv.info = null; sv.msg = '';
    $('modalSaiu').hidden = false;
    $('svInfo').innerHTML = `<b>${esc(String(s.embarcacao || '').trim() || 'Sem nome')}</b> <span class="pb">PB ${s.pb}</span><br>⚓ agendada ${hhmm(paraData(s.agendamento))} · 🙋 ${esc(tituloCase(s.autorizado || s.titular || ''))}${s.cota ? ' · cota ' + esc(s.cota) : ''}`;
    $('svCorpo').innerHTML = 'Carregando…'; $('svAviso').textContent = '';
    $('svConfirmar').hidden = false; $('svConfirmar').disabled = true;
    try {
        const [info, lista] = await Promise.all([
            fetch(`/api/saidas/${id}/confirmar-info`, { credentials: 'include' }).then((r) => r.json()),
            colab.lista ? Promise.resolve(null) : fetch('/api/saidas/colaboradores', { credentials: 'include' }).then((r) => r.json()),
        ]);
        if (!info.sucesso) throw new Error(info.mensagem || 'erro');
        if (lista) { if (lista.sucesso === false) throw new Error(lista.mensagem || 'erro'); colab.lista = lista.colaboradores; }
        sv.info = info.saida;
        const atual = String(sv.info.colaborador || '').trim().toUpperCase();
        const nomes = colab.lista.map((c) => c.nome);
        if (atual && !nomes.some((n) => n.toUpperCase() === atual)) nomes.unshift(sv.info.colaborador.trim());
        $('svCorpo').innerHTML = `
            ${!info.gravacao ? '<div class="sd-ab-aviso">🔒 Gravação de saídas desligada nesta cópia (SAIDAS_LIBERAR_GRAVACAO). Nada será gravado.</div>' : ''}
            ${!sv.info.hoje ? `<div class="sd-ab-aviso"><span class="sd-ab-erro">Esta saída está agendada para ${esc(sv.info.ag_br)}: só dá para confirmar no dia.</span></div>` : ''}
            <label class="sd-ab-campo"><span>Colaborador responsável (obrigatório)</span>
                <select id="svColab" class="campo"><option value="">— escolha —</option>${nomes.map((n) => `<option ${n.toUpperCase() === atual ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label>
            <label class="sd-ab-campo"><span>Hora Motor de Saída ${sv.info.allmax ? '(<b>obrigatória: ALLMAX</b>)' : '(opcional)'}${sv.info.hm_saida !== null ? ` · já informada: ${String(sv.info.hm_saida).replace('.', ',')}` : ''}</span>
                <input id="svHm" class="campo sd-hm" inputmode="numeric" maxlength="7" placeholder="000,0" autocomplete="off"></label>
            <small class="sd-hm-dica">Digite só os números: o último vira a casa decimal (ex.: 4 8 2 → 48,2).${sv.info.ultimo_hm ? ` · Último HM de retorno: <b>${fmtHMsd(sv.info.ultimo_hm.hm)}</b> (${esc(sv.info.ultimo_hm.dia)}${sv.info.ultimo_hm.cota ? ', cota ' + esc(sv.info.ultimo_hm.cota) : ''}) → aceita de <b>${fmtHMsd(sv.info.ultimo_hm.hm)}</b> a <b>${fmtHMsd(sv.info.ultimo_hm.hm + 0.1)}</b>` : ''}</small>
            <div id="svHmCritica"></div>
            <div class="sd-ab-wpp">${sv.info.grupos.length
                ? `<label><input type="checkbox" id="svWpp" checked> 📲 Avisar "Saída confirmada" no grupo: ${sv.info.grupos.map((g) => esc(g.nome || 'grupo')).join(', ')}</label>`
                : `<span class="sd-ab-sem">⚠️ Nenhum grupo do WhatsApp com a cota ${esc(sv.info.cota || '-')}: o aviso <b>não</b> será enviado. Depois de confirmar, a mensagem aparece aqui para copiar.</span>`}</div>`;
        $('svConfirmar').disabled = !info.pode_editar || !sv.info.hoje;
        $('svColab').focus();
    } catch (e) { $('svCorpo').innerHTML = `<span class="sd-ab-erro">❌ ${esc(e.message)}</span>`; }
}
// V.2612092000: mesma análise do robô — HM de saída entre o último HM de retorno e ele + 0,1
const fmtHMsd = (v) => Number(v).toFixed(1).replace('.', ',');
function criticaHMsd(hmTxt) {
    const u = sv.info?.ultimo_hm;
    if (!hmTxt || !u || !/^\d{1,5},\d$/.test(hmTxt)) return '';
    const hm = Number(hmTxt.replace(',', '.')), diff = Number((hm - u.hm).toFixed(1));
    if (diff >= 0 && diff <= 0.1) return '';
    return `⚠️ ${hmTxt} está fora do esperado: o último HM de retorno é ${fmtHMsd(u.hm)} (diferença ${diff > 0 ? '+' : ''}${String(diff).replace('.', ',')}). Aceita de ${fmtHMsd(u.hm)} a ${fmtHMsd(u.hm + 0.1)}. Confira o horímetro.`;
}
async function confirmarSaida() {
    const i = sv.info; if (!i) return;
    const colabNome = $('svColab').value.trim();
    const hm = $('svHm').value.trim();
    if (!colabNome) { $('svAviso').innerHTML = '<span class="sd-ab-erro">Escolha o colaborador responsável.</span>'; $('svColab').focus(); return; }
    if (hm && !/^\d{1,5},\d$/.test(hm)) { $('svAviso').innerHTML = '<span class="sd-ab-erro">Hora Motor: use o formato 000,0.</span>'; $('svHm').focus(); return; }
    if (i.allmax && !hm && i.hm_saida === null) { $('svAviso').innerHTML = '<span class="sd-ab-erro">Embarcação ALLMAX: informe a Hora Motor de Saída.</span>'; $('svHm').focus(); return; }
    const crit = criticaHMsd(hm);
    if (crit) { $('svAviso').innerHTML = `<span class="sd-ab-erro">${esc(crit)}</span>`; $('svHm').focus(); return; }
    const enviar = !!$('svWpp')?.checked;
    if (!window.confirm(`Confirmar a SAÍDA de ${i.embarcacao || ''} (PB ${i.pb}) agora?\n\nColaborador: ${colabNome}${hm ? `\n\nCONFIRMA *${hm}* como Hora Motor de Saída?` : ''}\n\nWhatsApp: ${enviar ? 'avisar no grupo' + (hm ? ' (saída confirmada + Hora Motor registrada)' : '') : 'NÃO avisar'}`)) return;
    const btn = $('svConfirmar'); btn.disabled = true; btn.textContent = 'Confirmando…';
    try {
        const d = await postarSaida(`/api/saidas/${sv.id}/confirmar-saida`, { colaborador: colabNome, hora_motor: hm, enviar_grupo: enviar });
        await carregar();
        carregarRetornos();
        if (d.grupos) {
            $('modalSaiu').hidden = true;
            mostrarToast(`🚤 Saída de ${i.embarcacao || 'PB ' + i.pb} confirmada às ${d.quando.slice(11, 16)} · 📲 aviso no grupo${d.hm_confirmada ? ` · ✅ HM ${d.hm_confirmada} confirmada no grupo` : ''}`, 6000);
        } else {
            sv.msg = d.mensagem;
            $('svCorpo').innerHTML = `<div class="sd-ab-aviso">✅ Saída confirmada às ${esc(d.quando.slice(11, 16))}. ⚠️ O aviso <b>não</b> foi enviado ao grupo: copie e cole no grupo certo.</div>
                <pre class="sd-ct-txt">${esc(d.mensagem)}</pre>
                <button type="button" class="btn btn-sec" id="svCopiar">📋 Copiar mensagem</button> <span id="svCopiado"></span>`;
            $('svConfirmar').hidden = true;
        }
    } catch (e) { $('svAviso').innerHTML = `<span class="sd-ab-erro">❌ ${esc(e.message)}</span>`; }
    finally { btn.disabled = false; btn.textContent = '🚤 Confirmar saída'; }
}
async function copiarTxtSd(txt) {
    try { await navigator.clipboard.writeText(txt); return true; } catch {
        const t = document.createElement('textarea'); t.value = txt; document.body.appendChild(t); t.select();
        let ok = false; try { ok = document.execCommand('copy'); } catch { ok = false; } t.remove(); return ok;
    }
}
async function copiarSaiu() {
    const ok = await copiarTxtSd(sv.msg);
    $('svCopiado').textContent = ok ? '✅ Copiada' : '❌ Selecione o texto e copie';
}

// ---------- Concluir abastecimento (fecha a OS) — V.2612012000 ----------
const abC = { os: null, det: null, pedidos: 0, desistencia: false, completar: false, preco: 0, tipo: '' };
const numSd = (t) => { const s = String(t ?? '').trim(); return s === '' ? NaN : Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); };
const fmtL = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function ajustarModoAbast() {
    const reais = numSd($('abLitros').value);
    if (abC.completar) {   // V.2612091900: completar tanque — os litros informados viram o valor na comanda
        abC.desistencia = reais === 0;
        $('abTextoRotulo').textContent = abC.desistencia ? 'Motivo da desistência (obrigatório)' : 'Observação';
        $('abConcluir').textContent = abC.desistencia ? '✖ Registrar desistência' : '✔ Concluir e lançar na comanda';
        $('abConcluir').classList.toggle('sd-btn-perigo', abC.desistencia);
        $('abAviso').innerHTML = abC.desistencia ? 'Nada foi lançado ainda: só fecha a OS.'
            : Number.isFinite(reais) && reais > 0 ? `<b>${fmtL(reais)} L</b> × R$ ${fmtL(abC.preco)} = <b>R$ ${fmtL(Math.round(reais * abC.preco * 100) / 100)}</b> na comanda; o combustível sai do estoque e a OS fecha.`
            : 'Informe os litros que entraram no tanque.';
        return;
    }
    const menos = Number.isFinite(reais) && reais < abC.pedidos;
    abC.desistencia = reais === 0;
    $('abTextoRotulo').textContent = abC.desistencia ? 'Motivo da desistência (obrigatório)' : menos ? 'Motivo da diferença de litros (obrigatório)' : 'Observação';
    if (menos && $('abTexto').value.trim() === 'Abastecimento realizado') $('abTexto').value = '';
    $('abConcluir').textContent = abC.desistencia ? '✖ Registrar desistência' : '✔ Concluir abastecimento';
    $('abConcluir').classList.toggle('sd-btn-perigo', abC.desistencia);
    $('abAviso').innerHTML = abC.desistencia ? `Estorna os <b>${fmtL(abC.pedidos)} L</b>: linha negativa na comanda e o combustível volta ao estoque.`
        : menos ? `Estorna <b>${fmtL(abC.pedidos - reais)} L</b> (comanda e estoque).` : '';
}
function grupoPorCotaSd(grupos, cota) {
    const c = String(cota || '').trim().toUpperCase();
    if (c) { const g = grupos.find((x) => String(x.cota || '').trim().toUpperCase() === c); if (g) return g.id; }
    if (grupos.length === 1) return grupos[0].id;
    const geral = grupos.find((x) => !String(x.cota || '').trim());
    return geral ? geral.id : '';
}
async function abrirConcluirAbast(os) {
    abC.os = os; abC.det = null;
    $('modalAbast').hidden = false;
    $('abInfo').textContent = 'Carregando a OS…';
    $('abForm').hidden = true; $('abConcluir').disabled = true; $('abDesistir').hidden = true;
    $('abAviso').textContent = '';
    try {
        const r = await fetch('/api/os/' + os, { credentials: 'include' });
        if (r.status === 401) { (window.top || window).location.href = '/'; return; }
        const d = await r.json();
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || 'erro');
        abC.det = d;
        const o = d.os;
        abC.completar = !!d.completar;
        const litros = abC.completar ? '' : (String(o.obs).match(/⛽ - \*([0-9.,]+) litros/) || [])[1] || '?';
        const tipo = (String(o.obs).match(/Abastecer \*([^*]+)\*/) || [])[1] || 'combustível';
        abC.tipo = tipo; abC.preco = (d.precos || []).find((x) => x.tipo === tipo)?.preco || 0;
        const quem = (String(o.obs).match(/🙋 ```([^`]+)```/) || [])[1] || '';
        $('abInfo').innerHTML = `<b>${esc(o.embarcacao || '')}</b> <span class="pb">PB ${o.pb}</span><br>⛽ <b>${abC.completar ? 'Completar tanque' : esc(litros) + ' L'} de ${esc(tipo)}</b>${quem ? ' · 🙋 ' + esc(tituloCase(quem)) : ''}<br><small>OS ${o.numero} · aberta em ${String(o.aberta_em).slice(8, 10)}/${String(o.aberta_em).slice(5, 7)} às ${String(o.aberta_em).slice(11, 16)}</small>`;
        if (o.fechada_em) {
            $('abInfo').innerHTML += `<div class="sd-ab-ok">✅ Concluído em ${String(o.fechada_em).slice(8, 10)}/${String(o.fechada_em).slice(5, 7)} às ${String(o.fechada_em).slice(11, 16)}</div>`;
            return;
        }
        if (!d.pode_editar) { $('abAviso').textContent = '👁️ Seu usuário pode só ver.'; $('abForm').hidden = false; return; }
        const g = d.grupos || [];
        const sug = d.grupo_sugerido || grupoPorCotaSd(g, '');
        $('abWppLinha').innerHTML = g.length
            ? `<label><input type="checkbox" id="abWpp" checked> 📲 Enviar a mensagem no grupo do WhatsApp</label>
               <select class="campo" id="abGrupo"><option value="">— escolha o grupo —</option>${g.map((x) => `<option value="${esc(x.id)}" ${x.id === sug ? 'selected' : ''}>${esc(x.nome || 'grupo')}${x.cota ? ' · cota ' + esc(x.cota) : ''}</option>`).join('')}</select>`
            : '<span class="sd-ab-sem">Embarcação sem grupo de WhatsApp: não envia mensagem.</span>';
        $('abTexto').value = 'Abastecimento realizado';
        abC.pedidos = abC.completar ? Infinity : numSd(litros) || 0;
        $('abPedidos').textContent = abC.completar ? `(completar tanque · R$ ${fmtL(abC.preco)}/L)` : `(lançados ${litros} L de ${tipo})`;
        $('abLitros').value = litros;
        ajustarModoAbast();
        $('abForm').hidden = false; $('abConcluir').disabled = false; $('abDesistir').hidden = false;
        if (!d.gravacao) $('abAviso').textContent = '🔒 Gravação de OS desligada nesta cópia (OS_LIBERAR_GRAVACAO): nada será gravado.';
        if (abC.completar) $('abLitros').focus(); else { $('abTexto').focus(); $('abTexto').select(); }
    } catch (e) { $('abInfo').innerHTML = `<span class="sd-ab-erro">❌ ${esc(e.message)}</span>`; }
}
async function concluirAbast() {
    const texto = $('abTexto').value.trim();
    const reais = numSd($('abLitros').value);
    if (!Number.isFinite(reais) || reais < 0) { $('abAviso').innerHTML = '<span class="sd-ab-erro">Litros abastecidos inválido.</span>'; return; }
    if (abC.completar) {   // V.2612091900
        if (reais === 0 && texto.replace(/\s/g, '').length < 5) { $('abAviso').innerHTML = '<span class="sd-ab-erro">Informe o motivo da desistência (pelo menos 5 letras).</span>'; $('abTexto').focus(); return; }
        if (!window.confirm(reais === 0 ? 'Registrar DESISTÊNCIA do completar tanque?\n\nNada foi lançado: só fecha a OS.'
            : `Concluir com ${fmtL(reais)} L de ${abC.tipo}?\n\nLança R$ ${fmtL(Math.round(reais * abC.preco * 100) / 100)} na comanda, tira o combustível do estoque e fecha a OS.`)) return;
    }
    if (reais > abC.pedidos) { $('abAviso').innerHTML = `<span class="sd-ab-erro">Mais que o lançado (${fmtL(abC.pedidos)} L): registre outro abastecimento para a diferença.</span>`; return; }
    if (!abC.completar && reais < abC.pedidos && texto.replace(/\s/g, '').length < 5) { $('abAviso').innerHTML = '<span class="sd-ab-erro">Informe o motivo (pelo menos 5 letras).</span>'; $('abTexto').focus(); return; }
    if (!abC.completar && reais < abC.pedidos && !window.confirm(reais === 0 ? `Registrar DESISTÊNCIA do abastecimento?\n\nEstorna ${fmtL(abC.pedidos)} L na comanda e no estoque de combustível.` : `Concluir com ${fmtL(reais)} L (de ${fmtL(abC.pedidos)} L)?\n\nEstorna ${fmtL(abC.pedidos - reais)} L na comanda e no estoque.`)) return;
    const enviar = !!$('abWpp')?.checked;
    const grupo = enviar ? ($('abGrupo')?.value || '') : '';
    if (enviar && !grupo) { $('abAviso').innerHTML = '<span class="sd-ab-erro">Escolha o grupo do WhatsApp ou desmarque o envio.</span>'; return; }
    const btn = $('abConcluir'); btn.disabled = true; btn.textContent = 'Concluindo…';
    try {
        const r = await fetch(`/api/os/${abC.os}/concluir-abastecimento`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ litros: String(reais), motivo: texto, enviar_wpp: enviar, grupo_id: grupo }) });
        if (r.status === 401) { (window.top || window).location.href = '/'; return; }
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
        $('modalAbast').hidden = true;
        mostrarToast(`${d.desistencia ? '✖ Desistência registrada' : '✅ Abastecimento concluído'} (OS ${abC.os})` +
            (d.completar && !d.desistencia ? ` · ${fmtL(d.litros)} L = R$ ${fmtL(d.total)} na comanda ${d.comanda}${d.comanda_nova ? ' (nova)' : ''}` : '') +
            (d.estorno_comanda ? ` · estorno de R$ ${fmtL(d.estorno_comanda.valor)} na comanda ${d.estorno_comanda.comanda}` : '') +
            (d.wpp_enviado ? ' · 📲 mensagem enviada ao grupo' : '') + (d.aviso ? ' · ⚠️ ' + d.aviso : ''), d.aviso ? 12000 : 6000);
        await carregar();
    } catch (e) {
        $('abAviso').innerHTML = `<span class="sd-ab-erro">❌ ${esc(e.message)}</span>`;
    } finally { btn.disabled = false; ajustarModoAbast(); }
}
function mostrarToast(t, ms = 6000) {
    const el = $('toast'); if (!el) return;
    el.textContent = t; el.hidden = false;
    clearTimeout(mostrarToast.t); mostrarToast.t = setTimeout(() => { el.hidden = true; }, ms);
}

function render() {
    const todas = st.abast || [];
    const abs = todas.filter((a) => !a.concluida_em);   // só as abertas; concluídas/canceladas saem da seção (V.2612012110)
    $('blocoAbast').hidden = !abs.length || ocultarAbast();
    $('listaAbast').innerHTML = abs.map(cartaoAbast).join('');
    $('nAbast').textContent = abs.length;
    const hoje = st.saidas.filter((s) => s.hoje);
    const amanha = st.saidas.filter((s) => !s.hoje);
    $('listaHoje').innerHTML = hoje.length ? hoje.map(cartao).join('') : '<div class="sd-vazio">Nenhuma saída pendente para hoje.</div>';
    $('listaAmanha').innerHTML = amanha.length ? amanha.map(cartao).join('') : '<div class="sd-vazio">Nenhuma saída agendada para amanhã até as 12h.</div>';
    $('nHoje').textContent = hoje.length;
    $('nAmanha').textContent = amanha.length;

    const a = agora();
    const amanhaData = new Date(a); amanhaData.setDate(a.getDate() + 1);
    $('tituloHoje').textContent = dataLonga(a);
    $('tituloAmanha').textContent = dataLonga(amanhaData);

    const atrasadas = hoje.filter((s) => paraData(s.agendamento) < a).length;
    const breve = hoje.filter((s) => { const m = (paraData(s.agendamento) - a) / 60000; return m >= 0 && m <= MIN_EM_BREVE; }).length;
    const prontas = st.saidas.filter((s) => s.check_ok).length;
    $('resumo').innerHTML = `
        <div class="sd-pilula"><strong>${st.saidas.length}</strong> pendentes</div>
        <div class="sd-pilula atrasada"><strong>${atrasadas}</strong> atrasadas</div>
        <div class="sd-pilula breve"><strong>${breve}</strong> nos próximos ${MIN_EM_BREVE} min</div>
        <div class="sd-pilula pronta"><strong>${prontas}</strong> prontas (check OK)</div>
        ${abs.length ? `<button type="button" class="sd-pilula breve sd-pilula-btn" id="pilulaAbast" title="${ocultarAbast() ? 'Mostrar os abastecimentos' : 'Ocultar os abastecimentos'}"><strong>${abs.length}</strong> ⛽ abastecimento(s) pendente(s)${ocultarAbast() ? ' · 👁 mostrar' : ''}</button>` : ''}`;
}

// ============================================================
// 📅 SAÍDAS FUTURAS — V.2612031300 (pedido do Ricardo, 03/12/2026)
// Todas as agendadas que ainda não saíram, agrupadas por dia, com os mesmos botões do cartão
// (cancelar, colaborador, pronta; "Confirmar saída" só nas de hoje).
// ============================================================
const fut = { lista: [], carregado: false };
const abaAtual = () => document.querySelector('.sd-aba.ativa')?.dataset.sdAba || 'pend';
function abrirAbaSd(a) {
    document.querySelectorAll('.sd-aba').forEach((b) => b.classList.toggle('ativa', b.dataset.sdAba === a));
    $('telaPend').hidden = a !== 'pend';
    $('telaFut').hidden = a !== 'fut';
    if (a === 'fut') carregarFuturas();
}
async function carregarFuturas() {
    try {
        const r = await fetch('/api/saidas/futuras?dias=' + encodeURIComponent($('futDias').value), { credentials: 'include' });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json();
        if (!r.ok || !d.sucesso) throw new Error(d.mensagem || 'Erro ao consultar');
        fut.lista = d.saidas;
        fut.carregado = true;
        renderFuturas();
    } catch (e) {
        $('listaFut').innerHTML = `<div class="sd-vazio">⚠️ ${esc(e.message)}</div>`;
    }
}
function renderFuturas() {
    const q = $('futBusca').value.trim();
    const sem = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const t = sem(q);
    const lista = fut.lista.filter((s) => !t || String(s.pb) === q
        || [s.embarcacao, s.autorizado, s.titular, s.cota, s.colaborador, s.modelo].some((v) => sem(v).includes(t)));
    $('nFuturas').textContent = fut.lista.length;
    $('futInfo').textContent = `${lista.length} saída${lista.length === 1 ? '' : 's'}${t ? ' (filtradas)' : ''} · ${new Set(lista.map((s) => String(s.agendamento).slice(0, 10))).size} dia(s)`;
    if (!lista.length) { $('listaFut').innerHTML = `<div class="sd-vazio">${t ? 'Nenhuma saída encontrada com esse filtro.' : 'Nenhuma saída agendada neste período.'}</div>`; return; }
    const dias = new Map();
    for (const s of lista) { const k = String(s.agendamento).slice(0, 10); if (!dias.has(k)) dias.set(k, []); dias.get(k).push(s); }
    const a = agora(), hojeK = `${a.getFullYear()}-${String(a.getMonth() + 1).padStart(2, '0')}-${String(a.getDate()).padStart(2, '0')}`;
    $('listaFut').innerHTML = [...dias.entries()].map(([k, ss]) => {
        const rotulo = k === hojeK ? 'Hoje' : tituloCase(new Date(k + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long' }));
        return `<section class="sd-bloco">
            <h3 class="sd-titulo">${rotulo} <span class="sd-titulo-data">${k.slice(8, 10)}/${k.slice(5, 7)}/${k.slice(0, 4)}</span> <span class="sd-n">${ss.length}</span></h3>
            <div class="sd-grade">${ss.map(cartao).join('')}</div></section>`;
    }).join('');
}

// ============================================================
// RETORNOS PENDENTES (V.2611291200)
// ============================================================
const ret = { lista: [], gravacao: false, podeEditar: false };
const doisDig = (n) => String(n).padStart(2, '0');
// Valor para <input type="datetime-local">: "2026-11-29T15:40"
const paraInput = (d) => `${d.getFullYear()}-${doisDig(d.getMonth() + 1)}-${doisDig(d.getDate())}T${doisDig(d.getHours())}:${doisDig(d.getMinutes())}`;
const dataHoraCurta = (d) => (d ? `${doisDig(d.getDate())}/${doisDig(d.getMonth() + 1)} ${hhmm(d)}` : '--');

function toast(msg, tipo = '', ms = 5000) {
    const t = $('toast');
    t.className = 'toast ' + tipo;
    t.innerHTML = msg;
    t.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { t.hidden = true; }, ms);
}

function tempoNaAgua(saida) {
    const min = (agora() - saida) / 60000;
    if (min < 60) return Math.max(0, Math.round(min)) + ' min';
    if (min < 48 * 60) return Math.floor(min / 60) + 'h' + doisDig(Math.round(min % 60));
    return Math.floor(min / 1440) + ' dias';
}

async function carregarRetornos() {
    try {
        const r = await fetch('/api/saidas/retornos', { credentials: 'include' });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json();
        if (!r.ok || !d.sucesso) throw new Error(d.mensagem || 'Erro ao consultar');
        ret.lista = d.retornos;
        ret.gravacao = d.gravacao;
        ret.podeEditar = d.pode_editar;
        $('nRetornos').textContent = ret.lista.length;
        $('nRetornos').hidden = !ret.lista.length;
    } catch (e) {
        ret.erro = e.message;
    }
}

function renderRetornos() {
    const aviso = $('avisoRetornos');
    if (!ret.podeEditar) {
        aviso.className = 'aviso aviso-info'; aviso.hidden = false;
        aviso.innerHTML = '👁️ Você pode só <strong>ver</strong> os retornos pendentes. Seu usuário não tem permissão para registrar.';
    } else if (!ret.gravacao) {
        aviso.className = 'aviso aviso-alerta'; aviso.hidden = false;
        aviso.innerHTML = '🔒 Nesta cópia local a gravação de retornos está <strong>desligada</strong>. Para ligar, é preciso <code>SAIDAS_LIBERAR_GRAVACAO=sim</code> no <code>.env</code>.';
    } else {
        aviso.className = 'aviso aviso-perigo'; aviso.hidden = false;
        aviso.innerHTML = '⚠️ O retorno é gravado no <strong>banco de produção</strong> (o mesmo do Access e do WhatsApp).';
    }
    const habilitado = ret.podeEditar && ret.gravacao;
    $('tituloNRet').textContent = `(${ret.lista.length})`;
    const valorAgora = paraInput(agora());
    $('listaRetornos').innerHTML = ret.lista.length ? ret.lista.map((s) => {
        const saida = paraData(s.saida);
        const antiga = (agora() - saida) > 24 * 3600 * 1000;
        const quem = s.autorizado || s.titular || '(sem cliente)';
        return `<div class="sd-ret ${antiga ? 'antiga' : ''}" data-id="${s.id}">
            <div>
                <div class="sd-ret-emb">${esc(String(s.embarcacao || '').trim() || 'Sem nome')}${s.pb ? `<span class="pb">PB ${s.pb}</span>` : ''}</div>
                <div class="sd-ret-info">🙋 ${esc(tituloCase(quem))}${s.cota ? ' · cota ' + esc(s.cota) : ''}${s.colaborador ? ' · 👷 ' + esc(tituloCase(s.colaborador)) : ''}</div>
                <div class="sd-ret-info">Saiu ${dataHoraCurta(saida)} · na água há <strong>${tempoNaAgua(saida)}</strong>${antiga ? ' · <span class="sd-tag atraso">mais de 1 dia</span>' : ''}</div>
            </div>
            <div class="sd-ret-acao">
                <input type="datetime-local" class="campo ret-hora" value="${valorAgora}" min="${paraInput(saida)}" ${habilitado ? '' : 'disabled'} title="Horário do retorno">
                <button class="btn btn-sec btn-agora" title="Voltar para o horário de agora" ${habilitado ? '' : 'disabled'}>agora</button>
                <button class="btn btn-pri btn-registrar" ${habilitado ? '' : 'disabled'}>Registrar</button>
            </div>
        </div>`;
    }).join('') : '<div class="sd-ret-vazio">Nenhuma embarcação na água. 🎉</div>';
}

async function abrirRetornos() {
    $('modalRetornos').hidden = false;
    $('listaRetornos').innerHTML = '<div class="sd-ret-vazio">Carregando…</div>';
    await carregarRetornos();
    renderRetornos();
}

async function registrarRetorno(linha) {
    const id = Number(linha.dataset.id);
    const s = ret.lista.find((x) => x.id === id);
    const valor = linha.querySelector('.ret-hora').value;
    if (!s || !valor) { toast('Informe a data e a hora do retorno.', 'aviso'); return; }
    const quando = new Date(valor);
    if (quando < paraData(s.saida)) { toast('O retorno não pode ser antes da saída (' + dataHoraCurta(paraData(s.saida)) + ').', 'aviso'); return; }
    if (quando - agora() > 5 * 60000) { toast('O retorno não pode estar no futuro.', 'aviso'); return; }
    const nome = String(s.embarcacao || '').trim() || ('PB ' + s.pb);
    const avisar = !!$('retAvisar')?.checked;
    if (!confirm(`Registrar o retorno de ${nome} (${tituloCase(s.autorizado || s.titular || '')}) em ${dataHoraCurta(quando)}?

WhatsApp: ${avisar ? 'avisar no grupo da cota' : 'NÃO avisar'}`)) return;

    const botoes = linha.querySelectorAll('button, input');
    botoes.forEach((b) => { b.disabled = true; });
    try {
        const r = await fetch(`/api/saidas/${id}/retorno`, {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ retorno: valor, enviar_grupo: avisar }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || !d.sucesso) throw new Error(d.mensagem || 'Erro ao registrar o retorno');
        linha.classList.add('ok');
        linha.querySelector('.sd-ret-acao').innerHTML = `✅ Retorno registrado às ${hhmm(quando)}`
            + (avisar && d.grupos ? ' · 📲 aviso no grupo' : '')
            + (avisar && !d.grupos && d.mensagem ? ` · <span class="sd-ab-sem">⚠️ sem grupo da cota</span> <button type="button" class="btn btn-sec" data-copiar-ret="${encodeURIComponent(d.mensagem)}">📋 Copiar aviso</button>` : '');
        ret.lista = ret.lista.filter((x) => x.id !== id);
        $('nRetornos').textContent = ret.lista.length;
        $('nRetornos').hidden = !ret.lista.length;
        $('tituloNRet').textContent = `(${ret.lista.length})`;
        toast(`✅ Retorno de ${esc(nome)} registrado.${avisar ? (d.grupos ? ' 📲 Aviso no grupo.' : ' ⚠️ Sem grupo da cota: copie o aviso.') : ''}`, 'ok');
        carregar(); // atualiza o painel
    } catch (e) {
        botoes.forEach((b) => { b.disabled = false; });
        toast('❌ ' + esc(e.message), 'erro', 8000);
    }
}

function relogio() {
    const a = agora();
    $('relogio').textContent = hhmm(a);
    $('dataHoje').textContent = dataLonga(a);
}

async function carregar() {
    try {
        const r = await fetch('/api/saidas/pendentes', { credentials: 'include' });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json();
        if (!r.ok || !d.sucesso) throw new Error(d.mensagem || 'Erro ao consultar');
        st.saidas = d.saidas;
        st.abast = d.abastecimentos || [];
        st.difRelogio = new Date(d.agora).getTime() - Date.now(); // usa a hora do servidor (Brasília)
        render();
        relogio();
        $('atualizadoEm').textContent = 'Atualizado às ' + hhmm(agora());
        if (abaAtual() === 'fut') carregarFuturas();   // cancelar, colaborador e pronta chamam carregar(): a aba Futuras acompanha
    } catch (e) {
        $('atualizadoEm').textContent = '⚠️ Falha ao atualizar: ' + e.message + ' (nova tentativa em 1 min)';
    }
}

document.addEventListener('DOMContentLoaded', () => {
    let usuario = null;
    try { usuario = JSON.parse(localStorage.getItem('usuario')); } catch { /* sem armazenamento */ }
    if (!usuario) { (window.top || window).location.href = '/'; return; }
    $('nomeUsuario').textContent = usuario.nome;
    $('btnLogout').addEventListener('click', async () => {
        try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch { /* ignora */ }
        try { localStorage.removeItem('usuario'); } catch { /* ignora */ }
        window.location.href = '/';
    });

    $('btnAtualizar').addEventListener('click', carregar);
    $('btnTelaCheia').addEventListener('click', async () => {
        document.body.classList.toggle('sd-cheia');
        try {
            if (document.body.classList.contains('sd-cheia')) await document.documentElement.requestFullscreen?.();
            else if (document.fullscreenElement) await document.exitFullscreen();
        } catch { /* navegador sem tela cheia: fica só sem o menu */ }
    });
    document.addEventListener('fullscreenchange', () => {
        if (!document.fullscreenElement) document.body.classList.remove('sd-cheia');
    });

    // Concluir abastecimento: clique no selo ⛽ (cartão da saída ou seção de abastecimentos)
    document.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-abast]');
        if (b) { abrirConcluirAbast(Number(b.dataset.abast)); return; }
        const p = ev.target.closest('[data-pronta]'); if (p) { marcarPronta(p); return; }
        const c = ev.target.closest('[data-cancelar]'); if (c) { abrirCancelar(Number(c.dataset.cancelar)); return; }
        const sb = ev.target.closest('[data-saiu]'); if (sb) { abrirConfirmarSaida(Number(sb.dataset.saiu)); return; }
        if (ev.target.closest('#svCopiar')) { copiarSaiu(); return; }
        const cr = ev.target.closest('[data-copiar-ret]');
        if (cr) { copiarTxtSd(decodeURIComponent(cr.dataset.copiarRet)).then((ok) => { cr.textContent = ok ? '✅ Copiado' : '❌ Não copiou'; }); return; }
        if (ev.target.closest('[data-fechar-sv]')) { $('modalSaiu').hidden = true; return; }
        const cb = ev.target.closest('[data-colab]'); if (cb) { abrirColab(Number(cb.dataset.colab)); return; }
        const cn = ev.target.closest('[data-colab-nome]'); if (cn) { gravarColab(cn.dataset.colabNome); return; }
        if (ev.target.closest('[data-fechar-colab]')) { $('modalColab').hidden = true; return; }
        if (ev.target.closest('[data-fechar-ct]')) { $('modalControle').hidden = true; return; }
        if (ev.target.closest('[data-fechar-cx]')) { $('modalCancela').hidden = true; return; }
        if (ev.target.closest('#btnOcultarAbast') || ev.target.closest('#pilulaAbast')) { alternarAbast(); return; }
        if (ev.target.closest('[data-fechar-ab]')) $('modalAbast').hidden = true;
    });
    $('abConcluir').addEventListener('click', concluirAbast);
    $('cxConfirmar').addEventListener('click', confirmarCancelar);
    $('svConfirmar').addEventListener('click', confirmarSaida);
    // Hora Motor no formato 000,0 enquanto digita (V.2612020230): só números, o último é a casa decimal
    document.addEventListener('input', (ev) => {
        if (ev.target.id !== 'svHm') return;
        const dig = ev.target.value.replace(/\D/g, '').replace(/^0+(?=\d{2})/, '').slice(0, 6);
        ev.target.value = !dig ? '' : dig.length === 1 ? '0,' + dig : dig.slice(0, -1) + ',' + dig.slice(-1);
        const crit = criticaHMsd(ev.target.value);   // V.2612092000: avisa enquanto digita
        if ($('svHmCritica')) $('svHmCritica').innerHTML = crit ? `<span class="sd-ab-erro">${esc(crit)}</span>` : '';
    });
    // aviso do retorno no grupo: lembra a escolha (V.2612020200)
    try { $('retAvisar').checked = localStorage.getItem('sd_retAvisar') !== '0'; } catch { /* sem armazenamento */ }
    $('retAvisar').addEventListener('change', (ev) => { try { localStorage.setItem('sd_retAvisar', ev.target.checked ? '1' : '0'); } catch { /* ignora */ } });
    $('btnControle').addEventListener('click', abrirControle);
    $('ctCopiar').addEventListener('click', copiarControle);
    $('ctEnviar').addEventListener('click', enviarControle);
    ['ctSemColab', 'ctAbast'].forEach((id) => $(id).addEventListener('change', (ev) => {
        try { localStorage.setItem('sd_' + id, ev.target.checked ? '1' : '0'); } catch { /* ignora */ }
        montarControle();
    }));
    document.addEventListener('change', (ev) => { if (ev.target.id === 'cxWpp' && $('cxGrupo')) $('cxGrupo').disabled = !ev.target.checked; });
    $('abLitros').addEventListener('input', ajustarModoAbast);
    $('abDesistir').addEventListener('click', () => { $('abLitros').value = '0'; $('abTexto').value = ''; ajustarModoAbast(); $('abTexto').focus(); });
    document.addEventListener('change', (ev) => { if (ev.target.id === 'abWpp' && $('abGrupo')) $('abGrupo').disabled = !ev.target.checked; });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') { $('modalAbast').hidden = true; $('modalCancela').hidden = true; $('modalColab').hidden = true; $('modalControle').hidden = true; } });

    // Retornos
    $('btnRetornos').addEventListener('click', abrirRetornos);
    document.querySelectorAll('#modalRetornos [data-fechar]').forEach((b) => b.addEventListener('click', () => { $('modalRetornos').hidden = true; }));
    $('modalRetornos').addEventListener('click', (e) => { if (e.target.id === 'modalRetornos') $('modalRetornos').hidden = true; });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('modalRetornos').hidden = true; });
    $('listaRetornos').addEventListener('click', (e) => {
        const linha = e.target.closest('.sd-ret');
        if (!linha) return;
        if (e.target.closest('.btn-agora')) linha.querySelector('.ret-hora').value = paraInput(agora());
        else if (e.target.closest('.btn-registrar')) registrarRetorno(linha);
    });

    // Abas Pendentes / Futuras (V.2612031300)
    document.querySelectorAll('.sd-aba').forEach((b) => b.addEventListener('click', () => abrirAbaSd(b.dataset.sdAba)));
    $('futBusca').addEventListener('input', () => { if (fut.carregado) renderFuturas(); });
    $('futDias').addEventListener('change', carregarFuturas);
    // sempre abre em Pendentes (os quadros do Operacional levam para cá); a contagem da aba Futuras carrega em segundo plano
    carregarFuturas();

    carregar();
    // Vindo do atalho "Retornos" da tela Operacional: já abre a janela de retornos
    if (location.hash === '#retornos') abrirRetornos();
    else carregarRetornos();
    setInterval(carregar, ATUALIZAR_MS);
    setInterval(() => { if ($('modalRetornos').hidden) carregarRetornos(); }, ATUALIZAR_MS); // contador do botão
    setInterval(() => { relogio(); render(); }, 15000); // atrasos e "em breve" andam com o relógio
    relogio();
});
