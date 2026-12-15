// Regras do radar (search_preferences.rules). Puro: serve ao navegador (formulário) e ao servidor (execução).
import { clip, norm } from './text.js';

export const PROVIDER_IDS = ['gupy', 'inhire', 'greenhouse', 'lever', 'ashby'];
export const LIMITS = { sources: 25, list: 40, keywords_gupy: 10, text: 120 };

export const DEFAULT_RULES = Object.freeze({
  geo: { home_city: '', home_state: '', remote_national: true, max_onsite_per_month: 1 },
  titles: { include: [], exclude: [] },
  keywords: [],
  gates: { english_advanced: true, people_management: true },
  exceptions: [],
  min_score: 75,
  salary_min: null,
  max_new_per_run: 80,
  sources: [],
});

const str = (v, n = LIMITS.text) => (typeof v === 'string' ? clip(v.replace(/[\u0000-\u001f\u007f]/g, ' '), n) : '');
const list = (v, n = LIMITS.list) => {
  const raw = Array.isArray(v) ? v : typeof v === 'string' ? v.split(/[\n,;]/) : [];
  const seen = new Set(), out = [];
  for (const x of raw) { const s = str(x, 80).trim(); const k = norm(s); if (s && k && !seen.has(k)) { seen.add(k); out.push(s); } if (out.length >= n) break; }
  return out;
};
const int = (v, d, lo, hi) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : d; };

export function normalizeSource(s, errors, i) {
  if (!s || typeof s !== 'object') { errors.push(`Fonte ${i + 1}: formato inválido`); return null; }
  const name = str(s.name, 80).trim();
  const provider = typeof s.provider === 'string' && PROVIDER_IDS.includes(s.provider) ? s.provider : null;
  let careers_url = null;
  if (typeof s.careers_url === 'string' && s.careers_url.trim()) {
    try { const u = new URL(s.careers_url.trim()); if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) throw 0; careers_url = u.origin + u.pathname.replace(/\/+$/, ''); }
    catch { errors.push(`Fonte "${name || i + 1}": o link da página de carreira precisa ser https válido`); return null; }
  }
  if (!name) { errors.push(`Fonte ${i + 1}: informe um nome`); return null; }
  if (!careers_url && provider !== 'gupy') { errors.push(`Fonte "${name}": informe o link da página de carreira da empresa (ou use o provedor Gupy)`); return null; }
  const out = { name, enabled: s.enabled !== false };
  if (provider) out.provider = provider;
  if (careers_url) out.careers_url = careers_url;
  if (provider === 'gupy' || s.gupy) {
    const g = s.gupy && typeof s.gupy === 'object' ? s.gupy : {};
    out.gupy = { keywords: list(g.keywords, LIMITS.keywords_gupy), since_days: int(g.since_days, 30, 1, 90), max_pages: int(g.max_pages, 3, 1, 5) };
    if (typeof g.state === 'string' && /^[A-Za-z]{2}$/.test(g.state.trim())) out.gupy.state = g.state.trim().toUpperCase();
    if (Array.isArray(g.workplace_types)) out.gupy.workplace_types = g.workplace_types.filter(x => ['remote', 'hybrid', 'on-site'].includes(x));
  }
  return out;
}

export function normalizeRules(raw) {
  const errors = [], r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const geo = r.geo && typeof r.geo === 'object' ? r.geo : {};
  const gates = r.gates && typeof r.gates === 'object' ? r.gates : {};
  const titles = r.titles && typeof r.titles === 'object' ? r.titles : {};
  const sources = (Array.isArray(r.sources) ? r.sources.slice(0, LIMITS.sources) : []).map((s, i) => normalizeSource(s, errors, i)).filter(Boolean);
  const exceptions = (Array.isArray(r.exceptions) ? r.exceptions : []).slice(0, LIMITS.list).map(e => ({ company: str(e?.company, 80).trim(), note: str(e?.note, 160).trim() })).filter(e => e.company);
  const salary = Number(r.salary_min);
  const rules = {
    geo: { home_city: str(geo.home_city, 60).trim(), home_state: str(geo.home_state, 2).trim().toUpperCase(), remote_national: geo.remote_national !== false, max_onsite_per_month: int(geo.max_onsite_per_month, 1, 0, 8) },
    titles: { include: list(titles.include), exclude: list(titles.exclude) },
    keywords: list(r.keywords),
    gates: { english_advanced: gates.english_advanced !== false, people_management: gates.people_management !== false },
    exceptions,
    min_score: int(r.min_score, 75, 0, 100),
    salary_min: Number.isFinite(salary) && salary > 0 ? Math.round(salary) : null,
    max_new_per_run: int(r.max_new_per_run, 80, 10, 150),
    sources,
  };
  return { rules, errors };
}
