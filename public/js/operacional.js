// ============================================================
// TELA PRINCIPAL DO ACESSO OPERACIONAL — V.2611291400
// Atalhos para as telas dos funcionários + números do momento.
// Só consulta: nada é gravado por esta tela.
// ============================================================

const $ = (id) => document.getElementById(id);
const ADMINS = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA'];
// 🔐 Acesso por menu (V.2612021500): carregado de /api/usuarios/me/acessos na abertura da tela
let ACS = {};
const pd = (k, tipo = 'ver') => (tipo === 'sim' ? ACS[k] === 'sim' : tipo === 'alterar' ? ACS[k] === 'alterar' : ACS[k] === 'ver' || ACS[k] === 'alterar');
let difRelogio = 0; // diferença para a hora do servidor (Brasília)

const agora = () => new Date(Date.now() + difRelogio);
const doisDig = (n) => String(n).padStart(2, '0');
const hojeISO = () => { const d = agora(); return `${d.getFullYear()}-${doisDig(d.getMonth() + 1)}-${doisDig(d.getDate())}`; };

function relogio() {
    const d = agora();
    $('relogio').textContent = `${doisDig(d.getHours())}:${doisDig(d.getMinutes())}`;
    $('dataHoje').textContent = d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long' });
    const h = d.getHours();
    const oi = h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';
    $('saudacao').textContent = `${oi}, ${primeiroNome}!`;
}

async function buscar(url) {
    const r = await fetch(url, { credentials: 'include' });
    if (r.status === 401) { window.location.href = '/'; throw new Error('sessão expirada'); }
    const d = await r.json();
    if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || 'erro');
    return d;
}

async function carregarNumeros() {
    const [saidas, retornos, comandas] = await Promise.allSettled([
        buscar('/api/saidas/pendentes'), buscar('/api/saidas/retornos'), buscar('/api/comandas/abertas'),
    ]);
    if (saidas.status === 'fulfilled') {
        const d = saidas.value;
        difRelogio = new Date(d.agora).getTime() - Date.now();
        $('nSaidas').textContent = d.saidas.filter((s) => s.hoje).length;
        relogio();
    } else $('nSaidas').textContent = '?';
    // Na água: o número grande conta só as que saíram hoje; embaixo, as que estão na água há mais dias (pedido do Ricardo, 02/12/2026)
    if (retornos.status === 'fulfilled') {
        const hoje = new Date(Date.now() + difRelogio).toLocaleDateString('sv-SE', { timeZone: 'America/Sao_Paulo' });
        const lista = retornos.value.retornos;
        const nHoje = lista.filter((x) => String(x.saida || '').slice(0, 10) === hoje).length;
        const nAntigas = lista.length - nHoje;
        $('nNaAgua').textContent = nHoje;
        $('nNaAguaTxt').textContent = nHoje === 1 ? 'embarcação na água hoje' : 'embarcações na água hoje';
        $('nNaAguaAntigas').textContent = nAntigas ? `${nAntigas} há mais dias` : '';
        $('nNaAguaAntigas').hidden = !nAntigas;
    } else $('nNaAgua').textContent = '?';
    // Conta só comandas de clientes (sem estoque e internos), igual ao filtro padrão da tela de Comandas
    if (comandas.status === 'fulfilled') {
        cmd.abertas = comandas.value.comandas;
        if (!$('modalComandas').hidden && !cmd.codigo && !cmd.vendoFolha) desenharAbertas();
    }
    // Comandas: o número grande conta só clientes; embaixo, as de funcionários (pedido do Ricardo, 03/12/2026)
    if (comandas.status === 'fulfilled') {
        const deClientes = comandas.value.comandas.filter((c) => c.tipo === 'cliente');
        const nFunc = deClientes.filter((c) => c.funcionario).length;
        const nCli = deClientes.length - nFunc;
        $('nComandas').textContent = nCli;
        $('nComandasTxt').textContent = nCli === 1 ? 'comanda aberta' : 'comandas abertas';
        $('nComandasFunc').textContent = nFunc ? `${nFunc} de funcionário${nFunc === 1 ? '' : 's'}` : '';
        $('nComandasFunc').hidden = !nFunc;
    } else $('nComandas').textContent = '?';
    carregarPendencias();
}

// ---------- ⚠️ Pendências — V.2612021800 (por enquanto: Hora Motor das embarcações ALLMAX)
const pend = { dados: null };
async function carregarPendencias() {
    if (!$('numPendencias')) return;   // sem o acesso, o marcador some da tela
    try {
        pend.dados = await buscar('/api/pendencias');
        const t = pend.dados.total;
        $('nPendencias').textContent = t;
        $('numPendencias').classList.toggle('tem', t > 0);
        $('numPendencias').classList.toggle('zero', t === 0);
        $('numPendencias').title = t ? pend.dados.grupos.filter((g) => g.itens.length).map((g) => `${g.titulo}: ${g.itens.length}`).join('\n') : 'Nenhuma pendência';
        if (!$('modalPend').hidden) desenharPendencias();
    } catch { $('nPendencias').textContent = '?'; }
}
function desenharPendencias() {
    const d = pend.dados;
    if (!d) { $('pendCorpo').innerHTML = '<div class="op-cli-msg">Carregando…</div>'; return; }
    const desde = d.desde ? d.desde.split('-').reverse().join('/') : '';
    const grupos = d.grupos.filter((g) => g.itens.length);
    $('pendCorpo').innerHTML = `<div class="op-cli-msg">Saídas ALLMAX desde ${desde}. Clique na linha para abrir a embarcação.</div>` +
        (grupos.length ? grupos.map((g) => `<div class="op-pend-grupo">
            <h4>${esc(g.titulo)}<span class="n">${g.itens.length}</span></h4>
            <div class="op-pend-dica">${esc(g.dica)}</div>
            <div class="op-cc-tabela"><table>
                <thead><tr><th>Embarcação</th><th>Autorizado</th><th>Saída</th><th>Retorno</th><th class="num">HM saída</th><th class="num">HM retorno</th><th class="num">Uso</th></tr></thead>
                <tbody>${g.itens.map((x) => `<tr class="op-pend-linha" data-pend-pb="${x.pb}" title="Abrir a embarcação ${x.pb}" style="cursor:pointer">
                    <td><b>${x.pb}-${esc(x.cota || '')}</b> ${esc(x.embarcacao || '')}</td><td>${esc(x.autorizado || '')}<small>${esc(x.colaborador || '')}</small></td>
                    <td>${fmtDH(x.saida)}</td><td>${x.retorno ? fmtDH(x.retorno) : '🌊 na água'}</td>
                    <td class="num">${x.hm_saida === null ? '<b class="erro">—</b>' : String(x.hm_saida).replace('.', ',')}</td>
                    <td class="num">${x.hm_retorno === null ? (x.retorno ? '<b class="erro">—</b>' : '') : String(x.hm_retorno).replace('.', ',')}</td>
                    <td class="num">${x.horas === null ? '' : String(x.horas).replace('.', ',') + ' h'}</td></tr>`).join('')}</tbody></table></div></div>`).join('')
        : '<div class="op-cli-msg">✅ Nenhuma pendência.</div>');
}
function abrirPendencias() {
    ['modalCliente', 'modalComandas', 'modalCaixa', 'modalEmb', 'modalOS', 'modalSaidas', 'modalMens', 'modalEstoque'].forEach((m) => { if ($(m)) $(m).hidden = true; });
    $('modalPend').hidden = false;
    desenharPendencias();
    carregarPendencias();
}
function ligarPendencias() {
    if (!$('numPendencias')) return;
    $('numPendencias').addEventListener('click', (ev) => { ev.preventDefault(); abrirPendencias(); });
    $('pendAtualizar').addEventListener('click', carregarPendencias);
    $('modalPend').addEventListener('click', (ev) => {
        if (ev.target.closest('[data-fechar]')) { $('modalPend').hidden = true; return; }
        const tr = ev.target.closest('[data-pend-pb]');
        if (tr) { $('modalPend').hidden = true; abrirEmbarcacoes(Number(tr.dataset.pendPb)); }
    });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('modalPend').hidden) $('modalPend').hidden = true; });
    if (location.hash === '#pendencias') abrirPendencias();
}

// ============================================================
// JANELA "CONSULTAR CLIENTE" — V.2611301900
// Busca por código, nome, CPF ou celular; ao escolher, carrega a ficha.
// Só leitura. Sem a parte financeira (contas / Asaas).
// ============================================================
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const so = (s) => String(s ?? '').replace(/\D/g, '');
const fmtBRL = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const nomeVinculo = (v) => (v === 'dono' ? 'proprietário' : v);
const fmtData = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '');
function fmtCPF(v) {
    const d = so(v);
    if (d.length === 11) return d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
    if (d.length === 14) return d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
    return v || '';
}
const foneLimpo = (v) => so(v).replace(/^55(?=\d{10,11}$)/, '');
function fmtFone(v) {
    const d = foneLimpo(v);
    if (d.length === 11) return d.replace(/(\d{2})(\d{5})(\d{4})/, '($1) $2-$3');
    if (d.length === 10) return d.replace(/(\d{2})(\d{4})(\d{4})/, '($1) $2-$3');
    return v || '';
}

const cli = { resultados: [], ativo: -1, timer: null, seq: 0, admin: false };

function abrirCliente() {
    $('modalCliente').hidden = false;
    $('cliBusca').value = '';
    $('cliResultados').hidden = true;
    $('cliFicha').hidden = true;
    $('cliNovo').hidden = true;
    cli.novo = false;
    msgCliente('');
    $('cliBusca').focus();
}
const fecharCliente = () => { $('modalCliente').hidden = true; };
function msgCliente(t, erro = false) { $('cliMsg').textContent = t; $('cliMsg').classList.toggle('erro', erro); }

async function buscarClientes() {
    const q = $('cliBusca').value.trim();
    const meu = ++cli.seq;
    if (q.length < 2 && !/^\d+$/.test(q)) { $('cliResultados').hidden = true; msgCliente(q ? 'Digite pelo menos 2 letras.' : ''); return; }
    msgCliente('Buscando…');
    try {
        const d = await buscar(`/api/comandas/clientes?q=${encodeURIComponent(q)}`);
        if (meu !== cli.seq) return;   // já digitou outra coisa
        cli.resultados = d.clientes;
        cli.qRes = q;
        const cod = /^\d+$/.test(q) ? Number(q) : null;   // código exato vem primeiro
        if (cod !== null) cli.resultados.sort((a, b) => (b.codigo === cod) - (a.codigo === cod));
        cli.ativo = cli.resultados.length ? 0 : -1;
        desenharResultados();
        msgCliente(cli.resultados.length
            ? (cli.resultados.length >= 30 ? 'Mostrando os 30 primeiros. Digite mais para filtrar.' : '')
            : 'Nenhum cliente encontrado.');
        ofertaCadastro(q);
    } catch (e) {
        if (meu === cli.seq) msgCliente('Erro ao buscar: ' + e.message, true);
    }
}

// ---------- CPF/CNPJ não cadastrado: oferece cadastrar — V.2611302100 ----------
// Igual ao Access (06-03-CPF_CLIENTE): valida o dígito verificador; se não existir, "VAMOS CADASTRAR!"
function documentoValido(d) {
    if (d.length === 11) {
        if (/^(\d)\1{10}$/.test(d)) return false;
        const dv = (n) => { let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * (n + 1 - i); const r = (s * 10) % 11; return r === 10 ? 0 : r; };
        return dv(9) === Number(d[9]) && dv(10) === Number(d[10]);
    }
    if (d.length === 14) {
        if (/^(\d)\1{13}$/.test(d)) return false;
        const dv = (n) => { const p = n === 12 ? [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2] : [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
            let s = 0; for (let i = 0; i < n; i++) s += Number(d[i]) * p[i]; const r = s % 11; return r < 2 ? 0 : 11 - r; };
        return dv(12) === Number(d[12]) && dv(13) === Number(d[13]);
    }
    return false;
}
function ofertaCadastro(q) {
    $('cliNovo').hidden = true;
    const d = so(q);
    // só quando o que foi digitado é um documento (números, pontos, traço, barra) com 11 ou 14 números
    if (!/^[\d.\-/\s]+$/.test(q) || (d.length !== 11 && d.length !== 14)) return;
    if (cli.resultados.some((c) => so(c.cpf) === d)) return;   // já cadastrado: aparece na lista
    const tipo = d.length === 11 ? 'CPF' : 'CNPJ';
    if (!documentoValido(d)) { msgCliente(`${tipo} ${fmtCPF(d)} inválido (dígito verificador incorreto). Confira os números.`, true); return; }
    if (!pd('op.clientes', 'alterar')) { msgCliente(`${tipo} ${fmtCPF(d)} não cadastrado.`); return; }
    msgCliente('');
    $('cliNovo').innerHTML = `<span>🆕 ${tipo} <strong>${fmtCPF(d)}</strong> não cadastrado.</span>
        <button type="button" class="btn btn-pri" id="btnNovoCliente" data-doc="${d}">➕ Cadastrar novo cliente</button>`;
    $('cliNovo').hidden = false;
}

function abrirCadastroNovo(doc) {
    cli.seq++;
    $('cliResultados').hidden = true;
    $('cliNovo').hidden = true;
    cli.novo = true;
    // "Antes" vazio: na revisão aparece tudo o que vai ser gravado
    cli.bruto = { codigo: null, nome: '', cpf: doc, celular: '', email: '', conjuge: '', cep: '', endereco: '', bairro: '',
        cidade: '', uf: '', observacoes: '', emite_cobranca: false, dias_antes: '' };
    $('cliFicha').innerHTML = `
        <div class="op-cli-cab"><span class="c-cod">novo</span><span class="c-nome">Cadastro de cliente</span></div>
        <div id="cliEdicao" hidden></div><div id="cliDados" hidden></div>`;
    $('cliFicha').hidden = false;
    // Padrões do Access para cliente novo
    abrirEdicao({ ...cli.bruto, celular: '+5563', cidade: 'Palmas', uf: 'TO', emite_cobranca: true, dias_antes: '7' });
    msgCliente('Preencha os dados e clique em "Revisar cadastro".');
}

function desenharResultados() {
    const ul = $('cliResultados');
    ul.innerHTML = cli.resultados.map((c, i) => `
        <li data-i="${i}" class="${i === cli.ativo ? 'ativo' : ''}">
            <span><span class="r-cod">${c.codigo}</span><span class="r-nome">${esc(c.nome)}</span></span>
            <span class="r-info">${esc([fmtFone(c.celular), c.embarcacoes].filter(Boolean).join(' · '))}</span>
        </li>`).join('');
    ul.hidden = !cli.resultados.length;
    ul.querySelector('li.ativo')?.scrollIntoView({ block: 'nearest' });
}

const campo = (rotulo, valor, extra = '') =>
    `<div class="op-cli-campo ${extra}"><small>${rotulo}</small><div>${valor || '<span class="vazio">—</span>'}</div></div>`;

async function carregarFicha(codigo) {
    cli.seq++;   // descarta buscas em andamento
    $('cliResultados').hidden = true;
    $('cliFicha').hidden = true;
    msgCliente('Carregando o cliente…');
    try {
        const d = await buscar(`/api/clientes/${codigo}/ficha`);
        const c = d.cliente;
        cli.novo = false;
        $('cliNovo').hidden = true;
        cli.bruto = { ...c };   // valores exatos do banco: vão como "original" na gravação
        // campo com só sinais soltos (ex.: "'" ou "-") conta como vazio
        for (const k of Object.keys(c)) if (typeof c[k] === 'string' && !/[\p{L}\p{N}]/u.test(c[k])) c[k] = '';
        const pf = partirFone(c.celular);
        const foneWa = so(pf.ddi + pf.ddd + pf.num);
        const zap = foneWa.length >= 10 ? ` · <a href="https://wa.me/${foneWa}" target="_blank" rel="noopener" title="Abrir conversa no WhatsApp">💬 WhatsApp</a>` : '';
        const dias = c.dias_antes !== null && c.dias_antes !== undefined && String(c.dias_antes).trim() !== '' ? String(c.dias_antes).trim() : '';
        const cobranca = c.emite_cobranca ? `Sim${dias ? ` · ${dias} dia(s) antes do vencimento` : ''}` : 'Não';
        const endereco = [c.endereco, c.bairro, [c.cidade, c.uf].filter((x) => x && x.trim()).join('/'), c.cep ? 'CEP ' + c.cep : '']
            .filter((x) => x && String(x).trim()).map(esc).join(' · ');
        const embs = d.embarcacoes.length
            ? `<div class="op-cli-embs">${d.embarcacoes.map((e) => `<span class="op-cli-emb ${e.vinculo}" data-emb-pb="${e.numero}" title="Abrir a embarcação ${e.numero}">🚤 <b class="e-num">${e.numero}</b> ${esc(e.nome_exib || e.nome || 'sem nome')}<em>${nomeVinculo(e.vinculo)}${e.tipo ? ' · ' + esc(e.tipo) : ''}</em></span>`).join('')}</div>`
            : '<p class="op-cli-msg">Nenhuma embarcação vinculada.</p>';
        const k = d.comandas;
        const btnCmd = (txt) => `<button type="button" class="btn btn-sec" data-ver-comandas="${c.codigo}">${txt}</button>`;
        const comandas = k.abertas
            ? `<div class="op-cli-com"><span>🧾 <strong>${k.abertas}</strong> comanda(s) aberta(s) · saldo <strong>${fmtBRL(k.saldo)}</strong>${k.ultimo ? ` · último lançamento em ${fmtData(k.ultimo)}` : ''}</span>
                   ${btnCmd('Ver comandas')}</div>`
            : `<div class="op-cli-com"><span>🧾 Nenhuma comanda aberta.</span>${btnCmd('Histórico de comandas')}</div>`;
        $('cliFicha').innerHTML = `
            <div class="op-cli-cab"><span class="c-cod">${c.codigo}</span><span class="c-nome">${esc(c.nome)}</span>
                ${pd('cad.clientes.funcionario', 'sim') ? `<label class="op-cli-func" title="Funcionário: comanda com Vale e Baixa em folha"><input type="checkbox" id="cliFuncionario" ${c.funcionario ? 'checked' : ''}> 👷 Funcionário</label>`
                    : c.funcionario ? '<span class="op-cmd-chip">👷 Funcionário</span>' : ''}
                ${pd('op.clientes', 'alterar') ? '<button type="button" id="btnEditarCliente" class="btn btn-sec op-cli-editar">✏️ Atualizar cadastro</button>' : ''}</div>
            <div id="cliEdicao" hidden></div>
            <div class="op-cli-grade" id="cliDados">
                ${campo('Celular', c.celular ? esc(fmtFoneIntl(c.celular)) + zap : '')}
                ${campo('CPF / CNPJ', esc(fmtCPF(c.cpf)))}
                ${campo('E-mail', c.email ? `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>` : '')}
                ${campo('Apelido', esc(c.conjuge))}
                ${campo('Endereço', endereco, 'span2')}
                ${campo('Cliente desde', fmtData(c.cadastro))}
                ${campo('Emitir cobrança', esc(cobranca))}
                ${c.observacoes ? campo('Observações', `<div class="op-cli-obs">${esc(c.observacoes)}</div>`, 'span2') : ''}
            </div>
            <div class="op-cli-sec">Embarcações</div>
            ${embs}
            <div class="op-cli-sec">Comandas</div>
            ${comandas}
            <div class="op-cli-sec op-cmd-fech-tit" id="cliContasTit" role="button" tabindex="0" title="Mostrar / esconder as contas">
                <span class="op-cmd-seta" id="cliContasSeta">▸</span> Contas a receber <span class="op-cli-so-ver">só visualização</span></div>
            <div id="cliContas" class="op-cli-msg">Carregando as contas…</div>`;
        carregarContas(c.codigo);
        $('cliFicha').hidden = false;
        $('cliBusca').value = `${c.codigo} · ${c.nome}`;
        $('cliBusca').select();
        msgCliente('Para consultar outro cliente, é só digitar de novo.');
    } catch (e) {
        msgCliente('Erro ao carregar o cliente: ' + e.message, true);
    }
}

// ---------- Atualizar cadastro (contatos e endereço) — V.2611301100 ----------
// Nome e CPF ficam travados. Grava só o que mudou, depois de revisar "antes → depois".
// Celular separado em País (DDI) + DDD + Número, com a máscara de cada país — igual ao Access
// (formulário 06-04-CPF_CLIENTE). Gravado só com números: '+' + DDI + DDD + número (ex.: +5563984887445).
const PAISES = [   // [nome, ddi, dígitos do DDD, dígitos do número]
    ['Brasil', '+55', 2, 9], ['Argentina', '+54', 2, 9], ['Uruguai', '+598', 2, 8], ['Paraguai', '+595', 2, 8],
    ['Bolívia', '+591', 2, 8], ['EUA/Canadá', '+1', 3, 7], ['França', '+33', 1, 9], ['Portugal', '+351', 0, 9],
    ['Espanha', '+34', 0, 9], ['Outro', '', null, null],
];
const paisDoDdi = (ddi) => PAISES.find((p) => p[1] === ddi) || PAISES[PAISES.length - 1];

// Separa o celular gravado em { ddi, ddd, num }
function partirFone(v) {
    const s = String(v ?? '').trim(), d = so(s);
    if (!d) return { ddi: '+55', ddd: '', num: '' };
    const comMais = s.startsWith('+') || ((d.length === 12 || d.length === 13) && d.startsWith('55'));
    if (comMais) {
        const cands = PAISES.filter((p) => p[1] && d.startsWith(p[1].slice(1))).sort((a, b) => b[1].length - a[1].length);
        const certo = cands.find((p) => d.length - (p[1].length - 1) === p[2] + p[3]) || cands[0];
        if (certo) { const r = d.slice(certo[1].length - 1); return { ddi: certo[1], ddd: r.slice(0, certo[2]), num: r.slice(certo[2]) }; }
        return { ddi: '+' + d.slice(0, 2), ddd: '', num: d.slice(2) };
    }
    if (d.length === 10 || d.length === 11) return { ddi: '+55', ddd: d.slice(0, 2), num: d.slice(2) };
    return { ddi: '', ddd: '', num: d };
}
function fmtNumero(ddi, num) {
    const n = so(num);
    if ((ddi === '+55' || ddi === '+54') && n.length === 9) return n.replace(/(\d{5})(\d{4})/, '$1-$2');
    if ((ddi === '+55' || ddi === '+54') && n.length === 8) return n.replace(/(\d{4})(\d{4})/, '$1-$2');
    if (ddi === '+1' && n.length === 7) return n.replace(/(\d{3})(\d{4})/, '$1-$2');
    return n;
}
// Mostra '+55 (63) 98488-7445'
function fmtFoneIntl(v) {
    const p = partirFone(v);
    if (!so(v)) return '';
    return [p.ddi, p.ddd ? `(${p.ddd})` : '', fmtNumero(p.ddi, p.num)].filter(Boolean).join(' ');
}

const CAMPOS_EDICAO = [
    // [chave na API, chave na ficha, rótulo, tipo, classe]
    ['email', 'email', 'E-mail', 'email', ''],
    ['apelido', 'conjuge', 'Apelido', 'text', ''],
    ['cep', 'cep', 'CEP (preenche o endereço)', 'text', ''],
    ['endereco', 'endereco', 'Endereço', 'text', 'span2'],
    ['bairro', 'bairro', 'Bairro', 'text', ''],
    ['cidade', 'cidade', 'Cidade', 'text', ''],
    ['uf', 'uf', 'UF', 'text', ''],
    ['observacoes', 'observacoes', 'Observações', 'area', 'span2'],
];
const diasDe = (c) => (c.dias_antes === null || c.dias_antes === undefined || String(c.dias_antes).trim() === ''
    ? '' : String(c.dias_antes).trim());
const diasAntesGravado = () => diasDe(cli.bruto);

// c = valores que aparecem nos campos (na edição, os gravados; no cadastro novo, os padrões do Access)
function abrirEdicao(c = cli.bruto) {
    const f = partirFone(c.celular);
    const pais = paisDoDdi(f.ddi);
    const valorEdicao = (api, ficha) => String(c?.[ficha] ?? '');
    const docTipo = so(c.cpf).length === 14 ? 'CNPJ' : 'CPF';
    $('cliEdicao').innerHTML = `
        ${cli.novo
            ? `<div class="op-ed-aviso">🆕 Novo cliente · ${docTipo} <strong>${esc(fmtCPF(c.cpf))}</strong> (não pode ser alterado aqui)</div>
               <label class="op-ed-campo op-ed-nome"><small>Nome completo *</small><input class="campo" id="edNome" maxlength="200" autocomplete="off" placeholder="NOME E SOBRENOME"></label>`
            : `<div class="op-ed-aviso">✏️ Atualizando o cadastro de <strong>${esc(c.nome)}</strong>. Nome e CPF não podem ser alterados aqui.</div>`}
        <div class="op-ed-fone">
            <label class="op-ed-campo"><small>País</small>
                <select class="campo" id="edPais">${PAISES.map((p) => `<option value="${p[1]}" ${p === pais ? 'selected' : ''}>${p[0]}${p[1] ? ' (' + p[1] + ')' : ''}</option>`).join('')}</select></label>
            <label class="op-ed-campo op-ed-ddi"><small>DDI</small><input class="campo" id="edDdi" value="${esc(f.ddi)}" ${pais[1] ? 'readonly' : ''} inputmode="tel" maxlength="5"></label>
            <label class="op-ed-campo op-ed-ddd"><small>DDD</small><input class="campo" id="edDdd" value="${esc(f.ddd)}" inputmode="numeric"></label>
            <label class="op-ed-campo op-ed-num"><small>Celular — número</small><input class="campo" id="edNum" value="${esc(fmtNumero(f.ddi, f.num))}" inputmode="numeric"></label>
        </div>
        <div id="foneMsg" class="op-cep-msg"></div>
        <div class="op-cli-grade op-ed-grade">
            ${CAMPOS_EDICAO.map(([api, ficha, rot, tipo, cls]) => `
                <label class="op-ed-campo ${cls}"><small>${rot}</small>
                    ${tipo === 'area'
                        ? `<textarea class="campo" data-api="${api}" rows="3">${esc(valorEdicao(api, ficha))}</textarea>`
                        : `<input class="campo" data-api="${api}" type="${tipo === 'email' ? 'email' : 'text'}" value="${esc(valorEdicao(api, ficha))}"
                             ${api === 'uf' ? 'maxlength="2"' : ''} ${api === 'cep' ? 'maxlength="9" inputmode="numeric"' : ''}>`}
                </label>`).join('')}
        </div>
        <div class="op-ed-cob">
            <label class="op-ed-check"><input type="checkbox" id="edEmite" ${c.emite_cobranca ? 'checked' : ''}> Emitir cobrança</label>
            <label class="op-ed-dias">Dias antes <input class="campo" id="edDias" value="${esc(diasDe(c))}" inputmode="numeric" maxlength="2"></label>
            <span class="op-cli-msg">quantos dias antes do vencimento a cobrança é enviada</span>
        </div>
        <div id="edRevisao"></div>
        <div class="op-ed-botoes">
            <button type="button" class="btn btn-sec" id="edCancelar">Cancelar</button>
            <button type="button" class="btn btn-pri" id="edRevisar">${cli.novo ? 'Revisar cadastro' : 'Revisar alterações'}</button>
        </div>`;
    // CEP: botão de busca + mensagem (autopreenche endereço, bairro, cidade e UF)
    const cepInput = $('cliEdicao').querySelector('[data-api="cep"]');
    cepInput.insertAdjacentHTML('afterend', '<button type="button" class="op-cep-btn" id="btnBuscaCep" title="Preencher o endereço pelo CEP">🔎 Buscar CEP</button><div id="cepMsg" class="op-cep-msg"></div>');
    cepInput.parentElement.classList.add('op-cep-campo');
    cep.ultimo = so(cepInput.value);   // não busca de novo o CEP que já estava gravado
    $('cliEdicao').hidden = false;
    $('cliDados').hidden = true;
    if ($('btnEditarCliente')) $('btnEditarCliente').hidden = true;
    aplicarMascaraFone();
    (cli.novo ? $('edNome') : $('edDdd')).focus();
}

// Ajusta DDI/limites quando troca o país e formata o número enquanto digita
function aplicarMascaraFone(trocouPais = false) {
    const ddiSel = $('edPais').value, p = paisDoDdi(ddiSel);
    if (trocouPais) {
        $('edDdi').value = ddiSel;
        $('edDdi').readOnly = !!ddiSel;
        if (!ddiSel) $('edDdi').focus();
    }
    const ddi = $('edDdi').value.trim();
    const regra = paisDoDdi(ddi);
    $('edDdd').maxLength = regra[2] ?? 4;
    $('edDdd').disabled = regra[2] === 0;
    if (regra[2] === 0) $('edDdd').value = '';
    $('edDdd').value = so($('edDdd').value).slice(0, regra[2] ?? 4);
    const n = so($('edNum').value).slice(0, regra[3] ?? 14);
    $('edNum').value = fmtNumero(ddi, n);
    const dica = regra[1] ? `${p[0]}: DDD com ${regra[2]} dígito(s), número com ${regra[3]} dígitos.` : 'Outro país: informe o DDI (ex.: +44), o DDD se houver e o número.';
    $('foneMsg').className = 'op-cep-msg';
    $('foneMsg').textContent = dica;
}

// Celular digitado → '+5563984887445' (ou erro)
function foneDigitado() {
    const ddi = '+' + so($('edDdi').value), ddd = so($('edDdd').value), num = so($('edNum').value);
    if (ddi === '+' && !ddd && !num) return { valor: '' };
    const r = paisDoDdi(ddi);
    if (ddi.length < 2) return { erro: 'Informe o DDI do país.' };
    if (r[1]) {
        if (ddd.length !== r[2]) return { erro: `O DDD deve ter ${r[2]} dígito(s).` };
        if (num.length !== r[3]) return { erro: `O número deve ter ${r[3]} dígitos.` };
    } else if (num.length < 6) return { erro: 'Número de celular inválido.' };
    return { valor: ddi + ddd + num, partes: { ddi, ddd, numero: num } };
}

// ---------- Autopreencher endereço pelo CEP (ViaCEP) — V.2611301130 ----------
// Bairro, cidade e UF são preenchidos direto. O endereço (rua) só é preenchido se estiver vazio;
// se já tiver algo diferente, aparece um botão para trocar (para não apagar número/quadra/lote digitados).
const cep = { ultimo: '', seq: 0, logradouro: '' };

async function buscarCep(forcar = false) {
    const input = $('cliEdicao')?.querySelector('[data-api="cep"]');
    if (!input) return;
    const d8 = so(input.value);
    const msg = (t, tipo = '') => { $('cepMsg').className = 'op-cep-msg ' + tipo; $('cepMsg').innerHTML = t; };
    if (d8.length !== 8) { if (forcar) msg('Digite os 8 números do CEP.', 'erro'); return; }
    if (d8 === cep.ultimo && !forcar) return;
    cep.ultimo = d8;
    input.value = d8.replace(/(\d{5})(\d{3})/, '$1-$2');
    const meu = ++cep.seq;
    msg('Buscando o CEP…');
    try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 8000);
        const r = await fetch(`https://viacep.com.br/ws/${d8}/json/`, { signal: ctrl.signal });
        clearTimeout(timer);
        const d = await r.json();
        if (meu !== cep.seq) return;
        if (!r.ok || d.erro) { msg('CEP não encontrado. Confira os números ou preencha o endereço à mão.', 'erro'); return; }
        const campo = (api) => $('cliEdicao').querySelector(`[data-api="${api}"]`);
        const pôr = (api, v) => { if (v) { campo(api).value = v; campo(api).classList.add('op-cep-preenchido'); } };
        pôr('bairro', d.bairro);
        pôr('cidade', d.localidade);
        pôr('uf', d.uf);
        const rua = [d.logradouro, d.complemento].filter(Boolean).join(' ').trim();
        const end = campo('endereco');
        let extra = '';
        if (rua && !end.value.trim()) { pôr('endereco', rua); end.focus(); end.setSelectionRange(end.value.length, end.value.length); extra = ' Complete com o número / quadra e lote.'; }
        else if (rua && end.value.trim().toUpperCase() !== rua.toUpperCase()) {
            cep.logradouro = rua;
            extra = ` <button type="button" class="op-cep-trocar" id="btnTrocarRua">Trocar o endereço por "${esc(rua)}"</button>`;
        }
        msg(`✅ ${esc([d.bairro, `${d.localidade}/${d.uf}`].filter(Boolean).join(' · '))}.${extra}`, 'ok');
        $('edRevisao').innerHTML = '';
    } catch (e) {
        if (meu === cep.seq) msg('Não foi possível consultar o CEP agora (sem internet ou serviço fora do ar). Preencha à mão.', 'erro');
    }
}

function fecharEdicao() {
    if (cli.novo) {   // desistiu do cadastro novo: volta para a busca
        cli.novo = false;
        $('cliFicha').hidden = true;
        $('cliFicha').innerHTML = '';
        msgCliente('Cadastro cancelado. Nada foi gravado.');
        $('cliBusca').focus();
        return;
    }
    $('cliEdicao').hidden = true;
    $('cliEdicao').innerHTML = '';
    $('cliDados').hidden = false;
    if ($('btnEditarCliente')) $('btnEditarCliente').hidden = false;
}

// Compara com o que está gravado (ignora só diferença de formatação do celular/CEP)
function mudancasEdicao() {
    const so2 = (s) => String(s ?? '').replace(/\D/g, '');
    const mud = [];
    if (cli.novo) {   // regra do Access: ao menos dois nomes, um com 4+ letras; celular obrigatório
        const nome = $('edNome').value.replace(/\s+/g, ' ').trim().toUpperCase();
        if (!nome.includes(' ') || !nome.split(' ').some((p) => p.length >= 4)) return { erro: 'Informe o nome completo (ao menos um dos nomes com 4 letras ou mais).' };
        mud.push({ api: 'nome', ficha: 'nome', rot: 'Nome', antes: '', novo: nome });
        mud.push({ api: 'cpf', ficha: 'cpf', rot: so(cli.bruto.cpf).length === 14 ? 'CNPJ' : 'CPF', antes: '', novo: fmtCPF(cli.bruto.cpf) });
    }
    // Celular (País + DDD + Número)
    const fone = foneDigitado();
    if (fone.erro) return { erro: fone.erro };
    if (cli.novo && !fone.valor) return { erro: 'Informe o celular do cliente.' };
    const celAntes = String(cli.bruto.celular ?? '').trim();
    if ('+' + so2(celAntes) !== fone.valor && !(fone.valor === '' && !so2(celAntes))) {
        mud.push({ api: 'celular', ficha: 'celular', rot: 'Celular', antes: celAntes, novo: fone.valor, enviar: fone.partes || { ddi: '', ddd: '', numero: '' } });
    }
    for (const [api, ficha, rot] of CAMPOS_EDICAO) {
        const el = $('cliEdicao').querySelector(`[data-api="${api}"]`);
        const novo = el.value.trim(), antes = String(cli.bruto[ficha] ?? '').trim();
        const igual = api === 'cep' ? so2(novo) === so2(antes)
            : api === 'uf' ? novo.toUpperCase() === antes.toUpperCase()
            : novo === antes;
        if (!igual) mud.push({ api, ficha, rot, antes, novo });
    }
    // Cobrança
    const emite = $('edEmite').checked;
    if (emite !== !!cli.bruto.emite_cobranca) mud.push({ api: 'emite_cobranca', ficha: 'emite_cobranca', rot: 'Emitir cobrança', antes: cli.bruto.emite_cobranca ? 'Sim' : 'Não', novo: emite ? 'Sim' : 'Não', enviar: emite });
    const dias = $('edDias').value.trim();
    if (dias !== diasAntesGravado()) {
        if (!/^\d{1,2}$/.test(dias)) return { erro: 'Dias antes: informe um número de 0 a 99.' };
        if (String(Number(dias)) !== diasAntesGravado()) mud.push({ api: 'dias_antes', ficha: 'dias_antes', rot: 'Dias antes', antes: diasAntesGravado(), novo: String(Number(dias)) });
    }
    return mud;
}

function revisarEdicao() {
    const mud = mudancasEdicao();
    const box = $('edRevisao');
    if (mud.erro) { box.innerHTML = `<div class="op-cli-msg erro">❌ ${esc(mud.erro)}</div>`; return; }
    if (!mud.length) { box.innerHTML = '<div class="op-cli-msg">Nenhuma alteração para gravar.</div>'; return; }
    const mostra = (m, v) => (v ? esc(m.api === 'celular' ? fmtFoneIntl(v) : v) : '<span class="vazio">(vazio)</span>');
    box.innerHTML = cli.novo ? `
        <div class="op-ed-rev">
            <div class="op-ed-rev-tit">Confira o cadastro do cliente novo:</div>
            <table><tbody>${mud.map((m) => `<tr><th>${m.rot}</th><td class="depois">${mostra(m, m.novo)}</td></tr>`).join('')}</tbody></table>
            <div class="op-ed-rev-aviso">⚠️ Grava no banco de PRODUÇÃO (o mesmo do Access), com o próximo código de cliente. O cadastro fica registrado nas observações com seu nome e a data.</div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-pri" id="edGravar">💾 Cadastrar cliente</button></div>
        </div>` : `
        <div class="op-ed-rev">
            <div class="op-ed-rev-tit">Confira antes de gravar (${mud.length} campo(s)):</div>
            <table><tbody>${mud.map((m) => `<tr><th>${m.rot}</th><td class="antes">${mostra(m, m.antes)}</td><td>→</td><td class="depois">${mostra(m, m.novo)}</td></tr>`).join('')}</tbody></table>
            <div class="op-ed-rev-aviso">⚠️ Grava no banco de PRODUÇÃO (o mesmo do Access). A alteração fica registrada nas observações do cliente com seu nome e a data.</div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-pri" id="edGravar">💾 Gravar alterações</button></div>
        </div>`;
    $('edGravar').focus();
}

async function gravarNovo(mud) {
    const dados = {};
    let nome = '';
    for (const m of mud) {
        if (m.api === 'nome') nome = m.novo;
        else if (m.api !== 'cpf') dados[m.api] = 'enviar' in m ? m.enviar : m.novo;
    }
    dados.emite_cobranca = $('edEmite').checked;   // sempre explícito (desmarcado também vale)
    const btn = $('edGravar');
    btn.disabled = true;
    btn.textContent = 'Cadastrando…';
    try {
        const r = await fetch('/api/clientes/novo', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ cpf: so(cli.bruto.cpf), nome, dados }),
        });
        const d = await r.json().catch(() => ({}));
        if (r.status === 409 && d.codigo) {   // alguém cadastrou o mesmo documento no meio-tempo
            $('edRevisao').innerHTML = `<div class="op-cli-msg erro">❌ ${esc(d.mensagem)} <button type="button" class="btn btn-sec" id="edAbrirExistente" data-cod="${d.codigo}">Abrir a ficha</button></div>`;
            return;
        }
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
        await carregarFicha(d.codigo);
        msgCliente(`✅ Cliente cadastrado com o código ${d.codigo}.`);
    } catch (e) {
        $('edRevisao').insertAdjacentHTML('afterbegin', `<div class="op-cli-msg erro">❌ ${esc(e.message)}</div>`);
        btn.disabled = false;
        btn.textContent = '💾 Cadastrar cliente';
    }
}

async function gravarEdicao() {
    const mud = mudancasEdicao();
    if (mud.erro || !mud.length) return;
    if (cli.novo) return gravarNovo(mud);
    const novo = {}, original = {};
    for (const m of mud) { novo[m.api] = 'enviar' in m ? m.enviar : m.novo; original[m.api] = cli.bruto[m.ficha] ?? ''; }
    const codigo = cli.bruto.codigo;
    $('edGravar').disabled = true;
    $('edGravar').textContent = 'Gravando…';
    try {
        const r = await fetch(`/api/clientes/${codigo}/contato`, {
            method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ novo, original }),
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
        await carregarFicha(codigo);
        msgCliente(d.alterados?.length ? `✅ Cadastro atualizado: ${mud.map((m) => m.rot.toLowerCase()).join(', ')}.` : 'Nada mudou.');
    } catch (e) {
        $('edRevisao').insertAdjacentHTML('afterbegin', `<div class="op-cli-msg erro">❌ ${esc(e.message)}</div>`);
        $('edGravar').disabled = false;
        $('edGravar').textContent = '💾 Gravar alterações';
    }
}

// ---------- Contas a receber (só visualizar) — V.2611301930 ----------
const contas = { dados: null, aba: null, codigo: null };

async function carregarContas(codigo) {
    contas.codigo = codigo;
    try {
        const d = await buscar(`/api/clientes/${codigo}/contas-resumo`);
        if (contas.codigo !== codigo || !$('cliContas')) return;   // já trocou de cliente
        contas.dados = d;
        const r = d.resumo;
        contas.padrao = r.vencidas.qtd ? 'vencidas' : r.proximas.qtd ? 'proximas' : 'pagas';
        contas.aba = null;   // recolhido: só o resumo; clicar no título ou numa opção mostra a lista
        desenharContas();
    } catch (e) {
        if ($('cliContas')) { $('cliContas').textContent = 'Erro ao carregar as contas: ' + e.message; $('cliContas').classList.add('erro'); }
    }
}

function diasEntre(iso) {
    const [a, m, d] = iso.split('-').map(Number);
    const hoje = agora(); hoje.setHours(0, 0, 0, 0);
    return Math.round((hoje - new Date(a, m - 1, d)) / 86400000);
}

function desenharContas() {
    const box = $('cliContas');
    const d = contas.dados, r = d.resumo;
    if (!r.vencidas.qtd && !r.proximas.qtd && !r.pagas.qtd) {
        box.className = 'op-cli-msg';
        box.textContent = 'Nenhuma conta a receber para este cliente.';
        return;
    }
    const aba = (k, cls, rotulo, extra) => `<button type="button" class="op-cc-aba ${cls} ${contas.aba === k ? 'ativa' : ''}" data-aba="${k}" ${extra}>${rotulo}</button>`;
    const abas = `<div class="op-cc-abas">
        ${aba('vencidas', 'venc', `🔴 <strong>${r.vencidas.qtd}</strong> vencida(s) · ${fmtBRL(r.vencidas.valor)}`, r.vencidas.qtd ? '' : 'disabled')}
        ${aba('proximas', 'prox', `🟡 <strong>${r.proximas.qtd}</strong> a vencer · ${fmtBRL(r.proximas.valor)}`, r.proximas.qtd ? '' : 'disabled')}
        ${aba('pagas', 'pagas', `✅ <strong>${r.pagas.qtd}</strong> paga(s)`, r.pagas.qtd ? '' : 'disabled')}
    </div>`;
    if ($('cliContasSeta')) $('cliContasSeta').textContent = contas.aba ? '▾' : '▸';
    if (!contas.aba) {
        box.className = '';
        box.innerHTML = `${abas}<div class="op-cli-msg">Clique numa opção acima (ou no título) para ver as contas.</div>`;
        return;
    }
    const lista = d[contas.aba] || [];
    const ehPagas = contas.aba === 'pagas';
    // 2ª coluna de valor: nas abertas, o valor ATUALIZADO pela regra do Asaas
    // (conferida numa fatura real em 30/11/2026: 666,00 vencida há 451 dias → 978,68):
    //   mesma regra do relatório REL_CONTAS_RECEBER do Access (decisão do Ricardo, 30/11/2026):
    //   multa 2% do valor + juros COMPOSTOS de 3% ao mês, com mês = 30,41667 dias (365/12).
    //   ATUAL = Valor × 1,03 ^ (dias / 30,41667) + Valor × 2%
    // Nas pagas, o valor PAGO.
    const r2 = (v) => Math.round(v * 100) / 100;
    const MULTA = 0.02, JUROS_MES = 0.03, DIAS_MES = 30.41667;
    const segundo = (c) => {
        if (ehPagas) return c.pago > 0 ? c.pago : c.valor;
        const dias = diasEntre(c.vencimento);
        if (dias <= 0) return c.valor;
        return r2(c.valor * Math.pow(1 + JUROS_MES, dias / DIAS_MES)) + r2(c.valor * MULTA);
    };
    let somaValor = 0, somaSeg = 0;
    const linhas = lista.map((c) => {
        const s = r2(segundo(c));
        somaValor += c.valor; somaSeg += s;
        const difere = Math.abs(s - c.valor) >= 0.01;
        return `<tr>
        <td>${fmtData(c.vencimento)}</td>
        <td>${esc(c.descricao)}</td>
        <td class="num">${fmtBRL(c.valor)}</td>
        <td class="num ${difere && !ehPagas ? 'op-cc-atual' : ''}">${fmtBRL(s)}</td>
        ${ehPagas ? `<td>${fmtData(c.pagamento)}</td>` : ''}
        <td>${c.link ? `<a href="${esc(c.link)}" target="_blank" rel="noopener" title="Abrir o boleto / link de pagamento">🔗 boleto</a>` : ''}</td>
    </tr>`;
    }).join('');
    const total = contas.aba === 'vencidas' ? r.vencidas.qtd : contas.aba === 'proximas' ? r.proximas.qtd : r.pagas.qtd;
    const parcial = lista.length < total;
    const nota = parcial
        ? `<div class="op-cli-msg">Mostrando ${lista.length} de ${total} (${ehPagas ? 'os pagamentos mais recentes' : 'os vencimentos mais próximos'}). A soma é só das mostradas.</div>` : '';
    box.className = '';
    box.innerHTML = `${abas}
        <div class="op-cc-tabela"><table>
            <thead><tr><th>Vencimento</th><th>Descrição</th><th class="num">Valor</th><th class="num">${ehPagas ? 'Pago' : 'Atualizado'}</th>${ehPagas ? '<th>Pago em</th>' : ''}<th></th></tr></thead>
            <tbody>${linhas}</tbody>
            <tfoot><tr>
                <td colspan="2">Soma${parcial ? ` das ${lista.length} mostradas` : ''} (${lista.length})</td>
                <td class="num">${fmtBRL(somaValor)}</td>
                <td class="num">${fmtBRL(somaSeg)}</td>
                ${ehPagas ? '<td></td>' : ''}<td></td>
            </tr></tfoot>
        </table></div>${nota}
        ${ehPagas ? '' : '<div class="op-cli-msg">Atualizado = valor + 2% de multa + juros de 3% ao mês (compostos, proporcionais aos dias de atraso), mesma regra do relatório do Access.</div>'}`;
}

function ligarJanelaCliente() {
    $('cliFicha').addEventListener('click', (ev) => {
        const b = ev.target.closest('.op-cc-aba[data-aba]');
        if (b && !b.disabled) { contas.aba = contas.aba === b.dataset.aba ? null : b.dataset.aba; desenharContas(); return; }
        if (ev.target.closest('#cliContasTit') && contas.dados) {
            const r = contas.dados.resumo;
            if (r.vencidas.qtd || r.proximas.qtd || r.pagas.qtd) { contas.aba = contas.aba ? null : contas.padrao; desenharContas(); }
        }
        if (ev.target.closest('#btnEditarCliente')) abrirEdicao();
        else if (ev.target.closest('#edCancelar')) fecharEdicao();
        else if (ev.target.closest('#edRevisar')) revisarEdicao();
        else if (ev.target.closest('#edGravar')) gravarEdicao();
    });
    // Mexeu em algum campo depois de revisar: a revisão some (precisa revisar de novo)
    $('cliFicha').addEventListener('input', (ev) => {
        if (ev.target.closest('#cliEdicao') && $('edRevisao')) $('edRevisao').innerHTML = '';
        if (ev.target.classList?.contains('op-cep-preenchido')) ev.target.classList.remove('op-cep-preenchido');
        if (['edDdi', 'edDdd', 'edNum'].includes(ev.target.id)) aplicarMascaraFone();
        // CEP completo (8 números): busca sozinho
        if (ev.target.dataset?.api === 'cep' && so(ev.target.value).length === 8) buscarCep();
    });
    $('cliFicha').addEventListener('click', (ev) => {
        if (ev.target.closest('#btnBuscaCep')) buscarCep(true);
        else if (ev.target.closest('#btnTrocarRua')) {
            const end = $('cliEdicao').querySelector('[data-api="endereco"]');
            end.value = cep.logradouro; end.classList.add('op-cep-preenchido'); end.focus();
            ev.target.closest('#btnTrocarRua').remove();
            $('edRevisao').innerHTML = '';
        }
    });
    $('cliFicha').addEventListener('change', (ev) => {
        if (ev.target.id === 'edPais') { aplicarMascaraFone(true); if (ev.target.value) $('edDdd').disabled ? $('edNum').focus() : $('edDdd').focus(); }
        if (ev.target.closest('#cliEdicao') && $('edRevisao')) $('edRevisao').innerHTML = '';
    });
    $('cliFicha').addEventListener('keydown', (ev) => {
        if (ev.target.id === 'cliContasTit' && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); ev.target.click(); return; }
        if (ev.key === 'Enter' && ev.target.dataset?.api === 'cep') { ev.preventDefault(); buscarCep(true); }
    });
    $('cliNovo').addEventListener('click', (ev) => {
        const b = ev.target.closest('#btnNovoCliente');
        if (b) abrirCadastroNovo(b.dataset.doc);
    });
    $('cliFicha').addEventListener('click', (ev) => {
        const b = ev.target.closest('#edAbrirExistente');
        if (b) { cli.novo = false; carregarFicha(Number(b.dataset.cod)); }
    });
    $('blocoClientes').addEventListener('click', (ev) => {
        ev.preventDefault();
        abrirCliente();
    });
    $('cliBusca').addEventListener('input', () => {
        $('cliNovo').hidden = true;
        clearTimeout(cli.timer);
        cli.timer = setTimeout(buscarClientes, 250);
    });
    $('cliBusca').addEventListener('keydown', (ev) => {
        const n = cli.resultados.length;
        const listaAberta = !$('cliResultados').hidden;
        if (ev.key === 'ArrowDown' && listaAberta && n) { ev.preventDefault(); cli.ativo = (cli.ativo + 1) % n; desenharResultados(); }
        else if (ev.key === 'ArrowUp' && listaAberta && n) { ev.preventDefault(); cli.ativo = (cli.ativo - 1 + n) % n; desenharResultados(); }
        else if (ev.key === 'Enter') {
            ev.preventDefault();
            clearTimeout(cli.timer);
            const q = $('cliBusca').value.trim();
            const listaAtual = listaAberta && cli.qRes === q;   // a lista é do que está digitado agora
            if (listaAtual && cli.ativo >= 0) carregarFicha(cli.resultados[cli.ativo].codigo);
            else if (/^\d{1,6}$/.test(q)) carregarFicha(Number(q));   // código digitado rápido, antes da lista chegar
            else buscarClientes();
        }
    });
    $('cliResultados').addEventListener('mousedown', (ev) => {
        const li = ev.target.closest('li[data-i]');
        if (li) { ev.preventDefault(); carregarFicha(cli.resultados[Number(li.dataset.i)].codigo); }
    });
    $('modalCliente').addEventListener('click', (ev) => {
        if (ev.target.closest('[data-fechar]')) fecharCliente();
    });
    document.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Escape' || $('modalCliente').hidden) return;
        if (!$('cliResultados').hidden) $('cliResultados').hidden = true;
        else if ($('cliEdicao') && !$('cliEdicao').hidden) fecharEdicao();   // Esc na edição: cancela a edição, não fecha a janela
        else fecharCliente();
    });
    if (location.hash === '#clientes') abrirCliente();
}

// ============================================================
// JANELA "COMANDAS" — V.2611302200
// Mesmo formato da janela de clientes: busca o cliente e mostra as comandas
// abertas (com os itens) e o histórico de fechadas. Só leitura.
// Sem cliente escolhido: lista as comandas abertas de clientes agora.
// ============================================================
const FORMAS_PGTO = { Cartao_Debito: 'Débito', Cartao_Credito: 'Crédito', Pix_Maquina: 'Pix (maquininha)', RS_Especie: 'Espécie', RS_Deposito: 'Pix / depósito', RS_Boleto: 'Boleto', Baixa_Folha: 'Baixa em folha' };
const nomeForma = (f) => (f ? FORMAS_PGTO[f] || f : '');
const fmtQtd = (v) => (v === null || v === undefined ? '' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
const fmtDataHora = (d) => (d ? fmtData(d) + ' ' + d.slice(11, 16) : '');
const arred = (v) => Math.round((v || 0) * 100) / 100;
const classeSaldo = (v) => (Math.abs(v) < 0.005 ? 'op-saldo-zero' : v > 0 ? 'op-saldo-pos' : 'op-saldo-neg');

const cmd = {
    abertas: null, resultados: [], ativo: -1, timer: null, seq: 0, qRes: '', codigo: null, ficha: null,
    pilha: [], atual: null, voltando: false,   // histórico do botão "↩ Voltar"
    // mesma preferência da tela de Comandas
    agrupar: (() => { try { return localStorage.getItem('cmd_agrupar') === '1'; } catch { return false; } })(),
};

// ---------- Histórico da janela Comandas (botão "↩ Voltar") — V.2612010130
// Telas internas: abertas, folha, cliente(codigo). Telas de fora: ficha(codigo) e caixa(dia).
const mesmaTela = (a, b) => !!a && !!b && a.tipo === b.tipo && String(a.codigo ?? a.dia ?? '') === String(b.codigo ?? b.dia ?? '');
function registrarTela(tela) {
    if (cmd.voltando) { cmd.voltando = false; cmd.atual = tela; return; }
    if (cmd.atual && !mesmaTela(cmd.atual, tela)) {
        cmd.pilha.push(cmd.atual);
        if (cmd.pilha.length > 30) cmd.pilha.shift();
    }
    cmd.atual = tela;
}
const btnVoltarCmd = () => (cmd.pilha.length ? '<button type="button" class="btn btn-sec" id="cmdVoltar" title="Voltar para a tela anterior">↩ Voltar</button>' : '');
function voltarCmd() {
    const t = cmd.pilha.pop();
    if (!t) return;
    msgComandas('');
    if (t.tipo === 'ficha') { fecharComandas(); abrirCliente(); carregarFicha(t.codigo); return; }
    if (t.tipo === 'emb') { fecharComandas(); abrirEmbarcacoes(t.pb); return; }
    if (t.tipo === 'caixa') { fecharComandas(); $('modalCaixa').hidden = false; msgCaixa(''); trocarAba('dia'); carregarDia(t.dia); return; }
    cmd.voltando = true;
    if (t.tipo === 'abertas') { $('cmdBusca').value = ''; desenharAbertas(); }
    else if (t.tipo === 'folha') desenharFolha();
    else carregarComandasCliente(t.codigo);
}

function abrirComandas(codigo = null, origem = null) {
    cmd.pilha = origem ? [origem] : [];
    cmd.atual = null;
    cmd.voltando = false;
    $('modalCliente').hidden = true;
    $('modalComandas').hidden = false;
    $('cmdBusca').value = '';
    $('cmdResultados').hidden = true;
    cmd.painel = null;
    cmd.codigo = null;
    msgComandas('');
    if (codigo) carregarComandasCliente(codigo);
    else { cmd.codigo = null; desenharAbertas(); $('cmdBusca').focus(); }
}
const fecharComandas = () => { $('modalComandas').hidden = true; };
function msgComandas(t, erro = false) { $('cmdMsg').textContent = t; $('cmdMsg').classList.toggle('erro', erro); }

// 🟢 Mensagem de cobrança para o WhatsApp — V.2612091500 (pedido do Ricardo, 09/12/2026): o botão só copia o texto
const ICONE_WPP = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2.05 22l5.25-1.38a9.9 9.9 0 0 0 4.74 1.21c5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2Zm5.8 14.03c-.24.68-1.42 1.3-1.96 1.35-.5.05-1.13.07-1.82-.11-.42-.13-.96-.31-1.65-.61-2.9-1.25-4.8-4.17-4.94-4.36-.14-.19-1.18-1.57-1.18-3s.75-2.13 1.02-2.42c.27-.29.58-.36.78-.36h.56c.18 0 .42-.07.66.5.24.58.82 2.01.89 2.16.07.14.12.31.02.5-.1.19-.14.31-.29.48-.14.17-.3.38-.43.5-.14.14-.29.3-.13.59.17.29.74 1.22 1.59 1.98 1.09.97 2.01 1.27 2.3 1.42.29.14.46.12.62-.07.17-.19.72-.84.91-1.13.19-.29.38-.24.65-.14.27.1 1.68.79 1.97.94.29.14.48.22.55.34.07.12.07.7-.17 1.38Z"/></svg>';
const textoCobranca = (saldo) => `Segue comanda em aberto para pagamento\n\nSUMMER MARINA: Valor: ${fmtBRL(saldo).replace(/\s/g, ' ')}\nPIX - CNPJ\n(SUMMER NAUTICA LTDA.)`;

// Lista das comandas abertas de clientes (sem estoque e internos), mais recentes primeiro
async function desenharAbertas() {
    cmd.codigo = null;
    cmd.vendoFolha = false;
    registrarTela({ tipo: 'abertas' });
    const box = $('cmdCorpo');
    if (!cmd.abertas) {
        box.innerHTML = '<div class="op-cli-msg">Carregando as comandas abertas…</div>';
        try { cmd.abertas = (await buscar('/api/comandas/abertas')).comandas; } catch (e) { box.innerHTML = `<div class="op-cli-msg erro">Erro: ${esc(e.message)}</div>`; return; }
        if (cmd.codigo) return;   // escolheu um cliente enquanto carregava
    }
    const lista = cmd.abertas.filter((c) => c.tipo === 'cliente').sort((a, b) => String(b.ultimo || '').localeCompare(String(a.ultimo || '')));
    const soma = arred(lista.reduce((s, c) => s + Math.max(c.saldo, 0), 0));
    box.innerHTML = `
        <div class="op-cmd-sec-linha"><div class="op-cli-sec">Comandas abertas agora <span class="op-cli-so-ver">${lista.length} de clientes · a receber ${fmtBRL(soma)}</span></div>
            <span class="op-cmd-acoes">${btnVoltarCmd()}${pd('op.comandas.folha', 'sim') ? '<button type="button" class="btn btn-sec" id="cmdFolha">👷 Folha dos funcionários</button>' : ''}</span></div>
        <div class="op-cc-tabela op-cmd-lista"><table>
            <thead><tr><th>Aberta em</th><th>Último lanç.</th><th>Cliente</th><th class="op-cmd-emb-col">Embarcação</th><th class="num">Comanda</th><th class="num">Saldo</th><th></th></tr></thead>
            <tbody>${lista.map((c) => `
                <tr data-cliente="${c.cliente_cod}" title="Ver as comandas de ${esc(c.cliente_nome)}">
                    <td>${fmtData(c.desde)}</td>
                    <td>${fmtDataHora(c.ultimo)}</td>
                    <td><span class="r-cod">${c.cliente_cod}</span> ${esc(c.cliente_nome)}</td>
                    <td class="op-cmd-emb-col" title="${esc(c.embarcacoes || '')}">${esc(c.embarcacoes || '')}</td>
                    <td class="num">${c.comanda ?? ''}</td>
                    <td class="num ${classeSaldo(c.saldo)}">${fmtBRL(c.saldo)}</td>
                    <td class="op-cmd-wpp-col">${c.saldo > 0.004 ? `<button type="button" class="op-cmd-wpp" data-cobrar="${c.saldo}" title="Copiar a mensagem de cobrança (${fmtBRL(c.saldo)}) para colar no WhatsApp">${ICONE_WPP}</button>` : ''}</td>
                </tr>`).join('') || '<tr><td colspan="7">Nenhuma comanda aberta.</td></tr>'}</tbody>
        </table></div>
        <div class="op-cli-msg">Clique numa linha ou busque o cliente acima para ver os itens e o histórico.</div>`;
    box.hidden = false;
}

async function buscarClientesCmd() {
    const q = $('cmdBusca').value.trim();
    const meu = ++cmd.seq;
    if (q.length < 2 && !/^\d+$/.test(q)) { $('cmdResultados').hidden = true; msgComandas(q ? 'Digite pelo menos 2 letras.' : ''); return; }
    msgComandas('Buscando…');
    try {
        const d = await buscar(`/api/comandas/clientes?q=${encodeURIComponent(q)}`);
        if (meu !== cmd.seq) return;
        cmd.resultados = d.clientes;
        cmd.qRes = q;
        const cod = /^\d+$/.test(q) ? Number(q) : null;
        if (cod !== null) cmd.resultados.sort((a, b) => (b.codigo === cod) - (a.codigo === cod));
        cmd.ativo = cmd.resultados.length ? 0 : -1;
        desenharResultadosCmd();
        msgComandas(cmd.resultados.length ? (cmd.resultados.length >= 30 ? 'Mostrando os 30 primeiros. Digite mais para filtrar.' : '') : 'Nenhum cliente encontrado.');
    } catch (e) {
        if (meu === cmd.seq) msgComandas('Erro ao buscar: ' + e.message, true);
    }
}

function desenharResultadosCmd() {
    const ul = $('cmdResultados');
    ul.innerHTML = cmd.resultados.map((c, i) => `
        <li data-i="${i}" class="${i === cmd.ativo ? 'ativo' : ''}">
            <span><span class="r-cod">${c.codigo}</span><span class="r-nome">${esc(c.nome)}</span></span>
            <span class="r-info">${c.abertas ? `<strong>${c.abertas}</strong> aberta(s) · <span class="${classeSaldo(c.saldo)}">${fmtBRL(c.saldo)}</span>`
                : (c.ultima_fechada ? 'última fechada ' + fmtData(c.ultima_fechada) : 'sem comandas')}</span>
        </li>`).join('');
    ul.hidden = !cmd.resultados.length;
    ul.querySelector('li.ativo')?.scrollIntoView({ block: 'nearest' });
}

async function carregarComandasCliente(codigo) {
    cmd.vendoFolha = false;
    registrarTela({ tipo: 'cliente', codigo: Number(codigo) });
    cmd.seq++;
    if (cmd.codigo !== Number(codigo)) { cmd.painel = null; cmd.ultimaMsg = ''; cmd.verFechadas = false; }   // outro cliente: fecha lançamento/recebimento
    cmd.codigo = Number(codigo);
    $('cmdResultados').hidden = true;
    msgComandas('Carregando as comandas…');
    try {
        const d = await buscar(`/api/comandas/cliente/${codigo}`);
        if (cmd.codigo !== Number(codigo)) return;
        cmd.ficha = d;
        desenharComandasCliente();
        $('cmdBusca').value = `${d.cliente.codigo} · ${d.cliente.nome}`;
        $('cmdBusca').select();
        msgComandas('Para ver outro cliente, é só digitar de novo.');
    } catch (e) {
        msgComandas('Erro ao carregar as comandas: ' + e.message, true);
    }
}

// Itens: um por linha ou agrupados por produto (pagamentos sempre um por linha, no fim)
// ---------- Cancelar produto (estorno) — V.2612062300 (pedido do Ricardo, 06/12/2026)
// Mesmo dia: quem lança na comanda. Dias anteriores: ação op.comandas.cancelar_anteriores. O servidor confere tudo de novo.
const colCancelar = () => !cmd.agrupar && pd('op.comandas', 'alterar');
const idCancelado = (l) => { const m = /^CANCELADO item (\d+)\b/.exec(l.obs || ''); return m ? Number(m[1]) : null; };
function podeCancelarItem(l, cancelados) {
    const cli = cmd.ficha?.cliente;
    return colCancelar() && !l.pagamento && l.total > 0 && l.quant > 0 && !l.os && !/^\s*vale/i.test(l.obs || '')
        && !cancelados.has(l.id) && cli && cli.codigo !== 3651 && cli.tipo !== 'estoque'
        && (String(l.data || '').slice(0, 10) === hojeISO() || pd('op.comandas.cancelar_anteriores', 'sim'));
}
function linhasComanda(linhas) {
    const extra = colCancelar() ? '<td></td>' : '';
    const pgto = (l) => `<tr class="op-cmd-pgto"><td>${fmtDataHora(l.data)}</td><td>💳 Pagamento${l.forma ? ' — ' + esc(nomeForma(l.forma)) : ''}</td><td></td><td></td><td class="num">${fmtBRL(l.total)}</td>${extra}</tr>`;
    if (!cmd.agrupar) {
        const cancelados = new Set(linhas.map(idCancelado).filter((x) => x !== null));
        return linhas.map((l) => (l.pagamento ? pgto(l) : `<tr class="${cancelados.has(l.id) ? 'op-cmd-cancelado' : l.total < 0 ? 'op-cmd-cred' : ''}">
            <td>${fmtDataHora(l.data)}</td>
            <td>${esc(l.descricao || '(sem descrição)')}${cancelados.has(l.id) ? ' <span class="op-cmd-tag-canc">cancelado</span>' : ''}${l.obs ? `<small>${esc(l.obs)}</small>` : ''}</td>
            <td class="num">${fmtQtd(l.quant)}</td><td class="num">${fmtBRL(l.unit)}</td><td class="num">${fmtBRL(l.total)}</td>
            ${colCancelar() ? `<td class="op-cmd-x-col">${podeCancelarItem(l, cancelados) ? `<button type="button" class="op-cmd-x" data-cancelar-item="${l.id}" title="Cancelar este produto">✖</button>` : ''}</td>` : ''}</tr>`)).join('');
    }
    const grupos = new Map();
    for (const l of linhas.filter((x) => !x.pagamento)) {
        const k = (l.produto_cod ?? '') + '|' + (l.descricao || '');
        if (!grupos.has(k)) grupos.set(k, { descricao: l.descricao, quant: 0, total: 0, unit: new Set(), datas: [], vezes: 0 });
        const g = grupos.get(k);
        g.quant += l.quant || 0; g.total += l.total || 0; g.vezes++;
        if (l.unit !== null && l.unit !== undefined) g.unit.add(arred(l.unit));
        if (l.data) g.datas.push(l.data);
    }
    const ultimoLanc = (g) => g.datas.reduce((m, d) => (d > m ? d : m), '');   // item lançado por último primeiro (pedido do Ricardo, 06/12/2026)
    const itens = [...grupos.values()].sort((a, b) => ultimoLanc(b).localeCompare(ultimoLanc(a)) || b.total - a.total).map((g) => {
        g.datas.sort();
        const ini = fmtData(g.datas[0]), fim = fmtData(g.datas[g.datas.length - 1]);
        const precos = [...g.unit].sort((a, b) => a - b);
        const unit = precos.length === 1 ? fmtBRL(precos[0]) : precos.length ? `${fmtBRL(precos[0])} a ${fmtBRL(precos[precos.length - 1])}` : '';
        return `<tr class="${g.total < 0 ? 'op-cmd-cred' : ''}">
            <td><span class="op-cmd-vezes" title="Lançado ${g.vezes} vez(es)">${g.vezes}×</span>${ini === fim ? ini : `${ini} a ${fim}`}</td>
            <td>${esc(g.descricao || '(sem descrição)')}</td>
            <td class="num">${fmtQtd(arred(g.quant))}</td><td class="num">${unit}</td><td class="num">${fmtBRL(arred(g.total))}</td></tr>`;
    }).join('');
    return itens + linhas.filter((l) => l.pagamento).map(pgto).join('');
}
const cabecalhoComanda = () => `<thead><tr><th>${cmd.agrupar ? 'Lançamentos' : 'Data'}</th><th>Produto</th><th class="num">Qtd</th><th class="num">Unit.</th><th class="num">Total</th>${colCancelar() ? '<th></th>' : ''}</tr></thead>`;
function totaisComanda(linhas) {
    const consumo = arred(linhas.filter((l) => !l.pagamento).reduce((s, l) => s + (l.total || 0), 0));
    const pago = arred(-linhas.filter((l) => l.pagamento).reduce((s, l) => s + (l.total || 0), 0));
    return { consumo, pago, saldo: arred(consumo - pago) };
}

function desenharComandasCliente() {
    const d = cmd.ficha, c = d.cliente;
    // V.2612081500: embarcações do cliente não aparecem mais nesta janela (pedido do Ricardo, 08/12/2026)
    const abertas = d.abertas.length ? d.abertas.map((k) => {
        const t = totaisComanda(k.linhas);
        const datas = k.linhas.map((l) => l.data).filter(Boolean).sort();
        const local = k.linhas.find((l) => l.local)?.local;
        return `<div class="op-cmd-bloco">
            <div class="op-cmd-fixo">
            <div class="op-cmd-topo"><strong>Comanda ${k.comanda ?? '(sem nº)'}</strong>${local ? `<span class="op-cmd-chip">${esc(local)}</span>` : ''}
                <span class="op-cli-msg">aberta em ${fmtData(datas[0])} · último lançamento ${fmtDataHora(datas[datas.length - 1])}</span></div>
            <div class="op-cmd-barra">
                <div class="op-cmd-totais"><span>Consumo <b>${fmtBRL(t.consumo)}</b></span><span>Pago <b>${fmtBRL(t.pago)}</b></span>
                    <span class="op-cmd-saldo">Saldo <b class="${classeSaldo(t.saldo)}">${fmtBRL(t.saldo)}</b></span></div>
                ${pd('op.comandas', 'alterar') ? `<div class="op-cmd-acoes-k">
                    <button type="button" class="btn btn-sec" data-painel="lancar" data-comanda="${k.comanda}">➕ Lançar produto</button>
                    <button type="button" class="btn btn-pri" data-painel="receber" data-comanda="${k.comanda}" ${t.saldo > 0.004 ? '' : 'disabled title="Sem saldo a receber"'}>💳 Receber</button>
                    ${Math.abs(t.saldo) < 0.005 && k.comanda !== null ? `<button type="button" class="btn btn-pri" data-fechar-zerada="${k.comanda}" title="Saldo zero: fecha a comanda sem lançar pagamento">✔ Fechar comanda</button>` : ''}
                    ${c.funcionario ? `<button type="button" class="btn btn-sec" data-painel="vale" data-comanda="${k.comanda}">💸 Vale</button>` : ''}
                    ${c.funcionario && pd('op.comandas.folha', 'sim') ? `<button type="button" class="btn btn-sec" data-painel="folha" data-comanda="${k.comanda}" ${t.saldo > 0.004 ? '' : 'disabled title="Sem saldo"'}>📋 Baixa em folha</button>` : ''}
                </div>` : ''}
            </div>
            ${pd('op.comandas', 'alterar') ? `<div class="op-cmd-painel" id="painel-${k.comanda}" hidden></div>` : ''}
            </div>
            <div class="op-cc-tabela op-cmd-itens"><table class="tab-itens">${cabecalhoComanda()}<tbody>${linhasComanda(k.linhas)}</tbody></table></div>
        </div>`;
    }).join('') : `<div class="op-cli-com"><span>🧾 Nenhuma comanda aberta.</span>
        ${pd('op.comandas', 'alterar') ? '<button type="button" class="btn btn-pri" data-painel="lancar" data-comanda="">➕ Abrir comanda e lançar</button>' : ''}
        ${pd('op.comandas', 'alterar') && c.funcionario ? '<button type="button" class="btn btn-sec" data-painel="vale" data-comanda="">💸 Vale</button>' : ''}</div>
        ${pd('op.comandas', 'alterar') ? '<div class="op-cmd-painel op-cmd-bloco" id="painel-" hidden></div>' : ''}`;
    const fechadas = d.fechadas.length ? `<div class="op-cc-tabela op-cmd-fechadas"><table>
            <thead><tr><th class="num">Comanda</th><th>Período</th><th class="num">Itens</th><th class="num">Consumo</th><th class="num">Pago</th><th>Forma</th><th></th></tr></thead>
            <tbody>${d.fechadas.map((f) => `
                <tr class="op-cmd-fechada" data-comanda="${f.comanda}">
                    <td class="num">${f.comanda}</td>
                    <td>${fmtData(f.desde)}${f.ultimo && f.ultimo.slice(0, 10) !== (f.desde || '').slice(0, 10) ? ' a ' + fmtData(f.ultimo) : ''}${f.local ? `<small>${esc(f.local)}</small>` : ''}</td>
                    <td class="num">${f.itens}</td><td class="num">${fmtBRL(f.consumo)}</td><td class="num">${fmtBRL(f.pago)}</td>
                    <td>${esc((f.formas || '').split(', ').map(nomeForma).join(', '))}</td>
                    <td class="op-cmd-ver">ver itens ▸</td>
                </tr>`).join('')}</tbody></table></div>
        ${d.fechadas.length >= 30 ? '<div class="op-cli-msg">Mostrando as 30 mais recentes.</div>' : ''}`
        : '<div class="op-cli-msg">Nenhuma comanda fechada registrada.</div>';
    $('cmdCorpo').innerHTML = `
        <div class="op-cli-cab"><span class="c-cod">${c.codigo}</span><span class="c-nome">${esc(c.nome)}</span>
            ${c.funcionario ? '<span class="op-cmd-chip">👷 Funcionário</span>' : ''}
            <span class="op-cmd-acoes">
                ${btnVoltarCmd()}
                <button type="button" class="btn btn-sec" id="cmdVerFicha" title="Abrir a ficha do cliente">👥 Ficha do cliente</button>
                <button type="button" class="btn btn-sec" id="cmdVoltarLista" title="Voltar para a lista de comandas abertas">← Abertas</button>
            </span></div>
        <div class="op-cmd-sec-linha">
            <div class="op-cli-sec">Comandas abertas ${pd('op.comandas', 'alterar') ? '' : '<span class="op-cli-so-ver">só visualização</span>'}</div>
            <label class="op-cmd-agrupar"><input type="checkbox" id="cmdAgrupar" ${cmd.agrupar ? 'checked' : ''}> Agrupar por item</label>
        </div>
        ${abertas}
        <div class="op-cli-sec op-cmd-fech-tit" id="cmdFechTit" role="button" tabindex="0" title="${cmd.verFechadas ? 'Esconder' : 'Mostrar'} as comandas fechadas">
            <span class="op-cmd-seta">${cmd.verFechadas ? '▾' : '▸'}</span> Comandas fechadas ${d.fechadas.length ? `<span class="op-cli-so-ver">${d.fechadas.length}</span>` : ''}
            ${cmd.verFechadas ? '' : '<small class="op-cmd-fech-dica">clique para ver</small>'}</div>
        <div id="cmdFechCorpo" ${cmd.verFechadas ? '' : 'hidden'}>${fechadas}</div>`;
    $('cmdCorpo').hidden = false;
    // V.2612081500: nome do cliente e barra da comanda (Lançar produto, Receber...) ficam fixos ao rolar
    const cab = $('cmdCorpo').querySelector('.op-cli-cab');
    if (cab) $('cmdCorpo').style.setProperty('--cmd-cab-h', cab.offsetHeight + 'px');
    // depois de gravar, o painel volta aberto para o próximo lançamento
    if (cmd.painel && document.getElementById('painel-' + cmd.painel.comanda)) abrirPainel(cmd.painel.tipo, cmd.painel.comanda, true);
    else cmd.painel = null;
}

// ---------- Lançar produto / Receber pagamento — V.2611302300 ----------
// Igual ao formulário PB_10-02-Comanda_aberta do Access. Local sempre CTG. Preço vem do cadastro (o servidor confere).
const FORMAS_RECEBER = [['RS_Especie', 'Espécie (dinheiro)'], ['Cartao_Debito', 'Cartão de débito'], ['Cartao_Credito', 'Cartão de crédito'], ['Pix_Maquina', 'Pix na maquininha'], ['RS_Deposito', 'Pix / depósito na conta']];

async function carregarProdutos() {
    if (cmd.prods) return cmd.prods;
    const d = await buscar('/api/comandas/produtos');
    cmd.grupos = d.grupos;
    cmd.prods = d.produtos;
    return cmd.prods;
}

function saldoDaComanda(comanda) {
    const k = cmd.ficha.abertas.find((x) => String(x.comanda) === String(comanda));
    return k ? totaisComanda(k.linhas).saldo : 0;
}

async function abrirPainel(tipo, comanda, manterMsg = false) {
    document.querySelectorAll('.op-cmd-painel').forEach((p) => { p.hidden = true; p.innerHTML = ''; });
    const box = document.getElementById('painel-' + comanda);
    if (!box) return;
    cmd.painel = { tipo, comanda: String(comanda) };
    cmd.escolhido = null;
    const msg = manterMsg && cmd.ultimaMsg ? `<div class="op-cmd-ok">${cmd.ultimaMsg}</div>` : '';
    if (tipo === 'vale') {
        box.innerHTML = `${msg}
            <div class="op-cmd-pt">💸 Vale para ${esc(cmd.ficha.cliente.nome)} · ${String(comanda) === '' ? 'abre uma comanda nova' : 'comanda ' + esc(comanda)}</div>
            <div class="op-cmd-form">
                <label class="op-ed-campo"><small>Como o dinheiro saiu</small>
                    <select class="campo" id="vlForma"><option value="">— escolha —</option><option value="RS_Especie">Espécie (da gaveta)</option><option value="Pix">Pix</option></select></label>
                <label class="op-ed-campo"><small>Valor (R$)</small><input class="campo" id="vlValor" inputmode="decimal"></label>
                <label class="op-ed-campo op-cmd-obs"><small>Observação</small><input class="campo" id="vlObs" maxlength="200"></label>
            </div>
            <div id="vlResumo" class="op-cmd-resumo"></div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-sec" data-fechar-painel>Cancelar</button>
                <button type="button" class="btn btn-pri" id="vlGravar" disabled>💸 Lançar vale</button></div>`;
        box.hidden = false;
        resumoVale();
        $('vlForma').focus();
        return;
    }
    if (tipo === 'folha') {
        const k = cmd.ficha.abertas.find((x) => String(x.comanda) === String(comanda));
        const saldo = saldoDaComanda(comanda);
        const vales = arred(k.linhas.filter((l) => !l.pagamento && /^\s*vale/i.test(l.obs || '')).reduce((s, l) => s + (l.total || 0), 0));
        const t = totaisComanda(k.linhas);
        box.innerHTML = `${msg}
            <div class="op-cmd-pt">📋 Baixa em folha · comanda ${esc(comanda)}</div>
            <div class="op-cmd-totais op-cmd-folha-res"><span>Consumo <b>${fmtBRL(arred(t.consumo - vales))}</b></span><span>Vales <b>${fmtBRL(vales)}</b></span>
                <span>Já pago <b>${fmtBRL(t.pago)}</b></span><span class="op-cmd-saldo">Descontar do salário <b>${fmtBRL(saldo)}</b></span></div>
            <div class="op-cmd-resumo">A comanda será <b>fechada</b> com a forma "Baixa em folha". Nada entra no caixa.</div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-sec" data-fechar-painel>Cancelar</button>
                <button type="button" class="btn btn-pri" id="fdGravar">📋 Descontar ${fmtBRL(saldo)} em folha</button></div>`;
        box.hidden = false;
        $('fdGravar').focus();
        return;
    }
    if (tipo === 'receber') {
        const saldo = saldoDaComanda(comanda);
        box.innerHTML = `${msg}
            <div class="op-cmd-pt">💳 Receber pagamento · comanda ${esc(comanda)} · saldo <b>${fmtBRL(saldo)}</b></div>
            <div class="op-cmd-form">
                <label class="op-ed-campo"><small>Forma de pagamento</small>
                    <select class="campo" id="rcForma"><option value="">— escolha —</option>${FORMAS_RECEBER.map(([v, n]) => `<option value="${v}">${n}</option>`).join('')}</select></label>
                <label class="op-ed-campo"><small>Valor recebido (R$)</small><input class="campo" id="rcValor" inputmode="decimal" value="${saldo.toFixed(2).replace('.', ',')}"></label>
                <label class="op-ed-campo" id="rcDataCampo" hidden><small>Data em que caiu na conta</small><input class="campo" id="rcData" type="date" value="${hojeISO()}"></label>
                <label class="op-ed-campo op-cmd-obs"><small>Observação</small><input class="campo" id="rcObs" maxlength="250"></label>
            </div>
            <div id="rcResumo" class="op-cmd-resumo"></div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-sec" data-fechar-painel>Cancelar</button>
                <button type="button" class="btn btn-pri" id="rcGravar">💳 Receber</button></div>`;
        box.hidden = false;
        resumoReceber();
        $('rcForma').focus();
        return;
    }
    // lançar produto
    const nova = String(comanda) === '';
    const embs = cmd.ficha.embarcacoes;
    box.innerHTML = `${msg}
        <div class="op-cmd-pt">➕ ${nova ? 'Abrir comanda nova e lançar' : `Lançar produto · comanda ${esc(comanda)}`}</div>
        ${nova && embs.length ? `<label class="op-ed-campo op-cmd-emb"><small>Embarcação da comanda</small>
            <select class="campo" id="lpEmb"><option value="0">— nenhuma —</option>${embs.map((e) => `<option value="${e.numero}" ${embs.length === 1 ? 'selected' : ''}>${e.numero} · ${esc(e.nome_exib || e.nome || 'sem nome')} (${nomeVinculo(e.vinculo)})</option>`).join('')}</select></label>` : ''}
        <div class="op-cmd-form op-cmd-form-prod">
            <label class="op-ed-campo"><small>Grupo</small><select class="campo" id="lpGrupo"></select></label>
            <label class="op-ed-campo op-cmd-busca-prod"><small>Produto</small>
                <input class="campo" id="lpBusca" autocomplete="off" placeholder="Digite parte do nome (ex.: coca, gelo, gasolina)">
                <ul id="lpLista" class="op-cli-lista" hidden></ul></label>
        </div>
        <div id="lpEscolhido" class="op-cmd-escolhido">Nenhum produto escolhido.</div>
        <div class="op-cmd-form">
            <label class="op-ed-campo"><small id="lpQtdRot">Quantidade</small><input class="campo" id="lpQtd" inputmode="decimal" value="1"></label>
            <label class="op-ed-campo op-cmd-obs"><small>Observação</small><input class="campo" id="lpObs" maxlength="250"></label>
        </div>
        <div class="op-ed-botoes"><button type="button" class="btn btn-sec" data-fechar-painel>${manterMsg ? 'Fechar' : 'Cancelar'}</button>
            <button type="button" class="btn btn-pri" id="lpGravar" disabled>Lançar</button></div>`;
    box.hidden = false;
    $('lpBusca').focus();
    try {
        await carregarProdutos();
        if (!$('lpGrupo')) return;
        let grupo = '1';
        try { grupo = localStorage.getItem('cmd_grupo') || '1'; } catch { /* ignora */ }
        $('lpGrupo').innerHTML = Object.entries(cmd.grupos).map(([g, n]) => `<option value="${g}" ${g === grupo ? 'selected' : ''}>${esc(n)}</option>`).join('');
        filtrarProdutos(false);
    } catch (e) {
        $('lpEscolhido').innerHTML = `<span class="erro">Erro ao carregar os produtos: ${esc(e.message)}</span>`;
    }
}

function fecharPainel() {
    cmd.painel = null;
    cmd.ultimaMsg = '';
    document.querySelectorAll('.op-cmd-painel').forEach((p) => { p.hidden = true; p.innerHTML = ''; });
}

// Lista de produtos do grupo, filtrada pelo texto; com estoque primeiro (como no Access); inativos só se buscar pelo nome
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
function filtrarProdutos(mostrar = true) {
    if (!cmd.prods || !$('lpGrupo')) return;
    const g = Number($('lpGrupo').value);
    const termo = semAcento($('lpBusca').value.trim());
    const partes = termo.split(/\s+/).filter(Boolean);
    let lista = cmd.prods.filter((p) => p.grupo === g && (!p.inativo || partes.length)
        && partes.every((t) => semAcento(`${p.descricao} ${p.fabricante || ''} ${p.codigo}`).includes(t)));
    lista.sort((a, b) => (a.inativo - b.inativo) || ((b.estoque > 0) - (a.estoque > 0)) || String(a.descricao).localeCompare(String(b.descricao), 'pt-BR'));
    cmd.lista = lista.slice(0, 60);
    cmd.ativoProd = cmd.lista.length ? 0 : -1;
    desenharProdutos();
    $('lpLista').hidden = !mostrar || !cmd.lista.length;
}
function desenharProdutos() {
    $('lpLista').innerHTML = cmd.lista.map((p, i) => `
        <li data-i="${i}" class="${i === cmd.ativoProd ? 'ativo' : ''} ${p.inativo ? 'op-cmd-inativo' : ''}">
            <span><span class="r-nome">${esc(p.descricao)}</span>${p.inativo ? ' <em>inativo</em>' : ''}</span>
            <span class="r-info">${fmtBRL(p.preco)}${p.estoque !== null && p.grupo === 1 ? ` · est. ${fmtQtd(p.estoque)}` : ''}</span>
        </li>`).join('') || '<li class="op-cmd-nada">Nenhum produto com esse nome neste grupo.</li>';
    $('lpLista').querySelector('li.ativo')?.scrollIntoView({ block: 'nearest' });
}
// Produtos de "valor" (preço ±1, ex.: SERVIÇOS, PEÇAS): a quantidade é o valor em reais
const ehValor = (p) => p && Math.abs(p.preco) === 1;
function escolherProduto(p) {
    cmd.escolhido = p;
    $('lpLista').hidden = true;
    $('lpBusca').value = p.descricao;
    $('lpQtdRot').textContent = ehValor(p) ? 'Valor (R$)' : 'Quantidade';
    if (ehValor(p)) $('lpQtd').value = '';
    resumoLancar();
    $('lpQtd').focus();
    $('lpQtd').select();
}
// "1.234,56" → 1234.56 · "12,5" → 12.5 · "1.5" → 1.5 (sem vírgula, o ponto é decimal)
const numDigitado = (v) => {
    let s = String(v ?? '').trim().replace(/^R\$\s*/, '');
    if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
    return s === '' || !/^\d*\.?\d+$/.test(s) ? NaN : Number(s);
};
function resumoLancar() {
    const p = cmd.escolhido, btn = $('lpGravar');
    if (!p) { $('lpEscolhido').textContent = 'Nenhum produto escolhido.'; btn.disabled = true; btn.textContent = 'Lançar'; return; }
    const q = numDigitado($('lpQtd').value);
    const ok = Number.isFinite(q) && q > 0 && Math.abs(q * 100 - Math.round(q * 100)) < 1e-6;
    const total = ok ? arred(p.preco * q) : 0;
    $('lpEscolhido').innerHTML = `<b>${esc(p.descricao)}</b> · ${fmtBRL(p.preco)}${ehValor(p) ? ' (informe o valor)' : ' cada'}${p.inativo ? ' · <span class="erro">produto inativo</span>' : ''}`;
    btn.disabled = !ok;
    btn.textContent = ok ? (ehValor(p) ? `Lançar ${fmtBRL(total)}` : `Lançar ${fmtQtd(q)} × ${fmtBRL(p.preco)} = ${fmtBRL(total)}`) : 'Lançar';
}

async function postar(url, corpo) {
    const r = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    if (r.status === 401) { window.location.href = '/'; throw new Error('sessão expirada'); }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
    return d;
}
function erroPainel(msg) {
    const box = document.getElementById('painel-' + cmd.painel?.comanda);
    box?.querySelector('.op-cmd-erro')?.remove();
    box?.querySelector('.op-ed-botoes')?.insertAdjacentHTML('beforebegin', `<div class="op-cli-msg erro op-cmd-erro">❌ ${esc(msg)}</div>`);
}
// depois de gravar: recarrega a comanda e os números da tela
async function recarregarDepoisDeGravar() {
    cmd.abertas = null;
    await carregarComandasCliente(cmd.codigo);
    carregarNumeros();
}

async function gravarLancamento() {
    const p = cmd.escolhido;
    const q = numDigitado($('lpQtd').value);
    if (!p || !(q > 0)) return;
    const btn = $('lpGravar');
    btn.disabled = true; btn.textContent = 'Lançando…';
    const comanda = cmd.painel.comanda;
    try {
        const d = await postar('/api/comandas/lancar', {
            cliente: cmd.codigo, comanda: comanda === '' ? null : Number(comanda), emb: Number($('lpEmb')?.value || 0),
            produto: p.codigo, quant: q, obs: $('lpObs').value,
        });
        cmd.prods = null;   // estoque mudou
        cmd.ultimaMsg = `✅ ${d.nova ? `Comanda ${d.comanda} aberta. ` : ''}Lançado: ${fmtQtd(d.quant)} × ${esc(d.descricao)} = ${fmtBRL(d.total)}`;
        cmd.painel = { tipo: 'lancar', comanda: String(d.comanda) };   // continua lançando na mesma comanda
        await recarregarDepoisDeGravar();
    } catch (e) {
        erroPainel(e.message);
        btn.disabled = false; resumoLancar();
    }
}

function resumoReceber() {
    const forma = $('rcForma').value;
    const saldo = saldoDaComanda(cmd.painel.comanda);
    const v = numDigitado($('rcValor').value);
    $('rcDataCampo').hidden = forma !== 'RS_Deposito';
    const btn = $('rcGravar');
    let txt = '', ok = !!forma && Number.isFinite(v) && v > 0 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
    if (Number.isFinite(v) && v > 0) {
        const dif = arred(saldo - v);
        if (dif > 0.004) txt = `Fica faltando <b>${fmtBRL(dif)}</b> — a comanda continua aberta.`;
        else if (dif < -0.004) {
            if (forma && forma !== 'RS_Especie') { txt = '<span class="erro">Valor maior que o saldo: só é permitido em espécie (com troco).</span>'; ok = false; }
            else txt = `<b>Troco: ${fmtBRL(-dif)}</b> — a comanda será <b>fechada</b>.`;
        } else txt = 'Quita o saldo — a comanda será <b>fechada</b>.';
    }
    if (forma === 'RS_Deposito' && !$('rcData').value) ok = false;
    $('rcResumo').innerHTML = txt;
    btn.disabled = !ok;
    btn.textContent = ok ? `💳 Receber ${fmtBRL(v)}${forma ? ' em ' + FORMAS_RECEBER.find((f) => f[0] === forma)[1].replace(/ \(.*\)/, '').toLowerCase() : ''}` : '💳 Receber';
}

async function gravarRecebimento() {
    const btn = $('rcGravar');
    const comanda = cmd.painel.comanda;
    const valor = numDigitado($('rcValor').value);
    btn.disabled = true; btn.textContent = 'Recebendo…';
    try {
        const d = await postar('/api/comandas/receber', {
            cliente: cmd.codigo, comanda: Number(comanda), forma: $('rcForma').value, valor,
            saldo_visto: saldoDaComanda(comanda), data_deposito: $('rcData').value, obs: $('rcObs').value,
        });
        cmd.painel = null;
        await recarregarDepoisDeGravar();
        msgComandas(d.fechou
            ? `✅ Recebido ${fmtBRL(valor)}. Comanda ${d.comanda} fechada${d.troco ? ` · troco ${fmtBRL(d.troco)}` : ''}.`
            : `✅ Recebido ${fmtBRL(valor)}. Falta ${fmtBRL(d.residual)} na comanda ${d.comanda}.`);
    } catch (e) {
        erroPainel(e.message);
        btn.disabled = false; resumoReceber();
    }
}

async function cancelarItem(btn) {
    const id = Number(btn.dataset.cancelarItem);
    const l = cmd.ficha.abertas.flatMap((k) => k.linhas).find((x) => x.id === id);
    if (!l) return;
    const motivo = window.prompt(`Cancelar ${fmtQtd(l.quant)} × ${l.descricao} (${fmtBRL(l.total)})?

Entra um estorno na comanda e o produto volta para o estoque.
Informe o motivo:`, '');
    if (motivo === null) return;
    if (motivo.replace(/\s/g, '').length < 3) { msgComandas('❌ Informe o motivo do cancelamento. Nada foi feito.', true); return; }
    btn.disabled = true;
    try {
        const d = await postar('/api/comandas/cancelar-item', { cliente: cmd.codigo, id, motivo });
        await recarregarDepoisDeGravar();
        msgComandas(`✅ Cancelado: ${d.descricao} (${fmtBRL(d.total)}) na comanda ${d.comanda}.`);
    } catch (e) {
        btn.disabled = false;
        msgComandas('❌ ' + e.message, true);
    }
}
async function fecharComandaZerada(btn) {
    const comanda = btn.dataset.fecharZerada;
    if (!window.confirm(`Fechar a comanda ${comanda}?\nO saldo está zerado: nada será lançado no caixa.`)) return;
    btn.disabled = true; btn.textContent = 'Fechando…';
    try {
        await postar('/api/comandas/fechar-zerada', { cliente: cmd.codigo, comanda: Number(comanda) });
        cmd.painel = null;
        await recarregarDepoisDeGravar();
        msgComandas(`✅ Comanda ${comanda} fechada.`);
    } catch (e) {
        btn.disabled = false; btn.textContent = '✔ Fechar comanda';
        msgComandas('❌ ' + e.message, true);
    }
}
function resumoVale() {
    const forma = $('vlForma').value, v = numDigitado($('vlValor').value);
    const ok = !!forma && Number.isFinite(v) && v > 0 && Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
    $('vlResumo').innerHTML = forma === 'RS_Especie' ? 'Sai da gaveta: vira uma <b>sangria</b> automática no caixa de hoje.'
        : forma === 'Pix' ? 'Pix: não mexe na gaveta.' : '';
    $('vlGravar').disabled = !ok;
    $('vlGravar').textContent = ok ? `💸 Lançar vale de ${fmtBRL(v)}${forma === 'Pix' ? ' (Pix)' : ' (espécie)'}` : '💸 Lançar vale';
}
async function gravarVale() {
    const btn = $('vlGravar'), comanda = cmd.painel.comanda, valor = numDigitado($('vlValor').value);
    btn.disabled = true; btn.textContent = 'Lançando…';
    try {
        const d = await postar('/api/comandas/vale', {
            cliente: cmd.codigo, comanda: comanda === '' ? null : Number(comanda), valor, forma: $('vlForma').value, obs: $('vlObs').value,
        });
        cmd.painel = null;
        await recarregarDepoisDeGravar();
        msgComandas(`✅ Vale de ${fmtBRL(valor)} lançado na comanda ${d.comanda}${d.nova ? ' (nova)' : ''}.`);
    } catch (e) {
        erroPainel(e.message);
        resumoVale();
    }
}
async function gravarBaixaFolha(cliente, comanda, saldo) {
    return postar('/api/comandas/baixa-folha', { cliente, comanda: Number(comanda), saldo_visto: saldo });
}
async function gravarFolhaPainel() {
    const btn = $('fdGravar'), comanda = cmd.painel.comanda, saldo = saldoDaComanda(comanda);
    btn.disabled = true; btn.textContent = 'Gravando…';
    try {
        await gravarBaixaFolha(cmd.codigo, comanda, saldo);
        cmd.painel = null;
        await recarregarDepoisDeGravar();
        msgComandas(`✅ Comanda ${comanda} fechada: ${fmtBRL(saldo)} descontados em folha.`);
    } catch (e) {
        erroPainel(e.message);
        btn.disabled = false; btn.textContent = `📋 Descontar ${fmtBRL(saldo)} em folha`;
    }
}

// Lista "Folha dos funcionários" (só administradores)
async function desenharFolha() {
    cmd.codigo = null;
    cmd.vendoFolha = true;
    registrarTela({ tipo: 'folha' });
    const box = $('cmdCorpo');
    box.innerHTML = '<div class="op-cli-msg">Carregando a folha…</div>';
    try {
        const d = await buscar('/api/comandas/folha');
        cmd.folha = d.linhas;
        const comCmd = d.linhas.filter((l) => l.comanda !== null);
        const semCmd = d.linhas.filter((l) => l.comanda === null);
        const tot = (k) => arred(comCmd.reduce((s, l) => s + l[k], 0));
        const aDescontar = arred(comCmd.reduce((s, l) => s + Math.max(l.saldo, 0), 0));
        box.innerHTML = `
            <div class="op-cli-cab"><span class="c-nome">👷 Folha dos funcionários</span>
                <span class="op-cmd-acoes">
                    ${btnVoltarCmd()}
                    <button type="button" class="btn btn-sec" id="fdImprimir">🖨️ Imprimir</button>
                    <button type="button" class="btn btn-pri" id="fdTodos" ${comCmd.some((l) => l.saldo > 0.004) ? '' : 'disabled'}>📋 Baixa em folha de todos</button>
                    <button type="button" class="btn btn-sec" id="cmdVoltarLista">← Abertas</button>
                </span></div>
            ${d.linhas.length ? '' : '<div class="op-cli-msg">Nenhum cliente marcado como funcionário. Marque na ficha do cliente (👷 Funcionário).</div>'}
            <div class="op-cc-tabela op-folha"><table>
                <thead><tr><th>Funcionário</th><th class="num">Comanda</th><th>Desde</th><th class="num">Consumo</th><th class="num">Vales</th><th class="num">Já pago</th><th class="num">A descontar</th><th></th></tr></thead>
                <tbody>${comCmd.map((l, i) => `
                    <tr data-folha-cliente="${l.cliente}">
                        <td><span class="r-cod">${l.cliente}</span> ${esc(l.nome)}</td><td class="num">${l.comanda}</td><td>${fmtData(l.desde)}</td>
                        <td class="num">${fmtBRL(l.consumo)}</td><td class="num">${fmtBRL(l.vales)}</td><td class="num">${fmtBRL(l.pago)}</td>
                        <td class="num"><b class="${classeSaldo(l.saldo)}">${fmtBRL(l.saldo)}</b></td>
                        <td>${l.saldo > 0.004 ? `<button type="button" class="btn btn-sec op-folha-baixa" data-folha-i="${i}">📋 Baixa</button>` : ''}</td>
                    </tr>`).join('')}
                ${comCmd.length ? `<tr class="op-cx-total"><td>Total</td><td></td><td></td><td class="num">${fmtBRL(tot('consumo'))}</td><td class="num">${fmtBRL(tot('vales'))}</td><td class="num">${fmtBRL(tot('pago'))}</td><td class="num">${fmtBRL(aDescontar)}</td><td></td></tr>` : ''}
                ${semCmd.map((l) => `<tr data-folha-cliente="${l.cliente}"><td><span class="r-cod">${l.cliente}</span> ${esc(l.nome)}</td><td colspan="7" class="op-cli-msg">sem comanda aberta</td></tr>`).join('')}
                </tbody></table></div>
            <div class="op-cli-msg">Vales = itens com observação "VALE". A baixa fecha a comanda com a forma "Baixa em folha" e não lança nada no caixa.</div>`;
        cmd.folhaComCmd = comCmd;
    } catch (e) {
        box.innerHTML = `<div class="op-cli-msg erro">Erro ao carregar a folha: ${esc(e.message)}</div>`;
    }
}
async function baixaFolhaDaLista(idx) {
    const l = cmd.folhaComCmd[idx];
    if (!window.confirm(`Dar baixa em folha de ${fmtBRL(l.saldo)} — ${l.nome} (comanda ${l.comanda})?\nA comanda será fechada.`)) return;
    try {
        await gravarBaixaFolha(l.cliente, l.comanda, l.saldo);
        cmd.abertas = null; carregarNumeros();
        await desenharFolha();
        msgComandas(`✅ ${l.nome}: comanda ${l.comanda} fechada, ${fmtBRL(l.saldo)} em folha.`);
    } catch (e) { msgComandas('❌ ' + e.message, true); }
}
async function baixaFolhaTodos() {
    const lista = cmd.folhaComCmd.filter((l) => l.saldo > 0.004);
    const total = arred(lista.reduce((s, l) => s + l.saldo, 0));
    if (!window.confirm(`Dar baixa em folha de ${lista.length} comanda(s), total ${fmtBRL(total)}?\nTodas serão fechadas.`)) return;
    const ok = [], falhas = [];
    for (const l of lista) {
        try { await gravarBaixaFolha(l.cliente, l.comanda, l.saldo); ok.push(l); } catch (e) { falhas.push(`${l.nome}: ${e.message}`); }
    }
    cmd.abertas = null; carregarNumeros();
    await desenharFolha();
    msgComandas(`${ok.length ? `✅ ${ok.length} comanda(s) baixada(s) em folha.` : ''}${falhas.length ? ` ❌ Falharam: ${falhas.join(' · ')}` : ''}`, falhas.length > 0);
}
function imprimirFolha() {
    const tab = document.querySelector('.op-folha table');
    if (!tab) return;
    const copia = tab.cloneNode(true);
    copia.querySelectorAll('button').forEach((b) => b.remove());
    const w = window.open('', '_blank');
    if (!w) { msgComandas('O navegador bloqueou a janela de impressão.', true); return; }
    w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Folha dos funcionários</title>
        <style>body{font-family:Arial,sans-serif;font-size:12px;margin:20px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:4px 6px;text-align:left}.num{text-align:right}.r-cod{color:#666;margin-right:6px}</style></head>
        <body><h2>Folha dos funcionários — comandas a descontar</h2><p>Emitido em ${new Date().toLocaleString('pt-BR')}</p>${copia.outerHTML}</body></html>`);
    w.document.close(); w.focus(); w.print();
}

async function alternarFechadaCmd(tr) {
    const prox = tr.nextElementSibling, ver = tr.querySelector('.op-cmd-ver');
    if (prox && prox.classList.contains('op-cmd-detalhe')) { prox.remove(); ver.textContent = 'ver itens ▸'; return; }
    ver.textContent = 'carregando…';
    try {
        const d = await buscar(`/api/comandas/fechada/${tr.dataset.comanda}?cliente=${cmd.codigo}`);
        const caixa = d.caixa.map((x) => {
            const partes = [[x.pix_maquina ? 'Pix (maquininha)' : 'Débito', x.debito], ['Crédito', x.credito], ['Espécie', x.especie], ['Pix / depósito', x.deposito], ['Boleto', x.boleto]]
                .filter(([, v]) => v).map(([n, v]) => `${n} ${fmtBRL(v)}`);
            return `${fmtDataHora(x.data)}: ${partes.join(' + ') || 'R$ 0,00'}${x.local ? ' (' + esc(x.local) + ')' : ''}`;
        });
        const det = document.createElement('tr');
        det.className = 'op-cmd-detalhe';
        det.innerHTML = `<td colspan="7"><table class="tab-itens">${cabecalhoComanda()}<tbody>${linhasComanda(d.itens)}</tbody></table>
            <div class="op-cli-msg">${caixa.length ? '🧾 Caixa: ' + caixa.join(' · ') : 'Sem lançamento no caixa para esta comanda.'}</div></td>`;
        tr.after(det);
        ver.textContent = 'fechar ▾';
    } catch (e) {
        ver.textContent = 'ver itens ▸';
        msgComandas('Erro ao abrir a comanda: ' + e.message, true);
    }
}

function ligarJanelaComandas() {
    // O número "comandas abertas" abre a janela (sem tela completa: as páginas antigas têm a barra lateral)
    // V.2612091430: o bloco "Comandas" saiu da tela inicial (pedido do Ricardo)
    for (const id of ['numComandas']) {
        $(id).addEventListener('click', (ev) => {
            ev.preventDefault();
            abrirComandas();
        });
    }
    // Ficha do cliente → "Ver comandas"
    $('cliFicha').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-ver-comandas]');
        if (b) abrirComandas(Number(b.dataset.verComandas), { tipo: 'ficha', codigo: Number(b.dataset.verComandas) });
    });
    $('cmdCorpo').addEventListener('click', async (ev) => {
        const wpp = ev.target.closest('[data-cobrar]');
        if (wpp) {
            const ok = await copiarTexto(textoCobranca(Number(wpp.dataset.cobrar)));
            wpp.classList.add(ok ? 'copiado' : 'falhou');
            wpp.title = ok ? 'Mensagem copiada: é só colar no WhatsApp' : 'Não foi possível copiar';
            msgComandas(ok ? `✔ Mensagem de cobrança (${fmtBRL(Number(wpp.dataset.cobrar))}) copiada. É só colar no WhatsApp.` : 'Não foi possível copiar a mensagem.', !ok);
            setTimeout(() => wpp.classList.remove('copiado', 'falhou'), 2500);
            return;
        }
        const linha = ev.target.closest('.op-cmd-lista tr[data-cliente]');
        if (linha) { carregarComandasCliente(Number(linha.dataset.cliente)); return; }
        const f = ev.target.closest('tr.op-cmd-fechada');
        if (f) { alternarFechadaCmd(f); return; }
        if (ev.target.closest('#cmdVoltarLista')) { $('cmdBusca').value = ''; msgComandas(''); desenharAbertas(); $('cmdBusca').focus(); }
        else if (ev.target.closest('#cmdVerFicha')) {
            const cod = cmd.codigo;
            fecharComandas();
            abrirCliente();
            carregarFicha(cod);
        }
    });
    // Lançar / Receber
    $('cmdCorpo').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-painel]');
        if (b && !b.disabled) { cmd.ultimaMsg = ''; abrirPainel(b.dataset.painel, b.dataset.comanda); return; }
        if (ev.target.closest('[data-fechar-painel]')) fecharPainel();
        else if (ev.target.closest('#cmdVoltar')) voltarCmd();
        else if (ev.target.closest('#cmdFechTit')) { cmd.verFechadas = !cmd.verFechadas; desenharComandasCliente(); }
        else if (ev.target.closest('[data-cancelar-item]')) cancelarItem(ev.target.closest('[data-cancelar-item]'));
        else if (ev.target.closest('[data-fechar-zerada]')) fecharComandaZerada(ev.target.closest('[data-fechar-zerada]'));
        else if (ev.target.closest('#vlGravar')) gravarVale();
        else if (ev.target.closest('#fdGravar')) gravarFolhaPainel();
        else if (ev.target.closest('#cmdFolha')) { msgComandas(''); desenharFolha(); }
        else if (ev.target.closest('#fdTodos')) baixaFolhaTodos();
        else if (ev.target.closest('#fdImprimir')) imprimirFolha();
        else if (ev.target.closest('[data-folha-i]')) baixaFolhaDaLista(Number(ev.target.closest('[data-folha-i]').dataset.folhaI));
        else if (ev.target.closest('tr[data-folha-cliente]')) carregarComandasCliente(Number(ev.target.closest('tr[data-folha-cliente]').dataset.folhaCliente));
        else if (ev.target.closest('#lpGravar')) gravarLancamento();
        else if (ev.target.closest('#rcGravar')) gravarRecebimento();
    });
    $('cmdCorpo').addEventListener('mousedown', (ev) => {
        const li = ev.target.closest('#lpLista li[data-i]');
        if (li) { ev.preventDefault(); escolherProduto(cmd.lista[Number(li.dataset.i)]); }
    });
    $('cmdCorpo').addEventListener('input', (ev) => {
        const id = ev.target.id;
        if (id === 'lpBusca') { cmd.escolhido = null; filtrarProdutos(true); resumoLancar(); }
        else if (id === 'lpQtd') resumoLancar();
        else if (id === 'rcValor' || id === 'rcData') resumoReceber();
        else if (id === 'vlValor' || id === 'vlObs') resumoVale();
        if (id.startsWith('lp') || id.startsWith('rc') || id.startsWith('vl')) document.querySelector('.op-cmd-erro')?.remove();
    });
    $('cmdCorpo').addEventListener('focusin', (ev) => {
        if (ev.target.id === 'lpBusca' && !cmd.escolhido) filtrarProdutos(true);
    });
    $('cmdCorpo').addEventListener('focusout', (ev) => {
        if (ev.target.id === 'lpBusca') setTimeout(() => { if ($('lpLista')) $('lpLista').hidden = true; }, 150);
    });
    $('cmdCorpo').addEventListener('keydown', (ev) => {
        if (ev.target.id === 'cmdFechTit' && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); ev.target.click(); return; }
        if (ev.target.id === 'lpBusca') {
            const n = cmd.lista?.length || 0, aberta = !$('lpLista').hidden;
            if (ev.key === 'ArrowDown' && n) { ev.preventDefault(); if (!aberta) $('lpLista').hidden = false; else cmd.ativoProd = (cmd.ativoProd + 1) % n; desenharProdutos(); }
            else if (ev.key === 'ArrowUp' && n && aberta) { ev.preventDefault(); cmd.ativoProd = (cmd.ativoProd - 1 + n) % n; desenharProdutos(); }
            else if (ev.key === 'Enter') { ev.preventDefault(); if (n && cmd.ativoProd >= 0) escolherProduto(cmd.lista[cmd.ativoProd]); }
        } else if (ev.key === 'Enter' && (ev.target.id === 'lpQtd' || ev.target.id === 'lpObs')) {
            ev.preventDefault(); if (!$('lpGravar').disabled) gravarLancamento();
        } else if (ev.key === 'Enter' && ev.target.id?.startsWith('rc') && ev.target.tagName === 'INPUT') {
            ev.preventDefault(); if (!$('rcGravar').disabled) gravarRecebimento();
        } else if (ev.key === 'Enter' && ev.target.id?.startsWith('vl') && ev.target.tagName === 'INPUT') {
            ev.preventDefault(); if (!$('vlGravar').disabled) gravarVale();
        }
    });
    $('cmdCorpo').addEventListener('change', (ev) => {
        if (ev.target.id === 'lpGrupo') {
            try { localStorage.setItem('cmd_grupo', ev.target.value); } catch { /* ignora */ }
            cmd.escolhido = null; $('lpBusca').value = ''; filtrarProdutos(true); resumoLancar(); $('lpBusca').focus();
        } else if (ev.target.id === 'vlForma') {
            resumoVale(); $('vlValor').focus();
        } else if (ev.target.id === 'rcForma') {
            resumoReceber();
            if (ev.target.value === 'RS_Deposito') $('rcData').focus(); else { $('rcValor').focus(); $('rcValor').select(); }
        }
    });
    $('cmdCorpo').addEventListener('change', (ev) => {
        if (ev.target.id !== 'cmdAgrupar') return;
        cmd.agrupar = ev.target.checked;
        try { localStorage.setItem('cmd_agrupar', cmd.agrupar ? '1' : '0'); } catch { /* ignora */ }
        desenharComandasCliente();
    });
    $('cmdBusca').addEventListener('input', () => {
        clearTimeout(cmd.timer);
        cmd.timer = setTimeout(buscarClientesCmd, 250);
    });
    $('cmdBusca').addEventListener('keydown', (ev) => {
        const n = cmd.resultados.length;
        const listaAberta = !$('cmdResultados').hidden;
        if (ev.key === 'ArrowDown' && listaAberta && n) { ev.preventDefault(); cmd.ativo = (cmd.ativo + 1) % n; desenharResultadosCmd(); }
        else if (ev.key === 'ArrowUp' && listaAberta && n) { ev.preventDefault(); cmd.ativo = (cmd.ativo - 1 + n) % n; desenharResultadosCmd(); }
        else if (ev.key === 'Enter') {
            ev.preventDefault();
            clearTimeout(cmd.timer);
            const q = $('cmdBusca').value.trim();
            if (listaAberta && cmd.qRes === q && cmd.ativo >= 0) carregarComandasCliente(cmd.resultados[cmd.ativo].codigo);
            else if (/^\d{1,6}$/.test(q)) carregarComandasCliente(Number(q));
            else buscarClientesCmd();
        }
    });
    $('cmdResultados').addEventListener('mousedown', (ev) => {
        const li = ev.target.closest('li[data-i]');
        if (li) { ev.preventDefault(); carregarComandasCliente(cmd.resultados[Number(li.dataset.i)].codigo); }
    });
    $('modalComandas').addEventListener('click', (ev) => {
        if (ev.target.closest('[data-fechar]')) fecharComandas();
    });
    document.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Escape' || $('modalComandas').hidden) return;
        if (!$('cmdResultados').hidden) $('cmdResultados').hidden = true;
        else if ($('lpLista') && !$('lpLista').hidden) $('lpLista').hidden = true;
        else if (cmd.painel) fecharPainel();   // Esc no lançamento/recebimento: fecha o painel, não a janela
        else fecharComandas();
    });
    if (location.hash === '#comandas') abrirComandas();
}

let primeiroNome = '';
document.addEventListener('DOMContentLoaded', async () => {
    let usuario = null;
    try { usuario = JSON.parse(localStorage.getItem('usuario')); } catch { /* sem armazenamento */ }
    if (!usuario) { window.location.href = '/'; return; }

    primeiroNome = String(usuario.nome || '').split(' ')[0];
    $('nomeUsuario').textContent = usuario.nome;
    try {
        const r = await fetch('/api/usuarios/me/acessos', { credentials: 'include' });
        if (r.status === 401) { window.location.href = '/'; return; }
        ACS = (await r.json()).acessos || {};
    } catch { ACS = {}; }
    aplicarAcessosTela();
    if (pd('dashboard')) $('lnkAdministrativo').hidden = false;   // volta ao site administrativo (o Operacional abre em tela cheia)
    if (pd('op.ideias', 'sim')) {
        // 💡 só aparece onde a lista existe (cópia local do Ricardo); no site publicado fica escondido
        fetch('/api/ideias', { credentials: 'include' }).then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (d?.disponivel) { ide.dados = d; $('btnIdeias').hidden = false; } }).catch(() => {});
    }
    cli.admin = pd('cad.clientes.funcionario', 'sim');
    cli.podeEditar = pd('op.clientes', 'alterar');
    ligarJanelaCliente();
    ligarJanelaComandas();
    ligarJanelaCaixa(usuario);
    ligarJanelaEmb();
    ligarJanelaOS();
    ligarAbastecimento();
    ligarPDV();
    ligarJanelaSaidas();
    if ($('blocoMensalidade')) ligarJanelaMens();
    if ($('blocoEstoque')) ligarJanelaEstoque();
    if ($('blocoDisparos')) ligarDisparos();
    ligarPendencias();
    ligarIdeias();
    ligarRotinaOS();
    ligarTrocaDono();
    ligarNovaEmb();
    if (EMBED_EMB) { iniciarEmbedEmb(); return; }
    $('cliFicha').addEventListener('change', async (ev) => {
        if (ev.target.id !== 'cliFuncionario') return;
        const caixa = ev.target, marcar = caixa.checked, cod = cli.bruto.codigo;
        if (!window.confirm(marcar ? `Marcar ${cli.bruto.nome} como FUNCIONÁRIO?\n(comanda passa a ter Vale e Baixa em folha)` : `Desmarcar ${cli.bruto.nome} como funcionário?`)) { caixa.checked = !marcar; return; }
        caixa.disabled = true;
        try {
            const r = await fetch(`/api/clientes/${cod}/funcionario`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ funcionario: marcar }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
            cli.bruto.funcionario = marcar;
            msgCliente(marcar ? '✅ Marcado como funcionário.' : '✅ Desmarcado como funcionário.');
        } catch (e) {
            caixa.checked = !marcar;
            msgCliente('❌ ' + e.message, true);
        } finally { caixa.disabled = false; }
    });

    $('btnLogout').addEventListener('click', async () => {
        try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch { /* ignora */ }
        try { localStorage.removeItem('usuario'); } catch { /* ignora */ }
        window.location.href = '/';
    });

    relogio();
    carregarNumeros();
    setInterval(carregarNumeros, 60000);
    setInterval(relogio, 15000);
});

// ============================================================
// JANELA "CAIXA" — V.2611302359
// Recebimentos do dia por forma (com as taxas da maquininha), espécie esperada na gaveta,
// abertura / sangria / reforço / fechamento com conferência. Período: um dia por linha.
// ============================================================
const NOMES_CX = { RS_Especie: '💵 Espécie', Cartao_Debito: '💳 Débito', Cartao_Credito: '💳 Crédito', Pix_Maquina: '📲 Pix maquininha', RS_Deposito: '🏦 Pix / depósito na conta', RS_Boleto: '📄 Boleto' };
const ORDEM_CX = ['RS_Especie', 'Cartao_Debito', 'Cartao_Credito', 'Pix_Maquina', 'RS_Deposito', 'RS_Boleto'];
const CONF_CX = [['especie', 'RS_Especie', 'Espécie na gaveta'], ['debito', 'Cartao_Debito', 'Débito (maquininha)'], ['credito', 'Cartao_Credito', 'Crédito (maquininha)'], ['pix_maquina', 'Pix_Maquina', 'Pix (maquininha)']];
const TIPOS_MOV = { ABERTURA: '🔓 Abertura', SANGRIA: '⬆️ Sangria', REFORCO: '⬇️ Reforço', FECHAMENTO: '🔒 Fechamento' };
const cx = { aba: 'dia', dia: null, dados: null, per: null, painel: null, admin: false, podeGravar: false };

function msgCaixa(t, erro = false) { $('cxMsg').innerHTML = t; $('cxMsg').classList.toggle('erro', erro); }
const somaDia = (n) => new Date(Date.parse(cx.dia + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const fmtTaxa = (t) => [t.pct ? `${String(t.pct).replace('.', ',')}%` : '', t.fixo ? `${fmtBRL(t.fixo)} por transação` : ''].filter(Boolean).join(' + ') || 'sem taxa';
const horaDe = (s) => (s ? s.slice(11, 16) : '');
const difTxt = (dif) => (Math.abs(dif) < 0.005 ? '✔' : (dif > 0 ? '+' : '') + fmtBRL(dif));

function abrirCaixa() {
    $('modalCaixa').hidden = false;
    msgCaixa('');
    trocarAba('dia');
    carregarDia(hojeISO());
}
const fecharCaixa = () => { $('modalCaixa').hidden = true; };
function trocarAba(aba) {
    cx.aba = aba;
    document.querySelectorAll('.op-cx-aba').forEach((b) => b.classList.toggle('ativa', b.dataset.aba === aba));
    $('cxDatasDia').hidden = aba !== 'dia';
    $('cxDatasPer').hidden = aba !== 'periodo';
}

async function carregarDia(dia) {
    cx.dia = dia; cx.painel = null;
    $('cxData').value = dia;
    $('cxCorpo').innerHTML = '<div class="op-cli-msg">Carregando…</div>';
    try {
        cx.dados = await buscar('/api/caixa/dia?data=' + dia);
        $('cxProx').disabled = dia >= cx.dados.hoje;
        desenharDia();
    } catch (e) {
        $('cxCorpo').innerHTML = `<div class="op-cli-msg erro">Erro ao carregar o caixa: ${esc(e.message)}</div>`;
    }
}

function situacaoCaixa(d) {
    const ab = d.movimentos.find((m) => m.tipo === 'ABERTURA' && !m.cancelado_em);
    const fe = d.movimentos.find((m) => m.tipo === 'FECHAMENTO' && !m.cancelado_em);
    if (!d.tabela_ok) return '<span class="op-cx-sit op-cx-sit-off">Abertura e fechamento ainda não ativados</span>';
    if (fe) return `<span class="op-cx-sit op-cx-sit-fechado">🔒 Fechado às ${horaDe(fe.criado_em)} por ${esc(fe.criado_por_nome || '?')}</span>`;
    if (ab) return `<span class="op-cx-sit op-cx-sit-aberto">🔓 Aberto às ${horaDe(ab.criado_em)} por ${esc(ab.criado_por_nome || '?')}</span>`;
    return '<span class="op-cx-sit op-cx-sit-nao">Caixa não aberto</span>';
}

function desenharDia() {
    const d = cx.dados, t = d.totais, e = d.esperado;
    const ehHoje = d.dia === d.hoje;
    const pode = d.tabela_ok && cx.podeGravar && (ehHoje || cx.admin);
    const botoes = !pode || d.fechado ? '' : `
        ${d.aberto ? '' : '<button type="button" class="btn btn-pri" data-cx-painel="abrir">🔓 Abrir caixa</button>'}
        <button type="button" class="btn btn-sec" data-cx-painel="SANGRIA">⬆️ Sangria (retirada)</button>
        <button type="button" class="btn btn-sec" data-cx-painel="REFORCO">⬇️ Reforço (troco)</button>
        <button type="button" class="btn btn-pri" data-cx-painel="fechar">🔒 Fechar caixa</button>`;
    const formas = ORDEM_CX.filter((f) => f !== 'RS_Boleto' || t[f].bruto);
    const bruto = arred(formas.reduce((s, f) => s + t[f].bruto, 0));
    const taxa = arred(formas.reduce((s, f) => s + t[f].taxa, 0));
    const cards = formas.map((f) => `
        <div class="op-cx-card">
            <div class="op-cx-card-n">${NOMES_CX[f]}</div>
            <div class="op-cx-card-v">${fmtBRL(t[f].bruto)}</div>
            <div class="op-cx-card-d">${t[f].qtd} receb.${t[f].taxa ? ` · taxa <span class="op-saldo-neg">−${fmtBRL(t[f].taxa)}</span><br>líquido <b>${fmtBRL(t[f].liquido)}</b>` : ''}</div>
        </div>`).join('');

    const fe = d.movimentos.find((m) => m.tipo === 'FECHAMENTO' && !m.cancelado_em);
    let conferencia = '';
    if (fe) {
        const esp = fe.esperado || e;
        let soma = 0;
        const linhas = CONF_CX.map(([k, , nome]) => {
            const dif = arred(Number(fe[k] || 0) - Number(esp[k] || 0)); soma += dif;
            return `<tr><td>${nome}</td><td class="num">${fmtBRL(esp[k])}</td><td class="num">${fmtBRL(fe[k])}</td><td class="num ${classeSaldo(dif)}">${difTxt(dif)}</td></tr>`;
        }).join('');
        soma = arred(soma);
        conferencia = `<div class="op-cli-sec">Conferência do fechamento</div>
            <table class="tabela op-cx-tab"><thead><tr><th></th><th class="num">Sistema</th><th class="num">Conferido</th><th class="num">Diferença</th></tr></thead>
            <tbody>${linhas}<tr class="op-cx-total"><td>Total</td><td></td><td></td><td class="num ${classeSaldo(soma)}">${Math.abs(soma) < 0.005 ? '✔ bateu' : (soma > 0 ? 'sobrou ' : 'faltou ') + fmtBRL(Math.abs(soma))}</td></tr></tbody></table>
            ${fe.obs ? `<div class="op-cli-msg">📝 ${esc(fe.obs)}</div>` : ''}
            ${d.depois_do_fechamento ? `<div class="op-cmd-erro">⚠️ Entrou movimento depois do fechamento: ${Object.entries(d.depois_do_fechamento).map(([k, v]) => `${CONF_CX.find((c) => c[0] === k)[2]} ${v > 0 ? '+' : ''}${fmtBRL(v)}`).join(' · ')}</div>` : ''}`;
    }

    const movs = d.movimentos.length ? `<div class="op-cli-sec">Movimentos do caixa</div>
        <table class="tabela op-cx-tab"><tbody>${d.movimentos.map((m) => `
            <tr class="${m.cancelado_em ? 'op-cx-cancelado' : ''}">
                <td>${horaDe(m.criado_em)}</td><td>${TIPOS_MOV[m.tipo]}</td>
                <td class="num">${m.tipo === 'FECHAMENTO' ? 'contado ' + fmtBRL(m.especie) : fmtBRL(m.especie)}</td>
                <td>${esc(m.obs || '')}${m.cancelado_em ? `<br><small>❌ cancelado por ${esc(m.cancelado_por_nome || '?')}: ${esc(m.motivo_cancelamento || '')}</small>` : ''}</td>
                <td><small>${esc(m.criado_por_nome || '')}</small></td>
                <td>${cx.cancelar && !m.cancelado_em && d.gravacao_liberada ? `<button type="button" class="btn btn-sec op-cx-cancelar" data-cx-cancelar="${m.id}">${m.tipo === 'FECHAMENTO' ? 'Reabrir' : 'Cancelar'}</button>` : ''}</td>
            </tr>`).join('')}</tbody></table>` : '';

    const receb = d.recebimentos.length ? `<table class="tabela op-cx-tab op-cx-receb">
        <thead><tr><th>Hora</th><th class="num">Comanda</th><th>Cliente</th><th>Forma</th><th class="num">Valor</th><th class="num">Taxa</th></tr></thead>
        <tbody>${d.recebimentos.map((r) => `
            <tr ${r.cliente ? `data-cx-cliente="${r.cliente}" title="Abrir as comandas deste cliente"` : ''}>
                <td>${horaDe(r.hora)}</td><td class="num">${r.comanda}</td><td>${esc(r.cliente_nome || (r.cliente ? '#' + r.cliente : '?'))}</td>
                <td>${NOMES_CX[r.forma] || esc(r.forma)}</td><td class="num">${fmtBRL(r.valor)}</td><td class="num">${r.taxa ? fmtBRL(r.taxa) : ''}</td>
            </tr>`).join('')}</tbody></table>` : '<div class="op-cli-msg">Nenhum recebimento neste dia.</div>';

    $('cxCorpo').innerHTML = `
        <div class="op-cx-topo">
            <div><b>${new Date(d.dia + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</b>${ehHoje ? ' · hoje' : ''}<br>${situacaoCaixa(d)}</div>
            <div class="op-cx-botoes">${botoes}</div>
        </div>
        ${!d.tabela_ok ? '<div class="op-cli-msg">ℹ️ Os recebimentos abaixo já valem. Abrir, sangria e fechar ficam disponíveis depois que a tabela do controle de caixa for criada no banco.</div>' : ''}
        ${d.tabela_ok && !d.gravacao_liberada ? '<div class="op-cli-msg">ℹ️ Gravação do caixa desligada nesta cópia (CAIXA_LIBERAR_GRAVACAO).</div>' : ''}
        <div id="cxPainel" class="op-cmd-painel" hidden></div>
        <div class="op-cx-cards">${cards}</div>
        <div class="op-cx-resumo">
            <span>Recebido no dia <b>${fmtBRL(bruto)}</b></span>
            <span>Taxas <b class="op-saldo-neg">−${fmtBRL(taxa)}</b></span>
            <span>Líquido <b>${fmtBRL(bruto - taxa)}</b></span>
        </div>
        <div class="op-cx-gaveta">💵 <b>Espécie esperada na gaveta: ${fmtBRL(e.especie)}</b>
            <small>= troco inicial ${fmtBRL(e.abertura)} + recebido ${fmtBRL(t.RS_Especie.bruto)}${e.reforcos ? ` + reforços ${fmtBRL(e.reforcos)}` : ''}${e.sangrias ? ` − sangrias ${fmtBRL(e.sangrias)}` : ''}</small></div>
        ${conferencia}
        ${movs}
        ${(d.funcionarios || []).length ? `<div class="op-cli-sec">👷 Funcionários <span class="op-cli-so-ver">não entram nos totais acima</span></div>
            <table class="tabela op-cx-tab"><tbody>${d.funcionarios.map((f) => `
                <tr ${f.cliente ? `data-cx-cliente="${f.cliente}"` : ''}><td>${horaDe(f.hora)}</td>
                    <td>${{ FOLHA: '📋 Baixa em folha', VALE_ESPECIE: '💸 Vale espécie (sangria)', VALE_PIX: '💸 Vale Pix', VALE: '💸 Vale' }[f.tipo] || esc(f.tipo)}</td>
                    <td>${esc(f.nome || '')}</td><td class="num">${f.comanda ?? ''}</td><td class="num">${fmtBRL(f.valor)}</td></tr>`).join('')}</tbody></table>` : ''}
        <div class="op-cli-sec">Recebimentos (${d.recebimentos.length})</div>
        ${receb}
        <div class="op-cli-msg op-cx-taxas">Taxas: débito ${fmtTaxa(d.taxas.Cartao_Debito)} · crédito ${fmtTaxa(d.taxas.Cartao_Credito)} · Pix maquininha ${fmtTaxa(d.taxas.Pix_Maquina)} · Pix na conta ${fmtTaxa(d.taxas.RS_Deposito)}. Até 30/11/2026 o Pix da maquininha era lançado como débito.</div>`;
}

function abrirPainelCx(tipo) {
    const d = cx.dados, box = $('cxPainel');
    cx.painel = tipo;
    let html = '';
    if (tipo === 'abrir') {
        const sug = d.sugestao_abertura;
        html = `<div class="op-cmd-pt">🔓 Abrir o caixa · ${fmtData(d.dia)}</div>
            <div class="op-cmd-form">
                <label class="op-ed-campo"><small>Troco inicial em espécie (R$)</small><input class="campo" id="cxValor" inputmode="decimal" value="${sug ? sug.especie.toFixed(2).replace('.', ',') : ''}"></label>
                <label class="op-ed-campo op-cmd-obs"><small>Observação</small><input class="campo" id="cxObs" maxlength="250"></label>
            </div>
            <div id="cxResumo" class="op-cmd-resumo">${sug ? `Sugestão: o que foi contado no fechamento de ${fmtData(sug.dia)}.` : 'Conte o dinheiro da gaveta antes de começar.'}</div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-sec" data-cx-fechar-painel>Cancelar</button><button type="button" class="btn btn-pri" id="cxGravar">🔓 Abrir caixa</button></div>`;
    } else if (tipo === 'SANGRIA' || tipo === 'REFORCO') {
        const s = tipo === 'SANGRIA';
        html = `<div class="op-cmd-pt">${s ? '⬆️ Sangria: dinheiro que SAI da gaveta' : '⬇️ Reforço: dinheiro que ENTRA na gaveta (troco)'}</div>
            <div class="op-cmd-form">
                <label class="op-ed-campo"><small>Valor (R$)</small><input class="campo" id="cxValor" inputmode="decimal"></label>
                <label class="op-ed-campo op-cmd-obs"><small>${s ? 'Para onde foi (obrigatório)' : 'De onde veio (obrigatório)'}</small><input class="campo" id="cxObs" maxlength="250" placeholder="${s ? 'ex.: cofre, pagamento do gelo' : 'ex.: troco trazido do escritório'}"></label>
            </div>
            <div id="cxResumo" class="op-cmd-resumo"></div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-sec" data-cx-fechar-painel>Cancelar</button><button type="button" class="btn btn-pri" id="cxGravar">${s ? '⬆️ Registrar sangria' : '⬇️ Registrar reforço'}</button></div>`;
    } else if (tipo === 'fechar') {
        html = `<div class="op-cmd-pt">🔒 Fechar o caixa · ${fmtData(d.dia)} — conte a gaveta e tire o relatório da maquininha</div>
            <table class="tabela op-cx-tab op-cx-fechar"><thead><tr><th></th><th class="num">Sistema</th><th class="num">Conferido (R$)</th><th class="num">Diferença</th></tr></thead><tbody>
            ${CONF_CX.map(([k, , nome]) => `<tr><td>${nome}</td><td class="num">${fmtBRL(d.esperado[k])}</td>
                <td class="num"><input class="campo" data-cx-conf="${k}" inputmode="decimal" placeholder="0,00"></td><td class="num" id="cxDif-${k}"></td></tr>`).join('')}
            <tr class="op-cx-total"><td>Total</td><td></td><td></td><td class="num" id="cxDifTot"></td></tr></tbody></table>
            ${d.esperado.pix_deposito ? `<div class="op-cli-msg">🏦 Pix / depósito na conta: ${fmtBRL(d.esperado.pix_deposito)} — conferir no extrato do banco.</div>` : ''}
            <label class="op-ed-campo op-cmd-obs"><small id="cxObsRot">Observação</small><input class="campo" id="cxObs" maxlength="500"></label>
            <div id="cxResumo" class="op-cmd-resumo"></div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-sec" data-cx-fechar-painel>Cancelar</button><button type="button" class="btn btn-pri" id="cxGravar" disabled>🔒 Fechar caixa</button></div>`;
    }
    box.innerHTML = html;
    box.hidden = false;
    box.scrollIntoView({ block: 'nearest' });
    const primeiro = box.querySelector('input');
    if (primeiro) { primeiro.focus(); primeiro.select(); }
    if (tipo === 'fechar') resumoFechar();
}
function fecharPainelCx() { cx.painel = null; $('cxPainel').hidden = true; $('cxPainel').innerHTML = ''; }

function resumoFechar() {
    const d = cx.dados;
    let soma = 0, ok = true;
    for (const [k] of CONF_CX) {
        const inp = document.querySelector(`[data-cx-conf="${k}"]`);
        const v = inp.value.trim() === '' ? NaN : numDigitado(inp.value);
        const cel = $('cxDif-' + k);
        if (!Number.isFinite(v) || v < 0) { cel.textContent = ''; ok = false; continue; }
        const dif = arred(v - d.esperado[k]); soma += dif;
        cel.className = 'num ' + classeSaldo(dif);
        cel.textContent = difTxt(dif);
    }
    soma = arred(soma);
    const obs = $('cxObs').value.trim();
    $('cxDifTot').className = 'num ' + (ok ? classeSaldo(soma) : '');
    $('cxDifTot').textContent = ok ? (Math.abs(soma) < 0.005 ? '✔ bateu' : (soma > 0 ? 'sobrou ' : 'faltou ') + fmtBRL(Math.abs(soma))) : '';
    const temDif = ok && Math.abs(soma) >= 0.005;
    $('cxObsRot').textContent = temDif ? 'Explique a diferença (obrigatório)' : 'Observação';
    if (temDif && obs.length < 3) ok = false;
    $('cxResumo').innerHTML = !ok ? (temDif ? '<span class="erro">Há diferença: explique na observação.</span>' : 'Preencha os quatro valores conferidos (use 0 quando não houver).') : '';
    $('cxGravar').disabled = !ok;
}

async function gravarCaixa() {
    const btn = $('cxGravar'), d = cx.dados;
    let url, corpo, okMsg;
    if (cx.painel === 'abrir') {
        url = '/api/caixa/abrir'; corpo = { data: d.dia, especie: $('cxValor').value, obs: $('cxObs').value };
        okMsg = '✅ Caixa aberto.';
    } else if (cx.painel === 'SANGRIA' || cx.painel === 'REFORCO') {
        url = '/api/caixa/movimento'; corpo = { data: d.dia, tipo: cx.painel, valor: $('cxValor').value, obs: $('cxObs').value };
        okMsg = cx.painel === 'SANGRIA' ? '✅ Sangria registrada.' : '✅ Reforço registrado.';
    } else {
        url = '/api/caixa/fechar';
        corpo = { data: d.dia, obs: $('cxObs').value, esperado_visto: d.esperado };
        for (const [k] of CONF_CX) corpo[k] = document.querySelector(`[data-cx-conf="${k}"]`).value;
        okMsg = '✅ Caixa fechado.';
    }
    const txt = btn.textContent;
    btn.disabled = true; btn.textContent = 'Gravando…';
    try {
        await postar(url, corpo);
        await carregarDia(d.dia);
        msgCaixa(okMsg);
    } catch (e) {
        btn.disabled = false; btn.textContent = txt;
        $('cxResumo').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`;
    }
}

async function cancelarMovCx(id) {
    const m = cx.dados.movimentos.find((x) => String(x.id) === String(id));
    const oque = m.tipo === 'FECHAMENTO' ? 'Reabrir o caixa (cancelar o fechamento)' : 'Cancelar ' + TIPOS_MOV[m.tipo].replace(/^\S+ /, '').toLowerCase();
    const motivo = window.prompt(`${oque} — informe o motivo:`);
    if (motivo === null) return;
    try {
        await postar('/api/caixa/cancelar', { id: Number(id), motivo });
        await carregarDia(cx.dia);
        msgCaixa(m.tipo === 'FECHAMENTO' ? '✅ Caixa reaberto.' : '✅ Lançamento cancelado.');
    } catch (e) { msgCaixa('❌ ' + esc(e.message), true); }
}

async function carregarPeriodo() {
    const de = $('cxDe').value, ate = $('cxAte').value;
    $('cxCorpo').innerHTML = '<div class="op-cli-msg">Carregando…</div>';
    try {
        const p = cx.per = await buscar(`/api/caixa/periodo?de=${de}&ate=${ate}`);
        $('cxDe').value = p.de; $('cxAte').value = p.ate;
        const formas = ORDEM_CX.filter((f) => f !== 'RS_Boleto' || p.geral.totais[f].bruto);
        const cab = { RS_Especie: 'Espécie', Cartao_Debito: 'Débito', Cartao_Credito: 'Crédito', Pix_Maquina: 'Pix maq.', RS_Deposito: 'Pix conta', RS_Boleto: 'Boleto' };
        const sit = (x) => (!p.tabela_ok ? '' : x.fechado ? (Math.abs(x.diferenca || 0) < 0.005 ? '🔒 ✔' : `🔒 <span class="${classeSaldo(x.diferenca)}">${difTxt(x.diferenca)}</span>`) : x.aberto ? '🔓 aberto' : '—');
        const linha = (rot, tot, bruto, taxa, liq, extra, attr) => `<tr ${attr}><td>${rot}</td>${formas.map((f) => `<td class="num">${tot[f].bruto ? fmtBRL(tot[f].bruto) : ''}</td>`).join('')}
            <td class="num"><b>${fmtBRL(bruto)}</b></td><td class="num op-saldo-neg">${taxa ? '−' + fmtBRL(taxa) : ''}</td><td class="num">${fmtBRL(liq)}</td>${p.tabela_ok ? `<td>${extra}</td>` : ''}</tr>`;
        $('cxCorpo').innerHTML = `
            <div class="op-cx-resumo">
                <span>Recebido no período <b>${fmtBRL(p.geral.bruto)}</b></span>
                <span>Taxas <b class="op-saldo-neg">−${fmtBRL(p.geral.taxa)}</b></span>
                <span>Líquido <b>${fmtBRL(p.geral.liquido)}</b></span>
            </div>
            <div class="op-cx-rolagem"><table class="tabela op-cx-tab op-cx-per">
                <thead><tr><th>Dia</th>${formas.map((f) => `<th class="num">${cab[f]}</th>`).join('')}<th class="num">Total</th><th class="num">Taxas</th><th class="num">Líquido</th>${p.tabela_ok ? '<th>Caixa</th>' : ''}</tr></thead>
                <tbody>${p.dias.map((x) => linha(`${fmtData(x.dia)} <small>${new Date(x.dia + 'T12:00:00').toLocaleDateString('pt-BR', { weekday: 'short' })}</small>`, x.totais, x.bruto, x.taxa, x.liquido, sit(x), `data-cx-dia="${x.dia}" title="Abrir este dia"`)).join('')
                    || `<tr><td colspan="${formas.length + 5}">Nenhum recebimento no período.</td></tr>`}
                ${p.dias.length ? linha('<b>Total</b>', p.geral.totais, p.geral.bruto, p.geral.taxa, p.geral.liquido, '', 'class="op-cx-total"') : ''}</tbody>
            </table></div>
            <div class="op-cli-msg op-cx-taxas">Taxas atuais aplicadas a todo o período. Até 30/11/2026 o Pix da maquininha era lançado como débito (por isso aparece com a taxa do débito).</div>`;
    } catch (e) {
        $('cxCorpo').innerHTML = `<div class="op-cli-msg erro">Erro ao carregar o período: ${esc(e.message)}</div>`;
    }
}

function ligarJanelaCaixa(usuario) {
    cx.admin = pd('op.caixa.dias_anteriores', 'sim');   // mexer no caixa de dias anteriores
    cx.cancelar = pd('op.caixa.cancelar', 'sim');
    cx.podeGravar = pd('op.caixa', 'alterar');
    $('blocoCaixa').addEventListener('click', (ev) => { ev.preventDefault(); abrirCaixa(); });
    document.querySelectorAll('.op-cx-aba').forEach((b) => b.addEventListener('click', () => {
        trocarAba(b.dataset.aba);
        msgCaixa('');
        if (b.dataset.aba === 'dia') carregarDia(cx.dia || hojeISO());
        else {
            if (!$('cxAte').value) { $('cxAte').value = hojeISO(); $('cxDe').value = new Date(Date.parse(hojeISO() + 'T12:00:00Z') - 29 * 86400000).toISOString().slice(0, 10); }
            carregarPeriodo();
        }
    }));
    $('cxData').addEventListener('change', () => { if ($('cxData').value) { msgCaixa(''); carregarDia($('cxData').value); } });
    $('cxAnt').addEventListener('click', () => { msgCaixa(''); carregarDia(somaDia(-1)); });
    $('cxProx').addEventListener('click', () => { msgCaixa(''); carregarDia(somaDia(1)); });
    $('cxHoje').addEventListener('click', () => { msgCaixa(''); carregarDia(hojeISO()); });
    $('cxVerPer').addEventListener('click', carregarPeriodo);
    $('cxCorpo').addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-cx-painel]');
        if (b) { msgCaixa(''); abrirPainelCx(b.dataset.cxPainel); return; }
        if (ev.target.closest('[data-cx-fechar-painel]')) { fecharPainelCx(); return; }
        if (ev.target.closest('#cxGravar')) { gravarCaixa(); return; }
        const c = ev.target.closest('[data-cx-cancelar]');
        if (c) { cancelarMovCx(c.dataset.cxCancelar); return; }
        const dia = ev.target.closest('[data-cx-dia]');
        if (dia) { trocarAba('dia'); carregarDia(dia.dataset.cxDia); return; }
        const cl = ev.target.closest('[data-cx-cliente]');
        if (cl) { const dia = cx.dia; fecharCaixa(); abrirComandas(Number(cl.dataset.cxCliente), { tipo: 'caixa', dia }); }
    });
    $('cxCorpo').addEventListener('input', (ev) => { if (cx.painel === 'fechar' && ev.target.matches('[data-cx-conf], #cxObs')) resumoFechar(); });
    $('cxCorpo').addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && cx.painel && ev.target.matches('#cxPainel input') && !$('cxGravar').disabled) { ev.preventDefault(); gravarCaixa(); }
    });
    $('modalCaixa').addEventListener('click', (ev) => {
        if (ev.target.closest('[data-fechar]')) fecharCaixa();
    });
    document.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Escape' || $('modalCaixa').hidden) return;
        if (cx.painel) fecharPainelCx(); else fecharCaixa();
    });
    if (location.hash === '#caixa') abrirCaixa();
}

// ============================================================
// JANELA "EMBARCAÇÕES" — V.2612010230 (só leitura)
// Lista (busca por nº, nome, marca/modelo, dono, apelido ou autorizado) e ficha da embarcação:
// dados, dono, autorizados/cotas, saídas (na água, agendadas, últimas) e comandas abertas.
// ============================================================
const NOME_PLANO = { Plano_A: 'Plano A', Plano_A_ctg: 'Plano A · CTG', Plano_B: 'Plano B', Eventual: 'Eventual', Eventual_ctg: 'Eventual · CTG', Cancelado: 'Cancelado' };
const nomePlano = (p) => (p ? NOME_PLANO[p] || p : 'sem plano');
const emb = { lista: [], timer: null, seq: 0, pb: null, pilha: [], atual: null, origem: null, voltando: false, ficha: null };

function msgEmb(t, erro = false) { $('embMsg').textContent = t; $('embMsg').classList.toggle('erro', erro); }
function telaEmb(t) {
    if (emb.voltando) { emb.voltando = false; emb.atual = t; return; }
    if (emb.atual && !(emb.atual.tipo === t.tipo && emb.atual.pb === t.pb)) emb.pilha.push(emb.atual);
    emb.atual = t;
}
const btnVoltarEmb = () => (emb.pilha.length || emb.origem ? '<button type="button" class="btn btn-sec" id="embVoltar">↩ Voltar</button>' : '');

function abrirEmbarcacoes(pb = null, origem = null) {
    $('modalCliente').hidden = true; $('modalComandas').hidden = true; $('modalCaixa').hidden = true; $('modalOS').hidden = true;
    $('modalEmb').hidden = false;
    emb.pilha = []; emb.atual = null; emb.origem = origem; emb.voltando = false;
    msgEmb('');
    if (pb) carregarFichaEmb(pb);
    else { $('embBusca').value = ''; listarEmb(); $('embBusca').focus(); }
}
const fecharEmbarcacoes = () => { $('modalEmb').hidden = true; };
function voltarEmb() {
    const t = emb.pilha.pop();
    if (!t) {
        const o = emb.origem; emb.origem = null;
        if (!o) return;
        fecharEmbarcacoes();
        if (o.tipo === 'ficha') { abrirCliente(); carregarFicha(o.codigo); }
        else if (o.tipo === 'comandas') abrirComandas(o.codigo);
        else if (o.tipo === 'os') abrirOS(o.codigo);
        return;
    }
    emb.voltando = true;
    if (t.tipo === 'lista') { $('embBusca').value = t.q || ''; listarEmb(); } else if (t.tipo === 'nova') abrirNovaEmb(); else carregarFichaEmb(t.pb);
}

async function listarEmb() {
    const q = $('embBusca').value.trim();
    telaEmb({ tipo: 'lista' });
    emb.atual.q = q;   // o Voltar devolve a lista com a mesma busca
    emb.pb = null;
    const seq = ++emb.seq;
    $('embCorpo').innerHTML = '<div class="op-cli-msg">Carregando…</div>';
    try {
        const d = await buscar(`/api/embarcacoes/busca?q=${encodeURIComponent(q)}${$('embCanceladas').checked ? '&canceladas=1' : ''}`);
        if (seq !== emb.seq) return;
        emb.lista = d.embarcacoes;
        desenharListaEmb();
    } catch (e) {
        if (seq === emb.seq) $('embCorpo').innerHTML = `<div class="op-cli-msg erro">Erro: ${esc(e.message)}</div>`;
    }
}
// Local pelo plano (mesma regra das OS): plano terminado em _ctg = CTG; os demais = Graciosa. V.2612090800
const localEmb = (e) => (/_ctg$/i.test(String(e.plano || '')) ? 'CTG' : 'GRACIOSA');
// Filtro por tipo (V.2612091400): opções tiradas da própria lista, com a quantidade de cada tipo no local escolhido
const tipoEmb = (e) => String(e.tipo || '').trim().toUpperCase() || 'SEM TIPO';
function opcoesTipoEmb(lista) {
    const sel = $('embTipo'), atual = sel.value, cont = new Map();
    for (const e of lista) cont.set(tipoEmb(e), (cont.get(tipoEmb(e)) || 0) + 1);
    if (atual && !cont.has(atual)) cont.set(atual, 0);
    sel.innerHTML = `<option value="">🚤 Todos os tipos (${lista.length})</option>`
        + [...cont].sort((a, b) => a[0].localeCompare(b[0], 'pt-BR')).map(([t, n]) => `<option value="${esc(t)}">${esc(t)} (${n})</option>`).join('');
    sel.value = atual;
}
function desenharListaEmb() {
    const soAgua = $('embNaAgua').checked, soVenc = $('embVencidas').checked, local = $('embLocal').value;
    const doLocal = local ? emb.lista.filter((e) => localEmb(e) === local) : emb.lista;
    opcoesTipoEmb(doLocal);
    const tipo = $('embTipo').value;
    const base = tipo ? doLocal.filter((e) => tipoEmb(e) === tipo) : doLocal;
    const lista = base.filter((e) => (!soAgua || e.na_agua) && (!soVenc || e.ativ_vencidas > 0));
    const nAgua = base.filter((e) => e.na_agua).length;
    const nVenc = base.filter((e) => e.ativ_vencidas > 0).length;
    const q = $('embBusca').value.trim();
    $('embCorpo').innerHTML = `
        <div class="op-cmd-sec-linha"><div class="op-cli-sec">${q ? 'Resultado da busca' : 'Embarcações'} <span class="op-cli-so-ver">${lista.length}${emb.lista.length >= 400 ? '+' : ''} · 🌊 ${nAgua} na água · ⚠️ ${nVenc} com atividade vencida</span></div>
            <span class="op-cmd-acoes">${podeNovaEmb() ? '<button type="button" class="btn btn-pri" id="embNova">➕ Nova embarcação</button>' : ''}${btnVoltarEmb()}</span></div>
        <div class="op-cc-tabela op-emb-lista"><table>
            <thead><tr><th class="num">Nº</th><th>Embarcação</th><th>Tipo</th><th>Proprietários</th><th>Plano</th><th>Atividades</th><th>Última saída</th></tr></thead>
            <tbody>${lista.map((e) => `
                <tr data-emb-pb="${e.pb}" class="${e.plano === 'Cancelado' ? 'op-emb-cancelada' : ''}" title="Abrir a embarcação ${e.pb}">
                    <td class="num"><b>${e.pb}</b></td>
                    <td>${esc(e.nome_exib || e.nome || 'sem nome')}${e.na_agua ? ' <span class="op-emb-agua">🌊 na água</span>' : ''}<small>${esc([e.marca, e.modelo, e.pes ? e.pes + ' pés' : '', e.cor].filter(Boolean).join(' · '))}</small></td>
                    <td>${esc(e.tipo || '')}</td>
                    <td>${e.dono_cod ? `<span class="r-cod">${e.dono_cod}</span>` : ''}${esc(e.dono || '')}${e.apelido && /[\p{L}]/u.test(e.apelido) ? `<small>${esc(e.apelido)}</small>` : ''}</td>
                    <td><span class="op-emb-plano p-${esc(String(e.plano || 'sem').toLowerCase())}">${esc(nomePlano(e.plano))}</span></td>
                    <td>${e.ativ_total ? (e.ativ_vencidas ? `<span class="op-emb-venc">⚠️ ${e.ativ_vencidas} vencida(s)</span>` : '<span class="op-emb-emdia">✔ em dia</span>') : ''}</td>
                    <td>${e.ultima_saida ? fmtData(e.ultima_saida) : ''}</td>
                </tr>`).join('') || '<tr><td colspan="7">Nenhuma embarcação encontrada.</td></tr>'}</tbody>
        </table></div>`;
}

const fmtDH = (s) => (s ? `${fmtData(s)} ${s.slice(11, 16)}` : '');
function duracao(a, b) {
    if (!a || !b) return '';
    const min = Math.round((Date.parse(b + ':00Z') - Date.parse(a + ':00Z')) / 60000);
    if (!(min >= 0)) return '';
    return min < 60 ? `${min} min` : `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`;
}
async function carregarFichaEmb(pb) {
    if (emb.pb !== Number(pb)) emb.verRetirados = false;
    telaEmb({ tipo: 'ficha', pb: Number(pb) });
    emb.pb = Number(pb);
    const seq = ++emb.seq;
    $('embCorpo').innerHTML = '<div class="op-cli-msg">Carregando a embarcação…</div>';
    try {
        const d = await buscar(`/api/embarcacoes/ficha/${pb}`);
        if (seq !== emb.seq) return;
        emb.ficha = d;
        desenharFichaEmb();
        msgEmb('');
    } catch (e) {
        if (seq === emb.seq) $('embCorpo').innerHTML = `<div class="op-cmd-sec-linha"><div class="op-cli-msg erro">Erro ao carregar: ${esc(e.message)}</div>
            <span class="op-cmd-acoes">${btnVoltarEmb()}<button type="button" class="btn btn-sec" id="embLista">☰ Lista</button></span></div>`;
    }
}
function desenharFichaEmb() {
    const d = emb.ficha, e = d.embarcacao;
    const sim = (v) => (v === true ? 'Sim' : v === false ? 'Não' : '');
    const linhaSaida = (s) => `<tr class="op-emb-s-${s.situacao}">
            <td>${fmtDH(s.saida || s.agendamento)}</td>
            <td>${s.cod ? `<a href="#" data-emb-cli="${s.cod}">${esc(s.nome || '#' + s.cod)}</a>` : ''}</td>
            <td>${esc(s.cota || '')}</td>
            <td>${s.situacao === 'voltou' ? fmtDH(s.retorno).slice(11) || fmtDH(s.retorno) : s.situacao === 'na_agua' ? '🌊 na água' : s.situacao === 'cancelada' ? '✖ cancelada' : '🕒 agendada'}</td>
            <td>${s.situacao === 'voltou' ? duracao(s.saida, s.retorno) : ''}</td>
            <td><small>${esc(s.colaborador || '')}</small></td></tr>`;
    const tabSaidas = (lista) => `<div class="op-cc-tabela"><table>
            <thead><tr><th>Data</th><th>Quem</th><th>Cota</th><th>Retorno</th><th>Tempo</th><th>Colab.</th></tr></thead>
            <tbody>${lista.map(linhaSaida).join('')}</tbody></table></div>`;
    $('embCorpo').innerHTML = `
        <div class="op-cli-cab"><span class="c-cod">${e.pb}</span><span class="c-nome">${esc(e.nome_exib || e.nome || 'sem nome')}</span>
            <span class="op-emb-plano p-${esc(String(e.plano || 'sem').toLowerCase())}">${esc(nomePlano(e.plano))}</span>
            ${d.na_agua.length ? '<span class="op-emb-agua">🌊 na água</span>' : ''}
            <span class="op-cmd-acoes">${pd('op.saidas', 'alterar') && pd('op.saidas.agendar', 'sim') ? '<button type="button" class="btn btn-pri" id="embAgendar">⚓ Agendar saída</button>' : ''}${pd('op.os', 'alterar') ? '<button type="button" class="btn btn-sec" id="embNovaOS">📝 Nova OS</button>' : ''}${pd('op.abastecimento', 'alterar') ? '<button type="button" class="btn btn-pri" id="embAbastecer">⛽ Abastecer</button>' : ''}${pd('op.embarcacoes', 'alterar') ? '<button type="button" class="btn btn-sec" id="embEditar">✏️ Atualizar cadastro</button>' : ''}${btnVoltarEmb()}<button type="button" class="btn btn-sec" id="embLista">☰ Lista</button></span></div>
        <div id="embEdicao" hidden></div>
        <div id="embAgenda" hidden></div>
        <div id="embTroca" hidden></div>
        <div class="op-cli-grade" id="embDados">
            ${campo('Tipo', esc(e.tipo || ''))}
            ${campo('Marca / modelo', esc([e.marca, e.modelo].filter(Boolean).join(' / ')))}
            ${campo('Pés / ano', esc([e.pes ? e.pes + ' pés' : '', e.ano ? String(e.ano) : ''].filter(Boolean).join(' · ')))}
            ${campo('Cor', esc(e.cor || ''))}
            ${campo('Motor', esc(e.motor || ''))}
            ${campo('Carreta', sim(e.carreta))}
            ${campo('Inscrição', esc(e.inscricao || ''))}
            ${campo('Serviço compartilhado', sim(e.compartilhado))}
            ${campo('Cadastro', fmtData(e.cadastro))}
            ${e.valor_estimado ? campo('Valor estimado', esc(e.valor_estimado)) : ''}
            ${e.historico ? campo('Histórico', `<div class="op-cli-obs">${esc(e.historico)}</div>`, 'span2') : ''}
        </div>
        <div class="op-cli-sec">Proprietários${pd('op.embarcacoes.trocar_dono', 'sim') ? ' <button type="button" class="btn btn-sec op-btn-mini" id="embTrocar">🔄 Trocar proprietário</button>' : ''}</div>
        <div class="op-cli-com">${e.dono_cod ? `<span><span class="r-cod">${e.dono_cod}</span> <b>${esc(e.dono || '?')}</b>${e.apelido && /[\p{L}]/u.test(e.apelido) ? ` · ${esc(e.apelido)}` : ''}${e.dono_celular ? ` · ${esc(fmtFoneIntl(e.dono_celular))}` : ''}</span>
            <span><button type="button" class="btn btn-sec" data-emb-cli="${e.dono_cod}">👥 Ficha</button> <button type="button" class="btn btn-sec" data-emb-cmd="${e.dono_cod}">🧾 Comandas</button></span>` : '<span>Sem proprietário cadastrado.</span>'}</div>
        <div class="op-cli-sec">Autorizados / cotistas <span class="op-cli-so-ver">${d.autorizados.length}</span></div>
        ${d.autorizados.length ? `<div class="op-cc-tabela"><table>
            <thead><tr><th>Cota</th><th>Nome</th><th class="num">%</th><th class="num">Mensal</th><th>Contrato</th><th>Próx. venc.</th></tr></thead>
            <tbody>${d.autorizados.map((a) => `<tr>
                <td>${esc(a.cota || '')}</td>
                <td><a href="#" data-emb-cli="${a.cod}"><span class="r-cod">${a.cod}</span>${esc(a.nome || '?')}</a>${a.apelido && /[\p{L}]/u.test(a.apelido) ? `<small>${esc(a.apelido)}</small>` : ''}</td>
                <td class="num">${a.cota_pct ? a.cota_pct + '%' : ''}</td>
                <td class="num">${a.vlr_mensal ? fmtBRL(a.vlr_mensal) : ''}</td>
                <td>${a.contrato ? fmtData(a.contrato) : ''}</td>
                <td>${a.proxima ? fmtData(a.proxima) : ''}</td></tr>`).join('')}</tbody></table></div>` : '<div class="op-cli-msg">Nenhum autorizado ativo.</div>'}
        ${secaoAtividadesEmb(d)}
        ${secaoEquipamentosEmb(d)}
        ${d.na_agua.length ? `<div class="op-cli-sec">🌊 Na água agora</div>${tabSaidas(d.na_agua)}` : ''}
        ${d.agendadas.length ? `<div class="op-cli-sec">🕒 Saídas agendadas</div>${tabSaidas(d.agendadas)}` : ''}
        <div class="op-cli-sec">Últimas saídas</div>
        ${d.ultimas.length ? tabSaidas(d.ultimas) : '<div class="op-cli-msg">Nenhuma saída registrada.</div>'}
        <div class="op-cli-sec">Comandas abertas desta embarcação</div>
        ${d.comandas.length ? `<div class="op-cc-tabela"><table>
            <thead><tr><th class="num">Comanda</th><th>Cliente</th><th>Último lanç.</th><th class="num">Saldo</th></tr></thead>
            <tbody>${d.comandas.map((k) => `<tr data-emb-cmd="${k.cod}" title="Abrir as comandas do cliente"><td class="num">${k.comanda}</td><td>${esc(k.nome || '#' + k.cod)}</td><td>${fmtData(k.ultimo)}</td><td class="num ${classeSaldo(k.saldo)}">${fmtBRL(k.saldo)}</td></tr>`).join('')}</tbody></table></div>`
            : '<div class="op-cli-msg">Nenhuma comanda aberta lançada para esta embarcação.</div>'}`;
    $('embBusca').value = `${e.pb} · ${e.nome_exib || e.nome || 'sem nome'}`;
    $('embBusca').select();
}

// Atividades e equipamentos da embarcação (só leitura) — V.2612010430
function secaoAtividadesEmb(d) {
    const a = d.atividades || [];
    const edita = pd('op.embarcacoes', 'alterar');
    const venc = a.filter((x) => x.vencida).length;
    const ha = (x) => (x.dias === null || x.dias === undefined ? 'nunca' : x.dias === 0 ? 'hoje' : x.dias === 1 ? 'ontem' : `${x.dias} dias`);
    const botoes = edita ? `<span class="op-emb-ativ-bts">
            ${a.length ? '<button type="button" class="btn btn-pri" id="atvChecklist">✔ Registrar checklist</button>' : ''}
            <button type="button" class="btn btn-sec" id="atvIncluir">➕ Incluir atividade</button></span>` : '';
    const cab = `<div class="op-emb-sec-linha"><div class="op-cli-sec" id="embAtivTit">🔧 Atividades <span class="op-cli-so-ver">${a.length}</span>
            ${a.length ? (venc ? `<span class="op-emb-venc">⚠️ ${venc} vencida(s)</span>` : '<span class="op-emb-emdia">✔ todas em dia</span>') : ''}</div>${botoes}</div>
        <div id="atvPainel" class="op-cmd-painel" hidden></div><div id="atvMsg" class="op-cli-msg"></div>`;
    if (!a.length) return cab + '<div class="op-cli-msg">Nenhuma atividade cadastrada para esta embarcação.</div>';
    return `${cab}
        <div class="op-cc-tabela op-emb-ativ"><table>
            <thead><tr><th>Atividade</th><th>A cada</th><th>Última vez</th><th>Há</th><th>Resultado</th><th class="num">Vezes</th>${edita ? '<th></th>' : ''}</tr></thead>
            <tbody>${a.map((x) => `<tr class="${x.vencida ? 'op-emb-ativ-venc' : ''}">
                <td>${x.vencida ? '⚠️ ' : ''}${esc(x.nome || '')}${x.complemento ? ` <small class="op-emb-compl">${esc(x.complemento)}</small>` : ''}</td>
                <td>${x.periodicidade ? x.periodicidade + ' dias' : '—'}</td>
                <td>${x.ultima ? fmtDH(x.ultima) : '<span class="op-cli-msg">nunca feita</span>'}</td>
                <td>${ha(x)}</td>
                <td>${esc(x.resultado || '')}</td>
                <td class="num">${x.vezes || ''}</td>
                ${edita ? `<td class="op-emb-eq-acoes"><button type="button" class="btn btn-sec" data-atv-baixar="${x.id}" title="Tirar esta atividade do cadastro da embarcação">Baixar</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`;
}
// ---------- Atividades: checklist / incluir / baixar — V.2612010600
const nomeAtv = (x) => `${x.nome || ''}${x.complemento ? ' ' + x.complemento : ''}`;
function abrirChecklist() {
    const a = emb.ficha.atividades;
    const box = $('atvPainel');
    box.innerHTML = `
        <div class="op-cmd-pt">✔ Registrar checklist · ${emb.ficha.embarcacao.pb} ${esc(emb.ficha.embarcacao.nome || '')} — marque o que foi feito agora</div>
        <div class="op-cc-tabela op-emb-check"><table>
            <thead><tr><th><input type="checkbox" id="atvTodas" title="Marcar todas" tabindex="-1"></th><th>Atividade</th><th>Resultado</th><th>Medida 1 <small>(ex.: volts)</small></th><th>Medida 2 <small>(ex.: %)</small></th></tr></thead>
            <tbody>${a.map((x) => `<tr data-atv-linha="${x.id}" class="${x.vencida ? 'op-emb-ativ-venc' : ''}">
                <td><input type="checkbox" data-atv-ok="${x.id}" tabindex="-1"></td>
                <td>${x.vencida ? '⚠️ ' : ''}${esc(nomeAtv(x))}</td>
                <td><input class="campo" data-atv-res="${x.id}" maxlength="60" placeholder="ok"></td>
                <td><input class="campo op-emb-med" data-atv-p1="${x.id}" inputmode="decimal" maxlength="7"></td>
                <td><input class="campo op-emb-med" data-atv-p2="${x.id}" inputmode="decimal" maxlength="7"></td></tr>`).join('')}</tbody></table></div>
        <div id="atvResumo" class="op-cmd-resumo">Nenhuma marcada.</div>
        <div class="op-ed-botoes"><button type="button" class="btn btn-sec" data-atv-fechar>Cancelar</button>
            <button type="button" class="btn btn-pri" id="atvGravar" disabled>✔ Registrar</button></div>`;
    box.hidden = false;
    msgAtv('');
}
function resumoChecklist() {
    const n = document.querySelectorAll('[data-atv-ok]:checked').length;
    const tot = document.querySelectorAll('[data-atv-ok]').length;
    $('atvTodas').checked = n === tot && tot > 0;
    $('atvResumo').textContent = n ? `${n} de ${tot} marcada(s). Resultado em branco grava "ok".` : 'Nenhuma marcada.';
    $('atvGravar').disabled = !n;
    $('atvGravar').textContent = n ? `✔ Registrar ${n} atividade(s)` : '✔ Registrar';
}
async function abrirIncluirAtv() {
    const box = $('atvPainel');
    box.innerHTML = '<div class="op-cli-msg">Carregando o catálogo…</div>';
    box.hidden = false;
    try {
        if (!emb.catalogoAtv) emb.catalogoAtv = (await buscar('/api/embarcacoes/atividades/catalogo')).catalogo;
    } catch (e) { box.innerHTML = `<div class="op-cli-msg erro">Erro: ${esc(e.message)}</div>`; return; }
    box.innerHTML = `
        <div class="op-cmd-pt">➕ Incluir atividade no cadastro da embarcação ${emb.ficha.embarcacao.pb}</div>
        <div class="op-cmd-form">
            <label class="op-ed-campo"><small>Atividade</small><select class="campo" id="atvNome"><option value="">— escolha —</option>
                ${emb.catalogoAtv.map((c) => `<option value="${esc(c.nome)}">${esc(c.nome)}</option>`).join('')}</select></label>
            <label class="op-ed-campo"><small>Complemento (opcional)</small><input class="campo" id="atvCompl" maxlength="40" placeholder="ex.: 1, 150A, NAVEGAÇÃO"></label>
            <label class="op-ed-campo"><small>A cada (dias)</small><input class="campo" id="atvPer" inputmode="numeric" maxlength="3" value="15"></label>
        </div>
        <div class="op-ed-botoes"><button type="button" class="btn btn-sec" data-atv-fechar>Cancelar</button>
            <button type="button" class="btn btn-pri" id="atvIncluirGravar">➕ Incluir</button></div>`;
    $('atvNome').focus();
}
function msgAtv(t, erro = false) { const m = $('atvMsg'); if (m) { m.innerHTML = t; m.classList.toggle('erro', erro); } }
async function postarAtv(url, corpo, okTxt) {
    const r = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    if (r.status === 401) { window.location.href = '/'; return; }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
    emb.voltando = true;
    await carregarFichaEmb(emb.ficha.embarcacao.pb);
    $('embAtivTit')?.scrollIntoView({ block: 'start' });
    msgAtv(okTxt);
}
async function gravarChecklist() {
    const itens = [...document.querySelectorAll('[data-atv-ok]:checked')].map((c) => {
        const id = c.dataset.atvOk;
        return {
            id: Number(id),
            resultado: document.querySelector(`[data-atv-res="${id}"]`).value.trim() || 'ok',
            p1: document.querySelector(`[data-atv-p1="${id}"]`).value.trim(),
            p2: document.querySelector(`[data-atv-p2="${id}"]`).value.trim(),
        };
    });
    if (!itens.length) return;
    if (itens.some((i) => (i.p1 && !/^\d{1,4}([.,]\d{1,2})?$/.test(i.p1)) || (i.p2 && !/^\d{1,4}([.,]\d{1,2})?$/.test(i.p2)))) { $('atvResumo').innerHTML = '<span class="erro">Medidas: números com até 2 casas depois da vírgula, ex.: 12,65 (ou em branco).</span>'; return; }
    const btn = $('atvGravar'); btn.disabled = true; btn.textContent = 'Registrando…';
    try { await postarAtv(`/api/embarcacoes/${emb.ficha.embarcacao.pb}/atividades/registrar`, { itens }, `✅ ${itens.length} atividade(s) registrada(s).`); }
    catch (e) { resumoChecklist(); $('atvResumo').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; }
}
async function gravarIncluirAtv() {
    const nome = $('atvNome').value, compl = $('atvCompl').value.trim(), per = $('atvPer').value.trim();
    if (!nome) { msgAtv('Escolha a atividade.', true); return; }
    if (!/^\d{1,3}$/.test(per) || Number(per) < 1 || Number(per) > 365) { msgAtv('A cada: de 1 a 365 dias.', true); return; }
    const btn = $('atvIncluirGravar'); btn.disabled = true; btn.textContent = 'Incluindo…';
    try { await postarAtv(`/api/embarcacoes/${emb.ficha.embarcacao.pb}/atividades`, { nome, complemento: compl, periodicidade: Number(per) }, `✅ Incluída: ${esc(nome)}${compl ? ' ' + esc(compl.toUpperCase()) : ''}.`); }
    catch (e) { msgAtv('❌ ' + esc(e.message), true); btn.disabled = false; btn.textContent = '➕ Incluir'; }
}
async function baixarAtv(id) {
    const x = emb.ficha.atividades.find((a) => a.id === id);
    if (!x || !window.confirm(`Baixar "${nomeAtv(x)}" do cadastro da embarcação ${emb.ficha.embarcacao.pb}?\nEla deixa de aparecer e de contar como vencida (o histórico continua no banco).`)) return;
    try { await postarAtv(`/api/embarcacoes/${emb.ficha.embarcacao.pb}/atividades/${id}/baixar`, {}, `✅ Baixada: ${esc(nomeAtv(x))}.`); }
    catch (e) { msgAtv('❌ ' + esc(e.message), true); }
}
function secaoEquipamentosEmb(d) {
    const q = d.equipamentos || [];
    const atuais = q.filter((x) => !x.retirado), retirados = q.filter((x) => x.retirado);
    const itens = atuais.reduce((s, x) => s + (x.qtd || 0), 0);
    const edita = pd('op.embarcacoes', 'alterar');
    return `<div class="op-cli-sec" id="embEquipTit">🧰 Equipamentos <span class="op-cli-so-ver">${atuais.length} item(ns) · ${itens} peça(s)</span></div>
        ${edita ? `<div class="op-emb-eq-novo">
            <input class="campo" id="eqItem" list="eqNomes" maxlength="60" autocomplete="off" placeholder="Incluir equipamento (ex.: COLETES COMUNS)">
            <input class="campo" id="eqQtd" inputmode="numeric" maxlength="3" value="1" title="Quantidade">
            <button type="button" class="btn btn-pri" id="eqIncluir">➕ Incluir</button>
            <datalist id="eqNomes">${(emb.nomesEquip || []).map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
        </div><div id="eqMsg" class="op-cli-msg"></div>` : ''}
        ${atuais.length ? `<div class="op-cc-tabela op-emb-equip"><table>
            <thead><tr><th>Equipamento</th><th class="num">Qtd</th><th>Desde</th>${edita ? '<th></th>' : ''}</tr></thead>
            <tbody>${atuais.map((x) => `<tr><td>${esc(x.item || '')}</td><td class="num">${x.qtd ?? ''}</td><td>${fmtData(x.incluido)}</td>
                ${edita ? `<td class="op-emb-eq-acoes"><button type="button" class="btn btn-sec" data-eq-qtd="${x.id}">✏️ Quantidade</button>
                    <button type="button" class="btn btn-sec" data-eq-retirar="${x.id}">🗑️ Retirar</button></td>` : ''}</tr>`).join('')}</tbody></table></div>`
            : '<div class="op-cli-msg">Nenhum equipamento a bordo registrado.</div>'}
        ${retirados.length ? `<div class="op-cli-sec op-cmd-fech-tit" id="embRetTit" role="button" tabindex="0">
                <span class="op-cmd-seta">${emb.verRetirados ? '▾' : '▸'}</span> Retirados / substituídos <span class="op-cli-so-ver">${retirados.length}</span>
                ${emb.verRetirados ? '' : '<small class="op-cmd-fech-dica">clique para ver</small>'}</div>
            <div class="op-cc-tabela op-emb-equip" ${emb.verRetirados ? '' : 'hidden'}><table>
                <thead><tr><th>Equipamento</th><th class="num">Qtd</th><th>Incluído</th><th>Retirado</th></tr></thead>
                <tbody>${retirados.map((x) => `<tr class="op-emb-ret"><td>${esc(x.item || '')}</td><td class="num">${x.qtd ?? ''}</td><td>${fmtData(x.incluido)}</td><td>${fmtData(x.retirado)}</td></tr>`).join('')}</tbody></table></div>` : ''}`;
}

// Incluir / retirar / mudar quantidade — V.2612010500
async function carregarNomesEquip() {
    if (emb.nomesEquip) return;
    try { emb.nomesEquip = (await buscar('/api/embarcacoes/equipamentos/nomes')).nomes; } catch { emb.nomesEquip = []; }
    const dl = $('eqNomes');
    if (dl) dl.innerHTML = emb.nomesEquip.map((n) => `<option value="${esc(n)}">`).join('');
}
function msgEquip(t, erro = false) { const m = $('eqMsg'); if (m) { m.innerHTML = t; m.classList.toggle('erro', erro); } }
async function acaoEquip(url, corpo, okTxt) {
    const pb = emb.ficha.embarcacao.pb;
    const r = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo || {}) });
    if (r.status === 401) { window.location.href = '/'; return; }
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
    emb.voltando = true;   // recarrega a mesma ficha
    await carregarFichaEmb(pb);
    $('embEquipTit')?.scrollIntoView({ block: 'start' });
    msgEquip(d.igual ? 'A quantidade já era essa.' : okTxt);
}
async function incluirEquip() {
    const item = $('eqItem').value.replace(/\s+/g, ' ').trim().toUpperCase();
    const qtd = $('eqQtd').value.trim();
    if (item.length < 2) { msgEquip('Digite o nome do equipamento.', true); $('eqItem').focus(); return; }
    if (!/^\d{1,3}$/.test(qtd) || Number(qtd) < 1) { msgEquip('Quantidade: número inteiro de 1 a 999.', true); $('eqQtd').focus(); return; }
    const btn = $('eqIncluir'); btn.disabled = true; btn.textContent = 'Incluindo…';
    try { await acaoEquip(`/api/embarcacoes/${emb.ficha.embarcacao.pb}/equipamentos`, { item, qtd: Number(qtd) }, `✅ Incluído: ${qtd} × ${esc(item)}.`); $('eqItem')?.focus(); }
    catch (e) { msgEquip('❌ ' + esc(e.message), true); btn.disabled = false; btn.textContent = '➕ Incluir'; }
}
async function retirarEquip(id) {
    const x = emb.ficha.equipamentos.find((q) => q.id === id);
    if (!x || !window.confirm(`Retirar ${x.qtd ?? ''} × ${x.item} da embarcação ${emb.ficha.embarcacao.pb}?\n(fica no histórico de retirados)`)) return;
    try { await acaoEquip(`/api/embarcacoes/${emb.ficha.embarcacao.pb}/equipamentos/${id}/retirar`, {}, `✅ Retirado: ${esc(x.item)}.`); }
    catch (e) { msgEquip('❌ ' + esc(e.message), true); }
}
async function qtdEquip(id) {
    const x = emb.ficha.equipamentos.find((q) => q.id === id);
    if (!x) return;
    const v = window.prompt(`Nova quantidade de ${x.item} (hoje: ${x.qtd ?? '?'}):`, String(x.qtd ?? ''));
    if (v === null) return;
    if (!/^\s*\d{1,3}\s*$/.test(v) || Number(v) < 1) { msgEquip('Quantidade: número inteiro de 1 a 999.', true); return; }
    try { await acaoEquip(`/api/embarcacoes/${emb.ficha.embarcacao.pb}/equipamentos/${id}/quantidade`, { qtd: Number(v), qtd_vista: x.qtd }, `✅ ${esc(x.item)}: ${x.qtd ?? '?'} → ${Number(v)}.`); }
    catch (e) { msgEquip('❌ ' + esc(e.message), true); }
}

function ligarJanelaEmb() {
    $('blocoEmbarcacoes').addEventListener('click', (ev) => { ev.preventDefault(); abrirEmbarcacoes(); });
    $('embBusca').addEventListener('input', () => { clearTimeout(emb.timer); emb.timer = setTimeout(listarEmb, 300); });
    $('embBusca').addEventListener('keydown', (ev) => {
        if (ev.key !== 'Enter') return;
        ev.preventDefault(); clearTimeout(emb.timer);
        const q = $('embBusca').value.trim();
        if (/^\d{1,6}$/.test(q) && emb.lista.length === 1 && emb.lista[0].pb === Number(q) && emb.atual?.tipo === 'lista') carregarFichaEmb(Number(q));
        else listarEmb().then(() => { if (emb.lista.length === 1) carregarFichaEmb(emb.lista[0].pb); });
    });
    $('embCanceladas').addEventListener('change', listarEmb);
    $('embCorpo').addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && (ev.target.id === 'eqItem' || ev.target.id === 'eqQtd')) { ev.preventDefault(); incluirEquip(); }
    });
    $('embCorpo').addEventListener('focusin', (ev) => { if (ev.target.id === 'eqItem') carregarNomesEquip(); });
    // checklist: marcar todas / digitar resultado ou medida já marca a linha
    $('embCorpo').addEventListener('change', (ev) => {
        if (ev.target.id === 'atvTodas') { document.querySelectorAll('[data-atv-ok]').forEach((c) => { c.checked = ev.target.checked; }); resumoChecklist(); }
        else if (ev.target.matches('[data-atv-ok]')) resumoChecklist();
    });
    $('embCorpo').addEventListener('input', (ev) => {
        const id = ev.target.dataset.atvRes || ev.target.dataset.atvP1 || ev.target.dataset.atvP2;
        if (id && ev.target.value.trim()) { const c = document.querySelector(`[data-atv-ok="${id}"]`); if (c && !c.checked) { c.checked = true; resumoChecklist(); } }
    });
    $('embCorpo').addEventListener('input', (ev) => { if ((ev.target.id === 'eqItem' || ev.target.id === 'eqQtd') && $('eqMsg')?.classList.contains('erro')) msgEquip(''); });
    $('embNaAgua').addEventListener('change', () => { if (emb.atual?.tipo === 'lista') desenharListaEmb(); else listarEmb(); });
    $('embVencidas').addEventListener('change', () => { if (emb.atual?.tipo === 'lista') desenharListaEmb(); else listarEmb(); });
    $('embTipo').addEventListener('change', () => { if (emb.atual?.tipo === 'lista') desenharListaEmb(); else listarEmb(); });
    // Filtro CTG / Graciosa: lembrado neste navegador (cada balcão fica no seu local)
    $('embLocal').value = localStorage.getItem('op.embLocal') || '';
    $('embLocal').addEventListener('change', () => {
        localStorage.setItem('op.embLocal', $('embLocal').value);
        if (emb.atual?.tipo === 'lista') desenharListaEmb(); else listarEmb();
    });
    $('embCorpo').addEventListener('click', (ev) => {
        const cli = ev.target.closest('[data-emb-cli]');
        if (cli) { ev.preventDefault(); const cod = Number(cli.dataset.embCli); fecharEmbarcacoes(); abrirCliente(); carregarFicha(cod); return; }
        const k = ev.target.closest('[data-emb-cmd]');
        if (k) { const pb = emb.pb; fecharEmbarcacoes(); abrirComandas(Number(k.dataset.embCmd), { tipo: 'emb', pb }); return; }
        if (ev.target.closest('#atvChecklist')) { abrirChecklist(); return; }
        if (ev.target.closest('#atvIncluir')) { abrirIncluirAtv(); return; }
        if (ev.target.closest('[data-atv-fechar]')) { $('atvPainel').hidden = true; $('atvPainel').innerHTML = ''; return; }
        if (ev.target.closest('#atvGravar')) { gravarChecklist(); return; }
        if (ev.target.closest('#atvIncluirGravar')) { gravarIncluirAtv(); return; }
        const atB = ev.target.closest('[data-atv-baixar]'); if (atB) { baixarAtv(Number(atB.dataset.atvBaixar)); return; }
        if (ev.target.closest('#eqIncluir')) { incluirEquip(); return; }
        const eqR = ev.target.closest('[data-eq-retirar]'); if (eqR) { retirarEquip(Number(eqR.dataset.eqRetirar)); return; }
        const eqQ = ev.target.closest('[data-eq-qtd]'); if (eqQ) { qtdEquip(Number(eqQ.dataset.eqQtd)); return; }
        if (ev.target.closest('#embRetTit')) { emb.verRetirados = !emb.verRetirados; const y = $('embCorpo').scrollTop; desenharFichaEmb(); $('embCorpo').scrollTop = y; return; }
        if (ev.target.closest('#embEditar')) { msgEmb(''); fecharTrocaDono(); if (!$('embAgenda').hidden) fecharAgendaEmb(); abrirEdicaoEmb(); return; }
        if (ev.target.closest('#embAgendar')) { msgEmb(''); fecharTrocaDono(); if (!$('embEdicao').hidden) fecharEdicaoEmb(); abrirAgendaEmb(); return; }
        if (ev.target.closest('#agCancelar')) { fecharAgendaEmb(); return; }
        if (ev.target.closest('#agGravar')) { gravarAgendaEmb(); return; }
        if (ev.target.closest('#agAvisar')) { avisarContasAgenda(); return; }
        if (ev.target.closest('#agCopiar')) { copiarTexto(ag.copiar).then((ok) => { $('agCopiarMsg').textContent = ok ? '✅ Copiada: cole no grupo do WhatsApp' : '❌ Não consegui copiar: selecione o texto e copie'; }); return; }
        if (ev.target.closest('#agFecharCopia')) { fecharAgendaEmb(); return; }
        if (ev.target.closest('#embEdCancelar')) { fecharEdicaoEmb(); return; }
        if (ev.target.closest('#embEdRevisar')) { revisarEmb(); return; }
        if (ev.target.closest('#embEdGravar')) { gravarEmb(); return; }
        if (ev.target.closest('#embVoltar')) { voltarEmb(); return; }
        if (ev.target.closest('#embLista')) { $('embBusca').value = ''; listarEmb(); $('embBusca').focus(); return; }
        const tr = ev.target.closest('tr[data-emb-pb]');
        if (tr) carregarFichaEmb(Number(tr.dataset.embPb));
    });
    $('embCorpo').addEventListener('input', (ev) => { if (ev.target.closest('#embEdicao [data-emb-ed]') && $('embEdRevisao')) $('embEdRevisao').innerHTML = ''; });
    $('embCorpo').addEventListener('change', (ev) => { if (ev.target.closest('#embEdicao [data-emb-ed]') && $('embEdRevisao')) $('embEdRevisao').innerHTML = ''; });
    $('embCorpo').addEventListener('change', (ev) => {
        if (ev.target.id === 'agAut') { $('agCota').value = ev.target.selectedOptions[0]?.dataset.cota || ''; agendarAnalise(); }
        else if (['agData', 'agHora'].includes(ev.target.id)) agendarAnalise();
        else if (['agLiberar', 'agConfirmar'].includes(ev.target.id)) botaoAgenda();
    });
    $('embCorpo').addEventListener('input', (ev) => { if (ev.target.id === 'agCota') agendarAnalise(); });
    $('modalEmb').addEventListener('click', (ev) => {
        if (ev.target.closest('[data-fechar]')) fecharEmbarcacoes();
    });
    document.addEventListener('keydown', (ev) => {
        if (ev.key !== 'Escape' || $('modalEmb').hidden) return;
        if (emb.atual?.tipo === 'nova') { if (emb.pilha.length || emb.origem) voltarEmb(); else fecharEmbarcacoes(); }
        else if ($('embTroca') && !$('embTroca').hidden) fecharTrocaDono();
        else if ($('embAgenda') && !$('embAgenda').hidden) fecharAgendaEmb();
        else if ($('embEdicao') && !$('embEdicao').hidden) fecharEdicaoEmb(); else fecharEmbarcacoes();
    });
    // embarcações nas fichas do cliente e nas comandas abrem o painel
    $('cliFicha').addEventListener('click', (ev) => {
        const c = ev.target.closest('.op-cli-emb[data-emb-pb]');
        if (c) abrirEmbarcacoes(Number(c.dataset.embPb), { tipo: 'ficha', codigo: cli.bruto?.codigo });
    });
    $('cmdCorpo').addEventListener('click', (ev) => {
        const c = ev.target.closest('.op-cli-emb[data-emb-pb]');
        if (c) abrirEmbarcacoes(Number(c.dataset.embPb), { tipo: 'comandas', codigo: cmd.codigo });
    });
    if (location.hash === '#embarcacoes') abrirEmbarcacoes();
}

// ---------- Atualizar cadastro da embarcação — V.2612010330 (igual à edição de clientes)
const TIPOS_EMB = ['LANCHA', 'MOTO AQUATICA', 'JET BOAT', 'CANOA', 'PONTOON', 'IATE', 'RIVER BOAT', 'OUTROS'];
const PLANOS_EMB = ['Plano_A', 'Plano_A_ctg', 'Plano_B', 'Eventual', 'Eventual_ctg', 'Cancelado'];
// [campo, rótulo, tipo, classe]
const CAMPOS_EMB_ED = [
    ['nome', 'Nome', 'texto', ''], ['tipo', 'Tipo', 'tipo', ''],
    ['marca', 'Marca', 'texto', ''], ['modelo', 'Modelo', 'texto', ''],
    ['pes', 'Pés', 'num', ''], ['ano', 'Ano', 'num', ''],
    ['cor', 'Cor', 'texto', ''], ['motor', 'Motor', 'texto', ''],
    ['inscricao', 'Inscrição', 'texto', ''], ['valor_estimado', 'Valor estimado', 'texto', ''],
    ['plano', 'Plano', 'plano', ''],
    ['carreta', 'Carreta', 'bool', ''], ['compartilhado', 'Serviço compartilhado', 'bool', ''],
    ['historico', 'Histórico', 'area', 'span2'],
];
const MAIUSC_EMB = ['nome', 'marca', 'modelo', 'cor', 'motor', 'inscricao'];

function abrirEdicaoEmb() {
    const e = emb.ficha.embarcacao;
    const opcoes = (lista, atual, nomeDe = (x) => x) => {
        const l = atual && !lista.includes(atual) ? [atual, ...lista] : lista;
        return `<option value="">— escolha —</option>${l.map((v) => `<option value="${esc(v)}" ${v === atual ? 'selected' : ''}>${esc(nomeDe(v))}</option>`).join('')}`;
    };
    const campoEd = ([k, rot, tipo, cls]) => {
        const v = e[k];
        if (tipo === 'bool') return `<label class="op-ed-check op-emb-ed-bool"><input type="checkbox" data-emb-ed="${k}" ${v ? 'checked' : ''}> ${rot}</label>`;
        if (tipo === 'tipo') return `<label class="op-ed-campo"><small>${rot}</small><select class="campo" data-emb-ed="${k}">${opcoes(TIPOS_EMB, v || '')}</select></label>`;
        if (tipo === 'plano') return `<label class="op-ed-campo"><small>${rot}</small>
            <select class="campo" data-emb-ed="${k}">${opcoes(PLANOS_EMB, v || '', nomePlano)}</select></label>`;
        if (tipo === 'area') return `<label class="op-ed-campo ${cls}"><small>${rot}</small><textarea class="campo" data-emb-ed="${k}" rows="3">${esc(v || '')}</textarea></label>`;
        return `<label class="op-ed-campo ${cls}"><small>${rot}</small><input class="campo" data-emb-ed="${k}" value="${esc(v ?? '')}" ${tipo === 'num' ? 'inputmode="decimal"' : ''}></label>`;
    };
    $('embEdicao').innerHTML = `
        <div class="op-ed-aviso">✏️ Atualizando o cadastro da embarcação <strong>${e.pb} · ${esc(e.nome_exib || e.nome || 'sem nome')}</strong>. O número e o proprietário não mudam por aqui.</div>
        <div class="op-cli-grade op-ed-grade">${CAMPOS_EMB_ED.map(campoEd).join('')}</div>
        <div id="embEdRevisao"></div>
        <div class="op-ed-botoes">
            <button type="button" class="btn btn-sec" id="embEdCancelar">Cancelar</button>
            <button type="button" class="btn btn-pri" id="embEdRevisar">Revisar alterações</button>
        </div>`;
    $('embEdicao').hidden = false;
    $('embDados').hidden = true;
    $('embEditar').hidden = true;
    $('embEdicao').querySelector('[data-emb-ed="nome"]').focus();
}
// ---------- ⚓ Agendar saída pelo painel da embarcação — V.2612020000
// Mesmas regras e mensagens do calendário. O servidor confere tudo de novo ao gravar.
const ag = { analise: null, seq: 0, timer: null, copiar: '' };
function abrirAgendaEmb() {
    const d = emb.ficha, e = d.embarcacao;
    const hoje = String(d.agora || '').slice(0, 10);
    const auts = d.autorizados || [];
    $('embAgenda').innerHTML = `
        <div class="op-ed-aviso">⚓ Agendar saída da embarcação <strong>${e.pb} · ${esc(e.nome_exib || e.nome || 'sem nome')}</strong>, com as mesmas regras e mensagens do calendário.</div>
        <div class="op-cmd-form">
            <label class="op-ed-campo op-ab-largo"><small>Quem vai sair (autorizado)</small>
                <select class="campo" id="agAut"><option value="">— escolha —</option>
                ${auts.map((a) => `<option value="${a.cod}" data-cota="${esc(a.cota || '')}">${esc(a.cota || '?')} · ${esc(a.nome || '?')} (${a.cod})</option>`).join('')}</select></label>
            <label class="op-ed-campo"><small>Cota</small><input class="campo" id="agCota" maxlength="4" placeholder="ex.: 11, E1"></label>
            <label class="op-ed-campo"><small>Data</small><input type="date" class="campo" id="agData" min="${esc(hoje)}"></label>
            <label class="op-ed-campo"><small>Hora</small><input type="time" class="campo" id="agHora" step="900" value="09:00"></label>
        </div>
        ${auts.length ? '' : '<div class="op-cli-msg erro">Esta embarcação não tem autorizado ativo: cadastre antes de agendar.</div>'}
        <div id="agAnalise" class="op-cli-msg">Escolha o autorizado, a data e a hora.</div>
        <div class="op-ed-botoes">
            <button type="button" class="btn btn-sec" id="agCancelar">Cancelar</button>
            <button type="button" class="btn btn-pri" id="agGravar" disabled>⚓ Agendar saída</button>
        </div>`;
    ag.analise = null;
    $('embAgenda').hidden = false;
    $('embDados').hidden = true;
    if ($('embAgendar')) $('embAgendar').hidden = true;
    $('agAut').focus();
}
function fecharAgendaEmb() {
    clearTimeout(ag.timer); ag.seq++; ag.analise = null;
    $('embAgenda').hidden = true; $('embAgenda').innerHTML = '';
    $('embDados').hidden = false;
    if ($('embAgendar')) $('embAgendar').hidden = false;
}
function pedidoAgendaEmb() {
    return { pb: emb.ficha.embarcacao.pb, autorizado: Number($('agAut').value) || 0, cota: $('agCota').value.trim().toUpperCase(),
             data: $('agData').value, hora: $('agHora').value.slice(0, 5) };
}
function agendarAnalise() {
    clearTimeout(ag.timer);
    ag.analise = null; $('agGravar').disabled = true;
    const p = pedidoAgendaEmb();
    if (!p.autorizado || !p.cota || !p.data || !p.hora) { $('agAnalise').className = 'op-cli-msg'; $('agAnalise').textContent = 'Escolha o autorizado, a data e a hora.'; return; }
    $('agAnalise').className = 'op-cli-msg'; $('agAnalise').textContent = 'Conferindo contas em aberto, agenda e limite da cota…';
    ag.timer = setTimeout(async () => {
        const seq = ++ag.seq;
        try {
            const a = await buscar('/api/saidas/agendar/analise?' + new URLSearchParams(p));
            if (seq !== ag.seq) return;
            ag.analise = a; desenharAnaliseAgenda();
        } catch (e) {
            if (seq !== ag.seq) return;
            $('agAnalise').className = 'op-cli-msg erro'; $('agAnalise').textContent = '❌ ' + e.message;
        }
    }, 350);
}
function desenharAnaliseAgenda() {
    const a = ag.analise, box = $('agAnalise');
    box.className = 'op-ag-analise';
    const partes = [];
    if (!a.gravacao) partes.push('<div class="op-ed-aviso">🔒 Gravação de saídas desligada nesta cópia (SAIDAS_LIBERAR_GRAVACAO). Nada será gravado nem enviado.</div>');
    if (a.conflito) partes.push(`<div class="op-cli-msg erro">❌ A embarcação já tem saída agendada para este dia (${esc(a.conflito.hora)}, cota ${esc(a.conflito.cota || '-')}). Escolha outra data.</div>`);
    if (a.contas.length) {
        const total = a.contas.reduce((s, c) => s + c.valor, 0);
        const cab = a.bloqueado
            ? `<div class="op-ag-bloq">⛔ <b>${a.diasAtraso} dias de atraso</b>: pelo calendário, o agendamento fica <b>suspenso</b> (mais de 9 dias).</div>`
            : `<div class="op-ed-aviso">⚠️ <b>${a.diasAtraso} dia(s) de atraso</b>: o calendário libera (1 a 9 dias), mas avisa o cliente.</div>`;
        partes.push(`${cab}
            <div class="op-cli-sec">Contas em aberto (vencidas) · ${esc(a.aut.nome || '')} <span class="op-cli-so-ver">${a.contas.length} · ${fmtBRL(total)}</span></div>
            <div class="op-cc-tabela"><table><thead><tr><th>Descrição</th><th>Vencimento</th><th class="num">Dias</th><th class="num">Valor</th></tr></thead>
            <tbody>${a.contas.map((c) => `<tr><td>${esc(c.descricao || '')}</td><td>${esc(c.vencimento)}</td><td class="num">${c.dias}</td><td class="num">${fmtBRL(c.valor)}</td></tr>`).join('')}</tbody></table></div>`);
        if (a.bloqueado && !a.admin) {
            partes.push(`<div class="op-cli-msg">Só um administrador pode liberar este agendamento.</div>
                <div class="op-ed-botoes"><button type="button" class="btn btn-sec" id="agAvisar" ${a.gravacao ? '' : 'disabled'}>📲 Enviar as contas em aberto ao cliente</button></div>
                <div class="op-cli-msg"><small>Vai para o privado do cliente${a.aut.tem_celular ? '' : ' (sem celular cadastrado: só o espelho)'} e para o grupo ESPELHO FINANCEIRO, como o calendário faz.</small></div>`);
        } else {
            if (a.bloqueado) partes.push('<label class="op-ed-check op-ag-confirma"><input type="checkbox" id="agLiberar"> Sou administrador e <b>libero</b> este agendamento mesmo com o atraso</label>');
            partes.push(`<label class="op-ed-check"><input type="checkbox" id="agAvisarContas" checked> 📲 Mandar as "Contas em Aberto" ao cliente${a.aut.tem_celular ? '' : ' (sem celular: só o espelho)'} e ao ESPELHO FINANCEIRO</label>`);
        }
    } else partes.push('<div class="op-cli-msg">✅ Sem contas vencidas para este autorizado.</div>');
    if (a.avisos.length) partes.push(`<div class="op-ed-aviso">${a.avisos.map((t) => '⚠️ ' + esc(t)).join('<br>')}</div>
        <label class="op-ed-check op-ag-confirma"><input type="checkbox" id="agConfirmar"> Confirmo e quero agendar mesmo assim</label>`);
    partes.push(a.grupos.length
        ? `<label class="op-ed-check"><input type="checkbox" id="agGrupo" checked> 📲 Enviar "🚤 NOVO AGENDAMENTO" no grupo: ${a.grupos.map((g) => esc(g.nome || g.id)).join(', ')}</label>`
        : `<div class="op-ed-aviso">⚠️ <b>Nenhum grupo do WhatsApp cadastrado com a cota ${esc($('agCota').value.trim().toUpperCase())}</b> nesta embarcação: a mensagem <b>não</b> será enviada. Depois de gravar, ela aparece aqui para copiar e colar no grupo certo.</div>`);
    partes.push(`<pre class="op-wpp-txt">${esc(a.mensagem)}</pre>`);
    box.innerHTML = partes.join('');
    botaoAgenda();
}
function botaoAgenda() {
    const a = ag.analise;
    const ok = !!a && a.pode_editar && !a.conflito
        && (!a.bloqueado || (a.admin && $('agLiberar')?.checked))
        && (!a.avisos.length || $('agConfirmar')?.checked);
    $('agGravar').disabled = !ok;
}
async function gravarAgendaEmb() {
    const a = ag.analise; if (!a) return;
    const p = pedidoAgendaEmb();
    const enviarGrupo = !!$('agGrupo')?.checked, avisarContas = !!$('agAvisarContas')?.checked;
    if (!window.confirm(`Agendar a saída?\n\nEmbarcação: ${p.pb} ${a.emb.nome || ''}\nAutorizado: ${a.aut.nome} (${p.autorizado}) · cota ${p.cota}\nData: ${fmtData(p.data)} às ${p.hora}` +
        `\nGrupo do WhatsApp: ${enviarGrupo && a.grupos.length ? 'enviar "NOVO AGENDAMENTO"' : 'NÃO enviar'}` +
        (a.contas.length ? `\nContas em aberto: ${avisarContas ? 'enviar ao cliente e ao espelho' : 'NÃO enviar'}` : '') +
        (a.bloqueado ? `\n\n⚠️ Liberando ${a.diasAtraso} dias de atraso.` : '') + (a.avisos.length ? '\n⚠️ Com avisos confirmados.' : '') + '\n\nGrava no banco.')) return;
    $('agGravar').disabled = true;
    try {
        const r = await postar('/api/saidas/agendar', { ...p, enviar_grupo: enviarGrupo, avisar_contas: avisarContas,
            confirmar_avisos: !!$('agConfirmar')?.checked, liberar_bloqueio: !!$('agLiberar')?.checked });
        fecharAgendaEmb();
        await carregarFichaEmb(p.pb);
        msgEmb(`✅ Saída agendada: ${fmtData(p.data)} às ${p.hora} (código ${r.codigo}).` + (r.grupos ? ' 📲 "NOVO AGENDAMENTO" na fila do robô.' : ' ⚠️ Mensagem NÃO enviada: copie abaixo.') + (r.contas ? ' 📲 Contas em aberto enviadas.' : ''));
        if (!r.grupos && r.mensagem) {
            ag.copiar = r.mensagem;
            $('embAgenda').innerHTML = `<div class="op-ed-aviso">⚠️ Sem grupo do WhatsApp para a cota ${esc(p.cota)}: a mensagem do agendamento <b>não foi enviada</b>. Copie e cole no grupo certo.</div>
                <pre class="op-wpp-txt">${esc(r.mensagem)}</pre>
                <div class="op-ed-botoes"><span id="agCopiarMsg" class="op-cmd-resumo"></span><button type="button" class="btn btn-sec" id="agFecharCopia">Fechar</button><button type="button" class="btn btn-pri" id="agCopiar">📋 Copiar mensagem</button></div>`;
            $('embAgenda').hidden = false;
        }
        carregarNumeros?.();
    } catch (e) {
        $('agAnalise').insertAdjacentHTML('afterbegin', `<div class="op-cli-msg erro">❌ ${esc(e.message)}</div>`);
        botaoAgenda();
    }
}
async function avisarContasAgenda() {
    const a = ag.analise; if (!a) return;
    if (!window.confirm(`Enviar as contas em aberto de ${a.aut.nome}?\n\nVai para o privado do cliente${a.aut.tem_celular ? '' : ' (sem celular: só o espelho)'} e para o grupo ESPELHO FINANCEIRO, com "agendamento BLOQUEADO".`)) return;
    $('agAvisar').disabled = true;
    try {
        const r = await postar('/api/saidas/agendar/avisar-contas', pedidoAgendaEmb());
        $('agAvisar').insertAdjacentHTML('afterend', ` <span class="op-cmd-resumo">✅ Na fila do robô${r.privado ? ' (cliente e espelho)' : ' (só espelho)'}.</span>`);
    } catch (e) {
        $('agAvisar').disabled = false;
        $('agAvisar').insertAdjacentHTML('afterend', ` <span class="op-cli-msg erro">❌ ${esc(e.message)}</span>`);
    }
}

function fecharEdicaoEmb() {
    $('embEdicao').hidden = true; $('embEdicao').innerHTML = '';
    $('embDados').hidden = false;
    if ($('embEditar')) $('embEditar').hidden = false;
}
function mudancasEmb() {
    const e = emb.ficha.embarcacao;
    const mud = [];
    for (const [k, rot, tipo] of CAMPOS_EMB_ED) {
        const el = $('embEdicao').querySelector(`[data-emb-ed="${k}"]`);
        if (!el || el.disabled) continue;
        const antes = e[k];
        let novo;
        if (tipo === 'bool') {
            novo = el.checked;
            if (novo === !!antes) continue;
        } else {
            novo = tipo === 'area' ? el.value.replace(/\r\n/g, '\n').trim() : el.value.replace(/\s+/g, ' ').trim();
            if (MAIUSC_EMB.includes(k)) novo = novo.toUpperCase();
            if (tipo === 'num' && novo !== '') {
                const n = Number(novo.replace(',', '.'));
                if (!Number.isFinite(n)) return { erro: `${rot}: use só números.` };
                if (antes !== null && antes !== undefined && Number(antes) === n) continue;
            }
            if (novo === String(antes ?? '').trim()) continue;
            if (novo === '' && (antes === null || antes === undefined || String(antes).trim() === '')) continue;
        }
        mud.push({ k, rot, tipo, antes, novo });
    }
    return mud;
}
function revisarEmb() {
    const mud = mudancasEmb();
    const box = $('embEdRevisao');
    if (mud.erro) { box.innerHTML = `<div class="op-cli-msg erro">❌ ${esc(mud.erro)}</div>`; return; }
    if (!mud.length) { box.innerHTML = '<div class="op-cli-msg">Nenhuma alteração para gravar.</div>'; return; }
    const mostra = (m, v) => {
        if (m.tipo === 'bool') return v ? 'Sim' : 'Não';
        if (v === null || v === undefined || String(v).trim() === '') return '<span class="vazio">(vazio)</span>';
        return esc(m.k === 'plano' ? nomePlano(v) : v);
    };
    box.innerHTML = `
        <div class="op-ed-rev">
            <div class="op-ed-rev-tit">Confira antes de gravar (${mud.length} campo(s)):</div>
            <table><tbody>${mud.map((m) => `<tr><th>${m.rot}</th><td class="antes">${mostra(m, m.antes)}</td><td>→</td><td class="depois">${mostra(m, m.novo)}</td></tr>`).join('')}</tbody></table>
            ${mud.some((m) => m.k === 'plano' && m.novo === 'Cancelado') ? '<div class="op-ed-rev-aviso">⚠️ Com o plano "Cancelado", a embarcação deixa de aparecer nas listas e nas fichas dos clientes.</div>' : ''}
            <div class="op-ed-rev-aviso">⚠️ Grava no banco de PRODUÇÃO (o mesmo do Access). A alteração fica registrada no histórico da embarcação com seu nome e a data.</div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-pri" id="embEdGravar">💾 Gravar alterações</button></div>
        </div>`;
    $('embEdGravar').focus();
}
async function gravarEmb() {
    const mud = mudancasEmb();
    if (mud.erro || !mud.length) return;
    const e = emb.ficha.embarcacao;
    const novo = {}, original = {};
    for (const m of mud) { novo[m.k] = m.novo; original[m.k] = e[m.k] ?? ''; }
    const btn = $('embEdGravar');
    btn.disabled = true; btn.textContent = 'Gravando…';
    try {
        const r = await fetch(`/api/embarcacoes/${e.pb}/cadastro`, {
            method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ novo, original }),
        });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
        emb.voltando = true;   // recarregar a mesma ficha não conta como nova tela
        await carregarFichaEmb(e.pb);
        msgEmb(d.alterados?.length ? `✅ Cadastro atualizado: ${mud.map((m) => m.rot.toLowerCase()).join(', ')}.` : 'Nada mudou.');
    } catch (err) {
        $('embEdRevisao').insertAdjacentHTML('afterbegin', `<div class="op-cli-msg erro">❌ ${esc(err.message)}</div>`);
        btn.disabled = false; btn.textContent = '💾 Gravar alterações';
    }
}

// (V.2612011600) As janelas não fecham mais com clique fora: só no ×, em Fechar ou com Esc.
// ============================================================
// ORDENS DE SERVIÇO — V.2612011400 (etapa 1: consultar e fechar)
// Lista as OS (abertas por padrão), mostra a OS com a saída de origem e o checklist
// de atividades da embarcação, e fecha com o texto obrigatório (igual ao PB_OS_mostra_Fecha do Access).
// ============================================================
const TIPOS_OS = { saida: '⚓ Saída', atividade: '🔧 Atividade', rotina: '🔁 Rotina', manual: '📝 Manual', outra: '📄 Antiga' };
const osEst = { lista: [], timer: null, seq: 0, det: null, origem: null, podeEditar: false, gravacao: false, resumo: null, admin: false, sel: new Set() };

function msgOS(t, erro = false) { $('osMsg').innerHTML = t; $('osMsg').classList.toggle('erro', erro); }
function abrirOS(codigo = null, origem = null) {
    ['modalCliente', 'modalComandas', 'modalCaixa', 'modalEmb'].forEach((m) => { $(m).hidden = true; });
    $('modalOS').hidden = false;
    osEst.origem = origem;
    msgOS('');
    if (codigo) carregarOS(codigo);
    else { $('osFiltros').hidden = false; listarOS(); $('osBusca').focus(); }
}
const fecharOS = () => { $('modalOS').hidden = true; };

// Resumo de uma linha conforme o tipo
function resumoOS(o) {
    const t = String(o.obs || '');
    if (o.classe === 'atividade') {
        const m = t.match(/^(\d+)_(\d{2})(\d{2})_(\d+)d$/);
        return m ? `Checklist vencido · última atividade em ${m[2]}/${m[3]} (${m[4]} dias)` : t;
    }
    if (o.classe === 'rotina') {   // OS da rotina de verificação: mostra os motivos
        const mot = t.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.startsWith('•')).map((l) => l.replace(/^•\s*/, ''));
        return mot.join(' · ') || 'Rotina de verificação';
    }
    if (o.classe === 'manual') {
        const linhas = t.split(/\r?\n/).map((l) => l.trim());
        const serv = linhas.find((l) => l.startsWith('✍'));
        const comb = linhas.find((l) => l.startsWith('⛽'));
        const limpa = (l) => l.replace(/^(✍|⛽)\s*-?\s*/u, '').replace(/[_*`]/g, '').trim();
        return [serv && limpa(serv), comb && '⛽ ' + limpa(comb)].filter(Boolean).join(' · ') || t.replace(/\s+/g, ' ').slice(0, 120);
    }
    if (o.classe === 'saida') {
        const quando = o.agenda ? `Saída de ${fmtData(o.agenda).slice(0, 5)} ${o.agenda.slice(11, 16)}` : 'Saída';
        const cota = t.match(/^\d+-([A-Z0-9]+)/i) || t.match(/Cota:\s*([A-Z0-9]+)/i);
        const quem = t.match(/=>\s*(.+)$/m);
        return [quando, cota && 'cota ' + cota[1], quem && quem[1].trim()].filter(Boolean).join(' · ');
    }
    return t.replace(/\s+/g, ' ').slice(0, 120);
}
const diasTxt = (d) => (d === null || d === undefined ? '' : d <= 0 ? 'hoje' : d === 1 ? '1 dia' : `${d} dias`);

async function listarOS() {
    const seq = ++osEst.seq;
    const p = new URLSearchParams({ situacao: $('osSituacao').value, tipo: $('osTipo').value, onde: $('osOnde').value, q: $('osBusca').value.trim() });
    msgOS('Buscando…');
    try {
        const d = await buscar('/api/os?' + p);
        if (seq !== osEst.seq) return;
        osEst.lista = d.os; osEst.podeEditar = d.pode_editar; osEst.gravacao = d.gravacao; osEst.resumo = d.abertas; osEst.admin = !!d.admin;
        const visiveis = new Set(d.os.filter((o) => !o.fechada_em).map((o) => o.codigo));
        osEst.sel = new Set([...osEst.sel].filter((c) => visiveis.has(c)));   // seleção só do que está na lista
        atualizarBadgeOS(d.abertas);
        desenharListaOS();
        msgOS('');
    } catch (e) { if (seq === osEst.seq) msgOS('❌ ' + esc(e.message), true); }
}
function atualizarBadgeOS(ab) {
    const tot = Object.values(ab || {}).reduce((s, x) => s + x.qtd, 0);
    $('nOSAbertas').textContent = tot; $('nOSAbertas').hidden = !tot;
}
function desenharListaOS() {
    osEst.det = null;
    $('osFiltros').hidden = false;
    const abertas = $('osSituacao').value === 'abertas';
    const ab = osEst.resumo || {};
    const chips = ['saida', 'atividade', 'rotina', 'manual'].filter((k) => ab[k]).map((k) =>
        `<button type="button" class="op-os-chip ${$('osTipo').value === k ? 'ativa' : ''}" data-os-chip="${k}">${TIPOS_OS[k]} <b>${ab[k].qtd}</b>${ab[k].antigas ? ` <small>· ${ab[k].antigas} há +30 dias</small>` : ''}</button>`).join('');
    const l = osEst.lista;
    const lote = abertas && osEst.admin && l.length > 0;
    $('osCorpo').innerHTML = `
        <div class="op-os-chips"><span class="op-cli-so-ver">Abertas agora:</span> ${chips || '<span class="op-cli-msg">nenhuma</span>'}
            <span class="barra-espaco"></span><button type="button" class="btn btn-sec" id="osFolhas">📄 Folhas</button>
            ${pd('op.os.rotina', 'sim') ? '<button type="button" class="btn btn-sec" id="osRotina">🔁 Rotina: gerar OS</button>' : ''}${osEst.podeEditar ? '<button type="button" class="btn btn-sec" id="osNovaOS">📝 Nova OS</button>' : ''}${pd('op.abastecimento', 'alterar') ? '<button type="button" class="btn btn-pri" id="osNovoAbast">⛽ Novo abastecimento</button>' : ''}</div>
        <div class="op-cli-sec">${abertas ? 'OS abertas' : 'OS'} <span class="op-cli-so-ver">${l.length}${l.length >= 300 && !abertas ? ' (as mais recentes)' : ''}</span></div>
        ${lote ? barraLoteOS() : ''}
        ${l.length ? `<div class="op-cc-tabela op-emb-lista op-os-lista"><table>
            <thead><tr>${lote ? '<th class="op-os-sel"><input type="checkbox" id="osSelTodas" title="Selecionar todas as OS desta lista"></th>' : ''}<th class="num">OS</th><th>${abertas ? 'Aberta' : 'Aberta / fechada'}</th><th>Embarcação</th><th>Tipo</th><th>Descrição</th></tr></thead>
            <tbody>${l.map((o) => `<tr data-os="${o.codigo}" class="${abertas && o.dias > 30 ? 'op-os-velha' : ''} ${osEst.sel.has(o.codigo) ? 'op-os-marcada' : ''}">
                ${lote ? `<td class="op-os-sel"><input type="checkbox" data-os-sel="${o.codigo}" ${osEst.sel.has(o.codigo) ? 'checked' : ''}></td>` : ''}
                <td class="num">${o.numero}</td>
                <td>${fmtData(o.aberta_em)}<small>${o.fechada_em ? '✔ ' + fmtData(o.fechada_em) : 'há ' + diasTxt(o.dias)}</small></td>
                <td><span class="r-cod">${o.pb ?? ''}</span>${esc(o.embarcacao || '')}<small>${esc(o.dono || '')}${o.onde === 'CTG' ? ' · CTG' : o.onde === 'EVENTUAL' ? ' · eventual' : o.onde === 'CANCELADO' ? ' · <b class="op-os-canc">plano cancelado</b>' : ''}</small></td>
                <td class="op-os-tipo">${TIPOS_OS[o.classe] || ''}</td>
                <td>${esc(resumoOS(o))}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="op-cli-msg">Nenhuma OS com esses filtros.</div>'}`;
    if (lote) atualizarLoteOS();
}

// ---------- Fechar em lote (só administradores) — V.2612011500 ----------
function barraLoteOS() {
    const aviso = !osEst.gravacao ? '<div class="op-ed-aviso">🔒 Fechamento de OS desligado nesta cópia (OS_LIBERAR_GRAVACAO). Nada será gravado.</div>' : '';
    return `<div class="op-os-lote" id="osLote">
        <div class="op-os-lote-linha"><b>🗂️ Fechar em lote</b> <span class="op-cli-so-ver">só administradores · sem checklist</span>
            <span id="osLoteQtd" class="op-os-lote-qtd">Nenhuma OS selecionada</span>
            <button type="button" class="btn btn-sec" id="osLoteLimpar" hidden>Limpar seleção</button></div>
        <div id="osLoteForm" hidden>
            ${aviso}
            <label class="op-ed-campo"><small>Motivo / o que foi feito (obrigatório, vai igual em todas)</small>
                <textarea class="campo" id="osLoteTexto" maxlength="2000" rows="2" placeholder="Ex.: OS de saída antigas, checklist feito nas saídas seguintes. Fechamento administrativo."></textarea></label>
            <div id="osLoteResumo" class="op-cmd-resumo"></div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-pri" id="osLoteFechar">🔒 Fechar selecionadas</button></div>
        </div></div>`;
}
function atualizarLoteOS() {
    const n = osEst.sel.size;
    const tot = osEst.lista.filter((o) => !o.fechada_em).length;
    if ($('osSelTodas')) { $('osSelTodas').checked = n > 0 && n === tot; $('osSelTodas').indeterminate = n > 0 && n < tot; }
    const embs = new Set(osEst.lista.filter((o) => osEst.sel.has(o.codigo)).map((o) => o.pb)).size;
    $('osLoteQtd').textContent = n ? `${n} OS selecionada(s) · ${embs} embarcação(ões)` : 'Nenhuma OS selecionada: marque na lista abaixo';
    $('osLoteForm').hidden = !n;
    $('osLoteLimpar').hidden = !n;
    $('osLoteFechar').textContent = n ? `🔒 Fechar ${n} OS` : '🔒 Fechar selecionadas';
    document.querySelectorAll('tr[data-os]').forEach((tr) => tr.classList.toggle('op-os-marcada', osEst.sel.has(Number(tr.dataset.os))));
}
async function fecharLoteOS() {
    const codigos = [...osEst.sel];
    const texto = $('osLoteTexto').value.trim();
    if (!codigos.length) return;
    if (texto.replace(/\s/g, '').length < 5) { $('osLoteResumo').innerHTML = '<span class="erro">Escreva o motivo (pelo menos 5 letras).</span>'; $('osLoteTexto').focus(); return; }
    const sel = osEst.lista.filter((o) => osEst.sel.has(o.codigo));
    const porTipo = {};
    sel.forEach((o) => { porTipo[o.classe] = (porTipo[o.classe] || 0) + 1; });
    const tipos = Object.entries(porTipo).map(([k, v]) => `${v} ${TIPOS_OS[k] || k}`).join(', ');
    const embs = new Set(sel.map((o) => o.pb)).size;
    if (!window.confirm(`FECHAR ${codigos.length} OS DE UMA VEZ?\n\n${tipos}\n${embs} embarcação(ões)\nSem checklist de atividades.\n\nMotivo: ${texto}\n\nIsto grava no banco e não tem desfazer pelo site.`)) return;
    const btn = $('osLoteFechar'); btn.disabled = true; btn.textContent = 'Fechando…';
    try {
        const r = await fetch('/api/os/fechar-lote', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ codigos, texto }) });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
        osEst.sel.clear();
        await listarOS();
        msgOS(`✅ ${d.fechadas} OS fechadas em lote.`);
    } catch (e) {
        $('osLoteResumo').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`;
        btn.disabled = false; btn.textContent = `🔒 Fechar ${codigos.length} OS`;
    }
}

async function carregarOS(codigo) {
    msgOS('Carregando a OS…');
    try {
        const d = await buscar('/api/os/' + codigo);
        osEst.det = d; osEst.podeEditar = d.pode_editar; osEst.gravacao = d.gravacao;
        desenharOS();
        msgOS('');
        $('osCorpo').scrollTop = 0;
    } catch (e) { msgOS('❌ ' + esc(e.message), true); }
}
const RE_LOGS = /-\s-\s-\s-\s-\s*logs da OS\s*-\s-\s-\s-\s-/;
// Mensagem do WhatsApp = texto da OS sem o registro técnico, com a formatação (*negrito*, _itálico_) — V.2612011830
const mensagemWpp = (t) => String(t || '').split(RE_LOGS)[0].replace(/(\r?\n\s*){3,}/g, '\n\n').trim();
async function copiarTexto(txt) {
    try { await navigator.clipboard.writeText(txt); return true; } catch { /* sem permissão: tenta o jeito antigo */ }
    try {
        const ta = document.createElement('textarea');
        ta.value = txt; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch { return false; }
}
const semLogs = (t) => String(t || '').split(RE_LOGS)[0].replace(/[_*`]/g, '').replace(/(\r?\n\s*){3,}/g, '\n\n').trim();
const logsDe = (t) => { const p = String(t || '').split(RE_LOGS); return p.length > 1 ? p[1].trim() : ''; };

function desenharOS() {
    const { os: o, saida: s, atividades: a, outras_abertas: outras } = osEst.det;
    const aberta = !o.fechada_em;
    const edita = aberta && osEst.podeEditar;
    $('osFiltros').hidden = true;
    const logs = logsDe(o.obs);
    const descricao = o.classe === 'atividade' ? `${resumoOS(o)}\n(${o.obs})` : (semLogs(o.obs) || '—');
    $('osCorpo').innerHTML = `
        <div class="op-ed-botoes op-os-topo">
            <button type="button" class="btn btn-sec" id="osVoltar">↩ ${osEst.origem ? 'Voltar' : 'Lista de OS'}</button>
            <span class="barra-espaco"></span>
            ${o.pb ? `<button type="button" class="btn btn-sec" data-os-emb="${o.pb}">🚤 Ver embarcação</button>` : ''}
        </div>
        <div class="op-cli-cab">
            <span class="c-nome">OS ${o.numero}</span>
            <span class="c-cod">${TIPOS_OS[o.classe] || ''}</span>
            <span class="op-os-sit ${aberta ? 'aberta' : 'fechada'}">${aberta ? `Aberta há ${diasTxt(o.dias)}` : 'Fechada em ' + fmtDH(o.fechada_em)}</span>
        </div>
        <div class="op-cli-grade">
            <div class="op-cli-campo"><small>Embarcação</small><div><span class="r-cod">${o.pb ?? ''}</span>${esc(o.embarcacao || '')} <small>${esc([o.tipo_emb, o.marca, o.modelo, o.cor].filter(Boolean).join(' · '))}</small></div></div>
            <div class="op-cli-campo"><small>Proprietário</small><div>${o.dono_cod ? `<a href="#" data-os-cli="${o.dono_cod}">${esc(o.dono || '')}</a>` : '<span class="vazio">—</span>'}${o.apelido ? ` <small>(${esc(o.apelido)})</small>` : ''}</div></div>
            <div class="op-cli-campo"><small>Aberta em</small><div>${fmtDH(o.aberta_em)}</div></div>
            <div class="op-cli-campo"><small>Local / plano</small><div>${o.onde === 'CANCELADO' ? '<b class="op-os-canc">Plano cancelado</b>' : (o.onde === 'EVENTUAL' ? esc(nomePlano(o.plano)) : `${esc(o.onde === 'CTG' ? 'CTG' : 'Graciosa')} · ${esc(nomePlano(o.plano))}`)}</div></div>
            ${s ? `<div class="op-cli-campo span2"><small>Saída que gerou a OS</small><div>⚓ ${s.saida ? 'saiu ' + fmtDH(s.saida) : 'agendada ' + fmtDH(s.agendamento)}${s.saida ? (s.retorno ? ' · voltou ' + fmtDH(s.retorno) : ' · <b>ainda na água</b>') : ''}${s.cota ? ' · cota ' + esc(s.cota) : ''}${s.autorizado ? ' · ' + esc(s.autorizado) : ''}${s.hm_saida ? ` · horímetro ${s.hm_saida}${s.hm_retorno ? ' → ' + s.hm_retorno : ''}` : ''}</div></div>` : ''}
            <div class="op-cli-campo span2"><small>Descrição da OS</small><div class="op-cli-obs">${esc(descricao)}</div>
                ${logs ? `<details class="op-os-logs"><summary>Registro técnico</summary><pre>${esc(logs)}</pre></details>` : ''}</div>
            ${o.classe === 'manual' ? `<div class="op-cli-campo span2 op-wpp"><small>Mensagem para o WhatsApp</small>
                <pre class="op-wpp-txt" id="osWppTxt">${esc(mensagemWpp(o.obs))}</pre>
                <div class="op-ed-botoes"><span id="osWppMsg" class="op-cmd-resumo"></span><button type="button" class="btn btn-pri" id="osWppCopiar">📋 Copiar mensagem</button></div></div>` : ''}
            ${o.obs_fech ? `<div class="op-cli-campo span2"><small>Histórico do fechamento</small><div class="op-cli-obs">${esc(o.obs_fech.trim())}</div></div>` : ''}
        </div>
        ${aberta ? secaoFecharOS(a, outras, edita) : ''}`;
}

function secaoFecharOS(a, outras, edita) {
    const aviso = !osEst.podeEditar ? '<div class="op-ed-aviso">👁️ Seu usuário pode só ver as OS.</div>'
        : !osEst.gravacao ? '<div class="op-ed-aviso">🔒 Fechamento de OS desligado nesta cópia (OS_LIBERAR_GRAVACAO). Dá para preencher, mas nada será gravado.</div>' : '';
    const dis = edita ? '' : 'disabled';
    const venc = a.filter((x) => x.vencida).length;
    const check = a.length ? `
        <div class="op-cli-sec">✔ Checklist da embarcação <span class="op-cli-so-ver">${a.length} atividade(s)${venc ? ` · ⚠️ ${venc} vencida(s)` : ''} · marque o que foi feito</span></div>
        <div class="op-cc-tabela op-emb-check"><table>
            <thead><tr><th><input type="checkbox" id="osTodas" title="Marcar todas" tabindex="-1" ${dis}></th><th>Atividade</th><th>Última vez</th><th>Resultado</th><th>Medida 1 <small>(ex.: volts)</small></th><th>Medida 2 <small>(ex.: %)</small></th></tr></thead>
            <tbody>${a.map((x) => `<tr class="${x.vencida ? 'op-emb-ativ-venc' : ''}">
                <td><input type="checkbox" data-os-ok="${x.id}" tabindex="-1" ${dis}></td>
                <td>${x.vencida ? '⚠️ ' : ''}${esc(nomeAtv(x))}<small>a cada ${x.periodicidade ?? '?'} dias</small></td>
                <td>${x.ultima ? fmtData(x.ultima) + `<small>há ${diasTxt(x.dias)}${x.resultado ? ' · ' + esc(x.resultado) : ''}</small>` : '<span class="vazio">nunca</span>'}</td>
                <td><input class="campo" data-os-res="${x.id}" maxlength="60" placeholder="ok" ${dis}></td>
                <td><input class="campo op-emb-med" data-os-p1="${x.id}" inputmode="decimal" maxlength="7" ${dis}></td>
                <td><input class="campo op-emb-med" data-os-p2="${x.id}" inputmode="decimal" maxlength="7" ${dis}></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="op-cli-msg">Esta embarcação não tem atividades cadastradas: o fechamento grava só a descrição.</div>';
    const juntas = outras.length ? `
        <label class="op-ed-check op-os-juntas"><input type="checkbox" id="osJuntas" ${dis}>
            Fechar junto as outras <b>${outras.length}</b> OS abertas desta embarcação, com a mesma descrição</label>
        <details class="op-os-outras"><summary>Ver as outras ${outras.length} OS abertas</summary>
            <ul>${outras.map((x) => `<li><a href="#" data-os-ir="${x.codigo}">OS ${x.numero}</a> · ${TIPOS_OS[x.classe] || ''} · ${fmtData(x.aberta_em)} (há ${diasTxt(x.dias)}) · ${esc(resumoOS(x))}</li>`).join('')}</ul></details>` : '';
    return `
        <div class="op-os-fechar">
            <div class="op-cmd-pt">🔒 Fechar a OS</div>
            ${aviso}
            ${check}
            <label class="op-ed-campo"><small>O que foi feito (obrigatório)</small>
                <textarea class="campo" id="osTexto" maxlength="2000" rows="3" placeholder="Ex.: Lavagem e checklist feitos, bateria carregada, sem avarias." ${dis}></textarea></label>
            ${juntas}
            ${osEst.det.os?.tipo === 'OS' && String(osEst.det.os?.obs || '').includes('⛽') ? linhaWpp('os', osEst.det.grupos || [], osEst.det.grupo_sugerido, !edita) : ''}
            <div id="osResumo" class="op-cmd-resumo"></div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-pri" id="osFecharBtn" ${dis}>🔒 Fechar OS</button></div>
        </div>`;
}
function resumoFecharOS() {
    const n = document.querySelectorAll('[data-os-ok]:checked').length;
    const tot = document.querySelectorAll('[data-os-ok]').length;
    if ($('osTodas')) $('osTodas').checked = n === tot && tot > 0;
    const j = $('osJuntas')?.checked ? osEst.det.outras_abertas.length : 0;
    $('osResumo').textContent = [n ? `${n} atividade(s) no checklist (resultado em branco grava "ok")` : '', j ? `fecha ${j + 1} OS de uma vez` : ''].filter(Boolean).join(' · ');
}
async function gravarFechamentoOS() {
    const o = osEst.det.os;
    const texto = $('osTexto').value.trim();
    if (texto.replace(/\s/g, '').length < 5) { $('osResumo').innerHTML = '<span class="erro">Descreva o que foi feito (pelo menos 5 letras).</span>'; $('osTexto').focus(); return; }
    const itens = [...document.querySelectorAll('[data-os-ok]:checked')].map((c) => {
        const id = c.dataset.osOk;
        return { id: Number(id), resultado: document.querySelector(`[data-os-res="${id}"]`).value.trim() || 'ok',
                 p1: document.querySelector(`[data-os-p1="${id}"]`).value.trim(), p2: document.querySelector(`[data-os-p2="${id}"]`).value.trim() };
    });
    if (itens.some((i) => (i.p1 && !/^\d{1,4}([.,]\d{1,2})?$/.test(i.p1)) || (i.p2 && !/^\d{1,4}([.,]\d{1,2})?$/.test(i.p2)))) { $('osResumo').innerHTML = '<span class="erro">Medidas: números com até 2 casas depois da vírgula, ex.: 12,65 (ou em branco).</span>'; return; }
    const outras = $('osJuntas')?.checked ? osEst.det.outras_abertas.map((x) => x.codigo) : [];
    const w = pedidoWpp('os');
    if (w.falta) { $('osResumo').innerHTML = '<span class="erro">Escolha o grupo do WhatsApp ou desmarque o envio.</span>'; return; }
    const txtConf = `Fechar a OS ${o.numero}${outras.length ? ` e mais ${outras.length} OS desta embarcação` : ''}?\n\n` +
        `Embarcação: ${o.pb} ${o.embarcacao || ''}\nChecklist: ${itens.length ? itens.length + ' atividade(s)' : 'nenhuma atividade marcada'}\nDescrição: ${texto}\nWhatsApp: ${w.enviar_wpp ? 'enviar no grupo ' + w.nome : 'NÃO enviar'}`;
    if (!window.confirm(txtConf)) return;
    const btn = $('osFecharBtn'); btn.disabled = true; btn.textContent = 'Fechando…';
    try {
        const r = await fetch(`/api/os/${o.codigo}/fechar`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto, itens, outras, enviar_wpp: w.enviar_wpp, grupo_id: w.grupo_id }) });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
        await carregarOS(o.codigo);
        msgOS(`✅ ${d.fechadas > 1 ? d.fechadas + ' OS fechadas' : 'OS fechada'}${d.atividades ? ` · ${d.atividades} atividade(s) registrada(s)` : ''}.${d.wpp_enviado ? ' 📲 Mensagem na fila do robô para o grupo.' : ''}`);
        osEst.lista = [];
        buscar('/api/os?situacao=abertas&tipo=manual').then((x) => atualizarBadgeOS(x.abertas)).catch(() => {});
    } catch (e) {
        $('osResumo').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`;
        btn.disabled = false; btn.textContent = '🔒 Fechar OS';
    }
}
function voltarDaOS() {
    const o = osEst.origem;
    if (o?.tipo === 'emb') { osEst.origem = null; fecharOS(); abrirEmbarcacoes(o.pb); return; }
    osEst.origem = null;
    if (osEst.lista.length) desenharListaOS(); else listarOS();
}

function ligarJanelaOS() {
    $('blocoOS').addEventListener('click', (ev) => { ev.preventDefault(); abrirOS(); });
    $('osBusca').addEventListener('input', () => { clearTimeout(osEst.timer); osEst.timer = setTimeout(listarOS, 350); });
    $('osBusca').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); clearTimeout(osEst.timer); listarOS(); } });
    ['osSituacao', 'osTipo', 'osOnde'].forEach((id) => $(id).addEventListener('change', listarOS));
    $('osCorpo').addEventListener('click', (ev) => {
        const chip = ev.target.closest('[data-os-chip]');
        if (chip) { $('osSituacao').value = 'abertas'; $('osTipo').value = $('osTipo').value === chip.dataset.osChip ? '' : chip.dataset.osChip; listarOS(); return; }
        if (ev.target.closest('.op-os-sel')) {   // caixinha de seleção (ou a célula dela): não abre a OS
            const cb = ev.target.closest('td.op-os-sel')?.querySelector('input');
            if (cb && ev.target !== cb) { cb.checked = !cb.checked; cb.dispatchEvent(new Event('change', { bubbles: true })); }
            return;
        }
        if (ev.target.closest('#osLoteLimpar')) { osEst.sel.clear(); document.querySelectorAll('[data-os-sel]').forEach((c) => { c.checked = false; }); atualizarLoteOS(); return; }
        if (ev.target.closest('#osLoteFechar')) { fecharLoteOS(); return; }
        const tr = ev.target.closest('tr[data-os]'); if (tr) { carregarOS(Number(tr.dataset.os)); return; }
        const ir = ev.target.closest('[data-os-ir]'); if (ir) { ev.preventDefault(); carregarOS(Number(ir.dataset.osIr)); return; }
        if (ev.target.closest('#osVoltar')) { voltarDaOS(); return; }
        const e = ev.target.closest('[data-os-emb]');
        if (e) { const cod = osEst.det?.os.codigo; fecharOS(); abrirEmbarcacoes(Number(e.dataset.osEmb), { tipo: 'os', codigo: cod }); return; }
        const c = ev.target.closest('[data-os-cli]');
        if (c) { ev.preventDefault(); fecharOS(); abrirCliente(); carregarFicha(Number(c.dataset.osCli)); return; }
        if (ev.target.closest('#osFecharBtn')) { gravarFechamentoOS(); return; }
        if (ev.target.closest('#osWppCopiar')) {
            copiarTexto(mensagemWpp(osEst.det.os.obs)).then((ok) => { $('osWppMsg').textContent = ok ? '✅ Copiada: cole no grupo do WhatsApp' : '❌ Não consegui copiar: selecione o texto e copie'; });
            return;
        }
    });
    $('osCorpo').addEventListener('change', (ev) => {
        if (ev.target.matches('[data-os-sel]')) { const c = Number(ev.target.dataset.osSel); if (ev.target.checked) osEst.sel.add(c); else osEst.sel.delete(c); atualizarLoteOS(); return; }
        if (ev.target.id === 'osSelTodas') {
            document.querySelectorAll('[data-os-sel]').forEach((c) => { c.checked = ev.target.checked; const k = Number(c.dataset.osSel); if (ev.target.checked) osEst.sel.add(k); else osEst.sel.delete(k); });
            atualizarLoteOS(); return;
        }
        if (ev.target.id === 'osTodas') document.querySelectorAll('[data-os-ok]').forEach((c) => { c.checked = ev.target.checked; });
        if (ev.target.id === 'osTodas' || ev.target.matches('[data-os-ok]') || ev.target.id === 'osJuntas') resumoFecharOS();
    });
    $('osCorpo').addEventListener('input', (ev) => {
        const id = ev.target.dataset.osRes || ev.target.dataset.osP1 || ev.target.dataset.osP2;
        if (id && ev.target.value.trim()) { const c = document.querySelector(`[data-os-ok="${id}"]`); if (c && !c.checked) { c.checked = true; resumoFecharOS(); } }
    });
    $('modalOS').addEventListener('click', (ev) => { if (ev.target.closest('[data-fechar]')) fecharOS(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('modalOS').hidden) fecharOS(); });
    // contador no atalho da tela principal (a consulta de manuais é pequena e já traz o total por tipo)
    buscar('/api/os?situacao=abertas&tipo=manual').then((d) => atualizarBadgeOS(d.abertas)).catch(() => {});
    if (location.hash === '#os') abrirOS();
}

// ============================================================
// SAÍDAS DO DIA / RETORNOS EM JANELA — V.2612011630
// Mostra o próprio painel /saidas.html (modo ?embed=1) dentro de uma janela.
// Tela cheia: o painel ocupa a tela inteira (Esc volta para a janela).
// ============================================================
function abrirSaidas(retornos = false) {
    ['modalCliente', 'modalComandas', 'modalCaixa', 'modalEmb', 'modalOS'].forEach((m) => { $(m).hidden = true; });
    $('modalSaidas').hidden = false;
    $('sdQuadro').src = '/saidas.html?embed=1' + (retornos ? '#retornos' : '');   // carrega de novo a cada vez (dados frescos)
}
function fecharSaidas() {
    $('modalSaidas').hidden = true;
    $('sdQuadro').src = 'about:blank';   // para de atualizar em segundo plano
    carregarNumeros();                    // retornos registrados mudam os números da tela principal
}
async function telaCheiaSaidas() {
    const doc = $('sdQuadro').contentDocument;
    try {
        doc?.body.classList.add('sd-cheia');
        await $('sdQuadro').requestFullscreen();
    } catch { doc?.body.classList.remove('sd-cheia'); }
}
function ligarJanelaSaidas() {
    document.querySelectorAll('[data-saidas]').forEach((a) => a.addEventListener('click', (ev) => {
        ev.preventDefault();
        abrirSaidas(a.dataset.saidas === 'retornos');
    }));
    $('sdTelaCheia').addEventListener('click', telaCheiaSaidas);
    document.addEventListener('fullscreenchange', () => {
        if (document.fullscreenElement) return;
        $('sdQuadro').contentDocument?.body.classList.remove('sd-cheia');
    });
    $('modalSaidas').addEventListener('click', (ev) => { if (ev.target.closest('[data-fechar]')) fecharSaidas(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('modalSaidas').hidden && !document.fullscreenElement) fecharSaidas(); });
    if (location.hash === '#saidas') abrirSaidas();
    if (location.hash === '#retornos') abrirSaidas(true);
}

// ---------- 📋 Orçamento de mensalidade — V.2612021700
// Mostra a tela /mensalidades.html no modo embutido (?embed=op): só Orçamento e Orçamentos feitos.
function abrirMensalidade() {
    ['modalCliente', 'modalComandas', 'modalCaixa', 'modalEmb', 'modalOS', 'modalSaidas'].forEach((m) => { $(m).hidden = true; });
    $('modalMens').hidden = false;
    if (!/mensalidades\.html/.test($('msQuadro').src)) $('msQuadro').src = '/mensalidades.html?embed=op';   // mantém o que já foi preenchido
}
const fecharMensalidade = () => { $('modalMens').hidden = true; };
function ligarJanelaMens() {
    $('blocoMensalidade').addEventListener('click', (ev) => { ev.preventDefault(); abrirMensalidade(); });
    $('modalMens').addEventListener('click', (ev) => { if (ev.target.closest('[data-fechar]')) fecharMensalidade(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('modalMens').hidden) fecharMensalidade(); });
    if (location.hash === '#mensalidade') abrirMensalidade();
}

// ---------- 📣 Disparo nos grupos do WhatsApp — V.2612091600 (pedido do Ricardo, 09/12/2026)
// Escolhe os grupos (filtros por local, tipo e plano, ou um a um), escreve a mensagem e agenda: o servidor grava
// uma mensagem por grupo na fila do robô, uma a cada 20 s. Dá para acompanhar e cancelar o que ainda não saiu.
const dp = { grupos: null, marcados: new Set(), intervalo: 20, max: 300, ultimo: null, timer: null, imagem: null };
// 🖼️ V.2612092130 (item 53): imagem opcional, reduzida aqui no navegador (lado maior 1600 px, JPEG) antes de subir.
// 📄 V.2612092220: ou um PDF (até 10 MB, vai como está; o WhatsApp mostra como documento).
const DP_LADO_MAX = 1600;
const DP_PDF_MAX = 10 * 1024 * 1024;
const kbDp = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.round(n / 1024)} KB`);
function reduzirImagemDp(arquivo) {
    return new Promise((ok, falha) => {
        const url = URL.createObjectURL(arquivo);
        const img = new Image();
        img.onload = () => {
            const k = Math.min(1, DP_LADO_MAX / Math.max(img.naturalWidth, img.naturalHeight));
            const c = document.createElement('canvas');
            c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
            const ctx = c.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);   // PNG transparente vira fundo branco
            ctx.drawImage(img, 0, 0, c.width, c.height);
            URL.revokeObjectURL(url);
            c.toBlob((b) => (b ? ok({ blob: b, url: URL.createObjectURL(b), nome: arquivo.name, w: c.width, h: c.height }) : falha(new Error('não consegui converter a imagem'))), 'image/jpeg', 0.85);
        };
        img.onerror = () => { URL.revokeObjectURL(url); falha(new Error('o arquivo não é uma imagem que o navegador consiga abrir')); };
        img.src = url;
    });
}
function tirarImagemDp() { if (dp.imagem?.url) URL.revokeObjectURL(dp.imagem.url); dp.imagem = null; }
function desenharImagemDp() {
    const box = $('dpImagem'); if (!box) return;
    const i = dp.imagem;
    box.innerHTML = i ? `${i.pdf ? '<b class="op-dp-pdf">📄</b>' : `<img src="${i.url}" alt="">`}<span>${esc(i.nome)}<small>${i.pdf ? 'PDF' : `${i.w}×${i.h}`} · ${kbDp(i.blob.size)}</small></span>
                         <button type="button" class="btn btn-sec" id="dpTirarImg">✖ Tirar</button>`
                      : '<button type="button" class="btn btn-sec" id="dpEscolherImg">📎 Anexar imagem ou PDF (opcional)</button>';
}
const DP_GUARDA = 'op.disparo';
const nomePlanoDp = (p) => (typeof nomePlano === 'function' ? nomePlano(p) : p) || 'sem plano';
async function abrirDisparos() {
    ['modalCliente', 'modalComandas', 'modalCaixa', 'modalEmb', 'modalOS', 'modalSaidas', 'modalMens', 'modalEstoque'].forEach((m) => { if ($(m)) $(m).hidden = true; });
    $('modalDisp').hidden = false;
    try { dp.ultimo = JSON.parse(localStorage.getItem(DP_GUARDA) || 'null'); } catch { dp.ultimo = null; }
    if (!dp.grupos) {
        $('dpCorpo').innerHTML = '<div class="op-cli-msg">Carregando os grupos…</div>';
        try {
            const d = await buscar('/api/disparos/grupos');
            dp.grupos = d.grupos; dp.intervalo = d.intervalo_s; dp.max = d.max_grupos;
        } catch (e) { $('dpCorpo').innerHTML = `<div class="op-cli-msg erro">Erro: ${esc(e.message)}</div>`; return; }
    }
    desenharDisparos();
    acompanharDisparo();
}
function fecharDisparos() { $('modalDisp').hidden = true; clearInterval(dp.timer); dp.timer = null; }
function filtrosDp() {
    return { local: $('dpLocal')?.value || '', tipo: $('dpTipo')?.value || '', plano: $('dpPlano')?.value || '', q: ($('dpBusca')?.value || '').trim().toLowerCase(),
             soAut: $('dpSoAut') ? $('dpSoAut').checked : localStorage.getItem('op.dpSoAut') !== 'nao' };
}
function gruposFiltrados() {
    const f = filtrosDp();
    return dp.grupos.filter((g) => (!f.soAut || g.autorizados > 0) && (!f.local || g.local === f.local) && (!f.tipo || (g.tipo || 'SEM TIPO') === f.tipo) && (!f.plano || g.plano === f.plano)
        && (!f.q || `${g.pb} ${g.nome} ${g.embarcacao} ${g.cota}`.toLowerCase().includes(f.q)));
}
const tempoDp = (n) => { const s = Math.max(0, n - 1) * dp.intervalo; return s < 60 ? 'na hora' : `cerca de ${Math.ceil(s / 60)} min`; };
function desenharDisparos() {
    const f = filtrosDp();
    const tipos = [...new Set(dp.grupos.map((g) => g.tipo || 'SEM TIPO'))].sort();
    const planos = [...new Set(dp.grupos.map((g) => g.plano))].sort();
    const opc = (lista, atual, nomeF = (x) => x) => lista.map((x) => `<option value="${esc(x)}" ${x === atual ? 'selected' : ''}>${esc(nomeF(x))}</option>`).join('');
    const texto = $('dpTexto')?.value ?? '';
    $('dpCorpo').innerHTML = `
        <div id="dpAndamento"></div>
        <div class="op-dp-grade">
            <div class="op-dp-col">
                <div class="op-cli-sec">1. Grupos <span class="op-cli-so-ver" id="dpConta"></span></div>
                <div class="op-emb-filtros">
                    <select id="dpLocal" class="op-emb-local"><option value="">📍 CTG e Graciosa</option>${opc(['CTG', 'GRACIOSA'], f.local, (x) => (x === 'CTG' ? '📍 só CTG' : '📍 só Graciosa'))}</select>
                    <select id="dpTipo" class="op-emb-local"><option value="">🚤 Todos os tipos</option>${opc(tipos, f.tipo)}</select>
                    <select id="dpPlano" class="op-emb-local"><option value="">📋 Todos os planos</option>${opc(planos, f.plano, nomePlanoDp)}</select>
                    <label title="Grupo com cota: a cota tem autorizado ativo. Grupo sem cota: a embarcação tem autorizado ativo."><input type="checkbox" id="dpSoAut" ${f.soAut ? 'checked' : ''}> 👤 só com autorizado ativo</label>
                </div>
                <input type="search" id="dpBusca" class="campo" placeholder="Filtrar por número, embarcação, cota ou nome do grupo" value="${esc(f.q)}">
                <div class="op-dp-acoes"><button type="button" class="btn btn-sec" id="dpMarcarTodos">☑ Marcar os da lista</button>
                    <button type="button" class="btn btn-sec" id="dpDesmarcar">☐ Desmarcar todos</button></div>
                <div class="op-cc-tabela op-dp-lista" id="dpLista"></div>
            </div>
            <div class="op-dp-col">
                <div class="op-cli-sec">2. Mensagem</div>
                <div class="op-dp-imagem" id="dpImagem"></div>
                <input type="file" id="dpArquivo" accept="image/jpeg,image/png,image/webp,application/pdf,.pdf" hidden>
                <textarea id="dpTexto" class="campo op-dp-texto" maxlength="3000" placeholder="Escreva a mensagem (com anexo, vira a legenda). Use *negrito* e _itálico_ como no WhatsApp.">${esc(texto)}</textarea>
                <div class="op-cli-msg">Pode usar <code>{embarcacao}</code>, <code>{pb}</code> e <code>{cota}</code>: cada grupo recebe a sua. Mensagens diferentes também diminuem o risco de bloqueio.</div>
                <div class="op-cli-sec">Prévia</div>
                <div class="op-dp-previa" id="dpPrevia"></div>
                <div class="op-dp-envio"><span id="dpResumo" class="op-cli-msg"></span>
                    <button type="button" class="btn btn-pri" id="dpEnviar">📣 Disparar</button></div>
            </div>
        </div>`;
    desenharListaDp();
    desenharImagemDp();
    previaDp();
    desenharAndamento();
}
function desenharListaDp() {
    const lista = gruposFiltrados();
    $('dpLista').innerHTML = `<table><thead><tr><th></th><th class="num">Nº</th><th>Embarcação</th><th>Grupo</th><th>Plano</th></tr></thead><tbody>${lista.map((g) => `
        <tr data-dp-id="${esc(g.id)}" class="${dp.marcados.has(g.id) ? 'op-dp-marcado' : ''}">
            <td><input type="checkbox" data-dp-g="${esc(g.id)}" ${dp.marcados.has(g.id) ? 'checked' : ''}></td>
            <td class="num"><b>${g.pb ?? ''}</b></td>
            <td>${esc(g.embarcacao)}<small>${esc(g.tipo)}</small></td>
            <td>${esc(g.nome)}<small>${g.cota ? `cota ${esc(g.cota)} · ` : 'grupo geral · '}${g.autorizados ? `👤 ${g.autorizados} autorizado(s)` : '<b class="op-dp-semaut">sem autorizado ativo</b>'}</small></td>
            <td><span class="op-emb-plano p-${esc(String(g.plano || 'sem').toLowerCase())}">${esc(nomePlanoDp(g.plano))}</span></td>
        </tr>`).join('') || '<tr><td colspan="5">Nenhum grupo com esses filtros.</td></tr>'}</tbody></table>`;
    contarDp(lista.length);
}
function contarDp(naLista = gruposFiltrados().length) {
    const n = dp.marcados.size;
    $('dpConta').textContent = `${n} marcado(s) · ${naLista} na lista · ${dp.grupos.length} no total`;
    $('dpResumo').textContent = n ? `${n} grupo(s), ${tempoDp(n)} até o último${n > dp.max ? ` · máximo ${dp.max} por disparo` : ''}` : 'Marque os grupos.';
    $('dpEnviar').disabled = !n || n > dp.max;
}
function previaDp() {
    const t = $('dpTexto').value;
    const g = dp.grupos.find((x) => dp.marcados.has(x.id)) || dp.grupos[0] || {};
    const txt = t.replace(/\{embarcacao\}/gi, g.embarcacao || '').replace(/\{pb\}/gi, g.pb ?? '').replace(/\{cota\}/gi, g.cota || '');
    const img = !dp.imagem ? '' : dp.imagem.pdf ? `<div class="op-dp-previa-pdf">📄 <b>${esc(dp.imagem.nome)}</b><small>PDF · ${kbDp(dp.imagem.blob.size)}</small></div>`
        : `<img class="op-dp-previa-img" src="${dp.imagem.url}" alt="">`;
    $('dpPrevia').innerHTML = t.trim() || img ? `<small>como fica no grupo ${esc(g.nome || '')}:</small>${img}${esc(txt).replace(/\*([^*\n]+)\*/g, '<b>$1</b>').replace(/_([^_\n]+)_/g, '<i>$1</i>').replace(/\n/g, '<br>')}` : '<span class="op-cli-msg">A mensagem aparece aqui.</span>';
}
async function enviarDisparo() {
    const ids = [...dp.marcados], mensagem = $('dpTexto').value.trim();
    if (!mensagem && !dp.imagem) { alert('Escreva a mensagem ou anexe uma imagem ou PDF.'); $('dpTexto').focus(); return; }
    if (!confirm(`Disparar esta mensagem${dp.imagem ? (dp.imagem.pdf ? ' COM O PDF' : ' COM A IMAGEM') : ''} para ${ids.length} grupo(s) do WhatsApp?\n\nSai um a cada ${dp.intervalo} segundos (${tempoDp(ids.length)} até o último). Dá para cancelar o que ainda não saiu.`)) return;
    $('dpEnviar').disabled = true;
    try {
        let imagem = null;
        if (dp.imagem) {   // sobe o anexo primeiro (binário), depois agenda as mensagens com o id dele
            const tipo = dp.imagem.pdf ? 'application/pdf' : 'image/jpeg';
            const r = await fetch('/api/disparos/imagem', { method: 'POST', credentials: 'include', headers: { 'Content-Type': tipo, 'X-Nome-Arquivo': encodeURIComponent(dp.imagem.nome) }, body: dp.imagem.blob });
            if (r.status === 401) { window.location.href = '/'; throw new Error('sessão expirada'); }
            const di = await r.json().catch(() => ({ mensagem: `erro ${r.status} ao enviar o anexo` }));
            if (!r.ok || di.sucesso === false) throw new Error(di.mensagem || 'erro ao enviar o anexo');
            imagem = di.id;
        }
        const d = await postar('/api/disparos', { mensagem, grupos: ids, imagem });
        dp.ultimo = { ids: d.ids, total: d.total, quando: new Date().toISOString(), texto: (imagem ? (dp.imagem.pdf ? '📄 ' : '🖼️ ') : '') + mensagem.slice(0, 80) };
        tirarImagemDp();
        localStorage.setItem(DP_GUARDA, JSON.stringify(dp.ultimo));
        dp.marcados.clear();
        $('dpTexto').value = '';
        desenharDisparos();
        acompanharDisparo();
    } catch (e) { alert('Não foi possível disparar: ' + e.message); contarDp(); }
}
async function desenharAndamento() {
    const box = $('dpAndamento');
    if (!box) return;
    const u = dp.ultimo;
    if (!u?.ids?.length) { box.innerHTML = ''; return; }
    let s;
    try { s = (await postar('/api/disparos/situacao', { ids: u.ids })).situacao; } catch (e) { box.innerHTML = `<div class="op-cli-msg erro">Não consegui ver o último disparo: ${esc(e.message)}</div>`; return; }
    const n = (k) => s[k]?.n || 0;
    const esperando = n('agendado'), naFila = n('pendente'), env = n('enviado'), erro = n('erro'), canc = n('cancelado');
    const fim = !esperando && !naFila;
    box.innerHTML = `<div class="op-dp-and ${fim ? 'fim' : ''}">
        <span><b>${fim ? '✔ Último disparo concluído' : '⏳ Disparo em andamento'}</b> · ${new Date(u.quando).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })} · “${esc(u.texto)}${u.texto.length >= 80 ? '…' : ''}”</span>
        <span>✅ ${env} enviada(s)${naFila ? ` · 📤 ${naFila} saindo` : ''}${esperando ? ` · ⏳ ${esperando} esperando (até ${s.agendado.ate})` : ''}${erro ? ` · <b class="erro">⚠️ ${erro} com erro</b>` : ''}${canc ? ` · ✖ ${canc} cancelada(s)` : ''}</span>
        ${esperando ? '<button type="button" class="btn btn-sec" id="dpCancelar">✖ Cancelar as que faltam</button>' : ''}
    </div>`;
    if (fim && dp.timer) { clearInterval(dp.timer); dp.timer = null; }
}
function acompanharDisparo() {
    clearInterval(dp.timer);
    dp.timer = dp.ultimo?.ids?.length ? setInterval(desenharAndamento, 10000) : null;
}
async function cancelarDisparo() {
    if (!confirm('Cancelar as mensagens deste disparo que ainda não saíram?')) return;
    try { const d = await postar('/api/disparos/cancelar', { ids: dp.ultimo.ids }); alert(`${d.canceladas} mensagem(ns) cancelada(s).`); } catch (e) { alert('Erro: ' + e.message); }
    desenharAndamento();
}
function ligarDisparos() {
    $('blocoDisparos').addEventListener('click', (ev) => { ev.preventDefault(); abrirDisparos(); });
    const m = $('modalDisp');
    m.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-fechar]')) { fecharDisparos(); return; }
        if (ev.target.closest('#dpEnviar')) { enviarDisparo(); return; }
        if (ev.target.closest('#dpCancelar')) { cancelarDisparo(); return; }
        if (ev.target.closest('#dpEscolherImg')) { $('dpArquivo').click(); return; }
        if (ev.target.closest('#dpTirarImg')) { tirarImagemDp(); desenharImagemDp(); previaDp(); return; }
        if (ev.target.closest('#dpMarcarTodos')) { gruposFiltrados().forEach((g) => dp.marcados.add(g.id)); desenharListaDp(); previaDp(); return; }
        if (ev.target.closest('#dpDesmarcar')) { dp.marcados.clear(); desenharListaDp(); previaDp(); return; }
        const tr = ev.target.closest('tr[data-dp-id]');
        if (tr) {
            const id = tr.dataset.dpId;
            if (dp.marcados.has(id)) dp.marcados.delete(id); else dp.marcados.add(id);
            tr.classList.toggle('op-dp-marcado', dp.marcados.has(id));
            tr.querySelector('input').checked = dp.marcados.has(id);
            contarDp(); previaDp();
        }
    });
    m.addEventListener('change', (ev) => {
        if (ev.target.id === 'dpSoAut') {
            localStorage.setItem('op.dpSoAut', ev.target.checked ? 'sim' : 'nao');
            // desligou o filtro? os marcados sem autorizado continuam; ligou? tira os que saíram da lista
            if (ev.target.checked) dp.grupos.filter((g) => !g.autorizados).forEach((g) => dp.marcados.delete(g.id));
            desenharListaDp(); previaDp(); return;
        }
        if (['dpLocal', 'dpTipo', 'dpPlano'].includes(ev.target.id)) desenharListaDp();
        if (ev.target.id === 'dpArquivo') {
            const f = ev.target.files?.[0]; ev.target.value = '';
            if (!f) return;
            if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
                if (f.size > DP_PDF_MAX) { alert(`PDF grande demais: ${kbDp(f.size)} (máximo 10 MB).`); return; }
                tirarImagemDp(); dp.imagem = { pdf: true, blob: f, url: '', nome: f.name }; desenharImagemDp(); previaDp(); return;
            }
            if (!/^image\/(jpeg|png|webp)$/.test(f.type)) { alert('Use uma imagem JPG, PNG ou WEBP, ou um PDF.'); return; }
            if (f.size > 25 * 1024 * 1024) { alert('Imagem grande demais (máximo 25 MB).'); return; }
            reduzirImagemDp(f).then((i) => { tirarImagemDp(); dp.imagem = i; desenharImagemDp(); previaDp(); })
                .catch((e) => alert('Não foi possível usar a imagem: ' + e.message));
        }
    });
    m.addEventListener('input', (ev) => { if (ev.target.id === 'dpBusca') desenharListaDp(); else if (ev.target.id === 'dpTexto') previaDp(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !m.hidden) fecharDisparos(); });
    if (location.hash === '#disparos') abrirDisparos();
}

// ---------- 📦 Estoque — V.2612031100
// Mostra a tela /estoque.html no modo embutido (?embed=op). O que aparece depende do acesso (op.estoque e op.estoque.ajuste).
function abrirEstoque() {
    ['modalCliente', 'modalComandas', 'modalCaixa', 'modalEmb', 'modalOS', 'modalSaidas', 'modalMens'].forEach((m) => { if ($(m)) $(m).hidden = true; });
    $('modalEstoque').hidden = false;
    if (!/estoque\.html/.test($('esQuadro').src)) $('esQuadro').src = '/estoque.html?embed=op';   // mantém a contagem que está sendo digitada
}
const fecharEstoque = () => { $('modalEstoque').hidden = true; cmd.prods = null; };   // o estoque pode ter mudado: a lista de produtos da comanda recarrega
function ligarJanelaEstoque() {
    $('blocoEstoque').addEventListener('click', (ev) => { ev.preventDefault(); abrirEstoque(); });
    $('modalEstoque').addEventListener('click', (ev) => { if (ev.target.closest('[data-fechar]')) fecharEstoque(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('modalEstoque').hidden) fecharEstoque(); });
    if (location.hash === '#estoque') abrirEstoque();
}

// ============================================================
// ⛽ ABASTECIMENTO — V.2612011800
// Abre a OS (fica ABERTA), dá saída no combustível e lança "Abastecimento <tipo>" na comanda
// de quem usou a embarcação. Sem Asaas. A OS aberta aparece no cartão da saída.
// ============================================================
const ab = { pb: null, ficha: null, precos: null, origem: null };
const brl = (v) => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const numBR = (t) => { const s = String(t ?? '').trim(); return s === '' ? NaN : Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s); };

// Envio pelo robô (V.2612011900): opção sempre marcada + grupo da embarcação (sugerido pela cota)
function grupoPorCota(grupos, cota) {
    const c = String(cota || '').trim().toUpperCase();
    if (c) { const g = grupos.find((x) => String(x.cota || '').trim().toUpperCase() === c); if (g) return g.id; }
    if (grupos.length === 1) return grupos[0].id;
    const geral = grupos.find((x) => !String(x.cota || '').trim());
    return geral ? geral.id : '';
}
function linhaWpp(prefixo, grupos, sugerido, desab = false) {
    const opcoes = grupos.length
        ? `<option value="">— escolha o grupo —</option>${grupos.map((g) => `<option value="${esc(g.id)}" ${g.id === sugerido ? 'selected' : ''}>${esc(g.nome || 'grupo')}${g.cota ? ' · cota ' + esc(g.cota) : ''}</option>`).join('')}`
        : '<option value="">— embarcação sem grupo de WhatsApp —</option>';
    return `<div class="op-wpp-envio">
        <label class="op-ed-check"><input type="checkbox" id="${prefixo}Wpp" ${grupos.length ? 'checked' : ''} ${desab || !grupos.length ? 'disabled' : ''}> 📲 Enviar a mensagem no grupo do WhatsApp</label>
        <select class="campo" id="${prefixo}Grupo" ${desab || !grupos.length ? 'disabled' : ''}>${opcoes}</select></div>`;
}
function pedidoWpp(prefixo) {
    const marcado = !!$(prefixo + 'Wpp')?.checked;
    const grupo = $(prefixo + 'Grupo')?.value || '';
    const nome = $(prefixo + 'Grupo')?.selectedOptions[0]?.textContent || '';
    return { enviar_wpp: marcado, grupo_id: marcado ? grupo : '', nome, falta: marcado && !grupo };
}

async function abrirAbastecimento(pb = null, origem = null, modo = 'abast') {
    ['modalCliente', 'modalComandas', 'modalCaixa', 'modalEmb'].forEach((m) => { $(m).hidden = true; });
    $('modalOS').hidden = false;
    osEst.seq++;   // descarta uma busca da lista que ainda esteja chegando
    ab.origem = origem; ab.pb = null; ab.ficha = null; ab.modo = modo; ab.completar = false;
    const novaOS = modo === 'os';
    $('osFiltros').hidden = true;
    msgOS('');
    try { const d = await buscar('/api/os/combustiveis'); ab.precos = d.combustiveis; osEst.gravacao = d.gravacao; osEst.podeEditar = d.pode_editar; }
    catch (e) { msgOS('❌ ' + esc(e.message), true); return; }
    $('osCorpo').innerHTML = `
        <div class="op-ed-botoes op-os-topo"><button type="button" class="btn btn-sec" id="abVoltar">↩ Voltar</button></div>
        <div class="op-os-fechar op-ab">
            <div class="op-cmd-pt">${novaOS ? '📝 Nova OS · registro (sem cobrança)' : '⛽ Novo abastecimento'}</div>
            ${!osEst.gravacao ? '<div class="op-ed-aviso">🔒 Gravação de OS desligada nesta cópia (OS_LIBERAR_GRAVACAO). Nada será gravado.</div>' : ''}
            <div class="op-cmd-form">
                <label class="op-ed-campo"><small>Embarcação (número)</small><input class="campo" id="abPb" inputmode="numeric" maxlength="6" placeholder="ex.: 605"></label>
                <label class="op-ed-campo op-ab-largo"><small>${novaOS ? 'Cliente (proprietário ou autorizado)' : 'Quem usou / vai pagar na comanda'}</small><select class="campo" id="abPessoa" disabled><option>— informe a embarcação —</option></select></label>
            </div>
            <div id="abEmb" class="op-cli-msg"></div>
            ${novaOS ? `
            <label class="op-ed-campo"><small>Serviço / o que foi feito (obrigatório)</small>
                <textarea class="campo" id="abDesc" rows="3" maxlength="1500" placeholder="ex.: Lavagem completa e limpeza do estofado"></textarea></label>
            <label class="op-ed-check op-ab-aberta"><input type="checkbox" id="abAberta"> Deixar a OS aberta <small>(desmarcado = só registro, a OS já nasce fechada)</small></label>` : `
            <div class="op-cmd-form">
                <label class="op-ed-campo"><small>Combustível</small><select class="campo" id="abTipo">
                    ${ab.precos.map((c) => `<option value="${esc(c.tipo)}" data-preco="${c.preco}" ${/^gasolina$/i.test(c.tipo) ? 'selected' : ''}>${esc(c.tipo)} · ${brl(c.preco)}/L</option>`).join('')}</select></label>
                <label class="op-ed-campo"><small>Litros</small><input class="campo" id="abLitros" inputmode="decimal" maxlength="8" placeholder="ex.: 20"></label>
                <label class="op-ed-campo"><small>ou valor em R$</small><input class="campo" id="abValor" inputmode="decimal" maxlength="10" placeholder="ex.: 150,00"></label>
                <div class="op-ed-campo"><small>ou</small><button type="button" class="btn btn-sec op-ab-completar" id="abCompletar" aria-pressed="false" title="Não sabe quantos litros: a OS fica aberta e, ao concluir, os litros abastecidos vão para a comanda">⛽ Completar tanque</button></div>
            </div>
            <label class="op-ed-campo"><small>Observação (opcional)</small><input class="campo" id="abObs" maxlength="300" placeholder="ex.: completar tanque antes da saída das 14h"></label>`}
            <div id="abWppLinha">${linhaWpp('ab', [], '', true)}</div>
            <div id="abResumo" class="op-cmd-resumo"></div>
            <div class="op-ed-botoes"><button type="button" class="btn btn-pri" id="abGravar" disabled>${novaOS ? '📝 Gravar OS' : '⛽ Registrar abastecimento'}</button></div>
        </div>`;
    if (pb) { $('abPb').value = pb; await carregarEmbAbast(); } else $('abPb').focus();
}

async function carregarEmbAbast() {
    const pb = Number($('abPb').value.trim());
    ab.pb = null; ab.ficha = null; ab.grupos = [];
    $('abWppLinha').innerHTML = linhaWpp('ab', [], '', true);
    $('abPessoa').disabled = true;
    $('abPessoa').innerHTML = '<option>— informe a embarcação —</option>';
    if (!Number.isInteger(pb) || pb <= 0) { $('abEmb').textContent = ''; resumoAbast(); return; }
    $('abEmb').textContent = 'Buscando a embarcação…';
    try {
        const d = await buscar('/api/embarcacoes/ficha/' + pb);
        if (Number($('abPb').value.trim()) !== pb) return;   // digitou outro número no meio
        ab.pb = pb; ab.ficha = d;
        const e = d.embarcacao;
        // pessoas: autorizados ativos (com cota) + proprietário; padrão = quem tem saída agora/hoje
        // V.2612101000: conta também quem VOLTOU hoje (abastece logo depois do retorno: caso da OS 48037, 08/12) e,
        // em embarcação de cotas sem saída no dia, não marca o proprietário: obriga a escolher quem usou.
        const pessoas = [];
        (d.autorizados || []).forEach((a) => { if (a.cod && !pessoas.some((p) => p.cod === a.cod)) pessoas.push({ cod: a.cod, nome: a.nome, cota: a.cota || '', extra: a.cota ? 'cota ' + a.cota : 'autorizado' }); });
        if (e.dono_cod && !pessoas.some((p) => p.cod === e.dono_cod)) pessoas.unshift({ cod: e.dono_cod, nome: e.dono, extra: 'proprietário' });
        else if (e.dono_cod) pessoas.find((p) => p.cod === e.dono_cod).extra += ' · proprietário';
        const hoje = hojeISO();
        const voltouHoje = (d.ultimas || []).find((s) => s.situacao === 'voltou' && String(s.retorno || s.saida || '').slice(0, 10) === hoje);
        const saidaHoje = (d.na_agua || [])[0] || voltouHoje || (d.agendadas || []).find((s) => String(s.agendamento || '').slice(0, 10) === hoje);
        const deCotas = pessoas.some((p) => p.cota);
        const padrao = saidaHoje?.cod && pessoas.some((p) => p.cod === saidaHoje.cod) ? saidaHoje.cod : deCotas ? null : (pessoas[0]?.cod ?? null);
        const rotSaida = saidaHoje === voltouHoje ? ' · voltou hoje' : saidaHoje?.saida ? ' · na água' : ' · saída de hoje';
        $('abPessoa').innerHTML = pessoas.length ? (padrao === null ? '<option value="" selected>— escolha quem usou —</option>' : '')
            + pessoas.map((p) => `<option value="${p.cod}" data-cota="${esc(p.cota || '')}" ${p.cod === padrao ? 'selected' : ''}>${esc(p.nome || '')} (${esc(p.extra)})${saidaHoje?.cod === p.cod ? rotSaida : ''}</option>`).join('')
            : '<option value="">— embarcação sem proprietário nem autorizados —</option>';
        $('abPessoa').disabled = !pessoas.length;
        try { ab.grupos = (await buscar('/api/os/grupos/' + pb)).grupos; } catch { ab.grupos = []; }
        $('abWppLinha').innerHTML = linhaWpp('ab', ab.grupos, grupoPorCota(ab.grupos, $('abPessoa').selectedOptions[0]?.dataset.cota));
        $('abEmb').innerHTML = `🚤 <b>${e.pb} ${esc(e.nome_exib || e.nome || 'sem nome')}</b> · ${esc([e.tipo, e.marca, e.modelo].filter(Boolean).join(' · '))}${e.plano === 'Cancelado' ? ' · <b class="op-os-canc">plano cancelado</b>' : ''}${saidaHoje ? ` · ⚓ ${saidaHoje.saida ? 'na água' : 'saída hoje às ' + String(saidaHoje.agendamento).slice(11, 16)}` : ''}`;
    } catch (err) { $('abEmb').innerHTML = `<span class="erro">❌ ${esc(err.message)}</span>`; }
    resumoAbast();
}

function calculoAbast() {
    if (!$('abTipo')) return { campo: null };
    const opt = $('abTipo').selectedOptions[0];
    const preco = Number(opt?.dataset.preco || 0);
    if (ab.completar) return { tipo: opt?.value, preco, litros: NaN, total: NaN, campo: 'completar' };   // V.2612091900
    const l = numBR($('abLitros').value), v = numBR($('abValor').value);
    let litros = NaN, total = NaN, campo = null;
    if (!Number.isNaN(l)) { litros = l; total = Math.round(l * preco * 100) / 100; campo = 'litros'; }
    else if (!Number.isNaN(v) && preco > 0) { total = v; litros = Math.round((v / preco) * 100) / 100; campo = 'valor'; }
    return { tipo: opt?.value, preco, litros, total, campo, bruto: campo === 'litros' ? l : v };
}
function resumoNovaOS() {
    const pessoa = $('abPessoa').selectedOptions[0];
    const w = pedidoWpp('ab');
    const desc = ($('abDesc')?.value || '').trim();
    const aberta = !!$('abAberta')?.checked;
    const ok = ab.pb && pessoa?.value && desc.replace(/\s/g, '').length >= 5 && !w.falta;
    $('abResumo').innerHTML = !ab.pb ? 'Informe a embarcação.' : desc.replace(/\s/g, '').length < 5 ? 'Descreva o serviço (pelo menos 5 letras).'
        : `OS ${aberta ? '<b>aberta</b> (fica pendente na lista de OS)' : '<b>só registro</b> (já nasce fechada)'}.${w.falta ? ' <span class="erro">Escolha o grupo do WhatsApp ou desmarque o envio.</span>' : w.enviar_wpp ? ' 📲 A mensagem vai para o grupo.' : ''}`;
    $('abGravar').disabled = !ok;
}
async function gravarNovaOS() {
    const pessoa = $('abPessoa').selectedOptions[0];
    const desc = ($('abDesc')?.value || '').trim();
    if (!ab.pb || !pessoa?.value || desc.replace(/\s/g, '').length < 5) { resumoNovaOS(); return; }
    const w = pedidoWpp('ab');
    if (w.falta) { resumoNovaOS(); return; }
    const aberta = !!$('abAberta')?.checked;
    const e = ab.ficha.embarcacao;
    if (!window.confirm(`Gravar a OS?\n\nEmbarcação: ${e.pb} ${e.nome || ''}\nCliente: ${pessoa.textContent}\nServiço: ${desc}\nSituação: ${aberta ? 'ABERTA' : 'só registro (fechada)'}\nWhatsApp: ${w.enviar_wpp ? 'enviar no grupo ' + w.nome : 'NÃO enviar'}`)) return;
    const btn = $('abGravar'); btn.disabled = true; btn.textContent = 'Gravando…';
    try {
        const r = await fetch('/api/os/nova', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pb: ab.pb, cliente: Number(pessoa.value), descricao: desc, deixar_aberta: aberta, enviar_wpp: w.enviar_wpp, grupo_id: w.grupo_id }) });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
        osEst.origem = ab.origem;
        await carregarOS(d.os);
        const copiou = !d.wpp_enviado && d.mensagem ? await copiarTexto(d.mensagem) : false;
        msgOS(`✅ OS ${d.os} gravada (${d.aberta ? 'aberta' : 'registro, já fechada'}).` +
              (d.wpp_enviado ? ' 📲 Mensagem na fila do robô: chega no grupo em instantes.' : copiou ? ' 📋 Mensagem do WhatsApp copiada.' : ''));
        osEst.lista = [];
        buscar('/api/os?situacao=abertas&tipo=manual').then((x) => atualizarBadgeOS(x.abertas)).catch(() => {});
    } catch (err) {
        $('abResumo').innerHTML = `<span class="erro">❌ ${esc(err.message)}</span>`;
        btn.disabled = false; btn.textContent = '📝 Gravar OS';
    }
}

function resumoAbast() {
    if (ab.modo === 'os') { resumoNovaOS(); return; }
    const c = calculoAbast();
    const pessoa = $('abPessoa').selectedOptions[0];
    const w = pedidoWpp('ab');
    const ok = ab.pb && pessoa?.value && c.campo && (c.campo === 'completar' || (c.litros > 0 && c.total > 0)) && !w.falta;
    $('abResumo').innerHTML = ab.pb && !pessoa?.value ? '<span class="erro">Escolha quem usou a embarcação (vai pagar na comanda).</span>'
        : !c.campo ? 'Informe os litros ou o valor, ou use ⛽ Completar tanque.'
        : c.campo === 'completar' ? `<b>⛽ Completar tanque</b> de ${esc(c.tipo)} (${brl(c.preco)}/L). A OS fica <b>aberta</b> no painel de saídas; ao concluir, informe os litros abastecidos: o valor entra na comanda${pessoa?.value ? ` de <b>${esc(pessoa.textContent.replace(/\s*\(.*$/, ''))}</b>` : ''} e a OS fecha.${w.falta ? ' <span class="erro">Escolha o grupo do WhatsApp ou desmarque o envio.</span>' : w.enviar_wpp ? ' 📲 A mensagem vai para o grupo.' : ''}`
        : !(c.litros > 0) ? '<span class="erro">Quantidade inválida.</span>'
        : `<b>${fmtQtd(c.litros)} L</b> de ${esc(c.tipo)} × ${brl(c.preco)} = <b>${brl(c.total)}</b>${pessoa?.value ? ` → comanda de <b>${esc(pessoa.textContent.replace(/\s*\(.*$/, ''))}</b>` : ''}. A OS fica <b>aberta</b> e aparece no painel de saídas.${w.falta ? ' <span class="erro">Escolha o grupo do WhatsApp ou desmarque o envio.</span>' : w.enviar_wpp ? ' 📲 A mensagem vai para o grupo.' : ''}`;
    $('abGravar').disabled = !ok;
}

async function gravarAbastecimento() {
    if (ab.modo === 'os') { gravarNovaOS(); return; }
    const c = calculoAbast();
    const pessoa = $('abPessoa').selectedOptions[0];
    if (!ab.pb || !pessoa?.value || (c.campo !== 'completar' && !(c.litros > 0))) return;
    const e = ab.ficha.embarcacao;
    const w = pedidoWpp('ab');
    if (w.falta) { resumoAbast(); return; }
    if (c.campo === 'completar' && !window.confirm(`Pedir COMPLETAR TANQUE?

Embarcação: ${e.pb} ${e.nome || ''}
Combustível: ${c.tipo} (${brl(c.preco)}/L)
Comanda de: ${pessoa.textContent}
WhatsApp: ${w.enviar_wpp ? 'enviar no grupo ' + w.nome : 'NÃO enviar'}

A OS fica aberta. Os litros e o valor na comanda entram na conclusão.`)) return;
    if (c.campo !== 'completar' && !window.confirm(`Registrar abastecimento?\n\nEmbarcação: ${e.pb} ${e.nome || ''}\n${fmtQtd(c.litros)} L de ${c.tipo} = ${brl(c.total)}\nComanda de: ${pessoa.textContent}\nWhatsApp: ${w.enviar_wpp ? 'enviar no grupo ' + w.nome : 'NÃO enviar'}\n\nA OS fica aberta. Grava no banco.`)) return;
    const btn = $('abGravar'); btn.disabled = true; btn.textContent = 'Registrando…';
    const corpo = { pb: ab.pb, cliente: Number(pessoa.value), tipo: c.tipo, obs: $('abObs').value.trim(), enviar_wpp: w.enviar_wpp, grupo_id: w.grupo_id };
    if (c.campo === 'completar') corpo.completar = true; else corpo[c.campo] = String(c.bruto);
    try {
        const r = await fetch('/api/os/abastecimento', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
        osEst.origem = ab.origem;
        await carregarOS(d.os);
        const copiou = d.mensagem ? await copiarTexto(d.mensagem) : false;
        msgOS((d.completar ? `✅ OS ${d.os} aberta · ⛽ completar tanque de ${esc(d.tipo)}: os litros e o valor entram na comanda ao concluir (painel de saídas).`
            : `✅ OS ${d.os} aberta · ${fmtQtd(d.litros)} L de ${esc(d.tipo)} = ${brl(d.total)} lançado na comanda ${d.comanda}${d.comanda_nova ? ' (nova)' : ''}.`) +
              (d.wpp_enviado ? ' 📲 Mensagem na fila do robô: chega no grupo em instantes.' : copiou ? ' 📋 Mensagem do WhatsApp copiada: é só colar no grupo.' : ' Use "📋 Copiar mensagem" abaixo para o WhatsApp.'));
        if (copiou && $('osWppMsg')) $('osWppMsg').textContent = '✅ Copiada';
        osEst.lista = [];
        buscar('/api/os?situacao=abertas&tipo=manual').then((x) => atualizarBadgeOS(x.abertas)).catch(() => {});
    } catch (err) {
        $('abResumo').innerHTML = `<span class="erro">❌ ${esc(err.message)}</span>`;
        btn.disabled = false; btn.textContent = '⛽ Registrar abastecimento';
    }
}

function ligarAbastecimento() {
    $('osCorpo').addEventListener('click', (ev) => {
        if (ev.target.closest('#osNovoAbast')) { abrirAbastecimento(); return; }
        if (ev.target.closest('#osNovaOS')) { abrirAbastecimento(null, null, 'os'); return; }
        if (ev.target.closest('#abGravar')) { gravarAbastecimento(); return; }
        if (ev.target.closest('#abCompletar')) {   // V.2612091900: liga/desliga o "completar tanque" (litros e valor ficam de lado)
            ab.completar = !ab.completar;
            $('abCompletar').setAttribute('aria-pressed', String(ab.completar));
            $('abCompletar').classList.toggle('ativo', ab.completar);
            $('abLitros').disabled = ab.completar; $('abValor').disabled = ab.completar;
            if (ab.completar) { $('abLitros').value = ''; $('abValor').value = ''; }
            resumoAbast(); return;
        }
        if (ev.target.closest('#abVoltar')) {
            const o = ab.origem; ab.origem = null;
            if (o?.tipo === 'emb') { fecharOS(); abrirEmbarcacoes(o.pb); } else if (osEst.lista.length) desenharListaOS(); else listarOS();
        }
    });
    let t = null;
    $('osCorpo').addEventListener('input', (ev) => {
        if (ev.target.id === 'abPb') { clearTimeout(t); t = setTimeout(carregarEmbAbast, 400); }
        if (ev.target.id === 'abLitros' && ev.target.value.trim()) $('abValor').value = '';
        if (ev.target.id === 'abValor' && ev.target.value.trim()) $('abLitros').value = '';
        if (['abLitros', 'abValor', 'abDesc'].includes(ev.target.id)) resumoAbast();
    });
    $('osCorpo').addEventListener('change', (ev) => {
        if (ev.target.id === 'abPessoa' && ab.grupos?.length && $('abGrupo')) $('abGrupo').value = grupoPorCota(ab.grupos, ev.target.selectedOptions[0]?.dataset.cota);
        // V.2612101000: escolheu o grupo de uma cota -> a pessoa passa a ser o autorizado dessa cota (se a marcada for de outra)
        if (ev.target.id === 'abGrupo' && ab.grupos?.length) {
            const cota = String(ab.grupos.find((g) => g.id === ev.target.value)?.cota || '').trim().toUpperCase();
            const sel = $('abPessoa').selectedOptions[0];
            if (cota && String(sel?.dataset.cota || '').trim().toUpperCase() !== cota) {
                const op = [...$('abPessoa').options].find((o) => String(o.dataset.cota || '').trim().toUpperCase() === cota);
                if (op) op.selected = true;
            }
        }
        if (ev.target.id === 'abWpp' && $('abGrupo')) $('abGrupo').disabled = !ev.target.checked;
        if (['abTipo', 'abPessoa', 'abWpp', 'abGrupo', 'abAberta'].includes(ev.target.id)) resumoAbast();
        if (ev.target.id === 'osWpp' && $('osGrupo')) $('osGrupo').disabled = !ev.target.checked;
    });
    $('osCorpo').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && ev.target.id === 'abPb') { ev.preventDefault(); clearTimeout(t); carregarEmbAbast(); } });
    // botão na ficha da embarcação
    $('embCorpo').addEventListener('click', (ev) => {
        const novaOS = !!ev.target.closest('#embNovaOS');
        if (!novaOS && !ev.target.closest('#embAbastecer')) return;
        const pb = emb.ficha?.embarcacao?.pb;
        fecharEmbarcacoes(); abrirAbastecimento(pb, { tipo: 'emb', pb }, novaOS ? 'os' : 'abast');
    });
}

// ============================================================
// 🛒 PDV — VENDA RÁPIDA DE BALCÃO — V.2612012300
// Comanda do dia do CLIENTE GENERICO CTG: cada venda grava itens + pagamento na hora (e no caixa).
// ============================================================
const pdv = { dados: null, prods: null, carrinho: [], forma: 'Cartao_Debito', busca: [] };
const FORMAS_PDV = [['Cartao_Debito', '💳 Débito'], ['Cartao_Credito', '💳 Crédito'], ['Pix_Maquina', '📲 Pix maquininha'], ['RS_Especie', '💵 Espécie'], ['RS_Deposito', '🏦 Pix na conta']];
const ehValorPdv = (p) => Math.abs(Number(p.preco)) === 1;

function abrirPDV() {
    ['modalCliente', 'modalComandas', 'modalCaixa', 'modalEmb', 'modalOS'].forEach((m) => { if ($(m)) $(m).hidden = true; });
    $('modalPDV').hidden = false;
    carregarPDV();
    setTimeout(() => $('pdvBusca')?.focus(), 50);
}
const fecharPDV = () => { $('modalPDV').hidden = true; carregarNumeros(); };

async function carregarPDV() {
    try {
        const [d, p] = await Promise.all([buscar('/api/comandas/pdv'), pdv.prods ? null : buscar('/api/comandas/produtos')]);
        pdv.dados = d;
        if (p) pdv.prods = p.produtos.filter((x) => !x.inativo);
        desenharPDV();
    } catch (e) { $('pdvCorpo').innerHTML = `<div class="op-cli-msg erro">❌ ${esc(e.message)}</div>`; }
}

function addPDV(codigo, quant = 1) {
    const p = pdv.prods.find((x) => x.codigo === codigo) || pdv.dados.mais_vendidos.find((x) => x.codigo === codigo);
    if (!p) return;
    if (ehValorPdv(p)) {
        const v = window.prompt(`${p.descricao}\nProduto "por valor": informe o valor em R$`, '');
        const n = Number(String(v || '').replace(/\./g, '').replace(',', '.'));
        if (!(n > 0)) return;
        pdv.carrinho.push({ codigo, descricao: p.descricao, unit: Number(p.preco), quant: Math.round(n * 100) / 100, valor: true });
    } else {
        const ja = pdv.carrinho.find((x) => x.codigo === codigo && !x.valor);
        if (ja) ja.quant += quant; else pdv.carrinho.push({ codigo, descricao: p.descricao, unit: Number(p.preco), quant });
    }
    desenharCarrinho();
}
const totalPDV = () => Math.round(pdv.carrinho.reduce((s, i) => s + Math.round(i.unit * i.quant * 100) / 100, 0) * 100) / 100;

function desenharPDV() {
    const d = pdv.dados;
    const aviso = d.caixa_fechado ? '<div class="op-ed-aviso">🔒 O caixa de hoje já foi fechado: não dá para vender. Peça a um administrador para reabrir o caixa.</div>' : '';
    const antigas = d.antigas.length ? `<div class="op-ed-aviso">⚠️ Há comanda(s) do ${esc(d.cliente.nome)} de dias anteriores ainda abertas: ${d.antigas.map((a) => `nº ${a.comanda} (${fmtData(String(a.dia).slice(0, 10))}, saldo ${fmtBRL(a.saldo)})`).join(', ')}. Feche pela janela Comandas.</div>` : '';
    $('pdvInfo').textContent = d.comanda ? `Comanda do dia nº ${d.comanda} · ${d.cliente.nome}` : `${d.cliente.nome} · a comanda do dia é criada na primeira venda`;
    $('pdvCorpo').innerHTML = `${aviso}${antigas}
        <div class="op-pdv-grade">
            <div class="op-pdv-esq">
                <input type="search" id="pdvBusca" class="campo" autocomplete="off" placeholder="🔎 Buscar produto (nome ou código) e Enter para adicionar">
                <div id="pdvResultados" class="op-pdv-botoes op-pdv-res"></div>
                <div class="op-cli-sec">⭐ Mais vendidos no balcão</div>
                <div class="op-pdv-botoes">${d.mais_vendidos.map((p) => `<button type="button" class="op-pdv-prod" data-pdv-add="${p.codigo}"><b>${esc(p.descricao)}</b><span>${fmtBRL(p.preco)}</span></button>`).join('') || '<div class="op-cli-msg">Sem histórico de vendas.</div>'}</div>
            </div>
            <div class="op-pdv-dir">
                <div class="op-cli-sec">🧺 Venda atual</div>
                <div id="pdvCarrinho"></div>
                <div class="op-pdv-formas">${FORMAS_PDV.map(([k, r]) => `<button type="button" class="op-pdv-forma ${pdv.forma === k ? 'ativa' : ''}" data-pdv-forma="${k}">${r}</button>`).join('')}</div>
                <div id="pdvTroco" class="op-pdv-troco" ${pdv.forma === 'RS_Especie' ? '' : 'hidden'}>
                    <label>Recebido R$ <input class="campo" id="pdvRecebido" inputmode="decimal" maxlength="10"></label> <span id="pdvTrocoTxt"></span></div>
                <div id="pdvMsg" class="op-cmd-resumo"></div>
                <button type="button" class="btn btn-pri op-pdv-fim" id="pdvFinalizar" ${d.caixa_fechado ? 'disabled' : ''}>✔ Finalizar venda</button>
            </div>
        </div>
        <div id="pdvVendas"></div>`;
    desenharCarrinho();
    desenharVendasPDV();
}

function desenharCarrinho() {
    const c = pdv.carrinho;
    $('pdvCarrinho').innerHTML = c.length ? `<div class="op-cc-tabela op-pdv-cart"><table><tbody>${c.map((i, n) => `<tr>
            <td>${esc(i.descricao)}</td>
            <td class="op-pdv-qtd">${i.valor ? '' : `<button type="button" class="btn-mini" data-pdv-menos="${n}">−</button>`}<b>${i.valor ? fmtBRL(i.quant) : fmtQtd(i.quant)}</b>${i.valor ? '' : `<button type="button" class="btn-mini" data-pdv-mais="${n}">+</button>`}</td>
            <td class="num">${fmtBRL(Math.round(i.unit * i.quant * 100) / 100)}</td>
            <td><button type="button" class="btn-mini btn-perigo" data-pdv-tirar="${n}" title="Tirar">×</button></td></tr>`).join('')}</tbody></table></div>`
        : '<div class="op-cli-msg">Clique nos produtos para adicionar.</div>';
    const t = totalPDV();
    $('pdvFinalizar').textContent = c.length ? `✔ Finalizar venda · ${fmtBRL(t)}` : '✔ Finalizar venda';
    $('pdvFinalizar').disabled = !c.length || pdv.dados.caixa_fechado;
    atualizarTroco();
}
function atualizarTroco() {
    if (!$('pdvTroco')) return;
    $('pdvTroco').hidden = pdv.forma !== 'RS_Especie';
    const rec = Number(String($('pdvRecebido')?.value || '').replace(/\./g, '').replace(',', '.'));
    const t = totalPDV();
    $('pdvTrocoTxt').innerHTML = rec > 0 && t > 0 ? (rec >= t ? `Troco: <b>${fmtBRL(Math.round((rec - t) * 100) / 100)}</b>` : '<span class="erro">Recebido menor que o total</span>') : '';
}

function desenharVendasPDV() {
    const linhas = pdv.dados.linhas;
    if (!linhas.length) { $('pdvVendas').innerHTML = ''; return; }
    const vendas = [];
    for (const l of linhas) {
        const k = /^PDV venda \d+/.test(l.obs || '') ? l.obs : 'h' + l.quando;
        let v = vendas.find((x) => x.k === k);
        if (!v) { v = { k, quando: l.quando, itens: [], forma: null, pago: 0, total: 0 }; vendas.push(v); }
        if (l.produto === 2 || l.forma) { v.forma = l.forma; v.pago += -l.total; } else { v.itens.push(l); v.total += l.total; }
    }
    const porForma = {};
    vendas.forEach((v) => { if (v.forma) porForma[v.forma] = (porForma[v.forma] || 0) + v.pago; });
    const saldo = Math.round(linhas.reduce((s, l) => s + l.total, 0) * 100) / 100;
    const total = vendas.reduce((s, v) => s + v.total, 0);
    $('pdvVendas').innerHTML = `
        <div class="op-cmd-sec-linha"><div class="op-cli-sec">🧾 Vendas de hoje <span class="op-cli-so-ver">${vendas.length} venda(s) · ${fmtBRL(total)}</span></div>
            <button type="button" class="btn btn-sec" id="pdvFecharDia" ${Math.abs(saldo) < 0.005 ? '' : 'disabled title="Saldo diferente de zero"'}>🔒 Fechar comanda do dia</button></div>
        <div class="op-pdv-totais">${Object.entries(porForma).map(([f, v]) => `<span class="op-pdv-tot">${esc(nomeForma(f))}: <b>${fmtBRL(v)}</b></span>`).join('')}${Math.abs(saldo) >= 0.005 ? `<span class="op-pdv-tot erro">Saldo em aberto: ${fmtBRL(saldo)}</span>` : ''}</div>
        <div class="op-cc-tabela op-pdv-vendas"><table><thead><tr><th>Hora</th><th>Itens</th><th>Forma</th><th class="num">Total</th></tr></thead><tbody>
            ${vendas.slice().reverse().map((v) => `<tr><td>${String(v.quando).slice(11, 16)}</td><td>${v.itens.map((i) => `${fmtQtd(i.quant)}× ${esc(i.descricao)}`).join(', ')}</td><td>${esc(nomeForma(v.forma) || '—')}</td><td class="num">${fmtBRL(v.total)}</td></tr>`).join('')}
        </tbody></table></div>`;
}

function buscarPDV() {
    const q = semAcento($('pdvBusca').value.trim());
    if (!q) { pdv.busca = []; $('pdvResultados').innerHTML = ''; return; }
    const partes = q.split(/\s+/);
    pdv.busca = pdv.prods.filter((p) => { const t = semAcento(p.descricao) + ' ' + p.codigo; return partes.every((x) => t.includes(x)); })
        .sort((a, b) => ((b.estoque > 0) - (a.estoque > 0)) || String(a.descricao).localeCompare(String(b.descricao), 'pt-BR')).slice(0, 12);
    $('pdvResultados').innerHTML = pdv.busca.length ? pdv.busca.map((p) => `<button type="button" class="op-pdv-prod" data-pdv-add="${p.codigo}"><b>${esc(p.descricao)}</b><span>${ehValorPdv(p) ? 'por valor' : fmtBRL(p.preco)}</span></button>`).join('')
        : '<div class="op-cli-msg">Nenhum produto encontrado.</div>';
}

async function finalizarPDV() {
    if (!pdv.carrinho.length) return;
    const t = totalPDV();
    if (pdv.forma === 'RS_Especie') {
        const rec = Number(String($('pdvRecebido').value || '').replace(/\./g, '').replace(',', '.'));
        if (rec > 0 && rec < t) { $('pdvMsg').innerHTML = '<span class="erro">Recebido menor que o total.</span>'; return; }
    }
    const btn = $('pdvFinalizar'); btn.disabled = true; btn.textContent = 'Registrando…';
    try {
        const r = await fetch('/api/comandas/pdv/venda', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ itens: pdv.carrinho.map((i) => ({ produto: i.codigo, quant: i.quant })), forma: pdv.forma }) });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json().catch(() => ({}));
        if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `erro ${r.status}`);
        pdv.carrinho = [];
        await carregarPDV();
        $('pdvMsg').innerHTML = `✅ Venda ${d.venda} registrada: <b>${fmtBRL(d.total)}</b> em ${esc(nomeForma(d.forma))}${d.comanda_nova ? ` · comanda do dia nº ${d.comanda} aberta` : ''}.`;
        $('pdvBusca').focus();
    } catch (e) {
        $('pdvMsg').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`;
        btn.disabled = false; desenharCarrinho();
    }
}
async function fecharDiaPDV() {
    const d = pdv.dados;
    if (!d.comanda || !window.confirm(`Fechar a comanda do dia nº ${d.comanda}?\nAs próximas vendas abrem uma comanda nova.`)) return;
    try {
        const r = await fetch('/api/comandas/fechar-zerada', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cliente: d.cliente.codigo, comanda: d.comanda }) });
        const x = await r.json().catch(() => ({}));
        if (!r.ok || x.sucesso === false) throw new Error(x.mensagem || `erro ${r.status}`);
        await carregarPDV();
        $('pdvMsg').innerHTML = `✅ Comanda do dia nº ${d.comanda} fechada.`;
    } catch (e) { $('pdvMsg').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; }
}

function ligarPDV() {
    $('blocoPDV').addEventListener('click', (ev) => { ev.preventDefault(); abrirPDV(); });
    $('pdvCorpo').addEventListener('click', (ev) => {
        const a = ev.target.closest('[data-pdv-add]'); if (a) { addPDV(Number(a.dataset.pdvAdd)); return; }
        const f = ev.target.closest('[data-pdv-forma]');
        if (f) { pdv.forma = f.dataset.pdvForma; document.querySelectorAll('[data-pdv-forma]').forEach((b) => b.classList.toggle('ativa', b === f)); atualizarTroco(); if (pdv.forma === 'RS_Especie') $('pdvRecebido').focus(); return; }
        const m = ev.target.closest('[data-pdv-mais]'); if (m) { pdv.carrinho[Number(m.dataset.pdvMais)].quant += 1; desenharCarrinho(); return; }
        const n = ev.target.closest('[data-pdv-menos]');
        if (n) { const i = pdv.carrinho[Number(n.dataset.pdvMenos)]; i.quant -= 1; if (i.quant <= 0) pdv.carrinho.splice(Number(n.dataset.pdvMenos), 1); desenharCarrinho(); return; }
        const t = ev.target.closest('[data-pdv-tirar]'); if (t) { pdv.carrinho.splice(Number(t.dataset.pdvTirar), 1); desenharCarrinho(); return; }
        if (ev.target.closest('#pdvFinalizar')) { finalizarPDV(); return; }
        if (ev.target.closest('#pdvFecharDia')) { fecharDiaPDV(); }
    });
    $('pdvCorpo').addEventListener('input', (ev) => {
        if (ev.target.id === 'pdvBusca') buscarPDV();
        if (ev.target.id === 'pdvRecebido') atualizarTroco();
    });
    $('pdvCorpo').addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && ev.target.id === 'pdvBusca') { ev.preventDefault(); if (pdv.busca[0]) { addPDV(pdv.busca[0].codigo); ev.target.value = ''; buscarPDV(); } }
    });
    $('modalPDV').addEventListener('click', (ev) => { if (ev.target.closest('[data-fechar]')) fecharPDV(); });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('modalPDV').hidden && !pdv.carrinho.length) fecharPDV(); });
}

// ============================================================
// 💡 LISTA DE IDEIAS — V.2612020300 (só administradores, só leitura, só cópia local)
// Mostra o IDEIAS.md do Ricardo organizado: filtros por situação e busca.
// ============================================================
const ide = { dados: null, filtro: 'abertas', busca: '' };
const SIT_IDEIA = { pronta: ['🟡', 'Prontas / aguardando'], fazer: ['🔧', 'A fazer'], ideia: ['💡', 'Ideias'], adiada: ['⏸️', 'Adiadas'], feita: ['✅', 'Feitas'], outra: ['•', 'Outras'] };
const mdInline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
async function abrirIdeias(recarregar = false) {
    $('modalIdeias').hidden = false;
    if (ide.dados && !recarregar) { desenharIdeias(); return; }
    $('idCorpo').innerHTML = '<div class="op-cli-msg">Carregando a lista…</div>';
    try {
        ide.dados = await buscar('/api/ideias');
        desenharIdeias();
        $('idBusca').focus();
    } catch (e) { $('idCorpo').innerHTML = `<div class="op-cli-msg erro">❌ ${esc(e.message)}</div>`; }
}
function desenharIdeias() {
    const d = ide.dados;
    if (!d.disponivel) { $('idFiltros').innerHTML = ''; $('idCorpo').innerHTML = `<div class="op-cli-msg">${esc(d.mensagem)}</div>`; return; }
    $('idAtual').textContent = d.atualizado ? '· atualizada em ' + d.atualizado : '';
    const todos = d.secoes.flatMap((s) => s.itens);
    const conta = (f) => todos.filter((i) => (f === 'todas' ? true : f === 'abertas' ? i.situacao !== 'feita' : i.situacao === f)).length;
    const chips = [['abertas', '📋 Em aberto'], ...['pronta', 'fazer', 'ideia', 'adiada', 'feita'].map((k) => [k, SIT_IDEIA[k].join(' ')]), ['todas', 'Todas']];
    $('idFiltros').innerHTML = chips.map(([k, rot]) => `<button type="button" class="op-id-chip ${ide.filtro === k ? 'ativo' : ''}" data-id-filtro="${k}">${rot} <small>${conta(k)}</small></button>`).join('')
        + '<button type="button" class="op-id-chip" data-id-recarregar title="Ler o arquivo de novo">🔄</button>';
    const b = ide.busca.trim().toLowerCase();
    const passa = (i) => (ide.filtro === 'todas' || (ide.filtro === 'abertas' ? i.situacao !== 'feita' : i.situacao === ide.filtro))
        && (!b || [i.num, i.ideia, i.resumo, i.texto_situacao].join(' ').toLowerCase().includes(b));
    const html = d.secoes.map((s) => {
        const itens = s.itens.filter(passa);
        if (!itens.length) return '';
        return `<div class="op-cli-sec">${mdInline(s.titulo)} <span class="op-cli-so-ver">${itens.length}</span></div>
            <div class="op-id-lista">${itens.map((i) => i.situacao === 'feita'
                ? `<div class="op-id-item s-feita"><div class="op-id-cab"><span class="op-id-ideia">✅ ${mdInline(i.ideia)}</span><span class="op-id-sit">${esc(i.quando || '')}</span></div></div>`
                : `<div class="op-id-item s-${i.situacao}">
                    <div class="op-id-cab"><span class="op-id-num">${esc(i.num)}</span><span class="op-id-ideia">${mdInline(i.ideia)}</span></div>
                    <div class="op-id-resumo">${mdInline(i.resumo)}</div>
                    <div class="op-id-sit">${mdInline(i.texto_situacao)}</div></div>`).join('')}</div>`;
    }).join('');
    $('idCorpo').innerHTML = html || '<div class="op-cli-msg">Nada encontrado com esse filtro.</div>';
}
function ligarIdeias() {
    $('btnIdeias').addEventListener('click', () => abrirIdeias());
    $('idFiltros').addEventListener('click', (ev) => {
        const f = ev.target.closest('[data-id-filtro]');
        if (f) { ide.filtro = f.dataset.idFiltro; desenharIdeias(); return; }
        if (ev.target.closest('[data-id-recarregar]')) abrirIdeias(true);
    });
    $('idBusca').addEventListener('input', (ev) => { ide.busca = ev.target.value; desenharIdeias(); });
    $('modalIdeias').addEventListener('click', (ev) => { if (ev.target.closest('[data-fechar]')) $('modalIdeias').hidden = true; });
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && !$('modalIdeias').hidden) $('modalIdeias').hidden = true; });
}

// ============================================================
// 🔁 ROTINA DE VERIFICAÇÃO (gerar OS) + 📄 FOLHAS — V.2612020400 (OS etapa 4)
// Substitui o "EMITIR FOLHAS" do Access. Prévia antes de gravar; uma OS por embarcação sem OS aberta.
// ============================================================
const rot = { previa: null, folhas: null, local: 'TODOS', filtroResp: '', colabs: null, resp: (() => { try { return JSON.parse(localStorage.getItem('folhasResp2') || '{}'); } catch { return {}; } })() };
const hojeBrFolha = () => new Date().toLocaleDateString('pt-BR');
function salvarRespFolha(pb, nome) {
    if (nome) rot.resp[pb] = { nome, data: hojeBrFolha() }; else delete rot.resp[pb];
    try { localStorage.setItem('folhasResp2', JSON.stringify(rot.resp)); } catch { /* sem espaço */ }
}
function rodapeFolha(f, tela) {
    const r = rot.resp[f.pb];
    if (!tela) return `<span>DATA: ${r ? `<b>${esc(r.data)}</b>` : '____/____/______'}</span><span>RESPONSÁVEL: ${r ? `<b>${esc(r.nome)}</b>` : '________________________________'}</span>`;
    const ops = (rot.colabs || []).map((c) => `<option value="${esc(c.nome)}" ${r && r.nome === c.nome ? 'selected' : ''}>${esc(c.nome)}</option>`).join('');
    return `<span>DATA: <b data-folha-data="${f.pb}">${r ? esc(r.data) : '____/____/______'}</b></span>
        <label>RESPONSÁVEL: <select data-folha-resp="${f.pb}"><option value="">— escolher —</option>${ops}</select></label>`;
}
const voltarListaOS = () => { $('osFiltros').hidden = false; listarOS(); };
const LOCAL_TXT = { CTG: 'CTG', GRACIOSA: 'Graciosa' };
function motivosRotina(c) {
    const m = [];
    if (c.saidas.length) m.push(`⚓ saída ${c.saidas.map((s) => s.quando + (s.cota ? ' (' + esc(s.cota) + ')' : '')).join(', ')}`);
    if (c.sem_atividade) m.push(c.nunca_atividade ? '🔧 nenhuma atividade registrada' : `🔧 ${c.dias_sem_ativ} dias sem atividade (última ${c.ultima_ativ})`);
    return m.join(' · ');
}
async function abrirRotinaOS() {
    $('osFiltros').hidden = true; msgOS('');
    $('osCorpo').innerHTML = '<div class="op-cli-msg">Conferindo saídas, atividades e OS abertas…</div>';
    try { rot.previa = await buscar('/api/os/rotina/previa'); } catch (e) { $('osCorpo').innerHTML = `<div class="op-cli-msg erro">❌ ${esc(e.message)}</div>`; return; }
    const d = rot.previa, novas = d.lista.filter((c) => c.vai_abrir), ja = d.lista.filter((c) => !c.vai_abrir);
    const fonte = { rotina: 'última rotina do site', access: 'última geração de OS de saída do Access', sete_dias: 'sem registro: últimos 7 dias' }[d.ultima.fonte];
    const linha = (c) => `<tr><td><span class="r-cod">${c.pb}</span>${esc(c.nome || '')}<small>${LOCAL_TXT[c.local]}</small></td><td>${motivosRotina(c)}</td>
        <td>${c.os_abertas.length ? c.os_abertas.map((o) => `<small>OS ${o.numero} de ${esc(o.aberta)}</small>`).join('') : ''}</td></tr>`;
    $('osCorpo').innerHTML = `
        <div class="op-ed-botoes op-os-topo"><button type="button" class="btn btn-sec" id="rotVoltar">↩ Lista de OS</button><button type="button" class="btn btn-sec" id="rotFolhas">📄 Folhas</button></div>
        <div class="op-cmd-pt">🔁 Rotina de verificação · gerar OS</div>
        ${!d.gravacao ? '<div class="op-ed-aviso">🔒 Gravação de OS desligada nesta cópia (OS_LIBERAR_GRAVACAO). Nada será gravado.</div>' : ''}
        <div class="op-cli-msg">Última verificação: <b>${esc(d.ultima.texto)}</b> <small>(${fonte})</small>. Entram as embarcações de planos ativos de CTG e Graciosa que <b>saíram desde então</b> ou estão há <b>mais de ${d.dias} dias sem atividade</b>. Abre <b>uma OS por embarcação</b>, só nas que não têm nenhuma OS aberta.</div>
        <div class="op-rot-resumo"><span><b>${d.lista.length}</b> embarcações conferidas</span><span>🆕 <b>${novas.length}</b> vão ganhar OS</span><span>📂 <b>${ja.length}</b> já têm OS aberta</span></div>
        <div class="op-cli-sec">🆕 Vão ganhar OS <span class="op-cli-so-ver">${novas.length}</span></div>
        ${novas.length ? `<div class="op-cc-tabela"><table><thead><tr><th>Embarcação</th><th>Motivo</th><th></th></tr></thead><tbody>${novas.map(linha).join('')}</tbody></table></div>` : '<div class="op-cli-msg">Nenhuma embarcação precisa de OS nova agora.</div>'}
        <div class="op-ed-botoes"><span id="rotMsg" class="op-cmd-resumo"></span>
            ${d.pode_editar ? `<button type="button" class="btn btn-pri" id="rotGerar" ${novas.length && d.gravacao ? '' : 'disabled'}>🔁 Gerar ${novas.length} OS</button>` : ''}</div>
        <div class="op-cli-sec op-cmd-fech-tit" id="rotJaTit" role="button" tabindex="0"><span class="op-cmd-seta">▸</span> 📂 Já têm OS aberta (ficam de fora) <span class="op-cli-so-ver">${ja.length}</span></div>
        <div id="rotJa" hidden>${ja.length ? `<div class="op-cc-tabela"><table><thead><tr><th>Embarcação</th><th>Motivo</th><th>OS aberta</th></tr></thead><tbody>${ja.map(linha).join('')}</tbody></table></div>` : ''}</div>`;
}
async function gerarRotinaOS() {
    const novas = rot.previa.lista.filter((c) => c.vai_abrir);
    if (!window.confirm(`Gerar ${novas.length} OS agora?\n\nUma OS por embarcação, só nas que não têm OS aberta.\n\n${novas.slice(0, 15).map((c) => `• ${c.pb} ${c.nome || ''}`).join('\n')}${novas.length > 15 ? `\n… e mais ${novas.length - 15}` : ''}\n\nGrava no banco.`)) return;
    const b = $('rotGerar'); b.disabled = true; b.textContent = 'Gerando…';
    try {
        const r = await postar('/api/os/rotina', {});
        listarOS().catch(() => {});
        $('osCorpo').innerHTML = `
            <div class="op-ed-botoes op-os-topo"><button type="button" class="btn btn-sec" id="rotVoltar">↩ Lista de OS</button></div>
            <div class="op-cmd-pt">✅ Rotina concluída</div>
            <div class="op-cli-msg"><b>${r.criadas.length}</b> OS criada(s) · ${r.ja_tinham} embarcação(ões) já tinham OS aberta.</div>
            ${r.criadas.length ? `<div class="op-cc-tabela"><table><thead><tr><th class="num">OS</th><th>Embarcação</th><th>Local</th></tr></thead><tbody>
                ${r.criadas.map((c) => `<tr data-os="${c.os}"><td class="num">${c.os}</td><td><span class="r-cod">${c.pb}</span>${esc(c.nome || '')}</td><td>${LOCAL_TXT[c.local]}</td></tr>`).join('')}</tbody></table></div>` : ''}
            <div class="op-ed-botoes"><button type="button" class="btn btn-pri" id="rotFolhas">📄 Ver as folhas para imprimir</button></div>`;
    } catch (e) { b.disabled = false; b.textContent = `🔁 Gerar ${novas.length} OS`; $('rotMsg').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; }
}
// ---------- 📄 Folhas (RELAT_FOLHAS do Access): Todas / CTG / Graciosa
const htmlFolha = (f, agora, tela = false) => `<div class="op-folha">
    <div class="op-folha-cab"><span class="op-folha-pb">${f.pb}</span><b>${esc(f.nome || 'sem nome')}</b><span class="op-folha-local">${LOCAL_TXT[f.local]}</span></div>
    <div class="op-folha-dados">
        <span><small>Cliente</small>${esc(f.cliente || '')}</span><span><small>Plano</small>${esc(f.plano || '')}</span>
        <span><small>Tipo</small>${esc(f.tipo || '')}</span><span><small>Cor</small>${esc(f.cor || '')}</span>
        <span><small>Marca / modelo</small>${esc([f.marca, f.modelo].filter(Boolean).join(' / '))}</span><span><small>Motor</small>${esc(f.motor || '')}</span>
        <span><small>Inscrição</small>${esc(f.inscricao || '')}</span></div>
    ${f.os.length ? `<div class="op-folha-sec">OS abertas</div><ul class="op-folha-os">${f.os.map((o) => `<li><b>${o.numero}</b> · ${esc(o.aberta)} · ${esc(TIPOS_OS[o.classe] || '')} · ${esc(o.obs)}</li>`).join('')}</ul>` : ''}
    <div class="op-folha-cols">
        <div><div class="op-folha-sec">Atividades</div>${f.atividades.length ? `<table><thead><tr><th>Atividade</th><th class="num">Dias</th><th class="ok">Feito</th></tr></thead><tbody>
            ${f.atividades.map((a) => `<tr class="${a.dias === null || (a.periodicidade && a.dias > a.periodicidade) ? 'venc' : ''}"><td>${esc(a.nome)}</td><td class="num">${a.dias === null ? '—' : a.dias}</td><td class="ok">☐</td></tr>`).join('')}</tbody></table>` : '<small>Sem atividades cadastradas.</small>'}</div>
        <div><div class="op-folha-sec">Checklist de equipamentos</div>${f.equipamentos.length ? `<table><thead><tr><th class="num">Qtd</th><th>Equipamento</th><th class="ok">Ok</th></tr></thead><tbody>
            ${f.equipamentos.map((q) => `<tr><td class="num">${q.qtd ?? ''}</td><td>${esc(q.item || '')}</td><td class="ok">☐</td></tr>`).join('')}</tbody></table>` : '<small>Sem equipamentos cadastrados.</small>'}</div>
    </div>
    <div class="op-folha-pe">${rodapeFolha(f, tela)}<small>Emitido em ${esc(agora)}</small></div>
</div>`;
async function abrirFolhasOS(recarregar = false) {
    $('osFiltros').hidden = true; msgOS('');
    if (!rot.folhas || recarregar) {
        $('osCorpo').innerHTML = '<div class="op-cli-msg">Montando as folhas…</div>';
        try {
            const [fo, co] = await Promise.all([buscar('/api/os/folhas'), rot.colabs ? null : buscar('/api/saidas/colaboradores').catch(() => null)]);
            rot.folhas = fo; if (co) rot.colabs = co.colaboradores || [];
        } catch (e) { $('osCorpo').innerHTML = `<div class="op-cli-msg erro">❌ ${esc(e.message)}</div>`; return; }
    }
    desenharFolhas();
}
function desenharFolhas() {
    const d = rot.folhas, todas = d.folhas;
    const porLocal = rot.local === 'TODOS' ? todas : todas.filter((f) => f.local === rot.local);
    const lista = filtrarRespFolhas(porLocal);
    const aba = (k, rotulo) => `<button type="button" class="op-id-chip ${rot.local === k ? 'ativo' : ''}" data-folha-local="${k}">${rotulo} <small>${k === 'TODOS' ? todas.length : todas.filter((f) => f.local === k).length}</small></button>`;
    $('osCorpo').innerHTML = `
        <div class="op-ed-botoes op-os-topo"><button type="button" class="btn btn-sec" id="rotVoltar">↩ Lista de OS</button>
            <span class="barra-espaco"></span><button type="button" class="btn btn-sec" id="folhaRecarregar">🔄 Atualizar</button><button type="button" class="btn btn-pri" id="folhaImprimir" ${lista.length ? '' : 'disabled'}>🖨️ Imprimir ${lista.length} folha(s)</button></div>
        <div class="op-cmd-pt">📄 Folhas de verificação</div>
        <div class="op-id-filtros">${aba('TODOS', '📋 Todas')}${aba('CTG', '📍 CTG')}${aba('GRACIOSA', '📍 Graciosa')}</div>
        ${porLocal.length && rot.colabs?.length ? `<div class="op-folha-todas"><label>👷 Mostrar só as folhas de: <select id="folhaFiltroResp">${opcoesFiltroResp(porLocal)}
            </select></label></div>` : ''}
        <div class="op-cli-msg">Embarcações de planos ativos com <b>OS aberta</b> ou há <b>mais de ${d.dias} dias sem atividade</b>. Atividades em vermelho estão vencidas.</div>
        <div class="op-folhas">${lista.map((f) => htmlFolha(f, d.agora, true)).join('') || '<div class="op-cli-msg">Nenhuma embarcação neste local.</div>'}</div>`;
}
function opcoesFiltroResp(porLocal) {
    const sel = (v) => (rot.filtroResp === v ? 'selected' : '');
    return `<option value="">Todos (${porLocal.length})</option>
        <option value="__sem" ${sel('__sem')}>Sem responsável (${porLocal.filter((f) => !rot.resp[f.pb]).length})</option>
        ${(rot.colabs || []).map((c) => [c.nome, porLocal.filter((f) => rot.resp[f.pb]?.nome === c.nome).length]).filter(([n, q]) => q || rot.filtroResp === n)
            .map(([n, q]) => `<option value="${esc(n)}" ${sel(n)}>${esc(n)} (${q})</option>`).join('')}`;
}
function filtrarRespFolhas(l) {
    const v = rot.filtroResp || '';
    if (!v) return l;
    return l.filter((f) => (v === '__sem' ? !rot.resp[f.pb] : rot.resp[f.pb]?.nome === v));
}
function imprimirFolhas() {
    const d = rot.folhas, lista = filtrarRespFolhas(rot.local === 'TODOS' ? d.folhas : d.folhas.filter((f) => f.local === rot.local));
    const w = window.open('', '_blank');
    if (!w) { msgOS('O navegador bloqueou a janela de impressão.', true); return; }
    w.document.write(`<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Folhas de verificação · ${rot.local === 'TODOS' ? 'Todas' : LOCAL_TXT[rot.local]}</title>
        <style>
            body{font-family:Arial,sans-serif;font-size:12px;margin:0;color:#000}
            .op-folha{page-break-after:always;padding:14mm 12mm;}
            .op-folha:last-child{page-break-after:auto}
            .op-folha-cab{font-size:20px;border-bottom:2px solid #000;padding-bottom:6px;margin-bottom:8px;display:flex;gap:10px;align-items:center}
            .op-folha-pb{background:#000;color:#fff;padding:2px 8px;border-radius:4px}
            .op-folha-local{margin-left:auto;font-size:14px}
            .op-folha-dados{display:grid;grid-template-columns:repeat(4,1fr);gap:4px 12px;margin-bottom:8px}
            .op-folha-dados small{display:block;color:#555;font-size:10px}
            .op-folha-sec{font-weight:bold;margin:10px 0 4px;border-bottom:1px solid #999}
            .op-folha-os{margin:0;padding-left:16px}
            .op-folha-cols{display:grid;grid-template-columns:1fr 1fr;gap:16px}
            table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:3px 5px;text-align:left}
            .num{text-align:right}.ok{text-align:center;width:36px}tr.venc td:first-child{font-weight:bold}
            .op-folha-pe{margin-top:22px;display:flex;gap:30px;align-items:flex-end}.op-folha-pe small{margin-left:auto;color:#555}.op-folha-pe b{display:inline-block;min-width:90px;border-bottom:1px solid #000;padding:0 4px}
        </style></head><body>${lista.map((f) => htmlFolha(f, d.agora)).join('')}</body></html>`);
    w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
}
function ligarRotinaOS() {
    $('osCorpo').addEventListener('click', (ev) => {
        if (ev.target.closest('#osRotina')) { abrirRotinaOS(); return; }
        if (ev.target.closest('#osFolhas') || ev.target.closest('#rotFolhas')) { rot.local = 'TODOS'; abrirFolhasOS(true); return; }
        if (ev.target.closest('#rotVoltar')) { voltarListaOS(); return; }
        if (ev.target.closest('#rotGerar')) { gerarRotinaOS(); return; }
        if (ev.target.closest('#rotJaTit')) { const b = $('rotJa'); b.hidden = !b.hidden; $('rotJaTit').querySelector('.op-cmd-seta').textContent = b.hidden ? '▸' : '▾'; return; }
        const fl = ev.target.closest('[data-folha-local]'); if (fl) { rot.local = fl.dataset.folhaLocal; desenharFolhas(); return; }
        if (ev.target.closest('#folhaRecarregar')) { abrirFolhasOS(true); return; }
        if (ev.target.closest('#folhaImprimir')) imprimirFolhas();
    });
    $('osCorpo').addEventListener('change', (ev) => {
        const sel = ev.target.closest('[data-folha-resp]');
        if (sel) {
            const pb = sel.dataset.folhaResp; salvarRespFolha(pb, sel.value);
            if (rot.filtroResp) { desenharFolhas(); return; }
            const d = $('osCorpo').querySelector(`[data-folha-data="${pb}"]`); if (d) d.textContent = rot.resp[pb]?.data || '____/____/______';
            const f = $('folhaFiltroResp'); if (f) f.innerHTML = opcoesFiltroResp(rot.local === 'TODOS' ? rot.folhas.folhas : rot.folhas.folhas.filter((x) => x.local === rot.local));
            return;
        }
        if (ev.target.id === 'folhaFiltroResp') { rot.filtroResp = ev.target.value; desenharFolhas(); }
    });
}

// ---------- 🔄 Trocar o proprietário (item 9) — Administradores e Operador; o número (PB) não muda
const tr = { novo: null, seq: 0, timer: null, res: [] };
function abrirTrocaDono() {
    const d = emb.ficha, e = d.embarcacao;
    tr.novo = null; tr.res = [];
    const auts = d.autorizados;
    $('embTroca').innerHTML = `
        <div class="op-cmd-pt">🔄 Trocar o proprietário da embarcação ${e.pb}</div>
        <div class="op-cli-msg">Hoje: ${e.dono_cod ? `<span class="r-cod">${e.dono_cod}</span><b>${esc(e.dono || '?')}</b>` : '<b>sem proprietário</b>'}. O número (PB) não muda.
            Saídas, comandas, contas e abastecimentos antigos continuam no nome de quem era o dono na época.</div>
        <label class="op-ed-campo"><small>Novo proprietário (nome ou código do cliente)</small>
            <input class="campo" id="trBusca" autocomplete="off" placeholder="Digite para buscar…"></label>
        <ul class="op-tr-res" id="trRes" hidden></ul>
        <div id="trEscolhido" class="op-cli-msg"></div>
        <div class="op-cli-sec">O que fazer com os autorizados / cotistas? <span class="op-cli-so-ver">${auts.length}</span></div>
        ${auts.length ? `<div class="op-cc-tabela"><table><thead><tr><th>Cota</th><th>Nome</th><th class="num">%</th><th>Ação</th></tr></thead><tbody>
            ${auts.map((a) => `<tr><td>${esc(a.cota || '')}</td><td><span class="r-cod">${a.cod}</span>${esc(a.nome || '?')}${a.cod === e.dono_cod ? ' <small>(dono atual)</small>' : ''}</td>
                <td class="num">${a.cota_pct ? a.cota_pct + '%' : ''}</td>
                <td><select class="campo" data-tr-aut="${a.id}">
                    <option value="">— escolha —</option>
                    <option value="manter">Manter</option>
                    <option value="desautorizar">Desautorizar</option>
                    <option value="passar">Passar a cota para o novo dono</option>
                </select></td></tr>`).join('')}</tbody></table></div>`
            : '<div class="op-cli-msg">Nenhum autorizado ativo.</div>'}
        <div class="op-ed-botoes"><span id="trMsg" class="op-cmd-resumo"></span>
            <button type="button" class="btn btn-sec" id="trCancelar">Cancelar</button>
            <button type="button" class="btn btn-pri" id="trGravar" disabled>🔄 Trocar proprietário</button></div>`;
    $('embTroca').hidden = false;
    $('embDados').hidden = true;
    if ($('embTrocar')) $('embTrocar').hidden = true;
    $('trBusca').focus();
}
function fecharTrocaDono() {
    clearTimeout(tr.timer); tr.seq++;
    if (!$('embTroca')) return;
    $('embTroca').hidden = true; $('embTroca').innerHTML = '';
    $('embDados').hidden = false;
    if ($('embTrocar')) $('embTrocar').hidden = false;
}
function buscarTrocaDono() {
    clearTimeout(tr.timer);
    const q = $('trBusca').value.trim(), meu = ++tr.seq;
    if (q.length < 2 && !/^\d+$/.test(q)) { $('trRes').hidden = true; return; }
    tr.timer = setTimeout(async () => {
        try {
            const d = await buscar(`/api/comandas/clientes?q=${encodeURIComponent(q)}`);
            if (meu !== tr.seq) return;
            const cod = /^\d+$/.test(q) ? Number(q) : null;
            tr.res = d.clientes.slice().sort((a, b) => (b.codigo === cod) - (a.codigo === cod));
            $('trRes').innerHTML = tr.res.map((c, i) => `<li data-tr-i="${i}"><span class="r-cod">${c.codigo}</span>${esc(c.nome)}</li>`).join('') || '<li class="vazio">Nenhum cliente encontrado.</li>';
            $('trRes').hidden = false;
        } catch (e) { if (meu === tr.seq) $('trMsg').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; }
    }, 250);
}
function escolherTrocaDono(c) {
    const e = emb.ficha.embarcacao;
    $('trRes').hidden = true;
    if (c.codigo === e.dono_cod) { $('trEscolhido').innerHTML = '<span class="erro">Esse já é o proprietário atual.</span>'; tr.novo = null; validarTrocaDono(); return; }
    tr.novo = { codigo: c.codigo, nome: c.nome };
    $('trBusca').value = '';
    const jaAut = emb.ficha.autorizados.find((a) => a.cod === c.codigo);
    $('trEscolhido').innerHTML = `Novo proprietário: <span class="r-cod">${c.codigo}</span><b>${esc(c.nome)}</b>${jaAut ? ` <small>(já é autorizado, cota ${esc(jaAut.cota || '?')})</small>` : ''}`;
    validarTrocaDono();
}
function acoesTrocaDono() {
    return [...document.querySelectorAll('#embTroca [data-tr-aut]')].map((s) => ({ id: Number(s.dataset.trAut), acao: s.value }));
}
function validarTrocaDono() {
    const acoes = acoesTrocaDono();
    let erro = '';
    if (!tr.novo) erro = 'Escolha o novo proprietário.';
    else if (acoes.some((a) => !a.acao)) erro = 'Escolha o que fazer com cada autorizado.';
    else if (acoes.filter((a) => a.acao === 'passar').length > 1) erro = 'Só uma cota pode passar para o novo dono.';
    else if (acoes.some((a) => a.acao === 'passar')) {
        const ja = emb.ficha.autorizados.find((x) => x.cod === tr.novo.codigo);
        if (ja && acoes.find((a) => a.id === ja.id)?.acao === 'manter') erro = 'O novo dono já é autorizado: não dá para passar outra cota para ele.';
    }
    $('trGravar').disabled = !!erro;
    $('trMsg').innerHTML = erro ? `<small>${esc(erro)}</small>` : '';
}
async function gravarTrocaDono() {
    const e = emb.ficha.embarcacao, acoes = acoesTrocaDono();
    const rot = { manter: 'manter', desautorizar: 'desautorizar', passar: 'passar a cota para o novo dono' };
    const linhas = emb.ficha.autorizados.map((a) => `• ${a.cota || '?'} ${a.nome || a.cod}: ${rot[acoes.find((x) => x.id === a.id)?.acao]}`);
    if (!window.confirm(`Trocar o proprietário da embarcação ${e.pb}?\n\nDe: ${e.dono || 'nenhum'}${e.dono_cod ? ` (${e.dono_cod})` : ''}\nPara: ${tr.novo.nome} (${tr.novo.codigo})\n\n${linhas.length ? 'Autorizados:\n' + linhas.join('\n') : 'Sem autorizados.'}\n\nGrava no banco.`)) return;
    const b = $('trGravar'); b.disabled = true; b.textContent = 'Gravando…';
    try {
        await postar(`/api/embarcacoes/${e.pb}/trocar-dono`, { novo: tr.novo.codigo, dono_atual: e.dono_cod ?? null, autorizados: acoes });
        const pb = e.pb;
        await carregarFichaEmb(pb);
        msgEmb(`✅ Proprietário trocado para ${tr.novo.nome}.`);
    } catch (err) { b.disabled = false; b.textContent = '🔄 Trocar proprietário'; $('trMsg').innerHTML = `<span class="erro">❌ ${esc(err.message)}</span>`; }
}
function ligarTrocaDono() {
    $('embCorpo').addEventListener('click', (ev) => {
        if (ev.target.closest('#embTrocar')) { msgEmb(''); if ($('embEdicao') && !$('embEdicao').hidden) fecharEdicaoEmb(); if ($('embAgenda') && !$('embAgenda').hidden) fecharAgendaEmb(); abrirTrocaDono(); return; }
        if (ev.target.closest('#trCancelar')) { fecharTrocaDono(); return; }
        if (ev.target.closest('#trGravar')) { gravarTrocaDono(); return; }
        const li = ev.target.closest('[data-tr-i]'); if (li) escolherTrocaDono(tr.res[Number(li.dataset.trI)]);
    });
    $('embCorpo').addEventListener('input', (ev) => { if (ev.target.id === 'trBusca') buscarTrocaDono(); });
    $('embCorpo').addEventListener('change', (ev) => { if (ev.target.closest('[data-tr-aut]')) validarTrocaDono(); });
    $('embCorpo').addEventListener('keydown', (ev) => {
        if (ev.target.id === 'trBusca' && ev.key === 'Enter' && tr.res.length) { ev.preventDefault(); escolherTrocaDono(tr.res[0]); }
    });
}

// ---------- 🚤 Tela de Embarcações do administrativo — V.2612021100
// /embarcacoes.html mostra esta página com ?embed=emb: só a janela de embarcações, ocupando tudo.
// Clientes, comandas e OS abertos a partir da embarcação aparecem por cima; ao fechá-los, a embarcação volta.
const EMBED_EMB = /[?&]embed=emb\b/.test(location.search);
function iniciarEmbedEmb() {
    const pb = Number(new URLSearchParams(location.search).get('pb')) || null;
    abrirEmbarcacoes(pb);
    const modais = [...document.querySelectorAll('.modal')];
    const obs = new MutationObserver(() => {
        if ($('modalEmb').hidden && modais.every((m) => m.hidden)) $('modalEmb').hidden = false;
    });
    modais.forEach((m) => obs.observe(m, { attributes: true, attributeFilter: ['hidden'] }));
}

// ---------- ➕ Nova embarcação — V.2612021000 (mesma regra do SALVAR do PB_01_Embarcacao do Access)
// Revisar = o servidor confere tudo e mostra o número (PB) que será gerado, sem gravar. Cadastrar = grava.
const nv = { dono: null, res: [], seq: 0, timer: null, opcoes: null, revisado: null, dup: false };
const podeNovaEmb = () => pd('op.embarcacoes', 'alterar') && pd('op.embarcacoes.nova', 'sim');
// [campo, rótulo, tipo, obrigatório]
const CAMPOS_NOVA_EMB = [
    ['nome', 'Nome da embarcação', 'texto', 1], ['tipo', 'Tipo', 'tipo', 1],
    ['inscricao', 'Inscrição (Nº embarcação)', 'texto', 1], ['plano', 'Plano', 'plano', 1],
    ['marca', 'Marca', 'texto', 1], ['modelo', 'Modelo', 'texto', 1],
    ['cor', 'Cor', 'texto', 1], ['motor', 'Motor', 'texto', 1],
    ['pes', 'Pés', 'num', 0], ['ano', 'Ano', 'num', 0],
    ['hora_motor', 'Hora Motor', 'hm', 0], ['valor_estimado', 'Valor estimado', 'texto', 0],
    ['carreta', 'Carreta', 'bool', 0],
    ['historico', 'Observações (vão para o Histórico)', 'area', 0],
];
async function abrirNovaEmb() {
    msgEmb('');
    telaEmb({ tipo: 'nova' });
    emb.pb = null;
    nv.dono = null; nv.res = []; nv.revisado = null; nv.dup = false;
    const seq = ++emb.seq;
    $('embCorpo').innerHTML = '<div class="op-cli-msg">Carregando…</div>';
    try { nv.opcoes = await buscar('/api/embarcacoes/nova/opcoes'); }
    catch (e) { if (seq === emb.seq) $('embCorpo').innerHTML = `<div class="op-cli-msg erro">Erro: ${esc(e.message)}</div>`; return; }
    if (seq !== emb.seq) return;
    const o = nv.opcoes;
    const opc = (lista, nomeDe = (x) => x) => `<option value="">— escolha —</option>${lista.map((v) => `<option value="${esc(v)}">${esc(nomeDe(v))}</option>`).join('')}`;
    const campo = ([k, rot, tipo, obrig]) => {
        const r = `${rot}${obrig ? ' *' : ''}`;
        if (tipo === 'bool') return `<label class="op-ed-check op-emb-ed-bool"><input type="checkbox" data-nv="${k}"> ${rot}</label>`;
        if (tipo === 'tipo') return `<label class="op-ed-campo"><small>${r}</small><select class="campo" data-nv="${k}">${opc(o.tipos)}</select></label>`;
        if (tipo === 'plano') return `<label class="op-ed-campo"><small>${r}</small><select class="campo" data-nv="${k}">${opc(o.planos.filter((p) => p !== 'Cancelado'), nomePlano)}</select></label>`;
        if (tipo === 'hm') return `<label class="op-ed-campo"><small>${r}</small><select class="campo" data-nv="${k}">${o.hora_motor.map((h) => `<option value="${h.cod}">${esc(h.nome)}</option>`).join('')}</select></label>`;
        if (tipo === 'area') return `<label class="op-ed-campo span2"><small>${r}</small><textarea class="campo" data-nv="${k}" rows="2"></textarea></label>`;
        return `<label class="op-ed-campo"><small>${r}</small><input class="campo" data-nv="${k}" ${tipo === 'num' ? 'inputmode="decimal"' : ''} autocomplete="off"></label>`;
    };
    $('embCorpo').innerHTML = `
        <div class="op-cmd-sec-linha"><div class="op-cli-sec">➕ Nova embarcação <span class="op-cli-so-ver">próximo número: ${o.proximo_pb}</span></div>
            <span class="op-cmd-acoes">${btnVoltarEmb()}</span></div>
        <div class="op-ed-aviso">Campos com * são obrigatórios (pelo menos 3 letras; quando não tiver, use <b>S/N</b>). O número (PB) é gerado na hora de gravar.
            Os autorizados e as cotas continuam sendo incluídos no Access.</div>
        <label class="op-ed-campo"><small>Proprietário * (nome ou código do cliente)</small>
            <input class="campo" id="nvBusca" autocomplete="off" placeholder="Digite para buscar…"></label>
        <ul class="op-tr-res" id="nvRes" hidden></ul>
        <div id="nvDono" class="op-cli-msg"></div>
        <div class="op-cli-grade op-ed-grade">${CAMPOS_NOVA_EMB.map(campo).join('')}</div>
        <div id="nvRevisao"></div>
        <div class="op-ed-botoes"><span id="nvMsg" class="op-cmd-resumo"></span>
            <button type="button" class="btn btn-sec" id="nvCancelar">Cancelar</button>
            <button type="button" class="btn btn-sec" id="nvRevisar">Revisar</button>
            <button type="button" class="btn btn-pri" id="nvGravar" hidden>➕ Cadastrar embarcação</button></div>`;
    $('nvBusca').focus();
}
function buscarDonoNova() {
    clearTimeout(nv.timer);
    const q = $('nvBusca').value.trim(), meu = ++nv.seq;
    if (q.length < 2 && !/^\d+$/.test(q)) { $('nvRes').hidden = true; return; }
    nv.timer = setTimeout(async () => {
        try {
            const d = await buscar(`/api/comandas/clientes?q=${encodeURIComponent(q)}`);
            if (meu !== nv.seq) return;
            const cod = /^\d+$/.test(q) ? Number(q) : null;
            nv.res = d.clientes.slice().sort((a, b) => (b.codigo === cod) - (a.codigo === cod));
            $('nvRes').innerHTML = nv.res.map((c, i) => `<li data-nv-i="${i}"><span class="r-cod">${c.codigo}</span>${esc(c.nome)}</li>`).join('') || '<li class="vazio">Nenhum cliente encontrado.</li>';
            $('nvRes').hidden = false;
        } catch (e) { if (meu === nv.seq) $('nvMsg').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; }
    }, 250);
}
function escolherDonoNova(c) {
    $('nvRes').hidden = true;
    nv.dono = { codigo: c.codigo, nome: c.nome };
    $('nvBusca').value = '';
    $('nvDono').innerHTML = `Proprietário: <span class="r-cod">${c.codigo}</span><b>${esc(c.nome)}</b>`;
    mudouNova();
}
function corpoNova() {
    const c = { dono: nv.dono?.codigo ?? null };
    document.querySelectorAll('#embCorpo [data-nv]').forEach((el) => {
        const k = el.dataset.nv;
        c[k] = el.type === 'checkbox' ? el.checked : el.value;
    });
    c.hora_motor = c.hora_motor === '' ? 0 : Number(c.hora_motor);
    if (nv.dup) c.confirmar_duplicada = true;
    return c;
}
// qualquer mudança apaga a revisão: precisa revisar de novo antes de gravar
function mudouNova() {
    nv.revisado = null;
    if ($('nvGravar')) { $('nvGravar').hidden = true; $('nvRevisar').hidden = false; }
    if ($('nvRevisao')) $('nvRevisao').innerHTML = '';
}
async function enviarNova(simular) {
    const corpo = { ...corpoNova(), simular };
    const r = await fetch('/api/embarcacoes/nova', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
    if (r.status === 401) { window.location.href = '/'; throw new Error('sessão expirada'); }
    const d = await r.json().catch(() => ({}));
    return { ok: r.ok && d.sucesso !== false, d };
}
function erroNova(d) {
    if (d.duplicada) {
        $('nvRevisao').innerHTML = `<div class="op-cli-msg erro">⚠️ ${esc(d.mensagem)}
            <label class="op-ed-check"><input type="checkbox" id="nvDupOk" ${nv.dup ? 'checked' : ''}> É outra embarcação mesmo: cadastrar assim</label></div>`;
        $('nvMsg').innerHTML = '';
        return;
    }
    $('nvMsg').innerHTML = `<span class="erro">❌ ${esc(d.mensagem || 'erro')}</span>`;
    const el = d.campo === 'dono' ? $('nvBusca') : document.querySelector(`#embCorpo [data-nv="${d.campo}"]`);
    el?.focus();
}
async function revisarNova() {
    const b = $('nvRevisar'); b.disabled = true; $('nvMsg').innerHTML = 'Conferindo…';
    try {
        const { ok, d } = await enviarNova(true);
        if (!ok) { erroNova(d); return; }
        $('nvMsg').innerHTML = '';
        nv.revisado = d;
        const v = d.valores, hm = nv.opcoes.hora_motor.find((h) => h.cod === d.hora_motor);
        const linha = (rot, val) => (val === null || val === undefined || val === '' ? '' : `<tr><td>${rot}</td><td><b>${esc(String(val))}</b></td></tr>`);
        $('nvRevisao').innerHTML = `<div class="op-ed-aviso">Confira antes de gravar. Será a embarcação <b>${d.pb}</b> (se ninguém cadastrar outra antes).</div>
            <div class="op-cc-tabela"><table><tbody>
            ${linha('Proprietário', `${d.dono.cod} · ${d.dono.nome}`)}${linha('Nome', v.nome)}${linha('Tipo', v.tipo)}${linha('Inscrição', v.inscricao)}
            ${linha('Plano', nomePlano(v.plano))}${linha('Marca', v.marca)}${linha('Modelo', v.modelo)}${linha('Cor', v.cor)}${linha('Motor', v.motor)}
            ${linha('Pés', v.pes)}${linha('Ano', v.ano)}${linha('Hora Motor', hm?.nome)}${linha('Valor estimado', v.valor_estimado)}
            ${linha('Carreta', v.carreta ? 'Sim' : 'Não')}${linha('Observações', v.historico)}${nv.dup ? linha('Inscrição repetida', 'confirmada') : ''}
            </tbody></table></div>`;
        $('nvRevisar').hidden = true;
        $('nvGravar').hidden = false; $('nvGravar').textContent = `➕ Cadastrar embarcação ${d.pb}`;
    } catch (e) { $('nvMsg').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; }
    finally { b.disabled = false; }
}
async function gravarNova() {
    if (!nv.revisado) return;
    const d0 = nv.revisado;
    if (!window.confirm(`Cadastrar a embarcação ${d0.valores.nome} (${d0.valores.tipo}) de ${d0.dono.nome}?\n\nNúmero previsto: ${d0.pb}\n\nGrava no banco.`)) return;
    const b = $('nvGravar'); b.disabled = true; b.textContent = 'Gravando…';
    try {
        const { ok, d } = await enviarNova(false);
        if (!ok) { b.disabled = false; b.textContent = `➕ Cadastrar embarcação ${d0.pb}`; erroNova(d); return; }
        emb.atual = null;   // o Voltar da ficha nova leva para a lista, não de volta ao formulário
        await carregarFichaEmb(d.pb);
        msgEmb(`✅ Embarcação ${d.pb} cadastrada. Inclua os autorizados e a cota no Access.`);
    } catch (e) { b.disabled = false; b.textContent = `➕ Cadastrar embarcação ${d0.pb}`; $('nvMsg').innerHTML = `<span class="erro">❌ ${esc(e.message)}</span>`; }
}
function ligarNovaEmb() {
    $('embCorpo').addEventListener('click', (ev) => {
        if (ev.target.closest('#embNova')) { abrirNovaEmb(); return; }
        if (ev.target.closest('#nvCancelar')) { voltarEmb(); return; }
        if (ev.target.closest('#nvRevisar')) { revisarNova(); return; }
        if (ev.target.closest('#nvGravar')) { gravarNova(); return; }
        const li = ev.target.closest('[data-nv-i]'); if (li) escolherDonoNova(nv.res[Number(li.dataset.nvI)]);
    });
    $('embCorpo').addEventListener('input', (ev) => {
        if (ev.target.id === 'nvBusca') buscarDonoNova();
        else if (ev.target.closest('[data-nv]')) { nv.dup = false; mudouNova(); }
    });
    $('embCorpo').addEventListener('change', (ev) => {
        if (ev.target.id === 'nvDupOk') { nv.dup = ev.target.checked; if (nv.dup) revisarNova(); return; }
        else if (ev.target.closest('[data-nv]')) mudouNova();
    });
    $('embCorpo').addEventListener('keydown', (ev) => {
        if (ev.target.id === 'nvBusca' && ev.key === 'Enter' && nv.res.length) { ev.preventDefault(); escolherDonoNova(nv.res[0]); }
    });
}

// 🔐 Esconde os quadros e números da tela principal que o usuário não pode ver (V.2612021500)
function aplicarAcessosTela() {
    const por = { '#saidas': 'op.saidas', '#retornos': 'op.saidas', '#comandas': 'op.comandas', '#clientes': 'op.clientes', '#caixa': 'op.caixa',
                  '#embarcacoes': 'op.embarcacoes', '#pdv': 'op.pdv', '#os': 'op.os', '#mensalidade': 'op.mensalidades', '#pendencias': 'op.pendencias', '#estoque': 'op.estoque', '#disparos': 'op.disparos' };
    document.querySelectorAll('.op-bloco, .op-num').forEach((a) => {
        const k = por[a.getAttribute('href')];
        if (k && !pd(k)) a.remove();
    });
}
