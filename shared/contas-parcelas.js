// ============================================================
// GERAÇÃO DE PARCELAS EM CONTAS A RECEBER — NÚCLEO DE CÁLCULO — V.2612081709
// Substitui o formulário Access "02-15-Gera_Conta_Dados".
//
// Só contas: sem banco, sem Express. A prévia da tela e o que é gravado
// passam pela MESMA função, para que nunca divirjam.
//
// Regras (decididas com o Diniz em 03/12/2026):
//  - vencimento(k) = 1ª parcela + (k-1) × período, SEMPRE a partir da 1ª
//    (o Access somava sobre a anterior e perdia o dia 31)
//  - período em dias (semanal = 7, quinzenal = 15) ou em meses (1, 2, 3, 4, 6, 12)
//  - empurrar sábado/domingo para segunda: só quando o período é semanal (7 dias)
//  - reajustes(k) = 0 se o vencimento é anterior ao próximo reajuste;
//                   senão 1 + inteiro( meses completos(próx. reajuste → vencimento) ÷ periodicidade )
//  - valor(k) = arredonda( base × (1 + %/100) ^ reajustes(k) , 2 )   [half-up]
//  - o valor digitado é a BASE (valor do contrato na data-base), não o valor efetivo da 1ª parcela
//  - informando o TOTAL: base = total ÷ Σ fatores, com a sobra de centavos na última parcela
// ============================================================

export const LIMITES = {
    parcelas: 360,       // 30 anos de parcelas mensais (decidido com o Diniz em 08/12/2026)
    avisoParcelas: 60,
    descricao: 200,
    observacao: 500,
    passoDias: 365,
    passoMeses: 60,
    reajusteMeses: 120,
    percentual: 100,
    valor: 9999999.99,
};

// ---------- datas (sempre em UTC puro: data sem hora, sem fuso atrapalhando)

export function aData(v) {
    if (v instanceof Date) return new Date(Date.UTC(v.getUTCFullYear(), v.getUTCMonth(), v.getUTCDate()));
    const s = String(v || '').trim();
    let a, m, d;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) { [a, m, d] = s.slice(0, 10).split('-').map(Number); }
    else if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) { [d, m, a] = s.split('/').map(Number); }
    else return null;
    const dt = new Date(Date.UTC(a, m - 1, d));
    if (dt.getUTCFullYear() !== a || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null;
    if (a < 1900 || a > 2200) return null;
    return dt;
}

