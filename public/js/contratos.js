// ============================================================
// CONTRATOS E COMPETÊNCIAS FISCAIS — V.2612090621
// Tela /contratos.html — menu "Financeiro → 📜 Contratos".
//
// A prévia vem do servidor (shared/contratos-core.js): o que a tela mostra é
// exatamente o que vai ser gravado — nunca há dois cálculos diferentes.
// ============================================================

const $ = (id) => document.getElementById(id);
const st = {
  pode: false, podeConferir: false,
  empresas: [], naturezas: [], embarcacoes: [],
  cliente: null, itens: [], contratos: [], atual: null,
};

const MODELOS = {
  ALLMAX: {
    rotulo: 'Cota ALLMAX',
    prazo: 60, tnuTotal: 16, qtdTnu: 1,
    itens: ['CESSAO_USO_COTA', 'ADMIN_COTA', 'HORA_MOTOR'],
    dica: 'Cessão de uso (1/60 ao mês, sem ISS), administração (serviço com ISS) e hora/motor.',
  },
  GUARDA: {
    rotulo: 'Guarda de embarcação',
    prazo: null, tnuTotal: null, qtdTnu: null,
    itens: ['GUARDA_EMBARCACAO'],
    dica: 'Prazo indeterminado: as competências são criadas mês a mês enquanto o contrato estiver ativo.',
  },
  LOTE: {
    rotulo: 'Venda de lote',
    prazo: null, tnuTotal: null, qtdTnu: null,
    itens: ['VENDA_LOTE'],
    dica: 'Documento único pela operação (NF-e ABI modelo 77). As parcelas são financiamento, não fatos geradores.',
  },
};

// ---------- utilidades ----------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vazio = (v) => v === null || v === undefined || v === '';
const moeda = (v) => Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dataBr = (v) => (v ? new Date(v).toLocaleDateString('pt-BR', { timeZone: 'UTC' }) : '—');
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
const compBr = (v) => {
  if (!v) return '—';
  const d = new Date(v);
  return `${MESES[d.getUTCMonth()]}/${d.getUTCFullYear()}`;
};

function aviso(texto, tipo = 'info') {
  $('ctrAviso').innerHTML = texto ? `<div class="aviso aviso-${tipo}">${texto}</div>` : '';
}

async function api(url, opcoes = {}) {
  const r = await fetch(url, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...opcoes });
  let d = {};
  try { d = await r.json(); } catch { /* resposta sem corpo */ }
  if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `Falha na requisição (${r.status})`);
  return d;
}

function trocarAba(nome) {
  document.querySelectorAll('.abas > .aba[data-aba]').forEach((b) => b.classList.toggle('active', b.dataset.aba === nome));
  $('abaLista').classList.toggle('oculto', nome !== 'lista');
  $('abaNovo').classList.toggle('oculto', nome !== 'novo');
  $('abaAgenda').classList.toggle('oculto', nome !== 'agenda');
}

// ============================================================
// CARGA INICIAL
// ============================================================
async function carregarOpcoes() {
  const d = await api('/api/contratos/opcoes');
  st.empresas = d.empresas || [];
  st.naturezas = d.naturezas || [];
  st.embarcacoes = d.embarcacoes || [];

  const opts = st.empresas.map((e) => `<option value="${e.id_empresa}">${esc(e.nome)}</option>`).join('');
  $('cEmpresa').innerHTML = `<option value="">Selecione...</option>${opts}`;
  $('fEmpresa').innerHTML = `<option value="">Todas as empresas</option>${opts}`;

  $('cEmbarcacao').innerHTML = '<option value="">Nenhuma</option>' + st.embarcacoes
    .map((b) => `<option value="${b.num_pb}">${b.num_pb} — ${esc(b.nome || 'sem nome')}${b.marca ? ` (${esc(b.marca)})` : ''}</option>`)
    .join('');
}

async function carregarPermissoes() {
  try {
    const d = await api('/api/usuarios/me/acessos');
    st.pode = d.total === true || d.acessos?.['fin.contratos'] === 'alterar';
    st.podeConferir = d.total === true || d.acessos?.['fin.contratos.conferir'] === 'sim';
  } catch { st.pode = false; st.podeConferir = false; }
}

// ============================================================
// ABA 1 — LISTA
// ============================================================
async function carregarContratos() {
  const p = new URLSearchParams();
  if ($('fBusca').value.trim()) p.set('busca', $('fBusca').value.trim());
  if ($('fEmpresa').value) p.set('empresa', $('fEmpresa').value);
  if ($('fStatus').value) p.set('status', $('fStatus').value);
  if ($('fConferido').value) p.set('conferido', $('fConferido').value);

  const corpo = $('tContratos').querySelector('tbody');
  corpo.innerHTML = '<tr><td colspan="10" class="vazio">Carregando...</td></tr>';
  try {
    const d = await api(`/api/contratos?${p}`);
    st.contratos = d.contratos || [];
    desenharLista();
  } catch (e) {
    corpo.innerHTML = `<tr><td colspan="10" class="vazio">Erro: ${esc(e.message)}</td></tr>`;
  }
}

