// Eliminatórios determinísticos do radar. Cada gate devolve { status, evidence }:
//   geografia:       compativel | incompativel | desconhecido
//   inglês / gestão: obrigatorio | desejavel | nao_mencionado | desconhecido
// Regras do documento: eliminatórios prevalecem sobre pontuação; campo desconhecido NÃO é tratado como confirmado.
import { norm, snippet, sectionLines, structure } from './text.js';

const PRESENCIAL_CTX = /presenc|escrit[oó]rio|office|h[ií]brid|on-?site|in[- ]person|na sede|comparec/i;

// Frequência de presença: devolve { kind, perMonth, evidence } ou null. Só vale perto de palavras de presença física.
export function parseOnsiteFrequency(text) {
  const t = String(text ?? '');
  const rules = [
    [/(\d{1,2})\s*(?:x|vezes|dias?)\s*(?:por|na|em|\/|a)\s*semana/gi, m => ({ kind: 'semanal', perMonth: Math.min(31, Number(m[1]) * 4) })],
    [/(\d{1,2})\s*(?:x|vezes|days?)\s*(?:a|per|\/)\s*week/gi, m => ({ kind: 'semanal', perMonth: Math.min(31, Number(m[1]) * 4) })],
    [/(?:semanalmente|toda semana|semanal\b|once a week|weekly|twice a week)/gi, () => ({ kind: 'semanal', perMonth: 4 })],
    [/quinzenal(?:mente)?|a cada (?:15 dias|duas semanas)|biweekly|every (?:two weeks|other week)/gi, () => ({ kind: 'quinzenal', perMonth: 2 })],
    [/(\d{1,2})\s*(?:x|vezes|dias?)\s*(?:por|ao|no|em|\/|a)\s*m[eê]s/gi, m => ({ kind: 'mensal', perMonth: Number(m[1]) })],
    [/(?:uma vez (?:ao|por|no) m[eê]s|mensal(?:mente)?\b|once a month|monthly)/gi, () => ({ kind: 'mensal', perMonth: 1 })],
  ];
  let best = null;
  for (const [re, fn] of rules) {
    for (const m of t.matchAll(re)) {
      const win = t.slice(Math.max(0, m.index - 100), m.index + m[0].length + 100);
      if (!PRESENCIAL_CTX.test(win)) continue;
      const r = { ...fn(m), evidence: snippet(t, m.index, m[0].length) };
      if (!best || r.perMonth > best.perMonth) best = r;
    }
  }
  return best;
}

const FOREIGN = /\b(united states|usa|u\.s\.|canada|uk|united kingdom|europe|emea|apac|india|germany|portugal|spain|mexico|argentina|colombia|chile|australia|singapore|philippines|poland|ireland|netherlands|france|japan)\b|\bus\b/i;
const BRAZIL = /brasil|brazil|\bbr\b|latam|latin america|am[eé]rica latina|worldwide|anywhere|global/i;

export function geoGate(c, rules) {
  const geo = rules.geo || {}, loc = String(c.location || ''), mode = c.work_mode;
  const city = norm(geo.home_city), inHome = !!city && norm(loc).includes(city);
  const brSource = c.source === 'gupy' || c.source === 'inhire';
  if (mode === 'remoto') {
    if (!geo.remote_national) return { status: 'incompativel', evidence: 'Remoto não aceito nas regras' };
    if (brSource || BRAZIL.test(loc)) return { status: 'compativel', evidence: brSource ? 'Remoto em fonte brasileira (' + c.source + ')' : 'Remoto: ' + loc };
    if (FOREIGN.test(loc)) return { status: 'incompativel', evidence: 'Remoto restrito fora do Brasil: ' + loc };
    return { status: 'desconhecido', evidence: loc ? 'Remoto; abrangência geográfica não confirmada (' + loc + ')' : 'Remoto; abrangência geográfica não informada' };
  }
  if (mode === 'presencial' || mode === 'hibrido') {
    if (inHome) return { status: 'compativel', evidence: (mode === 'hibrido' ? 'Híbrido em ' : 'Presencial em ') + loc };
    if (!loc) return { status: 'desconhecido', evidence: 'Local não informado' };
    if (mode === 'presencial') return { status: 'incompativel', evidence: 'Presencial fora de ' + (geo.home_city || 'cidade base') + ': ' + loc };
    const f = parseOnsiteFrequency(c.description);
    const max = Number.isFinite(geo.max_onsite_per_month) ? geo.max_onsite_per_month : 1;
    if (f) return f.perMonth <= max
      ? { status: 'compativel', evidence: `Híbrido fora da cidade base, presença ${f.kind} (≈${f.perMonth}/mês): ${f.evidence}` }
      : { status: 'incompativel', evidence: `Híbrido fora da cidade base com presença ${f.kind} (≈${f.perMonth}/mês): ${f.evidence}` };
    return { status: 'desconhecido', evidence: 'Híbrido fora da cidade base; frequência presencial não informada' };
  }
  return { status: 'desconhecido', evidence: 'Modalidade não confirmada' + (loc ? ' (' + loc + ')' : '') };
}

