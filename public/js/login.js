// ============================================================
// SCRIPT DA TELA DE LOGIN
// V.2611291400 - Escolha entre acesso ADMINISTRATIVO e OPERACIONAL
// V.2612011700 - Primeiro acesso: usuário sem senha cria a sua (senha em branco + Entrar)
//
// Administrativo -> /dashboard.html (o site como era até agora)
// Operacional    -> /operacional.html (tela principal dos funcionários)
// Usuário com nível OPERADOR só entra pelo Operacional.
// ============================================================

const MODOS = {
    administrativo: { dica: 'Gestão, financeiro e cadastros completos', destino: '/dashboard.html' },
    operacional: { dica: 'Acesso dos funcionários: clientes, embarcações, comandas e saídas', destino: '/operacional.html' },
};

function lerModoSalvo() {
    const daUrl = new URLSearchParams(location.search).get('modo');
    if (MODOS[daUrl]) return daUrl;
    try { if (MODOS[localStorage.getItem('modo_login')]) return localStorage.getItem('modo_login'); } catch { /* sem armazenamento */ }
    return 'administrativo';
}

document.addEventListener('DOMContentLoaded', () => {
    const form = document.getElementById('loginForm');
    const erroDiv = document.getElementById('erro');
    const btn = document.getElementById('btnEntrar');
    let modo = lerModoSalvo();
    let criando = false;   // true = mostrando "crie a sua senha"

    function aplicarModo(novo) {
        modo = novo;
        document.body.classList.toggle('operacional', modo === 'operacional');
        document.querySelectorAll('.modo-btn').forEach((b) => {
            const ativo = b.dataset.modo === modo;
            b.classList.toggle('ativo', ativo);
            b.setAttribute('aria-selected', String(ativo));
        });
        document.getElementById('modoDica').textContent = MODOS[modo].dica;
        erroDiv.style.display = 'none';
    }
    document.querySelectorAll('.modo-btn').forEach((b) => b.addEventListener('click', () => aplicarModo(b.dataset.modo)));
    aplicarModo(modo);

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

        // Funcionário (nível OPERADOR) não entra no Administrativo
        if (modo === 'administrativo' && data.usuario?.nivel_acesso === 'OPERADOR') {
            try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch { /* ignora */ }
            mostrarErro('Seu usuário é do Operacional. Clique em "⚓ Operacional" acima para entrar.');
            return;
        }

        // Salvar token JWT, dados do usuário e o modo escolhido no localStorage
        try {
            if (data.token) localStorage.setItem('token', data.token);
            localStorage.setItem('usuario', JSON.stringify(data.usuario));
            localStorage.setItem('modo', modo);
            localStorage.setItem('modo_login', modo);
        } catch { /* sem armazenamento: segue mesmo assim */ }

        window.location.href = MODOS[modo].destino;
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
