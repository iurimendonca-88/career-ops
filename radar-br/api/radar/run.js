import { route, send, HttpError, realDeps } from '../_lib/http.js';
import { authenticate } from '../_lib/auth.js';
import { runRadar } from '../_lib/radar/run.js';
import { normalizeRules } from '../../src/radar/rules.js';
import { randomUUID } from 'node:crypto';

const MIN_GAP_MS = 90_000, STUCK_MS = 3 * 60_000, PER_DAY = 12;

export const makeHandler = deps => route(['POST'], async (req, res) => {
  const { sb, user } = await authenticate(req, deps);
  const now = deps.now || (() => new Date());
  const t = now().getTime();
  // Limites contados em audit_events (o usuário só consegue inserir/ler, não apagar para zerar o limite).
  const ev = await sb.from('audit_events').select('created_at').eq('action', 'radar_run_start').gte('created_at', new Date(t - 86400e3).toISOString());
  const run = await sb.from('radar_runs').select('status,started_at').eq('status', 'em_andamento').gte('started_at', new Date(t - STUCK_MS).toISOString());
  if (ev.error || run.error) throw new HttpError(503, 'db_unavailable', 'Não foi possível verificar execuções anteriores.');
  if (run.data.length) throw new HttpError(409, 'run_in_progress', 'Já existe uma pesquisa em andamento. Aguarde terminar.');
  if (ev.data.some(r => t - new Date(r.created_at).getTime() < MIN_GAP_MS)) throw new HttpError(429, 'rate_limited', 'Aguarde cerca de 1 minuto entre pesquisas.');
  if (ev.data.length >= PER_DAY) throw new HttpError(429, 'rate_limited', `Limite de ${PER_DAY} pesquisas manuais por dia atingido.`);

  const prefs = await sb.from('search_preferences').select('rules').maybeSingle();
  if (prefs.error) throw new HttpError(503, 'db_unavailable', 'Não foi possível ler suas regras do radar.');
  const { rules, errors } = normalizeRules(prefs.data?.rules);
  if (errors.length) throw new HttpError(400, 'invalid_rules', 'Corrija as regras do radar: ' + errors.join('; '));
  if (!rules.sources.some(x => x.enabled !== false)) throw new HttpError(400, 'no_sources', 'Configure ao menos uma fonte nas regras do radar.');
  const mark = await sb.from('audit_events').insert({ user_id: user.id, entity: 'radar_run', action: 'radar_run_start', detail: {} });
  if (mark.error) throw new HttpError(503, 'db_unavailable', 'Não foi possível registrar a pesquisa.');
  const report = await runRadar({ sb, user, rules, net: deps.net, now, trigger: 'manual', windowKey: `manual-${now().toISOString().slice(0, 16)}-${randomUUID().slice(0, 8)}`, budgetMs: deps.budgetMs ?? 40000 });
  send(res, 200, report);
});
export default async (req, res) => makeHandler(await realDeps())(req, res);
