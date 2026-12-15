import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as F from './radar-fixtures.mjs';
import { normalizeRules } from '../src/radar/rules.js';
import { parseOnsiteFrequency, evaluateGates, geoGate, englishGate, peopleGate } from '../src/radar/gates.js';
import { triage, parseSalary, titleMatches } from '../src/radar/triage.js';
import { findDuplicate, indexExisting, dedupeWithin, locationsCompatible } from '../src/radar/dedupe.js';
import { toCandidate, workMode } from '../src/radar/candidate.js';
import { fromDb } from '../src/mapping.js';
import { makeCtx, readSource, classifyError, hostAllowed, htmlToText } from '../api/_lib/radar/connectors.js';
import { robotsAllows, CLOSED_RE, parseJobPostingLd, checkPage, boardVerdict, listingEvidence } from '../api/_lib/radar/validate.js';
import { runRadar } from '../api/_lib/radar/run.js';
import { makeHandler as radarRun } from '../api/radar/run.js';

const PUB = [{ address: '93.184.216.34', family: 4 }];
const RULES = normalizeRules({
  geo: { home_city: 'Rio de Janeiro', home_state: 'RJ', remote_national: true, max_onsite_per_month: 1 },
  titles: { include: ['crm', 'revops', 'growth', 'automation', 'sales ops'], exclude: ['estagi'] },
  keywords: ['HubSpot', 'workflows', 'SQL', 'segmentação'],
  exceptions: [], min_score: 70, salary_min: 4000,
  sources: [{ name: 'Gupy', provider: 'gupy', gupy: { keywords: ['crm'], since_days: 90, max_pages: 1 } }],
}).rules;

// ---------- regras ----------
test('regras: normaliza, limita e recusa fontes inseguras', () => {
  const { rules, errors } = normalizeRules({
    sources: [{ name: 'ok', careers_url: 'https://job-boards.greenhouse.io/acme/?x=1#y' }, { name: 'http', careers_url: 'http://x.com/a' }, { name: 'cred', careers_url: 'https://u:p@x.com/a' }, { name: 'porta', careers_url: 'https://x.com:8443/a' }, { name: 'sem' }, { provider: 'gupy' }, 'lixo'],
    keywords: 'a, b;c\nA', min_score: 900, geo: { max_onsite_per_month: -4 },
  });
  assert.deepEqual(rules.sources.map(s => s.name), ['ok']);
  assert.equal(rules.sources[0].careers_url, 'https://job-boards.greenhouse.io/acme');
  assert.equal(errors.length, 6);
  assert.deepEqual(rules.keywords, ['a', 'b', 'c']);
  assert.equal(rules.min_score, 100); assert.equal(rules.geo.max_onsite_per_month, 0);
  assert.equal(normalizeRules(null).rules.sources.length, 0);
  assert.equal(normalizeRules({ sources: Array.from({ length: 80 }, (_, i) => ({ name: 'n' + i, provider: 'gupy' })) }).rules.sources.length, 25);
});

// ---------- eliminatórios ----------
test('frequência presencial: semanal/quinzenal/mensal só perto de palavras de presença', () => {
  assert.equal(parseOnsiteFrequency('Modelo híbrido, presença no escritório 2 vezes por semana.').kind, 'semanal');
  assert.equal(parseOnsiteFrequency('Híbrido com presença quinzenal no escritório').perMonth, 2);
  assert.equal(parseOnsiteFrequency('Híbrido: ida ao escritório uma vez ao mês').perMonth, 1);
  assert.equal(parseOnsiteFrequency('Híbrido, 1x por mês presencial').perMonth, 1);
  assert.equal(parseOnsiteFrequency('Salário mensal compatível com o mercado'), null, 'sem contexto de presença não conta');
  assert.equal(parseOnsiteFrequency('Relatório semanal ao time de dados'), null);
});

test('geografia: híbrido semanal fora do RJ é incompatível; mensal passa; remoto nacional passa; desconhecido não é confirmado', () => {
  const base = { source: 'greenhouse', description: '' };
  assert.equal(geoGate({ ...base, work_mode: 'hibrido', location: 'São Paulo', description: 'Híbrido, presença semanal no escritório' }, RULES).status, 'incompativel');
  assert.equal(geoGate({ ...base, work_mode: 'hibrido', location: 'São Paulo', description: 'Híbrido, presença mensal no escritório' }, RULES).status, 'compativel');
  assert.equal(geoGate({ ...base, work_mode: 'hibrido', location: 'São Paulo', description: 'Modelo híbrido' }, RULES).status, 'desconhecido');
  assert.equal(geoGate({ ...base, work_mode: 'hibrido', location: 'Rio de Janeiro, RJ' }, RULES).status, 'compativel');
  assert.equal(geoGate({ ...base, work_mode: 'presencial', location: 'Curitiba' }, RULES).status, 'incompativel');
  assert.equal(geoGate({ ...base, work_mode: 'remoto', location: 'Remote - Brazil' }, RULES).status, 'compativel');
  assert.equal(geoGate({ ...base, work_mode: 'remoto', location: 'Remote - United States' }, RULES).status, 'incompativel');
  assert.equal(geoGate({ ...base, work_mode: 'remoto', location: '' }, RULES).status, 'desconhecido');
  assert.equal(geoGate({ ...base, work_mode: 'desconhecido', location: 'Rio de Janeiro' }, RULES).status, 'desconhecido');
  assert.equal(geoGate({ source: 'gupy', work_mode: 'remoto', location: 'Brasil' }, RULES).status, 'compativel');
});

