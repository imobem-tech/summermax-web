// ============================================================
// ACESSO POR MENU — V.2612082142
// Substitui o "nível do usuário" por permissões por menu e subitem:
//   menu  -> 'ver' (consulta) ou 'alterar' (consulta + grava)
//   ação  -> 'sim' (ações sensíveis, ex.: cancelar movimento do caixa)
// Guardado em mae_usuario.permissoes_extras.acessos  = { chave: 'ver' | 'alterar' | 'sim' }.
// Sem "acessos" gravado, vale o padrão do nível atual (ninguém ganha nem perde acesso na troca).
// SUPER_ADMIN e MASTER_GRUPO têm sempre tudo (ninguém fica trancado fora do sistema).
//
// paginas: telas protegidas (o endereço exato)
// apis:    prefixos da API protegidos. Vale o prefixo MAIS ESPECÍFICO que combina:
//          ex.: /api/comandas/pdv pertence ao PDV, não às Comandas. "=" no início = endereço exato.
//          GET/HEAD pede 'ver'; as demais (gravações) pedem 'alterar'.
// ============================================================

import pool from '../db/connection.js';

export const CATALOGO = [
  { chave: 'dashboard', titulo: '📊 Dashboard', paginas: ['/dashboard.html'], apis: ['/api/dashboard'] },
  { grupo: 'Cadastros', itens: [
    { chave: 'cad.clientes', titulo: '👥 Clientes (tela completa)', paginas: ['/clientes.html'], apis: ['/api/clientes'], acoes: [
      { chave: 'cad.clientes.funcionario', titulo: 'Marcar / desmarcar funcionário' },
    ] },
    { chave: 'cad.produtos', titulo: '📦 Produtos e Preços', paginas: ['/produtos.html'], apis: ['/api/produtos'] },
    { chave: 'cad.embarcacoes', titulo: '🚤 Embarcações (tela completa)', paginas: ['/embarcacoes.html'] },
    { chave: 'cad.mensalidades', titulo: '📋 Mensalidades (tabela e orçamento)', paginas: ['/mensalidades.html'], apis: ['/api/mensalidades'], acoes: [
      { chave: 'cad.mensalidades.tabela', titulo: 'Alterar a tabela de preços' },
    ] },
    { chave: 'cad.fornecedores', titulo: '🚚 Fornecedores', paginas: ['/fornecedores.html'] },
  ] },
  { grupo: 'Operacional', itens: [
    { chave: 'op.tela', titulo: '⚓ Tela Operacional', paginas: ['/operacional.html'], apis: ['/api/ideias'], acoes: [
      { chave: 'op.ideias', titulo: '💡 Lista de ideias' },
    ] },
    { chave: 'op.clientes', titulo: '👥 Clientes (janela)', apis: ['/api/clientes'] },
    { chave: 'op.comandas', titulo: '🧾 Comandas', paginas: ['/comandas.html'], apis: ['/api/comandas'], acoes: [
      { chave: 'op.comandas.folha', titulo: 'Baixa em folha (funcionários)' },
      { chave: 'op.comandas.cancelar_anteriores', titulo: 'Cancelar produto lançado em dias anteriores' },   // V.2612062300 (no mesmo dia, basta "alterar")
    ] },
    { chave: 'op.pdv', titulo: '🛒 PDV (venda de balcão)', apis: ['/api/comandas/pdv'] },
    { chave: 'op.caixa', titulo: '💰 Caixa', apis: ['/api/caixa'], acoes: [
      { chave: 'op.caixa.cancelar', titulo: 'Cancelar movimento do caixa' },
      { chave: 'op.caixa.dias_anteriores', titulo: 'Mexer no caixa de dias anteriores' },
    ] },
    { chave: 'op.embarcacoes', titulo: '🚤 Embarcações (janela)', apis: ['/api/embarcacoes'], acoes: [
      { chave: 'op.embarcacoes.trocar_dono', titulo: 'Trocar o proprietário' },
      { chave: 'op.embarcacoes.nova', titulo: '➕ Cadastrar embarcação nova' },
    ] },
    // V.2612021700: orçamento de mensalidade no Operacional (só o orçamento; tabela de preços e comparação ficam no cad.mensalidades)
    // V.2612021800: marcador de pendências na tela inicial do Operacional (só leitura)
    { chave: 'op.pendencias', titulo: '⚠️ Pendências (hora motor ALLMAX)', apis: ['/api/pendencias'] },
    { chave: 'op.mensalidades', titulo: '📋 Orçamento de mensalidade', paginas: ['/mensalidades.html'], apis: ['/api/mensalidades'] },
    // V.2612031100: painel de estoque (ver = saldos; alterar + ação = gravar)
    // V.2612031230: entrada e saída viraram ações separadas (pedido do Ricardo, 03/12/2026)
    { chave: 'op.estoque', titulo: '📦 Estoque', paginas: ['/estoque.html'], apis: ['/api/estoque'], acoes: [
      { chave: 'op.estoque.entrada', titulo: '📥 Entrada de produtos' },
      { chave: 'op.estoque.saida', titulo: '📤 Saída de produtos (sem venda)' },
      { chave: 'op.estoque.ajuste', titulo: '⚖️ Contagem / ajuste de estoque' },
      { chave: 'op.estoque.ativar', titulo: '⏻ Ativar / desativar produto' },   // V.2612081000
    ] },
    { chave: 'op.os', titulo: '🛠️ Ordens de serviço', apis: ['/api/os', '/api/os/grupos'], acoes: [
      { chave: 'op.os.rotina', titulo: '🔁 Rotina: gerar OS' },
      { chave: 'op.os.fechar_lote', titulo: 'Fechar OS em lote' },
    ] },
    // V.2612091600: disparo de mensagens nos grupos do WhatsApp (pedido do Ricardo: Operador também)
    { chave: 'op.disparos', titulo: '📣 Disparo nos grupos do WhatsApp', apis: ['/api/disparos'] },
    // V.2612092100: tabela de controle do combustível (administrativo, só consulta), CTG × Graciosa
    { chave: 'op.combustivel', titulo: '⛽ Controle de combustível', paginas: ['/combustivel.html'], apis: ['/api/combustivel'] },
    { chave: 'op.abastecimento', titulo: '⛽ Abastecimento', apis: ['/api/os/abastecimento', '/api/os/combustiveis', '/api/os/grupos'] },
    { chave: 'op.saidas', titulo: '⚓ Saídas do dia e retornos', paginas: ['/saidas.html', '/painel-tv.html'], apis: ['/api/saidas', '/api/os/grupos'], acoes: [
      { chave: 'op.saidas.agendar', titulo: 'Agendar saída' },
      { chave: 'op.saidas.liberar_atraso', titulo: 'Liberar agendamento de quem tem conta atrasada' },
    ] },
    { chave: 'orc.orcamentos', titulo: '📝 Orçamentos', paginas: ['/orcamentos.html', '/orcamentos-novo.html'], apis: ['/api/orcamentos', '/api/orc', '=/api/embarcacoes'] },
    { chave: 'orc.chat', titulo: '💬 Orçamentos (Chat)', paginas: ['/orcamentos'] },
  ] },
  { grupo: 'Financeiro', itens: [
    { chave: 'fin.contas_receber', titulo: '💰 Contas a Receber', paginas: ['/contas-receber.html'], apis: ['/api/contas'] },
    // V.2612082142: contratos — de onde a nota fiscal nasce (contrato + competência, não recebimento)
    { chave: 'fin.contratos', titulo: '📜 Contratos e competências fiscais', paginas: ['/contratos.html'], apis: ['/api/contratos'], acoes: [
      { chave: 'fin.contratos.conferir', titulo: 'Conferir contrato importado (libera para virar nota)' },
    ] },
    { chave: 'fin.extrato', titulo: '📊 Extrato Bancário', paginas: ['/extrato-bancario.html'], apis: ['/api/banco'] },
    { chave: 'fin.gestao', titulo: '💵 Gestão Financeira', paginas: ['/gestao-financeira.html'], apis: ['/api/banco'] },
  ] },
  // V.2612061800: RH (escala de funcionários), só no administrativo
  { grupo: 'RH', itens: [
    { chave: 'rh.escala', titulo: '📅 Escala de funcionários (RH)', paginas: ['/rh.html'], apis: ['/api/rh'] },
  ] },
  { grupo: 'Configurações', itens: [
    // V.2612080858: empresas (dados fiscais do emitente, vínculo com centro de custo,
    // credenciais de integração e configurações globais). Base da emissão de nota fiscal.
    { chave: 'cfg.empresas', titulo: '🏢 Empresas', paginas: ['/empresas.html'], apis: ['/api/empresas'], acoes: [
      { chave: 'cfg.empresas.segredos', titulo: 'Alterar credenciais de integração (Asaas, NFS-e, certificado)' },
    ] },
    { chave: 'cfg.usuarios', titulo: '👤 Usuários e acessos', paginas: ['/usuarios.html'], apis: ['/api/usuarios'] },
  ] },
];

