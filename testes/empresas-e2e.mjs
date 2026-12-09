// V.2612081717 — teste de ponta a ponta das rotas /api/empresas
// Cria uma empresa de teste, exercita os caminhos e APAGA o que criou.
import 'dotenv/config';
import pg from 'pg';
import jwt from 'jsonwebtoken';

const BASE = 'http://localhost:3977';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

let falhas = 0;
const ok = (c, msg) => { console.log((c ? '  OK   ' : '  FALHA') + '  ' + msg); if (!c) falhas++; };

// token de um SUPER_ADMIN existente (só para testar localmente)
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

console.log('\n--- LEITURA ---');
const lista = await req('GET', '/api/empresas');
ok(lista.status === 200 && Array.isArray(lista.d.empresas), `GET /api/empresas -> ${lista.status}, ${lista.d.empresas?.length} empresas`);
ok(lista.d.empresas?.[0]?.centros_vinculados !== undefined, 'lista traz a contagem de centros vinculados');

const cc = await req('GET', '/api/empresas/centros-custos');
ok(cc.status === 200 && cc.d.centros?.length === 10, `GET /centros-custos -> ${cc.status}, ${cc.d.centros?.length} centros`);

const cfg = await req('GET', '/api/empresas/config');
ok(cfg.status === 200 && Array.isArray(cfg.d.config), `GET /config -> ${cfg.status}, ${cfg.d.config?.length} chaves`);

const det = await req('GET', '/api/empresas/1');
ok(det.status === 200 && det.d.empresa?.id_empresa === 1, `GET /api/empresas/1 -> ${det.status}`);
ok(Array.isArray(det.d.segredos) && det.d.segredos.length === 3, 'detalhe lista as 3 credenciais possiveis');
ok(!JSON.stringify(det.d).includes('"valor"'), 'o detalhe NAO devolve o valor de nenhuma credencial');

const pend = await req('GET', '/api/empresas/1/pendencias-fiscais');
ok(pend.status === 200 && pend.d.faltam?.length > 0, `pendencias da empresa 1 -> faltam ${pend.d.faltam?.length} campos`);

console.log('\n--- VALIDACOES (devem recusar) ---');
const r1 = await req('POST', '/api/empresas', { nome: 'ZZ TESTE CLAUDE', cnpj: '11.111.111/1111-11' });
ok(r1.status === 400, `CNPJ invalido recusado -> ${r1.status}: ${r1.d.mensagem}`);
const r2 = await req('POST', '/api/empresas', { cnpj: null });
ok(r2.status === 400, `empresa sem nome recusada -> ${r2.status}`);
const r3 = await req('PUT', '/api/empresas/config', { chave: 'Chave Invalida!' });
ok(r3.status === 400, `chave de config invalida recusada -> ${r3.status}`);
const r4 = await req('PUT', '/api/empresas/config', { chave: 'sistema_versao', valor: '9.9.9' });
ok(r4.status === 403, `config fixa (editavel=false) protegida -> ${r4.status}`);
const r5 = await req('POST', '/api/empresas', { nome: 'ZZ TESTE CLAUDE', emite_nfse: true });
ok(r5.status === 400 && /preencha antes/.test(r5.d.mensagem || ''), `emissao sem cadastro completo recusada -> ${r5.d.mensagem}`);
const r6 = await req('POST', '/api/empresas', { nome: 'ZZ TESTE CLAUDE', end_codigo_ibge: '123' });
ok(r6.status === 400, `IBGE com menos de 7 digitos recusado -> ${r6.status}`);
const r7 = await req('PUT', '/api/empresas/1/segredo', { chave: 'inventada', valor: 'abcdefgh' });
ok(r7.status === 400, `credencial desconhecida recusada -> ${r7.status}`);

