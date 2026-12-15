// E2E com Supabase SIMULADO (nenhuma chamada real). Requer Playwright + Chromium instalados.
import { createRequire } from 'node:module';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { readFile as rf } from 'node:fs/promises';
import { RESUME } from './fixtures.mjs';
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

async function newPage(browser, { logged = false, local = null, db = {}, api = null } = {}) {
  const ctx = await browser.newContext();
  await ctx.addInitScript(([logged, session, local]) => {
    if (logged && !sessionStorage.getItem('seeded-off')) localStorage.setItem('sb-mock-auth-token', JSON.stringify(session));
    if (local && !localStorage.getItem('career-ops-br-v1')) localStorage.setItem('career-ops-br-v1', JSON.stringify(local));
  }, [logged, session, local]);
  const state = { jobs: [], applications: [], matches: [], job_validations: [], resumes: [], resume_versions: [], search_preferences: [], radar_runs: [], ...db }, calls = [], errors = [];
  const apiCalls = [];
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
    if (m === 'GET') {
      let rows = state[t] || [];
      for (const [k, v] of u.searchParams) {
        if (v.startsWith('eq.')) rows = rows.filter(r => String(r[k]) === v.slice(3));
        else if (v.startsWith('in.(')) { const set = v.slice(4, -1).split(','); rows = rows.filter(r => set.includes(String(r[k]))); }
      }
      return json(200, rows);
    }
    if (m === 'POST' && t === 'jobs') { const row = { id: 'new-' + state.jobs.length, ...body }; state.jobs.push(row); return json(201, req.headers().accept?.includes('pgrst.object') ? { id: row.id } : [row]); }
    if (m === 'POST' && t === 'audit_events') return route.fulfill({ status: 201, headers: cors });
    if (m === 'POST') { (state[t] ||= []).push(body); return route.fulfill({ status: 201, headers: cors }); }
    if (m === 'PATCH') { const id = u.searchParams.get('id')?.replace('eq.', ''); const row = (state[t] || []).find(r => r.id === id); if (row) Object.assign(row, body); return route.fulfill({ status: 204, headers: cors }); }
    if (m === 'DELETE') { const id = u.searchParams.get('id')?.replace('eq.', ''); state.jobs = state.jobs.filter(j => j.id !== id); return route.fulfill({ status: 204, headers: cors }); }
    return json(404, {});
  });
  await ctx.route(MOCK + '/storage/v1/**', route => { const r = route.request(); calls.push({ m: r.method(), path: new URL(r.url()).pathname, search: '', body: null });
    return route.fulfill({ status: 200, headers: { ...cors, 'content-type': 'application/json' }, body: JSON.stringify({ Key: 'resumes/x', Id: 'x' }) }); });
  await ctx.route(BASE + '/api/**', async route => {
    const r = route.request(), path = new URL(r.url()).pathname;
    let body = null; try { body = r.postDataJSON(); } catch {}
    apiCalls.push({ path, body, auth: r.headers().authorization });
    const out = api ? await api(path, body, state) : null;
    return route.fulfill({ status: out?.status || 404, contentType: 'application/json', body: JSON.stringify(out?.json || {}) });
  });
  await page.goto(BASE + '/');
  return { ctx, page, calls, apiCalls, errors, state };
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


