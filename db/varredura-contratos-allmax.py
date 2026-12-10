# ============================================================
# VARREDURA DOS CONTRATOS FISICOS DA ALLMAX — V.2612100045
#
# Le os contratos das pastas de venda de cota, extrai a clausula de pagamento
# e PROPOE o vinculo de cada parcela de Contas_Receber com o seu contrato.
#
# NAO GRAVA NADA. A saida e um relatorio para conferencia humana — a decisao
# do Diniz (09/12/2026): vinculo automatico so onde o padrao e seguro, tela de
# conferencia para o resto, nunca adivinhacao silenciosa em base fiscal.
#
# Ordem de leitura do documento: .docx primeiro (original, texto limpo), .pdf
# depois. Alguns "assinado-" sao digitalizacao e nao tem texto — nesse caso o
# Word de mesmo nome costuma ser identico ao impresso (orientacao do Diniz).
#
# V.2612100145
# Uso:
#   python -I db/varredura-contratos-allmax.py extrair
#   python -I db/varredura-contratos-allmax.py casar
# ============================================================
import os, re, sys, json, unicodedata

BASE = r'D:\OneDrive\SUMMER_DZ\ALLMAX\COMPARTILHADO\VENDAS-COTAS'
AQUI = os.path.dirname(os.path.abspath(__file__))
CACHE = os.path.join(AQUI, 'varredura-contratos-cache.json')

RUIDO = ('cnh', 'rg', 'cpf', 'pedido', 'comprovante', 'camscanner',
         'procuracao', 'ata', 'distrato', 'boleto', 'anexo')


# ---------- utilidades

def sem_acento(s):
    return ''.join(c for c in unicodedata.normalize('NFD', s or '')
                   if unicodedata.category(c) != 'Mn')


def num(s):
    """'390.000,00' -> 390000.0 ; '85.000,' -> 85000.0"""
    if not s:
        return None
    s = s.strip().rstrip(',').replace('.', '').replace(',', '.')
    try:
        return float(s)
    except ValueError:
        return None


MESES = {m: i + 1 for i, m in enumerate(
    ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho',
     'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'])}


def data_iso(txt):
    """Aceita 01/04/2026 e '16 de junho de 2025'."""
    if not txt:
        return None
    m = re.search(r'(\d{1,2})/(\d{1,2})/(\d{4})', txt)
    if m:
        return f'{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}'
    m = re.search(r'(\d{1,2})\s+de\s+([a-zç]+)\s+de\s+(\d{4})', sem_acento(txt).lower())
    if m and sem_acento(m.group(2)) in MESES:
        return f'{m.group(3)}-{MESES[sem_acento(m.group(2))]:02d}-{int(m.group(1)):02d}'
    return None


# ---------- leitura dos documentos

def texto_docx(p):
    import docx
    d = docx.Document(p)
    partes = [x.text for x in d.paragraphs]
    for t in d.tables:
        for lin in t.rows:
            partes.append(' | '.join(c.text for c in lin.cells))
    return '\n'.join(partes)


def texto_pdf(p):
    import pdfplumber
    with pdfplumber.open(p) as pdf:
        return '\n'.join((pg.extract_text() or '') for pg in pdf.pages)


def ordenar_candidatos(pasta, arquivos):
    def nota(f):
        n = sem_acento(f).lower()
        s = 0
        if any(r in n for r in RUIDO):
            s -= 100
        if 'adendo' in n or 'termo' in n:
            s -= 40
        if 'contrato' in n:
            s += 30
        if 'assinado' in n:
            s += 20
        alvo = re.sub(r'[^a-z]', '', sem_acento(pasta).lower())[:25]
        if alvo and re.sub(r'[^a-z]', '', n)[:25] == alvo:
            s += 50
        if n.endswith('.docx'):
            s += 10              # original: texto limpo, sem risco de scan
        elif n.endswith('.pdf'):
            s += 5
        else:
            s -= 100
        return s
    return sorted(arquivos, key=nota, reverse=True)


