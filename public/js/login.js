// ============================================================
// SCRIPT DA TELA DE LOGIN
// V.2611291400 - Escolha entre acesso ADMINISTRATIVO e OPERACIONAL
// V.2612011700 - Primeiro acesso: usuário sem senha cria a sua (senha em branco + Entrar)
//
// V.2612021200 - Sem as abas Administrativo / Operacional: o Operacional virou item do menu interno.
//   Administradores -> /dashboard.html (menu lateral com "⚓ Operacional")
//   Funcionário (OPERADOR) -> /operacional.html (o menu lateral só mostra o Operacional)
// ============================================================

const destinoDo = (u) => (u?.nivel_acesso === 'OPERADOR' ? '/operacional.html' : '/dashboard.html');

document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('loginForm');
    const erroDiv = document.getElementById('erro');
    const btn = document.getElementById('btnEntrar');
    let criando = false;   // true = mostrando "crie a sua senha"

    function modoCriarSenha(ligar, nome = '') {
        criando = ligar;
        document.getElementById('criarSenha').hidden = !ligar;
        document.getElementById('grupoSenha').hidden = ligar;
        document.getElementById('email').readOnly = ligar;
        document.getElementById('criarSenhaTitulo').textContent = `🔑 ${nome ? 'Olá, ' + nome + '! ' : ''}Primeiro acesso: crie a sua senha`;
        btn.textContent = ligar ? 'Criar senha e entrar' : 'Entrar';
        document.getElementById('novaSenha').value = '';
        document.getElementById('confSenha').value = '';
        erroDiv.style.display = 'none';
        if (ligar) document.getElementById('novaSenha').focus();
    }
    document.getElementById('cancelarCriar').addEventListener('click', () => { modoCriarSenha(false); document.getElementById('senha').focus(); });

    async function postar(url, corpo) {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) });
        const d = await r.json().catch(() => ({}));
        return { ok: r.ok, d };
    }

    // Entra com email + senha e segue para a tela do modo escolhido
    async function entrar(email, senha) {
        const { ok, d: data } = await postar('/api/auth/login', { email, senha });

        if (ok && data.criar_senha) { modoCriarSenha(true, data.nome); return; }
        if (!ok) { mostrarErro(data.erro || 'Erro ao fazer login'); return; }

        // Salvar token JWT e dados do usuário no localStorage
        try {
            if (data.token) localStorage.setItem('token', data.token);
            localStorage.setItem('usuario', JSON.stringify(data.usuario));
            localStorage.removeItem('modo');
            localStorage.removeItem('modo_login');
        } catch { /* sem armazenamento: segue mesmo assim */ }

        window.location.href = destinoDo(data.usuario);
        return true;
    }

    form.addEventListener('submit', async (e) => {
        e.preventDefault();
        erroDiv.style.display = 'none';
        erroDiv.textContent = '';

        const email = document.getElementById('email').value.trim();
        if (!email) { mostrarErro('Informe o seu email'); return; }

        const textoOriginal = btn.textContent;
        btn.disabled = true;
        try {
            if (criando) {
                const senha = document.getElementById('novaSenha').value;
                const conf = document.getElementById('confSenha').value;
                if (senha.length < 8) { mostrarErro('A senha deve ter pelo menos 8 caracteres'); return; }
                if (senha !== conf) { mostrarErro('A confirmação não é igual à senha'); return; }
                btn.textContent = 'Criando...';
                const { ok, d } = await postar('/api/auth/criar-senha', { email, senha, confirmacao: conf });
                if (!ok) { mostrarErro(d.erro || 'Erro ao criar a senha'); return; }
                btn.textContent = 'Entrando...';
                if (await entrar(email, senha)) return;
            } else {
                btn.textContent = 'Entrando...';
                if (await entrar(email, document.getElementById('senha').value)) return;
            }
        } catch (err) {
            console.error('Erro no login:', err);
            mostrarErro('Erro ao conectar com o servidor');
        } finally {
            if (!document.hidden) { btn.disabled = false; if (btn.textContent.endsWith('...')) btn.textContent = criando ? 'Criar senha e entrar' : textoOriginal; }
        }
    });

    function mostrarErro(mensagem) {
        erroDiv.textContent = mensagem;
        erroDiv.style.display = 'block';
    }
});

// V.2612011700
