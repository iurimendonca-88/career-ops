// E2E com Supabase SIMULADO (nenhuma chamada real). Requer Playwright + Chromium instalados.
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const MOCK = 'https://mock.supabase.co', UID = '11111111-1111-1111-1111-111111111111';
execFileSync('node', ['scripts/build.mjs'], { stdio: 'inherit', env: { ...process.env, SUPABASE_URL: MOCK, SUPABASE_ANON_KEY: 'sb_publishable_teste' } });

const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript' };
const server = http.createServer(async (req, res) => {
  const f = req.url.split('?')[0] === '/' ? '/index.html' : req.url.split('?')[0];
  try { const b = await readFile('dist' + f); res.writeHead(200, { 'content-type': types[f.slice(f.lastIndexOf('.'))] || 'text/plain' }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
}).listen(0);
const BASE = 'http://127.0.0.1:' + server.address().port;

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = b64({ alg: 'HS256', typ: 'JWT' }) + '.' + b64({ sub: UID, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 }) + '.assinatura';
const session = { access_token: jwt, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: 'r',
  user: { id: UID, aud: 'authenticated', role: 'authenticated', email: 'teste@example.invalid' } };

const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
const until = async (fn, what, ms = 4000) => { const t = Date.now(); while (Date.now() - t < ms) { if (await fn()) return; await new Promise(r => setTimeout(r, 50)); } throw new Error('Tempo esgotado: ' + what); };

async function newPage(browser, { logged = false, local = null, db = {} } = {}) {
  const ctx = await browser.newContext();
  await ctx.addInitScript(([logged, session, local]) => {
    if (logged && !sessionStorage.getItem('seeded-off')) localStorage.setItem('sb-mock-auth-token', JSON.stringify(session));
    if (local && !localStorage.getItem('career-ops-br-v1')) localStorage.setItem('career-ops-br-v1', JSON.stringify(local));
  }, [logged, session, local]);
  const state = { jobs: [], applications: [], matches: [], job_validations: [], ...db }, calls = [], errors = [];
  const page = await ctx.newPage();
  page.on('pageerror', e => errors.push(String(e)));
  page.on('dialog', d => d.accept());
  await ctx.route(MOCK + '/**', async route => {
    const req = route.request(), u = new URL(req.url()), m = req.method();
    if (m === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    let body = null; try { body = req.postDataJSON(); } catch {}
    calls.push({ m, path: u.pathname, search: u.search, body });
    const json = (s, o) => route.fulfill({ status: s, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify(o) });
    if (u.pathname === '/auth/v1/otp') return json(200, {});
    if (u.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: cors });
    const t = u.pathname.replace('/rest/v1/', '');
    if (m === 'GET') return json(200, state[t] || []);
    if (m === 'POST' && t === 'jobs') { const row = { id: 'new-' + state.jobs.length, ...body }; state.jobs.push(row); return json(201, req.headers().accept?.includes('pgrst.object') ? { id: row.id } : [row]); }
    if (m === 'POST' && t === 'audit_events') return route.fulfill({ status: 201, headers: cors });
    if (m === 'POST') { (state[t] ||= []).push(body); return route.fulfill({ status: 201, headers: cors }); }
    if (m === 'PATCH') return route.fulfill({ status: 204, headers: cors });
    if (m === 'DELETE') { const id = u.searchParams.get('id')?.replace('eq.', ''); state.jobs = state.jobs.filter(j => j.id !== id); return route.fulfill({ status: 204, headers: cors }); }
    return json(404, {});
  });
  await page.goto(BASE + '/');
  return { ctx, page, calls, errors, state };
}
const rest = (calls, m, t) => calls.filter(c => c.m === m && c.path === '/rest/v1/' + t);
const local = (company, role, url, extra = {}) => ({ company, role, url, mode: 'Remoto', score: 80, status: 'Radar', valid: 'Pendente', ...extra });

const browser = await chromium.launch();
const results = [];
const run = async (name, fn) => { try { await fn(); results.push(['ok', name]); } catch (e) { results.push(['FALHA', name + ' — ' + e.message]); } };

await run('modo local: sem rede para o banco, vaga fica no localStorage', async () => {
  const { ctx, page, calls, errors } = await newPage(browser);
  assert.match(await page.textContent('#cloudbar'), /Modo local/);
  await page.click('[data-tab=radar]');
  await page.fill('#add [name=company]', 'Local Co'); await page.fill('#add [name=role]', 'Analista');
  await page.fill('#add [name=url]', 'https://exemplo.invalid/l1'); await page.fill('#add [name=score]', '77');
  await page.click('#add button'); 
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('career-ops-br-v1')));
  assert.equal(stored.length, 1); assert.equal(stored[0].company, 'Local Co');
  assert.equal(calls.filter(c => c.path.startsWith('/rest/')).length, 0);
  assert.deepEqual(errors, []); await ctx.close();
});

await run('login: pede link com redirect para a origem e cria usuário', async () => {
  const { ctx, page, calls } = await newPage(browser);
  await page.fill('#cloudbar input[type=email]', 'pessoa@example.invalid');
  await page.click('#cloudbar button');
  await until(async () => /Link enviado/.test(await page.textContent('#cloudbar')), 'mensagem de link enviado');
  const c = calls.find(c => c.path === '/auth/v1/otp');
  assert.equal(c.body.email, 'pessoa@example.invalid'); assert.equal(c.body.create_user, true);
  assert.equal(new URL(c.search, 'http://x').searchParams.get('redirect_to'), BASE + '/');
  await ctx.close();
});

