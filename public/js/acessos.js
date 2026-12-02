// ============================================================
// 🔐 ACESSOS POR MENU — V.2612021700 (tela Usuários e acessos, em tela cheia)
// Esquerda: usuários. Direita: os grupos de menus lado a lado, cada menu com "Ver" e "Alterar"
// e as ações especiais em "chips" logo abaixo. Marcar / desmarcar todos (geral e por grupo),
// duplicar de outro usuário, voltar ao padrão do nível. SUPER_ADMIN e MASTER_GRUPO têm sempre tudo.
// O catálogo vem do servidor (config/acessos.js): menu novo cadastrado lá aparece aqui sozinho.
// ============================================================
(function () {
    const ac = { cat: null, usuarios: [], id: null, dados: null, atual: {}, original: '', podeAlterar: false, voltarPadrao: false };
    const $ = (id) => document.getElementById(id);
    const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const NIVEL_TXT = { SUPER_ADMIN: 'Super Admin', MASTER_GRUPO: 'Master Grupo', ADMIN_EMPRESA: 'Administrador', OPERADOR: 'Operador', FINANCEIRO: 'Financeiro', CONSULTA: 'Consulta' };

    async function api(url, opcoes = {}) {
        const r = await fetch(url, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...opcoes });
        if (r.status === 401) { window.location.href = '/'; throw new Error('sessão expirada'); }
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || d.erro || `erro ${r.status}`);
        return d;
    }
    const msg = (t, tipo = '') => { const m = $('acMsg'); m.textContent = t; m.className = 'ac-msg ' + tipo; };
    const ordenar = (o) => Object.keys(o).sort().reduce((r, k) => { r[k] = o[k]; return r; }, {});
    const blocos = () => ac.cat.catalogo.map((b) => ({ grupo: b.grupo || 'Geral', itens: b.itens || [b] }));
    const todosMenus = () => blocos().flatMap((b) => b.itens);
    const mudou = () => !!ac.id && JSON.stringify(ordenar(ac.atual)) !== ac.original;

    // ---------- lista de usuários (coluna da esquerda)
    async function carregarUsuarios(abrirId) {
        try { ac.usuarios = (await api('/api/usuarios')).usuarios || []; }
        catch (e) { $('acUsuarios').innerHTML = `<p class="ac-erro">❌ ${esc(e.message)}</p>`; return; }
        desenharLista();
        if (abrirId) trocarUsuario(Number(abrirId));
    }
    window.recarregarUsuariosAcessos = (abrirId) => carregarUsuarios(abrirId);

    function desenharLista() {
        const q = $('acFiltro').value.trim().toLowerCase();
        const lista = ac.usuarios.filter((u) => !q || `${u.nome} ${u.email} ${NIVEL_TXT[u.nivel_acesso] || ''}`.toLowerCase().includes(q));
        $('acUsuarios').innerHTML = lista.map((u) => `
            <button type="button" class="us-item ${u.id_usuario === ac.id ? 'ativo' : ''} ${u.ativo ? '' : 'inativo'}" data-us="${u.id_usuario}">
                <b>${esc(u.nome)}</b><small>${esc(u.email)}</small>
                <span class="us-niv n-${esc(String(u.nivel_acesso).toLowerCase())}">${esc(NIVEL_TXT[u.nivel_acesso] || u.nivel_acesso)}</span>${u.ativo ? '' : '<span class="us-niv n-inativo">inativo</span>'}
            </button>`).join('') || '<p class="us-vazio">Nenhum usuário.</p>';
    }

    async function iniciar() {
        if (!$('acessosCard')) return;
        try { ac.cat = await api('/api/usuarios/acessos/catalogo'); ac.podeAlterar = ac.cat.pode_alterar; }
        catch (e) { $('acUsuarios').innerHTML = `<p class="ac-erro">❌ ${esc(e.message)}</p>`; return; }
        $('acFiltro').addEventListener('input', desenharLista);
        $('acUsuarios').addEventListener('click', (ev) => { const b = ev.target.closest('[data-us]'); if (b) trocarUsuario(Number(b.dataset.us)); });
        $('acCorpo').addEventListener('change', aoMarcar);
        $('acCorpo').addEventListener('click', aoClicar);
        $('acBarra').addEventListener('click', aoClicar);
        window.addEventListener('beforeunload', (ev) => { if (mudou()) { ev.preventDefault(); ev.returnValue = ''; } });
        await carregarUsuarios(Number(new URLSearchParams(location.search).get('acessos')) || null);
    }

    async function trocarUsuario(id) {
        if (id === ac.id) return;
        if (mudou() && !window.confirm('Há mudanças não salvas nos acessos. Descartar?')) return;
        ac.id = id; ac.dados = null; ac.voltarPadrao = false; msg('');
        desenharLista();
        $('acVazio').hidden = true; $('acBarra').hidden = true;
        $('acCorpo').innerHTML = '<p class="us-vazio">Carregando…</p>';
        try { ac.dados = await api(`/api/usuarios/${id}/acessos`); } catch (e) { $('acCorpo').innerHTML = `<p class="ac-erro">❌ ${esc(e.message)}</p>`; return; }
        ac.atual = { ...ac.dados.acessos };
        ac.original = JSON.stringify(ordenar(ac.atual));
        desenhar();
    }

    // ---------- painel de acessos (direita, em colunas)
    function desenhar() {
        const d = ac.dados, total = d.total, trava = total || !ac.podeAlterar;
        $('acBarra').hidden = false;
        $('acQuem').innerHTML = `<b>${esc(d.usuario.nome)}</b> <span class="us-niv n-${esc(String(d.usuario.nivel_acesso).toLowerCase())}">${esc(NIVEL_TXT[d.usuario.nivel_acesso] || '')}</span>
            <small>${total ? '🔓 acesso total' : d.personalizado ? '✏️ personalizado' : '📐 padrão do nível'}</small>`;
        $('acCopiarDe').innerHTML = '<option value="">— usuário —</option>' + ac.usuarios.filter((u) => u.id_usuario !== ac.id)
            .map((u) => `<option value="${u.id_usuario}">${esc(u.nome)} (${esc(NIVEL_TXT[u.nivel_acesso] || u.nivel_acesso)})</option>`).join('');
        $('acPadraoNivel').textContent = NIVEL_TXT[d.usuario.nivel_acesso] || d.usuario.nivel_acesso;
        $('acBarra').querySelectorAll('button, select').forEach((b) => { b.disabled = trava; });
        // 📱 celular (WhatsApp) do "esqueci minha senha": vale também para quem tem acesso total
        const cel = ac.usuarios.find((u) => u.id_usuario === ac.id)?.telefone || '';
        $('acQuem').insertAdjacentHTML('beforeend', `<span class="ac-cel" title="Celular (WhatsApp) para o Esqueci minha senha">📱 <input type="tel" id="acCel" value="${esc(cel)}" placeholder="sem celular" ${ac.podeAlterar ? '' : 'disabled'}><button type="button" id="acCelSalvar" ${ac.podeAlterar ? '' : 'disabled'}>Salvar</button></span>`);
        const dis = trava ? 'disabled' : '';
        const menu = (m) => {
            const v = ac.atual[m.chave];
            const chips = (m.acoes || []).map((a) => `<label class="ac-chip ${ac.atual[a.chave] === 'sim' ? 'on' : ''}" title="Ação especial">
                <input type="checkbox" data-acao="${a.chave}" data-menu="${m.chave}" ${ac.atual[a.chave] === 'sim' ? 'checked' : ''} ${dis}> ${esc(a.titulo)}</label>`).join('');
            return `<div class="ac-item ${v ? 'on' : ''}">
                <div class="ac-linha">
                    <label class="ac-cx" title="Ver (consultar)"><input type="checkbox" data-ver="${m.chave}" ${v ? 'checked' : ''} ${dis}>👁️</label>
                    <label class="ac-cx" title="Alterar (gravar)"><input type="checkbox" data-alt="${m.chave}" ${v === 'alterar' ? 'checked' : ''} ${dis}>✏️</label>
                    <span class="ac-nome">${esc(m.titulo)}</span>
                </div>${chips ? `<div class="ac-chips">${chips}</div>` : ''}</div>`;
        };
        $('acCorpo').innerHTML = `
            ${total ? '<div class="ac-situacao">🔓 <b>Acesso total</b> (Super Admin / Master Grupo): tem sempre tudo e não se configura.</div>' : ''}
            ${!ac.podeAlterar && !total ? '<div class="ac-situacao">Seu usuário só pode consultar os acessos.</div>' : ''}
            <div class="ac-grade">${blocos().map((b, i) => `
                <section class="ac-grupo ${b.itens.length > 6 ? 'largo' : ''}">
                    <header><span>${esc(b.grupo)}</span>
                        ${trava ? '' : `<span class="ac-grupo-bt"><button type="button" data-grupo="${i}" data-modo="alterar" title="Ver e alterar tudo do grupo">✅</button><button type="button" data-grupo="${i}" data-modo="ver" title="Só ver tudo do grupo">👁️</button><button type="button" data-grupo="${i}" data-modo="nada" title="Desmarcar o grupo">☐</button></span>`}
                    </header>
                    <div class="ac-itens">${b.itens.map(menu).join('')}</div>
                </section>`).join('')}
            </div>
            <div class="ac-legenda">👁️ Ver = abre e consulta · ✏️ Alterar = lança, edita, fecha e cancela · as etiquetas embaixo de cada menu são ações especiais</div>`;
        atualizarBotao();
    }

    function atualizarBotao() {
        const m = mudou();
        $('acSalvar').disabled = !m || ac.dados?.total || !ac.podeAlterar;
        $('acSalvar').textContent = m ? '💾 Salvar acessos *' : '💾 Salvar acessos';
        $('acContagem').textContent = `${todosMenus().filter((x) => ac.atual[x.chave]).length}/${todosMenus().length} menus`;
    }

    // regras: Alterar marca Ver; tirar Ver tira Alterar e as ações; ação marca Ver
    function aoMarcar(ev) {
        const t = ev.target;
        const acoesDe = (k) => (todosMenus().find((m) => m.chave === k)?.acoes || []);
        if (t.dataset.ver) {
            const k = t.dataset.ver;
            if (t.checked) ac.atual[k] = ac.atual[k] || 'ver';
            else { delete ac.atual[k]; acoesDe(k).forEach((a) => delete ac.atual[a.chave]); }
        } else if (t.dataset.alt) {
            const k = t.dataset.alt;
            if (t.checked) ac.atual[k] = 'alterar'; else if (ac.atual[k]) ac.atual[k] = 'ver';
        } else if (t.dataset.acao) {
            if (t.checked) { ac.atual[t.dataset.acao] = 'sim'; if (!ac.atual[t.dataset.menu]) ac.atual[t.dataset.menu] = 'ver'; }
            else delete ac.atual[t.dataset.acao];
        } else return;
        desenhar();
    }

    function aplicarEm(menus, modo) {
        for (const m of menus) {
            if (modo === 'nada') { delete ac.atual[m.chave]; (m.acoes || []).forEach((a) => delete ac.atual[a.chave]); }
            else {
                ac.atual[m.chave] = modo;
                (m.acoes || []).forEach((a) => { if (modo === 'alterar') ac.atual[a.chave] = 'sim'; else delete ac.atual[a.chave]; });
            }
        }
        desenhar();
    }

    function aoClicar(ev) {
        const g = ev.target.closest('[data-grupo]');
        if (g) { aplicarEm(blocos()[Number(g.dataset.grupo)].itens, g.dataset.modo); return; }
        const id = ev.target.id;
        if (id === 'acTudo') aplicarEm(todosMenus(), 'alterar');
        else if (id === 'acTudoVer') aplicarEm(todosMenus(), 'ver');
        else if (id === 'acNada') { if (window.confirm('Desmarcar TODOS os acessos deste usuário?')) aplicarEm(todosMenus(), 'nada'); }
        else if (id === 'acCopiar') copiarDe();
        else if (id === 'acPadrao') voltarPadrao();
        else if (id === 'acSalvar') salvar();
        else if (id === 'acCelSalvar') salvarCelular();
    }

    async function salvarCelular() {
        const tel = $('acCel').value.trim();
        try {
            const r = await api(`/api/usuarios/${ac.id}/telefone`, { method: 'PUT', body: JSON.stringify({ telefone: tel }) });
            const u = ac.usuarios.find((x) => x.id_usuario === ac.id); if (u) u.telefone = r.telefone;
            msg(r.telefone ? `📱 Celular salvo: ${r.telefone}` : '📱 Celular apagado.', 'ok');
        } catch (e) { msg('❌ ' + e.message, 'erro'); }
    }

    async function copiarDe() {
        const de = Number($('acCopiarDe').value);
        if (!de) { msg('Escolha de qual usuário copiar.', 'erro'); return; }
        try {
            const d = await api(`/api/usuarios/${de}/acessos`);
            ac.atual = { ...d.acessos };
            desenhar();
            msg(`📋 Acessos copiados de ${d.usuario.nome}. Confira e clique em Salvar.`, 'ok');
        } catch (e) { msg('❌ ' + e.message, 'erro'); }
    }

    function voltarPadrao() {
        const nivel = ac.dados.usuario.nivel_acesso;
        ac.atual = { ...(ac.cat.padroes[nivel] || {}) };
        ac.voltarPadrao = true;
        desenhar();
        msg(`📐 Marcado o padrão do nível ${NIVEL_TXT[nivel] || nivel}. Clique em Salvar para confirmar.`, 'ok');
    }

    async function salvar() {
        const u = ac.dados.usuario;
        const n = todosMenus().filter((x) => ac.atual[x.chave]).length;
        if (!window.confirm(`Salvar os acessos de ${u.nome}?\n\n${n} menus liberados.\nVale em poucos segundos, sem precisar sair e entrar.`)) return;
        const b = $('acSalvar'); b.disabled = true; b.textContent = 'Salvando…';
        try {
            const padrao = ac.cat.padroes[u.nivel_acesso] || {};
            const igualPadrao = JSON.stringify(ordenar({ ...padrao })) === JSON.stringify(ordenar(ac.atual));
            const r = await api(`/api/usuarios/${u.id_usuario}/acessos`, { method: 'PUT', body: JSON.stringify(ac.voltarPadrao && igualPadrao ? { padrao: true } : { acessos: ac.atual }) });
            ac.voltarPadrao = false;
            ac.dados.personalizado = r.personalizado;
            ac.atual = { ...r.acessos };
            ac.original = JSON.stringify(ordenar(ac.atual));
            desenhar();
            msg(`✅ Acessos de ${u.nome} salvos.`, 'ok');
        } catch (e) { atualizarBotao(); msg('❌ ' + e.message, 'erro'); }
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar); else iniciar();
})();
