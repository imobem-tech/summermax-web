// ============================================================
// EMPRESAS (parametrização fiscal) — V.2612081717
// Tela /empresas.html — menu "Configurações → 🏢 Empresas".
// Abas: Empresas · Centros de custo · Configurações globais.
// ============================================================

const $ = (id) => document.getElementById(id);
const st = { empresas: [], centros: [], config: [], pode: false, podeSegredo: false, atual: null };

const REGIMES = {
  MEI: 'MEI',
  SIMPLES_NACIONAL: 'Simples Nacional',
  LUCRO_PRESUMIDO: 'Lucro Presumido',
  LUCRO_REAL: 'Lucro Real',
  IMUNE_ISENTA: 'Imune / Isenta',
};

const SEGREDOS = [
  { chave: 'asaas_api_key', titulo: 'API Key do Asaas', dica: 'Hoje fica em Centros_Custos. Preencha aqui para passar a guardar com máscara.' },
  { chave: 'nfse_token', titulo: 'Token do provedor de NFS-e', dica: 'Só para quem emite por intermediário (PlugNotas, Focus, Tecnospeed...).' },
  { chave: 'certificado_senha', titulo: 'Senha do certificado digital', dica: 'Senha do arquivo .pfx (certificado A1).' },
];

// ---------- utilidades ----------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vazio = (v) => v === null || v === undefined || v === '';
const dataBr = (v) => (v ? new Date(v).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', dateStyle: 'short', timeStyle: 'short' }) : '—');
const soDig = (v) => String(v ?? '').replace(/\D+/g, '');
// CNPJ fictício do cadastro antigo (00.000.000/0001-xx), que precisa ser corrigido
const cnpjFalso = (v) => !!v && soDig(v).startsWith('00000000');

function aviso(texto, tipo = 'info') {
  $('empAviso').innerHTML = texto ? `<div class="aviso aviso-${tipo}">${texto}</div>` : '';
}

async function api(url, opcoes = {}) {
  const r = await fetch(url, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...opcoes });
  let d = {};
  try { d = await r.json(); } catch { /* resposta sem corpo */ }
  if (!r.ok || d.sucesso === false) throw new Error(d.mensagem || `Falha na requisição (${r.status})`);
  return d;
}

// ---------- abas ----------
function trocarAba(nome) {
  document.querySelectorAll('.abas > .aba[data-aba]').forEach((b) => b.classList.toggle('active', b.dataset.aba === nome));
  $('abaLista').hidden = nome !== 'lista';
  $('abaCentros').hidden = nome !== 'centros';
  $('abaConfig').hidden = nome !== 'config';
}

function trocarSub(nome) {
  document.querySelectorAll('.aba[data-sub]').forEach((b) => b.classList.toggle('active', b.dataset.sub === nome));
  document.querySelectorAll('.emp-sub').forEach((p) => { p.hidden = p.dataset.painel !== nome; });
}