function desenharLista() {
  const corpo = $('tContratos').querySelector('tbody');
  if (!st.contratos.length) {
    corpo.innerHTML = '<tr><td colspan="10" class="vazio">Nenhum contrato cadastrado ainda.</td></tr>';
    $('ctrResumoLista').innerHTML = '';
    return;
  }

  corpo.innerHTML = st.contratos.map((c) => `
    <tr data-id="${c.id_contrato}">
      <td>${c.id_contrato}</td>
      <td>${esc(c.empresa_nome || '—')}</td>
      <td>${esc(c.cliente_nome || `cliente ${c.codigo_cliente}`)}</td>
      <td>${esc(c.numero || '—')}${c.cota ? ` <span class="ctr-tag">${esc(c.cota)}</span>` : ''}</td>
      <td>${c.num_pb ? `${c.num_pb} ${esc(c.embarcacao_nome || '')}` : '—'}</td>
      <td>${dataBr(c.data_assinatura)}</td>
      <td class="num">${vazio(c.valor_total) ? '—' : moeda(c.valor_total)}</td>
      <td class="num">${c.competencias_pendentes ? `${c.competencias_pendentes}× · ${moeda(c.valor_pendente)}` : '—'}</td>
      <td><span class="ctr-status ctr-status-${esc(c.status)}">${esc(c.status)}</span>
          ${c.conferido ? '<span class="ctr-tag ctr-tag-ok">conferido</span>' : ''}</td>
      <td><button class="btn btn-mini" data-ver="${c.id_contrato}">abrir</button></td>
    </tr>
  `).join('');

  const totPend = st.contratos.reduce((a, c) => a + Number(c.valor_pendente || 0), 0);
  const naoConf = st.contratos.filter((c) => !c.conferido).length;
  $('ctrResumoLista').innerHTML = `
    <strong>${st.contratos.length}</strong> contrato(s) ·
    <strong>R$ ${moeda(totPend)}</strong> em competências ainda sem nota
    ${naoConf ? ` · <span class="ctr-alerta">${naoConf} não conferido(s)</span>` : ''}`;

  corpo.querySelectorAll('[data-ver]').forEach((b) => b.addEventListener('click', () => abrirDetalhe(b.dataset.ver)));
}

// ============================================================
// DETALHE
// ============================================================
async function abrirDetalhe(id) {
  $('mDetalhe').classList.remove('oculto');
  $('dCorpo').innerHTML = '<p class="vazio">Carregando...</p>';
  try {
    const d = await api(`/api/contratos/${id}`);
    st.atual = d;
    const c = d.contrato;
    $('dTitulo').textContent = `Contrato ${c.numero || c.id_contrato} — ${c.cliente_nome || ''}`;

    const porItem = {};
    (d.competencias || []).forEach((k) => { (porItem[k.id_item] ||= []).push(k); });

    $('dCorpo').innerHTML = `
      <div class="ctr-ficha">
        <div><span>Empresa</span><strong>${esc(c.empresa_nome || '—')}</strong></div>
        <div><span>CNPJ</span><strong>${esc(c.empresa_cnpj || '—')}</strong></div>
        <div><span>Cliente</span><strong>${esc(c.cliente_nome || '—')}</strong></div>
        <div><span>Assinatura</span><strong>${dataBr(c.data_assinatura)}</strong></div>
        <div><span>Início da fruição</span><strong>${dataBr(c.data_inicio_fruicao)}</strong></div>
        <div><span>Prazo</span><strong>${c.prazo_meses ? `${c.prazo_meses} meses` : 'indeterminado'}</strong></div>
        <div><span>Valor total</span><strong>${vazio(c.valor_total) ? '—' : `R$ ${moeda(c.valor_total)}`}</strong></div>
        <div><span>Embarcação / cota</span><strong>${c.num_pb ? `${c.num_pb} ${esc(c.embarcacao_nome || '')} · ${esc(c.cota || '')}` : '—'}</strong></div>
        <div><span>Participação</span><strong>${c.percentual_cota ? `${moeda(c.percentual_cota)}% (${c.qtd_tnu} de ${c.tnu_total} TNU)` : '—'}</strong></div>
        <div><span>Status</span><strong>${esc(c.status)}${c.conferido ? ' · conferido' : ''}</strong></div>
      </div>
      ${c.observacao ? `<p class="ctr-obs">${esc(c.observacao)}</p>` : ''}
      ${(d.itens || []).map((i) => desenharItemDetalhe(i, porItem[i.id_item] || [])).join('')}
    `;

    $('bConferir').textContent = c.conferido ? '↩️ Desfazer conferência' : '✔️ Marcar como conferido';
    $('bConferir').dataset.id = c.id_contrato;
    $('bConferir').dataset.estado = c.conferido ? 'sim' : 'nao';

    // O botão de editar só aparece enquanto a edição estiver liberada; quando
    // não estiver, o motivo fica escrito na tela, em vez de o botão sumir calado.
    const ed = d.edicao || {};
    $('bEditar').classList.toggle('oculto', !ed.liberada);
    $('bEditar').dataset.id = c.id_contrato;
    $('dTrava').textContent = ed.motivo || '';
    $('dTrava').classList.toggle('oculto', !ed.motivo);
  } catch (e) {
    $('dCorpo').innerHTML = `<p class="vazio">Erro: ${esc(e.message)}</p>`;
  }
}

