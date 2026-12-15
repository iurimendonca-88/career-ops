// ADAPTADOR do radar-br (NÃO é cópia do upstream). Substitui o `_http.mjs` do career-ops (que usa cache em disco,
// DNS global e CLI) por um transporte mínimo: quem fornece `ctx.fetchJson/fetchText` é o runner do radar,
// sobre api/_lib/net.js (SSRF-safe). Mantém a mesma assinatura que os providers vendorizados importam.

export class HttpError extends Error {
  constructor(message, status) { super(message); this.name = 'HttpError'; this.status = status; }
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms | 0)));

const TRANSIENT_CODES = new Set(['timeout', 'network', 'dns_failed']);

function retryable(err) {
  const s = err?.status;
  if (s === 429 || (s >= 500 && s < 600)) return true;
  return TRANSIENT_CODES.has(err?.code);
}

async function withRetry(fn, ctx, policy = {}) {
  const retries = Number.isInteger(policy.retries) ? policy.retries : 1;
  const base = policy.baseDelayMs ?? 400, cap = policy.maxDelayMs ?? 1500;
  let attempt = 0;
  for (;;) {
    try { return await fn(); }
    catch (err) {
      if (attempt >= retries || !retryable(err)) throw err;
      if (ctx?.deadlineExceeded?.()) throw err;
      const wait = Math.min(cap, base * 2 ** attempt);
      attempt++;
      await (ctx?.sleep ? ctx.sleep(wait) : sleep(wait));
    }
  }
}

export const fetchJsonWithRetry = (ctx, url, opts = {}, policy = {}) => withRetry(() => ctx.fetchJson(url, opts), ctx, policy);
export const fetchTextWithRetry = (ctx, url, opts = {}, policy = {}) => withRetry(() => ctx.fetchText(url, opts), ctx, policy);
