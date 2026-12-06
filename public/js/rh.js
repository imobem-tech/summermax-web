// ============================================================
// 📅 RH: ESCALA DE FUNCIONÁRIOS — V.2612062100 (rodízio 5x2, sorteio, troca de folga; V.2612062100: vista calendário)
// Escala do mês por local e setor, cadastro (setor, local, padrão) e afastamentos.
// Quem calcula e grava é o servidor (/api/rh).
// ============================================================
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const DIAS_LETRA = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'];
const MESES = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const SIGLA_AFAST = { ferias: 'FÉ', atestado: 'AT', falta: 'FA', licenca: 'LI', outro: 'OU' };
const ICONE_SETOR = { 1: '🚜', 2: '🗂️' };
const diaMs = 864e5;
const paraMs = (s) => Date.parse(s + 'T00:00:00Z');
const deMs = (ms) => new Date(ms).toISOString().slice(0, 10);
const dow = (s) => new Date(paraMs(s)).getUTCDay();
const br = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}` : '');
const brAno = (s) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : '—');
const hojeBR = () => deMs(Date.now() - 3 * 3600e3);
const horas = (hi, hf) => (hi || hf ? `${hi || '?'}–${hf || '?'}` : '');

async function api(url, corpo) {
    const op = { credentials: 'include' };
    if (corpo !== undefined) { op.method = 'POST'; op.headers = { 'Content-Type': 'application/json' }; op.body = JSON.stringify(corpo); }
    const r = await fetch(url, op);
    if (r.status === 401) { window.location.href = '/'; throw new Error('sessão expirada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
    return d;
}

const st = { ano: 0, mes: 0, esc: null, funcs: [], setores: {}, locais: {}, tipos: {}, pode: false, afast: [] };
const funcPorCod = (cod) => st.funcs.find((f) => f.cod === cod);

// ---------- abas
function abrirAba(a) {
    document.querySelectorAll('.aba').forEach((b) => b.classList.toggle('active', b.dataset.aba === a));
    $('abaEscala').hidden = a !== 'escala'; $('abaFuncs').hidden = a !== 'funcs'; $('abaAfast').hidden = a !== 'afast';
    try { localStorage.setItem('rh_aba', a); } catch { /* sem armazenamento */ }
}

// ---------- textos do padrão
function textoPadrao(p) {
    if (!p) return '<span class="rh-cinza">— sem padrão —</span>';
    const c = p.padrao || {};
    if (c.modelo === 'fora') return 'Fora da escala';
    if (c.modelo === 'rodizio') return `Rodízio 5x2 · ${c.domingo}º domingo · ${{ ter: 'alterna, começa terça', qua: 'alterna, começa quarta', so_ter: 'folga fixa terça', so_qua: 'folga fixa quarta', so_qui: 'folga fixa quinta', so_sex: 'folga fixa sexta', so_sab: 'folga fixa sábado' }[c.primeira] || 'alterna, começa terça'}`;
    if (c.modelo === 'ciclo') return `Ciclo ${c.trabalha}x${c.folga}${c.trabalha === 1 && c.folga === 1 ? ' (12x36)' : ''} · início ${brAno(c.inicio)}`;
    const f = c.folgas || [];
    if (!f.length) return 'Todos os dias';
    return `${7 - f.length}x${f.length} · folga ${f.map((d) => DIAS[d]).join(' e ')}`;
}
const nomeGrupo = (f) => `${f.local_nome || st.locais[f.local] || 'Sem local'} · ${f.setor_nome || st.setores[f.setor] || 'sem setor'}`;
const ordemGrupo = (f) => (f.local || 9) * 10 + (f.setor || 9);

// ---------- 📅 escala do mês
function periodoMes() {
    const de = `${st.ano}-${String(st.mes + 1).padStart(2, '0')}-01`;
    const ate = deMs(Date.UTC(st.ano, st.mes + 1, 0));
    return { de, ate };
}
async function carregarEscala() {
    const { de, ate } = periodoMes();
    // o calendário mostra semanas inteiras (domingo a sábado): busca também os dias vizinhos
    const calDe = deMs(paraMs(de) - dow(de) * diaMs), calAte = deMs(paraMs(ate) + (6 - dow(ate)) * diaMs);
    $('mTitulo').textContent = `${MESES[st.mes]} de ${st.ano}`;
    $('grade').innerHTML = '<tbody><tr><td class="rh-vazio">Carregando…</td></tr></tbody>';
    $('cal').innerHTML = '<div class="rh-vazio">Carregando…</div>';
    try { st.cal = await api(`/api/rh/escala?de=${calDe}&ate=${calAte}`); }
    catch (e) { const m = `❌ ${esc(e.message)}`; $('grade').innerHTML = `<tbody><tr><td class="rh-vazio erro">${m}</td></tr></tbody>`; $('cal').innerHTML = `<div class="rh-vazio erro">${m}</div>`; return; }
    // st.esc = só os dias do mês (tabela, ajuste do dia, troca)
    const i0 = st.cal.dias.indexOf(de), i1 = st.cal.dias.indexOf(ate) + 1;
    // só quem tem algum dia na escala dentro do mês (fora da escala o mês todo não aparece)
    const noMes = (f) => f.grade.slice(i0, i1).some((g) => g.sit !== 'fora');
    st.cal = { ...st.cal, funcionarios: st.cal.funcionarios.filter(noMes) };
    st.esc = { ...st.cal, de, ate, dias: st.cal.dias.slice(i0, i1), funcionarios: st.cal.funcionarios.map((f) => ({ ...f, grade: f.grade.slice(i0, i1) })) };
    st.tipos = st.cal.tipos_afast || st.tipos;
    desenhar();
}
function desenhar() {
    $('vistaCal').hidden = st.vista !== 'cal'; $('vistaTab').hidden = st.vista !== 'tab';
    document.querySelectorAll('.rh-vista').forEach((b) => b.classList.toggle('active', b.dataset.vista === st.vista));
    if (st.vista === 'cal') desenharCalendario(); else desenharGrade();
    const fl = $('fLocal').value, fs = $('fSetor').value;
    $('impTitulo').textContent = `Escala de ${MESES[st.mes]} de ${st.ano}` + (fl ? ' · ' + st.locais[fl] : '') + (fs ? ' · ' + st.setores[fs] : '');
}

// ---------- 📆 calendário
const CORES = ['#DCEBFF', '#FFE1E6', '#E2F5E4', '#FFF0C9', '#EDE3FF', '#D9F4F4', '#FFE6D5', '#E8EDC9', '#F6DDF3', '#DDE6EE', '#F3E9DA', '#D6F0E7'];
const corDe = (cod) => { const ord = [...st.funcs].sort((a, b) => a.cod - b.cod).findIndex((f) => f.cod === cod); return CORES[(ord < 0 ? cod : ord) % CORES.length]; };
const SIGLA_GRUPO = (f) => `${f.local === 2 ? 'GRA' : f.local === 1 ? 'CTG' : '?'}·${f.setor === 2 ? 'Adm' : f.setor === 1 ? 'Pát' : '?'}`;
function filtrados(d) {
    const fl = $('fLocal').value, fs = $('fSetor').value;
    return d.funcionarios.filter((f) => (!fl || String(f.local ?? '') === fl) && (!fs || String(f.setor ?? '') === fs))
        .sort((a, b) => ordemGrupo(a) - ordemGrupo(b) || a.nome.localeCompare(b.nome, 'pt-BR'));
}
function desenharCalendario() {
    const d = st.cal; if (!d) return;
    const lista = filtrados(d), hoje = hojeBR(), mes = st.esc.de.slice(0, 7);
    $('calPessoas').innerHTML = lista.length
        ? '<small>Destacar folgas de:</small>' + lista.map((f) => `<button class="rh-pessoa ${st.destaque === f.cod ? 'on' : ''}" data-pessoa="${f.cod}" style="background:${corDe(f.cod)}" title="${esc(nomeGrupo(f))}">${esc(f.nome)}</button>`).join('')
            + (st.destaque ? '<button class="rh-pessoa rh-limpar" data-pessoa="">✕ limpar</button>' : '')
        : '<span class="rh-dica">Nenhum funcionário neste filtro.</span>';
    const grupos = [];
    for (const f of lista) { const k = SIGLA_GRUPO(f); let g = grupos.find((x) => x.k === k); if (!g) grupos.push(g = { k, nome: nomeGrupo(f), membros: [] }); g.membros.push(f); }
    let html = DIAS.map((n, w) => `<div class="rh-cal-cab ${w === 0 || w === 6 ? 'fds' : ''}">${n}</div>`).join('');
    d.dias.forEach((dia, i) => {
        const fora = dia.slice(0, 7) !== mes;
        const folgas = lista.filter((f) => f.grade[i].sit === 'folga');
        const afs = lista.filter((f) => f.grade[i].sit === 'afast');
        const ativos = lista.filter((f) => !['fora', 'sem'].includes(f.grade[i].sit));
        const todos = ativos.length > 0 && folgas.length === ativos.length;
        const destacado = st.destaque && lista.some((f) => f.cod === st.destaque && ['folga', 'afast'].includes(f.grade[i].sit));
        const chip = (f, extra = '') => `<span class="rh-chip ${f.grade[i].aj ? 'aj' : ''} ${st.destaque && st.destaque !== f.cod ? 'apagado' : ''}" data-cod="${f.cod}" style="background:${corDe(f.cod)}" title="${esc(f.nome)} · ${esc(celula(f.grade[i]).tit)}${f.grade[i].aj ? ' (ajuste)' : ''}">${esc(f.nome)}${extra}</span>`;
        let corpo = '';
        if (todos) corpo += '<div class="rh-cal-geral">😴 Folga de todos</div>';
        else if (folgas.length) corpo += `<div class="rh-cal-linha"><span class="rh-ico" title="Folga">😴</span>${folgas.map((f) => chip(f)).join('')}</div>`;
        if (afs.length) corpo += `<div class="rh-cal-linha"><span class="rh-ico" title="Afastamento">🏖️</span>${afs.map((f) => chip(f, ` <b>${SIGLA_AFAST[f.grade[i].tipo] || 'AF'}</b>`)).join('')}</div>`;
        const ajs = lista.filter((f) => f.grade[i].sit === 'trabalho' && f.grade[i].aj);
        if (ajs.length) corpo += `<div class="rh-cal-linha"><span class="rh-ico" title="Trabalha por ajuste">🔁</span>${ajs.map((f) => chip(f)).join('')}</div>`;
        const conta = todos ? '' : grupos.map((g) => {
            const n = g.membros.filter((f) => f.grade[i].sit === 'trabalho').length;
            const prev = g.membros.filter((f) => !['fora', 'sem'].includes(f.grade[i].sit)).length;
            const zero = n === 0 && prev > 0 && !g.membros.every((f) => ['folga', 'fora', 'sem'].includes(f.grade[i].sit));
            return prev ? `<span class="${zero ? 'zero' : ''}" title="${esc(g.nome)}: ${n} de ${prev} trabalhando">${g.k} <b>${n}</b>/${prev}</span>` : '';
        }).join('');
        const cls = ['rh-cal-dia', fora ? 'fora-mes' : 'clic', dia === hoje ? 'hoje' : '', dow(dia) === 0 || dow(dia) === 6 ? 'fds' : '', destacado ? 'destaque' : '', todos ? 'geral' : ''].join(' ');
        html += `<div class="${cls}" data-dia="${dia}"><div class="rh-cal-num">${Number(dia.slice(8))}${dia.slice(8) === '01' || i === 0 ? ` <small>${MESES[+dia.slice(5, 7) - 1].slice(0, 3)}</small>` : ''}</div>${corpo}<div class="rh-cal-conta">${conta}</div></div>`;
    });
    $('cal').innerHTML = html;
}

function abrirResumo(dia) {
    const i = st.esc.dias.indexOf(dia); if (i < 0) return;
    const lista = filtrados(st.esc).filter((f) => f.grade[i].sit !== 'fora');
    const bloco = (titulo, l, txt) => (l.length ? `<h4 class="rh-sub">${titulo} <small>(${l.length})</small></h4><div class="rh-resumo">` + l.map((f) => `<button type="button" class="rh-chip rh-chip-btn ${f.grade[i].aj ? 'aj' : ''}" data-cod="${f.cod}" style="background:${corDe(f.cod)}">${esc(f.nome)} <small>${esc(txt(f))}</small></button>`).join('') + '</div>' : '');
    $('rTitulo').textContent = `📆 ${DIAS[dow(dia)]}, ${brAno(dia)}`;
    $('rCorpo').innerHTML =
        (bloco('✅ Trabalham', lista.filter((f) => f.grade[i].sit === 'trabalho'), (f) => `${SIGLA_GRUPO(f)} ${horas(f.grade[i].hi, f.grade[i].hf)}`)
        + bloco('😴 Folga', lista.filter((f) => f.grade[i].sit === 'folga'), (f) => SIGLA_GRUPO(f))
        + bloco('🏖️ Afastados', lista.filter((f) => f.grade[i].sit === 'afast'), (f) => st.tipos[f.grade[i].tipo] || '')
        + bloco('⚪ Sem padrão', lista.filter((f) => f.grade[i].sit === 'sem'), () => ''))
        || '<p class="rh-dica">Ninguém na escala neste dia.</p>';
    $('rDica').hidden = !st.pode;
    $('rCorpo').dataset.dia = dia;
    $('dlgResumo').showModal();
}

function celula(g) {
    if (g.sit === 'trabalho') return { cls: 'trabalho', txt: 'T', tit: 'Trabalha' + (horas(g.hi, g.hf) ? ' ' + horas(g.hi, g.hf) : '') };
    if (g.sit === 'folga') return { cls: 'folga', txt: 'F', tit: 'Folga' };
    if (g.sit === 'afast') return { cls: 'afast', txt: SIGLA_AFAST[g.tipo] || 'AF', tit: (st.tipos[g.tipo] || 'Afastamento') + (g.obs ? ': ' + g.obs : '') };
    if (g.sit === 'fora') return { cls: 'fora', txt: '', tit: 'Fora da escala' };
    return { cls: 'sem', txt: '·', tit: 'Sem padrão de escala' };
}

function desenharGrade() {
    const d = st.esc; if (!d) return;
    const fl = $('fLocal').value, fs = $('fSetor').value, hoje = hojeBR();
    const lista = d.funcionarios.filter((f) => (!fl || String(f.local ?? '') === fl) && (!fs || String(f.setor ?? '') === fs))
        .sort((a, b) => ordemGrupo(a) - ordemGrupo(b) || a.nome.localeCompare(b.nome, 'pt-BR'));
    const cab = d.dias.map((dia) => {
        const w = dow(dia), cls = [w === 0 || w === 6 ? 'fds' : '', dia === hoje ? 'hoje' : ''].join(' ');
        return `<th class="${cls}"><small>${DIAS_LETRA[w]}</small>${Number(dia.slice(8))}</th>`;
    }).join('');
    if (!lista.length) { $('grade').innerHTML = `<thead><tr><th class="rh-nome">Funcionário</th>${cab}</tr></thead><tbody><tr><td class="rh-vazio" colspan="${d.dias.length + 1}">Nenhum funcionário neste filtro.</td></tr></tbody>`; return; }
    let html = `<thead><tr><th class="rh-nome">Funcionário</th>${cab}</tr></thead><tbody>`;
    let grupoAtual = null, membros = [];
    const fecharGrupo = () => {
        if (!membros.length) return;
        const cont = d.dias.map((_, i) => {
            const n = membros.filter((f) => f.grade[i].sit === 'trabalho').length;
            const todosFolga = membros.every((f) => f.grade[i].sit === 'folga');   // ex.: segunda, folga de todos
            return `<td class="rh-conta ${n === 0 && !todosFolga ? 'zero' : ''}" title="${todosFolga ? 'folga de todos' : n + ' trabalhando'}">${n}</td>`;
        }).join('');
        html += `<tr class="rh-total"><td class="rh-nome">Trabalhando</td>${cont}</tr>`;
        membros = [];
    };
    for (const f of lista) {
        const g = nomeGrupo(f);
        if (g !== grupoAtual) { fecharGrupo(); grupoAtual = g; html += `<tr class="rh-grupo"><td colspan="${d.dias.length + 1}">${ICONE_SETOR[f.setor] || '👤'} ${esc(g)}</td></tr>`; }
        membros.push(f);
        const cels = f.grade.map((x, i) => {
            const c = celula(x), dia = d.dias[i], w = dow(dia);
            const cls = ['rh-dia', c.cls, x.aj ? 'aj' : '', w === 0 || w === 6 ? 'fds' : '', dia === hoje ? 'hoje' : '', st.pode && x.sit !== 'afast' ? 'clic' : ''].join(' ');
            const tit = `${f.nome} · ${DIAS[w]} ${br(dia)}: ${c.tit}${x.aj ? ' (ajuste' + (x.por ? ' de ' + x.por : '') + (x.obs ? ': ' + x.obs : '') + ')' : ''}`;
            return `<td class="${cls}" data-cod="${f.cod}" data-i="${i}" title="${esc(tit)}">${c.txt}</td>`;
        }).join('');
        html += `<tr><td class="rh-nome" title="${esc(textoPadrao(funcPorCod(f.cod)?.padrao_atual).replace(/<[^>]+>/g, ''))}">${esc(f.nome)}${f.inativo ? ' <span class="rh-tag">inativo</span>' : ''}</td>${cels}</tr>`;
    }
    fecharGrupo();
    $('grade').innerHTML = html + '</tbody>';
}

// ---------- ✏️ ajuste de um dia
let diaSel = null;
function abrirDia(cod, i) {
    const f = st.esc.funcionarios.find((x) => x.cod === cod), dia = st.esc.dias[i], g = f.grade[i];
    if (g.sit === 'afast') { alert(`${f.nome} está de ${st.tipos[g.tipo] || 'afastamento'} neste dia. Para mudar, use a aba 🏖️ Férias e afastamentos.`); return; }
    diaSel = { cod, dia };
    const pad = funcPorCod(cod)?.padrao_atual;
    $('dTitulo').textContent = `${f.nome} · ${DIAS[dow(dia)]} ${brAno(dia)}`;
    $('dPadrao').innerHTML = `Agora: <b>${esc(celula(g).tit)}</b> ${g.aj ? `(ajuste${g.por ? ' de ' + esc(g.por) : ''})` : '(pelo padrão)'}<br>Padrão: ${textoPadrao(pad)}`;
    const sit = g.aj ? g.sit : (g.sit === 'trabalho' ? 'folga' : 'trabalho');   // sugere a troca
    document.querySelectorAll('input[name="dSit"]').forEach((r) => { r.checked = r.value === sit; r.closest('label').hidden = r.value === 'padrao' && !g.aj; });
    $('dIni').value = g.hi || pad?.hora_ini || ''; $('dFim').value = g.hf || pad?.hora_fim || '';
    $('dObs').value = g.aj ? g.obs || '' : '';
    $('dMsg').textContent = ''; mostrarHorasDia();
    // 🔁 troca: semana (domingo a sábado) deste dia; mesmo local e setor primeiro
    const dom = deMs(paraMs(dia) - dow(dia) * diaMs);
    $('tSemana').textContent = `Semana de ${br(dom)} a ${br(deMs(paraMs(dom) + 6 * diaMs))}. Os dias de folga dos dois são trocados e a semana de cada um se reorganiza.`;
    const outros = st.esc.funcionarios.filter((x) => x.cod !== cod && !x.inativo);
    const mesmo = outros.filter((x) => x.local === f.local && x.setor === f.setor), resto = outros.filter((x) => !mesmo.includes(x));
    const op = (l) => l.map((x) => `<option value="${x.cod}">${esc(x.nome)}</option>`).join('');
    $('tCom').innerHTML = '<option value="">— escolha —</option>' + (mesmo.length ? `<optgroup label="${esc(nomeGrupo(f))}">${op(mesmo)}</optgroup>` : '') + (resto.length ? `<optgroup label="Outros">${op(resto)}</optgroup>` : '');
    $('tMsg').textContent = '';
    $('dlgDia').showModal();
}
const sitDia = () => document.querySelector('input[name="dSit"]:checked')?.value;
const mostrarHorasDia = () => { $('dHoras').hidden = sitDia() !== 'trabalho'; };
async function trocarFolga() {
    const b = +$('tCom').value; if (!b) { $('tMsg').textContent = 'Escolha com quem trocar.'; return; }
    $('tTrocar').disabled = true; $('tMsg').textContent = 'Trocando…'; $('tMsg').className = 'rh-msg';
    try {
        const r = await api('/api/rh/troca', { cod_a: diaSel.cod, cod_b: b, data: diaSel.dia });
        $('dlgDia').close(); await carregarEscala();
        alert('🔁 Troca gravada.\n' + r.resumo);
    } catch (e) { $('tMsg').textContent = '❌ ' + e.message; $('tMsg').className = 'rh-msg erro'; }
    finally { $('tTrocar').disabled = false; }
}
async function gravarDia() {
    const sit = sitDia(); if (!sit) return;
    $('dGravar').disabled = true; $('dMsg').textContent = 'Gravando…'; $('dMsg').className = 'rh-msg';
    try {
        await api('/api/rh/ajuste', { cod: diaSel.cod, data: diaSel.dia, situacao: sit, hora_ini: $('dIni').value, hora_fim: $('dFim').value, obs: $('dObs').value });
        $('dlgDia').close(); await carregarEscala();
    } catch (e) { $('dMsg').textContent = '❌ ' + e.message; $('dMsg').className = 'rh-msg erro'; }
    finally { $('dGravar').disabled = false; }
}

// ---------- 👷 funcionários
async function carregarFuncs() {
    const d = await api('/api/rh/funcionarios');
    st.funcs = d.funcionarios; st.setores = d.setores; st.locais = d.locais; st.pode = d.pode_alterar;
    desenharFuncs(); preencherSelects();
}
function desenharFuncs() {
    const linhas = [...st.funcs].sort((a, b) => Number(a.inativo) - Number(b.inativo) || a.nome.localeCompare(b.nome, 'pt-BR')).map((f) => {
        const p = f.padrao_atual;
        const fut = f.padrao_futuro ? `<small>a partir de ${brAno(f.padrao_futuro.data)}: ${textoPadrao(f.padrao_futuro)}</small>` : '';
        return `<tr class="${f.inativo ? 'rh-inativo' : ''}">
            <td>${esc(f.nome)}${f.inativo ? ' <span class="rh-tag">inativo</span>' : ''}<small>cód. ${f.cod}</small></td>
            <td>${f.local ? esc(st.locais[f.local]) : '<span class="rh-falta">definir</span>'}</td>
            <td>${f.setor ? esc(st.setores[f.setor]) : '<span class="rh-falta">definir</span>'}</td>
            <td>${textoPadrao(p)}${p ? `<small>desde ${brAno(p.data)}</small>` : ''}${fut}</td>
            <td>${p && p.padrao?.modelo !== 'fora' ? esc(horas(p.hora_ini, p.hora_fim)) || '—' : ''}</td>
            <td>${st.pode ? `<button class="btn btn-sec rh-mini" data-editar="${f.cod}">✏️ Editar</button>` : ''}</td></tr>`;
    }).join('');
    $('tFuncs').innerHTML = `<thead><tr><th>Funcionário</th><th>Local</th><th>Setor</th><th>Padrão da escala</th><th>Horário</th><th></th></tr></thead><tbody>${linhas || '<tr><td class="rh-vazio" colspan="6">Nenhum funcionário cadastrado em Produtos (grupo 2 / subgrupo 9).</td></tr>'}</tbody>`;
}
function preencherSelects() {
    const opL = Object.entries(st.locais).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
    const opS = Object.entries(st.setores).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
    for (const [id, primeiro, op] of [['fLocal', 'Todos os locais', opL], ['fSetor', 'Todos os setores', opS]]) { const v = $(id).value; $(id).innerHTML = `<option value="">${primeiro}</option>${op}`; $(id).value = v; }
    $('fuLocal').innerHTML = `<option value="">— definir —</option>${opL}`;
    $('fuSetor').innerHTML = `<option value="">— definir —</option>${opS}`;
    $('wLocal').innerHTML = `<option value="">Todos os locais</option>${opL}`;
    const ativos = st.funcs.filter((f) => !f.inativo);
    const v = $('aFunc').value;
    $('aFunc').innerHTML = '<option value="">— escolha —</option>' + ativos.map((f) => `<option value="${f.cod}">${esc(f.nome)}</option>`).join('');
    $('aFunc').value = v;
    $('fuSemanal').innerHTML = '<small>Dias de <b>folga</b>:</small>' + DIAS.map((n, i) => `<label><input type="checkbox" data-folga="${i}"> ${n}</label>`).join('');
}

let funcSel = null;
function abrirFunc(cod) {
    const f = funcPorCod(cod); funcSel = f;
    $('fTitulo').textContent = `👷 ${f.nome} (cód. ${f.cod})`;
    $('fuLocal').value = f.local ?? ''; $('fuSetor').value = f.setor ?? '';
    const p = f.padrao_futuro || f.padrao_atual, c = p?.padrao || { modelo: 'rodizio', domingo: 1, primeira: 'ter' };
    document.querySelectorAll('input[name="fuModelo"]').forEach((r) => { r.checked = r.value === c.modelo; });
    document.querySelectorAll('[data-folga]').forEach((x) => { x.checked = (c.folgas || []).includes(+x.dataset.folga); });
    $('fuDom').value = String(c.domingo || 1); $('fuPrimeira').value = c.primeira || 'ter';
    $('fuTrab').value = c.trabalha || 1; $('fuFolga').value = c.folga || 1; $('fuInicio').value = c.inicio || hojeBR();
    $('fuIni').value = p?.hora_ini || ''; $('fuFim').value = p?.hora_fim || '';
    // sem padrão: começa no 1º dia do mês, para o mês atual já aparecer preenchido
    $('fuDesde').value = f.padrao_atual ? hojeBR() : hojeBR().slice(0, 8) + '01';
    $('fuMudaPadrao').checked = !f.padrao_atual; $('fuPadrao').hidden = !!f.padrao_atual;
    $('fuHist').innerHTML = f.padroes.length ? '<small>Histórico de padrões:</small><ul>' + [...f.padroes].reverse().map((x) => `<li>desde ${brAno(x.data)}: ${textoPadrao(x)} ${esc(horas(x.hora_ini, x.hora_fim))} <span class="rh-cinza">(${esc(x.criado_por || '')})</span></li>`).join('') + '</ul>' : '';
    $('fuMsg').textContent = ''; mostrarModelo();
    $('dlgFunc').showModal();
}
const modeloSel = () => document.querySelector('input[name="fuModelo"]:checked')?.value;
function mostrarModelo() {
    const m = modeloSel();
    $('fuSemanal').hidden = m !== 'semanal'; $('fuCiclo').hidden = m !== 'ciclo'; $('fuRodizio').hidden = m !== 'rodizio';
    $('fuIni').closest('label').hidden = m === 'fora'; $('fuFim').closest('label').hidden = m === 'fora';
}
async function gravarFunc() {
    const corpo = { setor: $('fuSetor').value, local: $('fuLocal').value };
    if ($('fuMudaPadrao').checked) {
        const m = modeloSel();
        corpo.padrao = { modelo: m, desde: $('fuDesde').value, hora_ini: $('fuIni').value, hora_fim: $('fuFim').value };
        if (m === 'semanal') corpo.padrao.folgas = [...document.querySelectorAll('[data-folga]:checked')].map((x) => +x.dataset.folga);
        if (m === 'rodizio') Object.assign(corpo.padrao, { domingo: +$('fuDom').value, primeira: $('fuPrimeira').value });
        if (m === 'ciclo') Object.assign(corpo.padrao, { trabalha: +$('fuTrab').value, folga: +$('fuFolga').value, inicio: $('fuInicio').value });
    }
    $('fuGravar').disabled = true; $('fuMsg').textContent = 'Gravando…'; $('fuMsg').className = 'rh-msg';
    try {
        await api(`/api/rh/funcionarios/${funcSel.cod}`, corpo);
        $('dlgFunc').close(); await carregarFuncs(); await carregarEscala();
    } catch (e) { $('fuMsg').textContent = '❌ ' + e.message; $('fuMsg').className = 'rh-msg erro'; }
    finally { $('fuGravar').disabled = false; }
}

// ---------- 🏖️ afastamentos
async function carregarAfast() {
    const d = await api('/api/rh/afastamentos' + ($('aTodos').checked ? '?todos=1' : ''));
    st.afast = d.afastamentos; st.tipos = d.tipos;
    if (!$('aTipo').options.length) $('aTipo').innerHTML = Object.entries(d.tipos).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('');
    const linhas = st.afast.map((a) => {
        const n = Math.round((paraMs(a.fim) - paraMs(a.inicio)) / diaMs) + 1;
        return `<tr><td>${esc(funcPorCod(a.cod)?.nome || '#' + a.cod)}</td><td>${esc(a.tipo_nome)}</td><td>${brAno(a.inicio)}</td><td>${brAno(a.fim)}</td><td class="n">${n}</td>
            <td class="rh-obs">${esc(a.obs || '')}<small>${esc(a.criado_por || '')}</small></td>
            <td>${st.pode ? `<button class="btn btn-sec rh-mini" data-excluir="${a.id}">Excluir</button>` : ''}</td></tr>`;
    }).join('');
    $('tAfast').innerHTML = `<thead><tr><th>Funcionário</th><th>Tipo</th><th>De</th><th>Até</th><th class="n">Dias</th><th>Observação</th><th></th></tr></thead><tbody>${linhas || '<tr><td class="rh-vazio" colspan="7">Nenhum afastamento.</td></tr>'}</tbody>`;
}
async function gravarAfast() {
    $('aGravar').disabled = true; $('aMsg').textContent = 'Gravando…'; $('aMsg').className = 'rh-msg';
    try {
        await api('/api/rh/afastamentos', { cod: +$('aFunc').value || null, tipo: $('aTipo').value, inicio: $('aIni').value, fim: $('aFim').value || $('aIni').value, obs: $('aObs').value });
        $('aMsg').textContent = '✅ Gravado.'; $('aMsg').className = 'rh-msg ok';
        ['aIni', 'aFim', 'aObs'].forEach((id) => { $(id).value = ''; });
        await carregarAfast(); await carregarEscala();
    } catch (e) { $('aMsg').textContent = '❌ ' + e.message; $('aMsg').className = 'rh-msg erro'; }
    finally { $('aGravar').disabled = false; }
}

// ---------- 🎲 sorteio do rodízio
let sorteio = null;
function abrirSorteio() {
    const h = hojeBR(), prox = new Date(Date.UTC(+h.slice(0, 4), +h.slice(5, 7), 1)).toISOString().slice(0, 7);
    $('sMes').value = $('sMes').value || prox;
    sorteio = null; $('sResultado').innerHTML = ''; $('sGravar').disabled = true; $('sMsg').textContent = '';
    $('dlgSorteio').showModal();
}
async function sortear() {
    $('sSortear').disabled = true; $('sMsg').textContent = 'Sorteando…'; $('sMsg').className = 'rh-msg';
    try {
        const d = await api('/api/rh/sorteio', { mes: $('sMes').value, hora_ini: $('sIni').value, hora_fim: $('sFim').value });
        sorteio = d;
        const doms = d.domingos.map((x, i) => `${i + 1}º ${br(x)}`).join(' · ');
        let html = `<p class="rh-dica">Domingos de ${MESES[+d.mes.slice(5) - 1]}: ${doms}${d.domingos.length > 4 ? ' (o 5º fica sem folga programada)' : ''}</p>`;
        if (!d.grupos.length) html += '<div class="rh-aviso">Nenhum funcionário com local e setor definidos. Complete na aba 👷 Funcionários.</div>';
        for (const g of d.grupos) {
            html += `<h4 class="rh-sub">${esc(g.nome)}</h4><table class="rh-tabela"><thead><tr><th>Funcionário</th><th>Domingo de folga</th><th>1ª semana: 2ª folga</th></tr></thead><tbody>`
                + g.itens.map((x) => `<tr><td>${esc(x.nome)}</td><td>${x.domingo}º domingo${x.data_domingo ? ` (${br(x.data_domingo)})` : ''}</td><td>${x.primeira === 'qua' ? 'quarta' : 'terça'}</td></tr>`).join('')
                + '</tbody></table>';
        }
        if (d.sem_local_setor.length) html += `<div class="rh-aviso">⚠️ Fora do sorteio por falta de local ou setor: ${esc(d.sem_local_setor.join(', '))}.</div>`;
        $('sResultado').innerHTML = html;
        $('sGravar').disabled = !d.grupos.length; $('sMsg').textContent = '';
        $('sSortear').textContent = '🎲 Sortear de novo';
    } catch (e) { $('sMsg').textContent = '❌ ' + e.message; $('sMsg').className = 'rh-msg erro'; }
    finally { $('sSortear').disabled = false; }
}
async function gravarSorteio() {
    if (!sorteio) return;
    const proposta = sorteio.grupos.flatMap((g) => g.itens.map((x) => ({ cod: x.cod, domingo: x.domingo, primeira: x.primeira })));
    if (!confirm(`Gravar o rodízio para ${proposta.length} funcionário(s), valendo de ${MESES[+sorteio.mes.slice(5) - 1]}/${sorteio.mes.slice(0, 4)} em diante?`)) return;
    $('sGravar').disabled = true; $('sMsg').textContent = 'Gravando…'; $('sMsg').className = 'rh-msg';
    try {
        await api('/api/rh/sorteio', { mes: sorteio.mes, hora_ini: $('sIni').value, hora_fim: $('sFim').value, gravar: true, proposta });
        $('dlgSorteio').close();
        st.ano = +sorteio.mes.slice(0, 4); st.mes = +sorteio.mes.slice(5) - 1;
        await carregarFuncs(); await carregarEscala();
    } catch (e) { $('sMsg').textContent = '❌ ' + e.message; $('sMsg').className = 'rh-msg erro'; $('sGravar').disabled = false; }
}

// ---------- 📲 texto do WhatsApp
function abrirWpp() {
    const hoje = hojeBR(), w = dow(hoje);
    const seg = deMs(paraMs(hoje) + ((w === 0 ? 1 : 8 - w) % 7) * diaMs);   // próxima segunda (ou hoje, se segunda)
    $('wDe').value = w === 1 ? hoje : seg; $('wAte').value = deMs(paraMs($('wDe').value) + 6 * diaMs);
    $('wLocal').value = $('fLocal').value;
    $('wMsg').textContent = ''; $('dlgWpp').showModal(); montarWpp();
}
async function montarWpp() {
    const de = $('wDe').value, ate = $('wAte').value;
    if (!de || !ate || ate < de) { $('wTexto').value = 'Escolha o período.'; return; }
    $('wTexto').value = 'Montando…';
    let d;
    try { d = await api(`/api/rh/escala?de=${de}&ate=${ate}`); } catch (e) { $('wTexto').value = '❌ ' + e.message; return; }
    const fl = $('wLocal').value, comFolga = $('wFolgas').checked;
    const locais = fl ? [fl] : [...new Set(d.funcionarios.map((f) => String(f.local ?? '')))].sort((a, b) => (a || '9').localeCompare(b || '9'));
    const blocos = [];
    for (const l of locais) {
        const fs = d.funcionarios.filter((f) => String(f.local ?? '') === l).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
        if (!fs.length) continue;
        let t = `📅 *ESCALA ${(d.locais[l] || 'SEM LOCAL').toUpperCase()}*\n_${brAno(de)} a ${brAno(ate)}_`;
        d.dias.forEach((dia, i) => {
            t += `\n\n*${DIAS[dow(dia)].toUpperCase()} ${br(dia)}*`;
            for (const s of ['1', '2', '']) {
                const trab = fs.filter((f) => String(f.setor ?? '') === s && f.grade[i].sit === 'trabalho');
                if (trab.length) t += `\n${ICONE_SETOR[s] || '👤'} ${s ? d.setores[s] : 'Sem setor'}: ` + trab.map((f) => f.nome + (horas(f.grade[i].hi, f.grade[i].hf) ? ` ${horas(f.grade[i].hi, f.grade[i].hf)}` : '')).join(', ');
            }
            if (comFolga) {
                const fol = fs.filter((f) => f.grade[i].sit === 'folga');
                if (fol.length) t += `\n😴 Folga: ${fol.map((f) => f.nome).join(', ')}`;
            }
            const af = fs.filter((f) => f.grade[i].sit === 'afast');
            if (af.length) t += '\n🏖️ ' + af.map((f) => `${f.nome} (${(d.tipos_afast[f.grade[i].tipo] || 'afastado').toLowerCase()})`).join(', ');
        });
        blocos.push(t);
    }
    $('wTexto').value = blocos.join('\n\n────────────\n\n') || 'Ninguém na escala neste período.';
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

    const h = hojeBR(); st.ano = +h.slice(0, 4); st.mes = +h.slice(5, 7) - 1;
    const mudarMes = (n) => { const x = new Date(Date.UTC(st.ano, st.mes + n, 1)); st.ano = x.getUTCFullYear(); st.mes = x.getUTCMonth(); carregarEscala(); };
    $('mAnt').addEventListener('click', () => mudarMes(-1));
    $('mProx').addEventListener('click', () => mudarMes(1));
    $('mHoje').addEventListener('click', () => { const t = hojeBR(); st.ano = +t.slice(0, 4); st.mes = +t.slice(5, 7) - 1; carregarEscala(); });
    ['fLocal', 'fSetor'].forEach((id) => $(id).addEventListener('change', () => { desenhar(); try { localStorage.setItem('rh_' + id, $(id).value); } catch { /* */ } }));
    $('grade').addEventListener('click', (ev) => { const td = ev.target.closest('td.clic'); if (td) abrirDia(+td.dataset.cod, +td.dataset.i); });
    // 📆 calendário
    try { st.vista = localStorage.getItem('rh_vista') || 'cal'; } catch { st.vista = 'cal'; }
    document.querySelectorAll('.rh-vista').forEach((b) => b.addEventListener('click', () => { st.vista = b.dataset.vista; try { localStorage.setItem('rh_vista', st.vista); } catch { /* */ } desenhar(); }));
    $('calPessoas').addEventListener('click', (ev) => { const b = ev.target.closest('[data-pessoa]'); if (!b) return; const c = +b.dataset.pessoa || null; st.destaque = st.destaque === c ? null : c; desenharCalendario(); });
    $('cal').addEventListener('click', (ev) => {
        const dia = ev.target.closest('.rh-cal-dia.clic')?.dataset.dia; if (!dia) return;
        const chip = ev.target.closest('.rh-chip');
        if (chip && st.pode) abrirDia(+chip.dataset.cod, st.esc.dias.indexOf(dia)); else abrirResumo(dia);
    });
    $('rCorpo').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-cod]'); if (!b || !st.pode) return;
        const dia = $('rCorpo').dataset.dia; $('dlgResumo').close(); abrirDia(+b.dataset.cod, st.esc.dias.indexOf(dia));
    });
    $('rFechar').addEventListener('click', () => $('dlgResumo').close());
    $('bImprimir').addEventListener('click', () => window.print());
    $('bWpp').addEventListener('click', abrirWpp);

    // diálogo do dia
    document.querySelectorAll('input[name="dSit"]').forEach((r) => r.addEventListener('change', mostrarHorasDia));
    $('dCancelar').addEventListener('click', () => $('dlgDia').close());
    $('dGravar').addEventListener('click', gravarDia);
    $('tTrocar').addEventListener('click', trocarFolga);
    $('bSortear').addEventListener('click', abrirSorteio);
    $('sSortear').addEventListener('click', sortear);
    $('sGravar').addEventListener('click', gravarSorteio);
    $('sFechar').addEventListener('click', () => $('dlgSorteio').close());
    // diálogo do funcionário
    $('tFuncs').addEventListener('click', (ev) => { const b = ev.target.closest('[data-editar]'); if (b) abrirFunc(+b.dataset.editar); });
    $('fuMudaPadrao').addEventListener('change', () => { $('fuPadrao').hidden = !$('fuMudaPadrao').checked; });
    document.querySelectorAll('input[name="fuModelo"]').forEach((r) => r.addEventListener('change', mostrarModelo));
    $('fuCancelar').addEventListener('click', () => $('dlgFunc').close());
    $('fuGravar').addEventListener('click', gravarFunc);
    // afastamentos
    $('aGravar').addEventListener('click', gravarAfast);
    $('aIni').addEventListener('change', () => { if (!$('aFim').value || $('aFim').value < $('aIni').value) $('aFim').value = $('aIni').value; });
    $('aTodos').addEventListener('change', carregarAfast);
    $('tAfast').addEventListener('click', async (ev) => {
        const b = ev.target.closest('[data-excluir]'); if (!b) return;
        if (!confirm('Excluir este afastamento? Os dias voltam a seguir o padrão da escala.')) return;
        try { await api(`/api/rh/afastamentos/${b.dataset.excluir}/excluir`, {}); await carregarAfast(); await carregarEscala(); }
        catch (e) { alert('❌ ' + e.message); }
    });
    // WhatsApp
    ['wDe', 'wAte', 'wLocal', 'wFolgas'].forEach((id) => $(id).addEventListener('change', montarWpp));
    $('wFechar').addEventListener('click', () => $('dlgWpp').close());
    $('wCopiar').addEventListener('click', async () => {
        try { await navigator.clipboard.writeText($('wTexto').value); $('wMsg').textContent = '✅ Copiado. Cole no grupo do WhatsApp.'; $('wMsg').className = 'rh-msg ok'; }
        catch { $('wTexto').select(); document.execCommand('copy'); $('wMsg').textContent = '✅ Copiado.'; }
    });

    try {
        await carregarFuncs();
        await carregarAfast();
    } catch (e) { $('rhAviso').innerHTML = `<div class="rh-aviso">❌ ${esc(e.message)}</div>`; return; }
    try { ['fLocal', 'fSetor'].forEach((id) => { $(id).value = localStorage.getItem('rh_' + id) || ''; }); } catch { /* */ }
    if (!st.pode) { document.querySelectorAll('[data-so-alterar]').forEach((b) => b.remove()); $('afNovo').remove(); $('dicaClique').textContent = 'Somente consulta.'; }
    const faltam = st.funcs.filter((f) => !f.inativo && (!f.local || !f.setor || !f.padrao_atual)).length;
    if (faltam && st.pode) $('rhAviso').innerHTML = `<div class="rh-aviso">⚠️ ${faltam} funcionário(s) sem local, setor ou padrão de escala. Complete na aba <b>👷 Funcionários</b> (botão ✏️ Editar).</div>`;
    await carregarEscala();
    let aba = 'escala'; try { aba = localStorage.getItem('rh_aba') || 'escala'; } catch { /* */ }
    abrirAba(document.querySelector(`.aba[data-aba="${aba}"]`) ? aba : 'escala');
});