def ler_pasta(pasta):
    cam = os.path.join(BASE, pasta)
    reg = {'pasta': pasta, 'arquivo': None, 'texto': '', 'tentados': []}
    for f in ordenar_candidatos(pasta, os.listdir(cam))[:5]:
        p = os.path.join(cam, f)
        try:
            if f.lower().endswith('.docx'):
                t = texto_docx(p)
            elif f.lower().endswith('.pdf'):
                t = texto_pdf(p)
            else:
                continue
        except Exception as e:
            reg['tentados'].append(f'{f}: {type(e).__name__}')
            continue
        # tem que ser o contrato: corpo longo e clausula de pagamento
        if len(t) > 3000 and re.search(r'(cl[aá]usula\s*3|pagar[aá]\s+[aà]\s+cedente|quantia de R\$)', t, re.I):
            reg.update(arquivo=f, texto=t)
            return reg
        reg['tentados'].append(f'{f}: {len(t)} chars, sem clausula de pagamento')
    return reg


# ---------- interpretacao da clausula de pagamento

RE_TOTAL = re.compile(r'quantia de\s*R\$\s*([\d.]+,?\d*)', re.I)
RE_TNU = re.compile(r'direito\s*[àa]\s*(\d+)\s*\([^)]*\)\s*unidade', re.I)
RE_REGIME = re.compile(r'regime de\s*(\d+)\s*\(', re.I)
RE_NOME_EMB = re.compile(r'Nome\s+(ALLMAX[^,\n]*)', re.I)
RE_CHASSI = re.compile(r'Chassi\s+([A-Z0-9]+)', re.I)
RE_PARCELAS = re.compile(r'(\d+)\s*\([^)]{0,30}\)\s*parcelas', re.I)
RE_VALOR = re.compile(r'R\$\s*([\d.]+,?\d*)')


def tipo_da_alinea(txt):
    t = sem_acento(txt).lower()
    if 'parcelas' in t and re.search(r'\d+\s*\(', t):
        return 'PARCELAS'          # tem precedencia: "sinal ... e 24 parcelas"
    if 'sinal' in t:
        return 'SINAL'
    if 'da em pagamento' in t or 'dacao' in t or 'permuta' in t or 'valor acertado' in t:
        return 'DACAO'
    if 'entrada' in t or 'complementacao' in t or 'faltante' in t:
        return 'ENTRADA'
    return 'OUTRO'


def valor_devido(corpo, tipo):
    """
    O valor que a alinea efetivamente cobra — nem sempre e o primeiro R$ do texto.

    "a entrada, que totaliza R$ 150.000, o montante faltante substancia-se em
     R$ 75.000"            -> 75.000, nao 150.000
    "saldo devedor de R$ 159.000 ... em 30 parcelas de R$ 5.300 cada"
                           -> 159.000 na alinea, 5.300 por parcela
    """
    t = sem_acento(corpo).lower()
    valores = [num(v) for v in RE_VALOR.findall(corpo)]
    valores = [v for v in valores if v]
    if not valores:
        return None, None

    # "faltante"/"substancia-se em": o devido vem DEPOIS dessa marca
    m = re.search(r'(faltante|substancia-se em|montante restante)', t)
    if m and tipo != 'PARCELAS':
        depois = [num(v) for v in RE_VALOR.findall(corpo[m.start():])]
        depois = [v for v in depois if v]
        if depois:
            return depois[0], None

    if tipo == 'PARCELAS':
        # valor da parcela: o que vem rotulado como unitario
        parcela = None
        mv = re.search(r'(?:no valor(?: inicial)? de|valor de)\s*R\$\s*([\d.]+,?\d*)\s*'
                       r'(?:\([^)]*\))?\s*(?:cada|mensais)', corpo, re.I)
        if mv:
            parcela = num(mv.group(1))
        mp = RE_PARCELAS.search(corpo)
        qtd = int(mp.group(1)) if mp else None
        # o total da alinea e o maior valor citado (o saldo devedor)
        total = max(valores)
        if parcela is None and qtd:
            # sem rotulo: o menor valor que, multiplicado, chega perto do saldo
            for v in sorted(valores):
                if abs(v * qtd - total) <= max(1.0, total * 0.02):
                    parcela = v
                    break
        if parcela and qtd and abs(parcela * qtd - total) > max(1.0, total * 0.02):
            # o saldo nao bate com qtd x parcela: fica o produto, que e o que se cobra
            total = round(parcela * qtd, 2)
        return total, parcela

    return valores[0], None


