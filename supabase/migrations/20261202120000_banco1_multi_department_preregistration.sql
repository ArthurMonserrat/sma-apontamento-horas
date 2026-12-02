begin;

-- Banco 1: uma pessoa pode ter vários departamentos, com unidade opcional e
-- histórico de entrada/saída. A coluna legada profiles.department_id continua
-- existindo para compatibilidade, mas não é usada como fonte nova.
do $$
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.banco1_departments') is null
     or to_regclass('public.banco1_activities') is null
     or to_regclass('public.banco1_collaborator_preregistrations') is null then
    raise exception 'Aplique antes as migrations de catálogo e pré-cadastro do Banco 1.';
  end if;
end;
$$;

create table if not exists public.banco1_profile_departments (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete restrict,
  department_id uuid not null references public.banco1_departments(id) on delete restrict,
  unit text,
  effective_from date not null,
  effective_to date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint banco1_profile_departments_range check (effective_to is null or effective_to >= effective_from),
  constraint banco1_profile_departments_unit_check check (unit is null or unit in ('BH', 'VIX')),
  constraint banco1_profile_departments_entry_key unique (profile_id, department_id, effective_from)
);

create table if not exists public.banco1_profile_department_history (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete restrict,
  department_id uuid not null references public.banco1_departments(id) on delete restrict,
  unit text,
  event_type text not null,
  effective_from date not null,
  created_at timestamptz not null default now(),
  constraint banco1_profile_department_history_event_check check (event_type in ('ENTRY', 'EXIT')),
  constraint banco1_profile_department_history_unit_check check (unit is null or unit in ('BH', 'VIX')),
  constraint banco1_profile_department_history_key unique (profile_id, department_id, unit, event_type, effective_from)
);

create table if not exists public.banco1_preregistration_department_links (
  id uuid primary key default gen_random_uuid(),
  preregistration_id uuid not null references public.banco1_collaborator_preregistrations(id) on delete restrict,
  department_id uuid not null references public.banco1_departments(id) on delete restrict,
  unit text,
  effective_from date not null default current_date,
  effective_to date,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint banco1_preregistration_department_range check (effective_to is null or effective_to >= effective_from),
  constraint banco1_preregistration_department_unit_check check (unit is null or unit in ('BH', 'VIX')),
  constraint banco1_preregistration_department_key unique (preregistration_id, department_id, effective_from)
);

create table if not exists public.banco1_preregistration_match_issues (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid not null,
  email text,
  full_name text,
  reason text not null,
  candidate_count integer not null default 0,
  resolved boolean not null default false,
  created_at timestamptz not null default now(),
  constraint banco1_preregistration_match_reason_check check (reason in ('AMBIGUOUS_NAME', 'NO_MATCH'))
);

alter table public.banco1_collaborator_preregistrations
  add column if not exists requested_role text not null default 'colaborador';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.banco1_collaborator_preregistrations'::regclass
      and conname = 'banco1_prereg_requested_role_check'
  ) then
    alter table public.banco1_collaborator_preregistrations
      add constraint banco1_prereg_requested_role_check
      check (requested_role in ('colaborador', 'supervisor', 'diretor'));
  end if;
end;
$$;

create index if not exists banco1_profile_departments_current_idx
  on public.banco1_profile_departments (profile_id, active, effective_from desc);
create index if not exists banco1_profile_department_history_profile_idx
  on public.banco1_profile_department_history (profile_id, effective_from desc);
create index if not exists banco1_preregistration_department_links_current_idx
  on public.banco1_preregistration_department_links (preregistration_id, active, effective_from desc);
create index if not exists banco1_preregistration_match_issues_open_idx
  on public.banco1_preregistration_match_issues (resolved, created_at desc);

alter table public.banco1_profile_departments enable row level security;
alter table public.banco1_profile_department_history enable row level security;
alter table public.banco1_preregistration_department_links enable row level security;
alter table public.banco1_preregistration_match_issues enable row level security;

revoke all privileges on table public.banco1_profile_departments,
  public.banco1_profile_department_history,
  public.banco1_preregistration_department_links,
  public.banco1_preregistration_match_issues from public, anon, authenticated;
