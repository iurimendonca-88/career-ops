// Busca HTTP segura contra SSRF, usada por conectores e pela leitura da descrição oficial da vaga.
// Regras (todas por salto, inclusive redirecionamentos):
//  - só https, porta 443, sem usuário/senha na URL, sem IP literal, sem nomes locais/internos;
//  - o nome é resolvido AQUI, TODOS os endereços precisam ser públicos (isBlockedAddress do motor) e a conexão
//    é fixada no endereço validado (anti DNS-rebinding); SNI/Host/certificado continuam os do nome;
//  - redirecionamento manual (máx. 3), cada destino revalidado; sem cookies nem credenciais;
//  - tempo e tamanho limitados; corpo lido em fluxo e cortado.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';
import { isBlockedAddress } from '../../engine/providers/_ip-guard.mjs';

export class NetError extends Error {
  constructor(code, message, extra = {}) { super(message); this.name = 'NetError'; this.code = code; Object.assign(this, extra); }
}

export const USER_AGENT = 'CareerOpsBR/1.0 (radar pessoal de vagas; leitura pública)';
const FORBIDDEN_REQ_HEADERS = new Set(['host', 'cookie', 'authorization', 'proxy-authorization', 'connection', 'content-length', 'transfer-encoding']);
const BLOCKED_SUFFIXES = ['.local', '.localhost', '.internal', '.localdomain', '.lan', '.home', '.home.arpa', '.intranet', '.corp', '.private'];

/** Valida a URL sem rede. Lança NetError('blocked_url'). Devolve URL normalizada. */
export function vetUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch { throw new NetError('blocked_url', 'URL inválida'); }
  if (u.protocol !== 'https:') throw new NetError('blocked_url', 'somente https é permitido');
  if (u.username || u.password) throw new NetError('blocked_url', 'URL com credenciais não é permitida');
  if (u.port && u.port !== '443') throw new NetError('blocked_url', 'porta não permitida');
  const host = u.hostname.toLowerCase().replace(/\.$/, '');
  if (!host || net.isIP(host) || host.startsWith('[')) throw new NetError('blocked_url', 'IP literal não é permitido');
  if (!host.includes('.') || BLOCKED_SUFFIXES.some((s) => host.endsWith(s)) || host === 'localhost') throw new NetError('blocked_url', 'nome de host local/interno');
  if (!/^[a-z0-9.-]+$/.test(host)) throw new NetError('blocked_url', 'nome de host inválido');
  u.hash = '';
  return u;
}

async function defaultLookup(host) {
  return dns.promises.lookup(host, { all: true, verbatim: true });
}

/** Resolve e exige que TODOS os endereços sejam públicos. Devolve o endereço a fixar. */
export async function resolvePublic(host, lookup = defaultLookup) {
  let addrs;
  try { addrs = await lookup(host); } catch (e) { throw new NetError('dns_failed', 'falha ao resolver o nome', { cause: e?.code }); }
  if (!Array.isArray(addrs) || addrs.length === 0) throw new NetError('dns_failed', 'nome sem endereço');
  for (const a of addrs) {
    if (isBlockedAddress(a.address)) throw new NetError('blocked_address', 'o nome resolve para endereço não público');
  }
  const first = [...addrs].sort((a, b) => a.family - b.family)[0];
  return { address: first.address, family: first.family };
}

function decode(buf, contentType) {
  const m = /charset=([\w-]+)/i.exec(contentType || '');
  let label = (m ? m[1] : 'utf-8').toLowerCase();
  if (label === 'iso-8859-1' || label === 'latin1') label = 'windows-1252';
  try { return new TextDecoder(label).decode(buf); } catch { return new TextDecoder('utf-8').decode(buf); }
}