def interpretar(texto):
    """Devolve os dados economicos do contrato."""
    d = {'valor_total': None, 'tnu': None, 'embarcacao': None, 'chassi': None,
         'alineas': [], 'aviso': []}

    m = RE_TOTAL.search(texto)
    if m:
        d['valor_total'] = num(m.group(1))
    m = RE_TNU.search(texto) or RE_REGIME.search(texto)
    if m:
        d['tnu'] = int(m.group(1))
    m = RE_NOME_EMB.search(texto)
    if m:
        d['embarcacao'] = m.group(1).strip()
    m = RE_CHASSI.search(texto)
    if m:
        d['chassi'] = m.group(1).strip()

    if not RE_TOTAL.search(texto):
        d['aviso'].append('valor total nao encontrado')
        return d

    # da clausula de pagamento ate o primeiro paragrafo (§)
    i = RE_TOTAL.search(texto)
    trecho = texto[i.start(): i.start() + 3500]
    corte = re.search(r'\n\s*§\s*1', trecho)
    if corte:
        trecho = trecho[:corte.start()]
    # normaliza ANTES de procurar a frase: no PDF ela vem quebrada
    # ("a ser pago da seguinte\nforma:") e o regex nao casaria.
    trecho = ' '.join(trecho.split())
    dsf = re.search(r'da seguinte forma\s*:?', trecho, re.I)
    corpo_pag = trecho[dsf.end():] if dsf else trecho

    # Dividir por PARAGRAFO nao serve: no .docx a letra "a)" e numeracao
    # automatica do Word e nao sai no texto, e no .pdf a quebra e por linha
    # visual, no meio da frase. Entao cortamos por ANCORA: as frases com que
    # cada alinea comeca, que sao as mesmas em todos os contratos do grupo.
    plano = ' '.join(corpo_pag.split())
    sa = sem_acento(plano).lower()
    marcas = sorted({m.start() for m in re.finditer(
        r'(?:^|\s)[a-h]\)\s'
        r'|como sinal'
        r'|a titulo de sinal'
        r'|ainda na composicao'
        r'|como complementacao'
        r'|como parte de pagamento'
        r'|como parte do pagamento'
        r'|da em pagamento'
        r'|o restante(?: do)? saldo'
        r'|o saldo devedor'
        r'|restante saldo devedor'
        r'|entrada de r\$', sa)})
    # o texto antes da primeira ancora so vira alinea se nao for o cabecalho
    # da clausula ("...pagara a quantia de R$ X, da seguinte forma:")
    if marcas and marcas[0] > 0 and not RE_TOTAL.search(plano[:marcas[0]]):
        marcas.insert(0, 0)
    blocos = []
    for k, ini in enumerate(marcas):
        fim = marcas[k + 1] if k + 1 < len(marcas) else len(plano)
        b = plano[ini:fim].strip()
        if len(b) > 30 and RE_VALOR.search(b):
            blocos.append(b)
    if not blocos:
        d['aviso'].append('forma de pagamento nao identificada')
        return d

    for k, b in enumerate(blocos):
        b = re.sub(r'^([a-h])\)\s*', '', b)          # tira a letra quando ela vem
        tipo = tipo_da_alinea(b)
        valor, parcela = valor_devido(b, tipo)
        mp = RE_PARCELAS.search(b)
        d['alineas'].append({
            'letra': chr(ord('a') + k),
            'tipo': tipo,
            'valor': valor,
            'valor_parcela': parcela,
            'qtd_parcelas': int(mp.group(1)) if mp else None,
            'primeiro_vencimento': data_iso(b),
            'texto': b[:300],
        })

    # conferencia: a soma das alineas tem que fechar com o total do contrato
    soma = round(sum(a['valor'] or 0 for a in d['alineas']), 2)
    d['soma_alineas'] = soma
    if d['valor_total'] and abs(soma - d['valor_total']) > 1:
        d['aviso'].append(
            f'soma das alineas R$ {soma:,.2f} nao fecha com o total R$ {d["valor_total"]:,.2f}')
    return d


# ---------- etapas

