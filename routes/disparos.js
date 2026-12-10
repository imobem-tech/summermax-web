// ============================================================
// 📣 DISPARO DE MENSAGENS NOS GRUPOS DO WHATSAPP — V.2612091600 (pedido do Ricardo, 09/12/2026)
//
// Usa o robô que já existe (calendario-boat): ele envia tudo o que estiver com status 'pendente'
// em public.wpp_fila_agenda. Para não mandar dezenas de mensagens seguidas (risco de bloqueio do número),
// o site grava cada mensagem como 'agendado', com o horário de envio em "criado_em" (hora local),
// uma a cada INTERVALO_S segundos, e um relógio aqui no servidor passa para 'pendente' as que chegaram na hora.
// O robô não conhece 'agendado' e não mexe nelas. Cancelar = 'cancelado' (só as que ainda não saíram).
//
// Grupos: public.wpp_grupos_agenda (pb, cota, nome, grupowppid), sem as embarcações de plano Cancelado.
// Variáveis na mensagem: {embarcacao}, {pb}, {cota} (cada grupo recebe a sua; deixa as mensagens diferentes).
// Acesso: menu op.disparos (Operador incluído no padrão). Cópia local grava só com DISPAROS_LIBERAR_GRAVACAO=sim.
//
// 🖼️ V.2612092130 (item 53): imagem opcional. O navegador reduz a foto e manda em POST /imagem (binário, não JSON,
// porque o express.json do servidor aceita só 100 KB); ela fica UMA vez em public.disparo_imagem e cada mensagem
// da fila começa com [imagem:<id>]. O robô (wpp/fila.js, V.2612092130) troca a marca pela foto, com o texto de legenda.
// 📄 V.2612092220: PDF também (até 10 MB, sem redução; o nome vem no cabeçalho X-Nome-Arquivo). O robô envia como documento.
// ============================================================

import express from 'express';
import pool, { getClient } from '../db/connection.js';
import { NOME_EMB } from '../db/nomeEmb.js';
import { autenticar } from '../middlewares/auth.js';

const router = express.Router();
router.use(autenticar);

