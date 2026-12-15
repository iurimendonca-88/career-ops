import { route, send, readBody, HttpError, realDeps } from '../_lib/http.js';
import { authenticate } from '../_lib/auth.js';
import { requireAi, callJson } from '../_lib/ai.js';
import { enforceLimit } from '../_lib/rate.js';
import { loadInputs, audit } from '../_lib/inputs.js';
import { analysisMessages } from '../../src/resume/prompts.js';
import { finalizeAnalysis, toMatchRow, METHOD_VERSION } from '../../src/resume/schema.js';

export const makeHandler = deps => route(['POST'], async (req, res) => {
  const { sb, user } = await authenticate(req, deps);          // sem sessão válida, nada de IA
  const body = await readBody(req);
  const cfg = requireAi(deps.env);
  const inp = await loadInputs(sb, body);
  await enforceLimit(sb, user, 'analyze', cfg.model, deps.env);
  const raw = await callJson({ messages: analysisMessages({ resume: inp.resumeText, job: inp.jobText, rules: inp.rules }), cfg, fetchImpl: deps.fetch });
  const f = finalizeAnalysis(raw, { resumeText: inp.resumeText, jobText: inp.jobText });
  if (!f.ok) throw new HttpError(502, 'ai_bad_output', 'A resposta da IA não passou na validação. Tente novamente.');
  let saved = false;
  if (inp.job) {
    const up = await sb.from('matches').upsert({ ...toMatchRow(f.result), user_id: user.id, job_id: inp.job.id }, { onConflict: 'job_id,methodology_version' });
    saved = !up.error;
  }
  await audit(sb, user, 'match', inp.job?.id, 'ia_analyze', { score: f.result.score, confidence: f.result.confidence, methodology: METHOD_VERSION });
  send(res, 200, { result: f.result, saved, model: cfg.model });
});
export default async (req, res) => makeHandler(await realDeps())(req, res);
