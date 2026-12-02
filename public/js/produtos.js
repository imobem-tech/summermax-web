// ============================================================
// ÁREA DE TRABALHO DE PRODUTOS E PREÇOS
// V.2611172000
// ============================================================

// ---------- Legenda de grupos (tradução dos números do banco) ----------
const LEGENDA = {
    1: { nome: 'Produtos de venda', desc: 'Loja e bar: o que é vendido nas comandas.', subs: {
        0: 'Sucos (linha antiga)',
        1: 'Bebidas',
        2: 'Snacks, doces e picolés',
        3: 'Gelo e carvão',
        4: 'Náutica: baterias, pneus e coletes',
        5: 'Acessórios, óleos e aluguéis',
        6: 'Tabacaria',
    } },
    2: { nome: 'Operacional', desc: 'Funcionários ativos e serviços internos.', subs: {
        1: 'Serviços e combustível',
        9: 'Funcionários ativos',
    } },
    0: { nome: 'Desligados', desc: 'Funcionários que saíram.', subs: {
        0: 'Ex-funcionários (antigos)',
        9: 'Ex-funcionários (desligados)',
    } },
    3: { nome: 'Mão de obra e peças (OS)', desc: 'Lançamentos de ordem de serviço.', subs: {
        1: 'Mão de obra',
        2: 'Peças – custo Pinguin',
        3: 'Peças – custo Allmax',
        4: 'Peças – custo Summer',
    } },
    5: { nome: 'Financeiro', desc: 'Caixa, descontos e RH.', subs: {
        2: 'Descontos',
        3: 'Caixa e RH',
    } },
    9: { nome: 'Encargos', desc: 'Taxas de cartão e boleto.', subs: {
        0: 'Cartão / boleto',
    } },
};
const ORDEM_GRUPOS = [1, 2, 0, 3, 5, 9];

const CAMPOS_ED = ['descricao', 'grupo', 'sub_grupo', 'familia', 'custo', 'preco_venda', 'estoque_minimo', 'codigo_barras', 'inativo'];
const CAMPOS_SO_VENDA = ['descricao', 'familia', 'custo', 'preco_venda', 'estoque_minimo', 'codigo_barras'];
const NOME_CAMPO = {
    descricao: 'Nome', grupo: 'Grupo', sub_grupo: 'Subgrupo', familia: 'Etiqueta', custo: 'Custo', preco_venda: 'Preço de venda',
    estoque_minimo: 'Estoque mínimo', codigo_barras: 'Código de barras', inativo: 'Situação',
};
// Coluna "Família" do banco = onde fica a etiqueta de preço
const FAMILIA = {
    0: { nome: 'Sem etiqueta', icone: '—', cls: 'fam-0' },
    1: { nome: 'Geladeira', icone: '🧊', cls: 'fam-1' },
    2: { nome: 'Balcão', icone: '🛒', cls: 'fam-2' },
    3: { nome: 'Freezer', icone: '❄️', cls: 'fam-3' },
};

// ---------- Estado ----------
const st = {
    produtos: [],          // todas as linhas da tabela Produto
    saidas: [],            // saídas de embarcação por colaborador
    podeEditar: false,
    gravacao: false,       // o banco aceita gravação nesta tela?
    ambiente: 'development',
    pend: new Map(),       // id -> { campo: valorNovo }
    sel: new Set(),        // ids selecionados (aba venda)
    aba: 'venda',
    ord: { col: 'fat_12m', dir: -1 },
    margemMin: lerLocal('prod_margem_min', 30),
};

// ---------- Utilidades ----------
function lerLocal(chave, padrao) {
    try { const v = localStorage.getItem(chave); return v === null ? padrao : JSON.parse(v); } catch { return padrao; }
}
function gravarLocal(chave, valor) {
    try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* sem armazenamento */ }
}
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const r2 = (v) => Math.round(v * 100) / 100;
const fmtBRL = (v) => (v === null || v === undefined || Number.isNaN(v) ? '—' : Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }));
const fmtNum = (v, casas = 2) => (v === null || v === undefined || Number.isNaN(v) ? '' : Number(v).toLocaleString('pt-BR', { minimumFractionDigits: casas, maximumFractionDigits: casas }));
const fmtQtd = (v) => (v === null || v === undefined ? '—' : Number(v).toLocaleString('pt-BR', { maximumFractionDigits: 2 }));
const fmtPct = (v) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: 1 }) + '%');
const fmtData = (d) => (d ? new Date(d).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' }) : '—');
const semAcento = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
function lerDecimal(txt) {
    const s = String(txt ?? '').trim().replace(/\s|R\$/g, '');
    if (s === '') return null;
    const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
    return Number.isFinite(n) ? n : NaN;
}
const DIA = 86400000;
const diasDesde = (d) => (d ? (Date.now() - new Date(d).getTime()) / DIA : Infinity);
const achar = (id) => st.produtos.find((x) => x.id === Number(id));

function toast(msg, tipo = '', ms = 5000) {
    const t = $('toast');
    t.className = 'toast ' + tipo;
    t.innerHTML = msg;
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, ms);
}

// ---------- Classificação das linhas (pela situação gravada no banco) ----------
const ehFunc = (p) => /^REC\/ATIVIDADE/i.test(p.descricao || '');
const ehVenda = (p) => Number(p.grupo) === 1 && !ehFunc(p);
const nomeFunc = (p) => (String(p.descricao).match(/PART\.\s*(.*)$/i)?.[1] || p.descricao).trim();

function nomeGrupo(g, s) {
    const G = LEGENDA[Number(g)];
    return G?.subs?.[Number(s)] || (G ? `${G.nome} (subgrupo sem tradução)` : 'Sem tradução');
}
const rotuloGrupo = (p) => nomeGrupo(val(p, 'grupo'), val(p, 'sub_grupo'));
const textoGrupo = (g, s) => `${g}.${s} · ${nomeGrupo(g, s)}`;

function chipGrupo(g, s, func) {
    g = Number(g); s = Number(s);
    let cls = 'chip-int';
    if (g === 1 && !func) cls = `chip-1-${s}`;
    else if (func) cls = g === 0 ? 'chip-deslig' : 'chip-func';
    return `<span class="chip ${cls}" title="Grupo ${g}, subgrupo ${s}"><span class="chip-cod">${g}.${s}</span>${esc(nomeGrupo(g, s))}</span>`;
}

// Caixa de seleção de grupo (todas as combinações da legenda)
function htmlSelGrupo(p) {
    const g = val(p, 'grupo'), s = val(p, 'sub_grupo');
    const atual = `${g}.${s}`;
    let achou = false;
    const grupos = ORDEM_GRUPOS.map((gg) => {
        const opts = Object.entries(LEGENDA[gg].subs).map(([ss, nome]) => {
            const v = `${gg}.${ss}`;
            if (v === atual) achou = true;
            return `<option value="${v}" ${v === atual ? 'selected' : ''}>${v} · ${esc(nome)}</option>`;
        }).join('');
        return `<optgroup label="${gg} · ${esc(LEGENDA[gg].nome)}">${opts}</optgroup>`;
    }).join('');
    const extra = achou ? '' : `<option value="${atual}" selected>${atual} · sem tradução</option>`;
    const muda = mudou(p, 'grupo') || mudou(p, 'sub_grupo');
    const cor = (Number(g) === 1 && !ehFunc(p)) ? `chip-1-${s}` : ehFunc(p) ? (Number(g) === 0 ? 'chip-deslig' : 'chip-func') : 'chip-int';
    return `<select class="sel-grupo ${cor} ${muda ? 'mudou' : ''}" data-campo="grupo_sub" ${st.podeEditar ? '' : 'disabled'} title="${esc(textoGrupo(g, s))} (clique para mudar)">${extra}${grupos}</select>`;
}

// ---------- Valores efetivos (com alterações pendentes) ----------
function origCampo(p, campo) {
    if (campo === 'inativo') return !!p.inativo;
    if (campo === 'codigo_barras') return p.codigo_barras ?? null;
    if (campo === 'descricao') return p.descricao ?? '';
    if (campo === 'familia') return num(p.familia) ?? 0;
    return num(p[campo]);
}
function val(p, campo) {
    const pe = st.pend.get(p.id);
    if (pe && campo in pe) return pe[campo];
    return origCampo(p, campo);
}
function mudou(p, campo) {
    const pe = st.pend.get(p.id);
    return !!pe && campo in pe;
}
function custoValido(p) {
    const c = val(p, 'custo');
    if (c === null || !(c > 0)) return false;
    if (p.custo_legado && !mudou(p, 'custo')) return false;
    return true;
}
function calc(p) {
    const preco = val(p, 'preco_venda');
    const custo = custoValido(p) ? val(p, 'custo') : null;
    const ok = custo !== null && preco !== null && preco > 0;
    return {
        preco, custo,
        margem: ok ? ((preco - custo) / preco) * 100 : null,
        lucro: ok ? preco - custo : null,
        markup: ok && custo > 0 ? (preco / custo - 1) * 100 : null,
    };
}

// Registra (ou desfaz, se voltou ao original) a alteração de um campo
function registrarMudanca(p, campo, novo) {
    const orig = origCampo(p, campo);
    const igual = ['inativo', 'codigo_barras', 'grupo', 'sub_grupo', 'familia', 'descricao'].includes(campo)
        ? orig === novo
        : (orig === null && novo === null) || (orig !== null && novo !== null && r2(orig) === r2(novo));
    const pe = st.pend.get(p.id) || {};
    if (igual) delete pe[campo]; else pe[campo] = novo;
    if (Object.keys(pe).length) st.pend.set(p.id, pe); else st.pend.delete(p.id);
}
function mudarGrupo(p, valor) {
    const [g, s] = String(valor).split('.').map(Number);
    registrarMudanca(p, 'grupo', g);
    registrarMudanca(p, 'sub_grupo', s);
}
// Remove pendências que o tipo atual do item não permite (ex.: preço em item interno)
function limparPendInvalida(p) {
    const pe = st.pend.get(p.id);
    if (!pe) return;
    if (!ehVenda(p)) CAMPOS_SO_VENDA.forEach((c) => delete pe[c]);
    if (!ehVenda(p) && !ehFunc(p)) delete pe.inativo;
    if (!Object.keys(pe).length) st.pend.delete(p.id);
}

// Códigos duplicados (calculado ao carregar)
let codigosDup = new Set();