grant select on table public.banco1_profile_departments,
  public.banco1_profile_department_history to authenticated;
grant select on table public.banco1_preregistration_department_links,
  public.banco1_preregistration_match_issues to authenticated;
grant all privileges on table public.banco1_profile_departments,
  public.banco1_profile_department_history,
  public.banco1_preregistration_department_links,
  public.banco1_preregistration_match_issues to service_role;

drop policy if exists banco1_profile_departments_select_own on public.banco1_profile_departments;
create policy banco1_profile_departments_select_own on public.banco1_profile_departments
for select to authenticated using (profile_id = auth.uid());

drop policy if exists banco1_profile_departments_select_supervisor on public.banco1_profile_departments;
create policy banco1_profile_departments_select_supervisor on public.banco1_profile_departments
for select to authenticated using (
  private.module_role('BANCO_1') = 'supervisor'
  and private.supervises(profile_id, 'BANCO_1')
);

drop policy if exists banco1_profile_departments_select_director on public.banco1_profile_departments;
create policy banco1_profile_departments_select_director on public.banco1_profile_departments
for select to authenticated using (private.module_role('BANCO_1') = 'diretor');

drop policy if exists banco1_profile_department_history_select_own on public.banco1_profile_department_history;
create policy banco1_profile_department_history_select_own on public.banco1_profile_department_history
for select to authenticated using (profile_id = auth.uid());

drop policy if exists banco1_profile_department_history_select_supervisor on public.banco1_profile_department_history;
create policy banco1_profile_department_history_select_supervisor on public.banco1_profile_department_history
for select to authenticated using (
  private.module_role('BANCO_1') = 'supervisor'
  and private.supervises(profile_id, 'BANCO_1')
);

drop policy if exists banco1_profile_department_history_select_director on public.banco1_profile_department_history;
create policy banco1_profile_department_history_select_director on public.banco1_profile_department_history
for select to authenticated using (private.module_role('BANCO_1') = 'diretor');

drop policy if exists banco1_preregistration_department_links_select_director on public.banco1_preregistration_department_links;
create policy banco1_preregistration_department_links_select_director on public.banco1_preregistration_department_links
for select to authenticated using (private.module_role('BANCO_1') = 'diretor');

drop policy if exists banco1_preregistration_match_issues_select_director on public.banco1_preregistration_match_issues;
create policy banco1_preregistration_match_issues_select_director on public.banco1_preregistration_match_issues
for select to authenticated using (private.module_role('BANCO_1') = 'diretor');

create or replace function private.banco1_normalize_person_name(value text)
returns text
language sql
immutable
strict
security invoker
set search_path = ''
as $$
  select upper(regexp_replace(
    translate(
      btrim(value),
      'áàãâäéèêëíìîïóòõôöúùûüçÁÀÃÂÄÉÈÊËÍÌÎÏÓÒÕÔÖÚÙÛÜÇ',
      'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC'
    ),
    '[^A-Za-z0-9]+', ' ', 'g'
  ));
$$;

revoke all privileges on function private.banco1_normalize_person_name(text) from public, anon, authenticated;

-- Backfill somente em tabelas novas. A coluna legada de profiles não é
-- removida nem atualizada.
insert into public.banco1_profile_departments (profile_id, department_id, unit, effective_from)
select p.id, p.department_id, null, private.banco1_today()
from public.profiles as p
where p.department_id is not null
on conflict (profile_id, department_id, effective_from) do nothing;

insert into public.banco1_profile_department_history (profile_id, department_id, unit, event_type, effective_from)
select p.id, p.department_id, null, 'ENTRY', private.banco1_today()
from public.profiles as p
where p.department_id is not null
and not exists (
  select 1
  from public.banco1_profile_department_history as h
  where h.profile_id = p.id
    and h.department_id = p.department_id
    and h.unit is null
    and h.event_type = 'ENTRY'
    and h.effective_from = private.banco1_today()
);