const EN_RE = /(?:ingl[eê]s\s+(?:avan[cç]ado|fluente)|(?:avan[cç]ado|fluente|flu[eê]ncia)\s+(?:em|de|no)?\s*ingl[eê]s|flu[eê]ncia (?:em|no) ingl[eê]s|advanced english|fluent english|english (?:fluency|proficiency)|(?:fluent|advanced|proficient) in english|profici[eê]ncia (?:em|no) ingl[eê]s)/gi;
const DESIRABLE = /diferencial|desej[aá]vel|nice to have|a plus|bonus|b[oô]nus|bom ter|preferencial|appreciated/i;

function scan(raw, re) {
  let found = null;
  const text = structure(raw);
  for (const { line, sec, off } of sectionLines(text)) {
    for (const m of line.matchAll(re)) {
      const desirable = sec === 'diferencial' || DESIRABLE.test(line);
      const r = { status: desirable ? 'desejavel' : 'obrigatorio', evidence: snippet(text, off + m.index, m[0].length) };
      if (!found || (found.status === 'desejavel' && r.status === 'obrigatorio')) found = r;
    }
  }
  return found;
}

export function englishGate(c, rules) {
  if (rules.gates?.english_advanced === false) return { status: 'nao_mencionado', evidence: 'Gate desligado nas regras' };
  const text = String(c.description || '');
  if (!text.trim()) return { status: 'desconhecido', evidence: 'Descrição não lida; exigência de inglês não verificada' };
  const hit = scan(text, EN_RE);
  if (hit) return hit;
  if (c.description_truncated) return { status: 'desconhecido', evidence: 'Descrição lida só até o limite do conector; exigência de inglês não verificada no restante' };
  return { status: 'nao_mencionado', evidence: 'Inglês avançado não exigido na descrição' };
}

const MGMT_RE = /(?:gest[aã]o de pessoas|gest[aã]o de equipes?|lideran[cç]a de (?:equipes?|times?|pessoas)|liderar (?:equipes?|times?|pessoas)|gerenciar (?:equipes?|times?|pessoas)|gerir (?:equipes?|times?|pessoas)|supervisionar (?:equipes?|times?|pessoas)|coordenar (?:equipes?|times?|pessoas)|people management|manage (?:a )?(?:team|people)|lead(?:ing)? (?:a )?team of|direct reports|subordinados|reports? diretos?)/gi;
const MGMT_TITLE = /\b(gerente|coordenador(?:a)?|supervisor(?:a)?|head|diretor(?:a)?|manager|l[ií]der)\b/i;

export function peopleGate(c, rules) {
  if (rules.gates?.people_management === false) return { status: 'nao_mencionado', evidence: 'Gate desligado nas regras' };
  const text = String(c.description || '');
  if (text.trim()) {
    const found = scan(text, MGMT_RE);
    if (found) return found;
  }
  const tech = /gest[aã]o (?:t[eé]cnica )?de (?:ferramentas?|processos?|sistemas?|plataformas?|integra[cç][oõ]es|projetos?|campanhas?)/i.exec(text);
  if (MGMT_TITLE.test(String(c.title || '')) && tech) return { status: 'nao_mencionado', evidence: 'Cargo de coordenação com gestão técnica de ferramentas/processos, sem gestão de pessoas citada: ' + snippet(text, tech.index, tech[0].length) };
  if (MGMT_TITLE.test(String(c.title || ''))) return { status: 'desconhecido', evidence: 'Cargo de coordenação/gestão: não foi possível confirmar se há gestão de pessoas' + (text.trim() ? '' : ' (descrição não lida)') };
  if (!text.trim()) return { status: 'desconhecido', evidence: 'Descrição não lida; gestão de pessoas não verificada' };
  if (c.description_truncated) return { status: 'desconhecido', evidence: 'Descrição lida só até o limite do conector; gestão de pessoas não verificada no restante' };
  return { status: 'nao_mencionado', evidence: 'Gestão de pessoas não exigida na descrição' };
}

// Decisão: descartada (algum eliminatório incompatível/obrigatório e sem exceção), pendente (algum gate desconhecido), ok.
export function evaluateGates(c, rules) {
  const g = { geografia: geoGate(c, rules), ingles_avancado: englishGate(c, rules), gestao_pessoas: peopleGate(c, rules) };
  const reasons = [];
  if (g.geografia.status === 'incompativel') reasons.push('Geografia: ' + g.geografia.evidence);
  if (g.ingles_avancado.status === 'obrigatorio') reasons.push('Inglês avançado obrigatório: ' + g.ingles_avancado.evidence);
  if (g.gestao_pessoas.status === 'obrigatorio') reasons.push('Gestão de pessoas obrigatória: ' + g.gestao_pessoas.evidence);
  const unknown = [];
  if (g.geografia.status === 'desconhecido') unknown.push('geografia/modalidade');
  if (g.ingles_avancado.status === 'desconhecido') unknown.push('inglês');
  if (g.gestao_pessoas.status === 'desconhecido') unknown.push('gestão de pessoas');
  const exc = (rules.exceptions || []).find(e => norm(e.company) === norm(c.company));
  if (reasons.length && exc) return { decision: unknown.length ? 'pendente' : 'ok', gates: g, reasons: [], unknown, exception: `Exceção explícita do usuário para ${exc.company}${exc.note ? ' — ' + exc.note : ''}; eliminatórios que seriam aplicados: ${reasons.join(' | ')}` };
  if (reasons.length) return { decision: 'descartada', gates: g, reasons, unknown };
  return { decision: unknown.length ? 'pendente' : 'ok', gates: g, reasons: [], unknown };
}