def etapa_extrair():
    pastas = sorted(p for p in os.listdir(BASE)
                    if os.path.isdir(os.path.join(BASE, p)) and not p.startswith('_'))
    saida = []
    for p in pastas:
        reg = ler_pasta(p)
        if reg['arquivo']:
            reg['dados'] = interpretar(reg['texto'])
        reg.pop('texto', None)
        saida.append(reg)
    with open(CACHE, 'w', encoding='utf-8') as fh:
        json.dump(saida, fh, ensure_ascii=False, indent=1)

    lidos = [r for r in saida if r['arquivo']]
    print(f'{len(lidos)} de {len(saida)} contratos lidos  ->  {CACHE}\n')
    for r in saida:
        if not r['arquivo']:
            print(f'  NAO LIDO   {r["pasta"]}')
            for t in r['tentados'][:2]:
                print(f'               {t}')
    print()
    com_aviso = [r for r in lidos if r['dados']['aviso']]
    print(f'{len(lidos) - len(com_aviso)} interpretados sem ressalva; {len(com_aviso)} com ressalva:')
    for r in com_aviso:
        print(f'  {r["pasta"][:52]:52}  {"; ".join(r["dados"]["aviso"])}')


# ---------- etapa 2: casar com as parcelas de Contas_Receber

def conectar():
    import psycopg2
    url = None
    env = os.path.join(os.path.dirname(AQUI), '.env')
    with open(env, encoding='utf-8') as fh:
        for lin in fh:
            if lin.strip().startswith('DATABASE_URL'):
                url = lin.split('=', 1)[1].strip().strip('"').strip("'")
                break
    if not url:
        raise SystemExit('DATABASE_URL nao encontrada no .env')
    return psycopg2.connect(url)


def nome_da_pasta(pasta):
    """'-25-06-10-ZATH_01-VANESSA LUIZA FERNANDES' -> 'VANESSA LUIZA FERNANDES'"""
    p = re.sub(r'^[-\d]{0,12}', '', pasta)
    p = re.sub(r'^(ZATH[_ ]?\d*|JET|Focker|Consorcio|Z[_ ]?\d+)[-_ ]*', '', p, flags=re.I)
    p = re.sub(r'[-_]+', ' ', p)
    # sufixos de controle que o Diniz escreve no nome da pasta
    p = re.sub(r'\b(cota|ok|lancado|usada|falta|cr|assinado|nao fechou|nao|fechou|'
               r'2a|1a|3a|e)\b', ' ', p, flags=re.I)
    p = re.sub(r'\d+', ' ', p)
    return ' '.join(sem_acento(p).upper().split())


def parecido(a, b):
    """
    Quanto o nome da pasta casa com o do cadastro, de 0 a 1.

    Criterio duro de proposito: "MARCO ANTONIO PERRILLO" NAO pode casar com
    "MARCO ANTONIO BRITO MESQUITA" so porque dividem duas palavras. Exige que
    quase todas as palavras do nome da pasta estejam no nome do cadastro.
    """
    pa = [w for w in a.split() if len(w) >= 4]
    pb = [w for w in b.split() if len(w) >= 4]
    if not pa or not pb:
        return 0.0
    comuns = set(pa) & set(pb)
    if not comuns or pa[0] not in pb:        # o primeiro nome tem que estar la
        return 0.0
    return len(comuns) / len(pa)             # 1.0 = todas as palavras da pasta batem


# parcelas que nascem de OUTRA regra e nao da clausula de pagamento:
# a hora motor casa pela cota na data, a mensalidade pelo item ADMIN_COTA.
RE_FORA_DA_CLAUSULA = re.compile(r'^(Hora_MOTOR|ALLMAX_Embar|ALLMAX-)', re.I)


