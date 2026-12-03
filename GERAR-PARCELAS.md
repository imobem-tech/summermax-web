# Gerar parcelas em Contas a Receber — V.2612031640

Substitui o formulário do Access **`02-15-Gera_Conta_Dados`**, que será aposentado.
Decidido com o Diniz em 03/12/2026 e implementado no mesmo dia.

Botão **➕ Gerar parcelas** na barra de abas da ficha do cliente → modal → prévia → gravação.

---

## 1. Onde está cada coisa

| Arquivo | O que faz |
|---|---|
| `shared/contas-parcelas.js` | **O cálculo inteiro.** Datas, ciclos de reajuste, valor ↔ total, linha do tempo, avisos, linha de rastro. Não toca no banco. |
| `shared/alerta-adm.js` | Alerta crítico ao grupo ADM pela fila `wpp_fila_agenda` (o bot `calendario-boat` envia). |
| `routes/contas.js` | `GET /api/contas/gerar/opcoes`, `POST /api/contas/gerar-previa`, `POST /api/contas/gerar`. |
| `public/js/contas_gerar.js` | O modal: campos, atalhos, prévia automática, gravação. |
| `views/clientes.html` | Botão `#btnGerarContas` na `div.tabs` + HTML do modal `#gcModal` (ids começam com `gc`). |
| `public/css/clientes.css` | Estilos `.btn-gerar-contas` e `.gc-*`, no fim do arquivo. |
| `testes/calculo.mjs` | 33 casos do cálculo, sem banco. |
| `testes/gerar-contas-e2e.mjs` | Ponta a ponta: sobe o servidor, grava um lote real e apaga. |

**A prévia e a gravação chamam a mesma função** (`calcularParcelas`). Ao mexer em regra de cálculo,
mexa só em `shared/contas-parcelas.js`: a tela acompanha sozinha.

---

## 2. As regras de negócio (foram decididas, não deduza outras)

### Vencimentos
```
vencimento(k) = data da 1ª parcela + (k-1) × período      ← SEMPRE a partir da 1ª
```
Período em **dias** (semanal = 7, quinzenal = **15**) ou em **meses** (1, 2, 3, 4, 6, 12).
Em meses, preserva o dia e cai no último dia quando o mês é curto: `31/01 → 28/02 → 31/03 → 30/04`.
O Access somava sobre a parcela anterior e ficava preso no dia 28 — não repita isso.

**Fim de semana:** empurrar sábado/domingo para segunda **só quando o período é semanal (7 dias)**.
No quinzenal as datas deslizam de propósito.

### Reajuste
Percentual e periodicidade são **digitados**. A tabela `02-10-Indice_Reajuste_Nome` **não é mais usada**
(o IGPM foi descartado: os registros dele têm `Tipo_do_indice = 0` e nunca reajustaram nada).

```
ciclos(k) = 0                                               se vencimento(k) < próximo reajuste
            1 + inteiro( meses completos(próx.reaj → venc) ÷ periodicidade )   caso contrário

valor(k)  = arredonda( base × (1 + %/100) ^ ciclos(k) , 2 )
```
"Meses completos" conta pelo dia: de 03/01 até 02/02 ainda são 0 meses.

- **Data-base** = data do contrato. **Próximo reajuste** nasce de `data-base + periodicidade` e **o usuário pode mudar**.
- O valor digitado é a **BASE** (valor do contrato na data-base), **não** o valor efetivo da 1ª parcela.
  Quando há ciclo antes do 1º vencimento, a 1ª parcela sai maior — a tela avisa e mostra a
  **linha do tempo do reajuste**, que é o que explica o "reajuste silencioso" ao operador. Não tire isso.
- A tolerância de 2 dias do Access foi **eliminada**: quem faz esse papel é a data editável.

### Valor total ↔ valor da parcela
Vale o último campo digitado (`modoValor`: `parcela` ou `total`). O outro aparece cinza,
com o rótulo "(calculado)", e é zerado assim que o operador troca de campo.
Pelo total: `base = total ÷ Σ(1+%)^ciclos(k)`, e a sobra de centavos entra **na última parcela**,
para o lote fechar exatamente no total informado.