// ============================================================
// EDIÇÃO — aberta enquanto o contrato não está conferido
//
// Regra do Diniz (10/12/2026): editar o cadastro é prerrogativa de quem
// confere. A tela abre os campos até o clique em "Marcar como conferido";
// depois basta desfazer a conferência para consertar qualquer barbeiragem.
// ============================================================

function campoEdicao(rotulo, id, valor, tipo = 'text', extra = '') {
  return `<label class="ctr-campo-edit"><span>${rotulo}</span>
    <input type="${tipo}" id="${id}" value="${valor ?? ''}" ${extra}></label>`;
}

function abrirEdicao() {
  const d = st.atual;
  if (!d) return;
  const c = d.contrato;
  const soData = (v) => (v ? String(v).slice(0, 10) : '');

  $('dCorpo').innerHTML = `
    <div class="ctr-edicao">
      <h4>Editando — nada é gravado até você salvar</h4>
      <div class="ctr-ficha-edit">
        ${campoEdicao('Número', 'eNumero', esc(c.numero || ''))}
        ${campoEdicao('Assinatura', 'eAssinatura', soData(c.data_assinatura), 'date')}
        ${campoEdicao('Início da fruição', 'eFruicao', soData(c.data_inicio_fruicao), 'date')}
        ${campoEdicao('Prazo (meses)', 'ePrazo', c.prazo_meses ?? '', 'number', 'min="1" max="480"')}
        ${campoEdicao('Valor total (R$)', 'eValor', c.valor_total ?? '', 'number', 'step="0.01" min="0"')}
        ${campoEdicao('Embarcação (PB)', 'ePb', c.num_pb ?? '', 'number')}
        ${campoEdicao('Cota', 'eCota', esc(c.cota || ''))}
        ${campoEdicao('TNU deste contrato', 'eQtdTnu', c.qtd_tnu ?? '', 'number', 'step="0.01" min="0"')}
        ${campoEdicao('TNU da embarcação', 'eTnuTotal', c.tnu_total ?? '', 'number', 'min="1"')}
      </div>
      <label class="ctr-campo-edit ctr-campo-largo"><span>Observação</span>
        <textarea id="eObs" rows="2">${esc(c.observacao || '')}</textarea></label>
      <p class="ctr-nota">Mudar o valor ou o prazo refaz o calendário de competências.
        O item da cessão acompanha o valor novo.</p>
      <div class="ctr-edicao-acoes">
        <button class="btn btn-pri" id="eSalvar">💾 Salvar o contrato</button>
        <button class="btn btn-sec" id="eCancelar">Cancelar</button>
      </div>

      <h4>Itens — é deles que a nota sai</h4>
      <div id="eItens">${(d.itens || []).map(linhaItemEdicao).join('')}</div>
      <div class="ctr-item-novo">
        <select id="eNovaNatureza">
          <option value="">acrescentar item…</option>
          ${(st.naturezas || []).map((n) => `<option value="${n.id_natureza}">${esc(n.nome)}</option>`).join('')}
        </select>
        <button class="btn btn-sec" id="eAddItem">+ Acrescentar</button>
      </div>
    </div>`;

  $('eSalvar').addEventListener('click', salvarContrato);
  $('eCancelar').addEventListener('click', () => abrirDetalhe(c.id_contrato));
  $('eAddItem').addEventListener('click', acrescentarItem);
  $('eItens').addEventListener('click', acaoNoItem);
}

function linhaItemEdicao(i) {
  return `
    <div class="ctr-item-edit" data-item="${i.id_item}">
      <strong>${esc(i.descricao)}</strong>
      <span class="ctr-tag">${esc(i.natureza_codigo)}</span>
      <label>Valor total <input type="number" step="0.01" class="iValorTotal" value="${i.valor_total ?? ''}"></label>
      <label>Valor mensal <input type="number" step="0.01" class="iValorMensal" value="${i.valor_mensal ?? ''}"></label>
      <label>Competências <input type="number" min="1" class="iQtd" value="${i.qtd_competencias ?? ''}"></label>
      <button class="btn btn-mini" data-acao="salvar" title="Salvar este item">💾</button>
      <button class="btn btn-mini btn-perigo" data-acao="remover" title="Remover este item">🗑️</button>
    </div>`;
}