create or replace function private.banco1_sync_profile_departments(
  target_profile_id uuid,
  requested_departments jsonb,
  effective_date date default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  today_date date := coalesce(effective_date, private.banco1_today());
  requested record;
  existing record;
begin
  if requested_departments is null or jsonb_typeof(requested_departments) <> 'array' then
    raise exception 'Departamentos inválidos.' using errcode = '22023';
  end if;

  for requested in
    select distinct (item.value ->> 'department_id')::uuid as department_id,
           nullif(upper(btrim(item.value ->> 'unit')), '') as unit
    from jsonb_array_elements(requested_departments) as item(value)
    where jsonb_typeof(item.value) = 'object'
      and item.value ? 'department_id'
  loop
    if not exists (
      select 1 from public.banco1_departments as d
      where d.id = requested.department_id and d.active
    ) then
      raise exception 'Departamento não encontrado ou inativo.' using errcode = '22023';
    end if;
    if requested.unit is not null and requested.unit not in ('BH', 'VIX') then
      raise exception 'Unidade inválida.' using errcode = '22023';
    end if;
    select pd.* into existing
    from public.banco1_profile_departments as pd
    where pd.profile_id = target_profile_id
      and pd.department_id = requested.department_id
      and pd.active
      and pd.effective_to is null
    order by pd.effective_from desc
    limit 1;
    if existing.id is not null then
      if existing.unit is distinct from requested.unit then
        update public.banco1_profile_departments
        set unit = requested.unit, updated_at = now()
        where id = existing.id;
      end if;
    else
      insert into public.banco1_profile_departments (profile_id, department_id, unit, effective_from, active)
      values (target_profile_id, requested.department_id, requested.unit, today_date, true)
      on conflict (profile_id, department_id, effective_from) do update
        set unit = excluded.unit, effective_to = null, active = true, updated_at = now();
      insert into public.banco1_profile_department_history (profile_id, department_id, unit, event_type, effective_from)
      select target_profile_id, requested.department_id, requested.unit, 'ENTRY', today_date
      where not exists (
        select 1
        from public.banco1_profile_department_history as h
        where h.profile_id = target_profile_id
          and h.department_id = requested.department_id
          and h.unit is not distinct from requested.unit
          and h.event_type = 'ENTRY'
          and h.effective_from = today_date
      );
    end if;
  end loop;

  for existing in
    select pd.*
    from public.banco1_profile_departments as pd
    where pd.profile_id = target_profile_id and pd.active and pd.effective_to is null
  loop
    if not exists (
      select 1
      from jsonb_array_elements(requested_departments) as item(value)
      where jsonb_typeof(item.value) = 'object'
        and (item.value ->> 'department_id')::uuid = existing.department_id
    ) then
      update public.banco1_profile_departments
      set active = false, effective_to = today_date, updated_at = now()
      where id = existing.id;
      insert into public.banco1_profile_department_history (profile_id, department_id, unit, event_type, effective_from)
      select target_profile_id, existing.department_id, existing.unit, 'EXIT', today_date
      where not exists (
        select 1
        from public.banco1_profile_department_history as h
        where h.profile_id = target_profile_id
          and h.department_id = existing.department_id
          and h.unit is not distinct from existing.unit
          and h.event_type = 'EXIT'
          and h.effective_from = today_date
      );
    end if;
  end loop;
end;
$$;

revoke all privileges on function private.banco1_sync_profile_departments(uuid, jsonb, date) from public, anon, authenticated;

create or replace function public.banco1_set_profile_departments(
  p_profile_id uuid,
  p_departments jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode alterar departamentos.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_profile_id and active) then
    raise exception 'Perfil não encontrado.' using errcode = '22023';
  end if;
  perform private.banco1_sync_profile_departments(p_profile_id, coalesce(p_departments, '[]'::jsonb), null);
end;
$$;

revoke all privileges on function public.banco1_set_profile_departments(uuid, jsonb) from public, anon;
grant execute on function public.banco1_set_profile_departments(uuid, jsonb) to authenticated;

-- Compatibilidade com o RPC antigo de departamento único.
drop function if exists public.banco1_set_department(uuid, uuid);
create or replace function public.banco1_set_department(p_profile_id uuid, p_department_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.banco1_set_profile_departments(
    p_profile_id,
    case when p_department_id is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('department_id', p_department_id, 'unit', null)) end
  );
end;
$$;

revoke all privileges on function public.banco1_set_department(uuid, uuid) from public, anon;
grant execute on function public.banco1_set_department(uuid, uuid) to authenticated;

drop function if exists public.banco1_get_my_activities();
create function public.banco1_get_my_activities()
returns table (
  activity_id text,
  activity_group_id uuid,
  activity_group_name text,
  activity_name text,
  activity_sort_order integer,
  activity_type text,
  department_defined boolean,
  department_id uuid,
  department_name text,
  unit text
)
language sql
stable
security definer
set search_path = ''
as $$
  with links as (
    select pd.department_id, d.name as department_name, pd.unit, d.activity_group_id
    from public.banco1_profile_departments as pd
    join public.banco1_departments as d on d.id = pd.department_id and d.active
    where pd.profile_id = auth.uid()
      and pd.active
      and pd.effective_from <= private.banco1_today()
      and (pd.effective_to is null or pd.effective_to >= private.banco1_today())
  )
  select a.id, a.activity_group_id, g.name, a.name, a.sort_order, a.activity_type,
         true, l.department_id, l.department_name, l.unit
  from links as l
  join public.banco1_activities as a on a.activity_group_id = l.activity_group_id and a.active
  join public.banco1_activity_groups as g on g.id = a.activity_group_id and g.active
  union all
  select a.id, a.activity_group_id, g.name, a.name, a.sort_order, a.activity_type,
         false, null::uuid, null::text, null::text
  from public.banco1_activities as a
  join public.banco1_activity_groups as g on g.id = a.activity_group_id and g.active
  where a.active and not exists (select 1 from links)
  order by 3 nulls last, 9 nulls last, 5, 4;
$$;

revoke all privileges on function public.banco1_get_my_activities() from public, anon;
grant execute on function public.banco1_get_my_activities() to authenticated;

drop function if exists public.banco1_people();
create function public.banco1_people()
returns table (
  id uuid,
  full_name text,
  email text,
  module_role text,
  team_id uuid,
  team_name text,
  supervisor_id uuid,
  supervisor_name text,
  job_title text,
  department_ids uuid[],
  department_names text[],
  departments jsonb
)
language sql
stable
security definer
set search_path = ''
as $$
  with caller as (select private.module_role('BANCO_1') as role),
  people as (
    select p.id, p.full_name, p.email,
           coalesce(a.role, p.role::text) as module_role,
           p.job_title,
           coalesce((select array_agg(d.id order by d.name) from public.banco1_profile_departments as pd join public.banco1_departments as d on d.id = pd.department_id and d.active where pd.profile_id = p.id and pd.active and pd.effective_to is null), '{}'::uuid[]) as department_ids,
           coalesce((select array_agg(d.name order by d.name) from public.banco1_profile_departments as pd join public.banco1_departments as d on d.id = pd.department_id and d.active where pd.profile_id = p.id and pd.active and pd.effective_to is null), '{}'::text[]) as department_names,
           coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'unit', pd.unit) order by d.name) from public.banco1_profile_departments as pd join public.banco1_departments as d on d.id = pd.department_id and d.active where pd.profile_id = p.id and pd.active and pd.effective_to is null), '[]'::jsonb) as departments
    from public.profiles as p
    left join public.profile_module_access as a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
    where p.active
  )
  select pe.id, pe.full_name, pe.email, pe.module_role,
         t.team_id, t.name, t.supervisor_id, sp.full_name, pe.job_title,
         pe.department_ids, pe.department_names, pe.departments
  from people as pe
  cross join caller as c
  left join lateral (
    select tm.team_id, t0.name, t0.supervisor_id
    from public.team_members as tm
    join public.teams as t0 on t0.id = tm.team_id and t0.active and t0.module = 'BANCO_1'
    where tm.profile_id = pe.id and tm.module = 'BANCO_1' and tm.active
    order by tm.joined_at desc
    limit 1
  ) as t on true
  left join public.profiles as sp on sp.id = t.supervisor_id
  where c.role is not null
    and (pe.id = auth.uid() or c.role = 'diretor' or (c.role = 'supervisor' and t.supervisor_id = auth.uid()))
  order by pe.full_name nulls last, pe.email;
