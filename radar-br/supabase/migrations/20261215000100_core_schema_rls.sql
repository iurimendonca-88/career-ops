-- Career Ops Brasil — esquema base (Fase 2)
-- Sem dados pessoais. Toda tabela pessoal tem user_id + RLS. Sem acesso anônimo.

create or replace function public.set_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin new.updated_at = now(); return new; end $$;

-- ---------- profiles ----------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;
revoke execute on function public.handle_new_user() from public, anon, authenticated;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------- search_preferences (1 por usuário) ----------
create table public.search_preferences (
  user_id uuid primary key references auth.users(id) on delete cascade,
  rules jsonb not null default '{}'::jsonb,       -- regras editáveis (geografia, salário, scoring)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- jobs ----------
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  company text not null,
  title text not null,
  location text,
  work_mode text check (work_mode in ('remoto','hibrido','presencial','desconhecido')) default 'desconhecido',
  onsite_frequency text,                           -- ex.: 'mensal', 'semanal', null se desconhecido
  employment_type text,                            -- CLT, PJ...
  canonical_url text not null,
  ats_id text,                                     -- id do ATS quando disponível
  dedupe_key text not null,                        -- empresa+cargo+local normalizados
  description text,
  published_at timestamptz,
  salary_info text,
  salary_kind text check (salary_kind in ('informado','estimado','nao_divulgado')) default 'nao_divulgado',
  origin text not null default 'manual' check (origin in ('manual','radar','import')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (user_id, canonical_url),
  unique (user_id, dedupe_key)
);
create index jobs_user_created_idx on public.jobs (user_id, created_at desc);

-- ---------- job_sources ----------
create table public.job_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  job_id uuid not null,
  source text not null,                            -- gupy, linkedin, greenhouse...
  url text not null,
  first_seen_at timestamptz not null default now(),
  last_checked_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (job_id, user_id) references public.jobs (id, user_id) on delete cascade,
  unique (job_id, url)
);
create index job_sources_user_job_idx on public.job_sources (user_id, job_id);

-- ---------- job_validations (status do ANÚNCIO, separado da candidatura) ----------
create table public.job_validations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  job_id uuid not null,
  status text not null check (status in
    ('aberta_confirmada','encerrada','acesso_bloqueado','nao_confirmada','duplicada','descartada')),
  evidence text,                                   -- trecho/indício verificável
  http_status int,
  discard_reason text,
  checked_at timestamptz not null default now(),
  foreign key (job_id, user_id) references public.jobs (id, user_id) on delete cascade
);
create index job_validations_user_job_idx on public.job_validations (user_id, job_id, checked_at desc);

-- ---------- matches ----------
create table public.matches (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  job_id uuid not null,
  score numeric(5,2) check (score between 0 and 100),
  breakdown jsonb not null default '{}'::jsonb,    -- técnica, experiência, senioridade, contexto, remuneração
  gates jsonb not null default '{}'::jsonb,        -- geografia e eliminatórios (separados do score)
  strengths text[] not null default '{}',
  gaps text[] not null default '{}',
  recommendation text,
  confidence text check (confidence in ('baixa','media','alta')),
  methodology_version text not null default 'v1',
  created_at timestamptz not null default now(),
  foreign key (job_id, user_id) references public.jobs (id, user_id) on delete cascade
);
create index matches_user_job_idx on public.matches (user_id, job_id, created_at desc);

-- ---------- applications (status da CANDIDATURA) ----------
create table public.applications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  job_id uuid not null,
  status text not null default 'a_candidatar' check (status in
    ('a_candidatar','candidatado','em_processo','entrevista','oferta','recusado','descartado','desistencia')),
  applied_at timestamptz,
  source text not null default 'manual' check (source in ('manual','import')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (job_id, user_id) references public.jobs (id, user_id) on delete cascade,
  unique (job_id)
);
create index applications_user_idx on public.applications (user_id, status);

-- ---------- resumes ----------
create table public.resumes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  original_filename text not null,
  storage_path text not null,                      -- bucket 'resumes', pasta = user_id
  mime_type text not null check (mime_type in
    ('application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain')),
  size_bytes int not null check (size_bytes > 0 and size_bytes <= 10485760),
  extracted_text text,
  profile_reviewed boolean not null default false, -- usuário revisou o perfil base extraído
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, user_id),
  unique (storage_path)
);
create index resumes_user_idx on public.resumes (user_id, created_at desc);

