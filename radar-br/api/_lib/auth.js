import { HttpError } from './http.js';

export const supabaseCfg = env => ({ url: (env.SUPABASE_URL || '').trim(), key: (env.SUPABASE_ANON_KEY || '').trim() });

// Cliente com o JWT DO USUÁRIO: toda consulta passa pela RLS. Nenhuma chave de serviço é usada.
export async function authenticate(req, deps) {
  const m = /^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(req.headers?.authorization || '');
  if (!m) throw new HttpError(401, 'unauthenticated', 'Entre na sua conta para usar este recurso.');
  const { url, key } = supabaseCfg(deps.env);
  if (!url || !key) throw new HttpError(503, 'not_configured', 'Supabase não configurado no servidor.');
  const sb = deps.createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { headers: { Authorization: `Bearer ${m[1]}` } } });
  const { data, error } = await sb.auth.getUser(m[1]);
  if (error || !data?.user?.id) throw new HttpError(401, 'unauthenticated', 'Sessão inválida ou expirada. Entre novamente.');
  return { sb, user: data.user };
}