const LIBERAR = String(process.env.DISPAROS_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const INTERVALO_S = 20;          // entre um grupo e outro
const MAX_GRUPOS = 300;          // por disparo
const MAX_TEXTO = 3000;
const MAX_ANEXO = 10 * 1024 * 1024;   // PDF até 10 MB (pedido do Ricardo); a imagem já chega reduzida (~200–500 KB)
const TIPOS_ANEXO = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// tipo pelo conteúdo (não confia no cabeçalho)
const tipoImagem = (b) => (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff ? 'image/jpeg'
  : b[0] === 0x89 && b.toString('latin1', 1, 4) === 'PNG' ? 'image/png'
  : b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp'
  : b.toString('latin1', 0, 5) === '%PDF-' ? 'application/pdf' : null);
// nome do arquivo (só para o PDF aparecer com nome no WhatsApp)
const nomeArquivo = (h, tipo) => {
  let n = ''; try { n = decodeURIComponent(String(h || '')); } catch { n = ''; }
  n = n.replace(/[\\/:*?"<>|\x00-\x1f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (tipo !== 'application/pdf') return n || null;
  return /\.pdf$/i.test(n) ? n : `${n || 'arquivo'}.pdf`;
};
const AGORA_LOCAL = `(now() AT TIME ZONE 'America/Sao_Paulo')`;   // a fila grava hora local (sem fuso)
const localDoPlano = (p) => (/_ctg$/i.test(String(p || '')) ? 'CTG' : 'GRACIOSA');

// Grupos com a embarcação (uma linha por grupo)
// V.2612091700: "autorizados" = autorizados ativos (sem desautorização nem cancelamento) da cota do grupo;
// grupo sem cota (o geral da embarcação) conta os autorizados ativos da embarcação inteira.
async function listarGrupos(db) {
  const r = await db.query(`
    WITH aut AS (
      SELECT a."Cod_Embarcacao"::bigint AS pb, upper(trim(COALESCE(a."Gropo_letra", ''))) AS cota, count(*)::int AS n
        FROM public."P_BOAT_4_Autorizados" a
       WHERE a."Dt_Desautorizacao" IS NULL AND a."Dt_Cancelamento" IS NULL GROUP BY 1, 2)
    SELECT g.grupowppid AS id, g.nomegrupowpp AS nome, g.pb, g.cota,
           e.nome AS embarcacao, e.tipo, e.plano,
           COALESCE((SELECT sum(aut.n) FROM aut WHERE aut.pb = g.pb::bigint
                       AND (upper(trim(COALESCE(g.cota, ''))) = '' OR aut.cota = upper(trim(g.cota)))), 0)::int AS autorizados
      FROM public.wpp_grupos_agenda g
      LEFT JOIN LATERAL (
        SELECT ${NOME_EMB('x')} AS nome, x."Tipo_Embar" AS tipo, x."Plano_Contrato" AS plano
          FROM public."P_BOAT_1_Embarcacao" x WHERE x."Num_PB" = g.pb ORDER BY x."Código" LIMIT 1) e ON true
     WHERE COALESCE(g.grupowppid, '') <> '' AND COALESCE(e.plano, '') <> 'Cancelado'
     ORDER BY g.pb, g.cota NULLS FIRST, g.nomegrupowpp`);
  return r.rows.map((g) => ({
    id: g.id, nome: g.nome, pb: g.pb === null ? null : Number(g.pb), cota: g.cota || '',
    embarcacao: g.embarcacao || '', tipo: String(g.tipo || '').trim().toUpperCase(), plano: g.plano || '', local: localDoPlano(g.plano),
    autorizados: Number(g.autorizados) || 0,
  }));
}

const aplicarVariaveis = (texto, g) => texto
  .replace(/\{embarcacao\}/gi, g.embarcacao || '')
  .replace(/\{pb\}/gi, g.pb ?? '')
  .replace(/\{cota\}/gi, g.cota || '');

// GET /api/disparos/grupos
router.get('/grupos', async (req, res) => {
  try {
    res.json({ sucesso: true, grupos: await listarGrupos(pool), intervalo_s: INTERVALO_S, max_grupos: MAX_GRUPOS });
  } catch (e) {
    console.error('❌ Erro ao listar os grupos do WhatsApp:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao listar os grupos.' });
  }
});

// POST /api/disparos/imagem  (corpo = o anexo em binário: imagem JPG/PNG/WEBP ou PDF; cabeçalho X-Nome-Arquivo) -> { id }
router.post('/imagem', (req, res, next) => express.raw({ type: TIPOS_ANEXO, limit: MAX_ANEXO })(req, res, (e) => {
  if (e?.type === 'entity.too.large') return res.status(413).json({ sucesso: false, mensagem: 'Arquivo grande demais (máximo 10 MB).' });
  next(e);
}), async (req, res) => {
  const b = Buffer.isBuffer(req.body) ? req.body : null;
  if (!b || b.length < 100) return res.status(400).json({ sucesso: false, mensagem: 'Arquivo vazio ou em formato não aceito (use imagem JPG, PNG, WEBP ou PDF).' });
  const tipo = tipoImagem(b);
  if (!tipo) return res.status(400).json({ sucesso: false, mensagem: 'O arquivo não é uma imagem (JPG, PNG, WEBP) nem um PDF.' });
  let client;
  try {
    client = await getClient();
    await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
    const r = await client.query(`INSERT INTO public.disparo_imagem (tipo, dados, tamanho, criado_por, nome) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [tipo, b, b.length, String(req.usuario.nome || req.usuario.email || 'site').trim(), nomeArquivo(req.get('X-Nome-Arquivo'), tipo)]);
    await client.query('COMMIT');
    res.status(201).json({ sucesso: true, id: r.rows[0].id, tamanho: b.length, tipo });
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (e.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use DISPAROS_LIBERAR_GRAVACAO=sim no .env.' });
    if (e.code === '42P01') return res.status(503).json({ sucesso: false, mensagem: 'A tabela das imagens (disparo_imagem) ainda não foi criada no banco.' });
    console.error('❌ Erro ao guardar o anexo do disparo:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao guardar o anexo.' });
  } finally {
    if (client) client.release();
  }
});

// POST /api/disparos  { mensagem, grupos: [id...], imagem?: id }  -> agenda uma mensagem por grupo, espaçadas
router.post('/', async (req, res) => {
  const mensagem = String(req.body?.mensagem ?? '').replace(/\r\n?/g, '\n').trim();
  const ids = [...new Set((Array.isArray(req.body?.grupos) ? req.body.grupos : []).map((x) => String(x || '').trim()).filter(Boolean))];
  const imagem = req.body?.imagem ? String(req.body.imagem).trim() : '';
  if (imagem && !UUID.test(imagem)) return res.status(400).json({ sucesso: false, mensagem: 'Anexo inválido. Escolha o arquivo de novo.' });
  if (!imagem && mensagem.replace(/\s/g, '').length < 3) return res.status(400).json({ sucesso: false, mensagem: 'Escreva a mensagem.' });
  if (mensagem.length > MAX_TEXTO) return res.status(400).json({ sucesso: false, mensagem: `Mensagem muito longa (máx. ${MAX_TEXTO} caracteres).` });
  if (!ids.length) return res.status(400).json({ sucesso: false, mensagem: 'Escolha pelo menos um grupo.' });
  if (ids.length > MAX_GRUPOS) return res.status(400).json({ sucesso: false, mensagem: `No máximo ${MAX_GRUPOS} grupos por disparo.` });
  const quem = String(req.usuario.nome || req.usuario.email || 'site').trim();

  let client;
  try {
    client = await getClient();
    await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext('summermax_disparo_wpp'))`);   // dois disparos juntos não se sobrepõem
    const validos = new Map((await listarGrupos(client)).map((g) => [g.id, g]));
    const fora = ids.filter((id) => !validos.has(id));
    if (fora.length) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: `${fora.length} grupo(s) não encontrado(s) ou de embarcação cancelada. Recarregue a lista.` }); }
    if (imagem && !(await client.query(`SELECT 1 FROM public.disparo_imagem WHERE id = $1`, [imagem])).rowCount) {
      await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: 'O anexo não foi encontrado. Escolha o arquivo de novo.' });
    }
    const marca = imagem ? `[imagem:${imagem}]\n` : '';
    // começa agora, ou depois do último que ainda está esperando (de outro disparo)
    const inicio = (await client.query(`
      SELECT to_char(GREATEST(${AGORA_LOCAL}, COALESCE(max(criado_em) + make_interval(secs => $1), ${AGORA_LOCAL})), 'YYYY-MM-DD HH24:MI:SS.US') AS t
        FROM public.wpp_fila_agenda WHERE status = 'agendado'`, [INTERVALO_S])).rows[0].t;
    const criados = [];
    for (let i = 0; i < ids.length; i++) {
      const g = validos.get(ids[i]);
      const r = (await client.query(`
        INSERT INTO public.wpp_fila_agenda (grupo_id, mensagem, status, criado_em)
        VALUES ($1, $2, 'agendado', $3::timestamp + make_interval(secs => $4)) RETURNING id`,
        [g.id, marca + aplicarVariaveis(mensagem, g), inicio, i * INTERVALO_S])).rows[0];
      criados.push(Number(r.id));
    }
    await client.query('COMMIT');
    console.log(`📣 Disparo de ${quem} (${req.usuario.email}): ${criados.length} grupo(s)${imagem ? ' com anexo' : ''}, fila ${criados[0]}…${criados[criados.length - 1]}`);
    liberarAgendados().catch(() => {});   // o primeiro já sai agora
    res.status(201).json({ sucesso: true, ids: criados, total: criados.length, minutos: Math.ceil(((criados.length - 1) * INTERVALO_S) / 60) });
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (e.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use DISPAROS_LIBERAR_GRAVACAO=sim no .env.' });
    console.error('❌ Erro no disparo:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao agendar as mensagens. Nada foi gravado.' });
  } finally {
    if (client) client.release();
  }
});

