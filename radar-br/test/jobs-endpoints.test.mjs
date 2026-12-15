import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { makeDb, U1, U2 } from './fakedb.mjs';
import * as F from './radar-fixtures.mjs';
import { normalizeRules } from '../src/radar/rules.js';
import { makeHandler as validate, boardEntry } from '../api/jobs/validate.js';
import { makeHandler as describe, extractDescription } from '../api/jobs/describe.js';

const PUB = [{ address: '93.184.216.34', family: 4 }];
const RULES = normalizeRules({ geo: { home_city: 'Rio de Janeiro' }, titles: { include: ['crm', 'revops'] }, keywords: ['HubSpot', 'SQL'], min_score: 50, sources: [{ name: 'g', provider: 'gupy' }] }).rules;
const robotsOk = { '/robots.txt': { type: 'text/plain', body: 'User-agent: *\nAllow: /' } };
const netFor = (routes) => ({ lookup: async () => PUB, transport: async ({ url }) => {
  const key = url.hostname + url.pathname, r = routes[key] || routes[url.pathname];
  if (!r) return { status: 404, headers: { 'content-type': 'text/html' }, body: Buffer.from('nf') };
  return { status: r.status ?? 200, headers: { 'content-type': r.type || 'text/html' }, body: Buffer.from(typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? '')) };
} });

const call = async (mk, db, body, { net, user = U1, token = 'a.b.c' } = {}) => {
  const deps = { env: { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'k' }, createClient: (_u, _k, o) => db.client(o.global.headers.Authorization.includes('a.b.c') ? { id: user } : null), net };
  const out = {}, res = { statusCode: 200, setHeader() {}, end: s => (out.text = s) };
  await mk(deps)({ method: 'POST', headers: token ? { authorization: 'Bearer ' + token } : {}, body }, res);
  return { status: res.statusCode, json: JSON.parse(out.text) };
};
const addJob = (db, over = {}) => { const id = randomUUID(); db.w.jobs.push({ id, user_id: U1, company: 'Empresa Alfa', title: 'Analista de CRM', location: 'São Paulo', work_mode: 'hibrido', canonical_url: 'https://empresa.example.com/vagas/1', ats_id: null, description: null, ...over }); return id; };

test('validate: exige sessão, id válido e só enxerga vaga do próprio usuário', async () => {
  const db = makeDb(), id = addJob(db);
  assert.equal((await call(validate, db, { job_id: id }, { token: null })).status, 401);
  assert.equal((await call(validate, db, { job_id: 'xx' })).status, 400);
  assert.equal((await call(validate, db, { job_id: id }, { user: U2, net: netFor({}) })).status, 404, 'vaga de outro usuário é invisível');
  assert.equal(db.w.job_validations.length, 0);
});

test('validate: página sem aviso de encerramento NÃO vira "aberta"; 404 encerra; 403 é bloqueio; tudo com evidência e data', async () => {
  const db = makeDb(), id = addJob(db);
  const run = async (page) => (await call(validate, db, { job_id: id }, { net: netFor({ ...robotsOk, '/vagas/1': page }) })).json;
  const a = await run({ body: '<h1>Analista de CRM</h1><button>Candidatar</button>' });
  assert.equal(a.status, 'nao_confirmada'); assert.equal(a.method, 'pagina'); assert.match(a.evidence, /não comprova/);
  assert.equal((await run({ status: 404 })).status, 'encerrada');
  const b = await run({ status: 403 }); assert.equal(b.status, 'acesso_bloqueado');
  assert.equal(db.w.job_validations.length, 3);
  assert.ok(db.w.job_validations.every(v => v.user_id === U1 && v.evidence && v.checked_at));
  assert.deepEqual(db.w.job_validations.map(v => v.status), ['nao_confirmada', 'encerrada', 'acesso_bloqueado']);
});

test('validate: vaga de ATS com quadro oficial é conferida no quadro (presente = aberta; ausente = encerrada)', async () => {
  const db = makeDb();
  const present = addJob(db, { canonical_url: 'https://job-boards.greenhouse.io/acmefake/jobs/7001', ats_id: 'greenhouse:acmefake:7001' });
  const gone = addJob(db, { canonical_url: 'https://job-boards.greenhouse.io/acmefake/jobs/9999', ats_id: 'greenhouse:acmefake:9999', company: 'B', title: 'C' });
  const net = netFor({ 'boards-api.greenhouse.io/v1/boards/acmefake/jobs': { type: 'application/json', body: F.GREENHOUSE } });
  const r1 = (await call(validate, db, { job_id: present }, { net })).json, r2 = (await call(validate, db, { job_id: gone }, { net })).json;
  assert.equal(r1.method, 'quadro_oficial'); assert.equal(r1.status, 'aberta_confirmada'); assert.match(r1.evidence, /quadro oficial/);
  assert.equal(r2.status, 'encerrada'); assert.match(r2.evidence, /Não consta mais/);
  // quadro inacessível (403) -> cai para a página; nada de "encerrada" por falta de acesso
  const blocked = netFor({ 'boards-api.greenhouse.io/v1/boards/acmefake/jobs': { status: 403 }, ...robotsOk, '/acmefake/jobs/9999': { status: 403 } });
  assert.equal((await call(validate, db, { job_id: gone }, { net: blocked })).json.status, 'acesso_bloqueado');
});

