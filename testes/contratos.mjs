// ============================================================
// TESTES DO NÚCLEO DE CONTRATOS — V.2612090621
// node testes/contratos.mjs   (sem banco, sem servidor)
//
// Os casos saem do contrato real ZATH 01 da ALLMAX e da orientação do
// contador: 1/60 do valor do contrato por mês, prazo contado do início
// do grupo, emissão só a partir de 01/01/2027.
// ============================================================

import {
    gerarCompetencias, prazoEfetivo, validarContrato, percentualDaCota,
    distanciaEmMeses, competenciaBR, aData, arredondar, aplicarBase,
} from '../shared/contratos-core.js';

let passou = 0, falhou = 0;
const ok = (nome, cond, extra = '') => {
    if (cond) { passou++; console.log(`  ✅ ${nome}`); }
    else { falhou++; console.log(`  ❌ ${nome}${extra ? ` — ${extra}` : ''}`); }
};
const titulo = (t) => console.log(`\n${t}`);

// ------------------------------------------------------------
titulo('Datas e distâncias');

ok('distância jun/2025 → jan/2027 = 19 meses',
    distanciaEmMeses(aData('2025-06-01'), aData('2027-01-01')) === 19);
ok('distância no mesmo mês = 0',
    distanciaEmMeses(aData('2026-03-31'), aData('2026-03-01')) === 0);
ok('competência formatada em pt-BR', competenciaBR('2027-01-01') === 'jan/2027');

// ------------------------------------------------------------
titulo('Prazo efetivo (quem entra depois dilui em menos meses)');

const p1 = prazoEfetivo({ prazoMeses: 60, dataInicioFruicao: '2025-06-01', dataAssinatura: '2025-06-10' });
ok('cotista do 1º mês tem os 60 meses', p1.meses === 60 && p1.consumidos === 0);

const p2 = prazoEfetivo({ prazoMeses: 60, dataInicioFruicao: '2025-06-01', dataAssinatura: '2027-12-15' });
ok('cotista que entra 30 meses depois dilui em 30', p2.meses === 30 && p2.consumidos === 30, `veio ${p2.meses}/${p2.consumidos}`);

const p3 = prazoEfetivo({ prazoMeses: 60, dataInicioFruicao: '2019-01-01', dataAssinatura: '2026-12-08' });
ok('prazo já esgotado é recusado com explicação', p3.meses === null && /esgotou/.test(p3.motivo));

const p4 = prazoEfetivo({ prazoMeses: 60, dataAssinatura: '2026-12-08' });
ok('sem início de fruição, prazo cheio', p4.meses === 60);

// ------------------------------------------------------------
titulo('Cessão de uso da cota — 1/60 (contrato ZATH 01)');

const cessao = gerarCompetencias({
    regraCompetencia: 'FRACAO_PRAZO',
    naturezaCodigo: 'CESSAO_USO_COTA',
    valorTotal: 227888.14,          // base com os juros de 7% semestrais
    qtdCompetencias: 60,
    inicioCompetencia: '2027-01-01',
});

ok('gerou 60 competências', cessao.ok && cessao.competencias.length === 60);
ok('1/60 = R$ 3.798,14', cessao.competencias[0].valor === 3798.14, `veio ${cessao.competencias[0].valor}`);
ok('a soma fecha exatamente o contrato', cessao.total === 227888.14, `veio ${cessao.total}`);
ok('primeira competência é jan/2027', cessao.competencias[0].competencia === '2027-01-01');
ok('última competência é dez/2031', cessao.competencias[59].competencia === '2031-12-01');
ok('toda competência cai no dia 1º', cessao.competencias.every((c) => c.competencia.endsWith('-01')));
ok('nenhuma dispensada (começa no corte)', cessao.competencias.every((c) => c.situacao === 'PENDENTE'));

// ------------------------------------------------------------
titulo('Corte de 01/01/2027 — o que é anterior nasce dispensado');

const retro = gerarCompetencias({
    regraCompetencia: 'FRACAO_PRAZO',
    naturezaCodigo: 'CESSAO_USO_COTA',
    valorTotal: 227888.14,
    qtdCompetencias: 60,
    inicioCompetencia: '2025-06-01',   // grupo começou antes da obrigação
});