// ---------- currículos (fase 3) ----------
const JOBDESC = 'Analista de CRM Pleno. Requisitos: HubSpot, automação de marketing, Excel avançado, SQL e integração via APIs. Remoto.';
const resumeApi = async (path, body, state) => {
  if (path === '/api/health') return { status: 200, json: { ok: true, ai: { configured: true, model: 'test/model' } } };
  if (path === '/api/resumes/upload') { state.resumes.push({ id: 'r1', original_filename: 'cv.txt', storage_path: body.path, mime_type: 'text/plain', size_bytes: 10, extracted_text: RESUME, reviewed_text: null, profile_reviewed: false, created_at: new Date().toISOString() }); return { status: 201, json: { id: 'r1', text: RESUME, chars: RESUME.length, warnings: [] } }; }
  if (path === '/api/jobs/match') return { status: 200, json: { saved: true, model: 'test/model', result: { score: 70.5, confidence: 'media', recommendation: { label: 'avaliar com ressalvas', reason: 'Eliminatórios não verificados: Inglês avançado obrigatório', pending_gates: [] },
    methodology: { version: 'ia-v1', note: 'Estimativa de aderência calculada por pesos fixos; não é probabilidade de contratação.' }, evidence: { checked: 2, unverified: 1 },
    gates: [{ key: 'geografia', label: 'Geografia/modalidade', status: 'compativel', evidence: 'Remoto', evidence_ok: true }, { key: 'ingles_avancado', label: 'Inglês avançado obrigatório', status: 'desconhecido', evidence: '', evidence_ok: null }],
    breakdown: { tecnica: { score: 80, weight: 0.4, label: 'Competências técnicas', rationale: 'HubSpot' } }, requirements: [{ text: 'HubSpot', type: 'obrigatorio', met: 'sim', evidence: 'x', evidence_ok: true }],
    strengths: ['HubSpot'], gaps: ['SQL avançado'], transferable: [], ats_keywords: [{ term: 'hubspot', in_resume: true }] } } };
  if (path === '/api/resumes/tailor') return { status: 200, json: { id: 'v1', created_at: new Date().toISOString(), base_text: RESUME, model: 'test/model',
    text: RESUME + '\n- Aumentou a conversão em 300% usando Salesforce.', notes: ['SQL avançado sem evidência'],
    changes: [{ kind: 'destacado', after: 'x', reason: 'relevante para a vaga', source_quote: 'HubSpot', source_ok: true }], audit: {} } };
  return { status: 404, json: {} };
};
const cloudJob = { id: 'c1', company: 'Empresa Gama', title: 'Analista de CRM Pleno', canonical_url: 'https://exemplo.invalid/gama', work_mode: 'remoto', location: null, description: JOBDESC, published_at: null };

