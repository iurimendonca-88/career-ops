// Triagem determinística (SEM IA): aderência aproximada por palavras-chave do usuário. NÃO é a análise com IA
// (metodologia 'ia-v1', com currículo): é só para ordenar o radar. Só pontua dimensões que consegue medir;
// desconhecido não vira nota. Nunca é apresentada como probabilidade de contratação.
import { fold, norm, snippet } from './text.js';

export const TRIAGE_VERSION = 'triagem-v1';
export const TRIAGE_WEIGHTS = { tecnica: 40, senioridade: 15, remuneracao: 10 };

const has = (hay, term) => {
  const t = fold(term).trim(); if (!t) return false;
  const re = new RegExp('(^|[^a-z0-9])' + t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+') + '($|[^a-z0-9])');
  return re.test(hay);
};

export const titleMatches = (title, terms) => { const t = fold(title); return terms.some(k => has(t, k)); };

export function parseSalary(text) {
  const t = String(text ?? '');
  const re = /R\$\s*([\d]{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:,\d{2})?)(?:\s*(?:a|-|–|até|e)\s*(?:R\$\s*)?([\d]{1,3}(?:\.\d{3})*(?:,\d{2})?|\d+(?:,\d{2})?))?/g;
  const num = s => Number(String(s).replace(/\./g, '').replace(',', '.'));
  for (const m of t.matchAll(re)) {
    const win = t.slice(Math.max(0, m.index - 80), m.index + m[0].length + 40);
    if (!/sal[aá]rio|remunera[cç][aã]o|faixa salarial|compensa[cç][aã]o|salary|pagamento|bolsa|a combinar/i.test(win)) continue;
    const lo = num(m[1]), hi = m[2] ? num(m[2]) : lo;
    if (!Number.isFinite(lo) || lo < 500 || lo > 200000) continue;
    return { min: lo, max: Math.max(lo, Number.isFinite(hi) ? hi : lo), text: snippet(t, m.index, m[0].length, 40) };
  }
  return null;
}

export function triage(c, rules) {
  const title = fold(c.title), body = fold(c.description), hay = title + ' \n ' + body;
  const kws = rules.keywords || [];
  const dims = {}, strengths = [], gaps = [];
  if (kws.length) {
    const hits = kws.filter(k => has(hay, k)), miss = kws.filter(k => !has(hay, k));
    const need = Math.min(kws.length, 6);
    dims.tecnica = { score: Math.min(100, Math.round(100 * hits.length / need)), weight: TRIAGE_WEIGHTS.tecnica, basis: `${hits.length} de ${kws.length} palavras-chave encontradas` + (body ? '' : ' (só no título; descrição não lida)') };
    strengths.push(...hits.slice(0, 8)); gaps.push(...miss.slice(0, 8));
  }
  const inc = rules.titles?.include || [];
  if (inc.length) {
    const t = inc.some(k => has(title, k));
    dims.senioridade = { score: t ? 100 : 40, weight: TRIAGE_WEIGHTS.senioridade, basis: t ? 'Título coincide com um cargo-alvo' : 'Título não coincide com os cargos-alvo' };
  }
  const sal = parseSalary(c.description);
  if (sal && rules.salary_min) {
    dims.remuneracao = { score: sal.max >= rules.salary_min ? 100 : 20, weight: TRIAGE_WEIGHTS.remuneracao, basis: `Informado: ${sal.text}` };
  }
  const used = Object.values(dims), wsum = used.reduce((a, d) => a + d.weight, 0);
  const score = wsum ? Math.round(10 * used.reduce((a, d) => a + d.score * d.weight, 0) / wsum) / 10 : null;
  const confidence = body && used.length >= 2 ? 'media' : 'baixa';
  return { score, dims, strengths, gaps, confidence, salary: sal };
}