function alertasProduto(p) {
    const a = [];
    const c = calc(p);
    const ativo = !val(p, 'inativo');
    if (Number(val(p, 'grupo')) !== 1) a.push({ t: 'aviso', txt: 'Vai sair da venda', dica: `Grupo novo: ${textoGrupo(val(p, 'grupo'), val(p, 'sub_grupo'))}. Depois de gravar, o item sai desta aba.`, k: 'sai_venda' });
    if (c.preco === null || c.preco <= 0) a.push({ t: 'erro', txt: 'Sem preço', dica: 'Preço de venda vazio ou zero.', k: 'sem_preco' });
    if (p.custo_legado && !mudou(p, 'custo')) a.push({ t: 'aviso', txt: 'Custo 2017', dica: 'O custo R$ 2,00 veio da importação de 2017 e não é o custo real. Informe o custo atual.', k: 'sem_custo' });
    else if (!custoValido(p)) a.push({ t: 'aviso', txt: 'Sem custo', dica: 'Sem custo, não dá para calcular a margem.', k: 'sem_custo' });
    if (c.margem !== null && c.lucro < 0) a.push({ t: 'erro', txt: 'Abaixo do custo', dica: `Vendendo com prejuízo de ${fmtBRL(-c.lucro)} por unidade.`, k: 'abaixo_custo' });
    else if (c.margem !== null && c.margem < st.margemMin) a.push({ t: 'aviso', txt: 'Margem baixa', dica: `Margem ${fmtPct(c.margem)}, abaixo do mínimo de ${st.margemMin}%.`, k: 'margem_baixa' });
    const up = num(p.ult_preco);
    if (up !== null && c.preco !== null && diasDesde(p.ult_venda) <= 365 && Math.abs(r2(up) - r2(c.preco)) >= 0.01) {
        a.push({ t: 'info', txt: 'Preço ≠ últ. venda', dica: `A última venda (${fmtData(p.ult_venda)}) foi a ${fmtBRL(up)}; o cadastro está ${fmtBRL(c.preco)}.`, k: 'preco_diverge' });
    }
    if (ativo && diasDesde(p.ult_venda) > 365) a.push({ t: 'info', txt: 'Parado 12m', dica: p.ult_venda ? `Última venda em ${fmtData(p.ult_venda)}. Avaliar inativar.` : 'Nunca vendido nas comandas. Avaliar inativar.', k: 'parado' });
    if (!ativo && diasDesde(p.ult_venda) <= 90) a.push({ t: 'aviso', txt: 'Inativo vendendo', dica: `Está inativo, mas foi vendido em ${fmtData(p.ult_venda)}.`, k: 'inativo_vendendo' });
    if (codigosDup.has(Number(p.codigo))) a.push({ t: 'erro', txt: 'Código duplicado', dica: `O código ${p.codigo} é usado por mais de um item.`, k: 'cod_dup' });
    return a;
}
const TIPOS_ALERTA = {
    sem_preco: 'Sem preço', sem_custo: 'Sem custo / custo 2017', abaixo_custo: 'Abaixo do custo',
    margem_baixa: 'Margem baixa', preco_diverge: 'Preço diferente da última venda',
    parado: 'Ativo sem venda em 12 meses', inativo_vendendo: 'Inativo, mas vendido', cod_dup: 'Código duplicado',
    sai_venda: 'Mudando de grupo',
};
const htmlAlertas = (lista) => `<div class="alertas">${lista.map((x) => `<span class="al al-${x.t}" title="${esc(x.dica)}">${esc(x.txt)}</span>`).join('')}</div>`;

// ============================================================
// CARREGAR
// ============================================================
async function carregar() {
    try {
        const r = await fetch('/api/produtos', { credentials: 'include' });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json();
        if (!d.sucesso) throw new Error(d.mensagem || 'Erro ao carregar');
        st.produtos = d.produtos;
        st.saidas = d.saidas_colaboradores;
        st.podeEditar = !!d.pode_editar;
        st.gravacao = !!d.gravacao_liberada;
        // 'local' = cópia local (banco abre em somente leitura); no site publicado, 'production'
        st.ambiente = d.copia_local ? 'local' : 'production';
        // descarta pendências de itens que não existem mais; refaz as demais sobre os valores atuais
        for (const [id, pe] of [...st.pend]) {
            const p = achar(id);
            if (!p) { st.pend.delete(id); continue; }
            st.pend.delete(id);
            for (const [campo, v] of Object.entries(pe)) registrarMudanca(p, campo, v);
            limparPendInvalida(p);
        }
        const cont = new Map();
        st.produtos.forEach((p) => cont.set(Number(p.codigo), (cont.get(Number(p.codigo)) || 0) + 1));
        codigosDup = new Set([...cont].filter(([, n]) => n > 1).map(([c]) => c));
        $('avisoSomenteLeitura').hidden = st.podeEditar;
        $('btnLote').disabled = !st.podeEditar;
        document.querySelectorAll('#btnNovo, .btn-novo').forEach((b) => { b.disabled = !st.podeEditar; });
        mostrarAvisoGravacao();
        montarLegenda();
        montarFiltroSub();
        renderTudo();
    } catch (e) {
        console.error(e);
        $('corpoVenda').innerHTML = `<tr><td colspan="18" class="vazio">Erro ao carregar os produtos: ${esc(e.message)}</td></tr>`;
    }
}

function mostrarAvisoGravacao() {
    const av = $('avisoGravacao');
    if (st.ambiente === 'production' || !st.podeEditar) { av.hidden = true; return; }
    av.hidden = false;
    if (st.gravacao) {
        av.className = 'aviso aviso-perigo';
        av.innerHTML = '⚠️ <strong>Gravação LIGADA nesta cópia local.</strong> O que você salvar aqui vai para o banco de <strong>PRODUÇÃO</strong> (o mesmo do Access) e vale na hora. ' +
            'Depois de gravar, no Access, <strong>atualize a tela</strong> (F5, ou Shift+F9 no formulário) para ver a mudança. O resto do site local continua só leitura.';
    } else {
        av.className = 'aviso aviso-info';
        av.innerHTML = '🔒 Cópia local em modo <strong>somente leitura</strong>: dá para simular as alterações, mas o botão "Gravar no banco" vai ser recusado.';
    }
}

function renderTudo() {
    $('nVenda').textContent = st.produtos.filter(ehVenda).length;
    $('nFunc').textContent = st.produtos.filter(ehFunc).length;
    $('nInternos').textContent = st.produtos.filter((p) => !ehVenda(p) && !ehFunc(p)).length;
    renderVenda();
    renderFunc();
    renderInternos();
    renderPendente();
}