// ============================================================
// ABA 1 — EMPRESAS
// ============================================================
function desenharEmpresas() {
  const busca = $('fBusca').value.trim().toLowerCase();
  const verInativas = $('fInativas').checked;
  const lista = st.empresas.filter((e) => {
    if (!verInativas && e.ativo === false) return false;
    if (!busca) return true;
    return [e.nome, e.razao_social, e.nome_fantasia, e.cnpj].some((c) => String(c || '').toLowerCase().includes(busca));
  });

  if (!lista.length) {
    $('corpoEmpresas').innerHTML = '<tr><td colspan="9" class="vazio">Nenhuma empresa encontrada.</td></tr>';
    return;
  }

  $('corpoEmpresas').innerHTML = lista.map((e) => {
    // Mesmo CNPJ em mais de um cadastro ativo não é erro: são estabelecimentos
    // da mesma pessoa jurídica, cada um com sua numeração de nota.
    const irmas = Number(e.irmas_mesmo_cnpj) || 0;
    const selo = irmas > 0
      ? ` <span class="emp-tag emp-tag-irma" title="Mesmo CNPJ de mais ${irmas} cadastro(s): estabelecimentos da mesma empresa">estabelecimento</span>`
      : '';
    const cnpj = vazio(e.cnpj)
      ? '<span class="emp-tag emp-tag-falta">sem CNPJ</span>'
      : `<span class="emp-cnpj ${cnpjFalso(e.cnpj) ? 'emp-falso' : ''}">${esc(e.cnpj)}${cnpjFalso(e.cnpj) ? ' ⚠️' : ''}</span>${selo}`;
    const nfse = e.emite_nfse
      ? (e.nfse_ambiente === 'PRODUCAO'
          ? '<span class="emp-tag emp-tag-ok">produção</span>'
          : '<span class="emp-tag emp-tag-teste">restrita</span>')
      : '<span class="emp-tag emp-tag-nao">não emite</span>';
    return `<tr class="${e.ativo === false ? 'linha-inativa' : ''}">
      <td class="num">${e.id_empresa}</td>
      <td class="desc">${esc(e.nome)}${e.ativo === false ? ' <span class="emp-tag emp-tag-nao">inativa</span>' : ''}</td>
      <td>${vazio(e.razao_social) ? '<span class="fraco">—</span>' : esc(e.razao_social)}</td>
      <td>${cnpj}</td>
      <td>${esc(REGIMES[e.regime_tributario] || '—')}</td>
      <td>${vazio(e.end_municipio) ? '<span class="fraco">—</span>' : esc(e.end_municipio) + (e.end_uf ? '/' + esc(e.end_uf) : '')}</td>
      <td class="num">${e.centros_vinculados}</td>
      <td>${nfse}</td>
      <td><button class="btn btn-sec" data-abrir="${e.id_empresa}">✏️ Abrir</button></td>
    </tr>`;
  }).join('');
}

// ============================================================
// ABA 2 — CENTROS DE CUSTO
// ============================================================
function desenharCentros() {
  if (!st.centros.length) {
    $('corpoCentros').innerHTML = '<tr><td colspan="6" class="vazio">Nenhum centro de custo.</td></tr>';
    return;
  }
  const ativas = st.empresas.filter((e) => e.ativo !== false);
  $('corpoCentros').innerHTML = st.centros.map((c) => {
    const opcoes = ['<option value="">— sem empresa —</option>']
      .concat(ativas.map((e) => `<option value="${e.id_empresa}" ${e.id_empresa === c.id_empresa ? 'selected' : ''}>${esc(e.nome)} (#${e.id_empresa})</option>`))
      .join('');
    return `<tr class="${c.inativo ? 'linha-inativa' : ''}">
      <td class="num">${c.codigo}</td>
      <td class="desc">${esc(c.descricao)}</td>
      <td class="num">${esc(c.centro_custo_banco ?? '—')}</td>
      <td>${c.tem_api_key ? '<span class="emp-tag emp-tag-ok">tem</span>' : '<span class="emp-tag emp-tag-nao">não</span>'}</td>
      <td>${c.inativo ? '<span class="emp-tag emp-tag-nao">inativo</span>' : '<span class="emp-tag emp-tag-ok">ativo</span>'}</td>
      <td>${st.pode
        ? `<select class="campo" data-cc="${c.codigo}">${opcoes}</select>`
        : esc(c.nome_empresa || '—')}</td>
    </tr>`;
  }).join('');
}

// Grava o vínculo de um centro de custo pela lista da aba 2.
// A API recebe a lista completa por empresa, então remonto as duas afetadas.
async function vincularCentro(codigo, idEmpresaNovo) {
  const cc = st.centros.find((c) => c.codigo === codigo);
  const anterior = cc?.id_empresa || null;
  const novo = idEmpresaNovo ? Number(idEmpresaNovo) : null;
  if (anterior === novo) return;

  try {
    if (novo) {
      const codigos = st.centros.filter((c) => c.id_empresa === novo && c.codigo !== codigo).map((c) => c.codigo);
      codigos.push(codigo);
      await api(`/api/empresas/${novo}/centros`, { method: 'PUT', body: JSON.stringify({ codigos }) });
    }
    if (anterior && anterior !== novo) {
      const codigos = st.centros.filter((c) => c.id_empresa === anterior && c.codigo !== codigo).map((c) => c.codigo);
      await api(`/api/empresas/${anterior}/centros`, { method: 'PUT', body: JSON.stringify({ codigos }) });
    }
    cc.id_empresa = novo;
    cc.nome_empresa = st.empresas.find((e) => e.id_empresa === novo)?.nome || null;
    aviso(`Centro de custo <strong>${esc(cc.descricao)}</strong> vinculado.`, 'info');
    await carregarEmpresas();
  } catch (e) {
    aviso(`Não foi possível vincular: ${esc(e.message)}`, 'alerta');
    desenharCentros();
  }
}

