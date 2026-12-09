// ============================================================
// CONTRATOS E COMPETÊNCIAS FISCAIS — NÚCLEO DE CÁLCULO — V.2612090621
//
// Só contas: sem banco, sem Express — como shared/contas-parcelas.js.
// A prévia da tela e o que é gravado passam pela MESMA função.
//
// A ideia central: a nota fiscal NÃO nasce do recebimento. Nasce do contrato.
// Este módulo transforma um contrato em um calendário de competências — os
// meses em que há fato gerador — independentemente de o cliente pagar ou não.
//
// Regras (decididas com o Diniz em 08/12/2026, a partir do contrato ZATH 01
// e da orientação do contador da ALLMAX):
//  - FRACAO_PRAZO: valor total ÷ prazo, uma competência por mês (1/60)
//  - MENSAL: valor fixo por mês enquanto o contrato vive
//  - a competência é SEMPRE o dia 1º do mês (é o dCompet da DPS)
//  - o divisor conta do INÍCIO DA FRUIÇÃO, não da assinatura: quem entra no
//    30º mês do grupo dilui em 30 meses, não em 60
//  - competência anterior à data de corte nasce DISPENSADA, com o motivo escrito
//  - base COMISSAO: tributa só a remuneração do mandatário (os 20% da ALLMAX),
//    mas guarda o BRUTO ao lado — se a fiscalização não aceitar o mandato, o
//    número cheio está lá e nada precisa ser refeito
// ============================================================

import { arredondar, moedaBR, aData, paraISO, paraBR } from './contas-parcelas.js';

export { arredondar, moedaBR, aData, paraISO, paraBR };

export const LIMITES_CONTRATO = {
    prazoMeses: 480,          // 40 anos: cobre os lotes da IMOBEM (240 parcelas) com folga
    competencias: 480,
    valor: 99999999.99,
    numero: 40,
    descricao: 200,
    observacao: 2000,
    tnuTotal: 100,
};

// A partir de quando o grupo passa a emitir. Antes disso a competência é
// registrada (para a conta fechar) mas nasce DISPENSADA.
export const CORTE_EMISSAO = {
    CESSAO_USO_COTA: '2027-01-01',   // tabela nacional de locação de bem móvel
    VENDA_LOTE:      '2027-03-01',   // NF-e ABI modelo 77
};

// ---------- datas

const primeiroDoMes = (dt) => new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth(), 1));

function somaMesesUTC(dt, n) {
    return new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + n, dt.getUTCDate()));
}

/** Meses de diferença contando só ano/mês (01/06 → 01/08 = 2, mesmo dia 1 vs 31) */
export function distanciaEmMeses(de, ate) {
    return (ate.getUTCFullYear() - de.getUTCFullYear()) * 12 + (ate.getUTCMonth() - de.getUTCMonth());
}

export const competenciaBR = (iso) => {
    const d = aData(iso);
    if (!d) return '';
    const m = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
    return `${m[d.getUTCMonth()]}/${d.getUTCFullYear()}`;
};

// ---------- prazo efetivo

/**
 * Quantos meses sobram do prazo do GRUPO para quem entra depois do início.
 *
 * Na ALLMAX as 16 cotas de uma embarcação terminam juntas: o prazo de 60 meses
 * conta da primeira cota vendida daquele barco. Quem assina no 30º mês dilui o
 * contrato em 30 meses, não em 60 — senão a tributação se arrastaria para
 * depois de o bem já ter voltado para o condomínio dos cotistas.
 *
 * Devolve { meses, consumidos, motivo }. meses = null quando não dá para dizer.
 */
export function prazoEfetivo({ prazoMeses, dataInicioFruicao, dataAssinatura }) {
    const prazo = Number(prazoMeses);
    if (!Number.isInteger(prazo) || prazo < 1) return { meses: null, consumidos: 0, motivo: 'Prazo não informado.' };

    const dAss = aData(dataAssinatura);
    const dIni = aData(dataInicioFruicao);

    // Sem início de fruição, o prazo conta da própria assinatura: prazo cheio.
    if (!dIni || !dAss) {
        return { meses: prazo, consumidos: 0, motivo: 'Prazo cheio, contado da assinatura.' };
    }

    const consumidos = Math.max(0, distanciaEmMeses(primeiroDoMes(dIni), primeiroDoMes(dAss)));
    if (consumidos === 0) {
        return { meses: prazo, consumidos: 0, motivo: 'Contrato do início do grupo: prazo cheio.' };
    }
    const restantes = prazo - consumidos;
    if (restantes < 1) {
        return {
            meses: null, consumidos,
            motivo: `O prazo de ${prazo} meses começou em ${paraBR(dIni)} e já se esgotou antes da assinatura (${paraBR(dAss)}). Confira a data de início da fruição.`,
        };
    }
    return {
        meses: restantes, consumidos,
        motivo: `O grupo começou em ${paraBR(dIni)}: ${consumidos} de ${prazo} meses já corridos, restam ${restantes}.`,
    };
}

