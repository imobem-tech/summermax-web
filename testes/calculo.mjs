// ============================================================
// TESTES DO NÚCLEO DE GERAÇÃO DE PARCELAS — V.2612031500
// Confere os exemplos aprovados em 03/12/2026 (A a J).
// Rodar:  node testes/calculo.mjs
// Não toca no banco.
// ============================================================

import { calcularParcelas, linhaRastro } from '../shared/contas-parcelas.js';
let falhas = 0;
const ok = (nome, cond, extra='') => { console.log((cond?'  OK  ':'FALHA ')+nome+(cond?'':'  >> '+extra)); if(!cond) falhas++; };
const base = { codigoCliente: 4253, empresa: 8, descricao: 'Teste' };

// A — 12 mensais, 0,5% a cada 1 mes, contrato 03/12/2026, 1a 15/12/2026
let r = calcularParcelas({ ...base, valorBase: '1000,00', qtdParcelas: 12, dataPrimeira: '2026-12-15',
  periodoUnidade:'meses', periodoPasso:1, percentual:'0,5', reajusteMeses:1, dataBase:'2026-12-03', proximoReajuste:'2027-01-03' });
ok('A ok', r.ok, JSON.stringify(r.erros));
ok('A p1 = 1000,00', r.parcelas[0].valor === 1000, r.parcelas[0].valor);
ok('A p2 = 1005,00', r.parcelas[1].valor === 1005, r.parcelas[1].valor);
ok('A p3 = 1010,03', r.parcelas[2].valor === 1010.03, r.parcelas[2].valor);
ok('A p12 = 1056,40', r.parcelas[11].valor === 1056.4, r.parcelas[11].valor);

// B — 12 mensais, 7% a cada 6m, 1a 10/12/2026, prox 03/06/2027
r = calcularParcelas({ ...base, valorBase: 1000, qtdParcelas: 12, dataPrimeira: '2026-12-10',
  periodoUnidade:'meses', periodoPasso:1, percentual:7, reajusteMeses:6, dataBase:'2026-12-03', proximoReajuste:'2027-06-03' });
ok('B p1..p6 = 1000', r.parcelas.slice(0,6).every(p=>p.valor===1000));
ok('B p7..p12 = 1070', r.parcelas.slice(6).every(p=>p.valor===1070));

// C — 1a 10/06/2027, prox reajuste 01/01/2027 (antes da 1a parcela)
r = calcularParcelas({ ...base, valorBase: 1000, qtdParcelas: 12, dataPrimeira: '2027-06-10',
  periodoUnidade:'meses', periodoPasso:1, percentual:7, reajusteMeses:6, dataBase:'2026-12-03', proximoReajuste:'2027-01-01' });
ok('C p1 = 1070,00', r.parcelas[0].valor === 1070, r.parcelas[0].valor);
ok('C p2 = 1144,90', r.parcelas[1].valor === 1144.9, r.parcelas[1].valor);
ok('C p8 = 1225,04', r.parcelas[7].valor === 1225.04, r.parcelas[7].valor);
ok('C total = 14064,60', r.total === 14064.6, r.total);
ok('C avisa 1a reajustada', r.avisos.some(a=>a.includes('1ª parcela já chega reajustada')), JSON.stringify(r.avisos));
ok('C linha do tempo marca antes da 1a', r.linhaTempo.filter(l=>l.antesDaPrimeira).length === 1);

// D — 8 semanais, 500, 7% mensal, prox 03/01/2027
r = calcularParcelas({ ...base, valorBase: 500, qtdParcelas: 8, dataPrimeira: '2026-12-15',
  periodoUnidade:'dias', periodoPasso:7, percentual:7, reajusteMeses:1, dataBase:'2026-12-03', proximoReajuste:'2027-01-03' });
ok('D p1..p3 = 500', r.parcelas.slice(0,3).every(p=>p.valor===500));
ok('D p8 (02/02) = 535', r.parcelas[7].valor===535 && r.parcelas[7].vencimentoBR==='02/02/2027', r.parcelas[7].vencimentoBR+' '+r.parcelas[7].valor);
ok('D total 4175', r.total === 4175, r.total);

// E — 8 trimestrais, 3% bimestral, prox 03/02/2027
r = calcularParcelas({ ...base, valorBase: 1000, qtdParcelas: 8, dataPrimeira: '2026-12-10',
  periodoUnidade:'meses', periodoPasso:3, percentual:3, reajusteMeses:2, dataBase:'2026-12-03', proximoReajuste:'2027-02-03' });
ok('E valores', JSON.stringify(r.parcelas.map(p=>p.valor)) === JSON.stringify([1000,1030,1092.73,1125.51,1194.05,1229.87,1304.77,1343.92]), JSON.stringify(r.parcelas.map(p=>p.valor)));
ok('E avisa acumulo', r.avisos.some(a=>a.includes('mais frequente')));