// ============================================================
// ABA 3 — CONFIGURAÇÕES GLOBAIS
// ============================================================
function desenharConfig() {
  if (!st.config.length) {
    $('corpoConfig').innerHTML = '<tr><td colspan="7" class="vazio">Nenhuma configuração.</td></tr>';
    return;
  }
  $('corpoConfig').innerHTML = st.config.map((c) => `<tr>
    <td class="desc"><code>${esc(c.chave)}</code></td>
    <td>${esc(c.nome_empresa || 'Todas')}</td>
    <td>${esc(c.tipo || 'STRING')}</td>
    <td>${vazio(c.valor) ? '<span class="fraco">—</span>' : esc(String(c.valor).slice(0, 80))}</td>
    <td>${esc(c.descricao || '')}</td>
    <td>${dataBr(c.data_alteracao)}</td>
    <td>${c.editavel === false
      ? '<span class="emp-tag emp-tag-nao">fixa</span>'
      : (st.pode ? `<button class="btn btn-sec" data-cfg="${esc(c.chave)}" data-cfg-emp="${c.id_empresa ?? ''}">✏️ Editar</button>` : '')}</td>
  </tr>`).join('');
}

function abrirConfig(chave, idEmpresa) {
  const c = chave
    ? st.config.find((x) => x.chave === chave && String(x.id_empresa ?? '') === String(idEmpresa ?? ''))
    : null;
  $('mCfgTitulo').textContent = c ? `Configuração: ${c.chave}` : 'Nova configuração';
  $('cChave').value = c?.chave || '';
  $('cChave').disabled = !!c;
  $('cTipo').value = c?.tipo || 'STRING';
  $('cValor').value = c?.valor ?? '';
  $('cDescricao').value = c?.descricao || '';
  $('cEmpresa').innerHTML = ['<option value="">Todas</option>']
    .concat(st.empresas.filter((e) => e.ativo !== false).map((e) => `<option value="${e.id_empresa}">${esc(e.nome)} (#${e.id_empresa})</option>`))
    .join('');
  $('cEmpresa').value = c?.id_empresa ?? '';
  $('cEmpresa').disabled = !!c;
  $('mCfgStatus').textContent = '';
  $('mConfig').hidden = false;
}

async function salvarConfig() {
  const corpo = {
    chave: $('cChave').value.trim(),
    tipo: $('cTipo').value,
    valor: $('cValor').value,
    descricao: $('cDescricao').value.trim() || null,
    id_empresa: $('cEmpresa').value || null,
  };
  $('mCfgStatus').textContent = 'Gravando...';
  try {
    await api('/api/empresas/config', { method: 'PUT', body: JSON.stringify(corpo) });
    $('mConfig').hidden = true;
    aviso('Configuração gravada.', 'info');
    await carregarConfig();
  } catch (e) {
    $('mCfgStatus').textContent = e.message;
  }
}