await run('currículos: upload, extração, revisão, IA, auditoria, aprovação e exportação', async () => {
  const { ctx, page, calls, apiCalls, errors, state } = await newPage(browser, { logged: true, db: { jobs: [cloudJob] }, api: resumeApi });
  await until(async () => /Sincronizado/.test(await page.textContent('#cloudbar')), 'carregar');
  await page.click('[data-tab=cv]');
  await page.waitForSelector('#cvcloud');
  assert.ok(await page.locator('#cvlegacy #savecv').count(), 'editor local fica dentro do details');
  // upload
  await page.setInputFiles('#cvfile', { name: 'cv.txt', mimeType: 'text/plain', buffer: Buffer.from(RESUME) });
  await page.click('text=Enviar currículo');
  await until(async () => (await page.inputValue('#cvbasecloud')).includes('Maria Exemplo'), 'texto extraído aparecer');
  const store = calls.find(c => c.m === 'POST' && c.path.startsWith('/storage/v1/object/resumes/' + UID + '/') && c.path.endsWith('.txt'));
  assert.ok(store, 'upload direto ao Storage privado, na pasta do usuário');
  const up = apiCalls.find(c => c.path === '/api/resumes/upload'); assert.equal(up.auth, 'Bearer ' + jwt); assert.ok(up.body.path.startsWith(UID + '/'));
  // IA exige revisão e consentimento
  await page.selectOption('#cvjobcloud', 'c1');
  await page.click('text=Analisar aderência');
  await until(async () => /Revise e confirme/.test(await page.textContent('#cvcloud')), 'exigir revisão');
  await page.click('text=Salvar revisão e confirmar');
  await until(() => calls.some(c => c.m === 'PATCH' && c.path === '/rest/v1/resumes' && c.body.profile_reviewed === true && c.body.reviewed_text.includes('Maria Exemplo')), 'revisão gravada');
  await page.click('text=Analisar aderência');
  await until(async () => /consentimento/.test(await page.textContent('#cvcloud')), 'exigir consentimento');
  assert.equal(apiCalls.filter(c => c.path === '/api/jobs/match').length, 0, 'nada vai à IA sem consentimento');
  await page.check('#cvconsent'); assert.match(await page.textContent('#cvcloud'), /modelo test\/model/);
  await page.click('text=Analisar aderência');
  await page.waitForSelector('#cvanalysis');
  const m = apiCalls.find(c => c.path === '/api/jobs/match'); assert.equal(m.body.consent, true); assert.equal(m.body.job_id, 'c1'); assert.equal(m.body.resume_id, 'r1');
  const an = await page.textContent('#cvanalysis');
  for (const t of ['70.5%', 'não é probabilidade de contratação', 'Eliminatórios (avaliados à parte)', 'Não verificado', 'não foram encontradas no texto']) assert.ok(an.includes(t), 'faltou: ' + t);
  // adaptação, auditoria, aprovação
  await page.click('text=Gerar versão adaptada');
  await page.waitForSelector('#cvversion');
  assert.deepEqual(apiCalls.find(c => c.path === '/api/resumes/tailor').body.gaps, ['SQL avançado']);
  assert.match(await page.textContent('#cvdiff'), /\+ - Aumentou a conversão em 300%/);
  const audit = await page.textContent('#cvaudit'); assert.ok(audit.includes('300') && audit.includes('salesforce'), 'fatos inventados sinalizados'); assert.match(audit, /não é uma nota de nenhum sistema ATS/);
  assert.ok(await page.locator('#cvapprove').isDisabled(), 'não aprova com itens sinalizados sem confirmação');
  assert.ok(await page.locator('#cvpdf').isDisabled() && await page.locator('#cvdocx').isDisabled(), 'exportação bloqueada antes da aprovação');
  await page.check('#cvconfirm'); await page.click('#cvapprove');
  await until(() => calls.some(c => c.m === 'PATCH' && c.path === '/rest/v1/resume_versions' && c.body.status === 'aprovado'), 'aprovação gravada');
  await until(() => page.locator('#cvpdf').isEnabled(), 'exportação liberada após aprovar');
  // exportação real: PDF com texto selecionável e DOCX legível
  const [pdfDl] = await Promise.all([page.waitForEvent('download'), page.click('#cvpdf')]);
  const pdfBytes = await rf(await pdfDl.path()); assert.equal(pdfBytes.subarray(0, 5).toString(), '%PDF-');
  const { extractText, getDocumentProxy } = await import('unpdf');
  const txt = (await extractText(await getDocumentProxy(new Uint8Array(pdfBytes)), { mergePages: true })).text;
  assert.ok(txt.includes('Maria Exemplo') && txt.includes('HubSpot'), 'PDF com texto selecionável'); assert.match(pdfDl.suggestedFilename(), /^curriculo-.*\.pdf$/);
  const [docxDl] = await Promise.all([page.waitForEvent('download'), page.click('#cvdocx')]);
  const docxBytes = await rf(await docxDl.path()); assert.equal(docxBytes.subarray(0, 2).toString(), 'PK');
  const mammoth = createRequire(import.meta.url)('mammoth'); assert.ok((await mammoth.extractRawText({ buffer: docxBytes })).value.includes('Maria Exemplo'));
  if (process.env.E2E_SHOT) { await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: process.env.E2E_SHOT + '/cv-mobile.png', fullPage: true }); }
  // editar depois de aprovar invalida a aprovação
  await page.fill('#cvadapted', RESUME); assert.ok(await page.locator('#cvpdf').isDisabled(), 'editar após aprovar bloqueia exportar');
  assert.deepEqual(errors, []); await ctx.close();
});

await run('currículos: sem IA configurada, a tela avisa e o modo local não mostra o painel', async () => {
  const a = await newPage(browser, { logged: true, api: async p => (p === '/api/health' ? { status: 200, json: { ok: true, ai: { configured: false, model: null } } } : { status: 404, json: {} }) });
  await until(async () => /Sincronizado/.test(await a.page.textContent('#cloudbar')), 'carregar'); await a.page.click('[data-tab=cv]');
  await until(async () => /IA ainda não está configurada/.test(await a.page.textContent('#cvcloud')), 'aviso de IA'); await a.ctx.close();
  const b = await newPage(browser); await b.page.click('[data-tab=cv]');
  assert.equal(await b.page.locator('#cvcloud').count(), 0); assert.ok(await b.page.locator('#savecv').isVisible()); await b.ctx.close();
});