/** Transporte padrão: https.request fixado no endereço validado. */
export function defaultTransport({ url, address, family, method, headers, timeoutMs, maxBytes, tlsOptions }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn, v) => { if (!settled) { settled = true; clearTimeout(timer); fn(v); } };
    const req = https.request({
      protocol: 'https:', hostname: url.hostname, port: 443, path: url.pathname + url.search, method, headers,
      servername: url.hostname, agent: false, ...(tlsOptions || {}),
      lookup: (_h, opts, cb) => (opts && opts.all ? cb(null, [{ address, family }]) : cb(null, address, family)),
    }, (res) => {
      const chunks = []; let size = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > maxBytes) { res.destroy(); done(reject, new NetError('too_large', 'resposta maior que o limite', { status: res.statusCode })); return; }
        chunks.push(c);
      });
      res.on('end', () => done(resolve, { status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', (e) => done(reject, new NetError('network', 'erro de leitura', { cause: e?.code })));
    });
    const timer = setTimeout(() => { req.destroy(); done(reject, new NetError('timeout', 'tempo esgotado')); }, timeoutMs);
    req.on('error', (e) => done(reject, e instanceof NetError ? e : new NetError('network', 'erro de conexão', { cause: e?.code })));
    req.end();
  });
}

/**
 * GET/HEAD seguro. Não lança em status HTTP != 2xx (quem chama decide); lança NetError nas violações de rede.
 * opts: { method, headers, timeoutMs=8000, maxBytes=2MB, redirect:'follow'|'error', maxRedirects=3, accept: RegExp (tipo de conteúdo) }
 * deps: { lookup, transport, tlsOptions }  (injeção só para testes; produção nunca passa deps)
 * Retorna { status, ok, headers, text, url, redirects }.
 */
export async function safeFetch(rawUrl, opts = {}, deps = {}) {
  const lookup = deps.lookup || defaultLookup, transport = deps.transport || defaultTransport;
  const method = (opts.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') throw new NetError('blocked_url', 'método não permitido');
  const timeoutMs = Math.min(Math.max(opts.timeoutMs ?? 8000, 500), 30000);
  const maxBytes = Math.min(Math.max(opts.maxBytes ?? 2 * 1024 * 1024, 1024), 10 * 1024 * 1024);
  const maxRedirects = opts.redirect === 'error' ? 0 : (opts.maxRedirects ?? 3);
  const headers = { 'user-agent': USER_AGENT, accept: opts.acceptHeader || 'application/json, text/html;q=0.9, */*;q=0.5', 'accept-encoding': 'identity' };
  for (const [k, v] of Object.entries(opts.headers || {})) {
    const key = k.toLowerCase();
    if (!FORBIDDEN_REQ_HEADERS.has(key) && typeof v === 'string' && !/[\r\n]/.test(v)) headers[key] = v;
  }
  let url = vetUrl(rawUrl), redirects = 0;
  for (;;) {
    const { address, family } = await resolvePublic(url.hostname.replace(/\.$/, ''), lookup);
    const res = await transport({ url, address, family, method, headers, timeoutMs, maxBytes, tlsOptions: deps.tlsOptions });
    const status = res.status;
    if ([301, 302, 303, 307, 308].includes(status)) {
      const loc = res.headers?.location;
      if (opts.redirect === 'error') throw new NetError('redirect_refused', 'redirecionamento recusado', { status });
      if (!loc) throw new NetError('redirect_refused', 'redirecionamento sem destino', { status });
      if (redirects >= maxRedirects) throw new NetError('too_many_redirects', 'redirecionamentos demais', { status });
      redirects++;
      url = vetUrl(new URL(loc, url).toString());
      continue;
    }
    const ctype = String(res.headers?.['content-type'] || '');
    if (opts.accept && status >= 200 && status < 300 && !opts.accept.test(ctype)) throw new NetError('bad_content_type', 'tipo de conteúdo inesperado', { status });
    return { status, ok: status >= 200 && status < 300, headers: res.headers || {}, text: method === 'HEAD' ? '' : decode(res.body, ctype), url: url.toString(), redirects };
  }
}
