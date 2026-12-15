-- Career Ops Brasil — fase 3: cota de IA e texto-base revisado

-- Uso de IA por usuário (limite por hora/dia). Somente SELECT e INSERT: o usuário não consegue apagar para zerar a cota.
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('analyze','tailor')),
  model text,
  created_at timestamptz not null default now()
);
create index ai_usage_user_created_idx on public.ai_usage (user_id, created_at desc);
alter table public.ai_usage enable row level security;
alter table public.ai_usage force row level security;
revoke all on public.ai_usage from anon, public, authenticated;
create policy ai_usage_select on public.ai_usage for select to authenticated using (user_id = (select auth.uid()));
create policy ai_usage_insert on public.ai_usage for insert to authenticated with check (user_id = (select auth.uid()));
grant select, insert on public.ai_usage to authenticated;

-- Texto-base revisado pelo usuário (o extraído fica preservado em extracted_text)
alter table public.resumes add column reviewed_text text;

-- Resultado de IA fica em matches (methodology_version = 'ia-v1'); campos já existem.
-- Versão de currículo: guarda o texto-base usado, para o diff não ficar defasado se a base for editada depois.
alter table public.resume_versions add column base_text text;
