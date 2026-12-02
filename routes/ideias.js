// ============================================================
// 💡 LISTA DE IDEIAS — V.2612020300 (SÓ NA CÓPIA LOCAL, SÓ LEITURA)
// Lê o arquivo IDEIAS.md do Ricardo (fora do projeto, no OneDrive) e devolve
// as seções e os itens já organizados para a janela "💡 Ideias" do Operacional.
// O arquivo tem anotações sensíveis: só administradores veem, e ele NUNCA vai
// para o GitHub nem para o site publicado (lá a rota responde "indisponível").
// Caminho: IDEIAS_ARQUIVO no .env, ou ../IDEIAS.md ao lado da pasta do projeto.
// ============================================================

import express from 'express';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { autenticar } from '../middlewares/auth.js';
import { pode, podeAlgum } from '../config/acessos.js';   // V.2612021500: acesso por menu

const router = express.Router();
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ARQUIVO = process.env.IDEIAS_ARQUIVO || path.join(__dirname, '..', '..', 'IDEIAS.md');
const ADMINS = ['SUPER_ADMIN', 'MASTER_GRUPO', 'ADMIN_EMPRESA'];

// Situação pelo emoji do início da coluna "Situação"
function situacao(txt) {
    const t = String(txt || '');
    if (t.includes('🟡')) return 'pronta';
    if (t.includes('🔧')) return 'fazer';
    if (t.includes('⏸️') || t.includes('⏸')) return 'adiada';
    if (t.includes('💡')) return 'ideia';
    return 'outra';
}
const celulas = (linha) => linha.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());

function interpretar(md) {
    const linhas = md.split(/\r?\n/);
    const atualizado = (linhas.find((l) => /^Última atualização:/i.test(l)) || '').replace(/^Última atualização:\s*/i, '').trim();
    const secoes = [];
    let atual = null;
    for (const l of linhas) {
        const h = l.match(/^##\s+(.+)$/);
        if (h) { atual = { titulo: h[1].trim(), feitas: /já feitas/i.test(h[1]), itens: [] }; secoes.push(atual); continue; }
        if (!atual || !/^\s*\|/.test(l) || /^\s*\|\s*-/.test(l)) continue;
        const c = celulas(l);
        if (atual.feitas) {
            if (c[0] === 'Ideia' || c.length < 2) continue;
            atual.itens.push({ num: null, ideia: c[0], resumo: '', situacao: 'feita', quando: c[1] });
        } else {
            if (c[0] === '#' || c.length < 4) continue;
            atual.itens.push({ num: c[0], ideia: c[1], resumo: c[2], situacao: situacao(c[3]), texto_situacao: c[3] });
        }
    }
    return { atualizado, secoes: secoes.filter((s) => s.itens.length) };
}

// GET /api/ideias
router.get('/', autenticar, async (req, res) => {
    if (!pode(req.usuario, 'op.ideias', 'sim')) return res.status(403).json({ sucesso: false, mensagem: 'Seu usuário não vê a lista de ideias.' });
    try {
        const md = await fs.readFile(ARQUIVO, 'utf8');
        res.json({ sucesso: true, disponivel: true, ...interpretar(md) });
    } catch (erro) {
        if (erro.code === 'ENOENT') return res.json({ sucesso: true, disponivel: false, mensagem: 'A lista de ideias só existe na cópia local do Ricardo.' });
        console.error('❌ Erro ao ler a lista de ideias:', erro);
        res.status(500).json({ sucesso: false, mensagem: 'Erro ao ler a lista de ideias.' });
    }
});

export default router;