await run('sair: o painel de currículos some e o editor local volta', async () => {
  const { ctx, page } = await newPage(browser, { logged: true, api: resumeApi });
  await until(async () => /Sincronizado/.test(await page.textContent('#cloudbar')), 'carregar'); await page.click('[data-tab=cv]'); await page.waitForSelector('#cvcloud');
  await page.click('#cloudbar >> text=Sair');
  await until(async () => (await page.locator('#cvcloud').count()) === 0, 'painel sumir');
  assert.equal(await page.locator('#cvlegacy').count(), 0); assert.ok(await page.locator('#cv > #savecv').isVisible()); assert.equal(await page.locator('#cv summary').count(), 0);
  await ctx.close();
});

// ---------- radar (fase 4) ----------
const RID = '99999999-9999-4999-8999-999999999999';
const radarRows = () => {
  const jobs = [
    { id: 'rj1', radar_run_id: RID, company: 'Empresa Alfa', title: 'Analista de CRM Pleno', location: 'Rio de Janeiro', work_mode: 'hibrido', canonical_url: 'https://alfa.gupy.io/jobs/1', description: 'x', salary_info: 'R$ 5.000,00', employment_type: 'CLT', published_at: null, origin: 'radar' },
    { id: 'rj2', radar_run_id: RID, company: 'Empresa Teta', title: 'Analista de RevOps', location: 'Brasil', work_mode: 'remoto', canonical_url: 'https://teta.inhire.app/vagas/1/x', description: null, salary_info: null, employment_type: null, published_at: null, origin: 'radar' },
    { id: 'rj3', radar_run_id: RID, company: 'Empresa Beta', title: 'Analista de CRM Sênior', location: 'São Paulo', work_mode: 'hibrido', canonical_url: 'https://beta.gupy.io/jobs/2', description: 'y', salary_info: null, employment_type: null, published_at: null, origin: 'radar' },
  ];
  const m = (job_id, score, grupo, elim, extra = {}) => ({ id: 'm' + job_id, job_id, score, methodology_version: 'triagem-v1', created_at: '2026-12-15T10:00:00Z', gates: { eliminatorios: elim, grupo, geografia: { status: 'compativel', evidence: 'ok' } }, strengths: ['HubSpot'], gaps: ['SQL'], recommendation: 'rec ' + grupo, ...extra });
  return {
    jobs, matches: [m('rj1', 82.5, 'ranking', 'Sem eliminatórios identificados'), m('rj2', null, 'pendente', 'Pendente: não confirmado — inglês, gestão de pessoas'), m('rj3', 70, 'descartada', 'Geografia: Híbrido fora da cidade base com presença semanal (≈4/mês)')],
    job_validations: [{ id: 'v1', job_id: 'rj1', status: 'aberta_confirmada', evidence: 'Listada na API pública oficial (gupy)', checked_at: '2026-12-15T10:00:00Z' }, { id: 'v2', job_id: 'rj2', status: 'aberta_confirmada', evidence: 'Listada na API pública oficial (inhire)', checked_at: '2026-12-15T10:00:00Z' }, { id: 'v3', job_id: 'rj3', status: 'descartada', evidence: 'Geografia', checked_at: '2026-12-15T10:00:00Z' }],
    applications: [{ job_id: 'rj1', status: 'a_candidatar' }, { job_id: 'rj2', status: 'a_candidatar' }, { job_id: 'rj3', status: 'descartado', notes: 'Descartada pelo radar: Geografia' }],
  };
};
const radarApi = async (path, body, state) => {
  if (path === '/api/health') return { status: 200, json: { ok: true, ai: { configured: false, model: null } } };
  if (path === '/api/radar/run') {
    Object.assign(state, radarRows());
    state.radar_runs.push({ id: RID, trigger: 'manual', status: 'parcial', started_at: '2026-12-15T10:00:00Z', discovered: 9, validated: 1, pending: 1, discarded: 1, error: null });
    return { status: 200, json: { run_id: RID, status: 'parcial', elapsed_ms: 12000, counts: { discovered: 9, filtered_by_title: 2, duplicates_in_run: 1, duplicates_existing: 2, new: 3, ranking: 1, abaixo_do_corte: 0, pendente: 1, descartada: 1, not_persisted_limit: 0 }, warnings: [],
      sources: [{ name: 'Gupy CRM', provider: 'gupy', status: 'ok', discovered: 7, error: null }, { name: 'Quebrada', provider: 'lever', status: 'bloqueada', discovered: 0, error: 'acesso negado pela fonte (HTTP 403)' }], top: [] } };
  }
  if (path === '/api/jobs/validate') return { status: 200, json: { status: 'nao_confirmada', evidence: 'Página acessível (HTTP 200) sem aviso de encerramento, mas HTTP 200 não comprova inscrições abertas', http_status: 200, checked_at: '2026-12-15T10:05:00Z', method: 'pagina' } };
  if (path === '/api/jobs/describe') return { status: 422, json: { error: 'description_unavailable', message: 'A página não traz o texto da vaga (provavelmente é montada por JavaScript). Cole a descrição manualmente (origem manual).' } };
  return { status: 404, json: {} };
};