async function recarregarEdicao(id) {
  st.atual = await api(`/api/contratos/${id}`);
  abrirEdicao();
}

async function salvarContrato() {
  const id = st.atual.contrato.id_contrato;
  const corpo = {
    numero: $('eNumero').value.trim(),
    dataAssinatura: $('eAssinatura').value,
    dataInicioFruicao: $('eFruicao').value,
    prazoMeses: $('ePrazo').value,
    valorTotal: $('eValor').value,
    numPb: $('ePb').value,
    cota: $('eCota').value.trim(),
    qtdTnu: $('eQtdTnu').value,
    tnuTotal: $('eTnuTotal').value,
    observacao: $('eObs').value.trim(),
  };
  try {
    const d = await api(`/api/contratos/${id}`, { method: 'PUT', body: JSON.stringify(corpo) });
    aviso(`✅ ${esc(d.mensagem)}${(d.avisos || []).length ? ' · ' + esc(d.avisos.join(' · ')) : ''}`, 'ok');
    await abrirDetalhe(id);
    await carregarContratos();
  } catch (e) {
    aviso(`❌ ${esc(e.message)}`, 'alerta');
  }
}

async function acrescentarItem() {
  const idNat = $('eNovaNatureza').value;
  if (!idNat) { aviso('Escolha a natureza do item que falta.', 'alerta'); return; }
  const id = st.atual.contrato.id_contrato;
  try {
    const d = await api(`/api/contratos/${id}/itens`, {
      method: 'POST',
      body: JSON.stringify({ idNatureza: idNat, valorTotal: st.atual.contrato.valor_total }),
    });
    aviso(`✅ ${esc(d.mensagem)}`, 'ok');
    await recarregarEdicao(id);
  } catch (e) {
    aviso(`❌ ${esc(e.message)}`, 'alerta');
  }
}

async function acaoNoItem(ev) {
  const bt = ev.target.closest('button[data-acao]');
  if (!bt) return;
  const linha = bt.closest('.ctr-item-edit');
  const idItem = linha.dataset.item;
  const id = st.atual.contrato.id_contrato;

  try {
    if (bt.dataset.acao === 'remover') {
      if (!confirm('Remover este item do contrato? As competências dele saem junto.')) return;
      const d = await api(`/api/contratos/${id}/itens/${idItem}`, { method: 'DELETE' });
      aviso(`✅ ${esc(d.mensagem)}`, 'ok');
    } else {
      const d = await api(`/api/contratos/${id}/itens/${idItem}`, {
        method: 'PUT',
        body: JSON.stringify({
          valorTotal: linha.querySelector('.iValorTotal').value,
          valorMensal: linha.querySelector('.iValorMensal').value,
          qtdCompetencias: linha.querySelector('.iQtd').value,
        }),
      });
      aviso(`✅ ${esc(d.mensagem)}`, 'ok');
    }
    await recarregarEdicao(id);
  } catch (e) {
    aviso(`❌ ${esc(e.message)}`, 'alerta');
  }
}

function desenharItemDetalhe(item, comps) {
  const pend = comps.filter((k) => k.situacao === 'PENDENTE');
  const disp = comps.filter((k) => k.situacao === 'DISPENSADA');
  const soma = (lista) => lista.reduce((a, k) => a + Number(k.valor), 0);

  const comissao = item.base_calculo === 'COMISSAO';
  const linhas = comps.length
    ? `<table class="tabela tabela-mini">
        <thead><tr><th>#</th><th>Competência</th>
          ${comissao ? '<th class="num">Movimentado</th>' : ''}
          <th class="num">Tributável</th><th>Situação</th></tr></thead>
        <tbody>${comps.map((k) => `
          <tr class="${k.situacao === 'DISPENSADA' ? 'ctr-dispensada' : ''}">
            <td>${k.numero || '—'}${k.de_total ? `/${k.de_total}` : ''}</td>
            <td>${compBr(k.competencia)}</td>
            ${comissao ? `<td class="num ctr-bruto">${moeda(k.valor_bruto)}</td>` : ''}
            <td class="num">${moeda(k.valor)}</td>
            <td title="${esc(k.motivo || '')}">${esc(k.situacao)}</td>
          </tr>`).join('')}</tbody>
      </table>`
    : '<p class="vazio">Este item não tem competência mensal (documento único ou no ato).</p>';

  return `
    <div class="ctr-item-detalhe">
      <h4>${esc(item.descricao)}
        <span class="ctr-tag">${esc(item.documento)}</span>
        <span class="ctr-tag ${item.iss_incide ? 'ctr-tag-iss' : 'ctr-tag-sem-iss'}">
          ${item.iss_incide ? `ISS item ${esc(item.item_lista_servico || '—')}` : 'sem ISS'}
        </span>
        ${item.base_calculo === 'COMISSAO' ? `<span class="ctr-tag ctr-tag-comissao">base ${moeda(item.percentual_comissao)}%</span>` : ''}
      </h4>
      <p class="ctr-resumo-item">
        ${pend.length} competência(s) a emitir · R$ ${moeda(soma(pend))}
        ${disp.length ? ` · ${disp.length} dispensada(s) (R$ ${moeda(soma(disp))})` : ''}
      </p>
      ${item.base_calculo === 'COMISSAO' && item.requisitos_comissao
        ? `<p class="ctr-nota ctr-nota-risco">${esc(item.requisitos_comissao)}</p>` : ''}
      ${item.natureza_observacao ? `<p class="ctr-nota">${esc(item.natureza_observacao)}</p>` : ''}
      ${linhas}
    </div>`;
}