// ============================================================
// LEGENDA
// ============================================================
function montarLegenda() {
    const cont = {};
    st.produtos.forEach((p) => {
        const k = `${Number(p.grupo)}.${Number(p.sub_grupo)}`;
        cont[k] = cont[k] || { tot: 0, at: 0 };
        cont[k].tot++;
        if (!p.inativo) cont[k].at++;
    });
    $('legendaGrade').innerHTML = ORDEM_GRUPOS.map((g) => {
        const G = LEGENDA[g];
        const itens = Object.entries(G.subs).map(([s, nome]) => {
            const c = cont[`${g}.${s}`] || { tot: 0, at: 0 };
            const func = g === 0 || (g === 2 && s === '9');
            const clic = g === 1 ? ` class="clicavel" data-sub="${s}" title="Filtrar ${esc(nome)}"` : '';
            const chip = chipGrupo(g, s, func).replace(esc(nomeGrupo(g, s)), '');
            return `<li${clic}>${chip}<span>${esc(nome)}</span><span class="n">${c.at} ativos / ${c.tot}</span></li>`;
        }).join('');
        return `<div class="legenda-grupo"><h4><span class="g-num">${g}</span>${esc(G.nome)}</h4><div class="g-desc">${esc(G.desc)}</div><ul>${itens}</ul></div>`;
    }).join('');
    $('legendaGrade').querySelectorAll('li.clicavel').forEach((li) => li.addEventListener('click', () => {
        trocarAba('venda');
        $('fSub').value = li.dataset.sub;
        renderVenda();
        $('tabelaVenda').scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
}

function montarFiltroSub() {
    const atual = $('fSub').value;
    $('fSub').innerHTML = '<option value="">Todos os subgrupos</option>' +
        Object.entries(LEGENDA[1].subs).map(([s, n]) => `<option value="${s}">1.${s} · ${esc(n)}</option>`).join('');
    $('fSub').value = atual;
}

// ============================================================
// ABA: PRODUTOS DE VENDA
// ============================================================
function filtrarVenda() {
    const busca = semAcento($('fBusca').value.trim());
    const sub = $('fSub').value;
    const status = $('fStatus').value;
    const alerta = $('fAlerta').value;
    const etiqueta = $('fEtiqueta').value;
    return st.produtos.filter(ehVenda).filter((p) => {
        const inat = val(p, 'inativo');
        if (status === 'ativos' && inat) return false;
        if (status === 'inativos' && !inat) return false;
        if (etiqueta !== '' && val(p, 'familia') !== Number(etiqueta)) return false;
        if (sub !== '' && Number(p.sub_grupo) !== Number(sub)) return false;
        if (busca) {
            const alvo = semAcento(`${p.descricao} ${p.codigo} ${p.codigo_barras || ''}`);
            if (!busca.split(/\s+/).every((t) => alvo.includes(t))) return false;
        }
        if (alerta) {
            const al = alertasProduto(p);
            if (alerta === '*' ? al.length === 0 : !al.some((x) => x.k === alerta)) return false;
        }
        return true;
    });
}

function chaveOrd(p, col) {
    const c = calc(p);
    switch (col) {
        case 'descricao': return semAcento(p.descricao);
        case 'codigo': return Number(p.codigo);
        case 'sub': return Number(val(p, 'grupo')) * 100 + Number(val(p, 'sub_grupo'));
        case 'custo': return c.custo;
        case 'preco_venda': return c.preco;
        case 'margem': return c.margem;
        case 'lucro': return c.lucro;
        case 'markup': return c.markup;
        case 'qtd_12m': case 'fat_12m': case 'estoque_atual': case 'entradas_12m': return num(p[col]);
        case 'estoque_minimo': return val(p, 'estoque_minimo');
        case 'ult_venda': return p.ult_venda ? new Date(p.ult_venda).getTime() : null;
        case 'codigo_barras': return val(p, 'codigo_barras') || null;
        case 'ativo': return val(p, 'inativo') ? 0 : 1;
        case 'alertas': return alertasProduto(p).length;
        default: return null;
    }
}
function ordenar(lista) {
    const { col, dir } = st.ord;
    return lista.sort((a, b) => {
        const x = chaveOrd(a, col), y = chaveOrd(b, col);
        if (x === y) return semAcento(a.descricao) < semAcento(b.descricao) ? -1 : 1;
        if (x === null || x === undefined) return 1;   // vazios sempre no fim
        if (y === null || y === undefined) return -1;
        return (x < y ? -1 : 1) * dir;
    });
}

function classeMargem(m) {
    if (m === null) return 'fraco';
    if (m < 0) return 'm-neg';
    if (m < st.margemMin) return 'm-baixa';
    return 'm-boa';
}

function htmlLinhaVenda(p) {
    const c = calc(p);
    const dis = st.podeEditar ? '' : 'disabled';
    const inat = val(p, 'inativo');
    const vCusto = val(p, 'custo');
    const vMin = val(p, 'estoque_minimo');
    const sel = st.sel.has(p.id);
    const legado = p.custo_legado && !mudou(p, 'custo');
    return `<tr data-id="${p.id}" class="${inat ? 'linha-inativa' : ''} ${sel ? 'linha-sel' : ''}">
        <td class="col-sel"><input type="checkbox" class="sel" ${sel ? 'checked' : ''}></td>
        <td class="num">${esc(p.codigo)}</td>
        <td class="desc"><input class="ed ed-desc ${mudou(p, 'descricao') ? 'mudou' : ''}" data-campo="descricao" value="${esc(val(p, 'descricao'))}" maxlength="70" ${dis} title="${esc(val(p, 'descricao'))}"></td>
        <td><div class="grupo-cel">${htmlSelGrupo(p)}${htmlBtnFamilia(p)}</div></td>
        <td class="num"><input class="ed ${mudou(p, 'custo') ? 'mudou' : ''} ${legado ? 'legado' : ''}" data-campo="custo" inputmode="decimal" value="${vCusto === null ? '' : fmtNum(vCusto)}" ${dis} title="${legado ? 'Custo da importação de 2017. Informe o custo real.' : 'Custo'}"></td>
        <td class="num"><input class="ed ${mudou(p, 'preco_venda') ? 'mudou' : ''}" data-campo="preco_venda" inputmode="decimal" value="${c.preco === null ? '' : fmtNum(c.preco)}" ${dis}></td>
        <td class="num ${classeMargem(c.margem)}" data-c="margem">${fmtPct(c.margem)}</td>
        <td class="num" data-c="lucro">${c.lucro === null ? '<span class="fraco">—</span>' : fmtBRL(c.lucro)}</td>
        <td class="num" data-c="markup">${fmtPct(c.markup)}</td>
        <td class="num">${p.qtd_12m ? fmtQtd(p.qtd_12m) : '<span class="fraco">0</span>'}</td>
        <td class="num">${p.entradas_12m ? fmtQtd(p.entradas_12m) : '<span class="fraco">—</span>'}</td>
        <td class="num">${p.fat_12m ? fmtBRL(p.fat_12m) : '<span class="fraco">—</span>'}</td>
        <td class="num">${fmtData(p.ult_venda)}</td>
        <td class="num"><input class="ed ed-curto ${mudou(p, 'estoque_minimo') ? 'mudou' : ''}" data-campo="estoque_minimo" inputmode="decimal" value="${vMin === null ? '' : fmtQtd(vMin)}" ${dis}></td>
        <td class="num">${p.estoque_atual === null ? '<span class="fraco">—</span>' : fmtQtd(p.estoque_atual)}</td>
        <td><input class="ed ed-txt ${mudou(p, 'codigo_barras') ? 'mudou' : ''}" data-campo="codigo_barras" value="${esc(val(p, 'codigo_barras') || '')}" ${dis} placeholder="—"></td>
        <td style="text-align:center"><input type="checkbox" class="chk-ativo ${mudou(p, 'inativo') ? 'mudou' : ''}" data-campo="inativo" ${inat ? '' : 'checked'} ${dis} title="${inat ? 'Inativo' : 'Ativo'}"></td>
        <td data-c="alertas">${htmlAlertas(alertasProduto(p))}</td>
    </tr>`;
}

// Botão da etiqueta (Família): clica para trocar Geladeira → Balcão → Freezer → Sem etiqueta
function htmlBtnFamilia(p) {
    const f = FAMILIA[val(p, 'familia')] || FAMILIA[0];
    return `<button type="button" class="btn-fam ${f.cls} ${mudou(p, 'familia') ? 'mudou' : ''}" data-campo="familia" ${st.podeEditar ? '' : 'disabled'}
        title="Etiqueta: ${f.nome} (clique para trocar: Geladeira → Balcão → Freezer → Sem etiqueta)">${f.icone}</button>`;
}
function trocarFamilia(btn) {
    const tr = btn.closest('tr[data-id]');
    const p = achar(tr.dataset.id);
    const prox = { 1: 2, 2: 3, 3: 0, 0: 1 }[val(p, 'familia')] ?? 1;
    registrarMudanca(p, 'familia', prox);
    btn.outerHTML = htmlBtnFamilia(p);
    atualizarLinha(tr, p);
    renderPendente();
}

// Atualiza só as células calculadas de uma linha (não perde o foco dos campos)
function atualizarLinha(tr, p) {
    const c = calc(p);
    const m = tr.querySelector('[data-c="margem"]');
    m.className = 'num ' + classeMargem(c.margem);
    m.textContent = fmtPct(c.margem);
    tr.querySelector('[data-c="lucro"]').innerHTML = c.lucro === null ? '<span class="fraco">—</span>' : fmtBRL(c.lucro);
    tr.querySelector('[data-c="markup"]').textContent = fmtPct(c.markup);
    tr.querySelector('[data-c="alertas"]').innerHTML = htmlAlertas(alertasProduto(p));
    tr.classList.toggle('linha-inativa', val(p, 'inativo'));
    tr.querySelectorAll('[data-campo]').forEach((el) => {
        const k = el.dataset.campo;
        el.classList.toggle('mudou', k === 'grupo_sub' ? (mudou(p, 'grupo') || mudou(p, 'sub_grupo')) : mudou(p, k));
    });
    tr.querySelector('[data-campo="custo"]').classList.toggle('legado', p.custo_legado && !mudou(p, 'custo'));
}

function renderKpis(listaVenda) {
    const ativos = st.produtos.filter(ehVenda).filter((p) => !val(p, 'inativo'));
    const comCusto = ativos.filter(custoValido);
    const margens = comCusto.map((p) => calc(p)).filter((c) => c.margem !== null);
    // margem média ponderada pelas vendas de 12 meses
    let somaFat = 0, somaLucro = 0;
    comCusto.forEach((p) => {
        const c = calc(p);
        const q = num(p.qtd_12m) || 0;
        if (c.preco > 0 && q > 0) { somaFat += q * c.preco; somaLucro += q * (c.preco - c.custo); }
    });
    const comAlerta = ativos.filter((p) => alertasProduto(p).some((a) => a.t !== 'info')).length;
    const fat = ativos.reduce((s, p) => s + (num(p.fat_12m) || 0), 0);
    const abaixo = ativos.filter((p) => { const c = calc(p); return c.lucro !== null && c.lucro < 0; }).length;
    $('kpis').innerHTML = `
        <div class="kpi"><div class="kpi-rot">Produtos ativos</div><div class="kpi-val">${ativos.length}</div><div class="kpi-sub">${listaVenda.length} na lista filtrada</div></div>
        <div class="kpi clicavel kpi-alerta" data-alerta="sem_custo" title="Mostrar os produtos sem custo"><div class="kpi-rot">Sem custo real</div><div class="kpi-val">${ativos.length - comCusto.length}</div><div class="kpi-sub">${comCusto.length} com custo informado</div></div>
        <div class="kpi"><div class="kpi-rot">Margem média</div><div class="kpi-val">${margens.length ? fmtPct(margens.reduce((s, c) => s + c.margem, 0) / margens.length) : '—'}</div><div class="kpi-sub">${somaFat > 0 ? 'ponderada pelas vendas: ' + fmtPct((somaLucro / somaFat) * 100) : 'informe custos para calcular'}</div></div>
        <div class="kpi clicavel ${abaixo ? 'kpi-erro' : ''}" data-alerta="abaixo_custo" title="Mostrar os produtos vendidos abaixo do custo"><div class="kpi-rot">Abaixo do custo</div><div class="kpi-val">${abaixo}</div><div class="kpi-sub">vendendo com prejuízo</div></div>
        <div class="kpi clicavel kpi-alerta" data-alerta="*" title="Mostrar só os produtos com alerta"><div class="kpi-rot">Com alerta</div><div class="kpi-val">${comAlerta}</div><div class="kpi-sub">fora os avisos informativos</div></div>
        <div class="kpi"><div class="kpi-rot">Faturamento 12 meses</div><div class="kpi-val">${fmtBRL(fat)}</div><div class="kpi-sub">comandas, produtos ativos</div></div>`;
    $('kpis').querySelectorAll('.kpi.clicavel').forEach((k) => k.addEventListener('click', () => {
        garantirOpcaoAlerta(k.dataset.alerta);
        $('fAlerta').value = k.dataset.alerta;
        renderVenda();
    }));
}
function garantirOpcaoAlerta(k) {
    if (k === '*' || [...$('fAlerta').options].some((o) => o.value === k)) return;
    $('fAlerta').insertAdjacentHTML('beforeend', `<option value="${k}">Só: ${esc(TIPOS_ALERTA[k])}</option>`);
}

function renderVenda() {
    const lista = ordenar(filtrarVenda());
    renderKpis(lista);
    document.querySelectorAll('#tabelaVenda th[data-ord]').forEach((th) => {
        th.classList.toggle('ord-asc', th.dataset.ord === st.ord.col && st.ord.dir === 1);
        th.classList.toggle('ord-desc', th.dataset.ord === st.ord.col && st.ord.dir === -1);
    });
    $('corpoVenda').innerHTML = lista.length
        ? lista.map(htmlLinhaVenda).join('')
        : '<tr><td colspan="18" class="vazio">Nenhum produto com esses filtros.</td></tr>';
    const selVis = lista.filter((p) => st.sel.has(p.id)).length;
    $('selTodos').checked = lista.length > 0 && selVis === lista.length;
    $('selTodos').indeterminate = selVis > 0 && selVis < lista.length;
    $('rodapeVenda').textContent = `${lista.length} produto(s) na lista` +
        (st.sel.size ? ` · ${st.sel.size} selecionado(s)` : '') +
        ' · Vendas e faturamento vêm das comandas (abertas e fechadas) e não contam as comandas de ESTOQUE. Custo e preço podem ser digitados com vírgula; Enter desce para a linha de baixo.';
}

// ---------- Edição na linha (aba venda) ----------
function aoEditar(ev) {
    const el = ev.target;
    const tr = el.closest('tr[data-id]');
    if (!tr || !el.dataset.campo) return;
    const p = achar(tr.dataset.id);
    const campo = el.dataset.campo;
    if (campo === 'grupo_sub') mudarGrupo(p, el.value);
    else if (campo === 'inativo') registrarMudanca(p, campo, !el.checked);
    else if (campo === 'codigo_barras') registrarMudanca(p, campo, el.value.trim() || null);
    else if (campo === 'descricao') {
        const nome = el.value.replace(/\s+/g, ' ').trim();
        const outro = nome && st.produtos.find((x) => x.id !== p.id && semAcento(val(x, 'descricao')).trim() === semAcento(nome));
        if (nome.length < 2 || /^REC\/ATIVIDADE/i.test(nome) || outro) {
            el.classList.add('invalido');
            toast(outro ? `Já existe outro item com o nome "${esc(outro.descricao)}" (código ${outro.codigo}).` : 'Nome inválido (mínimo 2 letras; não pode começar com REC/ATIVIDADE).', 'erro', 5000);
            return;
        }
        el.classList.remove('invalido');
        el.value = nome;
        el.title = nome;
        registrarMudanca(p, campo, nome);
    }
    else {
        let novo = lerDecimal(el.value);
        if (Number.isNaN(novo) || (novo !== null && novo < 0)) {
            el.classList.add('invalido');
            toast('Valor inválido. Use números, por exemplo 4,50.', 'erro', 3000);
            return;
        }
        novo = novo === null ? null : r2(novo);
        el.classList.remove('invalido');
        el.value = novo === null ? '' : (campo === 'estoque_minimo' ? fmtQtd(novo) : fmtNum(novo));
        registrarMudanca(p, campo, novo);
    }
    atualizarLinha(tr, p);
    renderKpis(filtrarVenda());
    renderPendente();
}

// Enter desce para a mesma coluna da linha de baixo; Esc desfaz o que foi digitado
function aoTeclar(ev) {
    if (ev.key !== 'Enter' && ev.key !== 'Escape') return;
    const el = ev.target;
    if (!el.classList.contains('ed')) return;
    if (ev.key === 'Escape') {
        const p = achar(el.closest('tr').dataset.id);
        const c = el.dataset.campo;
        const v = val(p, c);
        el.value = v === null ? '' : (c === 'codigo_barras' || c === 'descricao') ? v : c === 'estoque_minimo' ? fmtQtd(v) : fmtNum(v);
        el.classList.remove('invalido');
        el.blur();
        return;
    }
    ev.preventDefault();
    const prox = el.closest('tr').nextElementSibling?.querySelector(`[data-campo="${el.dataset.campo}"]`);
    el.blur();  // dispara o "change"
    if (prox) { prox.focus(); prox.select?.(); }
}

// ============================================================
// ABA: FUNCIONÁRIOS
// ============================================================
function dadosFunc() {
    const porNome = new Map(st.saidas.map((s) => [semAcento(s.nome), s]));
    return st.produtos.filter(ehFunc).map((p) => {
        const nome = nomeFunc(p);
        const s = porNome.get(semAcento(nome));
        const al = [];
        const g = Number(val(p, 'grupo'));
        const inat = val(p, 'inativo');
        const n90 = s ? Number(s.ult_90d) : 0;
        if (!inat && g === 0) al.push({ t: 'aviso', txt: 'Ativo no grupo 0', dica: 'Está ativo, mas no grupo de desligados (0). Use "Reativar" (vai para 2.9) ou "Desligar".' });
        if (inat && g === 2) al.push({ t: 'aviso', txt: 'Inativo no grupo 2', dica: 'Está inativo, mas no grupo de ativos (2.9). Use "Desligar" para mover para 0.9, se ele saiu.' });
        if (inat && n90 > 0) al.push({ t: 'erro', txt: 'Inativo com saídas', dica: `Está inativo, mas foi responsável por ${n90} saída(s) nos últimos 90 dias.` });
        if (!inat && n90 === 0) al.push({ t: 'info', txt: 'Sem saídas 90d', dica: s ? `Última saída em ${fmtData(s.ultima)}.` : 'Nenhuma saída de embarcação com este nome.' });
        if (codigosDup.has(Number(p.codigo))) al.push({ t: 'erro', txt: 'Código duplicado', dica: `O código ${p.codigo} é usado por mais de um item.` });
        return { p, nome, s, al };
    });
}

function htmlAcoesFunc(p) {
    if (!st.podeEditar) return '';
    const inat = val(p, 'inativo');
    const g = Number(val(p, 'grupo')), s = Number(val(p, 'sub_grupo'));
    const desligado = inat && g === 0 && s === 9;
    const ativo29 = !inat && g === 2 && s === 9;
    return `<div class="acoes">
        <button class="btn-mini btn-perigo" data-acao="desligar" ${desligado ? 'disabled' : ''} title="Marca como inativo e move para o grupo 0.9 (desligados)">Desligar</button>
        <button class="btn-mini" data-acao="inativar" ${inat ? 'disabled' : ''} title="Marca como inativo e não mexe no grupo">Só inativar</button>
        <button class="btn-mini btn-ok" data-acao="reativar" ${ativo29 ? 'disabled' : ''} title="Marca como ativo e move para o grupo 2.9 (funcionários ativos)">Reativar</button>
        ${st.pend.has(p.id) ? '<button class="btn-mini" data-acao="desfazer" title="Desfazer as alterações não gravadas deste funcionário">↶ Desfazer</button>' : ''}
    </div>`;
}

function renderFunc() {
    const todos = dadosFunc();
    const busca = semAcento($('fBuscaFunc').value.trim());
    const filtro = $('fStatusFunc').value;
    const lista = todos.filter((f) => {
        const inat = val(f.p, 'inativo');
        if (busca && !semAcento(`${f.nome} ${f.p.codigo}`).includes(busca)) return false;
        if (filtro === 'ativos' && inat) return false;
        if (filtro === 'inativos' && !inat) return false;
        if (filtro === 'alerta' && !f.al.some((a) => a.t !== 'info')) return false;
        return true;
    }).sort((a, b) => (a.p.inativo - b.p.inativo) || (new Date(b.s?.ultima || 0) - new Date(a.s?.ultima || 0)) || a.nome.localeCompare(b.nome));

    const ativos = todos.filter((f) => !val(f.p, 'inativo'));
    $('kpisFunc').innerHTML = `
        <div class="kpi"><div class="kpi-rot">Ativos no cadastro</div><div class="kpi-val">${ativos.length}</div><div class="kpi-sub">de ${todos.length} cadastrados</div></div>
        <div class="kpi"><div class="kpi-rot">Com saídas em 90 dias</div><div class="kpi-val">${todos.filter((f) => f.s && Number(f.s.ult_90d) > 0).length}</div><div class="kpi-sub">responsáveis por saída de embarcação</div></div>
        <div class="kpi kpi-alerta"><div class="kpi-rot">Cadastro a conferir</div><div class="kpi-val">${todos.filter((f) => f.al.some((a) => a.t !== 'info')).length}</div><div class="kpi-sub">situação ou grupo inconsistente</div></div>`;

    const dis = st.podeEditar ? '' : 'disabled';
    $('corpoFunc').innerHTML = lista.length ? lista.map((f) => {
        const inat = val(f.p, 'inativo');
        return `<tr data-id="${f.p.id}" class="${inat ? 'linha-inativa' : ''}">
            <td class="num">${esc(f.p.codigo)}</td>
            <td class="desc">${esc(f.nome)}</td>
            <td>${htmlSelGrupo(f.p)}</td>
            <td style="text-align:center"><input type="checkbox" class="chk-ativo ${mudou(f.p, 'inativo') ? 'mudou' : ''}" data-campo="inativo" ${inat ? '' : 'checked'} ${dis} title="${inat ? 'Inativo' : 'Ativo'}"></td>
            <td class="num">${f.s ? fmtQtd(f.s.total) : '<span class="fraco">0</span>'}</td>
            <td class="num">${f.s && Number(f.s.ult_90d) ? fmtQtd(f.s.ult_90d) : '<span class="fraco">0</span>'}</td>
            <td class="num">${fmtData(f.s?.ultima)}</td>
            <td>${htmlAlertas(f.al)}</td>
            <td>${htmlAcoesFunc(f.p)}</td>
        </tr>`;
    }).join('') : '<tr><td colspan="9" class="vazio">Nenhum funcionário com esses filtros.</td></tr>';

    // Nomes que aparecem nas saídas recentes e não batem com nenhum cadastro
    const cadastrados = new Set(todos.map((f) => semAcento(f.nome)));
    const soltos = st.saidas.filter((s) => Number(s.ult_90d) > 0 && !cadastrados.has(semAcento(s.nome)))
        .sort((a, b) => Number(b.ult_90d) - Number(a.ult_90d));
    $('caixaSemCadastro').innerHTML = soltos.length ? `
        <h4>Nomes nas saídas dos últimos 90 dias sem cadastro de funcionário</h4>
        <p>Podem ser usuários administrativos (ADM), apelidos ou grafias diferentes (ex.: RONI × RONE) ou funcionários ainda não cadastrados.</p>
        <div class="lista-nomes">${soltos.map((s) => `<span title="Última saída: ${fmtData(s.ultima)}">${esc(s.nome)} · ${s.ult_90d} saída(s)</span>`).join('')}</div>` : '';
    return lista;
}

function aoAgirFunc(ev) {
    const tr = ev.target.closest('tr[data-id]');
    if (!tr) return;
    const p = achar(tr.dataset.id);
    const acao = ev.target.dataset?.acao;
    if (ev.type === 'click' && acao) {
        if (acao === 'desligar') { registrarMudanca(p, 'inativo', true); mudarGrupo(p, '0.9'); }
        else if (acao === 'inativar') registrarMudanca(p, 'inativo', true);
        else if (acao === 'reativar') { registrarMudanca(p, 'inativo', false); mudarGrupo(p, '2.9'); }
        else if (acao === 'desfazer') st.pend.delete(p.id);
    } else if (ev.type === 'change') {
        const campo = ev.target.dataset?.campo;
        if (campo === 'grupo_sub') mudarGrupo(p, ev.target.value);
        else if (campo === 'inativo') registrarMudanca(p, 'inativo', !ev.target.checked);
        else return;
    } else return;
    renderFunc();
    renderPendente();
}

// ============================================================
// ABA: ITENS INTERNOS (preço bloqueado; só o grupo muda)
// ============================================================
function renderInternos() {
    const lista = st.produtos.filter((p) => !ehVenda(p) && !ehFunc(p))
        .sort((a, b) => (Number(a.grupo) - Number(b.grupo)) || (Number(a.sub_grupo) - Number(b.sub_grupo)) || semAcento(a.descricao).localeCompare(semAcento(b.descricao)));
    $('corpoInternos').innerHTML = lista.map((p) => {
        const vaiVender = Number(val(p, 'grupo')) === 1;
        return `<tr data-id="${p.id}" class="${p.inativo ? 'linha-inativa' : ''}">
            <td class="num">${esc(p.codigo)}</td>
            <td class="desc">🔒 ${esc(p.descricao)}${vaiVender ? ' <span class="al al-aviso" title="Depois de gravar, o item vira produto de venda e o preço passa a ser editável. Cuidado: o preço dele hoje é um marcador (+1/−1).">Vai virar produto de venda</span>' : ''}</td>
            <td>${htmlSelGrupo(p)}</td>
            <td class="num">${p.preco_venda === null ? '—' : fmtNum(p.preco_venda, 0)}</td>
            <td>${p.inativo ? 'Inativo' : 'Ativo'}</td>
            <td class="num">${p.fat_12m ? fmtBRL(p.fat_12m) : '<span class="fraco">—</span>'}</td>
            <td class="num">${fmtData(p.ult_venda)}</td>
        </tr>`;
    }).join('');
}
function aoMudarInterno(ev) {
    const tr = ev.target.closest('tr[data-id]');
    if (!tr || ev.target.dataset?.campo !== 'grupo_sub') return;
    mudarGrupo(achar(tr.dataset.id), ev.target.value);
    renderInternos();
    renderPendente();
}

// ============================================================
// PENDÊNCIAS, REVISÃO E GRAVAÇÃO
// ============================================================
function renderPendente() {
    const n = st.pend.size;
    const campos = [...st.pend.values()].reduce((s, pe) => s + Object.keys(pe).length, 0);
    $('barraPendente').hidden = n === 0;
    $('textoPendente').innerHTML = `✏️ <strong>${n}</strong> item(ns) com alteração (${campos} campo(s)) ainda <strong>não gravada(s)</strong>.` +
        (st.gravacao && st.ambiente !== 'production' ? ' <span class="tag-prod">grava na PRODUÇÃO</span>' : '');
    $('btnRevisar').disabled = !st.podeEditar;
}

function fmtCampo(campo, v) {
    if (campo === 'inativo') return v ? 'Inativo' : 'Ativo';
    if (campo === 'familia') return `${(FAMILIA[v] || FAMILIA[0]).icone} ${(FAMILIA[v] || FAMILIA[0]).nome}`;
    if (campo === 'codigo_barras') return v ? esc(v) : '—';
    if (campo === 'descricao') return esc(v);
    if (campo === 'estoque_minimo') return v === null ? '—' : fmtQtd(v);
    return v === null ? '—' : fmtBRL(v);
}

function abrirRevisao() {
    const linhas = [];
    for (const [id, pe] of st.pend) {
        const p = achar(id);
        const nome = esc(p.descricao);
        if ('grupo' in pe || 'sub_grupo' in pe) {
            const de = textoGrupo(origCampo(p, 'grupo'), origCampo(p, 'sub_grupo'));
            const para = textoGrupo(val(p, 'grupo'), val(p, 'sub_grupo'));
            linhas.push(`<tr><td>${nome}</td><td>Grupo</td><td class="num">${esc(de)}</td><td class="num"><strong>${esc(para)}</strong></td><td></td></tr>`);
        }
        for (const campo of CAMPOS_ED.filter((c) => c in pe && c !== 'grupo' && c !== 'sub_grupo')) {
            const de = origCampo(p, campo), para = pe[campo];
            let variacao = '';
            if (['custo', 'preco_venda'].includes(campo) && de > 0 && para !== null) {
                const v = ((para - de) / de) * 100;
                variacao = `<span class="${v >= 0 ? 'var-mais' : 'var-menos'}">${v >= 0 ? '+' : ''}${fmtPct(v)}</span>`;
            }
            linhas.push(`<tr><td>${nome}</td><td>${NOME_CAMPO[campo]}</td><td class="num">${fmtCampo(campo, de)}</td><td class="num"><strong>${fmtCampo(campo, para)}</strong></td><td class="num">${variacao}</td></tr>`);
        }
    }
    $('corpoRevisao').innerHTML = linhas.join('');
    const prod = st.gravacao && st.ambiente !== 'production';
    $('dicaRevisao').innerHTML = (prod ? '<strong class="txt-perigo">⚠️ Isto grava no banco de PRODUÇÃO (o mesmo do Access) e vale na hora.</strong><br>' : '') +
        'Confira antes de gravar. Se algum item tiver sido alterado no Access depois que esta tela abriu, <strong>nada</strong> é gravado e a tela avisa.';
    $('modalRevisar').hidden = false;
}

async function salvar() {
    const alteracoes = [...st.pend].map(([id, pe]) => {
        const p = achar(id);
        const campos = {};
        for (const campo of Object.keys(pe)) campos[campo] = { de: origCampo(p, campo), para: pe[campo] };
        return { id, campos };
    });
    const btn = $('btnConfirmarSalvar');
    btn.disabled = true;
    btn.textContent = 'Gravando...';
    try {
        const r = await fetch('/api/produtos', {
            method: 'PUT', credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ alteracoes }),
        });
        if (r.status === 401) { window.location.href = '/'; return; }
        const d = await r.json();
        if (r.ok && d.sucesso) {
            st.pend.clear();
            $('modalRevisar').hidden = true;
            toast(`✅ ${d.gravados} item(ns) gravado(s) no banco.` + ' No Access, atualize a tela (F5) para ver.', 'ok', 7000);
            await carregar();
        } else if (r.status === 409) {
            // Atualiza a base dos itens em conflito com o valor atual do banco
            for (const atual of d.conflitos || []) {
                const p = achar(atual.id);
                if (!p) continue;
                const pe = st.pend.get(atual.id) || {};
                Object.assign(p, atual);
                st.pend.delete(atual.id);
                for (const [campo, v] of Object.entries(pe)) registrarMudanca(p, campo, v);
                limparPendInvalida(p);
            }
            $('modalRevisar').hidden = true;
            renderTudo();
            const nomes = (d.conflitos || []).map((c) => esc(c.descricao)).join(', ');
            toast(`⚠️ ${esc(d.mensagem)}<br><br>Alterados por fora: <strong>${nomes}</strong>.<br>A tela foi atualizada com os valores atuais. Confira e salve de novo.`, 'aviso', 15000);
        } else {
            toast(`⚠️ ${esc(d.mensagem || 'Erro ao gravar')}`, r.status === 503 ? 'aviso' : 'erro', 10000);
        }
    } catch (e) {
        toast('Erro de conexão ao gravar: ' + esc(e.message), 'erro');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Gravar no banco';
    }
}

// ============================================================
// REAJUSTE EM LOTE
// ============================================================
function alvoLote() {
    const filtrados = filtrarVenda();
    const sel = filtrados.filter((p) => st.sel.has(p.id));
    return sel.length ? { lista: sel, desc: `${sel.length} produto(s) selecionado(s)` } : { lista: filtrados, desc: `todos os ${filtrados.length} produto(s) da lista filtrada (nenhum selecionado)` };
}
function arredondar(v, modo) {
    if (!modo || v === null) return v;
    if (modo === '0.10') return Math.ceil(Math.round(v * 1000) / 100) / 10;
    if (modo === '0.00') return Math.ceil(r2(v));
    if (modo === '0.50') return Math.ceil(r2(v) * 2) / 2;
    const fim = Number(modo);
    let c = Math.floor(v) + fim;
    if (c < r2(v)) c += 1;
    return r2(c);
}
function calcLote(p) {
    const campo = $('loteCampo').value, op = $('loteOp').value;
    const x = lerDecimal($('loteValor').value);
    const atual = val(p, campo);
    if (x === null || Number.isNaN(x)) return { atual, novo: null };
    let novo;
    if (op === 'pct') novo = atual === null ? null : atual * (1 + x / 100);
    else if (op === 'soma') novo = atual === null ? null : atual + x;
    else if (op === 'fixo') novo = x;
    else if (op === 'margem') {
        if (campo !== 'preco_venda' || x >= 100) return { atual, novo: null };
        const custo = custoValido(p) ? val(p, 'custo') : null;
        novo = custo === null ? null : custo / (1 - x / 100);
    }
    if (novo !== null) novo = r2(Math.max(0, novo));
    if (campo === 'preco_venda') novo = arredondar(novo, $('loteArred').value);
    return { atual, novo };
}
function previaLote() {
    const { lista, desc } = alvoLote();
    const campo = $('loteCampo').value, op = $('loteOp').value;
    $('loteAlvo').innerHTML = `Vai aplicar em: <strong>${esc(desc)}</strong>.`;
    $('loteArred').disabled = campo !== 'preco_venda';
    const exp = {
        pct: 'Ex.: 8 aumenta 8%; −5 diminui 5%.',
        soma: 'Ex.: 0,50 soma R$ 0,50; −1 tira R$ 1,00.',
        fixo: 'Todos os produtos ficam com o mesmo valor.',
        margem: campo === 'preco_venda' ? 'Preço = custo ÷ (1 − margem). Ex.: margem 40% com custo R$ 3,00 → R$ 5,00. Produtos sem custo ficam como estão.' : 'Só serve para o preço de venda.',
    };
    $('loteExplica').textContent = exp[op];
    let validos = 0;
    $('corpoLote').innerHTML = lista.map((p) => {
        const { atual, novo } = calcLote(p);
        if (novo !== null && r2(novo) !== r2(atual ?? -1)) validos++;
        let margem = '—';
        if (novo !== null) {
            const preco = campo === 'preco_venda' ? novo : val(p, 'preco_venda');
            const custo = campo === 'custo' ? novo : (custoValido(p) ? val(p, 'custo') : null);
            if (custo !== null && preco > 0) margem = `<span class="${classeMargem(((preco - custo) / preco) * 100)}">${fmtPct(((preco - custo) / preco) * 100)}</span>`;
        }
        let variacao = '';
        if (novo !== null && atual > 0) {
            const v = ((novo - atual) / atual) * 100;
            variacao = `<span class="${v >= 0 ? 'var-mais' : 'var-menos'}">${v >= 0 ? '+' : ''}${fmtPct(v)}</span>`;
        }
        return `<tr><td>${esc(p.descricao)}</td><td class="num">${atual === null ? '—' : fmtBRL(atual)}</td><td class="num"><strong>${novo === null ? '<span class="fraco">sem mudança</span>' : fmtBRL(novo)}</strong></td><td class="num">${variacao}</td><td class="num">${margem}</td></tr>`;
    }).join('') || '<tr><td colspan="5" class="vazio">Nenhum produto.</td></tr>';
    $('btnAplicarLote').disabled = validos === 0;
    $('btnAplicarLote').textContent = validos ? `Aplicar na tela (${validos})` : 'Aplicar na tela';
}
function aplicarLote() {
    const { lista } = alvoLote();
    const campo = $('loteCampo').value;
    let n = 0;
    lista.forEach((p) => {
        const { novo } = calcLote(p);
        if (novo !== null) { registrarMudanca(p, campo, novo); n++; }
    });
    $('modalLote').hidden = true;
    renderVenda();
    renderPendente();
    toast(`🧮 Reajuste aplicado na tela em ${n} produto(s). Confira e clique em <strong>Revisar e salvar</strong>.`, 'ok', 7000);
}

// ============================================================
// EXPORTAR (CSV que abre direto no Excel)
// ============================================================
function baixarCSV(nome, cab, linhas) {
    const celula = (v) => {
        if (v === null || v === undefined) return '';
        if (typeof v === 'number') return String(r2(v)).replace('.', ',');
        const s = String(v);
        return /[";\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const txt = '﻿' + [cab, ...linhas].map((l) => l.map(celula).join(';')).join('\r\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([txt], { type: 'text/csv;charset=utf-8' }));
    a.download = `${nome}_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
function exportarVenda() {
    const lista = ordenar(filtrarVenda());
    baixarCSV('produtos',
        ['Código', 'Produto', 'Grupo', 'Subgrupo', 'Grupo (nome)', 'Custo', 'Preço venda', 'Margem %', 'Lucro/un', 'Markup %', 'Vendidos 12m', 'Entradas estoque 12m', 'Faturamento 12m', 'Última venda', 'Último preço vendido', 'Estoque mínimo', 'Estoque atual', 'Código de barras', 'Situação', 'Alertas', 'Alteração não gravada'],
        lista.map((p) => {
            const c = calc(p);
            return [Number(p.codigo), val(p, 'descricao'), val(p, 'grupo'), val(p, 'sub_grupo'), rotuloGrupo(p), c.custo, c.preco, c.margem, c.lucro, c.markup,
                num(p.qtd_12m), num(p.entradas_12m), num(p.fat_12m), p.ult_venda ? fmtData(p.ult_venda) : '', num(p.ult_preco), val(p, 'estoque_minimo'), num(p.estoque_atual),
                val(p, 'codigo_barras') || '', val(p, 'inativo') ? 'Inativo' : 'Ativo', alertasProduto(p).map((a) => a.txt).join(', '), st.pend.has(p.id) ? 'SIM' : ''];
        }));
}
function exportarFunc() {
    const lista = renderFunc();
    baixarCSV('funcionarios',
        ['Código', 'Funcionário', 'Grupo', 'Subgrupo', 'Grupo (nome)', 'Cadastro', 'Saídas total', 'Saídas 90 dias', 'Última saída', 'Alertas', 'Alteração não gravada'],
        lista.map((f) => [Number(f.p.codigo), f.nome, val(f.p, 'grupo'), val(f.p, 'sub_grupo'), rotuloGrupo(f.p), val(f.p, 'inativo') ? 'Inativo' : 'Ativo',
            f.s ? Number(f.s.total) : 0, f.s ? Number(f.s.ult_90d) : 0, f.s?.ultima ? fmtData(f.s.ultima) : '', f.al.map((a) => a.txt).join(', '), st.pend.has(f.p.id) ? 'SIM' : '']));
}

// ============================================================
// ETIQUETAS DE PREÇO (Família 1 = geladeira, 2 = balcão)
// Usa o preço e a família GRAVADOS no sistema (o que o caixa cobra).
// ============================================================
const POR_FOLHA = { 1: 16, 2: 14, 3: 14 };   // geladeira: A4 deitada 4×4 · balcão e freezer: A4 em pé 2×7
const radio = (nome) => document.querySelector(`input[name="${nome}"]:checked`).value;

function listaEtiquetas() {
    const quais = radio('etqQuais');
    const fonte = radio('etqFonte');
    let base = st.produtos.filter(ehVenda);
    if (fonte === 'selecionados') base = base.filter((p) => st.sel.has(p.id));
    else if (fonte === 'filtrados') base = filtrarVenda();
    else if (fonte === 'divergentes') base = base.filter(precoMudouGravado);
    base = base.filter((p) => !p.inativo);
    const fam = (p) => num(p.familia) ?? 0;
    const comPreco = base.filter((p) => num(p.preco_venda) > 0);
    const ordenar = (l) => l.sort((a, b) => semAcento(nomeEtiqueta(a.descricao)).localeCompare(semAcento(nomeEtiqueta(b.descricao))));
    return {
        gel: !['ambas', '1'].includes(quais) ? [] : ordenar(comPreco.filter((p) => fam(p) === 1)),
        bal: !['ambas', '2'].includes(quais) ? [] : ordenar(comPreco.filter((p) => fam(p) === 2)),
        frz: !['ambas', '3'].includes(quais) ? [] : ordenar(comPreco.filter((p) => fam(p) === 3)),
        semEtiqueta: base.filter((p) => fam(p) === 0),
        semPreco: base.filter((p) => fam(p) !== 0 && !(num(p.preco_venda) > 0)),
    };
}

// Preço GRAVADO diferente do preço da última venda (vendido nos últimos 12 meses): etiqueta da loja desatualizada.
function precoMudouGravado(p) {
    const up = num(p.ult_preco), pv = num(p.preco_venda);
    return up !== null && pv !== null && diasDesde(p.ult_venda) <= 365 && Math.abs(r2(up) - r2(pv)) >= 0.01;
}

function abrirEtiquetas(fonte) {
    $('nEtqSel').textContent = st.produtos.filter(ehVenda).filter((p) => st.sel.has(p.id)).length;
    $('nEtqFiltro').textContent = filtrarVenda().length;
    $('nEtqDiv').textContent = st.produtos.filter(ehVenda).filter((p) => !p.inativo && precoMudouGravado(p)).length;
    if (typeof fonte === 'string') {
        document.querySelector(`input[name="etqFonte"][value="${fonte}"]`).checked = true;
        document.querySelector('input[name="etqQuais"][value="ambas"]').checked = true;
    }
    if (radio('etqFonte') === 'selecionados' && !st.sel.size) document.querySelector('input[name="etqFonte"][value="todos"]').checked = true;
    previaEtiquetas();
    $('modalEtiquetas').hidden = false;
}

function previaEtiquetas() {
    const l = listaEtiquetas();
    const folhas = (n, f) => Math.ceil(n / POR_FOLHA[f]);
    let html = '';
    if (l.gel.length) html += `<div>🧊 <strong>Geladeira:</strong> ${l.gel.length} etiqueta(s) · ${folhas(l.gel.length, 1)} folha(s) A4 <em>deitada</em> (16 por folha)</div>`;
    if (l.bal.length) html += `<div>🛒 <strong>Balcão:</strong> ${l.bal.length} etiqueta(s) · ${folhas(l.bal.length, 2)} folha(s) A4 <em>em pé</em> (14 por folha)</div>`;
    if (l.frz.length) html += `<div>❄️ <strong>Freezer:</strong> ${l.frz.length} etiqueta(s) · ${folhas(l.frz.length, 3)} folha(s) A4 <em>em pé</em> (14 por folha, tamanho do balcão)</div>`;
    if (!l.gel.length && !l.bal.length && !l.frz.length) html += '<div class="previa-erro">Nenhuma etiqueta para imprimir com essas opções.</div>';
    if (l.semEtiqueta.length) {
        html += `<div class="previa-aviso">${l.semEtiqueta.length} produto(s) ativo(s) sem etiqueta definida (Família 0) ficam de fora: ` +
            `${l.semEtiqueta.slice(0, 6).map((p) => esc(p.descricao)).join(', ')}${l.semEtiqueta.length > 6 ? '…' : ''}. Use o botão 🧊/🛒/❄️ da coluna Grupo para definir.</div>`;
    }
    if (l.semPreco.length) html += `<div class="previa-aviso">${l.semPreco.length} produto(s) sem preço ficam de fora: ${l.semPreco.map((p) => esc(p.descricao)).join(', ')}.</div>`;
    const pendPreco = [...st.pend].filter(([, pe]) => 'preco_venda' in pe || 'familia' in pe).length;
    if (pendPreco) html += `<div class="previa-erro">⚠️ Há ${pendPreco} produto(s) com preço ou etiqueta alterados e ainda <strong>não gravados</strong>. A etiqueta sai com o valor gravado; grave antes, se quiser o valor novo.</div>`;
    $('previaEtiquetas').innerHTML = html;
    $('btnImprimirEtiquetas').disabled = !l.gel.length && !l.bal.length && !l.frz.length;
}

// Nome que vai na etiqueta: tira a palavra genérica do começo (CERVEJA, REFRI, PICOLE…), fica a marca.
// O nome no cadastro não muda.
// (BISCOITO, SALGADINHO e SUCO ficam: sem eles sobraria "RECHEADO", "MILHO", "GRANDE")
const GENERICOS = ['CERVEJA', 'CERV', 'C', 'REFRIGERANTE', 'REFRI', 'PICOLE', 'SORVETE', 'ENERGETICO', 'ENERG',
    'SALG', 'CHOCOLATE', 'CHOC', 'CHICLETE', 'BALA'];
function nomeEtiqueta(desc) {
    let nome = String(desc || '').replace(/\s+/g, ' ').trim();
    for (let i = 0; i < 2; i++) {   // até 2 palavras genéricas seguidas
        const m = nome.match(/^([^\s.]+)\.?\s+(.+)$/);
        if (!m || !GENERICOS.includes(semAcento(m[1]))) break;
        nome = m[2];
    }
    return nome;
}

function htmlFolhasEtiquetas(lista, fam) {
    const logo = `${location.origin}/img/logo-summer-nautica.png`;
    const preco = (p) => Number(p.preco_venda).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
    const folhas = [];
    for (let i = 0; i < lista.length; i += POR_FOLHA[fam]) {
        const etqs = lista.slice(i, i + POR_FOLHA[fam]).map((p) => `
            <div class="etq">
                <div class="nome"><span>${esc(nomeEtiqueta(p.descricao))}</span></div>
                <div class="baixo"><img src="${logo}" alt=""><span class="preco">${preco(p)}</span></div>
            </div>`).join('');
        folhas.push(`<section class="folha ${fam === 1 ? 'folha-gel' : 'folha-bal'}">${etqs}</section>`);
    }
    return folhas.join('');
}

function imprimirEtiquetas() {
    const l = listaEtiquetas();
    if (!l.gel.length && !l.bal.length && !l.frz.length) return;
    const janela = window.open('', '_blank');
    if (!janela) { toast('O navegador bloqueou a janela de impressão. Permita pop-ups para este site e tente de novo.', 'erro', 8000); return; }
    janela.document.write(`<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>Etiquetas de preço</title>
<style>
  @page geladeira { size: A4 landscape; margin: 10mm; }
  @page balcao { size: A4 portrait; margin: 13mm 13mm 15mm; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Calibri, 'Segoe UI', Arial, sans-serif; color: #111; background: #EEE; }
  .aviso-tela { font: 14px 'Segoe UI', Arial, sans-serif; background: #1F2937; color: #fff; padding: 10px 16px; position: sticky; top: 0; }
  .aviso-tela button { margin-left: 12px; padding: 4px 12px; font-size: 14px; cursor: pointer; }
  .folha { background: #fff; margin: 12px auto; display: grid; align-content: start; break-after: page; }
  .folha:last-child { break-after: auto; }
  .folha-gel { page: geladeira; width: 277mm; height: 189mm; grid-template-columns: repeat(4, 66mm); grid-auto-rows: 45mm; column-gap: 4.3mm; row-gap: 3mm; }
  .folha-bal { page: balcao; width: 184mm; height: 266mm; grid-template-columns: repeat(2, 89mm); grid-auto-rows: 35.5mm; column-gap: 6mm; row-gap: 1.5mm; }
  .etq { border: 0.3mm dashed #9A9A9A; display: grid; overflow: hidden; }
  .folha-gel .etq { grid-template-rows: 15mm 1fr; }
  .folha-bal .etq { grid-template-rows: 13mm 1fr; }
  .nome { display: flex; align-items: center; justify-content: center; padding: 0 2mm; overflow: hidden; border-bottom: 0.4mm solid #222; }
  .nome span { font-family: 'Bell MT', Georgia, 'Times New Roman', serif; white-space: nowrap; line-height: 1.05; text-align: center; }
  .folha-gel .nome span { font-size: 20pt; }
  .folha-bal .nome span { font-size: 21pt; }
  .baixo { display: flex; align-items: center; justify-content: space-between; gap: 2mm; padding: 0 2.5mm; }
  .baixo img { height: 60%; max-width: 45%; object-fit: contain; }
  .preco { font-weight: 700; white-space: nowrap; }
  .folha-gel .preco { font-size: 31pt; }
  .folha-bal .preco { font-size: 29pt; }
  @media print { body { background: #fff; } .aviso-tela { display: none; } .folha { margin: 0; } }
</style></head><body>
<div class="aviso-tela">${l.gel.length + l.bal.length + l.frz.length} etiqueta(s). As folhas de geladeira saem com a página deitada; as de balcão e freezer, em pé. Se a impressora não virar sozinha, imprima cada tipo separado.<button onclick="window.print()">Imprimir</button></div>
${htmlFolhasEtiquetas(l.gel, 1)}${htmlFolhasEtiquetas(l.bal, 2)}${htmlFolhasEtiquetas(l.frz, 3)}
<script>
  // Diminui a letra do nome até caber numa linha; se ainda não couber, deixa quebrar em 2 linhas
  function ajustar() {
    document.querySelectorAll('.nome span').forEach(function (s) {
      var caixa = s.parentElement, t = parseFloat(getComputedStyle(s).fontSize);
      while (s.scrollWidth > caixa.clientWidth - 4 && t > 13) { t -= 0.5; s.style.fontSize = t + 'px'; }
      if (s.scrollWidth > caixa.clientWidth - 4) { s.style.whiteSpace = 'normal'; while (s.scrollHeight > caixa.clientHeight && t > 9) { t -= 0.5; s.style.fontSize = t + 'px'; } }
    });
    // Diminui o preço até caber ao lado do logo
    document.querySelectorAll('.baixo').forEach(function (b) {
      var p = b.querySelector('.preco'), img = b.querySelector('img'), t = parseFloat(getComputedStyle(p).fontSize);
      while (img.getBoundingClientRect().width + p.scrollWidth + 14 > b.clientWidth && t > 14) { t -= 1; p.style.fontSize = t + 'px'; }
    });
  }
  var imgs = Array.prototype.slice.call(document.images);
  Promise.all(imgs.map(function (i) { return i.complete ? 0 : new Promise(function (r) { i.onload = i.onerror = r; }); }))
    .then(function () { ajustar(); setTimeout(function () { window.print(); }, 300); });
<\/script></body></html>`);
    janela.document.close();
    $('modalEtiquetas').hidden = true;
}

// ============================================================
// CADASTRO DE ITEM NOVO (grava na hora, depois de confirmar)
// ============================================================
const tipoNovo = () => document.querySelector('input[name="novoTipo"]:checked').value;
const NOME_TIPO = { venda: 'produto de venda', func: 'funcionário', interno: 'item interno' };

function opcoesGrupoNovo(tipo) {
    if (tipo === 'func') return [{ g: 2, opts: [['2.9', textoGrupo(2, 9)]] }];
    const grupos = tipo === 'venda' ? [1] : ORDEM_GRUPOS.filter((g) => g !== 1 && g !== 0);
    return grupos.map((g) => ({
        g,
        opts: Object.keys(LEGENDA[g].subs)
            .filter((s) => !(g === 2 && s === '9'))   // 2.9 é só de funcionários
            .map((s) => [`${g}.${s}`, textoGrupo(g, s)]),
    })).filter((x) => x.opts.length);
}

function abrirNovo(tipo) {
    if (!st.podeEditar) return;
    document.querySelector(`input[name="novoTipo"][value="${tipo}"]`).checked = true;
    ['novoNome', 'novoPreco', 'novoCusto', 'novoEstMin', 'novoBarras'].forEach((id) => { $(id).value = ''; });
    $('novoMarcador').value = '1';
    $('novoFamilia').dataset.tocado = '';
    prepararNovo();
    $('modalNovo').hidden = false;
    $('novoNome').focus();
}

function prepararNovo() {
    const tipo = tipoNovo();
    const grupos = opcoesGrupoNovo(tipo);
    const sel = $('novoGrupo');
    const antes = sel.value;
    sel.innerHTML = grupos.map((x) => `<optgroup label="${x.g} · ${esc(LEGENDA[x.g].nome)}">${x.opts.map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('')}</optgroup>`).join('');
    // tenta manter a escolha anterior; no produto, usa o subgrupo filtrado na tela
    if ([...sel.options].some((o) => o.value === antes)) sel.value = antes;
    else if (tipo === 'venda' && $('fSub').value !== '') sel.value = `1.${$('fSub').value}`;
    sel.disabled = tipo === 'func';
    document.querySelectorAll('#modalNovo [data-so]').forEach((el) => { el.hidden = el.dataset.so !== tipo; });
    $('novoPrefixo').hidden = tipo !== 'func';
    $('rotNovoNome').textContent = tipo === 'func' ? 'Nome do funcionário' : tipo === 'venda' ? 'Nome do produto' : 'Nome do item interno';
    $('novoNome').placeholder = tipo === 'func' ? 'ex.: CARLOS' : tipo === 'venda' ? 'ex.: CERVEJA AMSTEL 269ml' : 'ex.: TAXA DE LIMPEZA';
    sugerirFamiliaNovo();
    previaNovo();
}
// Etiqueta sugerida: bebidas (1.0 e 1.1) na geladeira, o resto no balcão — até a pessoa escolher
function sugerirFamiliaNovo() {
    if ($('novoFamilia').dataset.tocado) return;
    const sub = Number(($('novoGrupo').value || '1.1').split('.')[1]);
    $('novoFamilia').value = sub <= 1 ? '1' : '2';
}

function dadosNovo() {
    const tipo = tipoNovo();
    let nome = $('novoNome').value.replace(/\s+/g, ' ').trim().replace(/^REC\/ATIVIDADE PART\.\s*/i, '');
    if (tipo === 'func') nome = nome.toUpperCase();
    const [grupo, sub] = $('novoGrupo').value.split('.').map(Number);
    return {
        tipo, nome, grupo, sub_grupo: sub,
        descricao: tipo === 'func' ? `REC/ATIVIDADE PART. ${nome}` : nome,
        preco_venda: lerDecimal($('novoPreco').value),
        custo: lerDecimal($('novoCusto').value),
        estoque_minimo: lerDecimal($('novoEstMin').value),
        codigo_barras: $('novoBarras').value.trim() || null,
        marcador: Number($('novoMarcador').value),
        familia: tipo === 'venda' ? Number($('novoFamilia').value) : 0,
    };
}

function previaNovo() {
    const d = dadosNovo();
    const erros = [];
    if (d.nome.length < 2) erros.push('Informe o nome.');
    if (d.tipo === 'venda') {
        if (d.preco_venda === null || Number.isNaN(d.preco_venda) || d.preco_venda <= 0) erros.push('Informe o preço de venda.');
        if (Number.isNaN(d.custo) || d.custo < 0) erros.push('Custo inválido.');
        if (Number.isNaN(d.estoque_minimo) || d.estoque_minimo < 0) erros.push('Estoque mínimo inválido.');
        if (d.codigo_barras && !/^[0-9A-Za-z.\-]{1,50}$/.test(d.codigo_barras)) erros.push('Código de barras só com números/letras.');
    }
    const igual = d.nome.length >= 2 && st.produtos.find((p) => semAcento(p.descricao).trim() === semAcento(d.descricao));
    const parecidos = !igual && d.nome.length >= 3
        ? st.produtos.filter((p) => semAcento(p.descricao).includes(semAcento(d.nome))).slice(0, 4) : [];
    let html = `<div><span class="previa-rot">Vai ser cadastrado como:</span> <strong>${esc(d.descricao || '—')}</strong></div>
        <div>${chipGrupo(d.grupo, d.sub_grupo, d.tipo === 'func')} · código automático (próximo: ${Math.max(0, ...st.produtos.map((p) => Number(p.codigo) || 0)) + 1}) · ativo</div>`;
    if (d.tipo === 'venda' && d.preco_venda > 0 && d.custo > 0) {
        const m = ((d.preco_venda - d.custo) / d.preco_venda) * 100;
        html += `<div>Margem: <span class="${classeMargem(m)}">${fmtPct(m)}</span> · lucro ${fmtBRL(d.preco_venda - d.custo)} por unidade</div>`;
    }
    if (d.tipo === 'interno') html += `<div>Marcador: <strong>${d.marcador > 0 ? '+1 (entrada)' : '−1 (saída)'}</strong></div>`;
    if (d.tipo === 'venda') html += `<div>Etiqueta: <strong>${fmtCampo('familia', d.familia)}</strong></div>`;
    if (igual) {
        erros.push(`Já existe "${igual.descricao}" (código ${igual.codigo}${igual.inativo ? ', inativo — reative em vez de criar outro' : ''}).`);
    } else if (parecidos.length) {
        html += `<div class="previa-aviso">Parecidos já cadastrados: ${parecidos.map((p) => `${esc(p.descricao)} (${p.codigo}${p.inativo ? ', inativo' : ''})`).join(' · ')}</div>`;
    }
    if (erros.length) html += `<div class="previa-erro">${erros.map(esc).join('<br>')}</div>`;
    $('previaNovo').innerHTML = html;
    $('btnCadastrar').disabled = erros.length > 0;
    const prod = st.gravacao && st.ambiente !== 'production';
    $('dicaNovo').innerHTML = !st.gravacao
        ? '🔒 Cópia local em modo somente leitura: o cadastro vai ser recusado.'
        : prod ? '<strong class="txt-perigo">⚠️ O cadastro é gravado na hora no banco de PRODUÇÃO (o mesmo do Access).</strong> No Access, atualize a tela para ver o item novo.'
            : 'O cadastro é gravado na hora.';
}

async function cadastrar() {
    const d = dadosNovo();
    if (!confirm(`Cadastrar ${NOME_TIPO[d.tipo]} "${d.descricao}" no grupo ${textoGrupo(d.grupo, d.sub_grupo)}?`)) return;
    const btn = $('btnCadastrar');
    btn.disabled = true;
    btn.textContent = 'Cadastrando...';
    try {
        const r = await fetch('/api/produtos', {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...d, descricao: d.nome }),
        });
        if (r.status === 401) { window.location.href = '/'; return; }
        const res = await r.json();
        if (!r.ok || !res.sucesso) { toast(`⚠️ ${esc(res.mensagem || 'Erro ao cadastrar')}`, r.status === 503 || r.status === 409 ? 'aviso' : 'erro', 10000); return; }
        $('modalNovo').hidden = true;
        toast(`✅ Cadastrado: <strong>${esc(res.descricao)}</strong> (código ${res.codigo}).` + ' No Access, atualize a tela (F5) para ver.', 'ok', 8000);
        await carregar();
        // mostra o item novo na aba certa
        if (d.tipo === 'venda') {
            trocarAba('venda');
            $('fStatus').value = 'ativos'; $('fAlerta').value = ''; $('fSub').value = '';
            $('fBusca').value = d.nome;
            renderVenda();
        } else if (d.tipo === 'func') {
            trocarAba('func');
            $('fBuscaFunc').value = d.nome;
            renderFunc();
        } else trocarAba('internos');
    } catch (e) {
        toast('Erro de conexão ao cadastrar: ' + esc(e.message), 'erro');
    } finally {
        btn.disabled = false;
        btn.textContent = 'Cadastrar';
    }
}

// ============================================================
// ABAS E EVENTOS
// ============================================================
function trocarAba(aba) {
    st.aba = aba;
    document.querySelectorAll('.aba').forEach((b) => b.classList.toggle('active', b.dataset.aba === aba));
    $('abaVenda').hidden = aba !== 'venda';
    $('abaFunc').hidden = aba !== 'func';
    $('abaInternos').hidden = aba !== 'internos';
}

document.addEventListener('DOMContentLoaded', () => {
    const usuario = lerLocal('usuario', null);
    if (!usuario) { window.location.href = '/'; return; }
    $('nomeUsuario').textContent = usuario.nome;
    $('btnLogout').addEventListener('click', async () => {
        if (st.pend.size && !confirm('Há alterações não gravadas. Sair mesmo assim?')) return;
        try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch { /* ignora */ }
        try { localStorage.removeItem('usuario'); } catch { /* ignora */ }
        st.pend.clear();
        window.location.href = '/';
    });

    // Legenda (aberta na primeira vez)
    $('legenda').hidden = !lerLocal('prod_legenda_aberta', true);
    $('btnLegenda').addEventListener('click', () => {
        $('legenda').hidden = !$('legenda').hidden;
        gravarLocal('prod_legenda_aberta', !$('legenda').hidden);
    });
    $('btnRecarregar').addEventListener('click', () => {
        if (st.pend.size && !confirm('Recarregar busca os valores atuais do banco (inclusive o que foi mudado no Access) e mantém suas alterações não gravadas. Continuar?')) return;
        carregar();
    });

    document.querySelectorAll('.aba').forEach((b) => b.addEventListener('click', () => trocarAba(b.dataset.aba)));

    // Filtros
    let tBusca;
    $('fBusca').addEventListener('input', () => { clearTimeout(tBusca); tBusca = setTimeout(renderVenda, 150); });
    ['fSub', 'fStatus', 'fAlerta', 'fEtiqueta'].forEach((id) => $(id).addEventListener('change', renderVenda));
    $('fMargemMin').value = st.margemMin;
    $('fMargemMin').addEventListener('change', () => {
        const v = Number($('fMargemMin').value);
        st.margemMin = Number.isFinite(v) && v >= 0 && v < 100 ? v : 30;
        $('fMargemMin').value = st.margemMin;
        gravarLocal('prod_margem_min', st.margemMin);
        renderVenda();
    });
    Object.keys(TIPOS_ALERTA).forEach(garantirOpcaoAlerta);

    // Ordenação
    document.querySelectorAll('#tabelaVenda th[data-ord]').forEach((th) => th.addEventListener('click', () => {
        const col = th.dataset.ord;
        st.ord = { col, dir: st.ord.col === col ? -st.ord.dir : (['descricao', 'codigo', 'sub', 'codigo_barras'].includes(col) ? 1 : -1) };
        renderVenda();
    }));

    // Edição e seleção (aba venda)
    const corpo = $('corpoVenda');
    corpo.addEventListener('change', (ev) => {
        if (ev.target.classList.contains('sel')) {
            const id = Number(ev.target.closest('tr').dataset.id);
            if (ev.target.checked) st.sel.add(id); else st.sel.delete(id);
            ev.target.closest('tr').classList.toggle('linha-sel', ev.target.checked);
            const lista = filtrarVenda();
            const selVis = lista.filter((p) => st.sel.has(p.id)).length;
            $('selTodos').checked = selVis === lista.length;
            $('selTodos').indeterminate = selVis > 0 && selVis < lista.length;
            return;
        }
        aoEditar(ev);
    });
    corpo.addEventListener('keydown', aoTeclar);
    corpo.addEventListener('click', (ev) => {
        const b = ev.target.closest('.btn-fam');
        if (b && !b.disabled) trocarFamilia(b);
    });
    corpo.addEventListener('focusin', (ev) => { if (ev.target.classList.contains('ed')) ev.target.select(); });
    $('selTodos').addEventListener('change', () => {
        const lista = filtrarVenda();
        lista.forEach((p) => ($('selTodos').checked ? st.sel.add(p.id) : st.sel.delete(p.id)));
        renderVenda();
    });

    // Funcionários e internos
    $('corpoFunc').addEventListener('click', aoAgirFunc);
    $('corpoFunc').addEventListener('change', aoAgirFunc);
    $('corpoInternos').addEventListener('change', aoMudarInterno);

    // Pendências
    $('btnDescartar').addEventListener('click', () => {
        if (!confirm('Descartar todas as alterações não gravadas?')) return;
        st.pend.clear();
        renderTudo();
    });
    $('btnRevisar').addEventListener('click', abrirRevisao);
    $('btnConfirmarSalvar').addEventListener('click', salvar);

    // Lote
    $('btnLote').addEventListener('click', () => { $('modalLote').hidden = false; previaLote(); $('loteValor').focus(); });
    ['loteCampo', 'loteOp', 'loteArred'].forEach((id) => $(id).addEventListener('change', previaLote));
    $('loteValor').addEventListener('input', previaLote);
    $('btnAplicarLote').addEventListener('click', aplicarLote);

    // Cadastro de item novo
    $('btnNovo').addEventListener('click', () => abrirNovo(st.aba === 'func' ? 'func' : st.aba === 'internos' ? 'interno' : 'venda'));
    document.querySelectorAll('.btn-novo').forEach((b) => b.addEventListener('click', () => abrirNovo(b.dataset.tipo)));
    document.querySelectorAll('input[name="novoTipo"]').forEach((r) => r.addEventListener('change', prepararNovo));
    ['novoNome', 'novoPreco', 'novoCusto', 'novoEstMin', 'novoBarras'].forEach((id) => $(id).addEventListener('input', previaNovo));
    ['novoGrupo', 'novoMarcador'].forEach((id) => $(id).addEventListener('change', () => { sugerirFamiliaNovo(); previaNovo(); }));
    $('novoFamilia').addEventListener('change', () => { $('novoFamilia').dataset.tocado = '1'; previaNovo(); });

    // Etiquetas
    $('btnEtiquetas').addEventListener('click', () => abrirEtiquetas());
    $('btnEtiquetasDiv').addEventListener('click', () => abrirEtiquetas('divergentes'));
    document.querySelectorAll('#modalEtiquetas input').forEach((i) => i.addEventListener('change', previaEtiquetas));
    $('btnImprimirEtiquetas').addEventListener('click', imprimirEtiquetas);
    $('novoNome').addEventListener('keydown', (ev) => { if (ev.key === 'Enter' && !$('btnCadastrar').disabled) cadastrar(); });
    $('btnCadastrar').addEventListener('click', cadastrar);

    // Exportar
    $('btnExportar').addEventListener('click', exportarVenda);
    $('btnExportarFunc').addEventListener('click', exportarFunc);
    $('fBuscaFunc').addEventListener('input', renderFunc);
    $('fStatusFunc').addEventListener('change', renderFunc);

    // Fechar modais
    document.querySelectorAll('[data-fechar]').forEach((b) => b.addEventListener('click', () => { b.closest('.modal').hidden = true; }));
    document.querySelectorAll('.modal').forEach((m) => m.addEventListener('click', (ev) => { if (ev.target === m) m.hidden = true; }));
    document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') document.querySelectorAll('.modal').forEach((m) => { m.hidden = true; }); });

    // Aviso ao sair com alterações não gravadas
    window.addEventListener('beforeunload', (ev) => { if (st.pend.size) { ev.preventDefault(); ev.returnValue = ''; } });

    carregar();
});

// V.2611172000