**Prévia parcial** (`espelhoValores`): com o formulário ainda pela metade, basta **valor + quantidade**
para o campo calculado responder. `POST /gerar-previa` devolve `{ parcial: true, base, total }` com
status 200 em vez de 400. Só vale **sem reajuste**: com percentual > 0 o valor depende das datas,
e aí a tela pede mesmo a data da 1ª parcela. Nunca faça esse cálculo no navegador — o servidor é
o único lugar que sabe a regra.

### Arredondamento
Half-up, com `toPrecision(12)` antes, porque `1000 × 1,005²` dá `1010,0249999999997` em ponto
flutuante e **tem** de virar `1010,03`. O Access usa arredondamento bancário: diferença de 1 centavo
contra parcelas antigas geradas lá é esperada.

### Empresa × Centro de custo
```
usuário escolhe a empresa  →  "Empresa"      = Centros_Custos."Codigo"
                              "Centro_Custo" = Centros_Custos."Centro_Custo_banco"
```
A empresa **não entra em cálculo nenhum**: ela só diz onde contabilizar. Por isso `calcularParcelas`
não a exige — sem empresa a prévia sai inteira, com `gravacao: false` e o aviso de escolher a empresa.
Quem exige de verdade é `dadosDoLote`, na gravação.

Amarrado, **sem cadeado e sem exceção** (decisão do Diniz, opção "a"). O mapa de hoje:
`1→9, 2→9, 3→9, 4→9, 5→9, 6→6, 7→6, 8→8, 9→9`. O combo mostra todos os contabilizáveis
menos o `-TODAS` (código 0); o `NÃO CONTABILIZÁVEL` (2) fica, porque é assim que o Diniz marca
o que não é de nenhuma empresa.

### O que vai em cada coluna de `Contas_Receber`
| Coluna | Valor |
|---|---|
| `Codigo` | `SELECT proximo_codigo FROM vw_proximo_codigo` — **uma chamada por parcela** |
| `Documento` | o mesmo código, como texto |
| `Descrição` | `"03/12 - texto digitado"` |
| `Código_Cliente`, `CPF_CNPJ_CR` | do cliente (`Cliente.Cliente_CPF` serve para CPF e CNPJ) |
| `Empresa`, `Centro_Custo` | conforme acima |
| `Data_Conta` | hoje, pelo relógio do servidor em `America/Sao_Paulo` |
| `Data_Vencimento`, `Valor` | do cálculo |
| `Observações` | carimbo (data/hora + usuário) + linha de rastro + observação digitada |
| `id_grupo` | o do usuário logado |
| `Portador`, `Id_Asaas`, `Total`, `Data_Pagamento`, `Nro_Venda` | **nulos — este processo não fala com o Asaas** |

Rastro gravado em todas as parcelas do lote:
```
Lote_59258 / Parc_01_de_03 / Dt_1ª_10/01/2027 / Per_1m / Vlr_base_1,00 /
Reaj_10%_cada_1m / Dt_base_10/12/2026 / Prox_reaj_10/01/2027 / Ciclos_antes_1ª_1 / Emp_2 / CC_9
```
`Lote_` é o código da 1ª parcela: é por ele que se acha ou se desfaz o grupo inteiro.

---

## 3. Gravação

- Tudo em **uma transação**. Erro = `ROLLBACK`.
  **Nunca** voltar ao `DELETE ... WHERE Codigo BETWEEN x AND y` do Access: a sequência é global e
  concorrente com a geração de mensalidades, então aquele DELETE podia apagar conta de outro usuário.
- Os códigos consumidos antes de um erro ficam **pulados**. É normal em sequência e preferível.
- **Duplicidade:** antes de gravar procura conta do mesmo cliente, mesmo 1º vencimento e mesma
  descrição — tanto `"%  - texto"` (lote gerado aqui) quanto a descrição crua (conta de outra origem,
  como `ALLMAX_Embar: 573-I1`). Achando, devolve **409** e só grava com `confirmarDuplicado: true`.
- **Trava de ambiente:** `CONTAS_LIBERAR_GRAVACAO=sim` libera mesmo com o banco em somente-leitura.
  Em produção não precisa existir.
