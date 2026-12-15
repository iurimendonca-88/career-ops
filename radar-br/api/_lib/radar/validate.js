// Validação de vigência do anúncio. Regras: HTTP 200 sozinho NÃO prova inscrições abertas; 403/429 NÃO prova encerramento.
import { safeFetch } from '../net.js';
import { snippet } from '../../../src/radar/text.js';

export const CLOSED_RE = /(?:vaga (?:encerrada|expirada|finalizada|preenchida|n[aã]o est[aá] mais (?:dispon[ií]vel|aberta))|inscri[cç][oõ]es (?:encerradas|finalizadas)|processo seletivo (?:encerrado|finalizado)|esta vaga (?:foi )?(?:encerrada|fechada)|position (?:has been )?(?:closed|filled)|no longer (?:accepting|available)|(?:job|posting|position) (?:is )?(?:no longer|not) (?:available|open|active)|this (?:job|posting) has expired|job (?:has )?expired)/i;

// Evidência por listagem oficial (API pública da fonte, lida nesta execução).
export function listingEvidence(c, now = new Date()) {
  return { status: 'aberta_confirmada', http_status: 200, evidence: `Listada na API pública oficial (${c.source}) em ${now.toISOString()}; a lista da fonte só traz vagas publicadas` };
}

export function parseJobPostingLd(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      const walk = v => { if (Array.isArray(v)) v.forEach(walk); else if (v && typeof v === 'object') { if (/JobPosting/.test([].concat(v['@type'] || []).join(','))) out.push(v); if (v['@graph']) walk(v['@graph']); } };
      walk(JSON.parse(m[1]));
    } catch { /* json-ld inválido */ }
  }
  return out[0] || null;
}

// robots.txt (RFC 9309, simplificado): grupo "*" e nosso token; casa o caminho mais longo; Allow vence empate.
export function robotsAllows(body, path, token = 'careeropsbr') {
  const groups = []; let cur = null, lastWasUA = false;
  for (const raw of String(body).split(/\r?\n/)) {
    const line = raw.replace(/#.*$/, '').trim(); if (!line) continue;
    const i = line.indexOf(':'); if (i < 0) continue;
    const k = line.slice(0, i).trim().toLowerCase(), v = line.slice(i + 1).trim();
    if (k === 'user-agent') { if (!lastWasUA) { cur = { agents: [], rules: [] }; groups.push(cur); } cur.agents.push(v.toLowerCase()); lastWasUA = true; continue; }
    lastWasUA = false;
    if (cur && (k === 'allow' || k === 'disallow')) cur.rules.push({ allow: k === 'allow', pat: v });
  }
  const pick = groups.filter(g => g.agents.some(a => a !== '*' && token.includes(a)));
  const use = pick.length ? pick : groups.filter(g => g.agents.includes('*'));
  let best = null;
  for (const g of use) for (const r of g.rules) {
    if (!r.pat) continue;
    const re = new RegExp('^' + r.pat.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\\\$$/, '$'));
    if (re.test(path)) { const len = r.pat.length; if (!best || len > best.len || (len === best.len && r.allow)) best = { len, allow: r.allow }; }
  }
  return best ? best.allow : true;
}

export async function robotsCheck(url, net = {}) {
  const u = new URL(url);
  let r;
  try { r = await safeFetch(`https://${u.hostname}/robots.txt`, { timeoutMs: 5000, maxBytes: 200_000, acceptHeader: 'text/plain, */*;q=0.5' }, net); }
  catch { return { allowed: false, unknown: true, reason: 'robots.txt inacessível' }; }
  if (r.status === 404 || r.status === 410) return { allowed: true };
  if (r.status === 401 || r.status === 403) return { allowed: false, reason: `robots.txt negou acesso (HTTP ${r.status})` };
  if (!r.ok) return { allowed: false, unknown: true, reason: `robots.txt indisponível (HTTP ${r.status})` };
  return robotsAllows(r.text, u.pathname + u.search) ? { allowed: true } : { allowed: false, reason: 'robots.txt não permite leitura automatizada desta página' };
}