// ============================================================
// ABA 2 — NOVO CONTRATO
// ============================================================
function aplicarModelo(nome) {
  if (nome === 'LIMPAR') {
    ['cNumero', 'cAssinatura', 'cCota', 'cQtdTnu', 'cValorTotal', 'cPrazo', 'cInicioFruicao', 'cObservacao', 'cClienteBusca']
      .forEach((id) => { $(id).value = ''; });
    $('cEmpresa').value = ''; $('cEmbarcacao').value = ''; $('cTnuTotal').value = '';
    st.cliente = null; st.itens = []; $('cClienteEscolhido').textContent = '';
    desenharItens(); $('cPrevia').innerHTML = '<p class="vazio">Preencha o formulário para ver as competências.</p>';
    return;
  }

  const m = MODELOS[nome];
  if (!m) return;
  if (m.prazo) $('cPrazo').value = m.prazo;
  if (m.tnuTotal) $('cTnuTotal').value = m.tnuTotal;
  if (m.qtdTnu) $('cQtdTnu').value = m.qtdTnu;
  $('blocoEmbarcacao').classList.toggle('oculto', nome === 'LOTE');

  // Empresa provável pelo tipo de negócio
  const porNome = (txt) => st.empresas.find((e) => e.nome.toUpperCase().includes(txt));
  const alvo = nome === 'ALLMAX' ? porNome('ALLMAX')
    : nome === 'GUARDA' ? porNome('SUMMER MENSALIDADES')
      : porNome('IMOBEM');
  if (alvo) $('cEmpresa').value = alvo.id_empresa;

  st.itens = m.itens
    .map((cod) => st.naturezas.find((n) => n.codigo === cod))
    .filter(Boolean)
    .map((n) => ({ idNatureza: n.id_natureza, descricao: n.nome, valorTotal: '', valorMensal: '', percentualRepasse: '' }));

  desenharItens();
  aviso(`Modelo <strong>${esc(m.rotulo)}</strong> aplicado. ${esc(m.dica)}`, 'info');
}

function desenharItens() {
  if (!st.itens.length) {
    $('cItens').innerHTML = '<p class="vazio">Nenhum item. Use um modelo acima ou adicione manualmente.</p>';
    return;
  }
  $('cItens').innerHTML = st.itens.map((it, k) => {
    const n = st.naturezas.find((x) => x.id_natureza === Number(it.idNatureza));
    const fracao = n?.regra_competencia === 'FRACAO_PRAZO';
    const mensal = n?.regra_competencia === 'MENSAL';
    return `
      <div class="ctr-item" data-k="${k}">
        <div class="ctr-item-topo">
          <select class="campo" data-campo="idNatureza">
            ${st.naturezas.map((x) => `<option value="${x.id_natureza}" ${x.id_natureza === Number(it.idNatureza) ? 'selected' : ''}>${esc(x.nome)}</option>`).join('')}
          </select>
          <button class="btn btn-mini btn-remover" data-remover="${k}" title="Remover item">×</button>
        </div>
        <input type="text" class="campo" data-campo="descricao" value="${esc(it.descricao)}" placeholder="Descrição no documento" maxlength="200">
        <div class="ctr-linha">
          ${fracao ? `<label class="ctr-mini">Valor total do item
            <input type="text" class="campo" data-campo="valorTotal" value="${esc(it.valorTotal)}" placeholder="usa o valor do contrato">
          </label>` : ''}
          ${mensal ? `<label class="ctr-mini">Valor mensal
            <input type="text" class="campo" data-campo="valorMensal" value="${esc(it.valorMensal)}" placeholder="540,44">
          </label>` : ''}
          ${mensal ? `<label class="ctr-mini">Repasse (%)
            <input type="number" class="campo" data-campo="percentualRepasse" value="${esc(it.percentualRepasse)}" step="0.01" min="0" max="100" placeholder="40">
          </label>` : ''}
        </div>
        <small class="ctr-nota-item">
          ${esc(n?.documento || '')} ·
          ${n?.iss_incide ? `com ISS (item ${esc(n.item_lista_servico || '—')})` : 'sem ISS'} ·
          ${esc(rotuloRegra(n?.regra_competencia))}
          ${n?.obrigatorio_desde ? ` · obrigatório desde ${dataBr(n.obrigatorio_desde)}` : ''}
        </small>
      </div>`;
  }).join('');

  $('cItens').querySelectorAll('[data-campo]').forEach((el) => {
    el.addEventListener('change', () => {
      const k = Number(el.closest('.ctr-item').dataset.k);
      st.itens[k][el.dataset.campo] = el.value;
      if (el.dataset.campo === 'idNatureza') {
        const n = st.naturezas.find((x) => x.id_natureza === Number(el.value));
        if (n) st.itens[k].descricao = n.nome;
        desenharItens();
      }
    });
  });
  $('cItens').querySelectorAll('[data-remover]').forEach((b) => b.addEventListener('click', () => {
    st.itens.splice(Number(b.dataset.remover), 1);
    desenharItens();
  }));
}