$$;

revoke all privileges on function public.banco1_people() from public, anon;
grant execute on function public.banco1_people() to authenticated;

create or replace function public.banco1_upsert_preregistration_v2(
  p_id uuid,
  p_email text,
  p_full_name text,
  p_job_title text,
  p_requested_role text,
  p_departments jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  result_id uuid;
  normalized_email text := lower(btrim(p_email));
  normalized_requested_role text := case
    when lower(coalesce(p_requested_role, '')) like '%diretor%' then 'diretor'
    when lower(coalesce(p_requested_role, '')) like '%super%' or lower(coalesce(p_requested_role, '')) like '%supervis%' then 'supervisor'
    else 'colaborador'
  end;
  first_department uuid;
  item record;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar pré-cadastros.' using errcode = '42501';
  end if;
  if normalized_email not like '%@sma-eng.com.br' or p_full_name is null or btrim(p_full_name) = '' then
    raise exception 'E-mail ou nome de pré-cadastro inválido.' using errcode = '22023';
  end if;
  if p_departments is null or jsonb_typeof(p_departments) <> 'array' then
    raise exception 'Departamentos do pré-cadastro inválidos.' using errcode = '22023';
  end if;

  select (value ->> 'department_id')::uuid into first_department
  from jsonb_array_elements(p_departments) as item(value)
  where jsonb_typeof(item.value) = 'object' and item.value ? 'department_id'
  limit 1;

  if p_id is null then
    insert into public.banco1_collaborator_preregistrations (corporate_email, full_name, job_title, department_id, team_id, status, requested_role)
    values (normalized_email, btrim(p_full_name), nullif(btrim(p_job_title), ''), first_department, null, 'PENDING', normalized_requested_role)
    on conflict (corporate_email) do update set
      full_name = excluded.full_name,
      job_title = excluded.job_title,
      department_id = excluded.department_id,
      requested_role = excluded.requested_role,
      status = case when banco1_collaborator_preregistrations.status = 'APPLIED' then banco1_collaborator_preregistrations.status else 'PENDING' end,
      updated_at = now()
    returning id into result_id;
  else
    update public.banco1_collaborator_preregistrations
    set corporate_email = normalized_email,
        full_name = btrim(p_full_name),
        job_title = nullif(btrim(p_job_title), ''),
        department_id = first_department,
         requested_role = normalized_requested_role,
        updated_at = now()
    where id = p_id
    returning id into result_id;
    if result_id is null then raise exception 'Pré-cadastro não encontrado.' using errcode = '22023'; end if;
  end if;

  update public.banco1_preregistration_department_links as old_link
  set active = false, effective_to = private.banco1_today(), updated_at = now()
  where old_link.preregistration_id = result_id
    and old_link.active
    and not exists (
      select 1 from jsonb_array_elements(p_departments) as incoming(value)
      where (incoming.value ->> 'department_id')::uuid = old_link.department_id
    );

  for item in
    select distinct (value ->> 'department_id')::uuid as department_id,
           nullif(upper(btrim(value ->> 'unit')), '') as unit
    from jsonb_array_elements(p_departments)
    where jsonb_typeof(value) = 'object' and value ? 'department_id'
  loop
    if not exists (select 1 from public.banco1_departments where id = item.department_id and active) then
      raise exception 'Departamento não encontrado ou inativo.' using errcode = '22023';
    end if;
    insert into public.banco1_preregistration_department_links (preregistration_id, department_id, unit, effective_from, active)
    values (result_id, item.department_id, item.unit, private.banco1_today(), true)
    on conflict (preregistration_id, department_id, effective_from) do update
      set unit = excluded.unit, effective_to = null, active = true, updated_at = now();
  end loop;
  return result_id;
end;
$$;

revoke all privileges on function public.banco1_upsert_preregistration_v2(uuid, text, text, text, text, jsonb) from public, anon;
grant execute on function public.banco1_upsert_preregistration_v2(uuid, text, text, text, text, jsonb) to authenticated;

create or replace function public.banco1_upsert_preregistration(
  p_id uuid,
  p_email text,
  p_full_name text,
  p_job_title text,
  p_department_id uuid,
  p_team_id uuid
)
returns uuid
language sql
security definer
set search_path = ''
as $$
  select public.banco1_upsert_preregistration_v2(
    p_id, p_email, p_full_name, p_job_title, 'colaborador',
    case when p_department_id is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('department_id', p_department_id, 'unit', null)) end
  );