// Endereços da API livres para qualquer usuário logado (login, sair, "quem sou eu", meus acessos)
const LIVRES = ['/api/auth', '/api/usuarios/me', '/api/senha'];   // /api/senha = esqueci minha senha (sem login)

// ---------- listas planas
export const MENUS = [];   // { chave, titulo, grupo, paginas, apis }
export const ACOES = [];   // { chave, titulo, menu }
for (const bloco of CATALOGO) {
  const itens = bloco.itens || [bloco];
  for (const m of itens) {
    MENUS.push({ chave: m.chave, titulo: m.titulo, grupo: bloco.grupo || '', paginas: m.paginas || [], apis: m.apis || [] });
    for (const a of m.acoes || []) ACOES.push({ chave: a.chave, titulo: a.titulo, menu: m.chave });
  }
}
const CHAVES_MENU = new Set(MENUS.map((m) => m.chave));
const CHAVES_ACAO = new Set(ACOES.map((a) => a.chave));

export const NIVEIS_TOTAIS = ['SUPER_ADMIN', 'MASTER_GRUPO'];   // sempre tudo, não se configura

// ---------- padrão de cada nível (igual às regras que existiam até 02/12/2026)
export function acessosPadrao(nivel) {
  const r = {};
  const tudo = () => { MENUS.forEach((m) => { r[m.chave] = 'alterar'; }); ACOES.forEach((a) => { r[a.chave] = 'sim'; }); };
  if (NIVEIS_TOTAIS.includes(nivel) || nivel === 'ADMIN_EMPRESA') tudo();
  else if (nivel === 'OPERADOR') {
    ['op.tela', 'op.clientes', 'op.comandas', 'op.pdv', 'op.caixa', 'op.embarcacoes', 'op.os', 'op.abastecimento', 'op.saidas', 'op.mensalidades', 'op.estoque', 'op.disparos'].forEach((k) => { r[k] = 'alterar'; });
    r['op.pendencias'] = 'ver';
    ['op.embarcacoes.trocar_dono', 'op.embarcacoes.nova', 'op.os.rotina', 'op.saidas.agendar', 'op.estoque.entrada', 'op.estoque.saida'].forEach((k) => { r[k] = 'sim'; });
  } else if (nivel === 'FINANCEIRO') {
    r.dashboard = 'ver'; r['cad.clientes'] = 'ver';
    r['cfg.empresas'] = 'ver';   // V.2612080858: consulta os dados fiscais; alterar e credenciais, não
    ['fin.contas_receber', 'fin.extrato', 'fin.gestao'].forEach((k) => { r[k] = 'alterar'; });
    r['fin.contratos'] = 'alterar';   // V.2612082142: cadastra contrato; conferir é ação à parte
  } else if (nivel === 'CONSULTA') {
    MENUS.forEach((m) => { r[m.chave] = 'ver'; });
  }
  return r;
}