await run('logado: carrega da conta, oferece importar o local e envia sem apagar o local', async () => {
  const db = {
    jobs: [{ id: 'c1', company: 'Cloud Co', title: 'Analista CRM', canonical_url: 'https://exemplo.invalid/c1', work_mode: 'remoto', location: null, published_at: null }],
    applications: [{ job_id: 'c1', status: 'candidatado', notes: null }],
  };
  const localJobs = [local('Cloud Co', 'Analista CRM', 'https://exemplo.invalid/c1/?utm_source=x'), local('So Local', 'Growth', 'https://exemplo.invalid/s1', { status: 'Inscrito', valid: 'Aberta confirmada', validation: { date: '2026-12-01T10:00:00.000Z', evidence: 'oficial' } })];
  const { ctx, page, calls, errors, state } = await newPage(browser, { logged: true, local: localJobs, db });
  await until(async () => /Sincronizado/.test(await page.textContent('#cloudbar')), 'carregar da conta');
  await page.click('[data-tab=radar]');
  assert.match(await page.textContent('#list'), /Cloud Co — Analista CRM/);
  assert.doesNotMatch(await page.textContent('#list'), /So Local/);
  assert.match(await page.textContent('#cloudbar'), /1 vaga\(s\) deste navegador/);
  await page.click('#cloudbar >> text=Enviar 1 vaga');
  await until(async () => (await page.textContent('#list')).includes('So Local'), 'vaga importada aparecer');
  const posted = rest(calls, 'POST', 'jobs'); assert.equal(posted.length, 1);
  assert.equal(posted[0].body.user_id, UID); assert.equal(posted[0].body.origin, 'import');
  assert.equal(posted[0].body.canonical_url, 'https://exemplo.invalid/s1');
  assert.equal(rest(calls, 'POST', 'applications').find(c => String(c.body.job_id).startsWith('new-')).body.source, 'import');
  assert.equal(rest(calls, 'POST', 'job_validations')[0].body.evidence, 'oficial');
  assert.equal(rest(calls, 'POST', 'audit_events')[0].body.entity, 'import');
  assert.doesNotMatch(JSON.stringify(rest(calls, 'POST', 'audit_events')[0].body), /So Local|oficial/); // sem conteúdo na auditoria
  assert.equal(rest(calls, 'POST', 'jobs').length, 1); // a vaga já existente na conta não foi reenviada
  assert.equal((await page.evaluate(() => JSON.parse(localStorage.getItem('career-ops-br-v1')))).length, 2); // local intacto
  await until(async () => !/deste navegador ainda/.test(await page.textContent('#cloudbar')), 'banner sumir');
  assert.deepEqual(errors, []); await ctx.close();
});

await run('logado: cadastrar, mudar status e excluir sincronizam; localStorage não é sobrescrito', async () => {
  const { ctx, page, calls, errors } = await newPage(browser, { logged: true });
  await until(async () => /Sincronizado/.test(await page.textContent('#cloudbar')), 'carregar');
  await page.click('[data-tab=radar]');
  await page.fill('#add [name=company]', 'Nova Co'); await page.fill('#add [name=role]', 'RevOps');
  await page.fill('#add [name=url]', 'https://exemplo.invalid/n1'); await page.fill('#add [name=score]', '90');
  await page.click('#add button');
  await until(() => rest(calls, 'POST', 'jobs').length === 1, 'insert da vaga');
  const j = rest(calls, 'POST', 'jobs')[0].body; assert.equal(j.user_id, UID); assert.equal(j.company, 'Nova Co'); assert.equal(j.origin, undefined);
  await until(() => rest(calls, 'POST', 'matches').length === 1, 'upsert da nota');
  assert.match(rest(calls, 'POST', 'matches')[0].search, /on_conflict=job_id(%2C|,)methodology_version/);
  assert.equal(rest(calls, 'POST', 'matches')[0].body.score, 90);
  await page.selectOption('#list article select', 'Inscrito');
  await until(() => rest(calls, 'POST', 'applications').some(c => c.body.status === 'candidatado'), 'status sincronizado');
  assert.equal(rest(calls, 'PATCH', 'jobs').length, 0); // só a candidatura mudou
  await page.click('#list >> text=Excluir');
  await until(() => rest(calls, 'DELETE', 'jobs').length === 1, 'exclusão');
  assert.equal(await page.evaluate(() => localStorage.getItem('career-ops-br-v1')), null);
  assert.deepEqual(errors, []); await ctx.close();
});

await run('sair: volta aos dados locais', async () => {
  const { ctx, page } = await newPage(browser, { logged: true, local: [local('Local Co', 'Analista', 'https://exemplo.invalid/l1')],
    db: { jobs: [{ id: 'c1', company: 'Cloud Co', title: 'X', canonical_url: 'https://exemplo.invalid/c1', work_mode: 'remoto' }] } });
  await until(async () => /Sincronizado/.test(await page.textContent('#cloudbar')), 'carregar');
  await page.click('[data-tab=radar]');
  assert.match(await page.textContent('#list'), /Cloud Co/);
  await page.click('#cloudbar >> text=Sair');
  await until(async () => (await page.textContent('#list')).includes('Local Co'), 'voltar ao local');
  assert.doesNotMatch(await page.textContent('#list'), /Cloud Co/);
  assert.match(await page.textContent('#cloudbar'), /Modo local/);
  await ctx.close();
});

await browser.close(); server.close();
for (const [s, n] of results) console.log(s === 'ok' ? '✓' : '✗', n);
process.exit(results.some(r => r[0] !== 'ok') ? 1 : 0);
