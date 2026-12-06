// ============================================================
// 👥 RH: ESCALA DE FUNCIONÁRIOS — V.2612061900 (item 47, pedido do Ricardo em 06/12/2026)
// V.2612061900: modelo "rodizio" 5x2 (segunda + 1 domingo/mês, terça/quarta alternando), sorteio e troca de folga
// Funcionários = produtos do grupo 2 / subgrupo 9 ("REC/ATIVIDADE PART. <nome>"), a mesma lista do Access.
// Setor e local ficam no próprio Produto (campos que não eram usados por ninguém):
//   "Classe"     = setor  (1 = Pátio, 2 = Administrativo)
//   "Fabricante" = local  (1 = CTG,   2 = Graciosa)
// Escala (tabela rh_escala):
//   padrão: vale a partir de uma data (mudar o padrão não reescreve o passado)
//     semanal -> folgas fixas em dias da semana (6x1 = 1 folga, 5x2 = 2 folgas)
//     ciclo   -> trabalha N dias, folga M, a partir de uma data (12x36 = 1 x 1)
//     fora    -> não entra na escala
//   ajuste: um dia (trabalho ou folga, com horário próprio); apagar o ajuste = volta ao padrão
// Afastamentos (rh_afastamento): férias, atestado, falta, licença; valem acima do ajuste e do padrão.
//
// GET  /api/rh/escala?de=AAAA-MM-DD&ate=AAAA-MM-DD   grade calculada (até 62 dias)
// GET  /api/rh/funcionarios                           cadastro + histórico de padrões
// POST /api/rh/funcionarios/:cod                      { setor, local, padrao?: { modelo, ..., hora_ini, hora_fim, desde } }
// POST /api/rh/ajuste                                  { cod, data, situacao: 'trabalho'|'folga'|'padrao', hora_ini, hora_fim, obs }
// GET  /api/rh/afastamentos?todos=1
// POST /api/rh/afastamentos                            { cod, tipo, inicio, fim, obs }
// POST /api/rh/afastamentos/:id/excluir
// Acesso: menu rh.escala (ver = consultar; alterar = gravar). Cópia local: grava só com RH_LIBERAR_GRAVACAO=sim.
// ============================================================

import express from 'express';
import pool from '../db/connection.js';
import { autenticar } from '../middlewares/auth.js';
import { pode } from '../config/acessos.js';

const router = express.Router();
router.use(autenticar);

const LIBERAR = String(process.env.RH_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const SETORES = { 1: 'Pátio', 2: 'Administrativo' };
const LOCAIS = { 1: 'CTG', 2: 'Graciosa' };
const TIPOS_AFAST = { ferias: 'Férias', atestado: 'Atestado', falta: 'Falta', licenca: 'Licença', outro: 'Outro' };
const PREFIXO = 'REC/ATIVIDADE PART.';

const limpa = (s, max) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const quem = (req) => req.usuario.nome || req.usuario.email || 'site';
const podeAlterar = (u) => pode(u, 'rh.escala', 'alterar');
const dataOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '')) && !Number.isNaN(Date.parse(s + 'T00:00:00Z'));
const horaOk = (s) => s === null || s === '' || s === undefined || /^([01]\d|2[0-3]):[0-5]\d$/.test(String(s));
const hora = (s) => (s ? String(s).slice(0, 5) : null);
const diaMs = 864e5;
const paraMs = (s) => Date.parse(s + 'T00:00:00Z');
const deMs = (ms) => new Date(ms).toISOString().slice(0, 10);
const falha = (status, msg) => Object.assign(new Error(msg), { status });

function erroGravacao(res, erro, oque) {
  if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use RH_LIBERAR_GRAVACAO=sim no .env.' });
  if (erro.status) return res.status(erro.status).json({ sucesso: false, mensagem: erro.message });
  console.error(`❌ Erro ao ${oque}:`, erro);
  return res.status(500).json({ sucesso: false, mensagem: `Erro ao ${oque}. Nada foi gravado.` });
}

