// ============================================================
// 📺 PAINEL TV — V.2612061300 (pedido do Ricardo, 06/12/2026)
// Para a TV (Fire TV / navegador Silk): só leitura, sem botões, atualiza a cada minuto.
// Usa as rotas da tela de Saídas: /pendentes, /retornos e /hoje (voltaram hoje).
// Tamanho da letra acompanha a largura da tela (CSS em vw): na TV cabe o mesmo tanto que no computador.
// ============================================================
const ATUALIZAR_MS = 60 * 1000;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const st = { pend: [], agua: [], volta: [], sairam: 0, dif: 0, erro: '', atualizado: null };
const agora = () => new Date(Date.now() + st.dif);
const data = (s) => (s ? new Date(s) : null);
const hhmm = (d) => (d ? String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') : '--:--');
const mesmoDia = (a, b) => a && b && a.toDateString() === b.toDateString();
const nomeCurto = (s) => {
    const p = String(s || '').trim().toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()).split(/\s+/).filter(Boolean);
    return p.length > 2 ? `${p[0]} ${p[p.length - 1]}` : p.join(' ');
};
const duracao = (min) => {
    min = Math.max(0, Math.round(min));
    const h = Math.floor(min / 60), m = min % 60;
    return h ? `${h}h${String(m).padStart(2, '0')}` : `${m} min`;
};
const tipoCurto = (t) => String(t || '').trim().toLowerCase().replace(/^moto aqu[aá]tica$/, 'jet').replace(/(^|\s)\S/g, (c) => c.toUpperCase());

