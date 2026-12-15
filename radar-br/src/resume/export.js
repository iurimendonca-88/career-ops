// Exportação: PDF textual pesquisável (pdf-lib, fontes padrão) e DOCX editável (docx). Layout simples e linear.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { Document, Packer, Paragraph, TextRun, HeadingLevel } from 'docx';
import { fold } from './text.js';

const HEAD = /^(resumo( profissional)?|perfil( profissional)?|objetivo|experiencias?( profissionais?)?|historico profissional|formacao( academica)?|educacao|competencias( tecnicas)?|habilidades|conhecimentos|idiomas|cursos?( e certificacoes)?|certificacoes|projetos|summary|profile|experience|education|skills|languages)$/;

export function parseResumeText(text) {
  const blocks = []; let nameDone = false;
  for (const raw of String(text).replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line) { if (blocks.length && blocks.at(-1).type !== 'gap') blocks.push({ type: 'gap', text: '' }); continue; }
    const key = fold(line).replace(/[^a-z ]/g, '').trim();
    const bullet = /^[-•*–]\s+/.test(line);
    if (!bullet && (HEAD.test(key) || (line.length <= 40 && line === line.toUpperCase() && /\p{L}/u.test(line) && !/[.:;]$/.test(line)))) { blocks.push({ type: 'heading', text: line.replace(/:$/, '') }); nameDone = true; }
    else if (bullet) { blocks.push({ type: 'bullet', text: line.replace(/^[-•*–]\s+/, '') }); nameDone = true; }
    else if (!nameDone && line.length <= 70) { blocks.push({ type: 'name', text: line }); nameDone = true; }
    else { blocks.push({ type: 'para', text: line }); nameDone = true; }
  }
  return blocks.filter((b, i, a) => !(b.type === 'gap' && (i === 0 || i === a.length - 1)));
}

const MAP = { '“': '"', '”': '"', '‘': "'", '’': "'", '…': '...', '≥': '>=', '≤': '<=', '→': '->', ' ': ' ', ' ': ' ' };
const WIN = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'); // além de Latin-1 (0x20–0xFF), a WinAnsi cobre estes
export function sanitizeWinAnsi(s) {
  let out = '';
  for (const ch of String(s).normalize('NFC')) {
    const c = MAP[ch] ?? ch, code = c.codePointAt(0);
    out += (code >= 0x20 && code <= 0xFF) || WIN.has(c) ? c : (c.length === 1 && c.trim() === '' ? ' ' : '?');
  }
  return out;
}

export async function buildPdf(text, title = 'Currículo') {
  const pdf = await PDFDocument.create();
  pdf.setTitle(sanitizeWinAnsi(title)); pdf.setProducer('Career Ops Brasil'); pdf.setCreator('Career Ops Brasil');
  const font = await pdf.embedFont(StandardFonts.Helvetica), bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28, H = 841.89, M = 54, maxW = W - 2 * M;
  let page = pdf.addPage([W, H]), y = H - M;
  const ensure = h => { if (y - h < M) { page = pdf.addPage([W, H]); y = H - M; } };
  const wrap = (t, f, size, width) => {
    const lines = []; let cur = '';
    for (const word of sanitizeWinAnsi(t).split(/\s+/).filter(Boolean)) {
      const test = cur ? cur + ' ' + word : word;
      if (f.widthOfTextAtSize(test, size) <= width) cur = test;
      else { if (cur) lines.push(cur); cur = word; }
    }
    if (cur) lines.push(cur); return lines.length ? lines : [''];
  };
  const draw = (t, f, size, indent = 0, lead = 1.35, bulletMark = false) => {
    const lines = wrap(t, f, size, maxW - indent);
    lines.forEach((ln, i) => {
      ensure(size * lead);
      if (bulletMark && i === 0) page.drawText('•', { x: M + indent - 10, y: y - size, size, font, color: rgb(0, 0, 0) });
      page.drawText(ln, { x: M + indent, y: y - size, size, font: f, color: rgb(0, 0, 0) });
      y -= size * lead;
    });
  };
  for (const b of parseResumeText(text)) {
    if (b.type === 'name') { draw(b.text, bold, 18, 0, 1.3); y -= 4; }
    else if (b.type === 'heading') { y -= 6; ensure(24); draw(b.text.toUpperCase(), bold, 11.5, 0, 1.4); y -= 2; }
    else if (b.type === 'bullet') draw(b.text, font, 10.5, 14, 1.3, true);
    else if (b.type === 'gap') y -= 4;
    else draw(b.text, font, 10.5, 0, 1.35);
  }
  return pdf.save();
}

export function buildDocx(text, title = 'Currículo') {
  const kids = [];
  for (const b of parseResumeText(text)) {
    if (b.type === 'name') kids.push(new Paragraph({ heading: HeadingLevel.TITLE, children: [new TextRun({ text: b.text, bold: true, size: 36 })], spacing: { after: 120 } }));
    else if (b.type === 'heading') kids.push(new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun({ text: b.text.toUpperCase(), bold: true, size: 24 })], spacing: { before: 240, after: 80 } }));
    else if (b.type === 'bullet') kids.push(new Paragraph({ bullet: { level: 0 }, children: [new TextRun({ text: b.text, size: 21 })] }));
    else if (b.type === 'gap') continue;
    else kids.push(new Paragraph({ children: [new TextRun({ text: b.text, size: 21 })], spacing: { after: 60 } }));
  }
  return new Document({ creator: 'Career Ops Brasil', title, sections: [{ children: kids }] });
}
export const docxBytes = async (text, title) => {
  const doc = buildDocx(text, title);
  return typeof Blob !== 'undefined' && typeof Buffer === 'undefined' ? Packer.toBlob(doc) : new Uint8Array(await Packer.toBuffer(doc));
};