// ============================================================
// MODAL DA EMPRESA
// ============================================================
const CAMPOS_TELA = [
  ['fNome', 'nome'], ['fRazao', 'razao_social'], ['fFantasia', 'nome_fantasia'], ['fCnpj', 'cnpj'],
  ['fCnae', 'cnae_principal'], ['fIm', 'inscricao_municipal'], ['fIe', 'inscricao_estadual'],
  ['fRegime', 'regime_tributario'], ['fTipo', 'tipo'], ['fTelefone', 'telefone'], ['fEmail', 'email'],
  ['fLogradouro', 'end_logradouro'], ['fNumero', 'end_numero'], ['fComplemento', 'end_complemento'],
  ['fBairro', 'end_bairro'], ['fCep', 'end_cep'], ['fMunicipio', 'end_municipio'], ['fUf', 'end_uf'],
  ['fIbge', 'end_codigo_ibge'], ['fItemLc', 'item_lista_servico'], ['fCodTrib', 'cod_tributacao_municipio'],
  ['fAliqIss', 'aliquota_iss'], ['fAmbiente', 'nfse_ambiente'], ['fProvedor', 'nfse_provedor'],
  ['fSerie', 'nfse_serie'], ['fProxNum', 'nfse_proximo_numero'], ['fCertArq', 'certificado_arquivo'],
  ['fCertVal', 'certificado_validade'], ['fObsFiscais', 'observacoes_fiscais'],
];
const MARCAS_TELA = [['fSimples', 'optante_simples'], ['fIncentivo', 'incentivo_fiscal'], ['fEmite', 'emite_nfse'], ['fAtivo', 'ativo']];

async function abrirEmpresa(id) {
  st.atual = null;
  trocarSub('ident');
  $('mEmpPendencias').innerHTML = '';
  $('mEmpStatus').textContent = '';

  if (!id) {
    $('mEmpTitulo').textContent = 'Nova empresa';
    CAMPOS_TELA.forEach(([el]) => { $(el).value = ''; });
    $('fAmbiente').value = 'RESTRITA';
    MARCAS_TELA.forEach(([el, campo]) => { $(el).checked = campo === 'ativo'; });
    st.atual = { id_empresa: null, centros: [], segredos: [] };
    desenharSegredos();
    desenharCentrosMarca();
    $('mEmpresa').hidden = false;
    return;
  }

  try {
    const d = await api(`/api/empresas/${id}`);
    const e = d.empresa;
    st.atual = { id_empresa: e.id_empresa, centros: d.centros.map((c) => c.codigo), segredos: d.segredos };
    $('mEmpTitulo').textContent = `${e.nome} (#${e.id_empresa})`;
    CAMPOS_TELA.forEach(([el, campo]) => {
      let v = e[campo];
      if (campo === 'certificado_validade' && v) v = String(v).slice(0, 10);
      $(el).value = v ?? '';
    });
    if (!e.nfse_ambiente) $('fAmbiente').value = 'RESTRITA';
    MARCAS_TELA.forEach(([el, campo]) => { $(el).checked = e[campo] === true; });
    desenharSegredos();
    desenharCentrosMarca();
    $('mEmpresa').hidden = false;
    carregarPendencias(e.id_empresa);
  } catch (err) {
    aviso(`Não foi possível abrir a empresa: ${esc(err.message)}`, 'alerta');
  }
}

async function carregarPendencias(id) {
  try {
    const d = await api(`/api/empresas/${id}/pendencias-fiscais`);
    $('mEmpPendencias').innerHTML = d.pronta
      ? '<div class="emp-pend emp-pend-ok">✅ Cadastro fiscal completo — esta empresa já tem o que a NFS-e exige do emitente.</div>'
      : `<div class="emp-pend emp-pend-falta">⚠️ Falta preencher para emitir nota:<ul>${d.faltam.map((f) => `<li>${esc(f)}</li>`).join('')}</ul></div>`;
  } catch { $('mEmpPendencias').innerHTML = ''; }
}