async function gravar(fn) {
  const client = await pool.connect();
  try {
    await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
    const r = await fn(client);
    await client.query('COMMIT');
    return r;
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally { client.release(); }
}

// ---------- funcionários (um por código; o cadastro de produtos tem códigos repetidos: vale o de menor ID)
async function funcionarios(db) {
  const r = await db.query(`
    SELECT DISTINCT ON (p."Codigo") p."Codigo" AS cod, trim(substr(p."descrição", ${PREFIXO.length + 1})) AS nome,
           p."Classe" AS setor, p."Fabricante" AS local, COALESCE(p."Inativo", false) AS inativo
      FROM public."Produto" p
     WHERE p."Grupo" = 2 AND p."Sub_Grupo" = 9 AND p."descrição" LIKE $1
     ORDER BY p."Codigo", p."ID"`, [PREFIXO + '%']);
  return r.rows.map((x) => ({
    cod: Number(x.cod), nome: x.nome || `#${x.cod}`, inativo: !!x.inativo,
    setor: SETORES[Number(x.setor)] ? Number(x.setor) : null, local: LOCAIS[Number(x.local)] ? Number(x.local) : null,
  })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
}

const linhaEscala = (x) => ({
  id: Number(x.id), cod: Number(x.cod_produto), tipo: x.tipo, data: x.data_txt, situacao: x.situacao,
  hora_ini: hora(x.hora_ini), hora_fim: hora(x.hora_fim), padrao: x.padrao, obs: x.obs, criado_por: x.criado_por, criado_em: x.criado_txt,
});
const SQL_ESCALA = `SELECT e.*, to_char(e.data, 'YYYY-MM-DD') AS data_txt, to_char(e.criado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI') AS criado_txt FROM public.rh_escala e`;
const linhaAfast = (x) => ({
  id: Number(x.id), cod: Number(x.cod_produto), tipo: x.tipo, tipo_nome: TIPOS_AFAST[x.tipo] || x.tipo,
  inicio: x.inicio_txt, fim: x.fim_txt, obs: x.obs, criado_por: x.criado_por, criado_em: x.criado_txt,
});
const SQL_AFAST = `SELECT a.*, to_char(a.inicio, 'YYYY-MM-DD') AS inicio_txt, to_char(a.fim, 'YYYY-MM-DD') AS fim_txt,
                          to_char(a.criado_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI') AS criado_txt
                     FROM public.rh_afastamento a WHERE a.excluido_em IS NULL`;

// ---------- cálculo de um dia pelo padrão
function peloPadrao(p, dia) {
  if (!p) return { sit: 'sem' };
  const cfg = p.padrao || {};
  if (cfg.modelo === 'fora') return { sit: 'fora' };
  let trabalha;
  if (cfg.modelo === 'rodizio') {
    // V.2612061900 — rodízio 5x2 (regra do Ricardo, 06/12/2026). Semana = domingo a sábado.
    //  segunda: todos folgam; cada um tem 1 domingo por mês (a mesma posição todo mês: 1º, 2º, 3º, 4º domingo);
    //  na semana do seu domingo folga domingo + segunda; nas outras, a 2ª folga alterna terça/quarta semana a semana.
    const w = new Date(paraMs(dia)).getUTCDay();
    const domMs = paraMs(dia) - w * diaMs;                       // domingo da semana
    const posDom = Math.floor((Number(deMs(domMs).slice(8)) - 1) / 7) + 1;   // é o n-ésimo domingo do mês dele
    if (w === 1) trabalha = false;
    else if (posDom === Number(cfg.domingo)) trabalha = w !== 0;
    else if (w === 0) trabalha = true;
    else {
      const ancora = paraMs(p.data) - new Date(paraMs(p.data)).getUTCDay() * diaMs;   // domingo da semana em que o padrão começou
      const k = Math.round((domMs - ancora) / (7 * diaMs));
      // primeira: 'ter'/'qua' = alterna começando nesse dia; 'so_ter'...'so_sab' = folga fixa nesse dia (V.2612062000 Sara; V.2612062200 qui/sex/sáb)
      const fixo = { so_ter: 2, so_qua: 3, so_qui: 4, so_sex: 5, so_sab: 6 }[cfg.primeira];
      const diaFolga = fixo ? fixo : ((((k % 2) + 2) % 2 === 0) === (cfg.primeira !== 'qua')) ? 2 : 3;   // 2 = terça, 3 = quarta
      trabalha = w !== diaFolga;
    }
  } else if (cfg.modelo === 'ciclo') {
    const n = Number(cfg.trabalha), m = Number(cfg.folga);
    const dif = Math.round((paraMs(dia) - paraMs(cfg.inicio)) / diaMs);
    const pos = ((dif % (n + m)) + (n + m)) % (n + m);
    trabalha = pos < n;
  } else {
    const dow = new Date(paraMs(dia)).getUTCDay();
    trabalha = !(cfg.folgas || []).includes(dow);
  }
  return trabalha ? { sit: 'trabalho', hi: p.hora_ini, hf: p.hora_fim } : { sit: 'folga' };
}

// ---------- 📅 grade da escala (padrão -> ajuste -> afastamento), também usada na troca de folga
async function montarGrade(db, de, ate) {
  const nDias = Math.round((paraMs(ate) - paraMs(de)) / diaMs) + 1;
  const dias = Array.from({ length: nDias }, (_, i) => deMs(paraMs(de) + i * diaMs));
  const funcs = await funcionarios(db);
  const padroes = (await db.query(`${SQL_ESCALA} WHERE e.tipo = 'padrao' AND e.data <= $1 ORDER BY e.data`, [ate])).rows.map(linhaEscala);
  const ajustes = (await db.query(`${SQL_ESCALA} WHERE e.tipo = 'ajuste' AND e.data BETWEEN $1 AND $2`, [de, ate])).rows.map(linhaEscala);
  const afasts = (await db.query(`${SQL_AFAST} AND a.inicio <= $2 AND a.fim >= $1 ORDER BY a.inicio`, [de, ate])).rows.map(linhaAfast);

  const porFunc = new Map(funcs.map((f) => [f.cod, { padroes: [], ajustes: new Map(), afasts: [] }]));
  for (const p of padroes) porFunc.get(p.cod)?.padroes.push(p);
  for (const a of ajustes) porFunc.get(a.cod)?.ajustes.set(a.data, a);
  for (const a of afasts) porFunc.get(a.cod)?.afasts.push(a);

  const linhas = funcs.map((f) => {
    const x = porFunc.get(f.cod);
    let ultimo = null;
    const grade = dias.map((dia) => {
      let p = null;
      for (const q of x.padroes) if (q.data <= dia) p = q;   // o mais recente já vigente
      if (p) ultimo = p;
      const af = x.afasts.find((a) => a.inicio <= dia && a.fim >= dia);
      if (af) return { sit: 'afast', tipo: af.tipo, af: af.id, obs: af.obs };
      const aj = x.ajustes.get(dia);
      if (aj) return { sit: aj.situacao, hi: aj.hora_ini, hf: aj.hora_fim, aj: aj.id, obs: aj.obs, por: aj.criado_por };
      return peloPadrao(p, dia);
    });
    // fora da escala o período todo (ou inativo sem nada marcado): não aparece na tela
    const visivel = grade.some((g) => g.sit !== 'fora' && g.sit !== 'sem') || (!f.inativo && grade.some((g) => g.sit === 'sem'));
    return { ...f, setor_nome: SETORES[f.setor] || null, local_nome: LOCAIS[f.local] || null, grade, visivel,
             hora_ini: ultimo?.hora_ini || null, hora_fim: ultimo?.hora_fim || null };
  });
  return { dias, linhas };
}

router.get('/escala', async (req, res) => {
  try {
    const de = String(req.query.de || ''), ate = String(req.query.ate || '');
    if (!dataOk(de) || !dataOk(ate) || ate < de) return res.status(400).json({ sucesso: false, mensagem: 'Período inválido.' });
    if (Math.round((paraMs(ate) - paraMs(de)) / diaMs) + 1 > 62) return res.status(400).json({ sucesso: false, mensagem: 'Período de no máximo 62 dias.' });
    const { dias, linhas } = await montarGrade(pool, de, ate);
    res.json({ sucesso: true, de, ate, dias, funcionarios: linhas.filter((l) => l.visivel), setores: SETORES, locais: LOCAIS, tipos_afast: TIPOS_AFAST, pode_alterar: podeAlterar(req.usuario) });
  } catch (e) {
    console.error('❌ Erro ao montar a escala:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao montar a escala' });
  }
});

// ---------- 👷 funcionários
router.get('/funcionarios', async (req, res) => {
  try {
    const funcs = await funcionarios(pool);
    const padroes = (await pool.query(`${SQL_ESCALA} WHERE e.tipo = 'padrao' ORDER BY e.data`)).rows.map(linhaEscala);
    const hoje = deMs(Date.now() - 3 * 3600e3);   // data de Brasília
    for (const f of funcs) {
      f.padroes = padroes.filter((p) => p.cod === f.cod);
      f.padrao_atual = [...f.padroes].reverse().find((p) => p.data <= hoje) || null;
      f.padrao_futuro = f.padroes.find((p) => p.data > hoje) || null;
    }
    res.json({ sucesso: true, funcionarios: funcs, setores: SETORES, locais: LOCAIS, pode_alterar: podeAlterar(req.usuario), hoje });
  } catch (e) {
    console.error('❌ Erro ao listar funcionários do RH:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os funcionários' });
  }
});