function rotuloRegra(r) {
  return ({
    FRACAO_PRAZO: 'fração do prazo (1/n ao mês)',
    MENSAL: 'uma competência por mês',
    POR_PARCELA: 'cada parcela é um fato gerador',
    NA_ESCRITURA: 'documento único na operação',
    NA_ENTREGA: 'documento no ato',
  })[r] || '';
}

function montarCorpo() {
  return {
    idEmpresa: $('cEmpresa').value,
    codigoCliente: st.cliente?.codigo,
    numero: $('cNumero').value.trim(),
    dataAssinatura: $('cAssinatura').value,
    prazoMeses: $('cPrazo').value,
    dataInicioFruicao: $('cInicioFruicao').value,
    valorTotal: $('cValorTotal').value,
    numPb: $('cEmbarcacao').value,
    cota: $('cCota').value.trim(),
    qtdTnu: $('cQtdTnu').value,
    tnuTotal: $('cTnuTotal').value,
    status: $('cStatus').value,
    observacao: $('cObservacao').value.trim(),
    itens: st.itens.map((i) => ({
      idNatureza: i.idNatureza,
      descricao: i.descricao,
      valorTotal: i.valorTotal,
      valorMensal: i.valorMensal,
      percentualRepasse: i.percentualRepasse,
      inicioCompetencia: $('cInicioFruicao').value || $('cAssinatura').value,
    })),
    horizonteMeses: 12,
  };
}

async function calcularPrevia() {
  $('cPrevia').innerHTML = '<p class="vazio">Calculando...</p>';
  try {
    const d = await api('/api/contratos/previa', { method: 'POST', body: JSON.stringify(montarCorpo()) });
    desenharPrevia(d);
    return d;
  } catch (e) {
    $('cPrevia').innerHTML = `<div class="aviso aviso-alerta">${esc(e.message)}</div>`;
    return null;
  }
}