export const paraISO = (dt) => `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
export const paraBR = (dt) => `${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}/${dt.getUTCFullYear()}`;

const somaDias = (dt, n) => new Date(dt.getTime() + n * 86400000);

// Soma meses preservando o dia; em mês curto cai no último dia (31/01 + 1 = 28/02, + 2 = 31/03)
function somaMeses(dt, n) {
    const dia = dt.getUTCDate();
    const alvo = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + n, 1));
    const ultimo = new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth() + 1, 0)).getUTCDate();
    return new Date(Date.UTC(alvo.getUTCFullYear(), alvo.getUTCMonth(), Math.min(dia, ultimo)));
}

// Meses INTEIROS entre duas datas (02/02 ainda não completou um mês desde 03/01)
function mesesCompletos(de, ate) {
    let m = (ate.getUTCFullYear() - de.getUTCFullYear()) * 12 + (ate.getUTCMonth() - de.getUTCMonth());
    if (ate.getUTCDate() < de.getUTCDate()) m--;
    return m;
}

// ---------- dinheiro

// Arredondamento comercial (half-up), à prova do lixo binário das potências:
// 1000 × 1,005² dá 1010,0249999999997 em ponto flutuante, e tem de virar 1010,03.
// toPrecision(12) limpa o resto; o 1e-6 (em centavos) decide o meio para cima.
// O Access usa arredondamento bancário: diferenças de 1 centavo contra parcelas
// antigas geradas lá são esperadas.
export const arredondar = (v) => {
    const n = Number(Number(v).toPrecision(12));
    if (!isFinite(n)) return 0;
    return Math.sign(n) * Math.round(Math.abs(n) * 100 + 1e-6) / 100;
};
export const moedaBR = (v) => Number(v).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// ---------- entrada

const inteiro = (v) => (v === '' || v === null || v === undefined || isNaN(Number(v)) ? null : Math.trunc(Number(v)));
// Aceita 1000, 1000.5, "1.000,00", "1000,50" e "1000.50"
const decimal = (v) => {
    if (v === '' || v === null || v === undefined) return null;
    if (typeof v === 'number') return isNaN(v) ? null : v;
    let s = String(v).trim().replace(/\s|R\$/g, '');
    if (!s) return null;
    if (s.includes(',')) {
        s = s.replace(/\./g, '').replace(',', '.');           // padrão brasileiro
    } else {
        const p = s.split('.');
        if (p.length > 2) s = p.join('');                      // 1.000.000 → milhar
        else if (p.length === 2 && p[1].length === 3 && p[0].length <= 3) s = p.join('');   // 1.000 → milhar
    }
    const n = Number(s);
    return isNaN(n) ? null : n;
};

export function normalizarEntrada(corpo = {}) {
    const unid = String(corpo.periodoUnidade || 'meses').toLowerCase();
    return {
        descricao: String(corpo.descricao || '').trim().replace(/\s+/g, ' '),
        observacao: String(corpo.observacao || '').trim(),
        codigoCliente: inteiro(corpo.codigoCliente),
        empresa: inteiro(corpo.empresa),
        modoValor: corpo.modoValor === 'total' ? 'total' : 'parcela',
        valorBase: decimal(corpo.valorBase),
        valorTotal: decimal(corpo.valorTotal),
        qtdParcelas: inteiro(corpo.qtdParcelas),
        dataPrimeira: String(corpo.dataPrimeira || '').trim(),
        periodoUnidade: ['dias', 'semanas', 'meses'].includes(unid) ? unid : 'meses',
        periodoPasso: inteiro(corpo.periodoPasso) || 1,
        empurrarFimDeSemana: corpo.empurrarFimDeSemana === true || corpo.empurrarFimDeSemana === 'true',
        percentual: decimal(corpo.percentual) || 0,
        reajusteMeses: inteiro(corpo.reajusteMeses) || 1,
        dataBase: String(corpo.dataBase || '').trim(),
        proximoReajuste: String(corpo.proximoReajuste || '').trim(),
    };
}

// ---------- espelho dos valores (parcela ↔ total)

/**
 * O par "valor da parcela ↔ valor total" sem precisar de data nem de empresa.
 * Serve para a tela responder na hora, enquanto o formulário ainda está pela metade.
 *
 * Só vale quando NÃO há reajuste: com reajuste o valor de cada parcela depende das
 * datas (quantos ciclos já passaram), e aí quem calcula é calcularParcelas.
 * Devolve null quando não dá para dizer nada.
 */
export function espelhoValores(bruto) {
    const e = normalizarEntrada(bruto);
    if (e.percentual > 0) return null;
    if (!Number.isInteger(e.qtdParcelas) || e.qtdParcelas < 1 || e.qtdParcelas > LIMITES.parcelas) return null;

    const v = e.modoValor === 'total' ? e.valorTotal : e.valorBase;
    if (v === null || v <= 0 || v > LIMITES.valor) return null;

    // sem reajuste, todas as parcelas são iguais; pelo total, a sobra de
    // centavos fica na última (mesma regra de calcularParcelas)
    const base = e.modoValor === 'total' ? arredondar(v / e.qtdParcelas) : v;
    const total = e.modoValor === 'total' ? v : arredondar(v * e.qtdParcelas);
    return { base, total, qtdParcelas: e.qtdParcelas, modoValor: e.modoValor };
}

// ---------- cálculo

/**
 * Calcula as parcelas, a linha do tempo do reajuste e os avisos.
 * Devolve { ok, erros, base, total, parcelas, linhaTempo, avisos, resumo }.
 * Nada aqui toca o banco: a mesma saída serve para a prévia e para a gravação.
 */
export function calcularParcelas(bruto) {
    const e = normalizarEntrada(bruto);
    const erros = [];

    if (!e.descricao) erros.push('Informe a descrição da conta.');
    else if (e.descricao.length > LIMITES.descricao) erros.push(`A descrição passa de ${LIMITES.descricao} caracteres.`);
    if (e.observacao.length > LIMITES.observacao) erros.push(`A observação passa de ${LIMITES.observacao} caracteres.`);
    if (!Number.isInteger(e.codigoCliente) || e.codigoCliente <= 0) erros.push('Selecione um cliente.');
    // A empresa não entra em conta nenhuma: ela só diz onde contabilizar.
    // Quem exige é a gravação (dadosDoLote), para a prévia não ficar travada por ela.
    if (!Number.isInteger(e.qtdParcelas) || e.qtdParcelas < 1 || e.qtdParcelas > LIMITES.parcelas) {
        erros.push(`A quantidade de parcelas deve ficar entre 1 e ${LIMITES.parcelas}.`);
    }

    const dPrimeira = aData(e.dataPrimeira);
    if (!dPrimeira) erros.push('Informe uma data válida para a 1ª parcela.');

    const valorInformado = e.modoValor === 'total' ? e.valorTotal : e.valorBase;
    if (valorInformado === null || valorInformado <= 0) {
        erros.push(e.modoValor === 'total' ? 'Informe o valor total.' : 'Informe o valor base da parcela.');
    } else if (valorInformado > LIMITES.valor) {
        erros.push('Valor acima do limite aceito.');
    }

    // período das parcelas, sempre reduzido a dias ou meses
    const emDias = e.periodoUnidade !== 'meses';
    const passo = e.periodoUnidade === 'semanas' ? e.periodoPasso * 7 : e.periodoPasso;
    if (!Number.isInteger(passo) || passo < 1) erros.push('Informe de quanto em quanto tempo vence cada parcela.');
    else if (emDias && passo > LIMITES.passoDias) erros.push(`Intervalo das parcelas acima de ${LIMITES.passoDias} dias.`);
    else if (!emDias && passo > LIMITES.passoMeses) erros.push(`Intervalo das parcelas acima de ${LIMITES.passoMeses} meses.`);

    // reajuste
    const temReajuste = e.percentual > 0;
    if (e.percentual < 0 || e.percentual > LIMITES.percentual) erros.push(`O percentual de reajuste deve ficar entre 0 e ${LIMITES.percentual}.`);
    let dBase = null;
    let dProx = null;
    if (temReajuste) {
        if (!Number.isInteger(e.reajusteMeses) || e.reajusteMeses < 1 || e.reajusteMeses > LIMITES.reajusteMeses) {
            erros.push(`A periodicidade do reajuste deve ficar entre 1 e ${LIMITES.reajusteMeses} meses.`);
        }
        dBase = aData(e.dataBase);
        if (!dBase) erros.push('Informe a data-base (data do contrato).');
        dProx = aData(e.proximoReajuste);
        if (!dProx && dBase && Number.isInteger(e.reajusteMeses)) dProx = somaMeses(dBase, e.reajusteMeses);
        if (!dProx) erros.push('Informe a data do próximo reajuste.');
        if (dBase && dProx && dProx < dBase) erros.push('O próximo reajuste não pode ser anterior à data-base.');
    }

    if (erros.length) return { ok: false, erros };

    // --- vencimentos
    const empurrarValido = e.empurrarFimDeSemana && emDias && passo === 7;
    let empurrados = 0;
    const vencimentos = [];
    for (let k = 1; k <= e.qtdParcelas; k++) {
        let v = emDias ? somaDias(dPrimeira, (k - 1) * passo) : somaMeses(dPrimeira, (k - 1) * passo);
        if (empurrarValido) {
            const s = v.getUTCDay();
            if (s === 6) { v = somaDias(v, 2); empurrados++; }
            else if (s === 0) { v = somaDias(v, 1); empurrados++; }
        }
        vencimentos.push(v);
    }

    // --- quantos ciclos de reajuste cada parcela já sofreu
    const fator1 = 1 + e.percentual / 100;
    const ciclos = vencimentos.map((v) => {
        if (!temReajuste || v < dProx) return 0;
        return 1 + Math.floor(mesesCompletos(dProx, v) / e.reajusteMeses);
    });
    const fatores = ciclos.map((m) => Math.pow(fator1, m));

    // --- base: digitada, ou deduzida do total informado
    let base;
    if (e.modoValor === 'total') {
        const soma = fatores.reduce((a, f) => a + f, 0);
        base = arredondar(e.valorTotal / soma);
    } else {
        base = arredondar(e.valorBase);
    }
    if (base <= 0) return { ok: false, erros: ['O valor informado é pequeno demais para esta quantidade de parcelas.'] };

    // --- valores
    const valores = fatores.map((f) => arredondar(base * f));
    if (e.modoValor === 'total') {
        const soma = arredondar(valores.reduce((a, v) => a + v, 0));
        const sobra = arredondar(e.valorTotal - soma);
        if (sobra !== 0) valores[valores.length - 1] = arredondar(valores[valores.length - 1] + sobra);
    }

    const parcelas = vencimentos.map((v, i) => ({
        numero: i + 1,
        vencimento: paraISO(v),
        vencimentoBR: paraBR(v),
        diaSemana: ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'][v.getUTCDay()],
        reajustes: ciclos[i],
        valor: valores[i],
        mudou: i > 0 && ciclos[i] !== ciclos[i - 1],
        descricao: `${String(i + 1).padStart(2, '0')}/${String(e.qtdParcelas).padStart(2, '0')} - ${e.descricao}`,
    }));

    const total = arredondar(valores.reduce((a, v) => a + v, 0));

    // --- linha do tempo do reajuste (mostra o "reajuste silencioso" antes da 1ª parcela)
    const linhaTempo = [];
    if (temReajuste) {
        const ultimo = vencimentos[vencimentos.length - 1];
        linhaTempo.push({ tipo: 'base', data: paraISO(dBase), dataBR: paraBR(dBase), ordem: 0, valor: base, antesDaPrimeira: false });
        for (let n = 0; n < 240; n++) {
            const marco = somaMeses(dProx, n * e.reajusteMeses);
            if (marco > ultimo) break;
            linhaTempo.push({
                tipo: 'reajuste',
                ordem: n + 1,
                data: paraISO(marco),
                dataBR: paraBR(marco),
                valor: arredondar(base * Math.pow(fator1, n + 1)),
                antesDaPrimeira: marco < vencimentos[0],
            });
        }
    }

    // --- avisos (não impedem gravar; só explicam)
    const avisos = [];
    if (ciclos[0] > 0) {
        avisos.push(`A 1ª parcela já chega reajustada: ${ciclos[0]} ciclo(s) de reajuste ocorreram antes dela. Base ${moedaBR(base)} → 1ª parcela ${moedaBR(valores[0])}.`);
    }
    if (ciclos.some((m, i) => i > 0 && m - ciclos[i - 1] > 1)) {
        avisos.push('O reajuste é mais frequente que as parcelas: cada parcela acumula mais de um reajuste de uma vez.');
    }
    if (empurrados > 0) {
        avisos.push(`${empurrados} vencimento(s) caíam em sábado ou domingo e foram movidos para a segunda-feira.`);
    }
    if (e.qtdParcelas > LIMITES.avisoParcelas) {
        avisos.push(`São ${e.qtdParcelas} parcelas: confira antes de confirmar.`);
    }
    const hoje = aData(new Date());
    if (vencimentos[0] < hoje) avisos.push('A 1ª parcela vence em data já passada.');

    // --- resumo em uma linha
    const nomePeriodo = descrevePeriodo(emDias, passo);
    const partes = [`${e.qtdParcelas} parcela(s) ${nomePeriodo}`, `de ${paraBR(vencimentos[0])} a ${paraBR(vencimentos[vencimentos.length - 1])}`];
    if (temReajuste) partes.push(`reajuste de ${e.percentual}% a cada ${e.reajusteMeses} mês(es)`);
    partes.push(`total R$ ${moedaBR(total)}`);

    return {
        ok: true,
        erros: [],
        entrada: { ...e, periodoDias: emDias ? passo : null, periodoMeses: emDias ? null : passo, empurrouFimDeSemana: empurrarValido },
        base,
        total,
        parcelas,
        linhaTempo,
        avisos,
        resumo: partes.join(' · '),
        rotuloPeriodo: nomePeriodo,
    };
}

function descrevePeriodo(emDias, passo) {
    if (emDias) {
        if (passo === 7) return 'semanais';
        if (passo === 14) return 'a cada 14 dias';
        if (passo === 15) return 'quinzenais';
        return `a cada ${passo} dias`;
    }
    const nomes = { 1: 'mensais', 2: 'bimestrais', 3: 'trimestrais', 4: 'quadrimestrais', 6: 'semestrais', 12: 'anuais' };
    return nomes[passo] || `a cada ${passo} meses`;
}

/**
 * Linha abreviada de rastro, gravada em Observações de TODAS as parcelas do lote.
 * Ex.: Lote_59260 / Parc_03_de_12 / Dt_1ª_10/06/2027 / Per_1m / Vlr_base_1.000,00 /
 *      Reaj_7%_cada_6m / Dt_base_03/12/2026 / Prox_reaj_01/01/2027 / Ciclos_antes_1ª_1 / Emp_8 / CC_8
 */
export function linhaRastro(calc, { lote, numero, empresa, centroCusto }) {
    const e = calc.entrada;
    const p = [];
    p.push(`Lote_${lote}`);
    p.push(`Parc_${String(numero).padStart(2, '0')}_de_${String(e.qtdParcelas).padStart(2, '0')}`);
    p.push(`Dt_1ª_${paraBR(aData(calc.parcelas[0].vencimento))}`);
    p.push(`Per_${e.periodoDias ? `${e.periodoDias}d` : `${e.periodoMeses}m`}`);
    p.push(`Vlr_base_${moedaBR(calc.base)}`);
    if (e.percentual > 0) {
        p.push(`Reaj_${String(e.percentual).replace('.', ',')}%_cada_${e.reajusteMeses}m`);
        p.push(`Dt_base_${paraBR(aData(e.dataBase))}`);
        p.push(`Prox_reaj_${paraBR(aData(e.proximoReajuste || calc.linhaTempo[1]?.data))}`);
        if (calc.parcelas[0].reajustes > 0) p.push(`Ciclos_antes_1ª_${calc.parcelas[0].reajustes}`);
    } else {
        p.push('Reaj_nenhum');
    }
    if (e.empurrouFimDeSemana) p.push('FimDeSemana_p/_segunda');
    if (e.modoValor === 'total') p.push(`Pelo_total_${moedaBR(calc.total)}`);
    p.push(`Emp_${empresa}`);
    p.push(`CC_${centroCusto}`);
    return p.join(' / ');
}

// V.2612031500
