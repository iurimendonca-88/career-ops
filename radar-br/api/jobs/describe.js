import { route, send, readBody, HttpError, realDeps } from '../_lib/http.js';
import { authenticate } from '../_lib/auth.js';
import { htmlToText } from '../_lib/radar/connectors.js';
import { robotsCheck, parseJobPostingLd } from '../_lib/radar/validate.js';
import { evaluate, matchRow } from '../_lib/radar/run.js';
import { safeFetch } from '../_lib/net.js';
import { htmlWithLines } from '../../src/radar/candidate.js';
import { normalizeRules } from '../../src/radar/rules.js';
import { workMode } from '../../src/radar/candidate.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PER_HOUR = 40, MIN_CHARS = 300;

// Texto da vaga a partir do HTML: JSON-LD JobPosting quando existe; senão <main>/<article>/<body> sem scripts/menus.
export function extractDescription(html) {
  const ld = parseJobPostingLd(html);
  if (ld?.description && typeof ld.description === 'string') return htmlWithLines(ld.description, htmlToText).slice(0, 20000);
  let h = String(html).replace(/<(script|style|noscript|svg|nav|header|footer|form)\b[\s\S]*?<\/\1>/gi, ' ');
  const m = /<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i.exec(h);
  if (m) h = m[2];
  return htmlWithLines(h, htmlToText).slice(0, 20000);
}

export const makeHandler = deps => route(['POST'], async (req, res) => {
  const { sb, user } = await authenticate(req, deps);
  const body = await readBody(req, 2000);
  if (!UUID.test(String(body.job_id || ''))) throw new HttpError(400, 'bad_request', 'Informe job_id.');
  const now = deps.now || (() => new Date());
  const ev = await sb.from('audit_events').select('id', { count: 'exact', head: true }).eq('action', 'job_describe').gte('created_at', new Date(now().getTime() - 3600e3).toISOString());
  if (ev.error) throw new HttpError(503, 'db_unavailable', 'Não foi possível verificar o limite de uso.');
  if ((ev.count ?? 0) >= PER_HOUR) throw new HttpError(429, 'rate_limited', `Limite de ${PER_HOUR} leituras por hora atingido.`);
  const jr = await sb.from('jobs').select('*').eq('id', body.job_id).maybeSingle();
  if (jr.error) throw new HttpError(503, 'db_unavailable', 'Não foi possível ler a vaga.');
  if (!jr.data) throw new HttpError(404, 'not_found', 'Vaga não encontrada.');
  const job = jr.data;
  await sb.from('audit_events').insert({ user_id: user.id, entity: 'job', entity_id: job.id, action: 'job_describe', detail: {} });

  const rb = await robotsCheck(job.canonical_url, deps.net);
  if (!rb.allowed) throw new HttpError(422, 'fetch_not_allowed', `${rb.reason}. Cole a descrição manualmente (ela será marcada como origem manual).`);
  let page;
  try { page = await safeFetch(job.canonical_url, { timeoutMs: 9000, maxBytes: 1_500_000, acceptHeader: 'text/html, application/xhtml+xml', accept: /html|xml/i }, deps.net); }
  catch { throw new HttpError(422, 'fetch_failed', 'Não foi possível ler a página da vaga. Cole a descrição manualmente (origem manual).'); }
  if (!page.ok) throw new HttpError(422, 'fetch_failed', `A página respondeu HTTP ${page.status}. Cole a descrição manualmente (origem manual).`);
  const text = extractDescription(page.text);
  if (text.length < MIN_CHARS) throw new HttpError(422, 'description_unavailable', 'A página não traz o texto da vaga (provavelmente é montada por JavaScript). Cole a descrição manualmente (origem manual).');

  const up = await sb.from('jobs').update({ description: text }).eq('id', job.id);
  if (up.error) throw new HttpError(503, 'db_unavailable', 'Não foi possível salvar a descrição.');

  // Reavalia eliminatórios e triagem com a descrição completa (a regra do radar do usuário).
  let grupo = null;
  const prefs = await sb.from('search_preferences').select('rules').maybeSingle();
  if (!prefs.error) {
    const { rules } = normalizeRules(prefs.data?.rules);
    const src = await sb.from('job_sources').select('source').eq('job_id', job.id);
    const c = { company: job.company, title: job.title, location: job.location || '', source: src.data?.[0]?.source || '', description: text, description_truncated: false,
      work_mode: job.work_mode && job.work_mode !== 'desconhecido' ? job.work_mode : workMode({ title: job.title, location: job.location, description: text }) };
    const e = evaluate(c, rules); grupo = e.grupo;
    await sb.from('matches').upsert(matchRow(e, rules, user.id, job.id), { onConflict: 'job_id,methodology_version' });
    if (e.grupo === 'descartada') {
      const app = await sb.from('applications').select('status').eq('job_id', job.id).maybeSingle();
      if (!app.data || app.data.status === 'a_candidatar') {
        await sb.from('applications').upsert({ user_id: user.id, job_id: job.id, status: 'descartado', notes: ('Descartada pelo radar após ler a descrição oficial: ' + e.g.reasons.join('; ')).slice(0, 1500) }, { onConflict: 'job_id' });
        await sb.from('job_validations').insert({ user_id: user.id, job_id: job.id, status: 'descartada', evidence: e.g.reasons.join(' | ').slice(0, 1500), discard_reason: e.g.reasons.join(' | ').slice(0, 1500), checked_at: now().toISOString() });
      }
    }
  }
  send(res, 200, { length: text.length, source: 'pagina_oficial', grupo });
});
export default async (req, res) => makeHandler(await realDeps())(req, res);
