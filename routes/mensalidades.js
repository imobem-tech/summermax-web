// ============================================================
// 📋 MENSALIDADES: TABELA DE PREÇOS E ORÇAMENTO — V.2612021400 (item 40 da lista de ideias)
//
// Cálculo (nesta ordem):
//   1. base = pés (arredondado para cima) × R$/pé da faixa, nunca abaixo do mínimo do tipo
//   2. × percentual do plano (A completo, B básico, Eventual)
//   3. × fator do local (Graciosa / CTG)
//   4. + acréscimos marcados (em % sobre o valor até aqui, ou em R$)
//   5. + taxa por cotista a partir do 2º  -> valor mensal da embarcação (dividido entre os cotistas)
//   6. − desconto da forma de pagamento (semestral / anual antecipado)
//
// Tabelas (criadas só com o "sim" do Ricardo):
//   mens_tabela_precos  uma linha por versão da tabela (vigência + config em JSON); vale a mais nova já vigente
//   mens_orcamento      orçamentos gerados (entrada, resultado, valor e texto do WhatsApp)
// Sem as tabelas: usa a tabela de EXEMPLO abaixo e não grava nada.
//
// GET  /api/mensalidades/tabela              tabela vigente + versões
// POST /api/mensalidades/tabela              nova versão { vigencia, config, obs }   (ação cad.mensalidades.tabela)
// POST /api/mensalidades/calcular            { entrada } -> resultado (não grava)
// GET  /api/mensalidades/embarcacao/:pb      dados para preencher o orçamento a partir de uma embarcação
// GET  /api/mensalidades/orcamentos          últimos orçamentos
// POST /api/mensalidades/orcamentos          { entrada } -> calcula e grava
// GET  /api/mensalidades/comparar            aplica a tabela nas embarcações ativas e compara com o que pagam hoje
// Cópia local: grava só com MENSALIDADES_LIBERAR_GRAVACAO=sim no .env.
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { autenticar } from '../middlewares/auth.js';
import { pode, podeAlgum } from '../config/acessos.js';

const router = express.Router();
router.use(autenticar);

