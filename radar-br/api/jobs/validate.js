import { route, send, readBody, HttpError, realDeps } from '../_lib/http.js';
import { authenticate } from '../_lib/auth.js';
import { PROVIDERS, makeCtx, readSource, htmlToText } from '../_lib/radar/connectors.js';
import { checkPage, boardVerdict } from '../_lib/radar/validate.js';
import { toCandidate } from '../../src/radar/candidate.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9][a-z0-9_-]{0,60}$/i;
const PER_HOUR = 40;

// Entrada do provider para reler o quadro oficial de uma vaga cujo ats_id é "provedor:quadro:id".
export function boardEntry(atsId) {
  const [p, slug] = String(atsId || '').split(':');
  if (!SLUG.test(slug || '')) return null;
  if (p === 'greenhouse') return { name: slug, provider: p, api: `https://boards-api.greenhouse.io/v1/boards/${slug}/jobs` };
  if (p === 'lever') return { name: slug, provider: p, careers_url: `https://jobs.lever.co/${slug}` };
  if (p === 'ashby') return { name: slug, provider: p, careers_url: `https://jobs.ashbyhq.com/${slug}` };
  if (p === 'inhire') return { name: slug, provider: p, careers_url: `https://${slug}.inhire.app` };
  return null;
}

export const makeHandler = deps => route(['POST'], async (req, res) => {
  const { sb, user } = await authenticate(req, deps);
  const body = await readBody(req, 2000);
  if (!UUID.test(String(body.job_id || ''))) throw new HttpError(400, 'bad_request', 'Informe job_id.');
  const now = deps.now || (() => new Date());
  const ev = await sb.from('audit_events').select('id', { count: 'exact', head: true }).eq('action', 'job_validate').gte('created_at', new Date(now().getTime() - 3600e3).toISOString());
  if (ev.error) throw new HttpError(503, 'db_unavailable', 'Não foi possível verificar o limite de uso.');
  if ((ev.count ?? 0) >= PER_HOUR) throw new HttpError(429, 'rate_limited', `Limite de ${PER_HOUR} validações por hora atingido.`);
  const jr = await sb.from('jobs').select('id,company,title,location,canonical_url,ats_id').eq('id', body.job_id).maybeSingle();
  if (jr.error) throw new HttpError(503, 'db_unavailable', 'Não foi possível ler a vaga.');
  if (!jr.data) throw new HttpError(404, 'not_found', 'Vaga não encontrada.');
  const job = jr.data;
  await sb.from('audit_events').insert({ user_id: user.id, entity: 'job', entity_id: job.id, action: 'job_validate', detail: {} });

  let verdict = null, method = 'pagina';
  const entry = boardEntry(job.ats_id);
  if (entry && PROVIDERS[entry.provider]) {
    try {
      const ctx = makeCtx({ deadline: Date.now() + 25000, net: deps.net });
      const { provider, jobs, truncated } = await readSource(entry, ctx);
      const cands = jobs.map(j => toCandidate(j, provider, htmlToText)).filter(Boolean);
      verdict = boardVerdict({ ats_id: job.ats_id, canonical_url: job.canonical_url, source: provider }, cands, truncated, now());
      method = 'quadro_oficial';
    } catch { verdict = null; /* cai para a verificação da página */ }
  }
  if (!verdict) verdict = await checkPage(job, { net: deps.net, now: now() });
  const row = { user_id: user.id, job_id: job.id, status: verdict.status, evidence: String(verdict.evidence).slice(0, 1500), http_status: verdict.http_status ?? null, checked_at: now().toISOString() };
  const ins = await sb.from('job_validations').insert(row);
  if (ins.error) throw new HttpError(503, 'db_unavailable', 'Não foi possível registrar a validação.');
  await sb.from('job_sources').update({ last_checked_at: row.checked_at }).eq('job_id', job.id);
  send(res, 200, { status: row.status, evidence: row.evidence, http_status: row.http_status, checked_at: row.checked_at, method });
});
export default async (req, res) => makeHandler(await realDeps())(req, res);
