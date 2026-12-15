// Deduplicação: ID do ATS, URL canônica e empresa+cargo+local (com local compatível).
import { canonicalUrl } from '../mapping.js';
import { norm } from './text.js';

export const roleKey = (company, title) => norm(company) + '|' + norm(title);
export const dedupeKey = (company, title, location) => [norm(company), norm(title), norm(location)].join('|');

// Locais compatíveis: um vazio, igual, ou um contém o outro ("Rio de Janeiro" ⊂ "Rio de Janeiro, RJ"). Remoto casa com remoto.
export function locationsCompatible(a, b) {
  const x = norm(a?.location), y = norm(b?.location);
  if (!x || !y) return true;
  if (x === y || x.includes(y) || y.includes(x)) return true;
  return false;
}

export function indexExisting(rows) {
  const byUrl = new Map(), byAts = new Map(), byRole = new Map();
  for (const r of rows) {
    const u = canonicalUrl(r.canonical_url) || r.canonical_url; if (u) byUrl.set(u, r);
    if (r.ats_id) byAts.set(r.ats_id, r);
    const k = roleKey(r.company, r.title); if (!byRole.has(k)) byRole.set(k, []); byRole.get(k).push(r);
  }
  return { byUrl, byAts, byRole };
}

// Devolve { reason, match } quando o candidato já existe, ou null.
export function findDuplicate(c, idx) {
  if (c.ats_id && idx.byAts.has(c.ats_id)) return { reason: 'ats_id', match: idx.byAts.get(c.ats_id) };
  if (idx.byUrl.has(c.canonical_url)) return { reason: 'url', match: idx.byUrl.get(c.canonical_url) };
  for (const r of idx.byRole.get(roleKey(c.company, c.title)) || []) {
    if (locationsCompatible(c, r)) return { reason: 'empresa+cargo+local', match: r };
  }
  return null;
}

// Dentro da mesma execução: mantém o primeiro e acumula as demais origens.
export function dedupeWithin(cands) {
  const idx = { byUrl: new Map(), byAts: new Map(), byRole: new Map() };
  const keep = []; let dup = 0;
  for (const c of cands) {
    const d = findDuplicate(c, idx);
    if (d) { dup++; (d.match.also ||= []).push({ source: c.source, url: c.canonical_url }); continue; }
    idx.byUrl.set(c.canonical_url, c); if (c.ats_id) idx.byAts.set(c.ats_id, c);
    const k = roleKey(c.company, c.title); if (!idx.byRole.has(k)) idx.byRole.set(k, []); idx.byRole.get(k).push(c);
    keep.push(c);
  }
  return { keep, duplicates: dup };
}