function lerPadrao(p) {
  if (!p) return null;
  const modelo = String(p.modelo || '');
  if (!dataOk(p.desde)) throw falha(400, 'Informe a partir de quando vale o padrão.');
  if (!horaOk(p.hora_ini) || !horaOk(p.hora_fim)) throw falha(400, 'Horário inválido (use HH:MM).');
  const base = { desde: p.desde, hora_ini: p.hora_ini || null, hora_fim: p.hora_fim || null };
  if (modelo === 'fora') return { ...base, hora_ini: null, hora_fim: null, cfg: { modelo: 'fora' } };
  if (modelo === 'semanal') {
    const folgas = [...new Set((p.folgas || []).map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort();
    if (folgas.length > 6) throw falha(400, 'Deixe pelo menos um dia de trabalho na semana.');
    return { ...base, cfg: { modelo: 'semanal', folgas } };
  }
  if (modelo === 'rodizio') {
    const dom = Number(p.domingo);
    if (!Number.isInteger(dom) || dom < 1 || dom > 5) throw falha(400, 'Escolha o domingo de folga do mês (1º a 5º).');
    return { ...base, cfg: { modelo: 'rodizio', domingo: dom, primeira: ['qua', 'so_ter', 'so_qua', 'so_qui', 'so_sex', 'so_sab'].includes(p.primeira) ? p.primeira : 'ter' } };
  }
  if (modelo === 'ciclo') {
    const t = Number(p.trabalha), f = Number(p.folga);
    if (!Number.isInteger(t) || !Number.isInteger(f) || t < 1 || f < 1 || t > 30 || f > 30) throw falha(400, 'No ciclo, informe dias de trabalho e de folga (1 a 30).');
    if (!dataOk(p.inicio)) throw falha(400, 'Informe o primeiro dia de trabalho do ciclo.');
    return { ...base, cfg: { modelo: 'ciclo', trabalha: t, folga: f, inicio: p.inicio } };
  }
  throw falha(400, 'Modelo de escala inválido.');
}

router.post('/funcionarios/:cod', async (req, res) => {
  if (!podeAlterar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário pode só consultar a escala.' });
  try {
    const cod = Number(req.params.cod);
    const setor = req.body?.setor === null || req.body?.setor === '' ? null : Number(req.body?.setor);
    const local = req.body?.local === null || req.body?.local === '' ? null : Number(req.body?.local);
    if (setor !== null && !SETORES[setor]) throw falha(400, 'Setor inválido.');
    if (local !== null && !LOCAIS[local]) throw falha(400, 'Local inválido.');
    const padrao = lerPadrao(req.body?.padrao);
    const obs = limpa(req.body?.obs, 200) || null;
    const r = await gravar(async (c) => {
      const u = await c.query(`UPDATE public."Produto" SET "Classe" = $1, "Fabricante" = $2, "Modificado" = now()
                                WHERE "Grupo" = 2 AND "Sub_Grupo" = 9 AND "Codigo" = $3 AND "descrição" LIKE $4`, [setor, local, cod, PREFIXO + '%']);
      if (!u.rowCount) throw falha(404, 'Funcionário não encontrado nos produtos (grupo 2 / subgrupo 9).');
      if (padrao) {
        await c.query(`INSERT INTO public.rh_escala (cod_produto, tipo, data, hora_ini, hora_fim, padrao, obs, criado_por)
                       VALUES ($1, 'padrao', $2, $3, $4, $5, $6, $7)
                       ON CONFLICT (cod_produto, tipo, data) DO UPDATE SET hora_ini = EXCLUDED.hora_ini, hora_fim = EXCLUDED.hora_fim,
                              padrao = EXCLUDED.padrao, obs = EXCLUDED.obs, criado_por = EXCLUDED.criado_por, criado_em = now()`,
        [cod, padrao.desde, padrao.hora_ini, padrao.hora_fim, padrao.cfg, obs, quem(req)]);
      }
      return u.rowCount;
    });
    console.log(`👥 RH: funcionário ${cod} setor ${setor ?? '-'} local ${local ?? '-'}${padrao ? ' · padrão ' + JSON.stringify(padrao.cfg) + ' desde ' + padrao.desde : ''} — ${req.usuario.email}`);
    res.json({ sucesso: true, linhas_produto: r });
  } catch (e) { erroGravacao(res, e, 'gravar o funcionário'); }
});

// ---------- ✏️ ajuste de um dia
router.post('/ajuste', async (req, res) => {
  if (!podeAlterar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário pode só consultar a escala.' });
  try {
    const cod = Number(req.body?.cod), data = String(req.body?.data || ''), sit = String(req.body?.situacao || '');
    if (!Number.isInteger(cod) || !dataOk(data)) throw falha(400, 'Funcionário ou dia inválido.');
    if (!['trabalho', 'folga', 'padrao'].includes(sit)) throw falha(400, 'Escolha trabalho, folga ou voltar ao padrão.');
    const hi = req.body?.hora_ini || null, hf = req.body?.hora_fim || null;
    if (!horaOk(hi) || !horaOk(hf)) throw falha(400, 'Horário inválido (use HH:MM).');
    const obs = limpa(req.body?.obs, 200) || null;
    await gravar(async (c) => {
      if (sit === 'padrao') {
        await c.query(`DELETE FROM public.rh_escala WHERE cod_produto = $1 AND tipo = 'ajuste' AND data = $2`, [cod, data]);
        return;
      }
      await c.query(`INSERT INTO public.rh_escala (cod_produto, tipo, data, situacao, hora_ini, hora_fim, obs, criado_por)
                     VALUES ($1, 'ajuste', $2, $3, $4, $5, $6, $7)
                     ON CONFLICT (cod_produto, tipo, data) DO UPDATE SET situacao = EXCLUDED.situacao, hora_ini = EXCLUDED.hora_ini,
                            hora_fim = EXCLUDED.hora_fim, obs = EXCLUDED.obs, criado_por = EXCLUDED.criado_por, criado_em = now()`,
      [cod, data, sit, sit === 'trabalho' ? hi : null, sit === 'trabalho' ? hf : null, obs, quem(req)]);
    });
    console.log(`👥 RH: ajuste ${cod} em ${data}: ${sit}${hi ? ' ' + hi + '-' + (hf || '') : ''} — ${req.usuario.email}`);
    res.json({ sucesso: true });
  } catch (e) { erroGravacao(res, e, 'gravar o ajuste'); }
});

// ---------- 🎲 sorteio do rodízio 5x2 (por local + setor)
// POST /api/rh/sorteio { mes: 'AAAA-MM', hora_ini, hora_fim }                -> prévia (não grava)
// POST /api/rh/sorteio { mes, hora_ini, hora_fim, gravar: true, proposta }   -> grava a prévia mostrada
//   Participa: funcionário ativo, com local e setor, e que não esteja "fora da escala" no 1º dia do mês.
//   Domingos: posições 1º a 4º, em ordem sorteada (grupo com mais de 4 repete, o mais espalhado possível);
//   o 5º domingo, quando o mês tem, fica sem folga programada. Terça/quarta: metade começa em cada dia.
//   Grava um padrão "rodizio" de cada um valendo do dia 1º do mês em diante (a mesma posição nos meses seguintes).
function embaralhar(lista) {
  const a = [...lista];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function domingosDoMes(mes) {
  const r = [];
  for (let d = 1; d <= 31; d++) {
    const s = `${mes}-${String(d).padStart(2, '0')}`;
    if (!dataOk(s) || s.slice(0, 7) !== mes) break;
    if (new Date(paraMs(s)).getUTCDay() === 0) r.push(s);
  }
  return r;
}

router.post('/sorteio', async (req, res) => {
  if (!podeAlterar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário pode só consultar a escala.' });
  try {
    const mes = String(req.body?.mes || '');
    if (!/^\d{4}-\d{2}$/.test(mes) || !dataOk(mes + '-01')) throw falha(400, 'Escolha o mês.');
    const hi = req.body?.hora_ini || null, hf = req.body?.hora_fim || null;
    if (!horaOk(hi) || !horaOk(hf)) throw falha(400, 'Horário inválido (use HH:MM).');
    const inicio = mes + '-01';
    const { linhas } = await montarGrade(pool, inicio, inicio);
    const aptos = linhas.filter((f) => !f.inativo && f.local && f.setor && f.grade[0].sit !== 'fora');
    const fora = linhas.filter((f) => !f.inativo && f.grade[0].sit !== 'fora' && (!f.local || !f.setor)).map((f) => f.nome);
    const domingos = domingosDoMes(mes);

    let proposta;
    if (req.body?.gravar) {
      // grava exatamente a prévia que foi mostrada (conferida aqui)
      const porCod = new Map(aptos.map((f) => [f.cod, f]));
      proposta = (Array.isArray(req.body?.proposta) ? req.body.proposta : []).map((x) => ({ cod: Number(x.cod), domingo: Number(x.domingo), primeira: x.primeira === 'qua' ? 'qua' : 'ter' }));
      if (!proposta.length) throw falha(400, 'Sorteie antes de gravar.');
      for (const x of proposta) {
        if (!porCod.has(x.cod)) throw falha(409, 'A lista de funcionários mudou desde o sorteio. Sorteie de novo.');
        if (!Number.isInteger(x.domingo) || x.domingo < 1 || x.domingo > 4) throw falha(400, 'Sorteio inválido. Sorteie de novo.');
      }
      await gravar(async (c) => {
        for (const x of proposta) {
          const f = porCod.get(x.cod);
          await c.query(`INSERT INTO public.rh_escala (cod_produto, tipo, data, hora_ini, hora_fim, padrao, obs, criado_por)
                         VALUES ($1, 'padrao', $2, $3, $4, $5, $6, $7)
                         ON CONFLICT (cod_produto, tipo, data) DO UPDATE SET hora_ini = EXCLUDED.hora_ini, hora_fim = EXCLUDED.hora_fim,
                                padrao = EXCLUDED.padrao, obs = EXCLUDED.obs, criado_por = EXCLUDED.criado_por, criado_em = now()`,
          [x.cod, inicio, f.hora_ini || hi, f.hora_fim || hf, { modelo: 'rodizio', domingo: x.domingo, primeira: x.primeira }, 'Sorteio do rodízio 5x2', quem(req)]);
        }
      });
      console.log(`🎲 RH: sorteio do rodízio gravado para ${mes} (${proposta.length} funcionários) — ${req.usuario.email}`);
      return res.json({ sucesso: true, gravados: proposta.length });
    }

    // prévia: sorteia dentro de cada grupo (local + setor)
    const grupos = new Map();
    for (const f of aptos) { const k = `${f.local}-${f.setor}`; if (!grupos.has(k)) grupos.set(k, []); grupos.get(k).push(f); }
    const saida = [];
    for (const [k, fs] of [...grupos.entries()].sort()) {
      const ordem = embaralhar(fs);
      const itens = ordem.map((f, i) => ({ cod: f.cod, nome: f.nome, domingo: (i % 4) + 1, primeira: (i % 2 === 0) !== (Math.floor(i / 4) % 2 === 1) ? 'ter' : 'qua' }));
      // terça/quarta: metade começa em cada dia; quem divide o mesmo domingo (5º em diante) começa no dia oposto
      saida.push({ grupo: k, nome: `${LOCAIS[fs[0].local]} · ${SETORES[fs[0].setor]}`, itens: itens.map((x) => ({ ...x, data_domingo: domingos[x.domingo - 1] || null })) });
    }
    res.json({ sucesso: true, mes, domingos, grupos: saida, sem_local_setor: fora });
  } catch (e) { erroGravacao(res, e, 'fazer o sorteio'); }
});

// ---------- 🔁 troca de folga entre dois funcionários, na semana (domingo a sábado) de um dia
// POST /api/rh/troca { cod_a, cod_b, data }
//   Os dias em que só A folga passam a ser de B, e vice-versa (ajustes de dia). A semana de cada um se reorganiza:
//   ex.: A (domingo) troca com B (terça) -> A trabalha domingo e folga terça; B folga domingo e trabalha terça.
router.post('/troca', async (req, res) => {
  if (!podeAlterar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário pode só consultar a escala.' });
  try {
    const a = Number(req.body?.cod_a), b = Number(req.body?.cod_b), data = String(req.body?.data || '');
    if (!Number.isInteger(a) || !Number.isInteger(b) || a === b) throw falha(400, 'Escolha os dois funcionários.');
    if (!dataOk(data)) throw falha(400, 'Dia inválido.');
    const dom = deMs(paraMs(data) - new Date(paraMs(data)).getUTCDay() * diaMs), sab = deMs(paraMs(dom) + 6 * diaMs);
    const { dias, linhas } = await montarGrade(pool, dom, sab);
    const A = linhas.find((l) => l.cod === a), B = linhas.find((l) => l.cod === b);
    if (!A || !B) throw falha(404, 'Funcionário não encontrado.');
    const soA = [], soB = [];
    dias.forEach((d, i) => {
      const x = A.grade[i].sit, y = B.grade[i].sit;
      if (x === 'folga' && y === 'trabalho') soA.push(i);
      if (y === 'folga' && x === 'trabalho') soB.push(i);
    });
    if (!soA.length && !soB.length) throw falha(400, `${A.nome} e ${B.nome} já folgam nos mesmos dias nesta semana.`);
    if (soA.length !== soB.length) throw falha(400, `As folgas não batem (${A.nome}: ${soA.length}, ${B.nome}: ${soB.length} dia(s) diferentes). Ajuste os dias um a um.`);
    const horaDe = (L) => { const t = L.grade.find((g) => g.sit === 'trabalho' && (g.hi || g.hf)); return [t?.hi || L.hora_ini, t?.hf || L.hora_fim]; };
    const [ahi, ahf] = horaDe(A), [bhi, bhf] = horaDe(B);
    const SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
    const mudancas = [];
    for (const i of soA) mudancas.push([a, dias[i], 'trabalho', ahi, ahf, `Troca de folga com ${B.nome}`], [b, dias[i], 'folga', null, null, `Troca de folga com ${A.nome}`]);
    for (const i of soB) mudancas.push([a, dias[i], 'folga', null, null, `Troca de folga com ${B.nome}`], [b, dias[i], 'trabalho', bhi, bhf, `Troca de folga com ${A.nome}`]);
    await gravar(async (c) => {
      for (const [cod, dia, sit, hi, hf, obs] of mudancas) {
        await c.query(`INSERT INTO public.rh_escala (cod_produto, tipo, data, situacao, hora_ini, hora_fim, obs, criado_por)
                       VALUES ($1, 'ajuste', $2, $3, $4, $5, $6, $7)
                       ON CONFLICT (cod_produto, tipo, data) DO UPDATE SET situacao = EXCLUDED.situacao, hora_ini = EXCLUDED.hora_ini,
                              hora_fim = EXCLUDED.hora_fim, obs = EXCLUDED.obs, criado_por = EXCLUDED.criado_por, criado_em = now()`,
        [cod, dia, sit, hi, hf, obs, quem(req)]);
      }
    });
    const resumo = `${A.nome} passa a folgar ${soB.map((i) => SEM[new Date(paraMs(dias[i])).getUTCDay()] + ' ' + dias[i].slice(8) + '/' + dias[i].slice(5, 7)).join(', ')}; `
      + `${B.nome} passa a folgar ${soA.map((i) => SEM[new Date(paraMs(dias[i])).getUTCDay()] + ' ' + dias[i].slice(8) + '/' + dias[i].slice(5, 7)).join(', ')}.`;
    console.log(`🔁 RH: troca de folga ${a} x ${b} na semana de ${dom}: ${resumo} — ${req.usuario.email}`);
    res.json({ sucesso: true, resumo });
  } catch (e) { erroGravacao(res, e, 'trocar a folga'); }
});

// ---------- 🏖️ afastamentos
router.get('/afastamentos', async (req, res) => {
  try {
    const todos = req.query.todos === '1';
    const hoje = deMs(Date.now() - 3 * 3600e3);
    const r = await pool.query(`${SQL_AFAST} ${todos ? '' : 'AND a.fim >= $1'} ORDER BY a.inicio DESC, a.id DESC LIMIT 500`, todos ? [] : [hoje]);
    res.json({ sucesso: true, afastamentos: r.rows.map(linhaAfast), tipos: TIPOS_AFAST, pode_alterar: podeAlterar(req.usuario) });
  } catch (e) {
    console.error('❌ Erro ao listar afastamentos:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os afastamentos' });
  }
});

router.post('/afastamentos', async (req, res) => {
  if (!podeAlterar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário pode só consultar a escala.' });
  try {
    const cod = Number(req.body?.cod), tipo = String(req.body?.tipo || ''), ini = String(req.body?.inicio || ''), fim = String(req.body?.fim || '');
    if (!Number.isInteger(cod)) throw falha(400, 'Escolha o funcionário.');
    if (!TIPOS_AFAST[tipo]) throw falha(400, 'Escolha o tipo.');
    if (!dataOk(ini) || !dataOk(fim) || fim < ini) throw falha(400, 'Período inválido.');
    if ((paraMs(fim) - paraMs(ini)) / diaMs > 366) throw falha(400, 'Período de no máximo um ano.');
    const obs = limpa(req.body?.obs, 200) || null;
    const id = await gravar(async (c) => {
      const f = await c.query(`SELECT 1 FROM public."Produto" WHERE "Grupo" = 2 AND "Sub_Grupo" = 9 AND "Codigo" = $1 LIMIT 1`, [cod]);
      if (!f.rowCount) throw falha(404, 'Funcionário não encontrado.');
      const sob = await c.query(`SELECT 1 FROM public.rh_afastamento WHERE excluido_em IS NULL AND cod_produto = $1 AND inicio <= $3 AND fim >= $2 LIMIT 1`, [cod, ini, fim]);
      if (sob.rowCount) throw falha(409, 'Já existe afastamento deste funcionário que cruza com este período. Exclua ou ajuste o outro antes.');
      const r = await c.query(`INSERT INTO public.rh_afastamento (cod_produto, tipo, inicio, fim, obs, criado_por) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [cod, tipo, ini, fim, obs, quem(req)]);
      return Number(r.rows[0].id);
    });
    console.log(`🏖️ RH: afastamento ${id} (${tipo}) de ${cod}, ${ini} a ${fim} — ${req.usuario.email}`);
    res.json({ sucesso: true, id });
  } catch (e) { erroGravacao(res, e, 'gravar o afastamento'); }
});

router.post('/afastamentos/:id/excluir', async (req, res) => {
  if (!podeAlterar(req.usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário pode só consultar a escala.' });
  try {
    const id = Number(req.params.id);
    const n = await gravar(async (c) => (await c.query(`UPDATE public.rh_afastamento SET excluido_em = now(), excluido_por = $2 WHERE id = $1 AND excluido_em IS NULL`, [id, quem(req)])).rowCount);
    if (!n) return res.status(404).json({ sucesso: false, mensagem: 'Afastamento não encontrado.' });
    console.log(`🏖️ RH: afastamento ${id} excluído — ${req.usuario.email}`);
    res.json({ sucesso: true });
  } catch (e) { erroGravacao(res, e, 'excluir o afastamento'); }
});

export default router;

// para testes (só leitura)
export { funcionarios, peloPadrao, montarGrade, domingosDoMes };
