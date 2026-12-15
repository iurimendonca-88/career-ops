// Utilidades de texto compartilhadas (navegador e servidor). Sem rede, sem DOM.
export const fold = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Normaliza texto extraído: NFC, quebras de linha, sem caracteres de controle, sem excesso de linhas em branco.
export function cleanText(s, max = 60000) {
  return String(s ?? '').normalize('NFC').replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}

// Verifica se `quote` aparece em `haystack` (ignora acentos, caixa e espaços repetidos).
export function containsQuote(haystack, quote) {
  const q = fold(quote).replace(/\s+/g, ' ').trim();
  if (q.length < 4) return false;
  return fold(haystack).replace(/\s+/g, ' ').includes(q);
}

export const STOPWORDS = new Set(('para com uma por mais como mas dos das nos nas aos seu sua seus suas ser sera deve devem '
  + 'que sobre entre ate sem tem ter tambem ainda pelo pela pelos pelas este esta estes estas esse essa isso nosso nossa '
  + 'voce voces vaga cargo empresa equipe time area atividades responsabilidades requisitos experiencia conhecimento '
  + 'the and for with you are our will have has from this that your to of in on or an as be at by it is job role team work '
  + 'experience years skills required preferred about').split(/\s+/));