test('inglês avançado: obrigatório descarta; diferencial/desejável não; sem descrição é desconhecido', () => {
  const c = d => ({ description: d });
  assert.equal(englishGate(c('Requisitos\n- Inglês avançado\n- HubSpot'), RULES).status, 'obrigatorio');
  assert.equal(englishGate(c('Requisitos\n- HubSpot\nDiferenciais\n- Inglês avançado'), RULES).status, 'desejavel');
  assert.equal(englishGate(c('Inglês fluente é desejável'), RULES).status, 'desejavel');
  assert.equal(englishGate(c('Fluent English required for global meetings'), RULES).status, 'obrigatorio');
  assert.equal(englishGate(c('Inglês intermediário e HubSpot'), RULES).status, 'nao_mencionado');
  assert.equal(englishGate(c(''), RULES).status, 'desconhecido');
  assert.equal(englishGate({ description: 'texto '.repeat(700), description_truncated: true }, RULES).status, 'desconhecido', 'descrição cortada pelo conector não prova ausência');
  assert.equal(englishGate({ description: 'texto ' + 'x '.repeat(10) + ' Inglês avançado obrigatório', description_truncated: true }, RULES).status, 'obrigatorio');
  assert.equal(englishGate(c('Diferenciais: Inglês avançado.\nRequisitos: HubSpot'), RULES).status, 'desejavel');
  assert.equal(englishGate(c('Atuar com HubSpot. Requisitos HubSpot e SQL. Diferenciais Inglês avançado. Benefícios VR'), RULES).status, 'desejavel', 'texto achatado em uma linha também separa as seções');
  assert.equal(englishGate(c('Atuar com HubSpot. Requisitos Inglês avançado e SQL. Diferenciais Power BI.'), RULES).status, 'obrigatorio');
  assert.equal(englishGate(c('Inglês avançado'), { ...RULES, gates: { english_advanced: false } }).status, 'nao_mencionado');
});

test('gestão de pessoas: explícita descarta; gestão de ferramentas/processos é aceitável; cargo de coordenação sem texto é pendente', () => {
  assert.equal(peopleGate({ title: 'Coordenador de CRM', description: 'Requisitos\n- Gestão de pessoas e liderança de equipes' }, RULES).status, 'obrigatorio');
  assert.equal(peopleGate({ title: 'Coordenador de CRM', description: 'Gestão técnica de ferramentas, processos e integrações HubSpot' }, RULES).status, 'nao_mencionado');
  assert.equal(peopleGate({ title: 'Coordenador de CRM', description: '' }, RULES).status, 'desconhecido');
  assert.equal(peopleGate({ title: 'Coordenador de CRM', description: 'Texto sem menção.' }, RULES).status, 'desconhecido');
  assert.equal(peopleGate({ title: 'Analista de CRM', description: 'HubSpot.' }, RULES).status, 'nao_mencionado');
  assert.equal(peopleGate({ title: 'Analista', description: 'Desejável: gestão de pessoas' }, RULES).status, 'desejavel');
});

test('decisão: eliminatório prevalece sobre nota; exceção explícita fica registrada; desconhecido = pendente', () => {
  const c = { company: 'Empresa Eta', title: 'Analista de CRM', work_mode: 'remoto', location: 'Brasil', source: 'gupy', description: 'Requisitos\n- Inglês avançado obrigatório' };
  assert.equal(evaluateGates(c, RULES).decision, 'descartada');
  const withExc = { ...RULES, exceptions: [{ company: 'empresa éta', note: 'decisão do usuário' }] };
  const e = evaluateGates(c, withExc);
  assert.equal(e.decision, 'ok'); assert.match(e.exception, /Exceção explícita.*empresa éta.*decisão do usuário.*Inglês avançado/s);
  assert.equal(evaluateGates({ ...c, description: '' }, RULES).decision, 'pendente');
  assert.equal(evaluateGates({ ...c, description: 'HubSpot e workflows.' }, RULES).decision, 'ok');
});