$$;

revoke all privileges on function public.banco1_upsert_preregistration(uuid, text, text, text, uuid, uuid) from public, anon;
grant execute on function public.banco1_upsert_preregistration(uuid, text, text, text, uuid, uuid) to authenticated;

create or replace function public.banco1_apply_preregistration_to_profile_v2(
  p_preregistration_id uuid,
  p_profile_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  registration public.banco1_collaborator_preregistrations%rowtype;
  requested_departments jsonb;
  current_role text;
  next_role text;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode aplicar pré-cadastros.' using errcode = '42501';
  end if;
  select * into registration from public.banco1_collaborator_preregistrations where id = p_preregistration_id;
  if not found then raise exception 'Pré-cadastro não encontrado.' using errcode = '22023'; end if;
  if not exists (select 1 from public.profiles where id = p_profile_id and active) then
    raise exception 'Perfil não encontrado.' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('department_id', department_id, 'unit', unit)), '[]'::jsonb)
  into requested_departments
  from public.banco1_preregistration_department_links
  where preregistration_id = p_preregistration_id and active and effective_to is null;
  perform private.banco1_sync_profile_departments(p_profile_id, requested_departments, null);

  select coalesce(a.role, p.role::text) into current_role
  from public.profiles as p
  left join public.profile_module_access as a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
  where p.id = p_profile_id;
  next_role := case
    when current_role = 'diretor' then 'diretor'
    when current_role = 'supervisor' and registration.requested_role = 'colaborador' then 'supervisor'
    else coalesce(registration.requested_role, 'colaborador')
  end;

  update public.profiles
  set full_name = btrim(registration.full_name), job_title = registration.job_title, role = next_role::public.app_role, updated_at = now()
  where id = p_profile_id;
  insert into public.profile_module_access (profile_id, module, role, active, granted_by)
  values (p_profile_id, 'BANCO_1', next_role, true, auth.uid()::text)
  on conflict (profile_id, module) do update set
    role = case when profile_module_access.role in ('diretor', 'supervisor') and excluded.role = 'colaborador' then profile_module_access.role else excluded.role end,
    active = true,
    granted_by = excluded.granted_by;
  update public.banco1_collaborator_preregistrations
  set status = 'APPLIED', applied_profile_id = p_profile_id, updated_at = now()
  where id = p_preregistration_id;
