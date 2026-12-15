import { HttpError } from './http.js';
import { cleanText } from '../../src/resume/text.js';

const LANGS = ['pt-BR', 'en', 'es'];

// Carrega currículo e vaga SEMPRE pelo cliente do usuário (RLS). Exige consentimento explícito para enviar à IA.
export async function loadInputs(sb, body) {
  if (body.consent !== true) throw new HttpError(400, 'consent_required', 'Confirme que o texto do currículo e da vaga pode ser enviado ao provedor de IA.');
  if (typeof body.resume_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.resume_id)) throw new HttpError(400, 'bad_request', 'Informe o currículo (resume_id).');
  const r = await sb.from('resumes').select('id, reviewed_text, extracted_text, profile_reviewed').eq('id', body.resume_id).maybeSingle();
  if (r.error) throw new HttpError(503, 'db_error', 'Não foi possível ler o currículo.');
  if (!r.data) throw new HttpError(404, 'resume_not_found', 'Currículo não encontrado.');
  if (!r.data.profile_reviewed) throw new HttpError(409, 'resume_not_reviewed', 'Revise e confirme o texto-base do currículo antes de usar a IA.');
  const resumeText = cleanText(r.data.reviewed_text || r.data.extracted_text || '', 40000);
  if (resumeText.length < 200) throw new HttpError(422, 'resume_too_short', 'O texto do currículo está curto demais para análise.');

  let jobText, job = null;
  if (body.job_id !== undefined && body.job_id !== null) {
    if (typeof body.job_id !== 'string' || !/^[0-9a-f-]{36}$/i.test(body.job_id)) throw new HttpError(400, 'bad_request', 'job_id inválido.');
    const j = await sb.from('jobs').select('id, company, title, location, work_mode, salary_info, description').eq('id', body.job_id).maybeSingle();
    if (j.error) throw new HttpError(503, 'db_error', 'Não foi possível ler a vaga.');
    if (!j.data) throw new HttpError(404, 'job_not_found', 'Vaga não encontrada.');
    job = j.data;
    jobText = cleanText(`${job.title} — ${job.company}\nLocal: ${job.location || 'não informado'}\nModalidade: ${job.work_mode || 'desconhecido'}\nSalário: ${job.salary_info || 'não divulgado'}\n\n${job.description || ''}`, 20000);
    if (cleanText(job.description || '').length < 80) throw new HttpError(422, 'job_description_required', 'A vaga não tem descrição. Cole a descrição integral do anúncio (origem manual).');
  } else {
    jobText = cleanText(typeof body.job_text === 'string' ? body.job_text : '', 20000);
    if (jobText.length < 80) throw new HttpError(422, 'job_description_required', 'Cole a descrição integral da vaga (mínimo de 80 caracteres).');
  }
  const rules = typeof body.rules === 'string' ? cleanText(body.rules, 4000) : '';
  const language = LANGS.includes(body.language) ? body.language : 'pt-BR';
  return { resumeId: r.data.id, resumeText, job, jobText, rules, language };
}

export const audit = (sb, user, entity, entity_id, action, detail) =>
  sb.from('audit_events').insert({ user_id: user.id, entity, entity_id: entity_id || null, action, detail: detail || {} });
