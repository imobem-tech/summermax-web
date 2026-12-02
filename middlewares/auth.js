// ============================================================
// MIDDLEWARE DE AUTENTICAÇÃO
// V.2611011420 - Adicionado autenticarHTML para páginas
// V.2611291400 - OPERADOR só abre as páginas do Operacional
// ============================================================

import { verificarToken } from '../config/jwt.js';

// Páginas liberadas para o nível OPERADOR (acesso Operacional)
export const PAGINAS_OPERACIONAL = ['/operacional.html', '/clientes.html', '/comandas.html', '/saidas.html'];

// ============================================================
// MIDDLEWARE PARA PÁGINAS HTML (redireciona se não autenticado)
// ============================================================
export const autenticarHTML = (req, res, next) => {
  try {
    // Pegar token do cookie ou header
    const token = req.cookies?.token || req.headers.authorization?.replace('Bearer ', '');

    if (!token) {
      // Redireciona para login se não tiver token
      return res.redirect('/login.html?erro=nao_autenticado');
    }

    // Verificar token
    const decoded = verificarToken(token);
    req.usuario = decoded;
  } catch (err) {
    // Redireciona para login se token inválido
    return res.redirect('/login.html?erro=sessao_expirada');
  }

  // Funcionário (OPERADOR) só abre as páginas do acesso Operacional (V.2611291400)
  if (req.usuario.nivel_acesso === 'OPERADOR' && !PAGINAS_OPERACIONAL.includes(req.path)) {
    return res.redirect('/operacional.html');
  }

  next();
};

// Verificar se usuário está autenticado
export const autenticar = (req, res, next) => {
  try {
    // Pegar token do cookie ou header
    const token = req.cookies?.token || req.headers.authorization?.replace('Bearer ', '');

    if (!token) {
      return res.status(401).json({ erro: 'Token não fornecido' });
    }

    // Verificar token
    const decoded = verificarToken(token);
    req.usuario = decoded;

    next();
  } catch (err) {
    return res.status(401).json({ erro: 'Token inválido ou expirado' });
  }
};

// Verificar nível de acesso
export const autorizar = (...niveisPermitidos) => {
  return (req, res, next) => {
    if (!req.usuario) {
      return res.status(401).json({ erro: 'Não autenticado' });
    }

    if (!niveisPermitidos.includes(req.usuario.nivel_acesso)) {
      return res.status(403).json({ erro: 'Acesso negado' });
    }

    next();
  };
};

// Verificar se pode acessar grupo
export const verificarGrupo = (req, res, next) => {
  const { id_grupo } = req.params;

  // SUPER_ADMIN acessa tudo
  if (req.usuario.nivel_acesso === 'SUPER_ADMIN') {
    return next();
  }

  // Verificar se usuário pertence ao grupo
  if (req.usuario.id_grupo !== parseInt(id_grupo)) {
    return res.status(403).json({ erro: 'Acesso negado a este grupo' });
  }

  next();
};

// Verificar se pode acessar empresa
export const verificarEmpresa = (req, res, next) => {
  const { id_empresa } = req.params;

  // SUPER_ADMIN e MASTER_GRUPO acessam tudo
  if (['SUPER_ADMIN', 'MASTER_GRUPO'].includes(req.usuario.nivel_acesso)) {
    return next();
  }

  // Verificar se usuário pertence à empresa
  if (req.usuario.id_empresa !== parseInt(id_empresa)) {
    return res.status(403).json({ erro: 'Acesso negado a esta empresa' });
  }

  next();
};

export default {
  autenticar,
  autenticarHTML,
  autorizar,
  verificarGrupo,
  verificarEmpresa
};

// V.2611011420