async function buscar(url) {
    const r = await fetch(url, { credentials: 'include', cache: 'no-store' });
    if (r.status === 401) { window.location.href = '/'; throw new Error('sessão expirada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
    return d;
}

async function carregar() {
    const [p, a, h] = await Promise.allSettled([buscar('/api/saidas/pendentes'), buscar('/api/saidas/retornos'), buscar('/api/saidas/hoje')]);
    const erros = [p, a, h].filter((x) => x.status === 'rejected').map((x) => x.reason.message);
    if (p.status === 'fulfilled') {
        st.pend = p.value.saidas;
        if (p.value.agora) st.dif = new Date(p.value.agora) - new Date();
    }
    if (a.status === 'fulfilled') st.agua = a.value.retornos;
    if (h.status === 'fulfilled') { st.volta = h.value.voltaram; st.sairam = h.value.sairam_hoje; }
    st.erro = erros.length ? erros[0] : '';
    if (!erros.length) st.atualizado = agora();
    desenhar();
}

const linhaPessoas = (x) => [
    x.autorizado || x.titular ? `🙋 ${esc(nomeCurto(x.autorizado || x.titular))}` : '',
    x.cota ? `Cota ${esc(x.cota)}` : '',
    x.colaborador ? `👷 ${esc(nomeCurto(x.colaborador))}` : '',
].filter(Boolean).join(' · ');

function itemPend(s) {
    const ag = data(s.agendamento), min = (ag - agora()) / 60000;
    const sit = min < 0 ? ['atrasada', `⏰ ${duracao(-min)}`] : min <= 30 ? ['breve', `em ${duracao(min)}`] : ['', ''];
    const abast = (s.abastecimentos || []).filter((o) => !o.concluida_em && !o.cancelado)
        .map((o) => `<span class="tv-tag abast">⛽ ${o.completar ? 'completar' : esc(o.litros || '?') + ' L'}</span>`).join('');
    return `<div class="tv-item ${sit[0]} ${s.check_ok ? 'pronta' : ''}">
        <div class="tv-l1"><span class="tv-h">${hhmm(ag)}</span><span class="tv-pb">${s.pb ?? ''}</span>
            <span class="tv-emb">${esc(s.embarcacao || 'sem nome')}</span><span class="tv-tipo">${esc(tipoCurto(s.tipo))}</span>
            <span class="tv-tags">${abast}${sit[1] ? `<span class="tv-tag ${sit[0]}">${sit[1]}</span>` : ''}<span class="tv-tag ${s.check_ok ? 'ok' : 'prep'}">${s.check_ok ? '✅ Pronta' : '🔧 Prep.'}</span></span></div>
        <div class="tv-l2">${linhaPessoas(s) || '&nbsp;'}</div>
    </div>`;
}
function itemAgua(s) {
    const sa = data(s.saida);
    return `<div class="tv-item">
        <div class="tv-l1"><span class="tv-h">${hhmm(sa)}</span><span class="tv-pb">${s.pb ?? ''}</span>
            <span class="tv-emb">${esc(s.embarcacao || 'sem nome')}</span><span class="tv-tipo">${esc(tipoCurto(s.tipo))}</span>
            <span class="tv-tags"><span class="tv-tag ${mesmoDia(sa, agora()) ? 'agua' : 'atrasada'}">${mesmoDia(sa, agora()) ? 'há ' + duracao((agora() - sa) / 60000) : 'desde ' + sa.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })}</span></span></div>
        <div class="tv-l2">${linhaPessoas(s) || '&nbsp;'}</div>
    </div>`;
}
function itemVolta(s) {
    const sa = data(s.saida), re = data(s.retorno);
    return `<div class="tv-item volta">
        <div class="tv-l1"><span class="tv-h">${hhmm(re)}</span><span class="tv-pb">${s.pb ?? ''}</span>
            <span class="tv-emb">${esc(s.embarcacao || 'sem nome')}</span><span class="tv-tipo">${esc(tipoCurto(s.tipo))}</span>
            <span class="tv-tags">${sa ? `<span class="tv-tag">saiu ${hhmm(sa)} · ${duracao((re - sa) / 60000)}</span>` : ''}</span></div>
        <div class="tv-l2">${linhaPessoas(s) || '&nbsp;'}</div>
    </div>`;
}

function lista(id, itens, render, vazio, grupos) {
    const el = $(id), topo = el.scrollTop;
    if (!itens.length) { el.innerHTML = `<div class="tv-vazio">${vazio}</div>`; return; }
    el.innerHTML = grupos ? grupos(itens, render) : itens.map(render).join('');
    el.scrollTop = topo;   // a atualização não faz a lista voltar ao começo
}
// A sair: hoje primeiro; amanhã com um título
function gruposPend(itens, render) {
    const hoje = itens.filter((s) => s.hoje), amanha = itens.filter((s) => !s.hoje);
    return hoje.map(render).join('') + (amanha.length ? `<div class="tv-sep">Amanhã até 12h</div>${amanha.map(render).join('')}` : '');
}

function desenhar() {
    const a = agora();
    $('tvHora').textContent = hhmm(a);
    $('tvData').textContent = a.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit' });
    const hoje = st.pend.filter((s) => s.hoje);
    const atras = hoje.filter((s) => data(s.agendamento) < a).length;
    const prontas = st.pend.filter((s) => s.check_ok).length;
    $('tvPilulas').innerHTML = `
        <span class="tv-pil">${hoje.length} a sair hoje</span>
        ${atras ? `<span class="tv-pil atrasada">${atras} atrasada${atras === 1 ? '' : 's'}</span>` : ''}
        <span class="tv-pil ok">${prontas} pronta${prontas === 1 ? '' : 's'}</span>
        <span class="tv-pil agua">${st.agua.length} na água</span>
        <span class="tv-pil">${st.sairam} saíram hoje · ${st.volta.length} voltaram</span>`;
    $('nPend').textContent = st.pend.length; $('nAgua').textContent = st.agua.length; $('nVolta').textContent = st.volta.length;
    lista('lPend', st.pend, itemPend, 'Nenhuma saída pendente.', gruposPend);
    lista('lAgua', st.agua, itemAgua, 'Nenhuma embarcação na água.');
    lista('lVolta', st.volta, itemVolta, 'Ninguém voltou ainda hoje.');
    $('tvRodape').textContent = (st.erro ? `⚠️ Falha ao atualizar: ${st.erro} (nova tentativa em 1 min) · ` : '')
        + (st.atualizado ? `Atualizado às ${hhmm(st.atualizado)}` : '');
    $('tvRodape').classList.toggle('erro', !!st.erro);
}

// Coluna maior que a tela: rola devagar até o fim, espera e volta ao começo
function rolarSozinho() {
    const pausa = new Map();
    setInterval(() => {
        for (const id of ['lPend', 'lAgua', 'lVolta']) {
            const el = $(id), fim = el.scrollHeight - el.clientHeight;
            if (fim <= 2) { el.scrollTop = 0; continue; }
            const p = pausa.get(id) || 0;
            if (p > 0) { pausa.set(id, p - 1); continue; }
            if (el.scrollTop >= fim - 1) { el.scrollTop = 0; pausa.set(id, 60); }   // ~4 s parado no começo
            else { el.scrollTop += 1; if (el.scrollTop >= fim - 1) pausa.set(id, 60); }
        }
    }, 66);
}

// Mantém a tela acesa, se o navegador deixar
async function manterAcesa() {
    try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch { /* sem suporte */ }
}

document.addEventListener('DOMContentLoaded', () => {
    carregar();
    setInterval(carregar, ATUALIZAR_MS);
    setInterval(desenhar, 15000);   // atrasos e "há X min" andam com o relógio
    rolarSozinho();
    manterAcesa();
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') manterAcesa(); });
});