// ---------- geração das competências

/**
 * Transforma um item de contrato no seu calendário de competências.
 *
 * item = {
 *   regraCompetencia: 'FRACAO_PRAZO' | 'MENSAL' | 'POR_PARCELA' | 'NA_ESCRITURA' | 'NA_ENTREGA',
 *   naturezaCodigo, descricao,
 *   valorTotal, valorMensal, qtdCompetencias,
 *   inicioCompetencia, fimCompetencia,
 * }
 *
 * Devolve { ok, erros, competencias[], total, resumo, avisos[] }.
 */
export function gerarCompetencias(item = {}, opcoes = {}) {
    const erros = [];
    const avisos = [];
    const regra = String(item.regraCompetencia || '').toUpperCase();
    const natureza = String(item.naturezaCodigo || '').toUpperCase();

    if (!regra) erros.push('Natureza fiscal sem regra de competência.');

    // Negócios que não geram calendário mensal
    if (regra === 'NA_ESCRITURA' || regra === 'NA_ENTREGA' || regra === 'POR_PARCELA' || regra === 'NAO_SE_APLICA') {
        return {
            ok: true, erros: [], competencias: [], total: 0, avisos,
            semCalendario: true,
            resumo: regra === 'NA_ESCRITURA'
                ? 'Documento único na operação: não há competência mensal.'
                : regra === 'POR_PARCELA'
                    ? 'Cada parcela recebida é um fato gerador: o calendário sai das contas, não do contrato.'
                    : 'Documento no ato: não há competência mensal.',
        };
    }

    const inicio = aData(item.inicioCompetencia);
    if (!inicio) erros.push('Informe o mês inicial da competência.');

    let qtd = Number(item.qtdCompetencias);
    let valorMes = null;
    let totalPrevisto = null;

    if (regra === 'FRACAO_PRAZO') {
        totalPrevisto = Number(item.valorTotal);
        if (!(totalPrevisto > 0)) erros.push('Informe o valor total do contrato.');
        else if (totalPrevisto > LIMITES_CONTRATO.valor) erros.push('Valor total acima do limite aceito.');
        if (!Number.isInteger(qtd) || qtd < 1 || qtd > LIMITES_CONTRATO.competencias) {
            erros.push(`O número de competências deve ficar entre 1 e ${LIMITES_CONTRATO.competencias}.`);
        }
        if (!erros.length) valorMes = arredondar(totalPrevisto / qtd);
    } else if (regra === 'MENSAL') {
        valorMes = Number(item.valorMensal);
        if (!(valorMes > 0)) erros.push('Informe o valor mensal.');
        else if (valorMes > LIMITES_CONTRATO.valor) erros.push('Valor mensal acima do limite aceito.');
        const fim = aData(item.fimCompetencia);
        if (!Number.isInteger(qtd) || qtd < 1) {
            if (fim && inicio) {
                qtd = distanciaEmMeses(primeiroDoMes(inicio), primeiroDoMes(fim)) + 1;
            } else {
                // Contrato por prazo indeterminado (guarda de embarcação): projeta
                // o horizonte pedido, e a tela deixa claro que é projeção.
                qtd = Number(opcoes.horizonteMeses) || 12;
                avisos.push(`Contrato por prazo indeterminado: projetadas ${qtd} competências. Novas competências são criadas mês a mês enquanto o contrato estiver ativo.`);
            }
        }
        if (!Number.isInteger(qtd) || qtd < 1 || qtd > LIMITES_CONTRATO.competencias) {
            erros.push(`O número de competências deve ficar entre 1 e ${LIMITES_CONTRATO.competencias}.`);
        }
    } else {
        erros.push(`Regra de competência desconhecida: ${regra}.`);
    }

    if (erros.length) return { ok: false, erros, competencias: [], avisos };

    // --- data de corte: antes dela a competência existe mas nasce dispensada
    const corteISO = opcoes.corte || CORTE_EMISSAO[natureza] || null;
    const corte = corteISO ? aData(corteISO) : null;

    // Base reduzida à comissão: o valor por mês é o BRUTO movimentado, e o
    // tributável é a fatia do mandatário. Os dois seguem juntos.
    const vBase = aplicarBase(valorMes, item);
    if (vBase.erro) avisos.push(vBase.erro);
    const valorTributavel = vBase.tributavel;

    const base = primeiroDoMes(inicio);
    const competencias = [];
    for (let k = 0; k < qtd; k++) {
        const mes = somaMesesUTC(base, k);
        const antesDoCorte = corte && mes < corte;
        competencias.push({
            numero: k + 1,
            de: qtd,
            competencia: paraISO(mes),
            competenciaBR: competenciaBR(paraISO(mes)),
            valor: valorTributavel,
            valorBruto: vBase.bruto,
            situacao: antesDoCorte ? 'DISPENSADA' : 'PENDENTE',
            motivo: antesDoCorte
                ? `Competência anterior a ${paraBR(corte)}, quando começa a obrigação deste documento.`
                : null,
        });
    }

    // --- sobra de centavos na última (o 1/60 raramente fecha redondo)
    // O alvo é o total TRIBUTÁVEL: em base integral é o próprio contrato; em
    // base comissão, a fatia do mandatário sobre ele.
    if (regra === 'FRACAO_PRAZO') {
        const alvo = aplicarBase(totalPrevisto, item).tributavel;
        const soma = arredondar(competencias.reduce((a, c) => a + c.valor, 0));
        const sobra = arredondar(alvo - soma);
        if (sobra !== 0) {
            const u = competencias[competencias.length - 1];
            u.valor = arredondar(u.valor + sobra);
            u.ajuste = sobra;
            avisos.push(`A divisão não fecha redonda: ${moedaBR(Math.abs(sobra))} de ${sobra > 0 ? 'diferença somada à' : 'diferença retirada da'} última competência.`);
        }
        const somaBruta = arredondar(competencias.reduce((a, c) => a + c.valorBruto, 0));
        const sobraBruta = arredondar(totalPrevisto - somaBruta);
        if (sobraBruta !== 0) {
            const u = competencias[competencias.length - 1];
            u.valorBruto = arredondar(u.valorBruto + sobraBruta);
        }
    }

    const total = arredondar(competencias.reduce((a, c) => a + c.valor, 0));
    const totalBruto = arredondar(competencias.reduce((a, c) => a + c.valorBruto, 0));
    const dispensadas = competencias.filter((c) => c.situacao === 'DISPENSADA');
    if (dispensadas.length) {
        const vd = arredondar(dispensadas.reduce((a, c) => a + c.valor, 0));
        avisos.push(`${dispensadas.length} competência(s) antes de ${paraBR(corte)} — R$ ${moedaBR(vd)} — ficam registradas como dispensadas, sem nota.`);
    }

    if (vBase.base === 'COMISSAO') {
        avisos.push(`Base reduzida à comissão: tributa ${vBase.percentual}% de R$ ${moedaBR(totalBruto)} = R$ ${moedaBR(total)}. Só se sustenta com mandato escrito, nota do fornecedor em nome do cliente e prestação de contas.`);
    }

    const primeira = competencias[0];
    const ultima = competencias[competencias.length - 1];
    const resumo = regra === 'FRACAO_PRAZO'
        ? `${qtd} competência(s) de R$ ${moedaBR(competencias[0].valor)} (1/${qtd} de R$ ${moedaBR(totalPrevisto)}), de ${primeira.competenciaBR} a ${ultima.competenciaBR}`
        : `${qtd} competência(s) de R$ ${moedaBR(competencias[0].valor)}, de ${primeira.competenciaBR} a ${ultima.competenciaBR} · total R$ ${moedaBR(total)}`;

    return {
        ok: true, erros: [], competencias, total, totalBruto, avisos, resumo,
        baseCalculo: vBase.base,
        percentualComissao: vBase.percentual,
        valorMensal: valorTributavel,
        valorMensalBruto: vBase.bruto,
        qtdCompetencias: qtd,
        aEmitir: competencias.length - dispensadas.length,
        semCalendario: false,
    };
}

