// V.2612090641 — teste de ponta a ponta das rotas /api/contratos
//
// Cria um contrato de cota ALLMAX real (modelo do ZATH 01), confere as
// competências geradas e APAGA tudo que criou. Roda contra o servidor local,
// que aponta para o banco de PRODUÇÃO: por isso a limpeza é por prefixo e
// acontece mesmo quando o teste falha no meio.
import 'dotenv/config';
import pg from 'pg';
import jwt from 'jsonwebtoken';

// Porta vem do .env (PORT) para não ficar presa a um número; TESTE_BASE sobrepõe.
const BASE = process.env.TESTE_BASE || `http://localhost:${process.env.PORT || 3000}`;
const MARCA = 'ZZ TESTE CONTRATO';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

let falhas = 0;
const ok = (c, msg) => { console.log((c ? '  OK   ' : '  FALHA') + '  ' + msg); if (!c) falhas++; };

const u = await pool.query(`SELECT id_usuario, id_grupo, nome, nivel_acesso FROM mae_usuario WHERE nivel_acesso IN ('SUPER_ADMIN','MASTER_GRUPO') AND ativo IS TRUE ORDER BY id_usuario LIMIT 1`);
if (!u.rows.length) { console.log('sem usuario de nivel total para testar'); process.exit(1); }
const usuario = u.rows[0];
console.log('usuario de teste: ' + usuario.nome + ' (#' + usuario.id_usuario + ')');
const token = jwt.sign({ id_usuario: usuario.id_usuario, id_grupo: usuario.id_grupo, nivel_acesso: usuario.nivel_acesso }, process.env.JWT_SECRET, { expiresIn: '10m' });

