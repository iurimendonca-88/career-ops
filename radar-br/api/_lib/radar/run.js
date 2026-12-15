// Execução do radar: descoberta → normalização → filtro de título → deduplicação → eliminatórios → triagem → persistência.
// Não envia candidatura nem currículo. Todas as gravações usam o cliente do usuário (RLS).
import { HttpError } from '../http.js';
import { PROVIDERS, makeCtx, readSource, classifyError, htmlToText } from './connectors.js';
import { listingEvidence } from './validate.js';
import { toCandidate } from '../../../src/radar/candidate.js';
import { evaluateGates } from '../../../src/radar/gates.js';
import { triage, TRIAGE_VERSION, titleMatches } from '../../../src/radar/triage.js';
import { indexExisting, findDuplicate, dedupeWithin } from '../../../src/radar/dedupe.js';

const ERR = s => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, 200);

// Fonte da regra -> entrada do provider
export function toEntry(src, rules) {
  const e = { name: src.name };
  if (src.provider) e.provider = src.provider;
  if (src.careers_url) { e.careers_url = src.careers_url; if (src.provider === 'greenhouse' && !/boards-api/.test(src.careers_url)) { /* detect() do provider resolve */ } }
  if (src.gupy) {
    const kw = src.gupy.keywords?.length ? src.gupy.keywords : (rules.titles.include.length ? rules.titles.include : rules.keywords).slice(0, 10);
    e.gupy = { ...src.gupy, keywords: kw };
    e.max_pages = src.gupy.max_pages;
  }
  return e;
}

async function pool(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { for (;;) { const k = i++; if (k >= items.length) return; out[k] = await fn(items[k], k); } }));
  return out;
}

async function fetchAll(sb, table, cols, pageSize = 1000, cap = 5000) {
  const rows = [];
  for (let a = 0; a < cap; a += pageSize) {
    const { data, error } = await sb.from(table).select(cols).range(a, a + pageSize - 1);
    if (error) throw new HttpError(503, 'db_unavailable', 'Não foi possível ler suas vagas para deduplicar.');
    rows.push(...data); if (data.length < pageSize) break;
  }
  return rows;
}

export function grupoOf(g, score, minScore) {
  if (g.decision === 'descartada') return 'descartada';
  if (g.decision === 'pendente' || score == null) return 'pendente';
  return score >= minScore ? 'ranking' : 'abaixo_do_corte';
}

export function eliminatorios(g) {
  if (g.decision === 'descartada') return g.reasons.join('; ');
  if (g.decision === 'pendente') return 'Pendente: não confirmado — ' + g.unknown.join(', ');
  return 'Sem eliminatórios identificados' + (g.exception ? ' (' + g.exception + ')' : '');
}

export function recommendation(grupo, g, minScore, reasons) {
  if (grupo === 'ranking') return `Triagem por palavras-chave acima do corte (${minScore}). Revalide o anúncio e rode a análise com IA antes de decidir; nenhuma candidatura é enviada automaticamente.`;
  if (grupo === 'abaixo_do_corte') return `Triagem abaixo do corte (${minScore}).`;
  if (grupo === 'pendente') return 'Pendente: ' + (g.unknown.length ? g.unknown.join(', ') + ' não confirmado(s). ' : 'sem dados suficientes para nota. ') + 'Não entra no ranking validado.';
  return 'Descartada: ' + reasons.join('; ');
}

export function evaluate(c, rules) {
  const g = evaluateGates(c, rules), t = triage(c, rules);
  return { c, g, t, grupo: grupoOf(g, t.score, rules.min_score) };
}

export function matchRow(e, rules, userId, jobId) {
  return {
    user_id: userId, job_id: jobId, score: e.t.score, methodology_version: TRIAGE_VERSION, confidence: e.t.confidence,
    breakdown: { metodo: 'triagem por palavras-chave (sem IA, sem currículo)', dimensoes: e.t.dims, salario: e.t.salary || null },
    gates: { eliminatorios: eliminatorios(e.g), grupo: e.grupo, geografia: e.g.gates.geografia, ingles_avancado: e.g.gates.ingles_avancado, gestao_pessoas: e.g.gates.gestao_pessoas, ...(e.g.exception ? { excecao: e.g.exception } : {}) },
    strengths: e.t.strengths, gaps: e.t.gaps, recommendation: recommendation(e.grupo, e.g, rules.min_score, e.g.reasons),
  };
}