// Limpa o que veio da tela: só chaves conhecidas e valores válidos
export function normalizarAcessos(obj) {
  const r = {};
  for (const [k, v] of Object.entries(obj || {})) {
    if (CHAVES_MENU.has(k) && (v === 'ver' || v === 'alterar')) r[k] = v;
    else if (CHAVES_ACAO.has(k) && (v === 'sim' || v === true)) r[k] = 'sim';
  }
  // ação sem o menu dela não vale: some junto
  for (const a of ACOES) if (r[a.chave] && !r[a.menu]) delete r[a.chave];
  return r;
}

// ---------- leitura do banco (com memória curta: mudança vale em segundos, sem sair e entrar)
const memoria = new Map();   // id_usuario -> { em, dados }
const VALIDADE_MS = 10000;
export function esquecerAcessos(id) { if (id === undefined) memoria.clear(); else memoria.delete(Number(id)); }

export async function acessosDoUsuario(id) {
  const k = Number(id);
  const m = memoria.get(k);
  if (m && Date.now() - m.em < VALIDADE_MS) return m.dados;
  const r = await pool.query('SELECT nivel_acesso, ativo, permissoes_extras FROM public.mae_usuario WHERE id_usuario = $1', [k]);
  let dados;
  if (!r.rows.length || r.rows[0].ativo === false) dados = { ativo: false, total: false, personalizado: false, acessos: {} };
  else {
    const u = r.rows[0];
    const total = NIVEIS_TOTAIS.includes(u.nivel_acesso);
    const salvo = u.permissoes_extras && typeof u.permissoes_extras === 'object' ? u.permissoes_extras.acessos : null;
    const personalizado = !total && !!salvo && typeof salvo === 'object';
    dados = { ativo: true, total, personalizado, nivel: u.nivel_acesso, acessos: total ? acessosPadrao(u.nivel_acesso) : personalizado ? normalizarAcessos(salvo) : acessosPadrao(u.nivel_acesso) };
  }
  memoria.set(k, { em: Date.now(), dados });
  return dados;
}

// ---------- perguntas usadas pelas rotas (síncronas: o porteiro já carregou req.usuario.acessos)
export function pode(usuario, chave, tipo = 'ver') {
  const a = usuario?.acessos;
  if (!a) return false;
  const v = a[chave];
  if (tipo === 'sim') return v === 'sim';
  if (tipo === 'alterar') return v === 'alterar';
  return v === 'ver' || v === 'alterar';
}
// verdadeiro se pode em QUALQUER uma das chaves
export const podeAlgum = (usuario, chaves, tipo = 'ver') => chaves.some((k) => pode(usuario, k, tipo));

