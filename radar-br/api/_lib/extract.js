import { HttpError } from './http.js';
import { cleanText } from '../../src/resume/text.js';

export const MAX_BYTES = 10 * 1024 * 1024;
export const MAX_PAGES = 20;
export const TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain',
};

// Confere a extensão contra o conteúdo real (assinatura do arquivo).
export function sniff(bytes, ext) {
  if (ext === 'pdf') return Buffer.from(bytes.subarray(0, 5)).toString('latin1') === '%PDF-';
  if (ext === 'docx') return bytes[0] === 0x50 && bytes[1] === 0x4B && bytes[2] === 0x03 && bytes[3] === 0x04;
  if (ext === 'txt') return !bytes.subarray(0, 4096).includes(0);
  return false;
}

export async function extractText(bytes, ext) {
  const warnings = [];
  let text = '';
  try {
    if (ext === 'pdf') {
      const { extractText: ex, getDocumentProxy } = await import('unpdf');
      const pdf = await getDocumentProxy(new Uint8Array(bytes));
      if (pdf.numPages > MAX_PAGES) throw new HttpError(413, 'too_many_pages', `PDF com mais de ${MAX_PAGES} páginas não é aceito.`);
      text = (await ex(pdf, { mergePages: true })).text;
      if (!text.trim()) warnings.push('Nenhum texto foi encontrado no PDF. Se ele for digitalizado (imagem), ainda não há OCR: cole o texto manualmente.');
    } else if (ext === 'docx') {
      const mammoth = (await import('mammoth')).default;
      const r = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
      text = r.value;
      if (!text.trim()) warnings.push('Nenhum texto foi encontrado no documento.');
    } else {
      try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
      catch { text = new TextDecoder('windows-1252').decode(bytes); warnings.push('O arquivo não estava em UTF-8; foi lido como Windows-1252. Confira os acentos.'); }
    }
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(422, 'unreadable_file', 'Não foi possível ler este arquivo (corrompido, protegido por senha ou formato inválido).');
  }
  const clean = cleanText(text);
  if (text.length > 60000) warnings.push('O texto foi cortado em 60.000 caracteres.');
  return { text: clean, warnings };
}
