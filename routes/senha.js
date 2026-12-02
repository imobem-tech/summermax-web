// ============================================================
// 🔑 ESQUECI MINHA SENHA — V.2612021900 (código pelo WhatsApp)
// POST /api/senha/esqueci   { email }                          -> manda um código de 6 dígitos no WhatsApp do usuário
// POST /api/senha/redefinir { email, codigo, senha, confirmacao } -> confere o código e grava a senha nova
// - O celular vem de mae_usuario.telefone (cadastrado na tela Usuários e acessos).
// - Resposta igual exista ou não o e-mail (não revela quem está cadastrado).
// - Código vale 15 minutos, 5 tentativas; um pedido por minuto e 5 por hora para cada e-mail.
//   Fica só na memória do servidor (guardado como hash): reiniciar o servidor invalida os códigos.
// - A mensagem sai pela fila do robô (wpp_fila_agenda), direto no privado do usuário.
// Cópia local (banco somente leitura): SENHA_LIBERAR_GRAVACAO=sim libera estas gravações.
// ============================================================

import express from 'express';
import bcrypt from 'bcrypt';
import crypto from 'crypto';
import { getClient } from '../db/connection.js';
import { enfileirarWpp } from './os.js';

const router = express.Router();
const SENHA_LIBERAR_GRAVACAO = String(process.env.SENHA_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const VALIDADE_MS = 15 * 60 * 1000, TENTATIVAS = 5, INTERVALO_MS = 60 * 1000, POR_HORA = 5;
const codigos = new Map();   // email -> { hash, expira, tentativas, id }
const pedidos = new Map();   // email -> [instantes dos pedidos]

const normEmail = (e) => String(e || '').trim().toLowerCase();
const hashCodigo = (email, codigo) => crypto.createHash('sha256').update(`${email}|${codigo}`).digest('hex');
function jidDoCelular(tel) {
  const t = String(tel || '').replace(/\D+/g, '');
  if (t.length < 10) return null;
  let j = t.startsWith('55') ? t : '55' + t;
  if (j.length === 12) j = j.slice(0, 4) + '9' + j.slice(4);
  return j + '@s.whatsapp.net';
}
const finalDoCelular = (tel) => String(tel || '').replace(/\D+/g, '').slice(-4);
const RESPOSTA_PADRAO = 'Se o e-mail estiver cadastrado com um celular, enviamos um código pelo WhatsApp. Ele vale 15 minutos.';

router.post('/esqueci', async (req, res) => {
  const email = normEmail(req.body?.email);
  if (!email || !email.includes('@')) return res.status(400).json({ erro: 'Informe o seu e-mail' });
  const agora = Date.now();
  const lista = (pedidos.get(email) || []).filter((t) => agora - t < 3600000);
  if (lista.length && agora - lista[lista.length - 1] < INTERVALO_MS) return res.status(429).json({ erro: 'Aguarde um minuto para pedir outro código.' });
  if (lista.length >= POR_HORA) return res.status(429).json({ erro: 'Muitos pedidos. Tente de novo daqui a uma hora ou fale com o administrador.' });
  lista.push(agora); pedidos.set(email, lista);

  let client;
  try {
    client = await getClient();
    const u = (await client.query(`
      SELECT u.id_usuario, u.nome, u.telefone FROM mae_usuario u JOIN mae_grupo g ON g.id_grupo = u.id_grupo
      WHERE lower(u.email) = $1 AND u.ativo = TRUE AND g.ativo = TRUE`, [email])).rows[0];
    const jid = u ? jidDoCelular(u.telefone) : null;
    if (!u || !jid) {
      if (u) console.warn(`🔑 Esqueci a senha: ${email} sem celular cadastrado`);
      return res.json({ sucesso: true, mensagem: RESPOSTA_PADRAO });
    }
    const codigo = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const primeiro = String(u.nome || '').split(' ')[0];
    const texto = `🔐 *SUMMERMAX*\n\nOlá, ${primeiro}! Seu código para criar uma nova senha é:\n\n*${codigo}*\n\nEle vale 15 minutos. Se não foi você que pediu, ignore esta mensagem.`;
    await client.query(SENHA_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
    await enfileirarWpp(client, jid, texto);
    await client.query('COMMIT');
    codigos.set(email, { hash: hashCodigo(email, codigo), expira: agora + VALIDADE_MS, tentativas: 0, id: u.id_usuario });
    console.log(`🔑 Código de nova senha enviado para o usuário ${u.id_usuario} (WhatsApp final ${finalDoCelular(u.telefone)})`);
    res.json({ sucesso: true, mensagem: `Enviamos um código pelo WhatsApp para o celular terminado em ${finalDoCelular(u.telefone)}. Ele vale 15 minutos.` });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (err.code === '25006') return res.status(503).json({ erro: 'Banco em modo somente leitura nesta cópia local. Use SENHA_LIBERAR_GRAVACAO=sim no .env.' });
    console.error('❌ Erro no esqueci a senha:', err);
    res.status(500).json({ erro: 'Erro ao enviar o código. Tente de novo.' });
  } finally {
    if (client) client.release();
  }
});

router.post('/redefinir', async (req, res) => {
  const email = normEmail(req.body?.email);
  const codigo = String(req.body?.codigo || '').replace(/\D+/g, '');
  const senha = String(req.body?.senha || '');
  const confirmacao = String(req.body?.confirmacao || '');
  if (senha.length < 8) return res.status(400).json({ erro: 'A senha deve ter pelo menos 8 caracteres' });
  if (senha.length > 72) return res.status(400).json({ erro: 'Senha muito longa (máx. 72 caracteres)' });
  if (senha !== confirmacao) return res.status(400).json({ erro: 'A confirmação não é igual à senha' });
  const c = codigos.get(email);
  if (!c || Date.now() > c.expira) { codigos.delete(email); return res.status(400).json({ erro: 'Código vencido ou não pedido. Peça um novo código.' }); }
  if (c.tentativas >= TENTATIVAS) { codigos.delete(email); return res.status(400).json({ erro: 'Muitas tentativas erradas. Peça um novo código.' }); }
  const hc = hashCodigo(email, codigo);
  if (codigo.length !== 6 || !crypto.timingSafeEqual(Buffer.from(hc), Buffer.from(c.hash))) {
    c.tentativas++;
    return res.status(400).json({ erro: `Código errado. ${TENTATIVAS - c.tentativas} tentativa(s) restante(s).` });
  }
  let client;
  try {
    const hash = await bcrypt.hash(senha, 10);
    client = await getClient();
    await client.query(SENHA_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
    const r = await client.query(`UPDATE mae_usuario SET senha_hash = $2, primeiro_acesso = false
                                  WHERE id_usuario = $1 AND ativo = TRUE RETURNING id_usuario, id_grupo, id_empresa`, [c.id, hash]);
    if (r.rowCount !== 1) { await client.query('ROLLBACK'); return res.status(409).json({ erro: 'Usuário não está ativo.' }); }
    const u = r.rows[0];
    // a auditoria só aceita INSERT/UPDATE/DELETE/LOGIN/LOGOUT/OUTRO (chk_acao)
    await client.query(`INSERT INTO mae_auditoria (id_grupo, id_empresa, id_usuario, tabela, registro_id, acao, descricao, ip_origem, user_agent)
                        VALUES ($1, $2, $3, 'mae_usuario', $3, 'UPDATE', 'Senha redefinida pelo código do WhatsApp (esqueci minha senha)', $4, $5)`,
                       [u.id_grupo, u.id_empresa, u.id_usuario, req.ip, req.headers['user-agent'] || null]);
    await client.query('COMMIT');
    codigos.delete(email);
    console.log(`🔑 Senha redefinida pelo WhatsApp: usuário ${u.id_usuario}`);
    res.json({ sucesso: true });
  } catch (err) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    if (err.code === '25006') return res.status(503).json({ erro: 'Banco em modo somente leitura nesta cópia local. Use SENHA_LIBERAR_GRAVACAO=sim no .env.' });
    console.error('❌ Erro ao redefinir a senha:', err);
    res.status(500).json({ erro: 'Erro ao gravar a senha nova' });
  } finally {
    if (client) client.release();
  }
});

export default router;