function desenharSegredos() {
  $('empSegredos').innerHTML = SEGREDOS.map((s) => {
    const atual = st.atual?.segredos?.find((x) => x.chave === s.chave);
    const situacao = atual?.preenchido
      ? `<span class="emp-tag emp-tag-ok">gravada ••••${esc(atual.ultimos4 || '')}</span> <span class="legenda-dica">em ${dataBr(atual.atualizado_em)}</span>`
      : '<span class="emp-tag emp-tag-nao">não preenchida</span>';
    const podeEditar = st.podeSegredo && st.atual?.id_empresa;
    return `<div class="emp-seg">
      <div class="emp-seg-topo"><strong>${esc(s.titulo)}</strong> ${situacao}</div>
      <div class="legenda-dica" style="margin-bottom:8px">${esc(s.dica)}</div>
      <div class="emp-seg-linha">
        <input type="password" class="campo" id="seg_${s.chave}" placeholder="${podeEditar ? 'colar a credencial (em branco = apagar)' : 'sem permissão para alterar'}" ${podeEditar ? '' : 'disabled'} autocomplete="new-password">
        <button class="btn btn-sec" data-seg="${s.chave}" ${podeEditar ? '' : 'disabled'}>Gravar</button>
      </div>
    </div>`;
  }).join('');

  if (!st.atual?.id_empresa) {
    $('empSegredos').insertAdjacentHTML('afterbegin',
      '<div class="aviso aviso-info">Salve a empresa primeiro — as credenciais são gravadas depois que ela existe.</div>');
  } else if (!st.podeSegredo) {
    $('empSegredos').insertAdjacentHTML('afterbegin',
      '<div class="aviso aviso-info">Seu usuário não tem a permissão “Alterar credenciais de integração”.</div>');
  }
}

function desenharCentrosMarca() {
  const marcados = new Set(st.atual?.centros || []);
  $('empCentrosMarca').innerHTML = st.centros.map((c) => {
    const dono = c.id_empresa && c.id_empresa !== st.atual?.id_empresa ? c.nome_empresa : null;
    return `<label class="emp-cc-item ${dono ? 'ocupado' : ''}">
      <input type="checkbox" data-ccm="${c.codigo}" ${marcados.has(c.codigo) ? 'checked' : ''} ${st.pode ? '' : 'disabled'}>
      <span>${c.codigo} — ${esc(c.descricao)}${c.inativo ? ' (inativo)' : ''}</span>
      ${dono ? `<span class="emp-cc-dono">hoje em ${esc(dono)}</span>` : ''}
    </label>`;
  }).join('');
}

async function salvarEmpresa() {
  const corpo = {};
  CAMPOS_TELA.forEach(([el, campo]) => { corpo[campo] = $(el).value.trim() === '' ? null : $(el).value.trim(); });
  MARCAS_TELA.forEach(([el, campo]) => { corpo[campo] = $(el).checked; });

  $('mEmpStatus').textContent = 'Salvando...';
  try {
    let id = st.atual?.id_empresa;
    if (id) {
      await api(`/api/empresas/${id}`, { method: 'PUT', body: JSON.stringify(corpo) });
    } else {
      const d = await api('/api/empresas', { method: 'POST', body: JSON.stringify(corpo) });
      id = d.empresa.id_empresa;
      st.atual = { id_empresa: id, centros: [], segredos: [] };
    }

    // centros marcados no modal
    const codigos = [...document.querySelectorAll('[data-ccm]:checked')].map((c) => Number(c.dataset.ccm));
    await api(`/api/empresas/${id}/centros`, { method: 'PUT', body: JSON.stringify({ codigos }) });

    $('mEmpStatus').textContent = '';
    $('mEmpresa').hidden = true;
    aviso('Empresa salva.', 'info');
    await Promise.all([carregarEmpresas(), carregarCentros()]);
  } catch (e) {
    $('mEmpStatus').textContent = e.message;
  }
}

async function gravarSegredo(chave) {
  const id = st.atual?.id_empresa;
  if (!id) return;
  const campo = $(`seg_${chave}`);
  $('mEmpStatus').textContent = 'Gravando credencial...';
  try {
    const d = await api(`/api/empresas/${id}/segredo`, { method: 'PUT', body: JSON.stringify({ chave, valor: campo.value }) });
    campo.value = '';
    const atual = st.atual.segredos.find((x) => x.chave === chave);
    if (atual) { atual.preenchido = d.preenchido; atual.ultimos4 = d.ultimos4; atual.atualizado_em = new Date().toISOString(); }
    desenharSegredos();
    $('mEmpStatus').textContent = d.mensagem;
  } catch (e) {
    $('mEmpStatus').textContent = e.message;
  }
}