def etapa_casar():
    with open(CACHE, encoding='utf-8') as fh:
        contratos = json.load(fh)
    con = conectar()
    cur = con.cursor()

    cur.execute('SELECT "Codigo", "Cliente_Nome" FROM public."Cliente" WHERE "Cliente_Nome" IS NOT NULL')
    clientes = [(c, sem_acento(n).upper()) for c, n in cur.fetchall()]

    cur.execute('''
        SELECT "Codigo", "Código_Cliente", "Descrição", "Valor"::float,
               "Data_Vencimento"::text, "Data_Pagamento" IS NOT NULL, id_contrato
          FROM public."Contas_Receber"
         WHERE "Empresa" = 8
         ORDER BY "Código_Cliente", "Data_Vencimento"
    ''')
    parcelas = cur.fetchall()
    por_cliente = {}
    for p in parcelas:
        por_cliente.setdefault(p[1], []).append(p)

    cur.execute('''
        SELECT c.id_contrato, c.numero, c.num_pb, c.cota, c.valor_total::float,
               c.codigo_cliente, c.data_assinatura::text
          FROM public.contrato c WHERE c.origem = 'IMPORTADO'
    ''')
    importados = cur.fetchall()
    con.close()

    print(f'{len(parcelas)} parcelas da ALLMAX | {len(importados)} contratos importados\n')
    print(f'{"PASTA":46} {"CLIENTE":26} {"CONTRATO":9} {"PARC":>5} {"CASADAS":>8}  RESSALVA')
    print('-' * 125)

    tot_parc = tot_casadas = 0
    sem_cliente, sem_contrato = [], []

    for r in contratos:
        if not r.get('arquivo'):
            continue
        nome = nome_da_pasta(r['pasta'])
        cands = sorted(((parecido(nome, n), c, n) for c, n in clientes), reverse=True)
        achou = cands[0] if cands and cands[0][0] >= 0.75 else None
        if not achou:
            sem_cliente.append((r['pasta'], nome, cands[0][2] if cands else '',
                                cands[0][0] if cands else 0))
            continue
        _, cod, nome_banco = achou

        d = r['dados']
        # so as parcelas que nascem da clausula de pagamento
        minhas = [p for p in por_cliente.get(cod, []) if not RE_FORA_DA_CLAUSULA.match(p[2] or '')]
        tot_parc += len(minhas)

        # Contrato ja importado: so aceito quando o VALOR confere. Um cliente
        # pode ter varias cotas (o RODRIGO tem tres pastas), entao casar so
        # pelo codigo do cliente poe a parcela no contrato errado.
        ctr = next((i for i in importados
                    if i[5] == cod and d['valor_total']
                    and abs((i[4] or 0) - d['valor_total']) < 1), None)
        if not ctr:
            outros = [i for i in importados if i[5] == cod]
            if outros and d['valor_total']:
                sem_contrato.append((r['pasta'], d['valor_total'],
                                     [f'{i[0]} {i[3] or "?"} R$ {(i[4] or 0):,.0f}' for i in outros]))

        # casa cada alinea com as parcelas: por valor da parcela, ou pelo texto
        casadas = set()
        for a in d['alineas']:
            alvo = a['valor_parcela'] or a['valor']
            if not alvo:
                continue
            for p in minhas:
                if p[0] in casadas:
                    continue
                # valor igual (o reajuste move o valor, entao so a 1a parcela bate)
                if abs(p[3] - alvo) < 0.5:
                    casadas.add(p[0])
                elif a['primeiro_vencimento'] and p[4] == a['primeiro_vencimento'] \
                        and a['qtd_parcelas'] and f'/{a["qtd_parcelas"]}' in (p[2] or ''):
                    casadas.add(p[0])
        tot_casadas += len(casadas)

        print(f'{r["pasta"][:46]:46} {nome_banco[:26]:26} '
              f'{(str(ctr[0]) + " " + (ctr[3] or "")) if ctr else "-":9} '
              f'{len(minhas):5} {len(casadas):8}  {"; ".join(d["aviso"])[:40]}')

    print('-' * 125)
    print(f'{tot_casadas} de {tot_parc} parcelas casadas por valor/vencimento '
          f'({tot_casadas * 100 // max(tot_parc, 1)}%)\n')
    if sem_cliente:
        print('PASTAS SEM CLIENTE NO CADASTRO:')
        for p, n, melhor, sc in sem_cliente:
            print(f'  {p[:46]:46} procurei "{n[:28]}" | mais perto: {melhor[:28]} ({sc:.0%})')
    if sem_contrato:
        print('\nCONTRATO FISICO SEM CONTRATO IMPORTADO DE MESMO VALOR:')
        for p, vf, outros in sem_contrato:
            print(f'  {p[:46]:46} fisico R$ {vf:,.2f}')
            print(f'     o cliente tem: {", ".join(outros)}')


# ---------- etapa 3: corrigir o valor_total dos contratos importados