end;
$$;

revoke all privileges on function public.banco1_apply_preregistration_to_profile_v2(uuid, uuid) from public, anon;
grant execute on function public.banco1_apply_preregistration_to_profile_v2(uuid, uuid) to authenticated;

drop function if exists public.banco1_apply_preregistration_to_profile(uuid, uuid);
create function public.banco1_apply_preregistration_to_profile(uuid, uuid)
returns void
language sql
security definer
set search_path = ''
as $$
  select public.banco1_apply_preregistration_to_profile_v2($1, $2);
$$;

revoke all privileges on function public.banco1_apply_preregistration_to_profile(uuid, uuid) from public, anon;
grant execute on function public.banco1_apply_preregistration_to_profile(uuid, uuid) to authenticated;

create or replace function private.provision_azure_collaborator(target_auth_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  auth_user auth.users%rowtype;
  normalized_email text;
  normalized_upn text;
  azure_name text;
  profile_name text;
  preregistration public.banco1_collaborator_preregistrations%rowtype;
  name_candidate_count integer := 0;
  inserted_count integer := 0;
  new_profile_id uuid;
begin
  select u.* into auth_user from auth.users as u where u.id = target_auth_user_id;
  if not found
     or lower(coalesce(auth_user.raw_app_meta_data ->> 'provider', '')) <> 'azure'
     or auth_user.email_confirmed_at is null then
    return;
  end if;
  normalized_email := nullif(lower(btrim(auth_user.email)), '');
  normalized_upn := nullif(lower(btrim(coalesce(auth_user.raw_user_meta_data ->> 'preferred_username', auth_user.raw_user_meta_data ->> 'upn', auth_user.raw_user_meta_data ->> 'userPrincipalName', auth_user.raw_app_meta_data ->> 'preferred_username'))), '');
  azure_name := coalesce(nullif(btrim(auth_user.raw_user_meta_data ->> 'full_name'), ''), nullif(btrim(auth_user.raw_user_meta_data ->> 'name'), ''), nullif(split_part(normalized_email, '@', 1), ''), 'Colaborador');

  select * into preregistration
  from public.banco1_collaborator_preregistrations
  where status = 'PENDING'
    and lower(corporate_email) in (normalized_email, coalesce(normalized_upn, normalized_email))
  order by case when lower(corporate_email) = normalized_email then 0 else 1 end, created_at
  limit 1;

  if preregistration.id is null then
    select count(*) into name_candidate_count
    from public.banco1_collaborator_preregistrations
    where status = 'PENDING'
      and private.banco1_normalize_person_name(full_name) = private.banco1_normalize_person_name(azure_name);
    if name_candidate_count = 1 then
      select * into preregistration
      from public.banco1_collaborator_preregistrations
      where status = 'PENDING'
        and private.banco1_normalize_person_name(full_name) = private.banco1_normalize_person_name(azure_name)
      limit 1;
    elsif name_candidate_count <> 0 then
      insert into public.banco1_preregistration_match_issues(auth_user_id, email, full_name, reason, candidate_count)
      values (target_auth_user_id, normalized_email, azure_name, 'AMBIGUOUS_NAME', name_candidate_count);
    end if;
  end if;

  profile_name := coalesce(nullif(btrim(preregistration.full_name), ''), azure_name);
  begin
    insert into public.profiles (id, email, full_name, role, active, job_title)
    values (auth_user.id, normalized_email, profile_name, coalesce(preregistration.requested_role, 'colaborador')::public.app_role, true, preregistration.job_title)
    on conflict (id) do nothing;
    get diagnostics inserted_count = row_count;
    select id into new_profile_id from public.profiles where id = auth_user.id;
  exception when unique_violation then
    insert into private.corporate_provisioning_audit (auth_user_id, preapproval_email, outcome, reason)
    values (auth_user.id, normalized_email, 'denied', 'profile_email_collision');
    return;
  end;

  if inserted_count = 1 then
    if preregistration.id is not null then
      perform private.banco1_sync_profile_departments(
        new_profile_id,
        coalesce((select jsonb_agg(jsonb_build_object('department_id', department_id, 'unit', unit)) from public.banco1_preregistration_department_links where preregistration_id = preregistration.id and active and effective_to is null), '[]'::jsonb),
        null
      );
      insert into public.profile_module_access(profile_id, module, role, active, granted_by)
      values (new_profile_id, 'BANCO_1', coalesce(preregistration.requested_role, 'colaborador'), true, 'jit-preregistration')
      on conflict (profile_id, module) do update set role = excluded.role, active = true;
      update public.banco1_collaborator_preregistrations
      set status = 'APPLIED', applied_profile_id = new_profile_id, updated_at = now()
      where id = preregistration.id;
    end if;
  end if;
end;
$$;

revoke all privileges on function private.provision_azure_collaborator(uuid) from public, anon, authenticated;

comment on table public.banco1_profile_departments is 'Vínculos atuais e históricos de uma pessoa com vários departamentos; a unidade é opcional e usada principalmente em Projetos.';
comment on table public.banco1_profile_department_history is 'Histórico append-only de entradas e saídas de departamentos do Banco 1.';
comment on function public.banco1_get_my_activities() is 'União de atividades ativas dos departamentos atuais do colaborador; sem departamento retorna o catálogo completo.';

commit;

notify pgrst, 'reload schema';