// G — fim de mes: 31/01 -> 28/02 -> 31/03 (ancora na 1a)
r = calcularParcelas({ ...base, valorBase: 300, qtdParcelas: 6, dataPrimeira: '2027-01-31', periodoUnidade:'meses', periodoPasso:1, percentual:0 });
ok('G datas', r.parcelas.map(p=>p.vencimentoBR).join(' ') === '31/01/2027 28/02/2027 31/03/2027 30/04/2027 31/05/2027 30/06/2027', r.parcelas.map(p=>p.vencimentoBR).join(' '));

// H — pelo TOTAL: 12.000 em 12 mensais 7%/6m
r = calcularParcelas({ ...base, modoValor:'total', valorTotal: 12000, qtdParcelas: 12, dataPrimeira: '2026-12-10',
  periodoUnidade:'meses', periodoPasso:1, percentual:7, reajusteMeses:6, dataBase:'2026-12-03', proximoReajuste:'2027-06-03' });
ok('H base 966,18', r.base === 966.18, r.base);
ok('H total exato 12000', r.total === 12000, r.total);
ok('H ultima ajustada 1033,87', r.parcelas[11].valor === 1033.87, r.parcelas[11].valor);

// I — semanal comecando sabado, com empurrao
r = calcularParcelas({ ...base, valorBase: 500, qtdParcelas: 6, dataPrimeira: '2027-01-02', periodoUnidade:'dias', periodoPasso:7, empurrarFimDeSemana:true, percentual:0 });
ok('I todas segunda', r.parcelas.every(p=>p.diaSemana==='seg'), r.parcelas.map(p=>p.diaSemana).join(','));
ok('I avisa empurrao', r.avisos.some(a=>a.includes('movidos para a segunda')));

// J — empurrao NAO vale fora do semanal
r = calcularParcelas({ ...base, valorBase: 300, qtdParcelas: 6, dataPrimeira: '2026-12-31', periodoUnidade:'dias', periodoPasso:15, empurrarFimDeSemana:true, percentual:0 });
ok('J quinzenal nao empurra', r.parcelas[2].vencimentoBR==='30/01/2027' && r.parcelas[3].vencimentoBR==='14/02/2027', r.parcelas.map(p=>p.vencimentoBR).join(' '));

// validacoes
ok('sem descricao recusa', calcularParcelas({ ...base, descricao:'', valorBase:100, qtdParcelas:2, dataPrimeira:'2027-01-10' }).ok === false);
// limite subiu de 120 para 360 parcelas (30 anos) em 08/12/2026 — ver LIMITES em shared/contas-parcelas.js
ok('360 parcelas aceita', calcularParcelas({ ...base, valorBase:100, qtdParcelas:360, dataPrimeira:'2027-01-10' }).ok === true);
ok('361 parcelas recusa', calcularParcelas({ ...base, valorBase:100, qtdParcelas:361, dataPrimeira:'2027-01-10' }).ok === false);
ok('valor zero recusa', calcularParcelas({ ...base, valorBase:0, qtdParcelas:2, dataPrimeira:'2027-01-10' }).ok === false);
ok('data invalida recusa', calcularParcelas({ ...base, valorBase:100, qtdParcelas:2, dataPrimeira:'2027-02-31' }).ok === false);
ok('reajuste sem data-base recusa', calcularParcelas({ ...base, valorBase:100, qtdParcelas:2, dataPrimeira:'2027-01-10', percentual:5, dataBase:'', proximoReajuste:'' }).ok === false);

// valores em formatos variados
ok('aceita "1.000,00"', calcularParcelas({ ...base, valorBase:'1.000,00', qtdParcelas:1, dataPrimeira:'2027-01-10' }).base === 1000);
ok('aceita "1000.50"', calcularParcelas({ ...base, valorBase:'1000.50', qtdParcelas:1, dataPrimeira:'2027-01-10' }).base === 1000.5);
ok('aceita 1500.75 numero', calcularParcelas({ ...base, valorBase:1500.75, qtdParcelas:1, dataPrimeira:'2027-01-10' }).base === 1500.75);

// rastro
r = calcularParcelas({ ...base, valorBase: 1000, qtdParcelas: 12, dataPrimeira: '2027-06-10',
  periodoUnidade:'meses', periodoPasso:1, percentual:7, reajusteMeses:6, dataBase:'2026-12-03', proximoReajuste:'2027-01-01', observacao:'teste' });
const rastro = linhaRastro(r, { lote: 59260, numero: 3, empresa: 8, centroCusto: '8' });
console.log('\nrastro: ' + rastro);
ok('rastro tem lote/parcela/ciclos', rastro.includes('Lote_59260') && rastro.includes('Parc_03_de_12') && rastro.includes('Ciclos_antes_1ª_1') && rastro.includes('CC_8'));
console.log('\nresumo: ' + r.resumo);
console.log(falhas ? `\n>>> ${falhas} FALHA(S)` : '\n>>> TODOS OS TESTES PASSARAM');
process.exit(falhas?1:0);

// V.2612031500
