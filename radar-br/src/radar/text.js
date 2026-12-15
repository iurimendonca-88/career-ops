// Utilitários de texto do radar (puros).
export const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
export const norm = s => fold(s).replace(/[^a-z0-9]+/g, ' ').trim();
export const clip = (s, n) => { s = String(s ?? '').trim(); return s.length > n ? s.slice(0, n) : s; };
export function snippet(text, index, len = 0, pad = 60) {
  const a = Math.max(0, index - pad), b = Math.min(text.length, index + len + pad);
  return (a > 0 ? '…' : '') + text.slice(a, b).replace(/\s+/g, ' ').trim() + (b < text.length ? '…' : '');
}
// Divide em seções por títulos ("Requisitos", "Diferenciais"...). Cada linha leva a seção vigente.
const H_DIFF = /^\s*(?:[-•*#>\d.)\s]*)(diferenciais?|desej[aá]ve(?:l|is)|nice to have|bonus|b[oô]nus|plus|ser[aá] um diferencial|preferred|preferencial(?:mente)?)\b/i;
const H_REQ = /^\s*(?:[-•*#>\d.)\s]*)(requisitos?|qualifica[cç][oõ]es|pr[eé]-requisitos|o que (?:esperamos|buscamos|precisa)|requirements?|what you(?:'| a)?ll need|you have|must have|obrigat[oó]rio)/i;
const H_OTHER = /^\s*(?:[-•*#>\d.)\s]*)(responsabilidades|atribui[cç][oõ]es|atividades|benef[ií]cios|sobre (?:a|o|nós)|quem somos|o que (?:voc[eê] vai|faremos)|responsibilities|benefits|about)/i;
export function sectionLines(text) {
  let sec = 'geral'; const out = [];
  let off = 0;
  for (const line of String(text ?? '').split('\n')) {
    const t = line.trim();
    if (t.length <= 80) { if (H_DIFF.test(t) && t.length < 60) sec = 'diferencial'; else if (H_REQ.test(t) && t.length < 60) sec = 'requisito'; else if (H_OTHER.test(t) && t.length < 60) sec = 'outro'; }
    out.push({ line, sec, off }); off += line.length + 1;
  }
  return out;
}

// Texto "achatado" por conversores (tudo numa linha): reinsere quebras antes de títulos de seção conhecidos,
// para que Requisitos/Diferenciais continuem distinguíveis. Texto já com linhas fica como está.
const INLINE_HEAD = /([\s.;:])(Diferenciais?|Desej[aá]ve(?:l|is)|Nice to have|Requisitos|Qualifica[cç][oõ]es|Pr[eé]-requisitos|Responsabilidades|Atribui[cç][oõ]es|Atividades|Benef[ií]cios|Requirements|Responsibilities|Benefits|Sobre a vaga|Sobre n[oó]s)(?=[\s:])/g;
export function structure(text) {
  const t = String(text ?? '');
  const lines = t.split('\n').length;
  if (lines > 3 && t.length / lines < 250) return t;
  return t.replace(INLINE_HEAD, '$1\n$2');
}