export async function runRadar({ sb, user, rules, net, trigger = 'manual', windowKey, budgetMs = 48000, now = () => new Date() }) {
  const t0 = Date.now(), deadline = t0 + budgetMs;
  const startedAt = now().toISOString();
  const sources = rules.sources.filter(s => s.enabled !== false);
  if (!sources.length) throw new HttpError(400, 'no_sources', 'Configure ao menos uma fonte nas regras do radar.');

  // 1) registra a execução (a restrição unique(user_id, window_key) garante uma por janela)
  const ins = await sb.from('radar_runs').insert({ user_id: user.id, trigger, window_key: windowKey, status: 'em_andamento', started_at: startedAt }).select('id').single();
  if (ins.error) throw new HttpError(ins.error.code === '23505' ? 409 : 503, ins.error.code === '23505' ? 'already_ran' : 'db_unavailable', ins.error.code === '23505' ? 'Já existe uma execução nesta janela.' : 'Não foi possível registrar a execução.');
  const runId = ins.data.id;

  // 2) lê as fontes
  const ctx = makeCtx({ deadline, net });
  const srcReports = [];
  const raw = [];
  await pool(sources, 4, async (src) => {
    const started = now().toISOString();
    const rep = { name: src.name, provider: src.provider || 'auto', status: 'ok', discovered: 0, error: null, started_at: started };
    try {
      const { provider, jobs, truncated } = await readSource(toEntry(src, rules), ctx);
      rep.provider = provider; rep.discovered = jobs.length;
      if (!jobs.length) rep.status = 'vazio';
      if (truncated) rep.error = 'leitura parcial: ' + ERR(truncated);
      for (const j of jobs) { const c = toCandidate(j, provider, htmlToText); if (c) raw.push({ c, src: src.name }); }
    } catch (e) { const k = classifyError(e); rep.status = k.status; rep.error = k.message; }
    rep.finished_at = now().toISOString();
    srcReports.push(rep);
  });

  // 3) filtro de título, deduplicação, eliminatórios, triagem
  const counts = { discovered: raw.length, filtered_by_title: 0, duplicates_in_run: 0, duplicates_existing: 0, new: 0, ranking: 0, abaixo_do_corte: 0, pendente: 0, descartada: 0, not_persisted_limit: 0 };
  const inc = rules.titles.include, exc = rules.titles.exclude;
  const afterTitle = [];
  for (const { c } of raw) {
    if (exc.length && titleMatches(c.title, exc)) { counts.filtered_by_title++; continue; }
    if (inc.length && !titleMatches(c.title, inc)) { counts.filtered_by_title++; continue; }
    afterTitle.push(c);
  }
  const within = dedupeWithin(afterTitle); counts.duplicates_in_run = within.duplicates;
  const existing = await fetchAll(sb, 'jobs', 'id,company,title,location,canonical_url,ats_id');
  const idx = indexExisting(existing);
  const fresh = [];
  for (const c of within.keep) { if (findDuplicate(c, idx)) counts.duplicates_existing++; else fresh.push(c); }

  const evaluated = fresh.map(c => evaluate(c, rules));
  const order = { ranking: 0, abaixo_do_corte: 1, pendente: 2, descartada: 3 };
  evaluated.sort((a, b) => order[a.grupo] - order[b.grupo] || (b.t.score ?? -1) - (a.t.score ?? -1));
  const keep = evaluated.slice(0, rules.max_new_per_run);
  counts.not_persisted_limit = evaluated.length - keep.length;
  counts.new = keep.length;
  for (const e of keep) counts[e.grupo]++;

  // 4) persistência
  const checkedAt = now().toISOString();
  const warnings = [];
  const jobRows = keep.map(({ c }) => ({
    user_id: user.id, company: c.company, title: c.title, location: c.location || null, work_mode: c.work_mode,
    onsite_frequency: c.onsite_frequency, employment_type: c.employment_type, canonical_url: c.canonical_url, ats_id: c.ats_id,
    dedupe_key: c.dedupe_key, description: c.description || null, published_at: c.published_at,
    salary_info: c.salary_info, salary_kind: c.salary_kind, origin: 'radar', radar_run_id: runId,
  }));
  const idByUrl = new Map();
  if (jobRows.length) {
    const bulk = await sb.from('jobs').insert(jobRows).select('id,canonical_url');
    if (!bulk.error) bulk.data.forEach(r => idByUrl.set(r.canonical_url, r.id));
    else for (const row of jobRows) { // conflito de unicidade em algum item: grava um a um e conta o resto como duplicado
      const one = await sb.from('jobs').insert(row).select('id,canonical_url').single();
      if (one.error) { if (one.error.code === '23505') { counts.duplicates_existing++; counts.new--; } else warnings.push('falha ao gravar uma vaga'); }
      else idByUrl.set(one.data.canonical_url, one.data.id);
    }
  }
  const saved = keep.filter(e => idByUrl.has(e.c.canonical_url));
  const child = async (table, rows, onConflict) => {
    if (!rows.length) return;
    const r = onConflict ? await sb.from(table).upsert(rows, { onConflict }) : await sb.from(table).insert(rows);
    if (r.error) warnings.push(`falha ao gravar ${table}`);
  };
  const jid = e => idByUrl.get(e.c.canonical_url);
  await child('job_sources', saved.flatMap(e => [{ user_id: user.id, job_id: jid(e), source: e.c.source, url: e.c.canonical_url, last_checked_at: checkedAt },
    ...(e.c.also || []).filter(a => a.url !== e.c.canonical_url).map(a => ({ user_id: user.id, job_id: jid(e), source: a.source, url: a.url, last_checked_at: checkedAt }))]));
  await child('job_validations', saved.map(e => e.grupo === 'descartada'
    ? { user_id: user.id, job_id: jid(e), status: 'descartada', evidence: e.g.reasons.join(' | ').slice(0, 1500), discard_reason: e.g.reasons.join(' | ').slice(0, 1500), checked_at: checkedAt }
    : { user_id: user.id, job_id: jid(e), ...listingEvidence(e.c, new Date(checkedAt)), checked_at: checkedAt }));
  await child('matches', saved.map(e => matchRow(e, rules, user.id, jid(e))), 'job_id,methodology_version');
  await child('applications', saved.map(e => e.grupo === 'descartada'
    ? { user_id: user.id, job_id: jid(e), status: 'descartado', notes: ('Descartada pelo radar: ' + e.g.reasons.join('; ')).slice(0, 1500) }
    : { user_id: user.id, job_id: jid(e), status: 'a_candidatar', notes: e.g.exception ? e.g.exception.slice(0, 1500) : null }), 'job_id');

  // 5) fecha a execução
  const bad = srcReports.filter(s => s.status === 'bloqueada' || s.status === 'falha').length;
  const okSources = srcReports.length - bad;
  const status = okSources === 0 ? 'falha' : bad > 0 ? 'parcial' : counts.discovered > 0 ? 'sucesso' : 'sucesso_vazio';
  const errorText = okSources === 0 ? 'Nenhuma fonte pôde ser lida; isso é falha de execução, não ausência de vagas.' : warnings.length ? [...new Set(warnings)].join('; ') : null;
  await sb.from('radar_run_sources').insert(srcReports.map(s => ({ user_id: user.id, run_id: runId, source: s.name.slice(0, 80), status: s.status, discovered: s.discovered, error: s.error, started_at: s.started_at, finished_at: s.finished_at })));
  await sb.from('radar_runs').update({ status, finished_at: now().toISOString(), discovered: counts.discovered, validated: counts.ranking + counts.abaixo_do_corte, discarded: counts.descartada, pending: counts.pendente, error: errorText }).eq('id', runId);
  await sb.from('audit_events').insert({ user_id: user.id, entity: 'radar_run', entity_id: runId, action: 'radar_run', detail: { trigger, status, counts, fontes: srcReports.map(s => ({ s: s.provider, st: s.status })) } });

  return {
    run_id: runId, status, window_key: windowKey, started_at: startedAt, elapsed_ms: Date.now() - t0, counts, warnings,
    sources: srcReports.map(({ name, provider, status: st, discovered, error }) => ({ name, provider, status: st, discovered, error })),
    top: saved.filter(e => e.grupo === 'ranking').slice(0, 20).map(e => ({ id: jid(e), company: e.c.company, title: e.c.title, location: e.c.location, score: e.t.score, url: e.c.canonical_url })),
    message: status === 'falha' ? errorText : null,
  };
}