console.log('\n--- GRAVACAO (cria e apaga) ---');
let idTeste = null;
try {
  // CNPJ de teste com digitos verificadores validos
  const nova = await req('POST', '/api/empresas', {
    nome: 'ZZ TESTE CLAUDE', razao_social: 'ZZ TESTE CLAUDE LTDA', cnpj: '19.131.243/0001-97',
    regime_tributario: 'SIMPLES_NACIONAL', optante_simples: true,
    end_logradouro: 'Rua Teste', end_numero: '100', end_bairro: 'Centro',
    end_municipio: 'Curitiba', end_uf: 'pr', end_cep: '80010000', end_codigo_ibge: '4106902',
    aliquota_iss: 2.5, inscricao_municipal: '123456', cnae_principal: '5011-4/02', item_lista_servico: '14.01',
  });
  ok(nova.status === 201, `POST cria empresa -> ${nova.status} ${nova.d.mensagem || nova.d.erro || ''}`);
  idTeste = nova.d.empresa?.id_empresa;
  ok(nova.d.empresa?.cnpj === '19.131.243/0001-97', `CNPJ formatado: ${nova.d.empresa?.cnpj}`);
  ok(nova.d.empresa?.end_uf === 'PR', `UF normalizada em maiuscula: ${nova.d.empresa?.end_uf}`);
  ok(nova.d.empresa?.end_cep === '80010-000', `CEP formatado: ${nova.d.empresa?.end_cep}`);

  // CNPJ repetido com NOME diferente é legítimo: estabelecimentos da mesma
  // pessoa jurídica (SUMMER MENSALIDADES / SUMMER COMANDAS), cada um com sua
  // numeração de nota. O que não pode repetir é o nome.
  const irma = await req('POST', '/api/empresas', { nome: 'ZZ TESTE CLAUDE 2', cnpj: '19.131.243/0001-97' });
  ok(irma.status === 201, `CNPJ repetido com outro nome aceito -> ${irma.status}: ${irma.d.mensagem}`);
  const idIrma = irma.d.empresa?.id_empresa;

  const listaIrmas = await req('GET', '/api/empresas');
  const marcadas = (listaIrmas.d.empresas || []).filter((e) => e.irmas_mesmo_cnpj > 0).map((e) => e.nome);
  ok(marcadas.includes('ZZ TESTE CLAUDE') && marcadas.includes('ZZ TESTE CLAUDE 2'),
     `lista marca os dois como mesmo CNPJ: ${marcadas.join(', ')}`);

  const dupNome = await req('POST', '/api/empresas', { nome: 'zz teste claude' });
  ok(dupNome.status === 409, `nome repetido recusado -> ${dupNome.status}: ${dupNome.d.mensagem}`);

  if (idIrma) await pool.query('DELETE FROM public.mae_empresa WHERE id_empresa = $1', [idIrma]);

  const alt = await req('PUT', `/api/empresas/${idTeste}`, { nome_fantasia: 'TESTE FANTASIA', aliquota_iss: 3 });
  ok(alt.status === 200 && alt.d.empresa?.nome_fantasia === 'TESTE FANTASIA', `PUT altera -> ${alt.status}`);

  // vinculo de centro de custo: usa o CC 2 (NAO CONTABILIZAVEL)
  const vinc = await req('PUT', `/api/empresas/${idTeste}/centros`, { codigos: [2] });
  ok(vinc.status === 200, `vincula centro de custo -> ${vinc.status}`);
  const conf = await pool.query('SELECT "id_empresa" FROM public."Centros_Custos" WHERE "Codigo" = 2');
  ok(conf.rows[0].id_empresa === idTeste, 'Centros_Custos.id_empresa gravado');

  // liga a emissao mandando SO esse campo: a validacao tem de olhar o que ja esta gravado
  const ligar = await req('PUT', `/api/empresas/${idTeste}`, { emite_nfse: true });
  ok(ligar.status === 200 && ligar.d.empresa?.emite_nfse === true, `liga emissao em PUT parcial -> ${ligar.status} ${ligar.d.mensagem || ''}`);

  const pend2 = await req('GET', `/api/empresas/${idTeste}/pendencias-fiscais`);
  ok(pend2.d.pronta === true, `empresa de teste sem pendencias fiscais (faltam: ${JSON.stringify(pend2.d.faltam)})`);

  // a trava continua valendo: numa empresa incompleta, ligar a emissao e recusado
  const incompleta = await req('POST', '/api/empresas', { nome: 'ZZ TESTE CLAUDE B' });
  const idB = incompleta.d.empresa?.id_empresa;
  const ligarB = await req('PUT', `/api/empresas/${idB}`, { emite_nfse: true });
  ok(ligarB.status === 400, `empresa incompleta nao liga a emissao -> ${ligarB.status}`);
  await pool.query(`DELETE FROM public.mae_empresa WHERE id_empresa = $1 AND nome = 'ZZ TESTE CLAUDE B'`, [idB]);

  const seg = await req('PUT', `/api/empresas/${idTeste}/segredo`, { chave: 'nfse_token', valor: 'TOKEN-SECRETO-1234' });
  ok(seg.status === 200 && seg.d.ultimos4 === '1234', `grava credencial, devolve so os 4 ultimos: ${seg.d.ultimos4}`);
  const det2 = await req('GET', `/api/empresas/${idTeste}`);
  ok(!JSON.stringify(det2.d).includes('TOKEN-SECRETO'), 'o valor da credencial NAO volta pela API');
  const apagar = await req('PUT', `/api/empresas/${idTeste}/segredo`, { chave: 'nfse_token', valor: '' });
  ok(apagar.status === 200 && apagar.d.preenchido === false, 'credencial em branco apaga');

  const solta = await req('PUT', `/api/empresas/${idTeste}/centros`, { codigos: [] });
  ok(solta.status === 200, 'solta o centro de custo');
  const conf2 = await pool.query('SELECT "id_empresa" FROM public."Centros_Custos" WHERE "Codigo" = 2');
  ok(conf2.rows[0].id_empresa === null, 'Centros_Custos.id_empresa voltou a NULL');

  const cfgNova = await req('PUT', '/api/empresas/config', { chave: 'zz.teste_claude', valor: '1', tipo: 'NUMBER', descricao: 'apagar' });
  ok(cfgNova.status === 200, `grava configuracao nova -> ${cfgNova.status}`);
  const cfgUp = await req('PUT', '/api/empresas/config', { chave: 'zz.teste_claude', valor: '2', tipo: 'NUMBER' });
  ok(cfgUp.status === 200 && cfgUp.d.config?.valor === '2', 'regrava a mesma chave (ON CONFLICT funciona)');
} finally {
  console.log('\n--- LIMPEZA ---');
  await pool.query(`UPDATE public."Centros_Custos" SET "id_empresa" = NULL WHERE "id_empresa" = $1`, [idTeste]);
  // Apaga pelo prefixo, não só pelo id: um teste que falhe no meio pode ter
  // deixado a segunda empresa ("ZZ TESTE CLAUDE 2") para trás — e isto roda
  // contra o banco de PRODUÇÃO, onde lixo não pode ficar.
  await pool.query(`UPDATE public."Centros_Custos" SET "id_empresa" = NULL
                     WHERE "id_empresa" IN (SELECT id_empresa FROM public.mae_empresa WHERE nome LIKE 'ZZ TESTE%')`);
  const d1 = await pool.query(`DELETE FROM public.mae_empresa WHERE nome LIKE 'ZZ TESTE%'`);
  console.log('  empresa de teste removida: ' + d1.rowCount);
  const d2 = await pool.query(`DELETE FROM public.mae_config WHERE chave = 'zz.teste_claude'`);
  console.log('  configuracao de teste removida: ' + d2.rowCount);
  const sobrou = await pool.query(`SELECT COUNT(*)::int n FROM public.mae_empresa WHERE nome LIKE 'ZZ TESTE%'`);
  console.log('  empresas de teste restantes: ' + sobrou.rows[0].n);
}

console.log('\n' + (falhas ? `${falhas} FALHA(S)` : 'TODOS OS TESTES PASSARAM'));
await pool.end();
process.exitCode = falhas ? 1 : 0;
