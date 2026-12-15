// Job do provider (motor) -> candidato do radar. Puro.
import { canonicalUrl } from '../mapping.js';
import { clip, norm } from './text.js';
import { dedupeKey } from './dedupe.js';
import { parseOnsiteFrequency } from './gates.js';
import { parseSalary } from './triage.js';

// HTML -> texto preservando quebras de bloco (o conversor do motor achata tudo numa linha).
export function htmlWithLines(html, htmlToText) {
  const marked = String(html).replace(/<li\b[^>]*>/gi, '\u0001- ').replace(/<\/(p|div|li|h[1-6]|ul|ol|tr|table|section)\s*>|<br\s*\/?>|<(p|div|h[1-6]|ul|ol|tr|table|section)\b[^>]*>/gi, '\u0001');
  return marked.split('\u0001').map(seg => htmlToText(seg).replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}

const MODE = { remote: 'remoto', hybrid: 'hibrido', onsite: 'presencial' };
const EXPLICIT_REMOTE = /(?:100%\s*remot[oa]|totalmente remot[oa]|trabalho remoto|vaga remota|home ?office|fully remote|100% remote)/i;
const EXPLICIT_HYBRID = /(?:h[ií]brid[oa]|hybrid)/i;
const EXPLICIT_ONSITE = /(?:100%\s*presencial|totalmente presencial|trabalho presencial|on-?site only)/i;

// Modalidade: campo da fonte quando existe; senão, só expressões explícitas no texto. Sem indício = 'desconhecido'.
const LOC_PREFIX = /^\s*(remoto|h[ií]brido|presencial)\s*,\s*/i;
const LOC_MODE = { remoto: 'remoto', 'híbrido': 'hibrido', hibrido: 'hibrido', presencial: 'presencial' };
export function workMode(job) {
  if (MODE[job.workplaceType]) return MODE[job.workplaceType];
  const pre = LOC_PREFIX.exec(String(job.location || ''));
  if (pre) return LOC_MODE[pre[1].toLowerCase()];
  const loc = String(job.location || '');
  if (/\b(remote|remoto|remota)\b/i.test(loc) && !/h[ií]brid|hybrid/i.test(loc)) return 'remoto';
  if (/h[ií]brid|hybrid/i.test(loc)) return 'hibrido';
  const t = String(job.title || '') + '\n' + String(job.description || '');
  const hy = EXPLICIT_HYBRID.test(t), re = EXPLICIT_REMOTE.test(t), on = EXPLICIT_ONSITE.test(t);
  if (hy && !re) return 'hibrido';
  if (re && !hy && !on) return 'remoto';
  if (on && !re && !hy) return 'presencial';
  return 'desconhecido';
}

const EMPLOYMENT = { full_time: null, part_time: 'Meio período', contract: 'PJ/Contrato', temporary: 'Temporário', internship: 'Estágio' };
function employment(job) {
  const t = String(job.description || '');
  if (/\bCLT\b/.test(t) && /\bPJ\b/.test(t)) return 'CLT ou PJ';
  if (/\bCLT\b/.test(t)) return 'CLT';
  if (/\bPJ\b/.test(t)) return 'PJ';
  return EMPLOYMENT[job.employmentType] ?? null;
}

export function toCandidate(job, sourceId, htmlToText) {
  const url = canonicalUrl(job?.url);
  const company = clip(job?.company, 120), title = clip(job?.title, 200);
  if (!url || !company || !title || !url.startsWith('https://')) return null;
  let description = typeof job.description === 'string' ? job.description : '';
  if (description && /<\/?[a-z][\s\S]*>/i.test(description) && htmlToText) description = htmlWithLines(description, htmlToText);
  description = clip(description, 20000);
  const rawLocation = job.location || (Array.isArray(job.locations) ? job.locations.join('; ') : '');
  const location = clip(String(rawLocation).replace(LOC_PREFIX, ''), 160);
  const li = job.listingIdentity;
  const c = {
    company, title, location, canonical_url: url, source: sourceId,
    ats_id: li && li.ats_provider && li.board_slug && li.posting_id ? `${li.ats_provider}:${li.board_slug}:${li.posting_id}` : null,
    work_mode: workMode({ ...job, location: rawLocation, description }), description,
    employment_type: employment({ ...job, description }),
    description_truncated: sourceId !== 'gupy' && description.length >= 3800,
    published_at: Number.isFinite(job.postedAt) ? new Date(job.postedAt).toISOString() : null,
  };
  const f = parseOnsiteFrequency(description);
  c.onsite_frequency = f ? f.kind : null;
  const sal = parseSalary(description);
  c.salary_info = sal ? sal.text : null;
  c.salary_kind = sal ? 'informado' : 'nao_divulgado';
  c.dedupe_key = dedupeKey(company, title, location);
  c.norm_company = norm(company);
  return c;
}