function desenharPrevia(d) {
  const blocos = d.itens.map((i) => {
    const c = i.calculo;
    if (c.semCalendario) {
      return `<div class="ctr-previa-item">
        <h4>${esc(i.descricao)}</h4>
        <p class="ctr-nota">${esc(c.resumo)}</p>
      </div>`;
    }
    const pend = c.competencias.filter((k) => k.situacao === 'PENDENTE');
    const disp = c.competencias.filter((k) => k.situacao === 'DISPENSADA');
    const amostra = c.competencias.slice(0, 3).concat(c.competencias.length > 6 ? [{ reticencia: true }] : [], c.competencias.slice(-3));
    const comissao = c.baseCalculo === 'COMISSAO';
    return `<div class="ctr-previa-item">
      <h4>${esc(i.descricao)}
        <span class="ctr-tag ${i.natureza.iss_incide ? 'ctr-tag-iss' : 'ctr-tag-sem-iss'}">
          ${i.natureza.iss_incide ? 'com ISS' : 'sem ISS'}</span>
        ${comissao ? `<span class="ctr-tag ctr-tag-comissao">base ${c.percentualComissao}%</span>` : ''}
      </h4>
      <p class="ctr-resumo-item">${esc(c.resumo)}</p>
      ${comissao ? `<p class="ctr-nota ctr-nota-risco">
        Movimentado R$ ${moeda(c.totalBruto)} · <strong>tributado R$ ${moeda(c.total)}</strong>.
        ${esc(i.natureza.requisitos_comissao || '')}</p>` : ''}
      ${disp.length ? `<p class="ctr-nota">${disp.length} competência(s) antes da obrigação: registradas como dispensadas, sem nota. A emitir: <strong>${pend.length}</strong>.</p>` : ''}
      <table class="tabela tabela-mini">
        ${comissao ? '<thead><tr><th>#</th><th>Mês</th><th class="num">Movimentado</th><th class="num">Tributável</th></tr></thead>' : ''}
        <tbody>${amostra.map((k) => k.reticencia
          ? `<tr><td colspan="${comissao ? 4 : 3}" class="ctr-reticencia">⋮</td></tr>`
          : `<tr class="${k.situacao === 'DISPENSADA' ? 'ctr-dispensada' : ''}">
               <td>${k.numero}/${k.de}</td><td>${esc(k.competenciaBR)}</td>
               ${comissao ? `<td class="num ctr-bruto">${moeda(k.valorBruto)}</td>` : ''}
               <td class="num">${moeda(k.valor)}</td></tr>`).join('')}
        </tbody>
      </table>
    </div>`;
  }).join('');

  $('cPrevia').innerHTML = `
    ${d.prazo?.motivo ? `<p class="ctr-nota ctr-nota-prazo">⏱️ ${esc(d.prazo.motivo)}</p>` : ''}
    ${d.percentualCota ? `<p class="ctr-nota">Participação: <strong>${moeda(d.percentualCota)}%</strong> da embarcação.</p>` : ''}
    ${blocos}
    <div class="ctr-totais">
      <div><span>Total do contrato</span><strong>R$ ${moeda(d.totais.geral)}</strong></div>
      <div><span>A emitir em nota</span><strong>R$ ${moeda(d.totais.aEmitir)}</strong></div>
    </div>
    ${(d.avisos || []).length ? `<div class="aviso aviso-info"><ul>${d.avisos.map((a) => `<li>${esc(a)}</li>`).join('')}</ul></div>` : ''}
  `;
}

async function gravar() {
  const previa = await calcularPrevia();
  if (!previa) return;

  const q = previa.itens.reduce((a, i) => a + (i.calculo.competencias?.length || 0), 0);
  if (!confirm(`Gravar o contrato com ${previa.itens.length} item(ns) e ${q} competência(s)?\n\nTotal: R$ ${moeda(previa.totais.geral)}\nA emitir em nota: R$ ${moeda(previa.totais.aEmitir)}`)) return;

  try {
    const d = await api('/api/contratos', { method: 'POST', body: JSON.stringify(montarCorpo()) });
    aviso(`✅ ${esc(d.mensagem)} <strong>Contrato ${d.idContrato}</strong>.`, 'ok');
    aplicarModelo('LIMPAR');
    trocarAba('lista');
    await carregarContratos();
  } catch (e) {
    aviso(`❌ ${esc(e.message)}`, 'alerta');
  }
}

// ---------- busca de cliente ----------
let timerCliente = null;
function ligarBuscaCliente() {
  $('cClienteBusca').addEventListener('input', () => {
    clearTimeout(timerCliente);
    const q = $('cClienteBusca').value.trim();
    if (q.length < 2) { $('cClienteLista').classList.add('oculto'); return; }
    timerCliente = setTimeout(async () => {
      try {
        const d = await api(`/api/contratos/clientes?q=${encodeURIComponent(q)}`);
        if (!d.clientes.length) { $('cClienteLista').classList.add('oculto'); return; }
        $('cClienteLista').innerHTML = d.clientes.map((c) =>
          `<button type="button" data-cod="${c.codigo}" data-nome="${esc(c.nome)}">${c.codigo} — ${esc(c.nome)}</button>`).join('');
        $('cClienteLista').classList.remove('oculto');
        $('cClienteLista').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
          st.cliente = { codigo: Number(b.dataset.cod), nome: b.dataset.nome };
          $('cClienteBusca').value = b.dataset.nome;
          $('cClienteEscolhido').textContent = `Cliente ${st.cliente.codigo} selecionado.`;
          $('cClienteLista').classList.add('oculto');
        }));
      } catch { $('cClienteLista').classList.add('oculto'); }
    }, 300);
  });
}

function atualizarPercentual() {
  const q = Number($('cQtdTnu').value);
  const t = Number($('cTnuTotal').value);
  $('cPercentual').textContent = (q > 0 && t > 0)
    ? `${moeda((q / t) * 100)}% da embarcação`
    : '';
}