# A embarcacao que o CONTRATO nomeia, nao a que o nome da pasta diz: os dois
# divergem (a pasta do ULISSES diz ZATH_02 e o contrato dele diz ALLMAX Z1).
# Em caso de duvida vale o documento assinado.
NOME_PARA_PB = {'ALLMAX Z1': 573, 'ALLMAX Z2': 576, 'ALLMAX Z3': 586, 'JET 01': 684}
CHASSI_PARA_PB = {'BR24ZT3280010': 573, 'BR24ZT3280011': 576, 'BR24ZT3280013': 586}


def pb_do_fisico(dados):
    """PB que o contrato aponta, e se o nome e o chassi concordam entre si."""
    nome = sem_acento(dados.get('embarcacao') or '').upper().strip()
    nome = re.sub(r'[^A-Z0-9 ]', '', nome)
    pb_nome = next((v for k, v in NOME_PARA_PB.items() if nome.startswith(k)), None)
    pb_chassi = CHASSI_PARA_PB.get((dados.get('chassi') or '').upper())
    if pb_nome and pb_chassi and pb_nome != pb_chassi:
        return pb_nome, False          # contrato se contradiz: nome x chassi
    return pb_nome or pb_chassi, True


def parear_para_correcao(cur):
    """
    Liga cada contrato IMPORTADO ao seu contrato fisico.

    A importacao de 08/12 gravou como valor_total apenas o SALDO PARCELADO —
    a ultima alinea da clausula de pagamento. Essa falha e a propria chave do
    pareamento: o contrato fisico certo e aquele, do mesmo cliente, que tem uma
    alinea com exatamente o valor que foi importado.
    """
    with open(CACHE, encoding='utf-8') as fh:
        fisicos = json.load(fh)

    cur.execute('SELECT "Codigo", "Cliente_Nome" FROM public."Cliente" WHERE "Cliente_Nome" IS NOT NULL')
    clientes = [(c, sem_acento(n).upper()) for c, n in cur.fetchall()]

    # pasta -> codigo do cliente
    for r in fisicos:
        r['cod_cliente'] = None
        if not r.get('dados'):
            continue
        nome = nome_da_pasta(r['pasta'])
        cands = sorted(((parecido(nome, n), c) for c, n in clientes), reverse=True)
        if cands and cands[0][0] >= 0.75:
            r['cod_cliente'] = cands[0][1]

    cur.execute('''
        SELECT id_contrato, numero, cota, num_pb, valor_total::float, codigo_cliente
          FROM public.contrato WHERE origem = 'IMPORTADO' ORDER BY id_contrato
    ''')
    propostas, duvidas = [], []
    for idc, numero, cota, pb, vatual, cod in cur.fetchall():
        meus = [r for r in fisicos if r['cod_cliente'] == cod and r.get('dados')
                and r['dados'].get('valor_total') and not r['dados']['aviso']]
        if not meus:
            duvidas.append((idc, numero, cota, pb, vatual, 'sem contrato fisico lido sem ressalva'))
            continue

        # a embarcacao tem que ser a mesma, senao e contrato de outra cota
        coerentes = []
        for r in meus:
            pbf, firme_emb = pb_do_fisico(r['dados'])
            if not firme_emb:
                continue                      # nome e chassi se contradizem
            if not pbf or (pb and pbf != pb):
                continue                      # outra embarcacao, ou nao da para dizer qual
            coerentes.append(r)
        if not coerentes:
            duvidas.append((idc, numero, cota, pb, vatual,
                            f'contrato fisico aponta outra embarcacao (ou se contradiz): '
                            + ', '.join(f'{x["pasta"][:20]}->{pb_do_fisico(x["dados"])[0]}' for x in meus[:3])))
            continue
        meus = coerentes
        # o fisico cujo saldo parcelado e o valor que esta gravado hoje
        exatos = []
        for r in meus:
            for a in r['dados']['alineas']:
                if vatual and abs((a['valor'] or 0) - vatual) < 1:
                    exatos.append(r)
                    break
        alvos = exatos or meus
        if len(alvos) != 1:
            duvidas.append((idc, numero, cota, pb, vatual,
                            f'{len(alvos)} contratos fisicos possiveis: '
                            + ', '.join(f'{x["pasta"][:22]} R$ {x["dados"]["valor_total"]:,.0f}' for x in alvos[:3])))
            continue
        r = alvos[0]
        novo = r['dados']['valor_total']
        if vatual and abs(novo - vatual) < 1:
            continue                       # ja esta certo
        propostas.append((idc, numero, cota, pb, vatual, novo, r['pasta'], bool(exatos)))
    return propostas, duvidas


