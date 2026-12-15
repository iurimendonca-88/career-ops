// Validação do JSON devolvido pela IA e cálculo determinístico da pontuação (a IA nunca define a nota final).
import { containsQuote } from './text.js';

export const WEIGHTS = { tecnica: 0.40, experiencia: 0.25, senioridade: 0.15, contexto: 0.10, remuneracao: 0.10 };
export const SUB_LABELS = { tecnica: 'Competências técnicas', experiencia: 'Experiência', senioridade: 'Senioridade', contexto: 'Contexto/setor', remuneracao: 'Remuneração e condições' };
export const GATE_KEYS = { geografia: 'Geografia/modalidade', ingles_avancado: 'Inglês avançado obrigatório', gestao_pessoas: 'Gestão de pessoas' };
export const METHOD_VERSION = 'ia-v1';

const str = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const arr = (v, n) => (Array.isArray(v) ? v.slice(0, n) : []);
const strs = (v, n, max = 240) => arr(v, n).map(x => str(x, max)).filter(Boolean);
const clamp = n => Math.max(0, Math.min(100, n));
const oneOf = (v, list, d) => (list.includes(v) ? v : d);

export function validateAnalysis(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, errors: ['A resposta da IA não é um objeto JSON.'] };
  const subscores = {};
  for (const k of Object.keys(WEIGHTS)) {
    const s = Number(raw.subscores?.[k]?.score);
    if (!Number.isFinite(s)) errors.push('Nota ausente ou inválida: ' + k);
    else subscores[k] = { score: clamp(s), rationale: str(raw.subscores[k].rationale, 400) };
  }
  if (errors.length) return { ok: false, errors };
  const gates = Object.entries(GATE_KEYS).map(([key, label]) => ({
    key, label, status: oneOf(raw.gates?.[key]?.status, ['compativel', 'incompativel', 'desconhecido'], 'desconhecido'),
    evidence: str(raw.gates?.[key]?.evidence, 300),
  }));
  for (const g of arr(raw.gates?.outros, 5)) if (str(g?.name, 80))
    gates.push({ key: 'outro', label: str(g.name, 80), status: oneOf(g.status, ['compativel', 'incompativel', 'desconhecido'], 'desconhecido'), evidence: str(g.evidence, 300) });
  return {
    ok: true, errors: [], value: {
      subscores, gates,
      requirements: arr(raw.requirements, 40).map(r => ({
        text: str(r?.text, 300), type: r?.type === 'desejavel' ? 'desejavel' : 'obrigatorio',
        met: oneOf(r?.met, ['sim', 'parcial', 'nao', 'desconhecido'], 'desconhecido'), evidence: str(r?.evidence, 300),
      })).filter(r => r.text),
      strengths: strs(raw.strengths, 10), gaps: strs(raw.gaps, 10), transferable: strs(raw.transferable, 10),
      ats_keywords: arr(raw.ats_keywords, 40).map(k => ({ term: str(k?.term, 60), in_resume: k?.in_resume === true })).filter(k => k.term),
      confidence: oneOf(raw.confidence, ['baixa', 'media', 'alta'], 'baixa'),
    },
  };
}

export const computeScore = sub => Math.round(Object.entries(WEIGHTS).reduce((t, [k, w]) => t + w * (sub[k]?.score ?? 0), 0) * 10) / 10;

// Toda evidência citada pela IA precisa existir (literalmente) no currículo ou na vaga; senão não conta como atendida.
export function verifyEvidence(v, resumeText, jobText) {
  let checked = 0, bad = 0;
  const requirements = v.requirements.map(r => {
    if (r.met === 'sim' || r.met === 'parcial') {
      checked++;
      if (!containsQuote(resumeText, r.evidence)) { bad++; return { ...r, met: 'desconhecido', evidence_ok: false }; }
      return { ...r, evidence_ok: true };
    }
    return { ...r, evidence_ok: null };
  });
  const gates = v.gates.map(g => {
    if (g.status === 'desconhecido') return { ...g, evidence_ok: null };
    checked++;
    const ok = containsQuote(jobText, g.evidence) || containsQuote(resumeText, g.evidence);
    if (!ok) bad++;
    return { ...g, evidence_ok: ok };
  });
  return { requirements, gates, checked, unverified: bad };
}