// ============================================================
// ABA 3 — AGENDA FISCAL
// ============================================================
async function carregarAgenda() {
  const m = $('aCompetencia').value;
  if (!m) { aviso('Escolha a competência.', 'alerta'); return; }
  const corpo = $('tAgenda').querySelector('tbody');
  corpo.innerHTML = '<tr><td colspan="8" class="vazio">Carregando...</td></tr>';
  try {
    const d = await api(`/api/contratos/agenda?competencia=${m}`);
    if (!d.linhas.length) {
      corpo.innerHTML = '<tr><td colspan="8" class="vazio">Nada a emitir nesta competência.</td></tr>';
      $('aResumo').innerHTML = '';
      return;
    }
    corpo.innerHTML = d.linhas.map((l) => `
      <tr class="${l.situacao === 'DISPENSADA' ? 'ctr-dispensada' : ''}">
        <td>${esc(l.empresa || '—')}</td>
        <td>${esc(l.cliente || '—')}</td>
        <td>${esc(l.contrato_numero || l.id_contrato)}${l.conferido ? '' : ' <span class="ctr-tag ctr-tag-alerta">não conferido</span>'}</td>
        <td>${esc(l.descricao)}</td>
        <td>${esc(l.documento)}</td>
        <td>${l.iss_incide ? `sim (${esc(l.item_lista_servico || '—')})` : 'não'}</td>
        <td class="num">${moeda(l.valor)}</td>
        <td title="${esc(l.motivo || '')}">${esc(l.situacao)}</td>
      </tr>`).join('');

    $('aResumo').innerHTML = `
      <strong>${d.resumo.pendentes}</strong> documento(s) a emitir ·
      <strong>R$ ${moeda(d.resumo.valorPendente)}</strong>
      ${d.resumo.naoConferidos ? ` · <span class="ctr-alerta">${d.resumo.naoConferidos} de contrato não conferido</span>` : ''}`;
  } catch (e) {
    corpo.innerHTML = `<tr><td colspan="8" class="vazio">Erro: ${esc(e.message)}</td></tr>`;
  }
}

// ============================================================
// EVENTOS
// ============================================================
function ligarEventos() {
  document.querySelectorAll('.aba[data-aba]').forEach((b) => b.addEventListener('click', () => trocarAba(b.dataset.aba)));
  document.querySelectorAll('[data-fechar]').forEach((b) =>
    b.addEventListener('click', () => $(b.dataset.fechar).classList.add('oculto')));
  document.querySelectorAll('[data-modelo]').forEach((b) =>
    b.addEventListener('click', () => aplicarModelo(b.dataset.modelo)));

  $('bRecarregar').addEventListener('click', carregarContratos);
  ['fEmpresa', 'fStatus', 'fConferido'].forEach((id) => $(id).addEventListener('change', carregarContratos));
  let t = null;
  $('fBusca').addEventListener('input', () => { clearTimeout(t); t = setTimeout(carregarContratos, 350); });

  $('bAddItem').addEventListener('click', () => {
    const n = st.naturezas[0];
    if (n) { st.itens.push({ idNatureza: n.id_natureza, descricao: n.nome, valorTotal: '', valorMensal: '', percentualRepasse: '' }); desenharItens(); }
  });
  $('bPrevia').addEventListener('click', calcularPrevia);
  $('bGravar').addEventListener('click', gravar);
  ['cQtdTnu', 'cTnuTotal'].forEach((id) => $(id).addEventListener('input', atualizarPercentual));
  ligarBuscaCliente();

  $('bAgenda').addEventListener('click', carregarAgenda);

  $('bEditar').addEventListener('click', abrirEdicao);

  $('bConferir').addEventListener('click', async () => {
    const id = $('bConferir').dataset.id;
    const marcar = $('bConferir').dataset.estado !== 'sim';
    try {
      const d = await api(`/api/contratos/${id}/conferir`, { method: 'POST', body: JSON.stringify({ conferido: marcar }) });
      aviso(`✅ ${esc(d.mensagem)}`, 'ok');
      await abrirDetalhe(id);
      await carregarContratos();
    } catch (e) {
      aviso(`❌ ${esc(e.message)}`, 'alerta');
    }
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') $('mDetalhe').classList.add('oculto');
  });

  try {
    const u = JSON.parse(localStorage.getItem('usuario'));
    if (u?.nome) $('nomeUsuario').textContent = u.nome;
  } catch { /* sem armazenamento */ }

  $('btnLogout').addEventListener('click', async () => {
    try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch { /* ignora */ }
    localStorage.removeItem('usuario');
    window.location.href = '/login.html';
  });
}

(async function iniciar() {
  ligarEventos();
  const hoje = new Date();
  $('aCompetencia').value = `${hoje.getFullYear()}-${String(hoje.getMonth() + 1).padStart(2, '0')}`;

  await carregarPermissoes();
  if (!st.pode) {
    document.querySelectorAll('[data-so-alterar]').forEach((b) => b.remove());
    aviso('Você está em <strong>somente consulta</strong> nesta tela.', 'info');
  }
  try {
    await carregarOpcoes();
    desenharItens();
    await carregarContratos();
  } catch (e) {
    aviso(`Erro ao carregar: ${esc(e.message)}`, 'alerta');
  }
})();

// V.2612090621