-- ---------- resume_versions (adaptações por vaga) ----------
create table public.resume_versions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  resume_id uuid not null,
  job_id uuid,
  language text not null default 'pt-BR',
  content jsonb not null,
  diff jsonb,
  justification text,
  status text not null default 'rascunho' check (status in ('rascunho','aprovado')),
  pdf_path text,
  docx_path text,
  audit jsonb,                                     -- auditoria ATS/fatos
  created_at timestamptz not null default now(),
  approved_at timestamptz,
  foreign key (resume_id, user_id) references public.resumes (id, user_id) on delete cascade,
  foreign key (job_id, user_id) references public.jobs (id, user_id) on delete set null (job_id)
);
create index resume_versions_user_idx on public.resume_versions (user_id, created_at desc);
create index resume_versions_resume_idx on public.resume_versions (resume_id);
create index resume_versions_job_idx on public.resume_versions (job_id);

-- ---------- radar_runs / radar_run_sources ----------
create table public.radar_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  trigger text not null check (trigger in ('manual','cron')),
  window_key text not null,                        -- idempotência: 1 execução por janela
  status text not null default 'em_andamento' check (status in
    ('em_andamento','sucesso','sucesso_vazio','parcial','falha')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  discovered int not null default 0,
  validated int not null default 0,
  discarded int not null default 0,
  pending int not null default 0,
  error text,
  unique (id, user_id),
  unique (user_id, window_key)
);
create index radar_runs_user_idx on public.radar_runs (user_id, started_at desc);

create table public.radar_run_sources (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  run_id uuid not null,
  source text not null,
  status text not null check (status in ('ok','vazio','bloqueada','falha')),
  discovered int not null default 0,
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  foreign key (run_id, user_id) references public.radar_runs (id, user_id) on delete cascade
);
create index radar_run_sources_run_idx on public.radar_run_sources (user_id, run_id);

-- ---------- audit_events (somente inserção) ----------
create table public.audit_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entity text not null,
  entity_id uuid,
  action text not null,
  detail jsonb not null default '{}'::jsonb,       -- sem PII nem conteúdo de currículo
  created_at timestamptz not null default now()
);
create index audit_events_user_idx on public.audit_events (user_id, created_at desc);

-- ---------- updated_at triggers ----------
do $$ declare t text; begin
  foreach t in array array['profiles','search_preferences','jobs','applications','resumes'] loop
    execute format('create trigger set_updated_at before update on public.%I
      for each row execute function public.set_updated_at()', t);
  end loop;
end $$;

-- ---------- RLS ----------
do $$ declare t text; begin
  foreach t in array array['profiles','search_preferences','jobs','job_sources','job_validations',
    'matches','applications','resumes','resume_versions','radar_runs','radar_run_sources','audit_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
  end loop;
end $$;

-- profiles: chave é id
create policy profiles_select on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));
grant select, update on public.profiles to authenticated;

-- tabelas com CRUD completo por user_id
do $$ declare t text; begin
  foreach t in array array['search_preferences','jobs','job_sources','job_validations',
    'matches','applications','resumes','resume_versions','radar_runs','radar_run_sources'] loop
    execute format('create policy %1$s_select on public.%1$I for select to authenticated using (user_id = (select auth.uid()))', t);
    execute format('create policy %1$s_insert on public.%1$I for insert to authenticated with check (user_id = (select auth.uid()))', t);
    execute format('create policy %1$s_update on public.%1$I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t);
    execute format('create policy %1$s_delete on public.%1$I for delete to authenticated using (user_id = (select auth.uid()))', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

-- audit_events: ler e inserir; nunca alterar/apagar
create policy audit_events_select on public.audit_events for select to authenticated using (user_id = (select auth.uid()));
create policy audit_events_insert on public.audit_events for insert to authenticated with check (user_id = (select auth.uid()));
grant select, insert on public.audit_events to authenticated;

-- ---------- Storage privado ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('resumes', 'resumes', false, 10485760,
  array['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document','text/plain'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create policy resumes_obj_select on storage.objects for select to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy resumes_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy resumes_obj_update on storage.objects for update to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy resumes_obj_delete on storage.objects for delete to authenticated
  using (bucket_id = 'resumes' and (storage.foldername(name))[1] = (select auth.uid())::text);
