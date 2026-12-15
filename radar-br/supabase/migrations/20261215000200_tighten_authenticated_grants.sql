-- Career Ops Brasil — corrige privilégios herdados por padrão (achado do teste de isolamento)
do $$ declare t text; begin
  foreach t in array array['profiles','search_preferences','jobs','job_sources','job_validations',
    'matches','applications','resumes','resume_versions','radar_runs','radar_run_sources','audit_events'] loop
    execute format('revoke all on public.%I from authenticated', t);
  end loop;
end $$;

grant select, update on public.profiles to authenticated;

do $$ declare t text; begin
  foreach t in array array['search_preferences','jobs','job_sources','job_validations',
    'matches','applications','resumes','resume_versions','radar_runs','radar_run_sources'] loop
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
  end loop;
end $$;

grant select, insert on public.audit_events to authenticated;

-- novas tabelas em public não herdam privilégios amplos automaticamente
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;
