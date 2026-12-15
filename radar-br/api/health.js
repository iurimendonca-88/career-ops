import { route, send, realDeps } from './_lib/http.js';
import { aiConfig } from './_lib/ai.js';
import { supabaseCfg } from './_lib/auth.js';

export const makeHandler = deps => route(['GET'], async (_req, res) => {
  const c = aiConfig(deps.env), s = supabaseCfg(deps.env);
  send(res, 200, { ok: true, supabase: { configured: !!(s.url && s.key) }, ai: { configured: !!c, model: c ? c.model : null } });
});
export default async (req, res) => makeHandler(await realDeps())(req, res);
