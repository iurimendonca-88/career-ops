// Auditoria de fatos e de estrutura ATS. Não calcula "nota de ATS": só verificações objetivas e avisos.
import { fold, STOPWORDS } from './text.js';

const NUM = /\d[\d.,]*\s?%?/g;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}+#./_-]*/gu;

const numKey = t => t.replace(/\s/g, '').replace(/[.,]$/, '');
const norm = t => numKey(t).replace(/\.(?=\d{3}(\D|$))/g, ''); // 1.000 == 1000

function numbers(s) { return new Set((String(s).match(NUM) || []).map(numKey).filter(t => /\d/.test(t)).flatMap(t => [t, norm(t)])); }

// Palavras "de fato" (nomes, siglas, ferramentas): começam com maiúscula ou têm maiúscula/dígito no meio,
// fora da primeira palavra da linha (que é maiúscula por pontuação, não por ser nome).
function entities(s) {
  const out = new Set();
  for (const line of String(s).split('\n')) {
    const words = line.match(WORD) || [];
    words.slice(1).forEach(w => {
      if (w.length < 3 || /^\d/.test(w)) return;
      if (/^\p{Lu}/u.test(w) || /\p{Ll}\p{Lu}|\p{L}\d/u.test(w)) out.add(fold(w).replace(/[.,;:]+$/, ''));
    });
  }
  return out;
}
const allWords = s => new Set((String(s).match(WORD) || []).map(w => fold(w).replace(/[.,;:]+$/, '')));
const links = s => new Set((String(s).match(/[\w.+-]+@[\w-]+\.[\w.-]+|https?:\/\/\S+/g) || []).map(x => x.toLowerCase()));

export function auditFacts(original, adapted) {
  const origNums = numbers(original), origWords = allWords(original), origLinks = links(original);
  const unverified = [];
  for (const n of numbers(adapted)) if (!origNums.has(n) && !origNums.has(norm(n))) unverified.push({ kind: 'numero', value: n });
  const seen = new Set(unverified.map(u => u.value));
  for (const e of entities(adapted)) if (!origWords.has(e) && !seen.has(e)) { unverified.push({ kind: 'termo', value: e }); seen.add(e); }
  for (const l of links(adapted)) if (!origLinks.has(l)) unverified.push({ kind: 'contato', value: l });
  // normalização 1.000/1000 já cobre os numéricos; remove duplicatas de formato
  const dedup = []; const keys = new Set();
  for (const u of unverified) { const k = u.kind + ':' + (u.kind === 'numero' ? norm(u.value) : u.value); if (!keys.has(k)) { keys.add(k); dedup.push(u); } }
  return { unverified: dedup, checked: { numbers: numbers(adapted).size, terms: entities(adapted).size } };
}

const SECTIONS = {
  resumo: /^(resumo( profissional)?|perfil( profissional)?|objetivo|summary|profile)$/,
  experiencia: /^(experiencias?( profissionais?)?|historico profissional|experience|work experience)$/,
  formacao: /^(formacao( academica)?|educacao|escolaridade|education)$/,
  competencias: /^(competencias|habilidades|skills|conhecimentos|ferramentas|competencias tecnicas)$/,
};
export const SECTION_LABELS = { resumo: 'Resumo', experiencia: 'Experiência', formacao: 'Formação', competencias: 'Competências' };

export function auditStructure(text) {
  const lines = String(text).split('\n').map(l => fold(l).replace(/[^a-z ]/g, '').trim());
  const found = {}; for (const [k, re] of Object.entries(SECTIONS)) found[k] = lines.some(l => re.test(l));
  const words = (String(text).match(WORD) || []).length;
  const warnings = [];
  for (const [k, ok] of Object.entries(found)) if (!ok) warnings.push(`Título convencional ausente: ${SECTION_LABELS[k]}`);
  if (!/[\w.+-]+@[\w-]+\.[\w.-]+/.test(text)) warnings.push('E-mail de contato não encontrado');
  if (!/(\+?\d[\d\s().-]{8,}\d)/.test(text)) warnings.push('Telefone não encontrado');
  if (/[│┃┌┐└┘├┤┬┴┼═║]|\t|\|.*\|/.test(text)) warnings.push('Há tabelas/colunas ou tabulações, que podem atrapalhar a leitura por ATS');
  if (words > 1000) warnings.push('Texto longo (mais de ~2 páginas)');
  if (words < 120) warnings.push('Texto muito curto');
  return { sections: found, words, warnings };
}

export function jobKeywords(jobText, limit = 25) {
  const freq = new Map();
  for (const w of String(jobText).match(WORD) || []) {
    const f = fold(w).replace(/[.,;:]+$/, '');
    if (f.length < 4 || /^\d/.test(f) || STOPWORDS.has(f)) continue;
    freq.set(f, (freq.get(f) || 0) + 1);
  }
  return [...freq].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, limit).map(x => x[0]);
}

export function auditKeywords(jobText, original, adapted) {
  const o = allWords(original), a = allWords(adapted);
  const kws = jobKeywords(jobText);
  return {
    covered: kws.filter(k => a.has(k)),
    missingButInOriginal: kws.filter(k => !a.has(k) && o.has(k)), // dá para incluir sem inventar
    notInOriginal: kws.filter(k => !o.has(k)),                    // NÃO incluir sem evidência real
  };
}

export function auditResume({ original, adapted, jobText = '' }) {
  return { facts: auditFacts(original, adapted), structure: auditStructure(adapted), keywords: auditKeywords(jobText, original, adapted) };
}