- **Erro na gravação avisa o grupo ADM** (regra do projeto para tudo que gera Contas a Receber),
  enfileirando em `wpp_fila_agenda`. JID em `GRUPO_ADM_JID` (padrão: grupo ADM/ALLMAX).

### Por que as rotas estão em `/api/contas` e não em `/api/clientes`
O porteiro (`config/acessos.js`) casa pelo **prefixo de API mais específico**. Em `/api/clientes` a
permissão seria `cad.clientes`, e o nível **FINANCEIRO** só tem `ver` ali — não conseguiria gerar.
Em `/api/contas` vale `fin.contas_receber`, que o FINANCEIRO tem como `alterar`. **Não mova as rotas.**
O front ainda esconde o botão de quem não tem `fin.contas_receber: alterar` (só conveniência; a trava é no servidor).

---

## 4. Testes

```bash
node testes/calculo.mjs            # 33 casos, 1 segundo, não toca no banco
node testes/gerar-contas-e2e.mjs   # sobe o servidor, grava um lote real e apaga
node testes/gerar-contas-e2e.mjs --manter            # deixa o lote para ver na tela
node testes/gerar-contas-e2e.mjs --apagar-lote 59258 # apaga um lote deixado por --manter
node testes/gerar-contas-e2e.mjs --cliente 4253 --empresa 8 --parcelas 6
```

O e2e usa por padrão o cliente **3327** e a empresa **2 (NÃO CONTABILIZÁVEL)**, com parcelas de R$ 1,00,
para não sujar receita de empresa real. A limpeza nunca apaga conta com pagamento ou com Asaas.

**Ao mexer na regra de cálculo, rode `testes/calculo.mjs`**: ele guarda os exemplos A a J que o Diniz
conferiu um a um (inclusive o C, do reajuste silencioso, e o H, do cálculo pelo total).

---

## 5. Armadilhas já encontradas

1. **Arredondamento** — ver seção 2. Não troque por `Math.round(x*100)/100` puro: quebra o exemplo A.
2. **Duplicidade** — a busca precisa das duas formas de descrição. Com só a forma `" - texto"`,
   um lote repetido de mensalidade passa batido (aconteceu em teste, gerou conta indevida em produção).
3. **`clienteAtual`** é declarado com `let` em `public/js/clientes.js`: existe no escopo global, mas
   **não** em `window`. Use `typeof clienteAtual !== 'undefined' ? clienteAtual : null`.
4. **O id do Asaas mora em `Contas_Receber."Portador"`** (`pay_...`), não em `Id_Asaas`, que está nulo
   nas contas recentes. Quem cria a cobrança é outro processo — este aqui não cria nada.
5. **Prévia que desiste calada é inaceitável.** A primeira versão dava `return` sem avisar quando
   faltava um campo, e a empresa (que fica no fim do formulário, fora da área visível) travava tudo.
   Qualquer caminho que não calcule precisa dizer na área da prévia o que está esperando.
6. **A assinatura da prévia (`assinaturaPrevia`) é tirada DEPOIS de desenhar**, porque desenhar
   preenche o campo calculado e muda o corpo. Tirando antes, a gravação acusa "os campos mudaram
   depois da prévia" sem nada ter mudado.
7. **`/contas-receber.html` é link morto**: está no menu e no catálogo (`fin.contas_receber`), mas a view
   não existe. Quando ela for feita, o mesmo modal serve: basta ligar `abrir()` com o seletor de cliente aberto.

---

## 6. O que ficou decidido e não deve ser "melhorado" sem combinar

- Sem Asaas neste processo.
- Sem a tabela de índices de reajuste.
- `Centro_Custo` amarrado, sem cadeado.
- Código parcela a parcela pela `vw_proximo_codigo` (pedido expresso do Diniz).
- Prévia obrigatória antes de gravar.
- **O modal é janela restrita**: clicar no fundo não fecha (pedido do Diniz, 03/12/2026).
  Sai pelo X, pelo Cancelar ou pelo Esc, e com o formulário preenchido ainda pergunta antes de descartar.
- O Access `02-15-Gera_Conta_Dados` será aposentado — a web é o caminho único daqui em diante.

<!-- V.2612031640 -->
