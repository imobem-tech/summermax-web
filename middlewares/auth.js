// ============================================================
// MIDDLEWARE DE AUTENTICAÇÃO
// V.2611011420 - Adicionado autenticarHTML para páginas
// V.2611291400 - OPERADOR só abre as páginas do Operacional
// ============================================================

// V.2612021500 - Acesso por menu (config/acessos.js): a página só abre com "ver" no menu dela
import { verificarToken } from '../config/jwt.js';
import { acessosDoUsuario, menusDaPagina, podeAlgum, primeiraPagina } from '../config/acessos.js';

// ============================================================
// MIDDLEWARE PARA PÁGINAS HTML (redireciona se não autenticado)
// ============================================================
export const autenticarHTML = async (req, res, next) => {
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

  // Acesso por menu (V.2612021500): a tela precisa estar liberada (ver) para o usuário
  try {
    const ac = await acessosDoUsuario(req.usuario.id_usuario);
    if (!ac.ativo) return res.redirect('/login.html?erro=nao_autenticado');
    req.usuario.acessos = ac.acessos;
    const menus = menusDaPagina(req.path);
    if (menus.length && !podeAlgum(req.usuario, menus, 'ver')) {
      const destino = primeiraPagina(req.usuario);
      if (destino && destino !== req.path) return res.redirect(destino);
      return res.status(403).send('<p style="font-family:sans-serif">Seu usuário não tem acesso a nenhuma tela. Fale com o administrador.</p><p><a href="/">Voltar ao login</a></p>');
    }
  } catch (e) {
    console.error('❌ Erro ao conferir o acesso da página:', e);
    return res.status(500).send('Erro ao conferir o acesso.');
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
    // acessos por menu carregados pelo porteiro da API (config/acessos.js)
    req.usuario = { ...decoded, acessos: req.acessos?.acessos || {} };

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