// ---------- validação do contrato

export function validarContrato(c = {}) {
    const erros = [];

    if (!Number.isInteger(Number(c.idEmpresa)) || Number(c.idEmpresa) <= 0) erros.push('Selecione a empresa do contrato.');
    if (!Number.isInteger(Number(c.codigoCliente)) || Number(c.codigoCliente) <= 0) erros.push('Selecione o cliente.');
    if (!aData(c.dataAssinatura)) erros.push('Informe a data de assinatura.');

    if (c.numero && String(c.numero).length > LIMITES_CONTRATO.numero) {
        erros.push(`O número do contrato passa de ${LIMITES_CONTRATO.numero} caracteres.`);
    }
    if (c.observacao && String(c.observacao).length > LIMITES_CONTRATO.observacao) {
        erros.push(`A observação passa de ${LIMITES_CONTRATO.observacao} caracteres.`);
    }

    const prazo = c.prazoMeses === '' || c.prazoMeses === null || c.prazoMeses === undefined ? null : Number(c.prazoMeses);
    if (prazo !== null && (!Number.isInteger(prazo) || prazo < 1 || prazo > LIMITES_CONTRATO.prazoMeses)) {
        erros.push(`O prazo deve ficar entre 1 e ${LIMITES_CONTRATO.prazoMeses} meses.`);
    }

    const valor = c.valorTotal === '' || c.valorTotal === null || c.valorTotal === undefined ? null : Number(c.valorTotal);
    if (valor !== null && (!(valor > 0) || valor > LIMITES_CONTRATO.valor)) {
        erros.push('Valor total inválido.');
    }

    // TNU: quantas cotas este contrato comprou, de quantas existem
    const tnu = c.qtdTnu === '' || c.qtdTnu === null || c.qtdTnu === undefined ? null : Number(c.qtdTnu);
    const tnuTotal = c.tnuTotal === '' || c.tnuTotal === null || c.tnuTotal === undefined ? null : Number(c.tnuTotal);
    if (tnu !== null && !(tnu > 0)) erros.push('A quantidade de TNU deve ser maior que zero.');
    if (tnuTotal !== null && (!Number.isInteger(tnuTotal) || tnuTotal < 1 || tnuTotal > LIMITES_CONTRATO.tnuTotal)) {
        erros.push(`O total de TNU da embarcação deve ficar entre 1 e ${LIMITES_CONTRATO.tnuTotal}.`);
    }
    if (tnu !== null && tnuTotal !== null && tnu > tnuTotal) {
        erros.push(`Este contrato tem ${tnu} TNU, mas a embarcação só tem ${tnuTotal}.`);
    }

    const dAss = aData(c.dataAssinatura);
    const dIni = aData(c.dataInicioFruicao);
    if (dIni && dAss && dIni > dAss) {
        erros.push('O início da fruição não pode ser posterior à assinatura.');
    }

    return { ok: erros.length === 0, erros };
}

