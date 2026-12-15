-- Career Ops Brasil — preserva o estado "Currículo preparado" e dá unicidade às notas por metodologia
alter table public.applications drop constraint applications_status_check;
alter table public.applications add constraint applications_status_check check (status in
  ('a_candidatar','curriculo_preparado','candidatado','em_processo','entrevista','oferta','recusado','descartado','desistencia'));

-- uma nota de aderência por vaga e por metodologia (ex.: 'manual-v1' = informada pelo usuário)
create unique index matches_job_methodology_uidx on public.matches (job_id, methodology_version);