// ---------- triagem ----------
test('triagem: pontua só o que mede; salário só se informado; nunca inventa', () => {
  const t = triage({ title: 'Analista de CRM Pleno', description: 'HubSpot, workflows e segmentação. Salário: R$ 5.000,00 a R$ 6.500,00.' }, RULES);
  assert.equal(t.dims.tecnica.score, 75); assert.equal(t.dims.senioridade.score, 100); assert.equal(t.dims.remuneracao.score, 100);
  assert.equal(t.score, Math.round(10 * (75 * 40 + 100 * 15 + 100 * 10) / 65) / 10);
  assert.equal(t.confidence, 'media');
  const sem = triage({ title: 'Analista de CRM', description: '' }, RULES);
  assert.equal(sem.dims.remuneracao, undefined); assert.equal(sem.confidence, 'baixa');
  assert.equal(triage({ title: 'x', description: 'y' }, { ...RULES, keywords: [], titles: { include: [], exclude: [] } }).score, null);
  assert.equal(parseSalary('Vale refeição R$ 30,00 por dia'), null, 'R$ fora de contexto de salário não vale');
  assert.equal(parseSalary('Remuneração: R$ 4.200,50').min, 4200.5);
  assert.equal(titleMatches('Analista de Segmentação', ['segmentacao']), true);
  assert.equal(titleMatches('Analista Java', ['crm']), false);
});

// ---------- deduplicação ----------
test('dedupe: URL canônica, ID do ATS, empresa+cargo+local compatível; vaga nova da mesma empresa passa', () => {
  const ex = indexExisting([{ id: '1', company: 'Empresa Alfa', title: 'Analista de CRM Pleno', location: 'Rio de Janeiro', canonical_url: 'https://empresaalfa.gupy.io/jobs/1001', ats_id: null },
    { id: '2', company: 'Acme', title: 'RevOps', location: null, canonical_url: 'https://x.com/b', ats_id: 'greenhouse:acme:9' }]);
  const mk = o => ({ company: 'Empresa Alfa', title: 'Analista de CRM Pleno', location: 'Rio de Janeiro, RJ', canonical_url: 'https://outro.com/z', ats_id: null, ...o });
  assert.equal(findDuplicate(mk({ canonical_url: 'https://empresaalfa.gupy.io/jobs/1001' }), ex).reason, 'url');
  assert.equal(findDuplicate(mk({ company: 'Acme', title: 'x', ats_id: 'greenhouse:acme:9' }), ex).reason, 'ats_id');
  assert.equal(findDuplicate(mk({}), ex).reason, 'empresa+cargo+local');
  assert.equal(findDuplicate(mk({ location: 'Curitiba' }), ex), null, 'mesma empresa/cargo em outro local é outra vaga');
  assert.equal(findDuplicate(mk({ title: 'Analista de CRM Sênior' }), ex), null, 'vaga distinta na mesma empresa é elegível');
  assert.equal(locationsCompatible({ location: '' }, { location: 'X' }), true);
  const w = dedupeWithin([mk({ canonical_url: 'https://a/1', source: 'gupy' }), mk({ canonical_url: 'https://b/2', source: 'lever' })]);
  assert.equal(w.keep.length, 1); assert.equal(w.duplicates, 1); assert.equal(w.keep[0].also[0].source, 'lever');
});

// ---------- candidato ----------
test('candidato: modalidade só com indício explícito; descrição HTML vira texto; sem URL https é recusado', () => {
  assert.equal(workMode({ workplaceType: 'hybrid' }), 'hibrido');
  assert.equal(workMode({ location: 'Híbrido, Rio de Janeiro' }), 'hibrido');
  assert.equal(workMode({ title: 'x', description: 'Trabalho 100% remoto' }), 'remoto');
  assert.equal(workMode({ title: 'x', description: 'texto qualquer' }), 'desconhecido');
  assert.equal(workMode({ title: 'x', description: 'Remoto ou híbrido' }), 'hibrido');
  const c = toCandidate({ title: ' Analista ', url: 'https://a.gupy.io/jobs/1?utm_source=z#h', company: 'Alfa', location: 'Híbrido, Rio de Janeiro, RJ', description: '<p>Olá&nbsp;<b>mundo</b></p><ul><li>HubSpot</li></ul> Salário: R$ 5.000', postedAt: 1797000000000, listingIdentity: { ats_provider: 'greenhouse', board_slug: 'x', posting_id: '9' } }, 'gupy', htmlToText);
  assert.equal(c.canonical_url, 'https://a.gupy.io/jobs/1'); assert.equal(c.location, 'Rio de Janeiro, RJ'); assert.equal(c.work_mode, 'hibrido');
  assert.ok(!/<p>|<b>/.test(c.description)); assert.equal(c.ats_id, 'greenhouse:x:9'); assert.equal(c.salary_kind, 'informado');
  assert.equal(toCandidate({ title: 'x', url: 'http://a.com/1', company: 'y' }, 'gupy'), null);
  assert.equal(toCandidate({ title: 'x', url: 'https://a.com/1', company: '' }, 'gupy'), null);
});

