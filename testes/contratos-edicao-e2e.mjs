// V.2612100245 — teste de ponta a ponta da EDIÇÃO de contrato
//
// A regra do Diniz (10/12/2026): o contrato é editável enquanto NÃO estiver
// conferido; o clique em "Marcar como conferido" tranca; desfazer a
// conferência destranca (a barbeiragem tem conserto). Nota emitida tranca
// para sempre.
//
// Roda contra o servidor local, que aponta para o banco de PRODUÇÃO: por isso
// cria um contrato próprio, marcado, e apaga tudo no fim mesmo se falhar.
import 'dotenv/config';
import pg from 'pg';
import jwt from 'jsonwebtoken';

const BASE = process.env.TESTE_BASE || `http://localhost:${process.env.PORT || 3000}`;
const MARCA = 'ZZ TESTE EDICAO';
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, ssl: { rejectUnauthorized: false } });

let falhas = 0;
const ok = (c, msg) => { console.log((c ? '  OK   ' : '  FALHA') + '  ' + msg); if (!c) falhas++; };

const u = await pool.query(`SELECT id_usuario, id_grupo, nome, nivel_acesso FROM mae_usuario
  WHERE nivel_acesso IN ('SUPER_ADMIN','MASTER_GRUPO') AND ativo IS TRUE ORDER BY id_usuario LIMIT 1`);
if (!u.rows.length) { console.log('sem usuario de nivel total para testar'); process.exit(1); }
const token = jwt.sign({
  id_usuario: u.rows[0].id_usuario, id_grupo: u.rows[0].id_grupo,
  nivel_acesso: u.rows[0].nivel_acesso,
}, process.env.JWT_SECRET, { expiresIn: '10m' });

