export class HttpError extends Error {
  constructor(status, code, message, extra) { super(message); this.status = status; this.code = code; this.extra = extra; }
}

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

export async function readBody(req, maxBytes = 300_000) {
  const len = Number(req.headers?.['content-length'] || 0);
  if (len > maxBytes) throw new HttpError(413, 'too_large', 'Requisição grande demais.');
  let b = req.body;
  if (b === undefined || b === null) {
    const chunks = []; let n = 0;
    for await (const c of req) { n += c.length; if (n > maxBytes) throw new HttpError(413, 'too_large', 'Requisição grande demais.'); chunks.push(c); }
    b = Buffer.concat(chunks).toString('utf8');
  }
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch { throw new HttpError(400, 'bad_json', 'JSON inválido.'); } }
  if (!b || typeof b !== 'object' || Array.isArray(b)) throw new HttpError(400, 'bad_json', 'Envie um objeto JSON.');
  return b;
}

// Nunca registra conteúdo de currículo, vaga ou mensagens de erro de terceiros: só o nome do erro.
export const route = (methods, fn) => async (req, res) => {
  try {
    if (!methods.includes(req.method)) { res.setHeader('Allow', methods.join(', ')); throw new HttpError(405, 'method_not_allowed', 'Método não permitido.'); }
    await fn(req, res);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.code, message: e.message, ...(e.extra || {}) });
    console.error('erro interno:', e?.name || 'Error');
    send(res, 500, { error: 'internal', message: 'Erro interno.' });
  }
};

export const realDeps = async () => {
  const { createClient } = await import('@supabase/supabase-js');
  return { env: process.env, createClient, fetch: globalThis.fetch };
};