test('mapeamento: híbrido no Rio aparece como "Rio de Janeiro", não como "fora do RJ"', () => {
  const base = { company: 'A', title: 'B', canonical_url: 'https://a.com/1', published_at: null, onsite_frequency: null };
  assert.equal(fromDb({ ...base, work_mode: 'hibrido', location: 'Rio de Janeiro, RJ' }).mode, 'Rio de Janeiro');
  assert.equal(fromDb({ ...base, work_mode: 'hibrido', location: 'São Paulo' }).mode, 'Híbrido fora do RJ');
  assert.equal(fromDb({ ...base, work_mode: 'desconhecido', location: 'Rio de Janeiro, RJ' }).mode, 'Não confirmada');
});

// ---------- conectores sobre o transporte seguro ----------
function transportFor(hits = []) {
  return async ({ url }) => {
    hits.push(url.href); const h = url.hostname; let body;
    if (h === 'portal.gupy.io') body = Number(url.searchParams.get('offset')) > 0 ? { data: [] } : F.GUPY;
    else if (h === 'boards-api.greenhouse.io') body = F.GREENHOUSE;
    else if (h === 'api.inhire.app') body = F.INHIRE;
    else if (h === 'api.lever.co') body = F.LEVER;
    else return { status: 404, headers: {}, body: Buffer.from('nf') };
    return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(body)) };
  };
}
const net = (hits) => ({ lookup: async () => PUB, transport: transportFor(hits) });

test('conectores do motor (vendorizados) leem as 4 fontes pelo transporte seguro', async () => {
  const hits = [], ctx = makeCtx({ deadline: Date.now() + 30000, net: net(hits) });
  const g = await readSource({ name: 'Gupy', provider: 'gupy', gupy: { keywords: ['crm'], since_days: 90 }, max_pages: 1 }, ctx);
  assert.equal(g.provider, 'gupy'); assert.equal(g.jobs.length, 7);
  const gh = await readSource({ name: 'Acme', careers_url: 'https://job-boards.greenhouse.io/acmefake' }, ctx);
  assert.equal(gh.provider, 'greenhouse'); assert.equal(gh.jobs[0].listingIdentity.board_slug, 'acmefake');
  const ih = await readSource({ name: 'T', careers_url: 'https://tenantfake.inhire.app' }, ctx);
  assert.equal(ih.jobs.length, 1, 'vaga não publicada é descartada pelo provider');
  const lv = await readSource({ name: 'L', careers_url: 'https://jobs.lever.co/leverfake' }, ctx);
  assert.equal(lv.provider, 'lever'); assert.equal(lv.jobs.length, 1);
  assert.ok(hits.every(u => u.startsWith('https://')));
  await assert.rejects(readSource({ name: 'x', careers_url: 'https://exemplo.com/vagas' }, ctx), /provedor não reconhecido/);
});

test('conectores: host fora da lista dos ATS, redirecionamento e HTTP 403/429 viram erro classificado', async () => {
  const ctx = makeCtx({ deadline: Date.now() + 30000, net: net() });
  await assert.rejects(ctx.fetchJson('https://evil.example.com/x'), e => e.code === 'blocked_url');
  assert.equal(hostAllowed('portal.gupy.io'), true); assert.equal(hostAllowed('gupy.io.evil.com'), false);
  const blocked = makeCtx({ deadline: Date.now() + 30000, net: { lookup: async () => PUB, transport: async () => ({ status: 403, headers: {}, body: Buffer.alloc(0) }) } });
  const err = await readSource({ name: 'GH', careers_url: 'https://job-boards.greenhouse.io/acmefake' }, blocked).catch(e => e);
  assert.equal(classifyError(err).status, 'bloqueada');
  const redir = makeCtx({ deadline: Date.now() + 30000, net: { lookup: async () => PUB, transport: async () => ({ status: 302, headers: { location: 'https://169.254.169.254/' }, body: Buffer.alloc(0) }) } });
  const e2 = await readSource({ name: 'GH', careers_url: 'https://job-boards.greenhouse.io/acmefake' }, redir).catch(e => e);
  assert.equal(classifyError(e2).status, 'falha'); assert.ok(!/169\.254/.test(classifyError(e2).message));
  assert.equal(classifyError(Object.assign(new Error('x'), { status: 404 })).status, 'falha');
  assert.equal(classifyError(Object.assign(new Error('x'), { code: 'timeout' })).status, 'falha');
});

test('conectores: o orçamento de tempo corta a leitura em vez de pendurar', async () => {
  const ctx = makeCtx({ deadline: Date.now() + 800, net: net() });
  await assert.rejects(ctx.fetchJson('https://portal.gupy.io/api/job-search/jobs'), e => e.code === 'timeout');
});