const dispensadas = retro.competencias.filter((c) => c.situacao === 'DISPENSADA');
ok('as 19 competências de 2025/2026 nascem dispensadas', dispensadas.length === 19, `veio ${dispensadas.length}`);
ok('as 41 restantes ficam pendentes', retro.aEmitir === 41, `veio ${retro.aEmitir}`);
ok('a dispensa diz por quê', /anterior a 01\/01\/2027/.test(dispensadas[0].motivo || ''));
ok('o total continua sendo o contrato inteiro', retro.total === 227888.14, `veio ${retro.total}`);

// ------------------------------------------------------------
titulo('Sobra de centavos vai para a última competência');

const quebrado = gerarCompetencias({
    regraCompetencia: 'FRACAO_PRAZO',
    naturezaCodigo: 'CESSAO_USO_COTA',
    valorTotal: 100,
    qtdCompetencias: 3,
    inicioCompetencia: '2027-01-01',
});
ok('100 ÷ 3 = 33,33 nas duas primeiras',
    quebrado.competencias[0].valor === 33.33 && quebrado.competencias[1].valor === 33.33);
ok('a última recebe 33,34', quebrado.competencias[2].valor === 33.34, `veio ${quebrado.competencias[2].valor}`);
ok('a soma fecha os 100', quebrado.total === 100);
ok('o ajuste é anunciado', quebrado.avisos.some((a) => /não fecha redonda/.test(a)));

// ------------------------------------------------------------
titulo('Administração mensal (serviço com ISS, item 17.12)');

const admin = gerarCompetencias({
    regraCompetencia: 'MENSAL',
    naturezaCodigo: 'ADMIN_COTA',
    valorMensal: 540.44,
    inicioCompetencia: '2027-01-01',
    fimCompetencia: '2027-12-01',
});
ok('12 competências de jan a dez/2027', admin.ok && admin.competencias.length === 12);
ok('todas valem 540,44', admin.competencias.every((c) => c.valor === 540.44));
ok('total do ano = 6.485,28', admin.total === 6485.28, `veio ${admin.total}`);
ok('sem corte: administração já é devida hoje', admin.competencias.every((c) => c.situacao === 'PENDENTE'));

const indeterminado = gerarCompetencias({
    regraCompetencia: 'MENSAL',
    naturezaCodigo: 'GUARDA_EMBARCACAO',
    valorMensal: 946,
    inicioCompetencia: '2027-01-01',
}, { horizonteMeses: 12 });
ok('prazo indeterminado projeta o horizonte pedido', indeterminado.competencias.length === 12);
ok('e avisa que é projeção', indeterminado.avisos.some((a) => /indeterminado/.test(a)));

// ------------------------------------------------------------
titulo('Negócios que não têm calendário mensal');

const lote = gerarCompetencias({ regraCompetencia: 'NA_ESCRITURA', naturezaCodigo: 'VENDA_LOTE' });
ok('venda de lote não gera competência mensal', lote.ok && lote.semCalendario && lote.competencias.length === 0);
ok('e explica por quê', /Documento único/.test(lote.resumo));

const bar = gerarCompetencias({ regraCompetencia: 'NA_ENTREGA', naturezaCodigo: 'BAR_CONSUMO' });
ok('bar emite no ato', bar.ok && bar.semCalendario);

// ------------------------------------------------------------
titulo('Validação do contrato');

const bom = validarContrato({
    idEmpresa: 1, codigoCliente: 4253, dataAssinatura: '2026-12-08',
    prazoMeses: 60, valorTotal: 209000, qtdTnu: 1, tnuTotal: 16,
    dataInicioFruicao: '2025-06-01',
});
ok('contrato completo passa', bom.ok, bom.erros.join('; '));

ok('sem empresa recusa', validarContrato({ codigoCliente: 1, dataAssinatura: '2026-12-08' }).ok === false);
ok('sem cliente recusa', validarContrato({ idEmpresa: 1, dataAssinatura: '2026-12-08' }).ok === false);
ok('sem data de assinatura recusa', validarContrato({ idEmpresa: 1, codigoCliente: 1 }).ok === false);

const tnuDemais = validarContrato({
    idEmpresa: 1, codigoCliente: 1, dataAssinatura: '2026-12-08', qtdTnu: 20, tnuTotal: 16,
});
ok('20 TNU de 16 recusa', tnuDemais.ok === false && /só tem 16/.test(tnuDemais.erros.join(' ')));

