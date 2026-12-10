// ============================================================
// SERVIDOR EXPRESS - SISTEMA WEB SUMMERMAX
// V.2612082142
// + Sistema de orçamentos web estilo chat (shared/orcamentos-core.js)
// + CORRIGIDO: Imports e rotas funcionando
// ============================================================

import express from 'express';
import dotenv from 'dotenv';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import { fileURLToPath } from 'url';

// Importar rotas
import authRoutes from './routes/auth.js';
import orcamentosRoutes from './routes/orc_orcamentos.js';
import orcamentosWebRoutes from './routes/orcamentos.js';
import embarcacoesRoutes from './routes/embarcacoes.js';
import clientesRoutes from './routes/clientes.js';
import contasRoutes from './routes/contas.js';
import usuariosRoutes from './routes/usuarios.js';
import empresasRoutes from './routes/empresas.js';   // 🏢 empresas: dados fiscais, centros de custo, integrações e configurações
import contratosRoutes from './routes/contratos.js'; // 📜 contratos: de onde a nota fiscal nasce (contrato + competência, não recebimento)
import { porteiroApi, avisarForaDoCatalogo } from './config/acessos.js';
import { verificarToken } from './config/jwt.js';
import senhaRoutes from './routes/senha.js';   // 🔑 esqueci minha senha (código pelo WhatsApp)
import produtosRoutes from './routes/produtos.js';
import mensalidadesRoutes from './routes/mensalidades.js';   // 📋 tabela de mensalidades e orçamento
import pendenciasRoutes from './routes/pendencias.js';   // ⚠️ pendências do Operacional (hora motor ALLMAX)
import estoqueRoutes from './routes/estoque.js';   // 📦 estoque: saldos, entrada, saída e contagem
import rhRoutes from './routes/rh.js';   // 👥 RH: escala de funcionários e afastamentos
import bancoRoutes from './routes/banco/index.js';
import comandasRoutes from './routes/comandas.js';
import saidasRoutes from './routes/saidas.js';
import caixaRoutes from './routes/caixa.js';
import osRoutes from './routes/os.js';
import disparosRoutes from './routes/disparos.js';   // 📣 disparo de mensagens nos grupos (V.2612091600)
import combustivelRoutes from './routes/combustivel.js';   // ⛽ controle de combustível CTG / Graciosa (V.2612092100)
import ideiasRoutes from './routes/ideias.js';   // 💡 só aparece onde existe o IDEIAS.md (cópia local)

// Importar middlewares
import { autenticarHTML } from './middlewares/auth.js';

// Configurar variáveis de ambiente
dotenv.config();

const app = express();
const PORT = process.env.PORT || 3000;

// __dirname para ES modules
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ============================================================
// MIDDLEWARES
// ============================================================
app.use(cors({
  origin: process.env.FRONTEND_URL || 'http://localhost:3000',
  credentials: true
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// Servir arquivos estáticos
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
// ROTAS
// ============================================================

// 🔐 Porteiro da API (V.2612021500): cada chamada precisa do menu liberado para o usuário
// (ver = consultar; alterar = gravar). Ver config/acessos.js.
app.use('/api', porteiroApi(verificarToken));
setImmediate(() => avisarForaDoCatalogo(app));   // avisa se alguma tela/API nova ficou fora do catálogo

// API de autenticação
app.use('/api/auth', authRoutes);

// 🔑 Esqueci minha senha: código pelo WhatsApp (sem login)
app.use('/api/senha', senhaRoutes);

// API de orçamentos (antigo)
app.use('/api/orc', orcamentosRoutes);

// API de orçamentos (novo - estilo chat)
app.use('/api/orcamentos', orcamentosWebRoutes);

// API de embarcações
app.use('/api/embarcacoes', embarcacoesRoutes);

// API de clientes
app.use('/api/clientes', clientesRoutes);

// API de contas a receber
app.use('/api/contas', contasRoutes);

// API de usuários
app.use('/api/usuarios', usuariosRoutes);

// API de empresas (dados fiscais, centros de custo, integrações e configurações globais)
app.use('/api/empresas', empresasRoutes);
app.use('/api/contratos', contratosRoutes);

// API de banco/extrato
app.use('/api/banco', bancoRoutes);

// API de produtos (área de trabalho de preços)
app.use('/api/produtos', produtosRoutes);

// 📋 Tabela de mensalidades e orçamento
app.use('/api/mensalidades', mensalidadesRoutes);

// ⚠️ Pendências do Operacional (só leitura)
app.use('/api/pendencias', pendenciasRoutes);

// 📦 Estoque: saldos, entrada, saída e contagem
app.use('/api/estoque', estoqueRoutes);

// 👥 RH: escala de funcionários e afastamentos
app.use('/api/rh', rhRoutes);

// ===== ACESSO OPERACIONAL (funcionários) =====
// API de comandas (consultar, lançar, receber, vale, baixa em folha)
app.use('/api/comandas', comandasRoutes);

// API de saídas de embarcação (painel e retornos)
app.use('/api/saidas', saidasRoutes);

// API do controle de caixa
app.use('/api/caixa', caixaRoutes);

// API de ordens de serviço (consultar e fechar)
app.use('/api/os', osRoutes);

// 📣 Disparo de mensagens nos grupos do WhatsApp (pelo robô, espaçadas)
app.use('/api/disparos', disparosRoutes);
app.use('/api/combustivel', combustivelRoutes);   // ⛽ V.2612092100

// 💡 Lista de ideias (só leitura, só administradores; sem o IDEIAS.md responde indisponível)
app.use('/api/ideias', ideiasRoutes);

// Rota raiz (login). /login.html também abre o login: é para onde o
// autenticarHTML manda quem está sem sessão (antes dava "não encontrado").
app.get(['/', '/login.html'], (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'login.html'));
});

// Dashboard (PROTEGIDO)
app.get('/dashboard.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'dashboard.html'));
});

