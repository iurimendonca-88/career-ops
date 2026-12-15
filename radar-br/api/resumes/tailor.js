import { route, send, readBody, HttpError, realDeps } from '../_lib/http.js';
import { authenticate } from '../_lib/auth.js';
import { requireAi, callJson } from '../_lib/ai.js';
import { enforceLimit } from '../_lib/rate.js';
import { loadInputs, audit } from '../_lib/inputs.js';
import { tailorMessages } from '../../src/resume/prompts.js';
import { validateTailor, checkChanges } from '../../src/resume/schema.js';
import { auditResume } from '../../src/resume/audit.js';

export const makeHandler = deps => route(['POST'], async (req, res) => {
  const { sb, user } = await authenticate(req, deps);
  const body = await readBody(req);
  const cfg = requireAi(deps.env);
  const inp = await loadInputs(sb, body);
  await enforceLimit(sb, user, 'tailor', cfg.model, deps.env);
  const gaps = Array.isArray(body.gaps) ? body.gaps.filter(g => typeof g === 'string').slice(0, 10).map(g => g.slice(0, 200)) : [];
  const raw = await callJson({ messages: tailorMessages({ resume: inp.resumeText, job: inp.jobText, language: inp.language, analysis: { gaps } }), cfg, fetchImpl: deps.fetch });
  const v = validateTailor(raw);
  if (!v.ok) throw new HttpError(502, 'ai_bad_output', 'A resposta da IA não passou na validação. Tente novamente.');
  const changes = checkChanges(v.value.changes, inp.resumeText);
  const auditData = auditResume({ original: inp.resumeText, adapted: v.value.text, jobText: inp.jobText });
  const ins = await sb.from('resume_versions').insert({
    user_id: user.id, resume_id: inp.resumeId, job_id: inp.job?.id || null, language: inp.language,
    content: { text: v.value.text, changes, notes: v.value.notes }, base_text: inp.resumeText, audit: auditData, status: 'rascunho',
  }).select('id, created_at').single();
  if (ins.error) throw new HttpError(503, 'db_error', 'Não foi possível salvar a versão gerada.');
  await audit(sb, user, 'resume_version', ins.data.id, 'ia_tailor', { unverified: auditData.facts.unverified.length, changes: changes.length });
  send(res, 200, { id: ins.data.id, created_at: ins.data.created_at, text: v.value.text, changes, notes: v.value.notes, audit: auditData, base_text: inp.resumeText, model: cfg.model });
});
export default async (req, res) => makeHandler(await realDeps())(req, res);
