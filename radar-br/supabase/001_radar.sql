begin;
create table if not exists public.career_br_jobs (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
 url text not null, company text not null, role text not null,
 details jsonb not null default '{}'::jsonb,
 updated_at timestamptz not null default now(),
 unique(user_id,url)
);
alter table public.career_br_jobs enable row level security;
drop policy if exists career_br_owner on public.career_br_jobs;
create policy career_br_owner on public.career_br_jobs for all to authenticated using (auth.uid()=user_id) with check (auth.uid()=user_id);
revoke all on public.career_br_jobs from anon;
grant select,insert,update,delete on public.career_br_jobs to authenticated;
create table if not exists public.career_br_runs (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
 started_at timestamptz not null default now(),
 finished_at timestamptz, status text not null check(status in ('running','completed','partial','failed')),
 evidence jsonb not null default '{}'::jsonb
);
alter table public.career_br_runs enable row level security;
drop policy if exists career_br_runs_owner on public.career_br_runs;
create policy career_br_runs_owner on public.career_br_runs for all to authenticated using(auth.uid()=user_id) with check(auth.uid()=user_id);
revoke all on public.career_br_runs from anon;
grant select,insert,update,delete on public.career_br_runs to authenticated;
commit;
