# summermax-web — notas para quem for mexer aqui

Node.js (ESM) + Express + PostgreSQL (Neon) + Railway. Sem framework de front: HTML em `views/`,
JavaScript em `public/js/`, CSS em `public/css/`, rotas em `routes/`, código compartilhado em `shared/`.

## Como as coisas funcionam neste projeto

- **Páginas**: `server.js` entrega cada `views/*.html` numa rota própria, com `autenticarHTML`.
- **Permissões**: `config/acessos.js`. Cada menu tem uma chave (`fin.contas_receber`, `cad.clientes`…),
  com `paginas` e prefixos de `apis`. O porteiro casa **o prefixo de API mais específico**; `GET` pede
  `ver`, as demais pedem `alterar`. Antes de criar rota, veja em qual chave ela vai cair — isso decide
  quem consegue usar a tela.
- **Versão nos arquivos**: cabeçalho `V.yyMMddHHmm` com a data/hora **real** do sistema (não estime).
  Arquivos lidos por gente (HTML, mensagens do bot) levam a versão também no rodapé.
- **Backup**: toda alteração em arquivo existente gera cópia em `backup/aammddhhnn_nome-original.ext`
  com cabeçalho dizendo o motivo, o problema resolvido e as funções alteradas.
- **Fuso**: tudo em `America/Sao_Paulo`. No SQL, `AT TIME ZONE 'America/Sao_Paulo'`; no JS,
  `toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })`.
- **Banco**: nomes com maiúsculas e acentos exigem aspas duplas (`"Contas_Receber"`, `"Código_Cliente"`).
  O `.env` local aponta para o **banco de produção** — gravação local grava de verdade.
- **Cobrança**: qualquer código que gere cobrança ou Contas a Receber precisa avisar o grupo ADM quando
  falhar (`shared/alerta-adm.js` enfileira em `wpp_fila_agenda`; o bot `calendario-boat` envia).
- **Deploy**: `main` → Railway, automático. Nunca commitar nem publicar sem o usuário pedir.
  Duas pessoas trabalham no mesmo projeto (Diniz e Ricardo), cada uma na sua cópia, com branch própria;
  há arquivos de um na cópia do outro antes de serem commitados — **confira `git status` antes de `git add .`**.

## Funcionalidades com documentação própria

- **Gerar parcelas em Contas a Receber** (ficha do cliente → ➕ Gerar parcelas): [GERAR-PARCELAS.md](GERAR-PARCELAS.md).
  Leia antes de mexer em `shared/contas-parcelas.js`, `routes/contas.js` ou no modal `#gcModal`.
  Tem as regras que já foram decididas, as armadilhas encontradas e os testes a rodar.
- **Modal de detalhes da conta**: [MODAL_DETALHES_CONTA.md](MODAL_DETALHES_CONTA.md).
- **Deploy no Railway**: [DEPLOY.md](DEPLOY.md), [RAILWAY-QUICKSTART.md](RAILWAY-QUICKSTART.md).

<!-- V.2612031700 -->
