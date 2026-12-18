begin;

do $$
declare
  v_policy text;
  v_job_count integer;
begin
  if not (select relrowsecurity from pg_class where oid = 'public.banco1_project_catalog_sync_runs'::regclass) then
    raise exception 'RLS não está habilitada no histórico de sincronização';
  end if;
  if has_table_privilege('anon', 'public.banco1_project_catalog_sync_runs', 'SELECT')
     or has_table_privilege('authenticated', 'public.banco1_project_catalog_sync_runs', 'INSERT')
     or has_table_privilege('authenticated', 'public.banco1_project_catalog_sync_runs', 'UPDATE')
     or has_table_privilege('authenticated', 'public.banco1_project_catalog_sync_runs', 'DELETE') then
    raise exception 'Privilégios excessivos no histórico de sincronização';
  end if;
  if has_function_privilege('anon', 'public.banco1_sync_project_catalog_snapshot(jsonb)', 'EXECUTE')
     or has_function_privilege('authenticated', 'public.banco1_sync_project_catalog_snapshot(jsonb)', 'EXECUTE') then
    raise exception 'A RPC de importação está acessível a anon/authenticated';
  end if;

  select qual into v_policy
  from pg_policies
  where schemaname = 'public'
    and tablename = 'banco1_project_catalog_sync_runs'
    and policyname = 'banco1_project_catalog_sync_runs_director_select';
  if v_policy is null or v_policy not ilike '%module_role%' or v_policy not ilike '%diretor%' then
    raise exception 'Política de leitura do histórico não restringe à diretoria';
  end if;

  if exists (select 1 from cron.job where jobname = 'banco1-sincronizar-projetos' and active) then
    raise exception 'Agendamento antigo da API da Vercel ainda está ativo';
  end if;
  select count(*) into v_job_count from cron.job where jobname = 'banco1-project-catalog-sync' and active;
  if v_job_count <> 1
     or not exists (
       select 1 from cron.job
       where jobname = 'banco1-project-catalog-sync'
         and schedule = '0 3 * * *'
         and command ilike '%timeout_milliseconds := 120000%'
     ) then
    raise exception 'Agendamento atual não está único ou não usa timeout de 120 segundos';
  end if;
end;
$$;

set local role service_role;
set local request.jwt.claims = '{"role":"service_role"}';

select public.banco1_sync_project_catalog_snapshot(
  '[{"code":"__SYNC_TEST_A__","title":"Título inicial"},{"code":"__SYNC_TEST_B__","title":"Projeto secundário"}]'::jsonb
);
select public.banco1_sync_project_catalog_snapshot(
  '[{"code":"__SYNC_TEST_A__","title":"Título atualizado"}]'::jsonb
);

do $$
declare
  v_stats jsonb;
begin
  if not (select is_active from public.banco1_project_catalog where code = '__SYNC_TEST_A__')
     or (select title from public.banco1_project_catalog where code = '__SYNC_TEST_A__') <> 'Título atualizado' then
    raise exception 'Atualização e reativação do código presente falhou';
  end if;
  if (select is_active from public.banco1_project_catalog where code = '__SYNC_TEST_B__') then
    raise exception 'Código ausente não foi ocultado';
  end if;

  v_stats := public.banco1_sync_project_catalog_snapshot(
    '[{"code":"__SYNC_TEST_A__","title":"Título atualizado"},{"code":"__SYNC_TEST_B__","title":"Projeto secundário"}]'::jsonb
  );
  if v_stats ->> 'items_read' <> '2'
     or v_stats ->> 'items_new' <> '0'
     or v_stats ->> 'items_updated' <> '1' then
    raise exception 'Contagens de reativação/atualização inesperadas: %', v_stats;
  end if;
  if not (select is_active from public.banco1_project_catalog where code = '__SYNC_TEST_B__') then
    raise exception 'Código que voltou da fonte não foi reativado';
  end if;
end;
$$;

rollback;