// ---------- base de cálculo reduzida à comissão

/**
 * Converte um valor movimentado no valor TRIBUTÁVEL, conforme a base da natureza.
 *
 * INTEGRAL: tributa tudo.
 * COMISSAO: tributa só a remuneração do mandatário. É o caso da ALLMAX, que
 *   por contrato fica com 20% sobre a administração (hora/motor incluída) e
 *   sobre os orçamentos de conserto. Fundamento: LC 123/2006 art. 3º §1º — na
 *   operação em conta alheia entra na receita bruta o RESULTADO, não o
 *   movimento; e a Súmula 524 do STJ, que no ISS restringe a base à taxa de
 *   agenciamento QUANDO o serviço é de intermediação.
 *
 * O bruto nunca é jogado fora: volta no retorno, para a nota poder descrever a
 * operação inteira e para a conta refazer-se sozinha se o mandato for recusado.
 */
export function aplicarBase(valorBruto, { baseCalculo, percentualComissao } = {}) {
    const bruto = arredondar(valorBruto);
    if (String(baseCalculo || 'INTEGRAL').toUpperCase() !== 'COMISSAO') {
        return { bruto, tributavel: bruto, base: 'INTEGRAL', percentual: null };
    }
    const p = Number(percentualComissao);
    if (!(p > 0) || p > 100) {
        return { bruto, tributavel: bruto, base: 'INTEGRAL', percentual: null, erro: 'Percentual de comissão inválido: tributando o valor cheio.' };
    }
    return { bruto, tributavel: arredondar(bruto * p / 100), base: 'COMISSAO', percentual: p };
}

/** Percentual que o contrato representa da embarcação (1 TNU de 16 = 6,25%) */
export function percentualDaCota(qtdTnu, tnuTotal) {
    const q = Number(qtdTnu);
    const t = Number(tnuTotal);
    if (!(q > 0) || !(t > 0)) return null;
    return arredondar((q / t) * 100);
}

// V.2612090621