await run('radar: configurar fontes, salvar regras, pesquisar e separar ranking, pendentes e descartadas', async () => {
  const { ctx, page, calls, apiCalls, errors } = await newPage(browser, { logged: true, api: radarApi });
  await until(async () => /Sincronizado/.test(await page.textContent('#cloudbar')), 'carregar');
  await page.click('[data-tab=radarcloud]'); await page.waitForSelector('#rrun');
  await page.click('#rrules > summary');
  await page.fill('#rcity', 'Rio de Janeiro'); await page.fill('#ruf', 'rj'); await page.fill('#rinclude', 'CRM\nRevOps'); await page.fill('#rkeywords', 'HubSpot, SQL');
  await page.fill('#rmin', '70'); await page.fill('#rsalary', '4000');
  await page.click('#raddsrc'); await page.fill('#rsources input[placeholder="Nome"]', 'Gupy CRM'); await page.fill('#rsources input[placeholder^="Palavras"]', 'CRM, HubSpot');
  await page.click('#raddsrc');
  await page.locator('#rsources .rsrc').nth(1).locator('select').selectOption('carreira');
  await page.locator('#rsources .rsrc').nth(1).locator('input[placeholder="Nome"]').fill('Insegura');
  await page.locator('#rsources .rsrc').nth(1).locator('input[type=url]').fill('http://insegura.example.com/vagas');
  await page.click('#rsave');
  await until(async () => /https/.test(await page.textContent('#rrules')), 'erro de fonte insegura');
  assert.equal(rest(calls, 'POST', 'search_preferences').length, 0, 'regra inválida não é enviada');
  await page.locator('#rsources .rsrc').nth(1).locator('input[type=url]').fill('https://job-boards.greenhouse.io/acmefake');
  await page.click('#rsave');
  await until(async () => rest(calls, 'POST', 'search_preferences').length === 1, 'salvar regras');
  const saved = rest(calls, 'POST', 'search_preferences')[0].body;
  assert.equal(saved.user_id, UID); assert.equal(saved.rules.geo.home_state, 'RJ'); assert.equal(saved.rules.sources.length, 2);
  assert.deepEqual(saved.rules.sources[0].gupy.keywords, ['CRM', 'HubSpot']); assert.equal(saved.rules.sources[1].careers_url, 'https://job-boards.greenhouse.io/acmefake');
  assert.ok(!JSON.stringify(saved).includes(jwt));
  // pesquisar
  await page.click('#rrun');
  await until(async () => /Parcial/.test(await page.textContent('#rreport')), 'relatório');
  const run = apiCalls.find(c => c.path === '/api/radar/run'); assert.equal(run.auth, 'Bearer ' + jwt);
  const rep = await page.textContent('#rreport');
  assert.match(rep, /BLOQUEADA \(não indica ausência de vagas\)/); assert.match(rep, /HTTP 403/); assert.match(rep, /duplicadas 3/);
  await until(async () => (await page.locator('#rgroups > details').count()) === 4, 'grupos');
  const g = async k => page.textContent(`#rgroups details[data-grupo=${k}]`);
  const ranking = await g('ranking'), pend = await g('pendente'), desc = await g('descartada');
  assert.match(ranking, /Empresa Alfa/); assert.match(ranking, /82.5% \(triagem\)/); assert.match(ranking, /Aberta confirmada/);
  assert.ok(!/Empresa Teta|Empresa Beta/.test(ranking), 'ranking validado não mistura pendentes nem descartadas');
  assert.match(pend, /Empresa Teta/); assert.match(pend, /sem nota/); assert.match(pend, /não entram no ranking|Pendente/);
  assert.match(desc, /Empresa Beta/); assert.match(desc, /presença semanal/);
  // lista principal foi recarregada da conta
  await page.click('[data-tab=radar]'); assert.match(await page.textContent('#list'), /Empresa Alfa — Analista de CRM Pleno/);
  // revalidar: HTTP 200 não vira "aberta"
  await page.click('[data-tab=radarcloud]');
  await page.locator('#rgroups details[data-grupo=ranking] button', { hasText: 'Revalidar' }).click();
  await until(async () => /não comprova/.test(await page.textContent('#rgroups details[data-grupo=ranking]')), 'resultado da validação');
  assert.equal(apiCalls.find(c => c.path === '/api/jobs/validate').body.job_id, 'rj1');
  // descrição indisponível: orientação para colar manualmente
  await page.locator('#rgroups details[data-grupo=pendente] button', { hasText: 'Ler descrição oficial' }).click();
  await until(async () => /Cole a descrição manualmente/.test(await page.textContent('#rgroups details[data-grupo=pendente]')), 'erro da descrição');
  assert.equal(await page.locator('#rgroups details[data-grupo=ranking] button', { hasText: 'Ler descrição oficial' }).count(), 0, 'já tem descrição');
  // histórico
  assert.match(await page.textContent('#rhistory'), /manual · Parcial/);
  if (process.env.E2E_SHOT) { await page.setViewportSize({ width: 390, height: 844 }); await page.screenshot({ path: process.env.E2E_SHOT + '/radar-mobile.png', fullPage: true }); }
  assert.deepEqual(errors, []); await ctx.close();
});