// Tela principal do acesso OPERACIONAL (funcionários) (PROTEGIDO)
app.get('/operacional.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'operacional.html'));
});

// Produtos - área de trabalho de preços (PROTEGIDO)
app.get('/produtos.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'produtos.html'));
});

// 👥 RH: escala de funcionários (PROTEGIDO)
app.get('/rh.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'rh.html'));
});

// ⛽ Controle de combustível CTG / Graciosa (PROTEGIDO) — V.2612092100
app.get('/combustivel.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'combustivel.html'));
});

// 📦 Estoque (PROTEGIDO)
app.get('/estoque.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'estoque.html'));
});

// 📋 Mensalidades: tabela de preços e orçamento (PROTEGIDO)
app.get('/mensalidades.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'mensalidades.html'));
});

// Embarcações do administrativo (PROTEGIDO) — V.2612021100: mostra a janela do Operacional (operacional.html?embed=emb)
app.get('/embarcacoes.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'embarcacoes.html'));
});

// Painel de saídas pendentes e retornos (PROTEGIDO)
app.get('/saidas.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'saidas.html'));
});
// 📺 Painel TV (Fire TV): pendentes, na água e voltaram hoje numa tela só — V.2612061300
app.get('/painel-tv.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'painel-tv.html'));
});

// Comandas - consulta completa por cliente (PROTEGIDO)
app.get('/comandas.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'comandas.html'));
});

// Clientes (PROTEGIDO)
app.get('/clientes.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'clientes.html'));
});

// Usuários (PROTEGIDO)
app.get('/usuarios.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'usuarios.html'));
});

// Empresas — parametrização fiscal (PROTEGIDO)
app.get('/empresas.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'empresas.html'));
});

// Contratos — de onde a nota fiscal nasce: contrato + competência (PROTEGIDO)
app.get('/contratos.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'contratos.html'));
});

// Orçamentos (PROTEGIDO)
app.get('/orcamentos.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'orc_orcamentos.html'));
});

app.get('/orcamentos-novo.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'orc_novo.html'));
});

// Modal de Rateio
app.get('/orc_rateio_modal.html', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'orc_rateio_modal.html'));
});

// Orçamentos Web (novo - estilo chat)
app.get('/orcamentos', (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'orcamentos.html'));
});

// Extrato Bancário (PROTEGIDO)
app.get('/extrato-bancario.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'extrato-bancario.html'));
});

// Gestão Financeira (PROTEGIDO)
app.get('/gestao-financeira.html', autenticarHTML, (req, res) => {
  res.sendFile(path.join(__dirname, 'views', 'gestao-financeira.html'));
});

// Health check
app.get('/health', (req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    timezone: 'America/Sao_Paulo'
  });
});

// Rota 404
app.use((req, res) => {
  res.status(404).json({ erro: 'Rota não encontrada' });
});

// Handler de erros
app.use((err, req, res, next) => {
  console.error('❌ Erro:', err);
  res.status(500).json({ erro: 'Erro interno do servidor' });
});

// ============================================================
// INICIAR SERVIDOR
// ============================================================
app.listen(PORT, () => {
  console.log('');
  console.log('🚀 ========================================');
  console.log('🚀 SISTEMA WEB SUMMERMAX');
  console.log('🚀 ========================================');
  console.log(`🚀 Servidor rodando em: http://localhost:${PORT}`);
  console.log(`🚀 Ambiente: ${process.env.NODE_ENV || 'development'}`);
  console.log(`🚀 Timezone: America/Sao_Paulo (GMT-3)`);
  console.log('🚀 ========================================');
  console.log('');
});

// V.2606181513