// Menus que protegem uma rota da API (o prefixo mais específico)
export function menusDaApi(caminho) {
  let melhor = -1, achados = [];
  for (const m of MENUS) {
    for (const p of m.apis) {
      const exato = p.startsWith('=');
      const pref = exato ? p.slice(1) : p;
      const combina = exato ? caminho === pref || caminho === pref + '/' : caminho === pref || caminho.startsWith(pref + '/');
      if (!combina) continue;
      const peso = pref.length + (exato ? 1000 : 0);
      if (peso > melhor) { melhor = peso; achados = [m.chave]; }
      else if (peso === melhor && !achados.includes(m.chave)) achados.push(m.chave);
    }
  }
  return achados;
}
export const menusDaPagina = (caminho) => MENUS.filter((m) => m.paginas.includes(caminho)).map((m) => m.chave);

// Primeira tela que o usuário pode abrir (para onde mandar quem cai numa tela proibida)
export function primeiraPagina(usuario) {
  const ordem = ['dashboard', 'op.tela', ...MENUS.map((m) => m.chave)];
  for (const k of ordem) {
    const m = MENUS.find((x) => x.chave === k);
    if (m && m.paginas.length && pode(usuario, k, 'ver')) return m.paginas[0];
  }
  return null;
}

// ---------- porteiro da API: confere o menu de cada chamada (resolve o item 17)
// Roda antes das rotas. Sem token, deixa passar: a própria rota responde 401.
export function porteiroApi(verificarToken) {
  return async (req, res, next) => {
    const caminho = req.baseUrl + req.path;
    if (LIVRES.some((p) => caminho === p || caminho.startsWith(p + '/'))) return next();
    const token = req.cookies?.token || req.headers.authorization?.replace('Bearer ', '');
    if (!token) return next();
    let dec;
    try { dec = verificarToken(token); } catch { return next(); }
    try {
      const ac = await acessosDoUsuario(dec.id_usuario);
      req.acessos = ac;
      if (!ac.ativo) return res.status(401).json({ sucesso: false, erro: 'Usuário inativo', mensagem: 'Usuário inativo' });
      const menus = menusDaApi(caminho);
      if (!menus.length) return next();   // rota fora do catálogo: segue como antes
      const tipo = ['GET', 'HEAD', 'OPTIONS'].includes(req.method) ? 'ver' : 'alterar';
      if (podeAlgum({ acessos: ac.acessos }, menus, tipo)) return next();
      const nomes = menus.map((k) => MENUS.find((m) => m.chave === k)?.titulo || k).join(' ou ');
      return res.status(403).json({ sucesso: false, erro: 'Acesso negado',
        mensagem: tipo === 'ver' ? `Seu usuário não tem acesso a: ${nomes}.` : `Seu usuário pode só consultar (sem alterar): ${nomes}.` });
    } catch (e) {
      console.error('❌ Erro ao conferir acessos:', e);
      return res.status(500).json({ sucesso: false, mensagem: 'Erro ao conferir o acesso.' });
    }
  };
}

// ---------- aviso ao iniciar o servidor: tela ou API que ficou fora do catálogo
// (menu novo sem entrada aqui não aparece na tela de acessos e não tem trava por menu)
const FORA_DO_MENU = ['/login.html', '/orc_rateio_modal.html'];
export function avisarForaDoCatalogo(app) {
  const paginas = new Set(MENUS.flatMap((m) => m.paginas));
  const apis = MENUS.flatMap((m) => m.apis).map((p) => p.replace(/^=/, ''));
  const faltam = [];
  for (const l of app._router?.stack || []) {
    if (l.route?.path) {
      for (const p of [].concat(l.route.path)) if (typeof p === 'string' && p.endsWith('.html') && !FORA_DO_MENU.includes(p) && !paginas.has(p)) faltam.push('tela ' + p);
    } else if (l.name === 'router') {
      const m = String(l.regexp).match(/\^\\\/api\\\/([a-z_-]+)/i);   // ex.: /^\/api\/comandas\/?(?=\/|$)/i
      if (!m) continue;
      const pre = '/api/' + m[1];
      if (!LIVRES.includes(pre) && !apis.some((a) => a === pre || a.startsWith(pre + '/'))) faltam.push('API ' + pre);
    }
  }
  if (faltam.length) console.warn('⚠️ ACESSOS: fora do catálogo (config/acessos.js), sem trava por menu e fora da tela de acessos:', [...new Set(faltam)].join(', '));
  else console.log('🔐 Acessos: todas as telas e APIs estão no catálogo de menus.');
}