await run('radar: erro da API aparece com clareza e nada é inventado; sair remove a aba', async () => {
  const { ctx, page, errors } = await newPage(browser, { logged: true, api: async p => (p === '/api/radar/run' ? { status: 429, json: { error: 'rate_limited', message: 'Aguarde cerca de 1 minuto entre pesquisas.' } } : { status: 404, json: {} }) });
  await until(async () => /Sincronizado/.test(await page.textContent('#cloudbar')), 'carregar');
  await page.click('[data-tab=radarcloud]'); await page.click('#rrun');
  await until(async () => /Aguarde cerca de 1 minuto/.test(await page.textContent('#radarcloud')), 'mensagem de limite');
  assert.equal(await page.locator('#rgroups > details').count(), 0);
  await page.click('#cloudbar >> text=Sair');
  await until(async () => (await page.locator('#radarcloud').count()) === 0, 'painel do radar sumir');
  assert.equal(await page.locator('[data-tab=radarcloud]').count(), 0); assert.ok(await page.locator('#dashboard').isVisible());
  assert.deepEqual(errors, []); await ctx.close();
});

await run('radar: sem login (modo local) não há aba de pesquisa', async () => {
  const { ctx, page } = await newPage(browser); assert.equal(await page.locator('#radarcloud').count(), 0); assert.equal(await page.locator('[data-tab=radarcloud]').count(), 0); await ctx.close();
});

await browser.close(); server.close();
for (const [s, n] of results) console.log(s === 'ok' ? '✓' : '✗', n);
process.exit(results.some(r => r[0] !== 'ok') ? 1 : 0);