// ---------- validação de vigência ----------
test('robots.txt: grupo *, Allow/Disallow mais específico, curingas', () => {
  const r = 'User-agent: *\nDisallow: /vagas/privadas\nAllow: /vagas/privadas/ok\nDisallow: /*.pdf$\n\nUser-agent: careeropsbr\nDisallow: /bloqueado';
  assert.equal(robotsAllows(r, '/vagas/1'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /vagas/privadas\nAllow: /vagas/privadas/ok', '/vagas/privadas/x'), false);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /vagas/privadas\nAllow: /vagas/privadas/ok', '/vagas/privadas/ok'), true);
  assert.equal(robotsAllows('User-agent: *\nDisallow: /*.pdf$', '/a/b.pdf'), false);
  assert.equal(robotsAllows(r, '/bloqueado/1'), false, 'grupo do nosso agente tem precedência');
  assert.equal(robotsAllows('User-agent: *\nDisallow: /', '/qualquer'), false);
  assert.equal(robotsAllows('', '/x'), true);
});

const pageNet = (routes) => ({ lookup: async () => PUB, transport: async ({ url }) => {
  const r = routes[url.pathname]; if (!r) return { status: 404, headers: { 'content-type': 'text/html' }, body: Buffer.from('nf') };
  return { status: r.status ?? 200, headers: { 'content-type': r.type || 'text/html' }, body: Buffer.from(r.body ?? '') };
} });
const JOB = { canonical_url: 'https://empresa.example.com/vagas/1', title: 'Analista de CRM' };