const req = async (metodo, url, corpo) => {
  const r = await fetch(BASE + url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  let d = {}; try { d = await r.json(); } catch {}
  return { status: r.status, d };
};

async function limpar() {
  const r = await pool.query(`DELETE FROM public.contrato WHERE numero LIKE $1 RETURNING id_contrato`, [MARCA + '%']);
  return r.rowCount;
}

let criado = null;
try {
  await limpar();   // resto de execução anterior que tenha falhado no meio

  console.log('\n--- OPCOES ---');
  const op = await req('GET', '/api/contratos/opcoes');
  ok(op.status === 200, `GET /opcoes -> ${op.status}`);
  ok(op.d.naturezas?.length >= 7, `catalogo tem ${op.d.naturezas?.length} naturezas fiscais`);
  ok(op.d.empresas?.length >= 4, `${op.d.empresas?.length} empresas ativas`);
  ok(op.d.embarcacoes?.length > 0, `${op.d.embarcacoes?.length} embarcacoes`);

  const cessao = op.d.naturezas.find((n) => n.codigo === 'CESSAO_USO_COTA');
  const admin = op.d.naturezas.find((n) => n.codigo === 'ADMIN_COTA');
  ok(cessao && cessao.iss_incide === false, 'cessao de uso de cota NAO tem ISS (SV 31)');
  ok(cessao && cessao.regra_competencia === 'FRACAO_PRAZO', 'cessao usa fracao do prazo (1/60)');
  ok(admin && admin.iss_incide === true && admin.item_lista_servico === '17.12', 'administracao tem ISS no item 17.12');

  const guarda = op.d.naturezas.find((n) => n.codigo === 'GUARDA_EMBARCACAO');
  ok(guarda?.local_incidencia === 'PRESTACAO', 'guarda de embarcacao: ISS onde o barco fica (item 11.01)');
  const bar = op.d.naturezas.find((n) => n.codigo === 'BAR_CONSUMO');
  ok(bar?.exige_inscricao_estadual === true, 'bar marcado como dependente de inscricao estadual');

  const hm = op.d.naturezas.find((n) => n.codigo === 'HORA_MOTOR');
  ok(hm?.base_calculo === 'COMISSAO' && Number(hm.percentual_padrao) === 20, 'hora/motor: base reduzida a 20%');
  ok(/mandato/.test(hm?.requisitos_comissao || ''), 'hora/motor traz os requisitos do mandato por escrito');
  const orc = op.d.naturezas.find((n) => n.codigo === 'ORCAMENTO_SERVICO');
  ok(orc?.base_calculo === 'COMISSAO' && Number(orc.percentual_padrao) === 20, 'orcamento de conserto: base reduzida a 20%');
  ok(/Sumula 524|Súmula 524/.test(orc?.requisitos_comissao || ''), 'orcamento alerta sobre a Sumula 524 (intermediar x executar)');

  const allmax = op.d.empresas.find((e) => e.nome === 'ALLMAX');
  ok(allmax?.end_municipio === 'PORTO NACIONAL', `ALLMAX fica em ${allmax?.end_municipio} (define o ISS do item 17.12)`);
  ok(allmax?.cnpj === '45.703.081/0001-24', 'CNPJ oficial da ALLMAX gravado');

  console.log('\n--- BUSCA DE CLIENTE ---');
  const bc = await req('GET', '/api/contratos/clientes?q=a');
  ok(bc.status === 200 && bc.d.clientes.length === 0, 'busca com 1 letra nao devolve nada');
  const bcNum = await req('GET', '/api/contratos/clientes?q=7');
  ok(bcNum.status === 200 && bcNum.d.clientes.every((c) => c.codigo === 7),
    `busca por 1 digito so traz o codigo exato (${bcNum.d.clientes.length} resultado)`);
  const cli = await pool.query(`SELECT "Codigo", "Cliente_Nome" FROM public."Cliente" WHERE "Cliente_Nome" IS NOT NULL ORDER BY "Codigo" LIMIT 1`);
  const codigoCliente = cli.rows[0].Codigo;
  const bc2 = await req(`GET`, `/api/contratos/clientes?q=${codigoCliente}`);
  ok(bc2.status === 200 && bc2.d.clientes.some((c) => c.codigo === codigoCliente), `busca pelo codigo ${codigoCliente} encontra o cliente`);

  console.log('\n--- PREVIA (nao grava) ---');
  const corpo = {
    idEmpresa: op.d.empresas.find((e) => e.nome === 'ALLMAX')?.id_empresa,
    codigoCliente,
    numero: MARCA + ' 01',
    dataAssinatura: '2026-12-08',
    prazoMeses: 60,
    dataInicioFruicao: '2025-06-01',
    valorTotal: '227.888,14',
    numPb: 573,
    cota: 'ZZ_TESTE',
    qtdTnu: 1,
    tnuTotal: 16,
    status: 'RASCUNHO',
    observacao: 'Contrato de teste automatizado. Deve ser apagado ao fim.',
    itens: [
      { idNatureza: cessao.id_natureza, descricao: 'Cessao de uso de 1 TNU', inicioCompetencia: '2025-06-01' },
      { idNatureza: admin.id_natureza, descricao: 'Administracao mensal', valorMensal: '540,44', percentualRepasse: 40, inicioCompetencia: '2027-01-01', fimCompetencia: '2027-12-01' },
      { idNatureza: hm.id_natureza, descricao: 'Hora/motor administrada', valorMensal: '1.000,00', inicioCompetencia: '2027-01-01', fimCompetencia: '2027-12-01' },
    ],
  };

  const pv = await req('POST', '/api/contratos/previa', corpo);
  ok(pv.status === 200, `POST /previa -> ${pv.status} ${pv.d.mensagem || ''}`);
  ok(pv.d.prazo?.meses === 42 && pv.d.prazo?.consumidos === 18,
    `prazo efetivo: ${pv.d.prazo?.meses} meses (18 ja corridos desde jun/2025)`);
  ok(pv.d.percentualCota === 6.25, `1 TNU de 16 = ${pv.d.percentualCota}%`);

  const iCessao = pv.d.itens?.find((i) => i.natureza.codigo === 'CESSAO_USO_COTA');
  ok(iCessao?.calculo.competencias.length === 42, `cessao gerou ${iCessao?.calculo.competencias.length} competencias (prazo restante, nao 60)`);
  const disp = iCessao?.calculo.competencias.filter((c) => c.situacao === 'DISPENSADA') || [];
  ok(disp.length === 19, `${disp.length} competencias antes de 01/01/2027 nascem dispensadas`);
  ok(iCessao?.calculo.total === 227888.14, `a soma da cessao fecha o contrato: ${iCessao?.calculo.total}`);

  const iAdmin = pv.d.itens?.find((i) => i.natureza.codigo === 'ADMIN_COTA');
  ok(iAdmin?.calculo.competencias.length === 12, `administracao gerou ${iAdmin?.calculo.competencias.length} competencias`);
  ok(iAdmin?.calculo.competencias.every((c) => c.situacao === 'PENDENTE'), 'administracao nao sofre o corte de 2027 (ISS ja e devido hoje)');

  // Hora/motor nao tem calendario: varia com o uso, so existe quando a conta
  // chega. O que o contrato guarda e a REGRA — os 20% — para aplicar depois.
  const iHm = pv.d.itens?.find((i) => i.natureza.codigo === 'HORA_MOTOR');
  ok(iHm?.calculo.semCalendario === true, 'hora/motor nao gera competencia mensal (depende do uso)');
  ok(iHm?.percentualComissao === 20, `o contrato guarda os ${iHm?.percentualComissao}% para quando a parcela vier`);
  ok(/parcela recebida/.test(iHm?.calculo.resumo || ''), 'e explica que o fato gerador vem da conta');

  console.log('\n--- VALIDACOES (devem recusar) ---');
  const semCliente = await req('POST', '/api/contratos/previa', { ...corpo, codigoCliente: null });
  ok(semCliente.status === 400, `sem cliente recusa -> ${semCliente.status}`);
  const semItens = await req('POST', '/api/contratos/previa', { ...corpo, itens: [] });
  ok(semItens.status === 400, `sem itens recusa -> ${semItens.status}`);
  const tnuDemais = await req('POST', '/api/contratos/previa', { ...corpo, qtdTnu: 20 });
  ok(tnuDemais.status === 400, `20 TNU de 16 recusa -> ${tnuDemais.status}`);
  const fruicaoFutura = await req('POST', '/api/contratos/previa', { ...corpo, dataInicioFruicao: '2030-01-01' });
  ok(fruicaoFutura.status === 400, `fruicao posterior a assinatura recusa -> ${fruicaoFutura.status}`);

  console.log('\n--- GRAVACAO ---');
  const gr = await req('POST', '/api/contratos', corpo);
  ok(gr.status === 200 && gr.d.idContrato > 0, `POST /api/contratos -> ${gr.status}, contrato ${gr.d.idContrato}`);
  criado = gr.d.idContrato;
  ok(gr.d.qtdCompetencias === 54, `gravou ${gr.d.qtdCompetencias} competencias (42 cessao + 12 admin; hora/motor nao gera)`);

  const conf = await pool.query(`SELECT COUNT(*)::int n, SUM(valor)::numeric(14,2) t FROM public.fiscal_competencia WHERE id_contrato = $1`, [criado]);
  ok(conf.rows[0].n === 54, `no banco: ${conf.rows[0].n} competencias`);
  ok(Number(conf.rows[0].t) === 234373.42, `no banco, TRIBUTAVEL: R$ ${conf.rows[0].t}`);

  const dia1 = await pool.query(`SELECT COUNT(*)::int n FROM public.fiscal_competencia WHERE id_contrato = $1 AND EXTRACT(DAY FROM competencia) <> 1`, [criado]);
  ok(dia1.rows[0].n === 0, 'toda competencia esta no dia 1o do mes');

  console.log('\n--- DUPLICIDADE ---');
  const dup = await req('POST', '/api/contratos', corpo);
  ok(dup.status === 409, `mesma cota da mesma embarcacao recusada -> ${dup.status}: ${dup.d.mensagem}`);

  console.log('\n--- DETALHE ---');
  const det = await req('GET', `/api/contratos/${criado}`);
  ok(det.status === 200 && det.d.contrato.id_contrato === criado, `GET /api/contratos/${criado} -> ${det.status}`);
  ok(det.d.itens?.length === 3, `detalhe traz ${det.d.itens?.length} itens`);
  ok(det.d.competencias?.length === 54, `detalhe traz ${det.d.competencias?.length} competencias`);
  ok(det.d.contrato.percentual_cota === 6.25, 'detalhe calcula o percentual da cota');

  console.log('\n--- CONFERENCIA ---');
  ok((await req('GET', `/api/contratos/${criado}`)).d.contrato.conferido === false, 'nasce nao conferido');
  const cf = await req('POST', `/api/contratos/${criado}/conferir`, { conferido: true });
  ok(cf.status === 200 && cf.d.conferido === true, 'marcou como conferido');
  const quem = await pool.query(`SELECT conferido_por, conferido_em FROM public.contrato WHERE id_contrato = $1`, [criado]);
  ok(!!quem.rows[0].conferido_por && !!quem.rows[0].conferido_em, `registrou quem conferiu: ${quem.rows[0].conferido_por}`);
  const cf2 = await req('POST', `/api/contratos/${criado}/conferir`, { conferido: false });
  ok(cf2.status === 200 && cf2.d.conferido === false, 'desfez a conferencia');

  console.log('\n--- LISTA E AGENDA ---');
  const li = await req('GET', `/api/contratos?busca=${encodeURIComponent(MARCA)}`);
  ok(li.status === 200 && li.d.contratos.some((c) => c.id_contrato === criado), `busca por nome encontra o contrato -> ${li.status}`);
  const achado = li.d.contratos.find((c) => c.id_contrato === criado);
  ok(achado?.qtd_itens === 3, `lista conta ${achado?.qtd_itens} itens`);
  ok(achado?.competencias_pendentes === 35, `lista conta ${achado?.competencias_pendentes} competencias pendentes (23 cessao + 12 admin)`);

  const ag = await req('GET', '/api/contratos/agenda?competencia=2027-01');
  ok(ag.status === 200, `GET /agenda?competencia=2027-01 -> ${ag.status}`);
  ok(ag.d.linhas.filter((l) => l.id_contrato === criado).length === 2, "em jan/2027 este contrato tem 2 documentos a emitir");
  const agRuim = await req('GET', '/api/contratos/agenda?competencia=2027');
  ok(agRuim.status === 400, `competencia mal formada recusa -> ${agRuim.status}`);

  const agAntes = await req('GET', '/api/contratos/agenda?competencia=2026-06');
  const linhasAntes = agAntes.d.linhas?.filter((l) => l.id_contrato === criado) || [];
  ok(linhasAntes.length === 1 && linhasAntes[0].situacao === 'DISPENSADA',
    'em jun/2026 a competencia existe mas esta DISPENSADA (antes da obrigacao)');

  console.log('\n--- ALTERACAO ---');
  const up = await req('PUT', `/api/contratos/${criado}`, { status: 'ATIVO' });
  ok(up.status === 200, `PUT status ATIVO -> ${up.status}`);
  ok((await req('GET', `/api/contratos/${criado}`)).d.contrato.status === 'ATIVO', 'status gravado');
} catch (e) {
  console.error('\nERRO NO TESTE:', e.message);
  falhas++;
} finally {
  console.log('\n--- LIMPEZA ---');
  const apagados = await limpar();
  ok(apagados >= (criado ? 1 : 0), `${apagados} contrato(s) de teste apagado(s)`);
  const sobra = await pool.query(`SELECT COUNT(*)::int n FROM public.fiscal_competencia WHERE id_contrato = $1`, [criado || -1]);
  ok(sobra.rows[0].n === 0, 'as competencias sumiram junto (ON DELETE CASCADE)');
  const resto = await pool.query(`SELECT COUNT(*)::int n FROM public.contrato WHERE numero LIKE $1`, [MARCA + '%']);
  ok(resto.rows[0].n === 0, `contratos de teste restantes: ${resto.rows[0].n}`);
  await pool.end();
}

console.log(`\n${falhas === 0 ? 'TUDO OK' : falhas + ' FALHA(S)'}`);
process.exit(falhas ? 1 : 0);