// POST /api/disparos/situacao { ids }  -> quantas esperando, enviadas, com erro, canceladas
router.post('/situacao', async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger).slice(0, MAX_GRUPOS);
  if (!ids.length) return res.json({ sucesso: true, situacao: {} });
  try {
    const r = await pool.query(`
      SELECT status, count(*)::int AS n, to_char(max(criado_em), 'HH24:MI') AS ate, to_char(max(enviado_em), 'HH24:MI') AS ultimo
        FROM public.wpp_fila_agenda WHERE id = ANY($1::int[]) GROUP BY status`, [ids]);
    const s = {};
    for (const x of r.rows) s[x.status] = { n: x.n, ate: x.ate, ultimo: x.ultimo };
    res.json({ sucesso: true, situacao: s });
  } catch (e) {
    console.error('❌ Erro na situação do disparo:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao consultar o disparo.' });
  }
});

// POST /api/disparos/cancelar { ids }  -> cancela as que ainda não saíram
router.post('/cancelar', async (req, res) => {
  const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger).slice(0, MAX_GRUPOS);
  if (!ids.length) return res.status(400).json({ sucesso: false, mensagem: 'Nada para cancelar.' });
  let client;
  try {
    client = await getClient();
    await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
    const r = await client.query(`
      UPDATE public.wpp_fila_agenda SET status = 'cancelado', erro = $2
       WHERE id = ANY($1::int[]) AND status = 'agendado'`,
      [ids, `cancelado no site por ${String(req.usuario.nome || req.usuario.email || 'site').trim()}`]);
    await client.query('COMMIT');
    console.log(`📣 Disparo cancelado por ${req.usuario.email}: ${r.rowCount} mensagem(ns)`);
    res.json({ sucesso: true, canceladas: r.rowCount });
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (e.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Para liberar, use DISPAROS_LIBERAR_GRAVACAO=sim no .env.' });
    console.error('❌ Erro ao cancelar o disparo:', e);
    res.status(500).json({ sucesso: false, mensagem: 'Erro ao cancelar.' });
  } finally {
    if (client) client.release();
  }
});

