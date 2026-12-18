begin;

alter table public.banco1_project_catalog
  add column if not exists is_active boolean not null default true;

-- A última leitura completa ocorreu antes desta migration. Marque como ocultos
-- os códigos que não apareceram nela, preservando os registros e referências antigas.
update public.banco1_project_catalog
set is_active = false
where last_seen_at < (select max(last_seen_at) from public.banco1_project_catalog);

create index if not exists banco1_project_catalog_active_code_idx
  on public.banco1_project_catalog (code)
  where is_active;

create table if not exists public.banco1_project_catalog_sync_runs (
  id bigint generated always as identity primary key,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  status text not null default 'running'
    check (status in ('running', 'success', 'error')),
  items_read integer not null default 0 check (items_read >= 0),
  items_new integer not null default 0 check (items_new >= 0),
  items_updated integer not null default 0 check (items_updated >= 0),
  items_not_seen integer not null default 0 check (items_not_seen >= 0),
  error_message text check (error_message is null or length(error_message) <= 1000)
);

create index if not exists banco1_project_catalog_sync_runs_started_idx
  on public.banco1_project_catalog_sync_runs (started_at desc);

alter table public.banco1_project_catalog_sync_runs enable row level security;
revoke all privileges on table public.banco1_project_catalog_sync_runs from public, anon, authenticated;
grant select on table public.banco1_project_catalog_sync_runs to authenticated;
grant all privileges on table public.banco1_project_catalog_sync_runs to service_role;
revoke all privileges on sequence public.banco1_project_catalog_sync_runs_id_seq from public, anon, authenticated;
grant usage, select on sequence public.banco1_project_catalog_sync_runs_id_seq to service_role;

drop policy if exists banco1_project_catalog_sync_runs_director_select
  on public.banco1_project_catalog_sync_runs;
create policy banco1_project_catalog_sync_runs_director_select
  on public.banco1_project_catalog_sync_runs
  for select to authenticated
  using (private.module_role('BANCO_1') = 'diretor');

create or replace function public.banco1_sync_project_catalog_snapshot(p_codes jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_items_read integer;
  v_items_new integer;
  v_items_updated integer;
  v_items_not_seen integer;
begin
  if coalesce(auth.jwt() ->> 'role', '') <> 'service_role' then
    raise exception 'Apenas o serviço de sincronização pode importar o catálogo.'
      using errcode = '42501';
  end if;

  if p_codes is null
     or jsonb_typeof(p_codes) <> 'array'
     or jsonb_array_length(p_codes) = 0
     or jsonb_array_length(p_codes) > 100000 then
    raise exception 'A fonte REST retornou um catálogo vazio ou fora do limite.'
      using errcode = '22023';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_codes) as item(value)
    where jsonb_typeof(item.value) <> 'object'
       or jsonb_typeof(item.value -> 'code') <> 'string'
       or length(btrim(item.value ->> 'code')) not between 1 and 80
       or item.value ->> 'code' <> btrim(item.value ->> 'code')
       or (item.value ? 'title' and jsonb_typeof(item.value -> 'title') not in ('string', 'null'))
       or (nullif(btrim(item.value ->> 'title'), '') is not null
           and length(btrim(item.value ->> 'title')) > 160)
  ) then
    raise exception 'A fonte REST retornou código ou título inválido.'
      using errcode = '22023';
  end if;

  if exists (
    select incoming.code
    from jsonb_to_recordset(p_codes) as incoming(code text, title text)
    group by incoming.code
    having count(*) > 1
  ) then
    raise exception 'A fonte REST retornou códigos duplicados após normalização.'
      using errcode = '22023';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('banco1_project_catalog_snapshot'));

  select count(*) into v_items_read
  from jsonb_to_recordset(p_codes) as incoming(code text, title text);

  select count(*) into v_items_new
  from jsonb_to_recordset(p_codes) as incoming(code text, title text)
  where not exists (
    select 1 from public.banco1_project_catalog as existing
    where existing.code = incoming.code
  );

  select count(*) into v_items_updated
  from jsonb_to_recordset(p_codes) as incoming(code text, title text)
  join public.banco1_project_catalog as existing on existing.code = incoming.code
  where (incoming.title is not null and existing.title is distinct from btrim(incoming.title))
     or not existing.is_active;

  select count(*) into v_items_not_seen
  from public.banco1_project_catalog as existing
  where not exists (
    select 1
    from jsonb_to_recordset(p_codes) as incoming(code text, title text)
    where incoming.code = existing.code
  );

  insert into public.banco1_project_catalog (code, title, last_seen_at, is_active)
  select incoming.code, nullif(btrim(incoming.title), ''), clock_timestamp(), true
  from jsonb_to_recordset(p_codes) as incoming(code text, title text)
  on conflict (code) do update set
    title = coalesce(nullif(btrim(excluded.title), ''), public.banco1_project_catalog.title),
    last_seen_at = excluded.last_seen_at,
    is_active = true;

  update public.banco1_project_catalog as existing
  set is_active = false
  where existing.is_active
    and not exists (
      select 1
      from jsonb_to_recordset(p_codes) as incoming(code text, title text)
      where incoming.code = existing.code
    );

  return jsonb_build_object(
    'items_read', v_items_read,
    'items_new', v_items_new,
    'items_updated', v_items_updated,
    'items_not_seen', v_items_not_seen
  );
end;
$$;

revoke all on function public.banco1_sync_project_catalog_snapshot(jsonb) from public, anon, authenticated;
grant execute on function public.banco1_sync_project_catalog_snapshot(jsonb) to service_role;

comment on table public.banco1_project_catalog_sync_runs is
  'Histórico das sincronizações REST do catálogo de projetos do Banco 1.';
comment on column public.banco1_project_catalog.is_active is
  'Indica se o código apareceu na última leitura completa da fonte REST.';
comment on column public.banco1_project_catalog_sync_runs.items_read is
  'Quantidade de linhas recebidas da fonte REST antes da normalização.';
comment on column public.banco1_project_catalog_sync_runs.items_updated is
  'Quantidade de códigos existentes cujo título mudou ou que voltaram a ficar ativos.';
comment on column public.banco1_project_catalog_sync_runs.items_not_seen is
  'Quantidade de códigos já catalogados que não foram encontrados na leitura.';

do $$
declare
  v_job_id bigint;
  v_sync_command text := $job$
    select net.http_post(
      url := (select decrypted_secret from vault.decrypted_secrets where name = 'banco1_project_sync_url'),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'banco1_project_sync_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 120000
    ) as request_id;
  $job$;
begin
  if to_regclass('cron.job') is not null then
    for v_job_id in select jobid from cron.job where jobname = 'banco1-sincronizar-projetos' and active loop
      -- Preserve the old definition, including its private endpoint/token, so it can be re-enabled if rollback is needed.
      perform cron.alter_job(job_id := v_job_id, active := false);
    end loop;

    select jobid into v_job_id from cron.job where jobname = 'banco1-project-catalog-sync' order by jobid limit 1;
    if v_job_id is null then
      perform cron.schedule('banco1-project-catalog-sync', '0 3 * * *', v_sync_command);
    else
      perform cron.alter_job(
        job_id := v_job_id,
        schedule := '0 3 * * *',
        command := v_sync_command,
        active := true
      );
    end if;
  end if;
end;
$$;

notify pgrst, 'reload schema';
commit;