test('vigência: 200 sozinho não comprova; 404/410 encerra; 403/429 é bloqueio, não encerramento; marcadores de encerramento; JSON-LD', async () => {
  const robots = { '/robots.txt': { type: 'text/plain', body: 'User-agent: *\nAllow: /' } };
  const run = (page, extra = {}) => checkPage(JOB, { net: pageNet({ ...robots, '/vagas/1': page, ...extra }) });
  const a = await run({ body: '<html><h1>Analista de CRM</h1><button>Candidatar-se</button></html>' });
  assert.equal(a.status, 'nao_confirmada'); assert.match(a.evidence, /não comprova/);
  assert.equal((await run({ status: 404 })).status, 'encerrada');
  assert.equal((await run({ status: 410 })).status, 'encerrada');
  for (const s of [401, 403, 429]) { const r = await run({ status: s }); assert.equal(r.status, 'acesso_bloqueado'); assert.match(r.evidence, /NÃO prova/); }
  assert.equal((await run({ status: 503 })).status, 'nao_confirmada');
  const closed = await run({ body: '<p>Esta vaga foi encerrada. Obrigado pelo interesse.</p>' });
  assert.equal(closed.status, 'encerrada'); assert.match(closed.evidence, /encerrada/);
  assert.equal((await run({ body: '<p>This job has expired</p>' })).status, 'encerrada');
  const ld = d => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'JobPosting', title: 'x', validThrough: d, description: 'D' })}</script>`;
  assert.equal((await run({ body: ld('2099-01-01T00:00:00Z') })).status, 'aberta_confirmada');
  assert.equal((await run({ body: ld('2020-01-01T00:00:00Z') })).status, 'encerrada');
  assert.ok(parseJobPostingLd(ld('2099-01-01')));
  assert.ok(CLOSED_RE.test('Inscrições encerradas'));
});

test('vigência: robots.txt que proíbe NÃO é contornado (acesso bloqueado, sem abrir a página)', async () => {
  let opened = false;
  const n = { lookup: async () => PUB, transport: async ({ url }) => {
    if (url.pathname === '/robots.txt') return { status: 200, headers: { 'content-type': 'text/plain' }, body: Buffer.from('User-agent: *\nDisallow: /vagas') };
    opened = true; return { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('x') };
  } };
  const r = await checkPage(JOB, { net: n });
  assert.equal(r.status, 'acesso_bloqueado'); assert.equal(opened, false);
  const n2 = { lookup: async () => PUB, transport: async ({ url }) => (url.pathname === '/robots.txt' ? { status: 403, headers: {}, body: Buffer.alloc(0) } : (opened = true, { status: 200, headers: { 'content-type': 'text/html' }, body: Buffer.from('x') })) };
  opened = false; assert.equal((await checkPage(JOB, { net: n2 })).status, 'acesso_bloqueado'); assert.equal(opened, false);
});

test('vigência: destino privado/URL insegura nunca é aberta', async () => {
  const r = await checkPage({ canonical_url: 'https://interno.example.com/v' }, { net: { lookup: async () => [{ address: '10.0.0.7', family: 4 }], transport: async () => { throw new Error('não deveria conectar'); } } });
  assert.equal(r.status, 'nao_confirmada'); assert.match(r.evidence, /política de segurança|robots/);
});

test('quadro oficial: presente = aberta; ausente de quadro completo = encerrada; ausente de quadro parcial = não confirmada', () => {
  const cand = { ats_id: 'greenhouse:acme:7', canonical_url: 'https://x/7', source: 'greenhouse' };
  assert.equal(boardVerdict(cand, [{ ats_id: 'greenhouse:acme:7' }], null).status, 'aberta_confirmada');
  assert.equal(boardVerdict(cand, [{ ats_id: 'greenhouse:acme:8' }], null).status, 'encerrada');
  assert.equal(boardVerdict(cand, [{ ats_id: 'greenhouse:acme:8' }], 'cap de páginas').status, 'nao_confirmada');
  assert.equal(listingEvidence({ source: 'gupy' }).status, 'aberta_confirmada');
});

// ---------- execução completa com Supabase em memória ----------
import { makeDb, U1, U2 } from './fakedb.mjs';

const asUser = (db, id) => db.client({ id });

test('radar: execução completa — ranking, pendentes, descartadas, duplicadas, fontes e persistência', async () => {
  const db = makeDb();
  db.w.jobs.push({ id: 'existente', user_id: U1, company: 'Empresa Epsilon', title: 'Analista de CRM Remoto', location: null, canonical_url: 'https://empresaepsilon.gupy.io/jobs/1005', ats_id: null, dedupe_key: 'x' });
  const rules = normalizeRules({ ...RULES, sources: [
    { name: 'Gupy CRM', provider: 'gupy', gupy: { keywords: ['crm'], since_days: 90, max_pages: 1 } },
    { name: 'Acme', careers_url: 'https://job-boards.greenhouse.io/acmefake' },
    { name: 'Tenant', careers_url: 'https://tenantfake.inhire.app' },
    { name: 'Quebrada', careers_url: 'https://jobs.lever.co/naoexiste' },
  ] }).rules;
  const transport = async ({ url }) => {
    if (url.pathname.includes('naoexiste')) return { status: 403, headers: {}, body: Buffer.alloc(0) };
    return transportFor()({ url });
  };
  const rep = await runRadar({ sb: asUser(db, U1), user: { id: U1 }, rules, net: { lookup: async () => PUB, transport }, windowKey: 'manual-teste-1' });
  const c = rep.counts;
  assert.equal(rep.status, 'parcial', 'uma fonte bloqueada torna a execução parcial, nunca "sem vagas"');
  assert.deepEqual(rep.sources.map(s => [s.name, s.status]).sort(), [['Acme', 'ok'], ['Gupy CRM', 'ok'], ['Quebrada', 'bloqueada'], ['Tenant', 'ok']]);
  assert.match(rep.sources.find(s => s.name === 'Quebrada').error, /403/);
  assert.equal(c.discovered, 7 + 2 + 1);
  assert.equal(c.duplicates_in_run, 1, 'mesma vaga com utm_* conta uma vez');
  assert.equal(c.duplicates_existing, 1, 'já cadastrada (Epsilon) não volta');
  assert.equal(c.filtered_by_title, 1, 'só "Desenvolvedor Java" está fora dos cargos-alvo');
  // Alfa: híbrido no Rio, inglês só como diferencial, salário informado ≥ corte -> ranking
  const jobs = db.w.jobs.filter(j => j.origin === 'radar');
  const byTitle = t => jobs.find(j => j.title === t && /Alfa|Beta|Gama|Delta|Acme|Tenant/.test(j.company + j.canonical_url) || j.title === t);
  const alfa = jobs.find(j => j.company === 'Empresa Alfa'), beta = jobs.find(j => j.company === 'Empresa Beta');
  const gama = jobs.find(j => j.company === 'Empresa Gama'), delta = jobs.find(j => j.company === 'Empresa Delta');
  const grupo = j => db.w.matches.find(m => m.job_id === j.id).gates.grupo;
  assert.equal(grupo(alfa), 'ranking');
  assert.equal(grupo(beta), 'descartada'); assert.match(db.w.matches.find(m => m.job_id === beta.id).gates.eliminatorios, /semanal/);
  assert.equal(grupo(gama), 'descartada'); assert.match(db.w.matches.find(m => m.job_id === gama.id).gates.eliminatorios, /Inglês avançado/);
  assert.equal(grupo(delta), 'descartada'); assert.match(db.w.matches.find(m => m.job_id === delta.id).gates.eliminatorios, /Gestão de pessoas/);
  void byTitle;
  assert.ok(!jobs.some(j => j.title === 'Desenvolvedor Java'), 'fora dos cargos-alvo: não é persistida');
  // descartadas: validação "descartada", candidatura "descartado" com motivo; nunca misturadas ao ranking
  const vb = db.w.job_validations.find(v => v.job_id === beta.id); assert.equal(vb.status, 'descartada'); assert.ok(vb.discard_reason);
  assert.equal(db.w.applications.find(a => a.job_id === beta.id).status, 'descartado');
  assert.match(db.w.applications.find(a => a.job_id === beta.id).notes, /Descartada pelo radar/);
  const va = db.w.job_validations.find(v => v.job_id === alfa.id); assert.equal(va.status, 'aberta_confirmada'); assert.match(va.evidence, /API pública oficial/);
  assert.equal(db.w.applications.find(a => a.job_id === alfa.id).status, 'a_candidatar');
  // InHire não traz descrição: gates desconhecidos => pendente, fora do ranking
  const ih = jobs.find(j => j.canonical_url.includes('inhire.app')); assert.equal(grupo(ih), 'pendente');
  assert.match(db.w.matches.find(m => m.job_id === ih.id).gates.eliminatorios, /^Pendente/);
  // RevOps Analyst (Greenhouse): "Remote - Brazil", HubSpot, sem inglês exigido
  const gh = jobs.find(j => j.canonical_url.includes('greenhouse.io') && j.title === 'RevOps Analyst'); assert.ok(gh);
  assert.ok(!jobs.some(j => j.title === 'RevOps Manager' && grupo(j) === 'ranking'), 'remoto restrito aos EUA não entra no ranking');
  // metodologia, vínculo com a execução, auditoria sem conteúdo
  assert.ok(db.w.matches.every(m => m.methodology_version === 'triagem-v1'));
  assert.ok(jobs.every(j => j.radar_run_id === rep.run_id && j.user_id === U1));
  const run = db.w.radar_runs[0]; assert.equal(run.status, 'parcial'); assert.equal(run.discovered, c.discovered); assert.ok(run.finished_at);
  assert.equal(db.w.radar_run_sources.length, 4);
  const ev = db.w.audit_events.at(-1); assert.equal(ev.action, 'radar_run'); assert.ok(!/HubSpot|Alfa|gupy\.io/.test(JSON.stringify(ev.detail)));
  assert.equal(rep.top.length, c.ranking); assert.ok(rep.top.every(t => t.score >= rules.min_score));
});

test('radar: reexecutar não duplica nada (idempotente por dedupe)', async () => {
  const db = makeDb(), rules = normalizeRules({ ...RULES }).rules;
  const mk = (k) => runRadar({ sb: asUser(db, U1), user: { id: U1 }, rules, net: net(), windowKey: 'manual-' + k });
  const r1 = await mk(1), n1 = db.w.jobs.length;
  const r2 = await mk(2);
  assert.ok(n1 > 0); assert.equal(db.w.jobs.length, n1); assert.equal(r2.counts.new, 0); assert.ok(r2.counts.duplicates_existing >= r1.counts.new);
  assert.equal(r2.status, 'sucesso');
});

test('radar: todas as fontes falham => falha de execução (não "nenhuma vaga"); fonte vazia => sucesso_vazio', async () => {
  const db = makeDb(), rules = normalizeRules({ ...RULES, sources: [{ name: 'A', careers_url: 'https://job-boards.greenhouse.io/x' }, { name: 'B', careers_url: 'https://jobs.lever.co/y' }] }).rules;
  const down = { lookup: async () => PUB, transport: async () => ({ status: 503, headers: {}, body: Buffer.alloc(0) }) };
  const r = await runRadar({ sb: asUser(db, U1), user: { id: U1 }, rules, net: down, windowKey: 'manual-f1', budgetMs: 40000 });
  assert.equal(r.status, 'falha'); assert.match(r.message, /falha de execução, não ausência de vagas/);
  assert.equal(db.w.radar_runs[0].status, 'falha'); assert.equal(db.w.jobs.length, 0);
  const empty = { lookup: async () => PUB, transport: async () => ({ status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"jobs":[]}') }) };
  const r2 = await runRadar({ sb: asUser(db, U1), user: { id: U1 }, rules: normalizeRules({ ...RULES, sources: [{ name: 'A', careers_url: 'https://job-boards.greenhouse.io/x' }] }).rules, net: empty, windowKey: 'manual-f2' });
  assert.equal(r2.status, 'sucesso_vazio'); assert.equal(r2.sources[0].status, 'vazio');
});

test('radar: dados de um usuário nunca entram na deduplicação nem no resultado de outro', async () => {
  const db = makeDb();
  db.w.jobs.push({ id: 'do-outro', user_id: U2, company: 'Empresa Alfa', title: 'Analista de CRM Pleno', location: 'Rio de Janeiro', canonical_url: 'https://empresaalfa.gupy.io/jobs/1001', ats_id: null, dedupe_key: 'k' });
  const r = await runRadar({ sb: asUser(db, U1), user: { id: U1 }, rules: RULES, net: net(), windowKey: 'manual-iso' });
  assert.ok(db.w.jobs.some(j => j.user_id === U1 && j.company === 'Empresa Alfa'), 'o usuário 1 recebe a vaga mesmo que o 2 já a tenha');
  assert.ok(db.w.jobs.filter(j => j.user_id === U1).every(j => j.user_id === U1));
  assert.equal(db.w.jobs.filter(j => j.user_id === U2).length, 1); void r;
});

test('radar: limite por execução e janela única', async () => {
  const db = makeDb(), rules = normalizeRules({ ...RULES, max_new_per_run: 10 }).rules;
  const many = { data: Array.from({ length: 30 }, (_, i) => ({ name: 'Analista de CRM ' + i, jobUrl: `https://emp${i}.gupy.io/jobs/${i}`, careerPageName: 'Emp ' + i, city: '', state: '', country: 'Brasil', workplaceType: 'remote', publishedDate: '2026-12-01T00:00:00Z', description: 'HubSpot workflows SQL segmentação.' })) };
  const tr = async ({ url }) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(JSON.stringify(Number(url.searchParams.get('offset')) > 0 ? { data: [] } : many)) });
  const r = await runRadar({ sb: asUser(db, U1), user: { id: U1 }, rules, net: { lookup: async () => PUB, transport: tr }, windowKey: 'w1' });
  assert.equal(r.counts.new, 10); assert.equal(r.counts.not_persisted_limit, 20); assert.equal(db.w.jobs.length, 10);
  await assert.rejects(runRadar({ sb: asUser(db, U1), user: { id: U1 }, rules, net: net(), windowKey: 'w1' }), e => e.status === 409);
  await assert.rejects(runRadar({ sb: asUser(db, U1), user: { id: U1 }, rules: normalizeRules({}).rules, net: net(), windowKey: 'w2' }), e => e.code === 'no_sources');
});