// ------------------------------------------------------------
// Relógio: passa para 'pendente' (o robô envia) as agendadas que chegaram na hora.
// Pode rodar em mais de um servidor ao mesmo tempo (site e cópia local): o UPDATE é o mesmo e não duplica envio.
// ------------------------------------------------------------
let liberando = false;
export async function liberarAgendados() {
  if (liberando) return;
  liberando = true;
  let client;
  try {
    // quase sempre não há nada: confere antes, sem abrir transação de gravação
    const tem = await pool.query(`SELECT 1 FROM public.wpp_fila_agenda WHERE status = 'agendado' AND criado_em <= ${AGORA_LOCAL} LIMIT 1`);
    if (!tem.rowCount) return;
    client = await getClient();
    await client.query(LIBERAR ? 'BEGIN READ WRITE' : 'BEGIN');
    const r = await client.query(`UPDATE public.wpp_fila_agenda SET status = 'pendente' WHERE status = 'agendado' AND criado_em <= ${AGORA_LOCAL}`);
    await client.query('COMMIT');
    if (r.rowCount) console.log(`📣 ${r.rowCount} mensagem(ns) do disparo liberada(s) para o robô`);
  } catch (e) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (e.code !== '25006') console.error('❌ Erro ao liberar mensagens agendadas:', e.message);   // somente leitura: ignora
  } finally {
    if (client) client.release();
    liberando = false;
  }
}
setInterval(() => { liberarAgendados().catch(() => {}); }, 5000).unref();

export default router;