export function recommend(score, gates) {
  const bad = gates.filter(g => g.status === 'incompativel');
  const pending = gates.filter(g => g.status === 'desconhecido').map(g => g.label);
  if (bad.length) return { label: 'descartar', reason: 'Eliminatório incompatível: ' + bad.map(g => g.label).join(', '), pending_gates: pending };
  const label = score >= 75 ? 'recomendar' : score >= 60 ? 'avaliar com ressalvas' : 'baixa aderência';
  return { label, reason: pending.length ? 'Eliminatórios não verificados: ' + pending.join(', ') : '', pending_gates: pending };
}

export function finalizeAnalysis(raw, { resumeText, jobText }) {
  const v = validateAnalysis(raw);
  if (!v.ok) return { ok: false, errors: v.errors };
  const ev = verifyEvidence(v.value, resumeText, jobText);
  const ratio = ev.checked ? ev.unverified / ev.checked : 0;
  let confidence = v.value.confidence;
  if (ratio > 0.3) confidence = 'baixa'; else if (ratio > 0.1 && confidence === 'alta') confidence = 'media';
  const score = computeScore(v.value.subscores);
  const breakdown = Object.fromEntries(Object.entries(v.value.subscores).map(([k, s]) => [k, { ...s, weight: WEIGHTS[k], label: SUB_LABELS[k] }]));
  return {
    ok: true, result: {
      score, breakdown, gates: ev.gates, requirements: ev.requirements, strengths: v.value.strengths, gaps: v.value.gaps,
      transferable: v.value.transferable, ats_keywords: v.value.ats_keywords, confidence,
      recommendation: recommend(score, ev.gates),
      evidence: { checked: ev.checked, unverified: ev.unverified },
      methodology: { version: METHOD_VERSION, weights: WEIGHTS,
        note: 'Estimativa de aderência calculada por pesos fixos a partir de avaliações da IA; não é probabilidade de contratação nem nota de nenhum sistema ATS. Eliminatórios são avaliados à parte e prevalecem.' },
    },
  };
}

export const toMatchRow = r => ({
  score: r.score, breakdown: { subscores: r.breakdown, requirements: r.requirements, transferable: r.transferable, ats_keywords: r.ats_keywords, evidence: r.evidence, methodology: r.methodology },
  gates: r.gates, strengths: r.strengths, gaps: r.gaps,
  recommendation: r.recommendation.label + (r.recommendation.reason ? ' — ' + r.recommendation.reason : ''),
  confidence: r.confidence, methodology_version: METHOD_VERSION,
});

export function validateTailor(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, errors: ['A resposta da IA não é um objeto JSON.'] };
  const text = typeof raw.text === 'string' ? raw.text.replace(/\r\n?/g, '\n').trim() : '';
  if (text.length < 200) return { ok: false, errors: ['A IA não devolveu um currículo completo.'] };
  if (text.length > 30000) return { ok: false, errors: ['A versão gerada é longa demais.'] };
  return {
    ok: true, value: {
      text,
      changes: arr(raw.changes, 60).map(c => ({
        kind: oneOf(c?.kind, ['reordenado', 'reescrito', 'destacado', 'removido', 'termo_ats'], 'reescrito'),
        before: str(c?.before, 400), after: str(c?.after, 400), reason: str(c?.reason, 400), source_quote: str(c?.source_quote, 400),
      })).filter(c => c.reason || c.after),
      notes: strs(raw.notes, 8, 300),
    },
  };
}

// Marca cada mudança cuja citação de origem não existe no currículo original.
export const checkChanges = (changes, original) =>
  changes.map(c => ({ ...c, source_ok: c.kind === 'removido' || c.kind === 'reordenado' ? null : containsQuote(original, c.source_quote) }));
