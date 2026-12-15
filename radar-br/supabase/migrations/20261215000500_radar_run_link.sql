-- Career Ops Brasil — fase 4: liga as vagas descobertas à execução do radar que as encontrou
alter table public.jobs add column radar_run_id uuid;
alter table public.jobs add constraint jobs_radar_run_fk
  foreign key (radar_run_id, user_id) references public.radar_runs (id, user_id) on delete set null (radar_run_id);
create index jobs_radar_run_idx on public.jobs (user_id, radar_run_id) where radar_run_id is not null;