const fruicaoDepois = validarContrato({
    idEmpresa: 1, codigoCliente: 1, dataAssinatura: '2025-01-01', dataInicioFruicao: '2026-01-01',
});
ok('fruição posterior à assinatura recusa', fruicaoDepois.ok === false);

// ------------------------------------------------------------
titulo('Base reduzida à comissão (os 20% da ALLMAX)');

const integral = aplicarBase(1000, { baseCalculo: 'INTEGRAL' });
ok('base integral tributa tudo', integral.tributavel === 1000 && integral.bruto === 1000);

const vinte = aplicarBase(1000, { baseCalculo: 'COMISSAO', percentualComissao: 20 });
ok('base comissão tributa 20%', vinte.tributavel === 200, `veio ${vinte.tributavel}`);
ok('e guarda o bruto ao lado', vinte.bruto === 1000);
ok('e diz qual base usou', vinte.base === 'COMISSAO' && vinte.percentual === 20);

const semPerc = aplicarBase(1000, { baseCalculo: 'COMISSAO' });
ok('comissão sem percentual cai para o valor cheio', semPerc.tributavel === 1000 && semPerc.base === 'INTEGRAL');
ok('e avisa que caiu', /inválido/.test(semPerc.erro || ''));

const percRuim = aplicarBase(1000, { baseCalculo: 'COMISSAO', percentualComissao: 150 });
ok('percentual acima de 100 cai para o valor cheio', percRuim.tributavel === 1000);

const horaMotor = gerarCompetencias({
    regraCompetencia: 'MENSAL',
    naturezaCodigo: 'HORA_MOTOR',
    valorMensal: 540.44,
    baseCalculo: 'COMISSAO',
    percentualComissao: 20,
    inicioCompetencia: '2027-01-01',
    fimCompetencia: '2027-12-01',
});
ok('hora/motor: 12 competências', horaMotor.ok && horaMotor.competencias.length === 12);
ok('tributa R$ 108,09 por mês (20% de 540,44)', horaMotor.competencias[0].valor === 108.09, `veio ${horaMotor.competencias[0].valor}`);
ok('mas registra o bruto de R$ 540,44', horaMotor.competencias[0].valorBruto === 540.44);
ok('total tributável do ano = 1.297,08', horaMotor.total === 1297.08, `veio ${horaMotor.total}`);
ok('total movimentado do ano = 6.485,28', horaMotor.totalBruto === 6485.28, `veio ${horaMotor.totalBruto}`);
ok('avisa que a base reduzida tem condições',
    horaMotor.avisos.some((a) => /mandato escrito/.test(a)));

// A cessão de cota NÃO é comissão: continua integral
ok('cessão de cota segue com base integral', cessao.baseCalculo === 'INTEGRAL');

// ------------------------------------------------------------
titulo('Percentual da cota');

ok('1 TNU de 16 = 6,25%', percentualDaCota(1, 16) === 6.25);
ok('4 TNU de 16 = 25%', percentualDaCota(4, 16) === 25);
ok('16 de 16 = 100%', percentualDaCota(16, 16) === 100);
ok('sem dados devolve null', percentualDaCota(null, 16) === null);

// ------------------------------------------------------------
titulo('Erros não passam calados');

const semValor = gerarCompetencias({
    regraCompetencia: 'FRACAO_PRAZO', naturezaCodigo: 'CESSAO_USO_COTA',
    qtdCompetencias: 60, inicioCompetencia: '2027-01-01',
});
ok('fração sem valor total recusa', semValor.ok === false && semValor.erros.length > 0);

const semInicio = gerarCompetencias({
    regraCompetencia: 'MENSAL', naturezaCodigo: 'ADMIN_COTA', valorMensal: 500,
});
ok('mensal sem mês inicial recusa', semInicio.ok === false);

const regraDoida = gerarCompetencias({ regraCompetencia: 'XPTO', naturezaCodigo: 'X' });
ok('regra desconhecida recusa', regraDoida.ok === false);

// ------------------------------------------------------------
console.log(`\n${'='.repeat(50)}`);
console.log(`${passou} passaram · ${falhou} falharam`);
console.log('='.repeat(50));
process.exit(falhou ? 1 : 0);

// V.2612090621
