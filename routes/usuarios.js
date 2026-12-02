// ============================================================
// ROTAS DE USUÁRIOS - V.2610292351
// API de gerenciamento de usuários
// ============================================================

import express from 'express';
import bcrypt from 'bcrypt';
import pool, { getClient } from '../db/connection.js';
import { autenticar } from '../middlewares/auth.js';
import { CATALOGO, NIVEIS_TOTAIS, acessosPadrao, acessosDoUsuario, esquecerAcessos, normalizarAcessos, pode } from '../config/acessos.js';

const router = express.Router();

// ============================================================
// LISTAR USUÁRIOS
// GET /api/usuarios
// ============================================================
router.get('/', autenticar, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT
                u.id_usuario,
                u.id_grupo,
                u.id_empresa,
                u.nome,
                u.email,
                u.telefone,
                u.nivel_acesso,
                u.primeiro_acesso,
                u.ativo,
                u.data_cadastro,
                u.ultimo_acesso,
                g.nome as nome_grupo,
                e.nome as nome_empresa
            FROM public.mae_usuario u
            LEFT JOIN public.mae_grupo g ON u.id_grupo = g.id_grupo
            LEFT JOIN public.mae_empresa e ON u.id_empresa = e.id_empresa
            ORDER BY u.nome
        `);

        res.json({
            sucesso: true,
            usuarios: result.rows
        });

    } catch (error) {
        console.error('Erro ao listar usuários:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao listar usuários',
            erro: error.message
        });
    }
});

// ============================================================
// CRIAR NOVO USUÁRIO
// POST /api/usuarios
// ============================================================
router.post('/', autenticar, async (req, res) => {
    try {
        const {
            nome,
            email,
            senha,
            id_grupo,
            id_empresa,
            nivel_acesso,
            telefone
        } = req.body;
        const celular = String(telefone || '').replace(/\D+/g, '') || null;   // WhatsApp para o "esqueci minha senha"

        // Validações
        if (!nome || !email || !senha || !id_grupo || !nivel_acesso) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Campos obrigatórios: nome, email, senha, id_grupo, nivel_acesso'
            });
        }

        // V.2612021500: nível válido; SUPER_ADMIN/MASTER_GRUPO só por quem também tem tudo
        if (!NIVEIS_CADASTRO.includes(nivel_acesso)) return res.status(400).json({ sucesso: false, mensagem: 'Nível de acesso inválido' });
        if (NIVEIS_TOTAIS.includes(nivel_acesso) && !NIVEIS_TOTAIS.includes(req.usuario.nivel_acesso)) {
            return res.status(403).json({ sucesso: false, mensagem: 'Só SUPER_ADMIN ou MASTER_GRUPO cadastram usuários com acesso total.' });
        }

        // Validar email
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(email)) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Email inválido'
            });
        }

        // Validar senha (mínimo 8 caracteres)
        if (senha.length < 8) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Senha deve ter no mínimo 8 caracteres'
            });
        }

        // Verificar se email já existe
        const emailExiste = await pool.query(`
            SELECT id_usuario
            FROM public.mae_usuario
            WHERE email = $1
        `, [email.toLowerCase()]);

        if (emailExiste.rows.length > 0) {
            return res.status(400).json({
                sucesso: false,
                mensagem: 'Este email já está cadastrado'
            });
        }

        // Hash da senha
        const senhaHash = await bcrypt.hash(senha, 10);

        // Inserir usuário
        const result = await pool.query(`
            INSERT INTO public.mae_usuario (
                id_grupo,
                id_empresa,
                nome,
                email,
                senha_hash,
                nivel_acesso,
                telefone,
                primeiro_acesso,
                ativo,
                data_cadastro
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, true, true, NOW())
            RETURNING
                id_usuario,
                nome,
                email,
                nivel_acesso,
                ativo,
                data_cadastro
        `, [
            id_grupo,
            id_empresa || null,
            nome,
            email.toLowerCase(),
            senhaHash,
            nivel_acesso,
            celular
        ]);

        const novoUsuario = result.rows[0];

        res.status(201).json({
            sucesso: true,
            mensagem: 'Usuário cadastrado com sucesso',
            usuario: novoUsuario
        });

    } catch (error) {
        console.error('Erro ao criar usuário:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao criar usuário',
            erro: error.message
        });
    }
});

// ============================================================
// ACESSOS POR MENU — V.2612021500 (tela "Usuários e acessos")
// GET  /api/usuarios/me/acessos            meus acessos + catálogo (livre para quem está logado: monta o menu)
// GET  /api/usuarios/acessos/catalogo      catálogo de menus/ações + padrão de cada nível
// GET  /api/usuarios/:id/acessos           acessos de um usuário
// PUT  /api/usuarios/:id/acessos { acessos | padrao: true }   grava (ou volta ao padrão do nível)
// O porteiro (config/acessos.js) já exige "Usuários e acessos": ver para ler, alterar para gravar.
// Regras: SUPER_ADMIN/MASTER_GRUPO têm sempre tudo; ninguém tira de si mesmo o "alterar" de Usuários.
// Cópia local (banco somente leitura): USUARIOS_LIBERAR_GRAVACAO=sim libera só estas gravações.
// ============================================================
const USUARIOS_LIBERAR_GRAVACAO = String(process.env.USUARIOS_LIBERAR_GRAVACAO || '').toLowerCase() === 'sim';
const NIVEIS_CADASTRO = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA', 'OPERADOR', 'FINANCEIRO', 'CONSULTA'];

router.get('/me/acessos', autenticar, async (req, res) => {
    try {
        const ac = await acessosDoUsuario(req.usuario.id_usuario);
        res.json({ sucesso: true, total: ac.total, acessos: ac.acessos, catalogo: CATALOGO });
    } catch (e) {
        console.error('❌ Erro ao ler meus acessos:', e);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao ler os acessos' });
    }
});

router.get('/acessos/catalogo', autenticar, (req, res) => {
    const padroes = {};
    NIVEIS_CADASTRO.forEach((n) => { padroes[n] = acessosPadrao(n); });
    res.json({ sucesso: true, catalogo: CATALOGO, niveis_totais: NIVEIS_TOTAIS, padroes,
               pode_alterar: pode(req.usuario, 'cfg.usuarios', 'alterar'), eu: req.usuario.id_usuario });
});

router.get('/:id/acessos', autenticar, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Usuário inválido' });
    try {
        const u = (await pool.query('SELECT id_usuario, nome, email, nivel_acesso, ativo FROM public.mae_usuario WHERE id_usuario = $1', [id])).rows[0];
        if (!u) return res.status(404).json({ sucesso: false, mensagem: 'Usuário não encontrado' });
        esquecerAcessos(id);
        const ac = await acessosDoUsuario(id);
        res.json({ sucesso: true, usuario: u, total: NIVEIS_TOTAIS.includes(u.nivel_acesso), personalizado: ac.personalizado,
                   acessos: ac.ativo ? ac.acessos : acessosPadrao(u.nivel_acesso) });
    } catch (e) {
        console.error('❌ Erro ao ler acessos:', e);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao ler os acessos' });
    }
});

router.put('/:id/acessos', autenticar, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Usuário inválido' });
    if (!pode(req.usuario, 'cfg.usuarios', 'alterar')) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode alterar acessos.' });
    const voltarPadrao = req.body?.padrao === true;
    const novos = voltarPadrao ? null : normalizarAcessos(req.body?.acessos);
    let client;
    try {
        client = await getClient();
        await client.query(USUARIOS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const u = (await client.query('SELECT id_usuario, nome, nivel_acesso, id_grupo, id_empresa, permissoes_extras FROM public.mae_usuario WHERE id_usuario = $1 FOR UPDATE', [id])).rows[0];
        if (!u) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Usuário não encontrado' }); }
        if (NIVEIS_TOTAIS.includes(u.nivel_acesso)) { await client.query('ROLLBACK'); return res.status(400).json({ sucesso: false, mensagem: `${u.nome} é ${u.nivel_acesso}: tem sempre acesso a tudo e não se configura.` }); }
        const efetivos = voltarPadrao ? acessosPadrao(u.nivel_acesso) : novos;
        if (id === Number(req.usuario.id_usuario) && efetivos['cfg.usuarios'] !== 'alterar') {
            await client.query('ROLLBACK');
            return res.status(400).json({ sucesso: false, mensagem: 'Você não pode tirar de si mesmo o "alterar" de Usuários e acessos (ficaria sem poder voltar atrás).' });
        }
        const extras = u.permissoes_extras && typeof u.permissoes_extras === 'object' ? { ...u.permissoes_extras } : {};
        if (voltarPadrao) delete extras.acessos; else extras.acessos = novos;
        await client.query('UPDATE public.mae_usuario SET permissoes_extras = $2::jsonb WHERE id_usuario = $1', [id, JSON.stringify(extras)]);
        const resumo = voltarPadrao ? 'voltou ao padrão do nível' : `${Object.keys(novos).length} permissões`;
        // a auditoria só aceita INSERT/UPDATE/DELETE/LOGIN/LOGOUT/OUTRO (chk_acao)
        await client.query(`INSERT INTO mae_auditoria (id_grupo, id_empresa, id_usuario, tabela, registro_id, acao, descricao, ip_origem, user_agent)
                            VALUES ($1, $2, $3, 'mae_usuario', $7, 'UPDATE', $4, $5, $6)`,
                           [req.usuario.id_grupo, req.usuario.id_empresa ?? null, req.usuario.id_usuario,
                            `Acessos de ${u.nome} (id ${id}) alterados: ${resumo}`, req.ip, req.headers['user-agent'] || null, id]);
        await client.query('COMMIT');
        esquecerAcessos(id);
        console.log(`🔐 Acessos de ${u.nome} (${id}) alterados por ${req.usuario.email}: ${resumo}`);
        res.json({ sucesso: true, personalizado: !voltarPadrao, acessos: efetivos });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use USUARIOS_LIBERAR_GRAVACAO=sim no .env.' });
        console.error('❌ Erro ao gravar acessos:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao gravar os acessos. Nada foi gravado.' });
    } finally {
        if (client) client.release();
    }
});

// PUT /api/usuarios/:id/telefone { telefone }   celular (WhatsApp) usado no "esqueci minha senha" — V.2612021900
router.put('/:id/telefone', autenticar, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) return res.status(400).json({ sucesso: false, mensagem: 'Usuário inválido' });
    if (!pode(req.usuario, 'cfg.usuarios', 'alterar') && id !== Number(req.usuario.id_usuario)) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não pode alterar o celular de outros usuários.' });
    const tel = String(req.body?.telefone || '').replace(/\D+/g, '');
    if (tel && (tel.length < 10 || tel.length > 13)) return res.status(400).json({ sucesso: false, mensagem: 'Celular inválido: use DDD + número (ex.: 34 99999-9999).' });
    let client;
    try {
        client = await getClient();
        await client.query(USUARIOS_LIBERAR_GRAVACAO ? 'BEGIN READ WRITE' : 'BEGIN');
        const r = await client.query('UPDATE public.mae_usuario SET telefone = $2 WHERE id_usuario = $1 RETURNING nome', [id, tel || null]);
        if (!r.rowCount) { await client.query('ROLLBACK'); return res.status(404).json({ sucesso: false, mensagem: 'Usuário não encontrado' }); }
        await client.query('COMMIT');
        res.json({ sucesso: true, telefone: tel || null });
    } catch (erro) {
        if (client) await client.query('ROLLBACK').catch(() => {});
        if (erro.code === '25006') return res.status(503).json({ sucesso: false, mensagem: 'Banco em modo SOMENTE LEITURA nesta cópia local. Nada foi gravado. Para liberar, use USUARIOS_LIBERAR_GRAVACAO=sim no .env.' });
        console.error('❌ Erro ao gravar o celular:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao gravar o celular.' });
    } finally {
        if (client) client.release();
    }
});

// ============================================================
// BUSCAR GRUPOS (para o select)
// GET /api/usuarios/grupos
// ============================================================
router.get('/grupos', autenticar, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT id_grupo, nome
            FROM public.mae_grupo
            ORDER BY nome
        `);

        res.json({
            sucesso: true,
            grupos: result.rows
        });

    } catch (error) {
        console.error('Erro ao buscar grupos:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar grupos',
            erro: error.message
        });
    }
});

// ============================================================
// BUSCAR EMPRESAS (para o select)
// GET /api/usuarios/empresas
// ============================================================
router.get('/empresas', autenticar, async (req, res) => {
    try {
        const result = await pool.query(`
            SELECT id_empresa, nome
            FROM public.mae_empresa
            ORDER BY nome
        `);

        res.json({
            sucesso: true,
            empresas: result.rows
        });

    } catch (error) {
        console.error('Erro ao buscar empresas:', error);
        res.status(500).json({
            sucesso: false,
            mensagem: 'Erro ao buscar empresas',
            erro: error.message
        });
    }
});

export default router;

// V.2610292351
