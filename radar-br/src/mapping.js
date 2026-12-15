// Conversão pura entre o formato local do app (localStorage) e as linhas do banco. Sem rede, sem DOM.

export const STATUS_TO_DB = {
  'Radar': 'a_candidatar', 'Currículo preparado': 'curriculo_preparado', 'Inscrito': 'candidatado',
  'Entrevista': 'entrevista', 'Descartado': 'descartado', 'Proposta': 'oferta',
};
export const STATUS_FROM_DB = {
  a_candidatar: 'Radar', curriculo_preparado: 'Currículo preparado', candidatado: 'Inscrito',
  em_processo: 'Inscrito', entrevista: 'Entrevista', oferta: 'Proposta',
  recusado: 'Descartado', descartado: 'Descartado', desistencia: 'Descartado',
};
export const VALID_TO_DB = {
  'Pendente': 'nao_confirmada', 'Aberta confirmada': 'aberta_confirmada',
  'Encerrada': 'encerrada', 'Acesso bloqueado': 'acesso_bloqueado',
};
export const VALID_FROM_DB = {
  nao_confirmada: 'Pendente', aberta_confirmada: 'Aberta confirmada', encerrada: 'Encerrada',
  acesso_bloqueado: 'Acesso bloqueado', duplicada: 'Pendente', descartada: 'Pendente',
};
const MANUAL = 'manual-v1'; // metodologia = nota informada pelo usuário

export function normalize(s) {
  return String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

// URL canônica: só http(s), sem credenciais, sem hash, sem parâmetros de rastreio, sem barra final.
export function canonicalUrl(raw) {
  try {
    const u = new URL(String(raw ?? '').trim());
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return null;
    u.hash = '';
    for (const k of [...u.searchParams.keys()]) if (/^utm_/i.test(k) || /^(fbclid|gclid)$/i.test(k)) u.searchParams.delete(k);
    u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    return u.toString();
  } catch { return null; }
}

const MODE_TO_DB = {
  'Remoto': { work_mode: 'remoto', location: null },
  'Rio de Janeiro': { work_mode: 'desconhecido', location: 'Rio de Janeiro' },
  'Híbrido fora do RJ': { work_mode: 'hibrido', location: 'Fora do RJ' },
  'Não confirmada': { work_mode: 'desconhecido', location: null },
};
function modeFromDb(work_mode, location) {
  if (work_mode === 'remoto') return 'Remoto';
  if (location === 'Rio de Janeiro' || (location && work_mode !== 'desconhecido' && normalize(location).includes('rio de janeiro'))) return 'Rio de Janeiro';
  if (work_mode === 'hibrido') return 'Híbrido fora do RJ';
  return 'Não confirmada';
}
const text = v => { const s = String(v ?? '').trim(); return s || null; };
const iso = v => { if (!v) return null; const d = new Date(v); return Number.isNaN(d.getTime()) ? null : d.toISOString(); };

// opts.origin === 'import' marca vaga/candidatura como importadas (só na criação).
export function toDb(j, opts = {}) {
  const company = text(j?.company), title = text(j?.role);
  if (!company || !title) return { error: 'Empresa e cargo são obrigatórios.' };
  const url = canonicalUrl(j.url);
  if (!url) return { error: 'Link inválido (use http ou https, sem credenciais).' };
  const status = STATUS_TO_DB[j.status];
  if (!status) return { error: 'Status desconhecido: ' + String(j.status) };
  const mode = MODE_TO_DB[j.mode] || MODE_TO_DB['Não confirmada'];
  const salary = text(j.salary);
  const pub = j.date && /^\d{4}-\d{2}-\d{2}$/.test(j.date) ? iso(j.date + 'T00:00:00Z') : null;

  const job = {
    company, title, location: mode.location, work_mode: mode.work_mode,
    onsite_frequency: text(j.frequency), employment_type: text(j.contract),
    canonical_url: url, dedupe_key: [normalize(company), normalize(title), normalize(mode.location)].join('|'),
    description: text(j.description), published_at: pub,
    salary_info: salary, salary_kind: salary ? 'informado' : 'nao_divulgado',
  };
  const application = { status, notes: text(j.notes) };
  if (opts.origin === 'import') { job.origin = 'import'; application.source = 'import'; }

  const score = Number(j.score);
  const match = Number.isFinite(score) && score >= 0 && score <= 100
    ? { score, gates: { eliminatorios: j.gate || 'Não verificado' }, methodology_version: MANUAL } : null;

  const vStatus = VALID_TO_DB[j.valid] || 'nao_confirmada';
  const hasVal = !!j.validation || (j.valid && j.valid !== 'Pendente');
  const validation = hasVal
    ? { status: vStatus, evidence: text(j.validation?.evidence), checked_at: iso(j.validation?.date) }
    : null;
  return { job, application, match, validation };
}

// Chaves de comparação por seção (ignora origem/fonte, que só valem na criação).
export function sectionKeys(m) {
  const { origin, ...job } = m.job; const { source, ...app } = m.application;
  return {
    job: JSON.stringify(job), app: JSON.stringify(app), match: JSON.stringify(m.match),
    val: m.validation ? m.validation.status + '|' + (m.validation.checked_at || '') : '',
  };
}

const latest = (rows, f) => rows.reduce((a, r) => (!a || String(r[f]) > String(a[f]) ? r : a), null);

export function fromDb(row, apps = [], matches = [], vals = []) {
  const app = apps[0] || null;
  const match = matches.find(m => m.methodology_version === MANUAL) || latest(matches, 'created_at');
  const val = latest(vals, 'checked_at');
  const out = {
    company: row.company, role: row.title, url: row.canonical_url,
    mode: modeFromDb(row.work_mode, row.location),
    score: match ? Number(match.score) : 0,
    status: app ? (STATUS_FROM_DB[app.status] || 'Radar') : 'Radar',
    valid: val ? (VALID_FROM_DB[val.status] || 'Pendente') : 'Pendente',
    salary: row.salary_info || '', contract: row.employment_type || '',
    date: row.published_at ? String(row.published_at).slice(0, 10) : '',
    notes: app?.notes || '', description: row.description || '', frequency: row.onsite_frequency || '',
    gate: match?.gates?.eliminatorios || 'Não verificado',
  };
  if (val) out.validation = { date: iso(val.checked_at) || val.checked_at, evidence: val.evidence || '' };
  return out;
}