// ---------- endpoint ----------
const call = async (db, { token = 'a.b.c', user = U1, prefs, now, budget } = {}) => {
  if (prefs !== undefined) db.w.search_preferences.push({ user_id: user, rules: prefs });
  const deps = { env: { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_ANON_KEY: 'k' }, createClient: (_u, _k, o) => db.client(o.global.headers.Authorization.includes('a.b.c') ? { id: user } : null), net: net(), now, budgetMs: budget };
  const out = { headers: {} }, res = { statusCode: 200, setHeader: (k, v) => (out.headers[k] = v), end: s => (out.text = s) };
  await radarRun(deps)({ method: 'POST', headers: token ? { authorization: 'Bearer ' + token } : {}, body: {} }, res);
  return { status: res.statusCode, json: JSON.parse(out.text) };
};

test('endpoint /api/radar/run: exige sessão, valida regras, limita frequência e não vaza erro interno', async () => {
  const db = makeDb();
  assert.equal((await call(db, { token: null })).status, 401);
  assert.equal((await call(db, { prefs: undefined })).json.error, 'no_sources');
  const r1 = await call(db, { prefs: RULES });
  assert.equal(r1.status, 200, JSON.stringify(r1.json)); assert.ok(r1.json.counts.new > 0);
  assert.equal((await call(db)).status, 429, 'duas pesquisas em sequência');
  assert.equal(db.w.audit_events.filter(e => e.action === 'radar_run_start').length, 1, 'só a pesquisa que rodou conta; a recusada e a sem fontes não');
  const bad = makeDb(); bad.w.search_preferences.push({ user_id: U1, rules: { sources: [{ name: 'x', careers_url: 'http://insegura.com' }] } });
  const r = await call(bad); assert.equal(r.status, 400); assert.equal(r.json.error, 'invalid_rules');
});

test('endpoint /api/radar/run: limite diário e execução em andamento', async () => {
  const db = makeDb(), t = new Date('2026-12-15T12:00:00Z');
  for (let i = 0; i < 12; i++) db.w.audit_events.push({ user_id: U1, action: 'radar_run_start', created_at: new Date(t.getTime() - (10 + i) * 600e3).toISOString() });
  assert.equal((await call(db, { prefs: RULES, now: () => t })).status, 429);
  const db2 = makeDb(); db2.w.radar_runs.push({ id: 'r', user_id: U1, status: 'em_andamento', started_at: new Date(t.getTime() - 60e3).toISOString() });
  assert.equal((await call(db2, { prefs: RULES, now: () => t })).status, 409);
  const db3 = makeDb(); db3.w.radar_runs.push({ id: 'r', user_id: U1, status: 'em_andamento', started_at: new Date(t.getTime() - 20 * 60e3).toISOString() });
  assert.equal((await call(db3, { prefs: RULES, now: () => t })).status, 200, 'execução travada há muito tempo não bloqueia para sempre');
});
