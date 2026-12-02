// ============================================================
// MODO OPERACIONAL NAS TELAS COMPARTILHADAS — V.2611291400
// Usado em Clientes, Comandas e Saídas. Quando a pessoa entrou pelo
// login "Operacional" (ou é funcionário OPERADOR), o menu lateral mostra
// só as telas do Operacional e um botão "Início" para a tela principal.
// O bloqueio de verdade é feito no servidor (middlewares/auth.js).
// ============================================================
(function () {
    // V.2612021200: sem as abas do login, o modo vale só para o funcionário (nível OPERADOR).
    // Administradores veem o menu completo, com o item "⚓ Operacional".
    let usuario = null;
    try { usuario = JSON.parse(localStorage.getItem('usuario')); } catch { /* sem armazenamento */ }
    if (usuario?.nivel_acesso !== 'OPERADOR') return;

    // V.2612012200: no Operacional não se usa mais a tela completa (com a barra lateral).
    // Quem chegar aqui por favorito, histórico ou endereço digitado vai para a janela
    // correspondente na tela Operacional. O painel de saídas dentro da janela (?embed=1) fica.
    const dentroDeJanela = new URLSearchParams(location.search).has('embed') || window.top !== window;
    if (!dentroDeJanela) {
        const pagina = location.pathname;
        let destino = null;
        if (pagina === '/clientes.html') destino = '#clientes';
        else if (pagina === '/comandas.html') destino = '#comandas';
        else if (pagina === '/saidas.html') destino = location.hash === '#retornos' ? '#retornos' : '#saidas';
        if (destino) { location.replace('/operacional.html' + destino); return; }
    }

    const LIBERADAS = ['/operacional.html', '/clientes.html', '/comandas.html', '/saidas.html'];
    function ajustar() {
        const menu = document.querySelector('.sidebar .menu');
        if (!menu) return;
        menu.querySelectorAll('a.menu-item').forEach((a) => {
            if (a.id === 'btnLogout') return; // "Sair" fica
            if (!LIBERADAS.includes(a.getAttribute('href'))) a.remove();
        });
        menu.querySelectorAll('.menu-section').forEach((s) => s.remove());
        if (!document.querySelector('link[href^="/css/operacional.css"]')) {
            const css = document.createElement('link');
            css.rel = 'stylesheet'; css.href = '/css/operacional.css?v=2611291400';
            document.head.appendChild(css);
        }
        if (menu.querySelector('a[href="/operacional.html"]')) return;   // o menu já tem "⚓ Operacional"
        const inicio = document.createElement('a');
        inicio.href = '/operacional.html';
        inicio.className = 'menu-item op-barra-inicio';
        inicio.textContent = '🏠 Início';
        menu.prepend(inicio);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ajustar);
    else ajustar();
})();