def etapa_corrigir(aplicar=False):
    con = conectar()
    cur = con.cursor()
    propostas, duvidas = parear_para_correcao(cur)

    print(f'{"ID":>4} {"COTA":5} {"PB":5} {"VALOR HOJE":>14} {"VALOR DO CONTRATO":>18}  {"DIF":>13}  ORIGEM')
    print('-' * 118)
    dif = 0
    for idc, numero, cota, pb, vatual, novo, pasta, firme in propostas:
        dif += novo - (vatual or 0)
        print(f'{idc:>4} {(cota or "-"):5} {str(pb or "-"):5} {(vatual or 0):>14,.2f} {novo:>18,.2f}'
              f'  {novo - (vatual or 0):>13,.2f}  {"" if firme else "? "}{pasta[:38]}')
    print('-' * 118)
    print(f'{len(propostas)} contratos a corrigir | diferenca total R$ {dif:,.2f}\n')

    if duvidas:
        print('NAO CORRIJO (ficam como estao, para conferencia):')
        for d in duvidas:
            print(f'  {d[0]:>4} {(d[2] or "-"):5} R$ {(d[4] or 0):>12,.2f}  {d[5]}')
        print()

    if not aplicar:
        print('Simulacao: nada foi gravado. Rode com "corrigir aplicar" para valer.')
        con.close()
        return

    if not propostas:
        print('Nada a corrigir.')
        con.close()
        return

    try:
        cur.execute('''
            CREATE TABLE IF NOT EXISTS bkp.contrato_valor_2612100130 AS
            SELECT id_contrato, valor_total, now() AT TIME ZONE 'America/Sao_Paulo' AS salvo_em
              FROM public.contrato WHERE origem = 'IMPORTADO'
        ''')
        criados = 0
        for idc, numero, cota, pb, vatual, novo, pasta, firme in propostas:
            cur.execute('UPDATE public.contrato SET valor_total = %s WHERE id_contrato = %s',
                        (novo, idc))
            # o item da cessao carrega o mesmo valor: e dele que sai a competencia
            cur.execute('''
                UPDATE public.contrato_item i SET valor_total = %s
                  FROM public.fiscal_natureza n
                 WHERE n.id_natureza = i.id_natureza
                   AND i.id_contrato = %s AND n.codigo = 'CESSAO_USO_COTA'
            ''', (novo, idc))
            if cur.rowcount:
                continue
            # contrato que entrou sem valor nenhum nao ganhou o item da cessao
            # na importacao: so valor_total no contrato nao gera competencia.
            cur.execute('''
                INSERT INTO public.contrato_item
                       (id_contrato, id_natureza, descricao, valor_total,
                        qtd_competencias, inicio_competencia, gera_nota, ativo)
                SELECT %s, n.id_natureza,
                       'Cessao de uso da cota ' || COALESCE(c.cota, '?') ||
                       ' da embarcacao ' || COALESCE(c.num_pb::text, '?'),
                       %s, COALESCE(c.prazo_meses, 60), c.data_assinatura, true, true
                  FROM public.contrato c, public.fiscal_natureza n
                 WHERE c.id_contrato = %s AND n.codigo = 'CESSAO_USO_COTA'
            ''', (idc, novo, idc))
            criados += cur.rowcount
        con.commit()
        print(f'GRAVADO: {len(propostas)} contratos corrigidos, {criados} item(ns) de cessao criado(s).')
        print('Backup dos valores anteriores: bkp.contrato_valor_2612100130')
    except Exception as e:
        con.rollback()
        print('NADA foi gravado — erro:', e)
    finally:
        con.close()


if __name__ == '__main__':
    etapa = sys.argv[1] if len(sys.argv) > 1 else 'extrair'
    if etapa == 'extrair':
        etapa_extrair()
    elif etapa == 'casar':
        etapa_casar()
    elif etapa == 'corrigir':
        etapa_corrigir(aplicar=(len(sys.argv) > 2 and sys.argv[2] == 'aplicar'))
    else:
        print(f'etapa desconhecida: {etapa}')

# V.2612100045