// Abre a página oficial da vaga. Retorna { status, evidence, http_status, description? }.
export async function checkPage(job, { net = {}, now = new Date() } = {}) {
  const stamp = now.toISOString();
  const rb = await robotsCheck(job.canonical_url, net);
  if (!rb.allowed) return { status: rb.unknown ? 'nao_confirmada' : 'acesso_bloqueado', evidence: `${rb.reason} (${stamp})`, http_status: null };
  let r;
  try { r = await safeFetch(job.canonical_url, { timeoutMs: 9000, maxBytes: 1_500_000, acceptHeader: 'text/html, application/xhtml+xml', accept: /html|xml|plain/i }, net); }
  catch (e) {
    const map = { blocked_url: 'URL recusada pela política de segurança', blocked_address: 'URL recusada pela política de segurança', bad_content_type: 'conteúdo não é uma página HTML', too_large: 'página grande demais', timeout: 'tempo esgotado', dns_failed: 'nome não resolve', network: 'falha de conexão', too_many_redirects: 'redirecionamentos demais', redirect_refused: 'redirecionamento recusado' };
    return { status: 'nao_confirmada', evidence: `Não foi possível ler a página: ${map[e.code] || 'erro'} (${stamp})`, http_status: null };
  }
  const s = r.status;
  if (s === 404 || s === 410) return { status: 'encerrada', evidence: `Página oficial respondeu HTTP ${s} (${stamp})`, http_status: s };
  if (s === 401 || s === 403 || s === 429 || s === 451) return { status: 'acesso_bloqueado', evidence: `Acesso negado pela fonte (HTTP ${s}); isso NÃO prova que a vaga encerrou (${stamp})`, http_status: s };
  if (!r.ok) return { status: 'nao_confirmada', evidence: `Resposta HTTP ${s}; sem prova de vigência (${stamp})`, http_status: s };
  const html = r.text, plain = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ');
  const ld = parseJobPostingLd(html);
  if (ld?.validThrough) {
    const t = new Date(ld.validThrough);
    if (!Number.isNaN(t.getTime())) return t.getTime() < now.getTime()
      ? { status: 'encerrada', evidence: `JobPosting.validThrough=${ld.validThrough} já passou (${stamp})`, http_status: s }
      : { status: 'aberta_confirmada', evidence: `JobPosting.validThrough=${ld.validThrough} ainda não passou; página sem aviso de encerramento (${stamp})`, http_status: s, description: ld.description };
  }
  const m = CLOSED_RE.exec(plain);
  if (m) return { status: 'encerrada', evidence: `Página indica encerramento: "${snippet(plain, m.index, m[0].length, 30)}" (${stamp})`, http_status: s };
  return { status: 'nao_confirmada', evidence: `Página acessível (HTTP ${s}) sem aviso de encerramento, mas HTTP 200 não comprova inscrições abertas (${stamp})`, http_status: s, description: ld?.description };
}

// Releitura do quadro oficial do ATS: presente → aberta; ausente de um quadro lido por inteiro → encerrada.
export function boardVerdict(cand, boardJobs, truncated, now = new Date()) {
  const stamp = now.toISOString();
  const key = cand.ats_id, url = cand.canonical_url;
  const present = boardJobs.some(j => (j.ats_id && key && j.ats_id === key) || j.canonical_url === url);
  if (present) return { status: 'aberta_confirmada', http_status: 200, evidence: `Ainda listada no quadro oficial (${cand.source}, ${boardJobs.length} vagas lidas) em ${stamp}` };
  if (truncated) return { status: 'nao_confirmada', http_status: null, evidence: `Não encontrada, mas a leitura do quadro foi parcial (${truncated}); sem prova de encerramento (${stamp})` };
  return { status: 'encerrada', http_status: 200, evidence: `Não consta mais no quadro oficial (${cand.source}, ${boardJobs.length} vagas lidas) em ${stamp}` };
}
