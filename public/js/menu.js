// ============================================================
// 🔐 MENU LATERAL PELO ACESSO DO USUÁRIO — V.2612021500
// Esconde do menu (.sidebar .menu) as telas que o usuário não pode ver
// e os títulos de seção que ficarem vazios. A trava de verdade é no servidor.
// ============================================================
(function () {
    async function ajustar() {
        const menu = document.querySelector('.sidebar .menu');
        if (!menu) return;
        let d;
        try {
            const r = await fetch('/api/usuarios/me/acessos', { credentials: 'include' });
            if (!r.ok) return;
            d = await r.json();
        } catch { return; }
        if (!d || d.total) return;   // acesso total: menu completo
        const ac = d.acessos || {};
        const pagina = {};   // endereço -> chaves de menu
        for (const b of d.catalogo || []) for (const m of b.itens || [b]) for (const p of m.paginas || []) (pagina[p] = pagina[p] || []).push(m.chave);
        menu.querySelectorAll('a.menu-item').forEach((a) => {
            const href = a.getAttribute('href');
            const chaves = pagina[href];
            if (chaves && !chaves.some((k) => ac[k] === 'ver' || ac[k] === 'alterar')) a.remove();
        });
        // títulos de seção sem nenhum item embaixo
        menu.querySelectorAll('.menu-section').forEach((s) => {
            let n = s.nextElementSibling;
            while (n && !n.classList.contains('menu-section') && !(n.matches('a.menu-item') && n.id !== 'btnLogout')) n = n.nextElementSibling;
            if (!n || n.classList.contains('menu-section')) s.remove();
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ajustar); else ajustar();
})();
