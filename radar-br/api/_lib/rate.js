import { HttpError } from './http.js';
const int = (v, d) => { const n = parseInt(v, 10); return Number.isFinite(n) && n > 0 ? n : d; };

// Registra a chamada ANTES de contar (a tabela só aceita INSERT/SELECT do usuário, então ele não consegue zerar a cota).
export async function enforceLimit(sb, user, kind, model, env) {
  const hourly = int(env.AI_LIMIT_PER_HOUR, 20), daily = int(env.AI_LIMIT_PER_DAY, 80);
  const ins = await sb.from('ai_usage').insert({ user_id: user.id, kind, model: model || null });
  if (ins.error) throw new HttpError(503, 'usage_unavailable', 'Não foi possível verificar o limite de uso da IA.');
  const count = async ms => {
    const r = await sb.from('ai_usage').select('id', { count: 'exact', head: true }).eq('user_id', user.id).gte('created_at', new Date(Date.now() - ms).toISOString());
    if (r.error) throw new HttpError(503, 'usage_unavailable', 'Não foi possível verificar o limite de uso da IA.');
    return r.count ?? 0;
  };
  if (await count(3600e3) > hourly) throw new HttpError(429, 'rate_limited', `Limite de ${hourly} usos de IA por hora atingido. Tente mais tarde.`);
  if (await count(86400e3) > daily) throw new HttpError(429, 'rate_limited', `Limite de ${daily} usos de IA por dia atingido. Tente amanhã.`);
}