// ============================================================
// CARGA
// ============================================================
async function carregarEmpresas() {
  const d = await api('/api/empresas');
  st.empresas = d.empresas;
  desenharEmpresas();
}
async function carregarCentros() {
  const d = await api('/api/empresas/centros-custos');
  st.centros = d.centros;
  desenharCentros();
}
async function carregarConfig() {
  const d = await api('/api/empresas/config');
  st.config = d.config;
  desenharConfig();
}

async function carregarPermissoes() {
  try {
    const d = await api('/api/usuarios/me/acessos');
    st.pode = d.total === true || d.acessos?.['cfg.empresas'] === 'alterar';
    st.podeSegredo = d.total === true || d.acessos?.['cfg.empresas.segredos'] === 'sim';
  } catch { st.pode = false; st.podeSegredo = false; }
}

// ============================================================
// EVENTOS
// ============================================================
function ligarEventos() {
  document.querySelectorAll('.aba[data-aba]').forEach((b) => b.addEventListener('click', () => trocarAba(b.dataset.aba)));
  document.querySelectorAll('.aba[data-sub]').forEach((b) => b.addEventListener('click', () => trocarSub(b.dataset.sub)));
  document.querySelectorAll('[data-fechar]').forEach((b) => b.addEventListener('click', () => { $(b.dataset.fechar).hidden = true; }));

  $('fBusca').addEventListener('input', desenharEmpresas);
  $('fInativas').addEventListener('change', desenharEmpresas);
  $('bNova').addEventListener('click', () => abrirEmpresa(null));
  $('bSalvarEmpresa').addEventListener('click', salvarEmpresa);
  $('bNovaConfig').addEventListener('click', () => abrirConfig(null, null));
  $('bSalvarConfig').addEventListener('click', salvarConfig);

  $('corpoEmpresas').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-abrir]');
    if (b) abrirEmpresa(Number(b.dataset.abrir));
  });

  $('corpoCentros').addEventListener('change', (ev) => {
    const s = ev.target.closest('[data-cc]');
    if (s) vincularCentro(Number(s.dataset.cc), s.value);
  });

  $('corpoConfig').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-cfg]');
    if (b) abrirConfig(b.dataset.cfg, b.dataset.cfgEmp || null);
  });

  $('empSegredos').addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-seg]');
    if (b) gravarSegredo(b.dataset.seg);
  });

  // CNPJ e CEP formatados enquanto digita
  $('fCnpj').addEventListener('blur', () => {
    const s = $('fCnpj').value.toUpperCase().replace(/[^0-9A-Z]/g, '');
    if (s.length === 14) $('fCnpj').value = `${s.slice(0, 2)}.${s.slice(2, 5)}.${s.slice(5, 8)}/${s.slice(8, 12)}-${s.slice(12)}`;
  });
  $('fCep').addEventListener('blur', () => {
    const s = soDig($('fCep').value);
    if (s.length === 8) $('fCep').value = `${s.slice(0, 5)}-${s.slice(5)}`;
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key !== 'Escape') return;
    if (!$('mConfig').hidden) $('mConfig').hidden = true;
    else if (!$('mEmpresa').hidden) $('mEmpresa').hidden = true;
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
  await carregarPermissoes();
  if (!st.pode) {
    document.querySelectorAll('[data-so-alterar]').forEach((b) => b.remove());
    aviso('Você está em <strong>somente consulta</strong> nesta tela.', 'info');
  }
  try {
    await Promise.all([carregarEmpresas(), carregarCentros(), carregarConfig()]);
    const semCnpj = st.empresas.filter((e) => e.ativo !== false && (vazio(e.cnpj) || cnpjFalso(e.cnpj))).length;
    if (semCnpj && st.pode) {
      aviso(`⚠️ <strong>${semCnpj}</strong> empresa(s) ativa(s) sem CNPJ válido (ou com o CNPJ fictício <code>00.000.000/...</code> do cadastro antigo). Sem isso não há emissão de nota.`, 'alerta');
    }
  } catch (e) {
    aviso(`Erro ao carregar: ${esc(e.message)}`, 'alerta');
  }
})();

// V.2612081717