const LIBERAR = String(process.env.MENSALIDADES_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const TIPOS = ['LANCHA', 'MOTO AQUATICA', 'JET BOAT', 'CANOA', 'PONTOON', 'IATE', 'RIVER BOAT', 'OUTROS'];

// Tabela de EXEMPLO. Ajustar na tela.
// R$/pé: o que se cobra hoje nas embarcações com os pés no cadastro (02/12/2026): ~R$ 43/pé (lanchas de 14 a 30 pés, de R$ 42,50 a R$ 45).
// Reajuste por faixa de valor: mediana dos 193 aumentos das mensalidades da Náutica no Contas_Receber (2018-2026, aumentos de 1% a 40%).
export const TABELA_EXEMPLO = {
  faixas: [
    { ate: 16, valor_pe: 43 }, { ate: 22, valor_pe: 43 }, { ate: 26, valor_pe: 43 }, { ate: 32, valor_pe: 43 }, { ate: null, valor_pe: 43 },
  ],
  minimos: { LANCHA: 550, 'MOTO AQUATICA': 400, 'JET BOAT': 450, CANOA: 380, PONTOON: 800, IATE: 1200, 'RIVER BOAT': 550, OUTROS: 450 },
  // R$ por pé próprio de um tipo (no lugar das faixas). Pontoon: começa igual às lanchas; os 2 que parecem pontoons pagam ~R$ 42-43/pé hoje.
  valor_pe_tipo: { PONTOON: 43 },
  // Acréscimo para embarcação cabinada acima de X pés (marcado no orçamento)
  cabinada: { acima_de: 26, tipo: 'pct', valor: 10 },
  planos: [
    { chave: 'A', nome: 'Plano A (completo)', pct: 100, taxa_saida: 0, inclui: 'Descidas e subidas no horário de expediente, lavagem após o uso e checklist.' },
    { chave: 'B', nome: 'Plano B (básico)', pct: 72, taxa_saida: 0, inclui: 'Guarda da embarcação e até 4 descidas por mês.' },
    { chave: 'E', nome: 'Eventual', pct: 50, taxa_saida: 80, inclui: 'Guarda da embarcação; cada saída é cobrada à parte.' },
  ],
  locais: [{ chave: 'GRACIOSA', nome: 'Graciosa', fator: 1 }, { chave: 'CTG', nome: 'CTG', fator: 1 }],
  adicionais: [
    { chave: 'largo', nome: 'Barco largo / capota rígida / torre', tipo: 'pct', valor: 10 },
    { chave: 'sem_carreta', nome: 'Sem carreta própria (usa a da marina)', tipo: 'fixo', valor: 80 },
    { chave: 'energia', nome: 'Carregador de bateria / energia', tipo: 'fixo', valor: 40 },
    { chave: 'lavagem', nome: 'Lavagem completa extra (todo mês)', tipo: 'fixo', valor: 60 },
  ],
  cotista_adicional: 40,
  pagamentos: [
    { chave: 'mensal', nome: 'Mensal', meses: 1, desconto: 0 },
    { chave: 'semestral', nome: 'Semestral antecipado', meses: 6, desconto: 5 },
    { chave: 'anual', nome: 'Anual antecipado', meses: 12, desconto: 10 },
  ],
  reajuste: [
    { ate: 300, pct: 26 }, { ate: 400, pct: 16 }, { ate: 500, pct: 13 }, { ate: 600, pct: 19 },
    { ate: 800, pct: 16 }, { ate: 1000, pct: 15 }, { ate: null, pct: 15 },
  ],
  arredondar: true,
  validade_dias: 15,
  empresa: 'SUMMER NÁUTICA',
};

// Reajuste padrão de uma mensalidade atual: % da faixa em que o valor está (faixa = "abaixo de R$ ate")
export function reajustar(cfg, valor) {
  const v = Number(valor);
  const fx = Array.isArray(cfg?.reajuste) && cfg.reajuste.length ? cfg.reajuste : TABELA_EXEMPLO.reajuste;
  if (!(v > 0)) return null;
  const f = fx.find((x) => x.ate === null || v < x.ate);
  const novo = v * (1 + f.pct / 100);
  return { pct: f.pct, novo: cfg?.arredondar === false ? r2(novo) : Math.round(novo) };
}

// Plano_Contrato do cadastro -> plano e local da tabela
const PLANO_CADASTRO = {
  Plano_A: ['A', 'GRACIOSA'], Plano_A_ctg: ['A', 'CTG'], Plano_B: ['B', 'GRACIOSA'],
  Eventual: ['E', 'GRACIOSA'], Eventual_ctg: ['E', 'CTG'],
};

// ---------- utilidades
const num = (v) => { const n = Number(String(v ?? '').trim().replace(',', '.')); return Number.isFinite(n) ? n : NaN; };
const r2 = (v) => Math.round(v * 100) / 100;
const brl = (v) => 'R$ ' + Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const quem = (req) => String(req.usuario?.nome || req.usuario?.email || 'site').trim();
const tabelaFalta = (e) => e?.code === '42P01';
const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
const podeTabela = (u) => pode(u, 'cad.mensalidades', 'alterar') && pode(u, 'cad.mensalidades.tabela', 'sim');
// administrativo (tabela de preços e comparação com os contratos) x Operacional (só o orçamento) — V.2612021700
const podeAdmin = (u) => pode(u, 'cad.mensalidades', 'ver');
const podeGravarOrc = (u) => podeAlgum(u, ['cad.mensalidades', 'op.mensalidades'], 'alterar');

// ---------- conferência da configuração (ao gravar uma versão nova)
export function validarConfig(c) {
  const erro = (m) => ({ erro: m });
  if (!c || typeof c !== 'object') return erro('Tabela inválida.');
  const pos = (v, rot, max = 1e6) => { const n = num(v); return n >= 0 && n <= max ? n : null; };
  const faixas = Array.isArray(c.faixas) ? c.faixas : [];
  if (!faixas.length || faixas.length > 15) return erro('Informe de 1 a 15 faixas de tamanho.');
  const fx = [];
  for (let i = 0; i < faixas.length; i++) {
    const ult = i === faixas.length - 1;
    const ate = ult ? null : pos(faixas[i].ate, '', 300);
    const vp = pos(faixas[i].valor_pe, '', 10000);
    if (!ult && (ate === null || ate <= 0)) return erro(`Faixa ${i + 1}: informe até quantos pés.`);
    if (vp === null) return erro(`Faixa ${i + 1}: valor por pé inválido.`);
    if (!ult && fx.length && ate <= fx[fx.length - 1].ate) return erro('As faixas precisam estar em ordem crescente de pés.');
    fx.push({ ate: ult ? null : Math.round(ate), valor_pe: r2(vp) });
  }
  const minimos = {};
  for (const t of TIPOS) { const v = pos(c.minimos?.[t] ?? TABELA_EXEMPLO.minimos[t], '', 1e5); if (v === null) return erro(`Mínimo de ${t} inválido.`); minimos[t] = r2(v); }
  const valor_pe_tipo = {};
  for (const [tp, vp] of Object.entries(c.valor_pe_tipo || {})) {
    if (!TIPOS.includes(tp) || vp === '' || vp === null || vp === undefined) continue;
    const v = pos(vp, '', 10000); if (v === null || v === 0) return erro(`R$ por pé de ${tp} inválido.`);
    valor_pe_tipo[tp] = r2(v);
  }
  const cb = c.cabinada || TABELA_EXEMPLO.cabinada;
  const cbAcima = pos(cb.acima_de, '', 300), cbValor = pos(cb.valor, '', 1e5);
  if (cbAcima === null || cbValor === null || !['pct', 'fixo'].includes(cb.tipo)) return erro('Acréscimo de cabinada inválido.');
  const cabinada = { acima_de: Math.round(cbAcima), tipo: cb.tipo, valor: r2(cbValor) };
  const planos = [];
  for (const p of c.planos || []) {
    const pct = pos(p.pct, '', 500), ts = pos(p.taxa_saida ?? 0, '', 1e5);
    if (!['A', 'B', 'E'].includes(p.chave)) return erro('Plano inválido.');
    if (pct === null || ts === null) return erro(`${p.nome || p.chave}: percentual ou taxa por saída inválidos.`);
    planos.push({ chave: p.chave, nome: String(p.nome || p.chave).slice(0, 60), pct: r2(pct), taxa_saida: r2(ts), inclui: String(p.inclui || '').slice(0, 300) });
  }
  if (planos.length !== 3) return erro('Os três planos (A, B e Eventual) precisam estar na tabela.');
  const locais = [];
  for (const l of c.locais || []) {
    const f = pos(l.fator, '', 10);
    if (!['GRACIOSA', 'CTG'].includes(l.chave) || f === null || f === 0) return erro(`Local ${l.nome || l.chave}: fator inválido.`);
    locais.push({ chave: l.chave, nome: String(l.nome || l.chave).slice(0, 40), fator: Math.round(f * 1000) / 1000 });
  }
  if (locais.length !== 2) return erro('Os dois locais (Graciosa e CTG) precisam estar na tabela.');
  const adicionais = [];
  const chaves = new Set();
  for (const a of c.adicionais || []) {
    const nome = String(a.nome || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!nome) continue;
    const v = pos(a.valor, '', 1e5);
    if (!['pct', 'fixo'].includes(a.tipo) || v === null) return erro(`Acréscimo "${nome}": valor inválido.`);
    let chave = String(a.chave || nome).toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'extra';
    while (chaves.has(chave)) chave += '_';
    chaves.add(chave);
    adicionais.push({ chave, nome, tipo: a.tipo, valor: r2(v) });
  }
  if (adicionais.length > 20) return erro('No máximo 20 acréscimos.');
  const cot = pos(c.cotista_adicional, '', 1e5); if (cot === null) return erro('Taxa por cotista inválida.');
  const pagamentos = [];
  for (const p of c.pagamentos || []) {
    const d = pos(p.desconto, '', 90);
    if (!['mensal', 'semestral', 'anual'].includes(p.chave) || d === null) return erro(`Desconto de ${p.nome || p.chave} inválido.`);
    pagamentos.push({ chave: p.chave, nome: String(p.nome || p.chave).slice(0, 40), meses: { mensal: 1, semestral: 6, anual: 12 }[p.chave], desconto: r2(d) });
  }
  if (pagamentos.length !== 3) return erro('As três formas de pagamento precisam estar na tabela.');
  const reajuste = [];
  const rj = Array.isArray(c.reajuste) && c.reajuste.length ? c.reajuste : TABELA_EXEMPLO.reajuste;
  if (rj.length > 15) return erro('No máximo 15 faixas de reajuste.');
  for (let i = 0; i < rj.length; i++) {
    const ult = i === rj.length - 1;
    const ate = ult ? null : pos(rj[i].ate, '', 1e6);
    const pct = pos(rj[i].pct, '', 200);
    if (!ult && (ate === null || ate <= 0)) return erro(`Reajuste, faixa ${i + 1}: informe o valor limite.`);
    if (pct === null) return erro(`Reajuste, faixa ${i + 1}: percentual inválido.`);
    if (!ult && reajuste.length && ate <= reajuste[reajuste.length - 1].ate) return erro('As faixas de reajuste precisam estar em ordem crescente de valor.');
    reajuste.push({ ate: ult ? null : r2(ate), pct: r2(pct) });
  }
  const val = pos(c.validade_dias, '', 365);
  if (val === null || val < 1) return erro('Validade do orçamento inválida.');
  return {
    config: {
      faixas: fx, minimos, valor_pe_tipo, cabinada, planos, locais, adicionais, cotista_adicional: r2(cot), pagamentos, reajuste,
      arredondar: c.arredondar !== false, validade_dias: Math.round(val), empresa: String(c.empresa || 'SUMMER NÁUTICA').slice(0, 60),
    },
  };
}

// ---------- o cálculo
export function calcular(cfg, e) {
  const tipo = String(e?.tipo || '').toUpperCase();
  const pesIn = num(e?.pes);
  if (!TIPOS.includes(tipo)) return { erro: 'Escolha o tipo da embarcação.' };
  if (!(pesIn > 0 && pesIn <= 200)) return { erro: 'Informe o tamanho em pés (de 1 a 200).' };
  const plano = cfg.planos.find((p) => p.chave === e?.plano);
  if (!plano) return { erro: 'Escolha o plano.' };
  const local = cfg.locais.find((l) => l.chave === e?.local);
  if (!local) return { erro: 'Escolha o local.' };
  const pag = cfg.pagamentos.find((p) => p.chave === (e?.pagamento || 'mensal'));
  if (!pag) return { erro: 'Escolha a forma de pagamento.' };
  const cotistas = Math.round(num(e?.cotistas ?? 1));
  if (!(cotistas >= 1 && cotistas <= 20)) return { erro: 'Cotistas: de 1 a 20.' };
  const marcados = Array.isArray(e?.adicionais) ? e.adicionais : [];
  const adds = cfg.adicionais.filter((a) => marcados.includes(a.chave));

  const passos = [];
  const pes = Math.ceil(pesIn);
  const faixa = cfg.faixas.find((f) => f.ate === null || pes <= f.ate);
  const vpTipo = cfg.valor_pe_tipo?.[tipo];
  const valorPe = vpTipo > 0 ? vpTipo : faixa.valor_pe;
  const porPe = r2(pes * valorPe);
  const minimo = cfg.minimos[tipo] ?? 0;
  let v = Math.max(porPe, minimo);
  passos.push({ rot: 'Base pelo tamanho', det: `${pes} pés × ${brl(valorPe)} (${vpTipo > 0 ? 'valor próprio do ' + tipo : 'faixa ' + (faixa.ate === null ? 'acima' : 'até ' + faixa.ate + ' pés')}) = ${brl(porPe)}`, valor: porPe });
  if (minimo > porPe) passos.push({ rot: 'Mínimo do tipo', det: `${tipo}: mínimo de ${brl(minimo)}`, valor: minimo });
  if (plano.pct !== 100) { v = v * plano.pct / 100; passos.push({ rot: plano.nome, det: `${plano.pct}% do valor base`, valor: r2(v) }); }
  else passos.push({ rot: plano.nome, det: '100% do valor base', valor: r2(v) });
  if (local.fator !== 1) { v = v * local.fator; passos.push({ rot: `Local: ${local.nome}`, det: `× ${String(local.fator).replace('.', ',')}`, valor: r2(v) }); }
  const cb = cfg.cabinada;
  const cabinada = e?.cabinada === true && cb && pes > cb.acima_de;
  if (cabinada) {
    const ac = cb.tipo === 'pct' ? v * cb.valor / 100 : cb.valor;
    v += ac;
    passos.push({ rot: `Cabinada acima de ${cb.acima_de} pés`, det: cb.tipo === 'pct' ? `+ ${cb.valor}%` : `+ ${brl(cb.valor)}`, valor: r2(ac), soma: true });
  }
  const antesAdd = v;
  for (const a of adds) {
    const ac = a.tipo === 'pct' ? antesAdd * a.valor / 100 : a.valor;
    v += ac;
    passos.push({ rot: a.nome, det: a.tipo === 'pct' ? `+ ${a.valor}%` : `+ ${brl(a.valor)}`, valor: r2(ac), soma: true });
  }
  if (cotistas > 1 && cfg.cotista_adicional) {
    const ac = (cotistas - 1) * cfg.cotista_adicional;
    v += ac;
    passos.push({ rot: `${cotistas} cotistas`, det: `+ ${brl(cfg.cotista_adicional)} por cotista a partir do 2º`, valor: r2(ac), soma: true });
  }
  const cheio = cfg.arredondar ? Math.round(v) : r2(v);
  let mensal = cheio;
  if (pag.desconto) { mensal = cfg.arredondar ? Math.round(cheio * (1 - pag.desconto / 100)) : r2(cheio * (1 - pag.desconto / 100)); passos.push({ rot: pag.nome, det: `− ${pag.desconto}%`, valor: r2(mensal - cheio), soma: true }); }
  const porCotista = r2(mensal / cotistas);
  return {
    resultado: {
      tipo, pes, cabinada, cabinada_marcada: e?.cabinada === true, plano: plano.chave, plano_nome: plano.nome, inclui: plano.inclui, taxa_saida: plano.taxa_saida,
      local: local.chave, local_nome: local.nome, cotistas, adicionais: adds.map((a) => a.nome),
      pagamento: pag.chave, pagamento_nome: pag.nome, meses: pag.meses, desconto: pag.desconto,
      valor_sem_desconto: cheio, valor_mensal: mensal, por_cotista: porCotista, total_periodo: r2(mensal * pag.meses), passos,
    },
  };
}

function textoWhatsApp(cfg, r, e) {
  const validade = new Date(Date.now() + cfg.validade_dias * 864e5).toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
  const emb = [r.tipo + (r.cabinada_marcada ? ' CABINADA' : ''), `${r.pes} pés`, e?.nome_embarcacao ? String(e.nome_embarcacao).toUpperCase() : ''].filter(Boolean).join(' · ');
  const l = [`📋 *ORÇAMENTO DE MENSALIDADE — ${cfg.empresa}*`, ''];
  if (e?.cliente_nome) l.push(`👤 ${String(e.cliente_nome).trim()}`);
  l.push(`🚤 ${emb}`, `📍 ${r.plano_nome} · ${r.local_nome}`);
  if (r.adicionais.length) l.push(`➕ ${r.adicionais.join(', ')}`);
  l.push('');
  if (r.desconto) {
    l.push(`💰 Mensalidade: ~${brl(r.valor_sem_desconto)}~ *${brl(r.valor_mensal)}* (${r.pagamento_nome.toLowerCase()}, −${String(r.desconto).replace('.', ',')}%)`);
    l.push(`   Total do período (${r.meses} meses): *${brl(r.total_periodo)}*`);
  } else l.push(`💰 Mensalidade: *${brl(r.valor_mensal)}*`);
  if (r.cotistas > 1) l.push(`👥 ${r.cotistas} cotistas: ${brl(r.por_cotista)} por cotista/mês`);
  if (r.taxa_saida) l.push(`⛵ Cada saída: ${brl(r.taxa_saida)}`);
  if (r.inclui) l.push('', `✅ Inclui: ${r.inclui}`);
  if (e?.obs) l.push('', String(e.obs).trim().slice(0, 500));
  l.push('', `🗓 Orçamento válido até ${validade}.`);
  return l.join('\n');
}

// ---------- tabela vigente
async function tabelaVigente(db = pool) {
  try {
    const r = await db.query(`SELECT id, vigencia::text, config, obs, criado_por, to_char(criado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS criado_em
      FROM public.mens_tabela_precos WHERE vigencia <= $1::date ORDER BY vigencia DESC, id DESC LIMIT 1`, [hojeSP()]);
    if (r.rows.length) return { existe: true, tabela: r.rows[0], config: r.rows[0].config };
    return { existe: true, tabela: null, config: TABELA_EXEMPLO, exemplo: true };
  } catch (e) {
    if (tabelaFalta(e)) return { existe: false, tabela: null, config: TABELA_EXEMPLO, exemplo: true };
    throw e;
  }
}
function erroGravar(res, e, oque) {
  if (e.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use MENSALIDADES_LIBERAR_GRAVACAO=sim no .env.' });
  if (tabelaFalta(e)) return res.status(503).json({ sucesso: false, mensagem: 'As tabelas de mensalidades ainda não foram criadas no banco. Nada foi gravado.' });
  console.error(`❌ Erro ao ${oque}:`, e);
  return res.status(500).json({ sucesso: false, mensagem: `Erro ao ${oque}. Nada foi gravado.` });
}

router.get('/tabela', async (req, res) => {
  try {
    const v = await tabelaVigente();
    let versoes = [];
    if (v.existe) {
      versoes = (await pool.query(`SELECT id, vigencia::text, obs, criado_por, to_char(criado_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS criado_em
        FROM public.mens_tabela_precos ORDER BY vigencia DESC, id DESC LIMIT 30`)).rows;
    }
    res.json({ sucesso: true, tabelas_criadas: v.existe, exemplo: !!v.exemplo, tabela: v.tabela, config: v.config, versoes,
      pode_tabela: podeTabela(req.usuario), pode_admin: podeAdmin(req.usuario), pode_gravar: podeGravarOrc(req.usuario), tipos: TIPOS, hoje: hojeSP() });
  } catch (e) { console.error('❌ Erro ao ler a tabela de mensalidades:', e); res.status(500).json({ sucesso: false, mensagem: 'Erro ao ler a tabela de mensalidades' }); }
});

router.get('/tabela/:id', async (req, res) => {
  if (!podeAdmin(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Só no menu administrativo 📋 Mensalidades.' });
  try {
    const r = await pool.query(`SELECT id, vigencia::text, config, obs FROM public.mens_tabela_precos WHERE id = $1`, [Number(req.params.id) || 0]);
    if (!r.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Versão não encontrada' });
    res.json({ sucesso: true, ...r.rows[0] });
  } catch (e) { if (tabelaFalta(e)) return res.status(404).json({ sucesso: false, mensagem: 'Tabelas ainda não criadas' }); res.status(500).json({ sucesso: false, mensagem: 'Erro ao ler a versão' }); }
});

router.post('/tabela', async (req, res) => {
  if (!podeTabela(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode alterar a tabela de preços.' });
  const v = validarConfig(req.body?.config);
  if (v.erro) return res.status(400).json({ sucesso: false, mensagem: v.erro });
  const vig = String(req.body?.vigencia || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(vig) || Number.isNaN(Date.parse(vig))) return res.status(400).json({ sucesso: false, mensagem: 'Informe a data de início da vigência.' });
  const obs = String(req.body?.obs || '').trim().slice(0, 300) || null;
  let client;
  try {
    client = await getClient();
    await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
    const r = await client.query(`INSERT INTO public.mens_tabela_precos (vigencia, config, obs, criado_por) VALUES ($1, $2, $3, $4) RETURNING id`, [vig, v.config, obs, quem(req)]);
    await client.query('COMMIT');
    console.log(`📋 Tabela de mensalidades ${r.rows[0].id} (vigência ${vig}) gravada por ${req.usuario.email}`);
    res.json({ sucesso: true, id: r.rows[0].id });
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroGravar(res, e, 'gravar a tabela de preços');
  } finally { if (client) client.release(); }
});

// Prévia: quem pode alterar a tabela manda a config que está editando (não grava nada)
async function configDaRequisicao(req) {
  if (req.body?.config && podeTabela(req.usuario)) {
    const v = validarConfig(req.body.config);
    if (v.erro) return { erro: 'Tabela em edição: ' + v.erro };
    return { config: v.config, previa: true };
  }
  return tabelaVigente();
}

router.post('/calcular', async (req, res) => {
  try {
    const v = await configDaRequisicao(req);
    if (v.erro) return res.status(400).json({ sucesso: false, mensagem: v.erro });
    const c = calcular(v.config, req.body?.entrada);
    if (c.erro) return res.status(400).json({ sucesso: false, mensagem: c.erro });
    res.json({ sucesso: true, exemplo: !!v.exemplo, previa: !!v.previa, resultado: c.resultado, texto: textoWhatsApp(v.config, c.resultado, req.body?.entrada) });
  } catch (e) { console.error('❌ Erro ao calcular mensalidade:', e); res.status(500).json({ sucesso: false, mensagem: 'Erro ao calcular' }); }
});

router.get('/embarcacao/:pb', async (req, res) => {
  const pb = Number(req.params.pb);
  if (!Number.isInteger(pb) || pb <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Número inválido' });
  try {
    const r = await pool.query(`
      SELECT e."Num_PB" AS pb, e."Nome_Embar" AS nome, e."Tipo_Embar" AS tipo, e."Pés" AS pes, e."Plano_Contrato" AS plano, e."Cod_Cliente" AS dono_cod,
             c."Cliente_Nome" AS dono,
             (SELECT count(DISTINCT a."Cod_Pessoa") FROM public."P_BOAT_4_Autorizados" a WHERE a."Cod_Embarcacao" = e."Num_PB" AND a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL) AS cotistas,
             (SELECT sum(a."Vlr_mensal") FROM public."P_BOAT_4_Autorizados" a WHERE a."Cod_Embarcacao" = e."Num_PB" AND a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL) AS atual
      FROM public."P_BOAT_1_Embarcacao" e LEFT JOIN public."Cliente" c ON c."Codigo" = e."Cod_Cliente"
      WHERE e."Num_PB" = $1`, [pb]);
    if (!r.rows.length) return res.status(404).json({ sucesso: false, mensagem: 'Embarcação não encontrada' });
    const x = r.rows[0];
    const [plano, local] = PLANO_CADASTRO[x.plano] || ['A', 'GRACIOSA'];
    const v = await tabelaVigente();
    const rj = reajustar(v.config, x.atual);
    res.json({ sucesso: true, reajuste: rj, pb: Number(x.pb), nome: x.nome, tipo: TIPOS.includes(String(x.tipo || '').toUpperCase()) ? String(x.tipo).toUpperCase() : 'OUTROS',
      pes: Number(x.pes) > 0 ? Number(x.pes) : null, plano, local, plano_cadastro: x.plano, cotistas: Math.max(1, Number(x.cotistas) || 1),
      dono_cod: x.dono_cod ? Number(x.dono_cod) : null, dono: x.dono, atual: x.atual === null ? null : Number(x.atual) });
  } catch (e) { console.error('❌ Erro ao ler embarcação para orçamento:', e); res.status(500).json({ sucesso: false, mensagem: 'Erro ao ler a embarcação' }); }
});

router.get('/orcamentos', async (req, res) => {
  try {
    const r = await pool.query(`SELECT id, to_char(criado_em AT TIME ZONE 'America/Sao_Paulo', 'DD/MM/YYYY HH24:MI') AS quando, criado_por, cliente_nome, num_pb, valor_mensal::float AS valor_mensal,
        entrada, resultado, texto FROM public.mens_orcamento ORDER BY id DESC LIMIT 50`);
    res.json({ sucesso: true, orcamentos: r.rows });
  } catch (e) {
    if (tabelaFalta(e)) return res.json({ sucesso: true, orcamentos: [], tabelas_criadas: false });
    console.error('❌ Erro ao listar orçamentos:', e); res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os orçamentos' });
  }
});

router.post('/orcamentos', async (req, res) => {
  if (!podeGravarOrc(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode gravar orçamentos.' });
  const e = req.body?.entrada || {};
  let client;
  try {
    const v = await tabelaVigente();
    if (!v.existe) return res.status(503).json({ sucesso: false, mensagem: 'As tabelas de mensalidades ainda não foram criadas no banco. Dá para calcular e copiar o texto, mas não gravar.' });
    if (v.exemplo) return res.status(409).json({ sucesso: false, mensagem: 'Grave primeiro a tabela de preços (aba 📋 Tabela de preços). O orçamento fica guardado com a versão usada.' });
    const c = calcular(v.config, e);
    if (c.erro) return res.status(400).json({ sucesso: false, mensagem: c.erro });
    const texto = textoWhatsApp(v.config, c.resultado, e);
    const pb = Number(e.pb) > 0 ? Number(e.pb) : null, cod = Number(e.cliente_cod) > 0 ? Number(e.cliente_cod) : null;
    const nome = String(e.cliente_nome || '').trim().slice(0, 120) || null;
    client = await getClient();
    await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
    const r = await client.query(`INSERT INTO public.mens_orcamento (criado_por, tabela_id, cod_cliente, cliente_nome, num_pb, entrada, resultado, valor_mensal, texto)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`, [quem(req), v.tabela.id, cod, nome, pb, e, c.resultado, c.resultado.valor_mensal, texto]);
    await client.query('COMMIT');
    res.json({ sucesso: true, id: r.rows[0].id, resultado: c.resultado, texto });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    erroGravar(res, err, 'gravar o orçamento');
  } finally { if (client) client.release(); }
});

// Aplica a tabela vigente nas embarcações ativas com o tamanho (pés) preenchido e compara com o que pagam hoje
async function comparar(req, res) {
  if (!podeAdmin(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'A comparação com os contratos fica só no menu administrativo 📋 Mensalidades.' });
  try {
    const v = req.method === 'POST' ? await configDaRequisicao(req) : await tabelaVigente();
    if (v.erro) return res.status(400).json({ sucesso: false, mensagem: v.erro });
    const r = await pool.query(`
      SELECT e."Num_PB" AS pb, e."Nome_Embar" AS nome, e."Tipo_Embar" AS tipo, e."Pés" AS pes, e."Plano_Contrato" AS plano, c."Cliente_Nome" AS dono,
             (SELECT count(DISTINCT a."Cod_Pessoa") FROM public."P_BOAT_4_Autorizados" a WHERE a."Cod_Embarcacao" = e."Num_PB" AND a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL) AS cotistas,
             (SELECT sum(a."Vlr_mensal") FROM public."P_BOAT_4_Autorizados" a WHERE a."Cod_Embarcacao" = e."Num_PB" AND a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL) AS atual
      FROM public."P_BOAT_1_Embarcacao" e LEFT JOIN public."Cliente" c ON c."Codigo" = e."Cod_Cliente"
      WHERE e."Plano_Contrato" IS NOT NULL AND e."Plano_Contrato" <> 'Cancelado' AND upper(coalesce(e."Tipo_Embar", '')) <> 'TESTE'
      ORDER BY e."Num_PB"`);
    const com = [], sem = [];
    for (const x of r.rows) {
      const [plano, local] = PLANO_CADASTRO[x.plano] || ['A', 'GRACIOSA'];
      const tipo = TIPOS.includes(String(x.tipo || '').toUpperCase()) ? String(x.tipo).toUpperCase() : 'OUTROS';
      const atual = x.atual === null ? null : Number(x.atual);
      const linha = { pb: Number(x.pb), nome: x.nome, dono: x.dono, tipo, plano_cadastro: x.plano, cotistas: Math.max(1, Number(x.cotistas) || 1), atual };
      const rj = reajustar(v.config, atual);
      linha.reajuste_pct = rj?.pct ?? null; linha.reajustado = rj?.novo ?? null;
      if (!(Number(x.pes) > 0)) { sem.push(linha); continue; }
      const c = calcular(v.config, { tipo, pes: Number(x.pes), plano, local, cotistas: linha.cotistas, pagamento: 'mensal', adicionais: [] });
      com.push({ ...linha, pes: Number(x.pes), tabela: c.resultado?.valor_mensal ?? null, dif: c.resultado && atual !== null ? r2(c.resultado.valor_mensal - atual) : null });
    }
    res.json({ sucesso: true, exemplo: !!v.exemplo, previa: !!v.previa, com, sem });
  } catch (e) { console.error('❌ Erro ao comparar mensalidades:', e); res.status(500).json({ sucesso: false, mensagem: 'Erro ao comparar' }); }
}
router.get('/comparar', comparar);
router.post('/comparar', comparar);   // com a tabela em edição (prévia)

export default router;