test('validate: slug malicioso no ats_id não vira URL; limite por hora', async () => {
  assert.equal(boardEntry('greenhouse:../../etc:1'), null); assert.equal(boardEntry('greenhouse:a/b:1'), null); assert.equal(boardEntry('x:abc:1'), null);
  assert.equal(boardEntry('lever:acme:1').careers_url, 'https://jobs.lever.co/acme');
  const db = makeDb(), id = addJob(db);
  for (let i = 0; i < 40; i++) db.w.audit_events.push({ user_id: U1, action: 'job_validate', created_at: new Date().toISOString() });
  assert.equal((await call(validate, db, { job_id: id }, { net: netFor({}) })).status, 429);
});

const LONG = '<main><h1>Analista de CRM</h1><h3>Requisitos</h3><ul><li>Experiência com HubSpot e workflows</li><li>SQL básico</li></ul><h3>Diferenciais</h3><ul><li>Inglês avançado</li></ul><p>' + 'Atuação em automação de marketing e segmentação de bases. '.repeat(8) + '</p></main><script>alert(1)</script>';

test('describe: lê a descrição oficial (respeitando robots), guarda e reavalia a triagem', async () => {
  const db = makeDb(), id = addJob(db, { location: 'Rio de Janeiro', work_mode: 'hibrido' });
  db.w.search_preferences.push({ user_id: U1, rules: RULES });
  const r = await call(describe, db, { job_id: id }, { net: netFor({ ...robotsOk, '/vagas/1': { body: LONG } }) });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.source, 'pagina_oficial'); assert.equal(r.json.grupo, 'ranking');
  const j = db.w.jobs.find(x => x.id === id);
  assert.match(j.description, /Requisitos\n- Experiência com HubSpot/); assert.ok(!/alert\(1\)|<script/.test(j.description));
  const m = db.w.matches.find(x => x.job_id === id); assert.equal(m.methodology_version, 'triagem-v1'); assert.equal(m.gates.grupo, 'ranking');
  assert.equal(m.gates.ingles_avancado.status, 'desejavel');
});

test('describe: descrição que revela eliminatório descarta com motivo (sem apagar nada)', async () => {
  const db = makeDb(), id = addJob(db, { location: 'Rio de Janeiro', work_mode: 'hibrido' });
  db.w.search_preferences.push({ user_id: U1, rules: RULES }); db.w.applications.push({ user_id: U1, job_id: id, status: 'a_candidatar' });
  const html = LONG.replace('Diferenciais', 'Requisitos obrigatórios');
  const r = await call(describe, db, { job_id: id }, { net: netFor({ ...robotsOk, '/vagas/1': { body: html } }) });
  assert.equal(r.json.grupo, 'descartada');
  assert.equal(db.w.applications[0].status, 'descartado'); assert.match(db.w.applications[0].notes, /Inglês avançado/);
  assert.equal(db.w.jobs.length, 1);
  // já candidatada: o radar não mexe na candidatura
  const db2 = makeDb(), id2 = addJob(db2, { location: 'Rio de Janeiro', work_mode: 'hibrido' });
  db2.w.search_preferences.push({ user_id: U1, rules: RULES }); db2.w.applications.push({ user_id: U1, job_id: id2, status: 'candidatado' });
  await call(describe, db2, { job_id: id2 }, { net: netFor({ ...robotsOk, '/vagas/1': { body: html } }) });
  assert.equal(db2.w.applications[0].status, 'candidatado');
});

test('describe: robots proíbe, SPA sem texto, erro HTTP e URL privada => 422 com orientação de colar manualmente; nada é gravado', async () => {
  const mk = async (routes, over) => { const db = makeDb(), id = addJob(db, over); const r = await call(describe, db, { job_id: id }, { net: netFor(routes) }); return { r, db }; };
  const a = await mk({ '/robots.txt': { type: 'text/plain', body: 'User-agent: *\nDisallow: /vagas' }, '/vagas/1': { body: LONG } });
  assert.equal(a.r.status, 422); assert.equal(a.r.json.error, 'fetch_not_allowed'); assert.match(a.r.json.message, /manualmente/);
  const b = await mk({ ...robotsOk, '/vagas/1': { body: '<html><div id="root"></div><script src="app.js"></script></html>' } });
  assert.equal(b.r.json.error, 'description_unavailable'); assert.equal(b.db.w.jobs[0].description, null);
  const c = await mk({ ...robotsOk, '/vagas/1': { status: 500 } }); assert.equal(c.r.json.error, 'fetch_failed');
  const db = makeDb(), id = addJob(db, { canonical_url: 'https://interno.example.com/v' });
  const d = await call(describe, db, { job_id: id }, { net: { lookup: async () => [{ address: '10.0.0.9', family: 4 }], transport: async () => { throw new Error('não deveria conectar'); } } });
  assert.equal(d.status, 422); assert.equal(db.w.jobs[0].description, null);
  assert.equal((await call(describe, makeDb(), { job_id: id }, { token: null })).status, 401);
});

test('extractDescription: prefere JSON-LD; remove menus/scripts', () => {
  const ld = `<html><nav>MENU</nav><script type="application/ld+json">${JSON.stringify({ '@type': 'JobPosting', description: '<p>Linha 1</p><ul><li>Item A</li></ul>' })}</script></html>`;
  assert.equal(extractDescription(ld), 'Linha 1\n- Item A');
  const t = extractDescription('<body><nav>MENU</nav><footer>RODAPÉ</footer><main><p>Texto principal</p></main></body>');
  assert.equal(t, 'Texto principal');
});
