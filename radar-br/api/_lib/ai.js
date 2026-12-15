import { HttpError } from './http.js';

export function aiConfig(env) {
  const key = (env.AI_API_KEY || '').trim(), model = (env.AI_MODEL || '').trim();
  if (!key || !model) return null;
  const base = (env.AI_BASE_URL || 'https://ai-gateway.vercel.sh/v1').trim().replace(/\/+$/, '');
  const okUrl = /^https:\/\//.test(base) || (env.AI_ALLOW_INSECURE === '1' && /^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(base));
  if (!okUrl) return null;
  const num = (v, d, lo, hi) => { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  return { base, key, model, maxTokens: num(env.AI_MAX_TOKENS, 4000, 500, 8000), timeoutMs: num(env.AI_TIMEOUT_MS, 50000, 1000, 120000) };
}

export const requireAi = env => {
  const c = aiConfig(env);
  if (!c) throw new HttpError(503, 'ai_not_configured', 'A IA não está configurada neste servidor. Defina AI_API_KEY e AI_MODEL (e, se necessário, AI_BASE_URL) nas variáveis do projeto.');
  return c;
};

// Provedor compatível com a API de chat da OpenAI (AI Gateway, OpenRouter, OpenAI, endpoint compatível do Gemini).
// Mensagens de erro do provedor nunca são repassadas (podem repetir o conteúdo enviado).
export async function callJson({ messages, cfg, fetchImpl }) {
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), cfg.timeoutMs);
  let r;
  try {
    r = await fetchImpl(`${cfg.base}/chat/completions`, {
      method: 'POST', signal: ctl.signal,
      headers: { authorization: `Bearer ${cfg.key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: cfg.model, messages, temperature: 0.2, max_tokens: cfg.maxTokens, response_format: { type: 'json_object' } }),
    });
  } catch (e) {
    throw e?.name === 'AbortError' ? new HttpError(504, 'ai_timeout', 'A IA demorou demais para responder. Tente novamente.') : new HttpError(502, 'ai_unreachable', 'Não foi possível contatar o provedor de IA.');
  } finally { clearTimeout(timer); }
  if (r.status === 401 || r.status === 403) throw new HttpError(502, 'ai_auth', 'O provedor de IA recusou a credencial configurada no servidor.');
  if (r.status === 429) throw new HttpError(503, 'ai_provider_limit', 'O provedor de IA atingiu o limite de uso. Tente mais tarde.');
  if (!r.ok) throw new HttpError(502, 'ai_error', 'O provedor de IA retornou um erro.');
  let content;
  try { content = (await r.json())?.choices?.[0]?.message?.content; } catch { /* tratado abaixo */ }
  if (typeof content !== 'string') throw new HttpError(502, 'ai_bad_output', 'A IA devolveu uma resposta inesperada.');
  const body = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try { return JSON.parse(body); } catch { throw new HttpError(502, 'ai_bad_output', 'A IA devolveu uma resposta que não é JSON válido. Tente novamente.'); }
}
