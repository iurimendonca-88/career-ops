// Conectores: roda os providers do motor (engine/, vendorizado do career-ops) sobre o transporte SSRF-safe.
import gupy from '../../../engine/providers/gupy.mjs';
import inhire from '../../../engine/providers/inhire.mjs';
import greenhouse from '../../../engine/providers/greenhouse.mjs';
import lever from '../../../engine/providers/lever.mjs';
import ashby from '../../../engine/providers/ashby.mjs';
import { htmlToText } from '../../../engine/providers/_html-to-text.mjs';
import { HttpError, sleep } from '../../../engine/providers/_http.mjs';
import { safeFetch, NetError } from '../net.js';

export const PROVIDERS = { gupy, inhire, greenhouse, lever, ashby };
export { htmlToText };

// Hosts que os conectores podem consultar (APIs públicas dos ATS). Qualquer outro é recusado antes da rede.
const ALLOWED_HOSTS = [
  /^portal\.gupy\.io$/, /^api\.inhire\.app$/, /^boards-api\.greenhouse\.io$/, /^api\.lever\.co$/, /^api\.eu\.lever\.co$/,
  /^api\.ashbyhq\.com$/, /^jobs\.ashbyhq\.com$/,
];
export const hostAllowed = h => ALLOWED_HOSTS.some(re => re.test(h));

export function pickProvider(entry) {
  if (entry.provider && PROVIDERS[entry.provider]) return PROVIDERS[entry.provider];
  for (const p of Object.values(PROVIDERS)) {
    try { if (p.detect && p.detect(entry)) return p; } catch { /* ignora */ }
  }
  return null;
}

// Contexto entregue ao provider: só o transporte e o relógio. `deadline` = timestamp ms.
export function makeCtx({ deadline, net = {}, sinceMs }) {
  const left = () => deadline - Date.now();
  const call = async (url, opts = {}, json) => {
    let host; try { host = new URL(url).hostname; } catch { throw new NetError('blocked_url', 'URL inválida'); }
    if (!hostAllowed(host)) throw new NetError('blocked_url', 'host de conector não permitido: ' + host);
    if (left() < 1500) throw new NetError('timeout', 'tempo da execução esgotado');
    const r = await safeFetch(url, { ...opts, timeoutMs: Math.min(opts.timeoutMs ?? 9000, left() - 500), maxBytes: Math.min(opts.maxBytes ?? 8 * 1024 * 1024, 10 * 1024 * 1024), redirect: opts.redirect || 'error' }, net);
    if (!r.ok) throw new HttpError(`HTTP ${r.status}`, r.status);
    return json ? JSON.parse(r.text.replace(/^﻿/, '')) : r.text;
  };
  return {
    transport: 'http', fetchJson: (u, o) => call(u, o, true), fetchText: (u, o) => call(u, o, false),
    sleep: ms => sleep(Math.min(ms, Math.max(0, left() - 1500))), deadlineExceeded: () => left() < 1500,
    ...(sinceMs ? { sinceMs } : {}),
  };
}

// Classifica a falha de uma fonte: bloqueada (não prova ausência de vagas) x falha.
export function classifyError(err) {
  const s = err?.status;
  if (s === 401 || s === 403 || s === 429 || s === 451) return { status: 'bloqueada', message: `acesso negado pela fonte (HTTP ${s})` };
  if (err?.code === 'blocked_url' || err?.code === 'blocked_address') return { status: 'falha', message: 'destino recusado pela política de segurança' };
  if (err?.code === 'timeout') return { status: 'falha', message: 'tempo esgotado' };
  if (err?.code === 'too_large') return { status: 'falha', message: 'resposta grande demais para ler' };
  if (s === 404) return { status: 'falha', message: 'fonte não encontrada (HTTP 404): confira o link da página de carreira' };
  if (s) return { status: 'falha', message: `HTTP ${s}` };
  if (err?.code === 'dns_failed' || err?.code === 'network') return { status: 'falha', message: 'não foi possível conectar à fonte' };
  return { status: 'falha', message: 'resposta inesperada da fonte' };
}

// Lê uma fonte. Retorna { jobs, truncated } ou lança.
export async function readSource(entry, ctx) {
  const p = pickProvider(entry);
  if (!p) throw Object.assign(new Error('provedor não reconhecido'), { code: 'unknown_provider' });
  const e = { ...entry };
  if (p.id === 'gupy') e.provider = 'gupy';
  const jobs = await p.fetch(e, ctx);
  const trunc = jobs?.truncated || Object.entries(jobs || {}).find(([k]) => /Truncated$|Incomplete$/.test(k))?.[1] || null;
  return { provider: p.id, jobs: Array.isArray(jobs) ? [...jobs] : [], truncated: trunc ? (typeof trunc === 'object' ? trunc.reason || 'parcial' : 'parcial') : null };
}