const req = async (metodo, url, corpo) => {
  const r = await fetch(BASE + url, {
    method: metodo,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};

const limpar = async () => {
  await pool.query(`DELETE FROM fiscal_competencia WHERE id_contrato IN
    (SELECT id_contrato FROM contrato WHERE numero = $1)`, [MARCA]);
  await pool.query(`DELETE FROM contrato_item WHERE id_contrato IN
    (SELECT id_contrato FROM contrato WHERE numero = $1)`, [MARCA]);
  await pool.query('DELETE FROM contrato WHERE numero = $1', [MARCA]);
};

let id = null;
try {
  await limpar();

  const base = (await pool.query(
    `SELECT id_empresa, codigo_cliente, num_pb FROM contrato WHERE origem = 'IMPORTADO' LIMIT 1`)).rows[0];
  const cessao = (await pool.query(
    `SELECT id_natureza FROM fiscal_natureza WHERE codigo = 'CESSAO_USO_COTA'`)).rows[0];
  const admin = (await pool.query(
    `SELECT id_natureza FROM fiscal_natureza WHERE codigo = 'ADMIN_COTA'`)).rows[0];

  // --- cria
  let r = await req('POST', '/api/contratos', {
    idEmpresa: base.id_empresa, codigoCliente: base.codigo_cliente, numero: MARCA,
    dataAssinatura: '2026-01-01', prazoMeses: 60, valorTotal: 60000,
    numPb: base.num_pb, cota: 'ZZ', status: 'RASCUNHO',
    itens: [{ idNatureza: cessao.id_natureza, descricao: 'Cessao (teste)', valorTotal: 60000 }],
  });
  ok(r.status === 200, 'cria o contrato de teste — ' + (r.body.mensagem || r.status));
  id = (await pool.query('SELECT id_contrato FROM contrato WHERE numero = $1', [MARCA])).rows[0]?.id_contrato;
  if (!id) throw new Error('contrato de teste nao foi criado');

  // --- nao conferido: edita
  r = await req('PUT', `/api/contratos/${id}`, { valorTotal: 85000 });
  ok(r.status === 200, 'nao conferido: aceita mudar o valor — ' + (r.body.mensagem || r.status));

  let v = (await pool.query('SELECT valor_total::float v FROM contrato WHERE id_contrato = $1', [id])).rows[0].v;
  ok(v === 85000, `valor gravado: ${v} (esperado 85000)`);

  let s = (await pool.query(`SELECT round(sum(valor)::numeric,2)::float s
    FROM fiscal_competencia WHERE id_contrato = $1`, [id])).rows[0].s;
  ok(s === 85000, `as competencias acompanharam o valor novo: soma ${s} (esperado 85000)`);

  r = await req('POST', `/api/contratos/${id}/itens`, {
    idNatureza: admin.id_natureza, descricao: 'Administracao (teste)',
    valorMensal: 550.44, qtdCompetencias: 12,
  });
  ok(r.status === 200, 'nao conferido: aceita acrescentar o item que faltava — ' + (r.body.mensagem || r.status));

  let n = (await pool.query('SELECT count(*)::int n FROM contrato_item WHERE id_contrato = $1', [id])).rows[0].n;
  ok(n === 2, `o contrato ficou com ${n} itens (esperado 2)`);

  r = await req('GET', `/api/contratos/${id}`);
  ok(r.body.edicao?.liberada === true && !r.body.edicao?.motivo, 'o GET diz que a edicao esta liberada');

  const itens = (await pool.query(
    'SELECT id_item FROM contrato_item WHERE id_contrato = $1 ORDER BY id_item', [id])).rows;
  r = await req('PUT', `/api/contratos/${id}/itens/${itens[1].id_item}`, { valorMensal: 600 });
  ok(r.status === 200, 'nao conferido: aceita corrigir um item — ' + (r.body.mensagem || r.status));

  // --- conferido: tranca
  r = await req('POST', `/api/contratos/${id}/conferir`, { conferido: true });
  ok(r.status === 200, 'marca como conferido');

  r = await req('PUT', `/api/contratos/${id}`, { valorTotal: 1 });
  ok(r.status === 409 && /conferid/i.test(r.body.mensagem || ''), 'CONFERIDO: recusa mudar o valor — ' + (r.body.mensagem || r.status));

  r = await req('POST', `/api/contratos/${id}/itens`, { idNatureza: admin.id_natureza });
  ok(r.status === 409, 'CONFERIDO: recusa acrescentar item');

  r = await req('PUT', `/api/contratos/${id}/itens/${itens[0].id_item}`, { valorTotal: 1 });
  ok(r.status === 409, 'CONFERIDO: recusa corrigir item');

  r = await req('DELETE', `/api/contratos/${id}/itens/${itens[0].id_item}`);
  ok(r.status === 409, 'CONFERIDO: recusa remover item');

  v = (await pool.query('SELECT valor_total::float v FROM contrato WHERE id_contrato = $1', [id])).rows[0].v;
  ok(v === 85000, `o valor NAO mudou apesar das tentativas: ${v}`);

  r = await req('GET', `/api/contratos/${id}`);
  ok(r.body.edicao?.liberada === false && !!r.body.edicao?.motivo, 'o GET diz por que esta trancado: ' + r.body.edicao?.motivo);

  // --- desconferido: destranca
  await req('POST', `/api/contratos/${id}/conferir`, { conferido: false });
  r = await req('PUT', `/api/contratos/${id}`, { valorTotal: 90000 });
  ok(r.status === 200, 'desfazer a conferencia destranca — ' + (r.body.mensagem || r.status));
  v = (await pool.query('SELECT valor_total::float v FROM contrato WHERE id_contrato = $1', [id])).rows[0].v;
  ok(v === 90000, `valor corrigido depois de desconferir: ${v}`);

  // --- nota emitida: tranca para sempre
  await pool.query(`UPDATE fiscal_competencia SET situacao = 'EMITIDA'
    WHERE id_competencia = (SELECT min(id_competencia) FROM fiscal_competencia WHERE id_contrato = $1)`, [id]);
  r = await req('PUT', `/api/contratos/${id}`, { valorTotal: 7 });
  ok(r.status === 409 && /emitid/i.test(r.body.mensagem || ''), 'NOTA EMITIDA: recusa mesmo desconferido — ' + (r.body.mensagem || r.status));

  v = (await pool.query('SELECT valor_total::float v FROM contrato WHERE id_contrato = $1', [id])).rows[0].v;
  ok(v === 90000, `o valor continua intacto: ${v}`);

  // --- a competencia emitida nunca e apagada
  const em = (await pool.query(`SELECT count(*)::int n FROM fiscal_competencia
    WHERE id_contrato = $1 AND situacao = 'EMITIDA'`, [id])).rows[0].n;
  ok(em === 1, 'a competencia emitida continua la');
} catch (e) {
  console.log('  FALHA  erro inesperado: ' + e.message);
  falhas++;
} finally {
  await limpar();
  const sobrou = (await pool.query('SELECT count(*)::int n FROM contrato WHERE numero = $1', [MARCA])).rows[0].n;
  ok(sobrou === 0, 'limpeza: nada do teste ficou no banco');
  await pool.end();
}

console.log(falhas ? `\n>>> ${falhas} FALHA(S)` : '\n>>> TUDO CERTO');
process.exit(falhas ? 1 : 0);

// V.2612100245
