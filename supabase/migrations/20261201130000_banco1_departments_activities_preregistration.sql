begin;

-- Catálogo organizacional do Banco 1. As tabelas são novas para preservar as
-- tabelas legadas de equipes, atividades e apontamentos.
do $$
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.teams') is null
     or to_regclass('public.team_members') is null
     or to_regclass('public.banco1_time_entries') is null then
    raise exception 'As tabelas de perfis, equipes, membros e apontamentos precisam existir antes desta migration.';
  end if;
end;
$$;

create table if not exists public.banco1_activity_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint banco1_activity_groups_name_key unique (name),
  constraint banco1_activity_groups_name_length check (length(btrim(name)) between 1 and 120),
  constraint banco1_activity_groups_sort_order_check check (sort_order >= 0)
);

create table if not exists public.banco1_activities (
  id text primary key,
  activity_group_id uuid not null references public.banco1_activity_groups(id) on delete restrict,
  name text not null,
  sort_order integer not null default 0,
  active boolean not null default true,
  activity_type text not null default 'TRABALHO',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint banco1_activities_name_length check (length(btrim(name)) between 1 and 200),
  constraint banco1_activities_sort_order_check check (sort_order >= 0),
  constraint banco1_activities_type_check check (activity_type in ('TRABALHO', 'AUSENCIA_JUSTIFICADA', 'FOLGA_DESCONTADA')),
  constraint banco1_activities_group_name_key unique (activity_group_id, name)
);

create table if not exists public.banco1_departments (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  activity_group_id uuid not null references public.banco1_activity_groups(id) on delete restrict,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint banco1_departments_name_key unique (name),
  constraint banco1_departments_name_length check (length(btrim(name)) between 1 and 120)
);

create table if not exists public.banco1_department_teams (
  team_id uuid primary key references public.teams(id) on delete restrict,
  department_id uuid not null references public.banco1_departments(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.banco1_collaborator_preregistrations (
  id uuid primary key default gen_random_uuid(),
  corporate_email text not null,
  full_name text not null,
  job_title text,
  department_id uuid references public.banco1_departments(id) on delete restrict,
  team_id uuid references public.teams(id) on delete restrict,
  status text not null default 'PENDING',
  applied_profile_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint banco1_prereg_email_key unique (corporate_email),
  constraint banco1_prereg_email_check check (corporate_email = lower(btrim(corporate_email)) and corporate_email like '%@sma-eng.com.br'),
  constraint banco1_prereg_name_check check (length(btrim(full_name)) between 1 and 160),
  constraint banco1_prereg_job_title_check check (job_title is null or length(btrim(job_title)) between 1 and 80),
  constraint banco1_prereg_status_check check (status in ('PENDING', 'APPLIED', 'REMOVED'))
);

create index if not exists banco1_activities_group_order_idx
  on public.banco1_activities (activity_group_id, active, sort_order, name);
create index if not exists banco1_departments_group_idx
  on public.banco1_departments (activity_group_id, active);
create index if not exists banco1_prereg_status_idx
  on public.banco1_collaborator_preregistrations (status, corporate_email);

-- Grupos iniciais estáveis. As atividades do DOCX serão inseridas em uma
-- migration de carga própria quando o arquivo fonte estiver disponível.
insert into public.banco1_activity_groups (name, sort_order)
values
  ('Campo e Automação', 10),
  ('Estudos', 20),
  ('Projetos', 30),
  ('Civil', 40)
on conflict (name) do nothing;

alter table public.banco1_activity_groups enable row level security;
alter table public.banco1_activities enable row level security;
alter table public.banco1_departments enable row level security;
alter table public.banco1_department_teams enable row level security;
alter table public.banco1_collaborator_preregistrations enable row level security;

revoke all privileges on table public.banco1_activity_groups, public.banco1_activities,
  public.banco1_departments, public.banco1_department_teams,
  public.banco1_collaborator_preregistrations from public, anon, authenticated;
grant select on table public.banco1_activity_groups, public.banco1_activities,
  public.banco1_departments, public.banco1_department_teams to authenticated;
grant all privileges on table public.banco1_activity_groups, public.banco1_activities,
  public.banco1_departments, public.banco1_department_teams,
  public.banco1_collaborator_preregistrations to service_role;

drop policy if exists banco1_activity_groups_select_active on public.banco1_activity_groups;
create policy banco1_activity_groups_select_active on public.banco1_activity_groups
for select to authenticated using (active or private.module_role('BANCO_1') = 'diretor');

drop policy if exists banco1_activities_select_active on public.banco1_activities;
create policy banco1_activities_select_active on public.banco1_activities
for select to authenticated using (
  (active or private.module_role('BANCO_1') = 'diretor') and exists (
    select 1 from public.banco1_activity_groups as g
    where g.id = activity_group_id and g.active
  )
);

drop policy if exists banco1_departments_select_active on public.banco1_departments;
create policy banco1_departments_select_active on public.banco1_departments
for select to authenticated using (active or private.module_role('BANCO_1') = 'diretor');

drop policy if exists banco1_department_teams_select_active on public.banco1_department_teams;
create policy banco1_department_teams_select_active on public.banco1_department_teams
for select to authenticated using (
  (private.module_role('BANCO_1') = 'diretor' or (exists (
    select 1 from public.teams as t
    where t.id = team_id and t.module = 'BANCO_1' and t.active
  )
  and exists (
    select 1 from public.banco1_departments as d
    where d.id = department_id and d.active
  )))
);

drop policy if exists banco1_prereg_select_director on public.banco1_collaborator_preregistrations;
create policy banco1_prereg_select_director on public.banco1_collaborator_preregistrations
for select to authenticated using (private.module_role('BANCO_1') = 'diretor');

create or replace function private.banco1_activity_type(target_activity_id text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select a.activity_type
  from public.banco1_activities as a
  where a.id = target_activity_id
  limit 1;
$$;

revoke all privileges on function private.banco1_activity_type(text) from public, anon, authenticated;

-- Reaplica a mesma fonte diária com a regra de ausência no catálogo. Atividades
-- de ausência nunca viram horas trabalhadas; Folga descontada mantém o débito.
create or replace function private.banco1_balance_days(
  target_profile_id uuid,
  start_date date,
  end_date date,
  holiday_dates date[] default '{}'
)
returns table (
  entry_date date,
  workload_defined boolean,
  workload_source text,
  job_title text,
  effective_from date,
  expected_minutes bigint,
  worked_minutes bigint,
  regular_minutes bigint,
  extra_minutes bigint,
  missing_minutes bigint,
  balance_minutes bigint,
  is_future boolean,
  is_holiday boolean,
  absence_type text,
  pending boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with balance_start as (
    select private.banco1_first_valid_entry_date(target_profile_id) as first_valid_entry_date
  ),
  days as (
    select generated::date as entry_date
    from generate_series(start_date, end_date, interval '1 day') as generated
  ),
  schedules as (
    select d.entry_date, w.workload_defined, w.workload_source, w.job_title,
           w.effective_from, coalesce(w.expected_minutes, 0)::bigint as scheduled_minutes
    from days as d
    left join lateral private.banco1_effective_workload(target_profile_id, d.entry_date) as w on true
  ),
  request_absences as (
    select s.entry_date, a.absence_type
    from schedules as s
    left join lateral (
      select r.absence_type
      from public.banco1_time_off_requests as r
      where r.collaborator_id = target_profile_id
        and r.status = 'APPROVED'
        and r.start_date <= s.entry_date
        and r.end_date >= s.entry_date
      order by r.start_date, r.created_at
      limit 1
    ) as a on true
  ),
  entries as (
    select e.entry_date,
           sum(case when private.banco1_activity_type(e.activity_id) in ('AUSENCIA_JUSTIFICADA', 'FOLGA_DESCONTADA') then 0 else e.duration_minutes end)::bigint as worked_minutes,
           bool_or(private.banco1_activity_type(e.activity_id) = 'AUSENCIA_JUSTIFICADA') as justified_activity,
           bool_or(private.banco1_activity_type(e.activity_id) = 'FOLGA_DESCONTADA') as deducted_activity
    from public.banco1_time_entries as e
    where e.collaborator_id = target_profile_id
      and e.entry_date between start_date and end_date
      and e.status not in ('CANCELLED', 'REJECTED')
    group by e.entry_date
  ),
  raw as (
    select s.entry_date,
           (coalesce(s.workload_defined, false)
            and bs.first_valid_entry_date is not null
            and s.entry_date >= bs.first_valid_entry_date) as workload_defined,
           s.workload_source,
           s.job_title,
           s.effective_from,
           (s.entry_date = any(coalesce(holiday_dates, '{}'::date[]))) as is_holiday,
           coalesce(ra.absence_type, case when e.justified_activity then 'AUSENCIA_JUSTIFICADA' end) as absence_type,
           (s.entry_date > private.banco1_today()) as is_future,
           case
             when s.entry_date = any(coalesce(holiday_dates, '{}'::date[])) then 0
             when e.justified_activity then 0
             when ra.absence_type is not null then 0
             when extract(isodow from s.entry_date) > 5 then 0
             when coalesce(s.workload_defined, false)
                  and bs.first_valid_entry_date is not null
                  and s.entry_date >= bs.first_valid_entry_date then s.scheduled_minutes
             else 0
           end::bigint as expected_minutes,
           case when s.entry_date > private.banco1_today()
                     or bs.first_valid_entry_date is null
                     or s.entry_date < bs.first_valid_entry_date
                then 0 else coalesce(e.worked_minutes, 0) end::bigint as worked_minutes
    from schedules as s
    cross join balance_start as bs
    join request_absences as ra on ra.entry_date = s.entry_date
    left join entries as e on e.entry_date = s.entry_date
  )
  select r.entry_date,
         coalesce(r.workload_defined, false),
         r.workload_source,
         r.job_title,
         r.effective_from,
         r.expected_minutes,
         r.worked_minutes,
         case when r.workload_defined then least(r.worked_minutes, r.expected_minutes) else 0 end::bigint,
         case when r.workload_defined then greatest(r.worked_minutes - r.expected_minutes, 0) else 0 end::bigint,
         case when r.workload_defined then greatest(r.expected_minutes - r.worked_minutes, 0) else 0 end::bigint,
         case when r.workload_defined and not r.is_future then r.worked_minutes - r.expected_minutes else 0 end::bigint,
         r.is_future,
         r.is_holiday,
         r.absence_type,
         (r.entry_date < private.banco1_today()
          and r.workload_defined
          and r.expected_minutes > 0
          and r.worked_minutes = 0
          and not r.is_holiday
          and r.absence_type is null) as pending
  from raw as r
  order by r.entry_date;
$$;

revoke all privileges on function private.banco1_balance_days(uuid, date, date, date[]) from public, anon, authenticated;

create or replace function public.banco1_get_my_activities()
returns table (
  activity_id text,
  activity_group_id uuid,
  activity_group_name text,
  activity_name text,
  activity_sort_order integer,
  activity_type text,
  department_defined boolean,
  department_name text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_id uuid := auth.uid();
  department_id uuid;
begin
  if caller_id is null then
    raise exception 'Sessão não autenticada.' using errcode = '42501';
  end if;

  select dt.department_id into department_id
  from public.team_members as tm
  join public.banco1_department_teams as dt on dt.team_id = tm.team_id
  join public.teams as t on t.id = tm.team_id
  where tm.profile_id = caller_id
    and tm.module = 'BANCO_1'
    and tm.active
    and t.active
  order by tm.joined_at desc
  limit 1;

  return query
    select a.id,
           a.activity_group_id,
           g.name,
           a.name,
           a.sort_order,
           a.activity_type,
           (department_id is not null),
           d.name
    from public.banco1_activities as a
    join public.banco1_activity_groups as g on g.id = a.activity_group_id and g.active
    left join public.banco1_departments as d on d.id = department_id and d.active
    where a.active
      and (department_id is null or a.activity_group_id = d.activity_group_id)
    order by g.sort_order, a.sort_order, a.name;
end;
$$;

revoke all privileges on function public.banco1_get_my_activities() from public, anon;
grant execute on function public.banco1_get_my_activities() to authenticated;

create or replace function public.banco1_get_activity_catalog()
returns table (
  activity_id text,
  activity_group_id uuid,
  activity_group_name text,
  activity_name text,
  activity_sort_order integer,
  activity_type text,
  active boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sessão não autenticada.' using errcode = '42501';
  end if;
  return query
    select a.id, a.activity_group_id, g.name, a.name, a.sort_order, a.activity_type, a.active
    from public.banco1_activities as a
    join public.banco1_activity_groups as g on g.id = a.activity_group_id
    where (a.active and g.active) or private.module_role('BANCO_1') = 'diretor'
    order by g.sort_order, a.sort_order, a.name;
end;
$$;

revoke all privileges on function public.banco1_get_activity_catalog() from public, anon;
grant execute on function public.banco1_get_activity_catalog() to authenticated;

create or replace function public.banco1_save_department(
  p_department_id uuid,
  p_name text,
  p_activity_group_id uuid,
  p_active boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  result_id uuid;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar departamentos.' using errcode = '42501';
  end if;
  if p_department_id is null then
    insert into public.banco1_departments(name, activity_group_id, active)
    values (btrim(p_name), p_activity_group_id, coalesce(p_active, true))
    returning id into result_id;
  else
    update public.banco1_departments
    set name = btrim(p_name), activity_group_id = p_activity_group_id, active = coalesce(p_active, true), updated_at = now()
    where id = p_department_id
    returning id into result_id;
    if result_id is null then
      raise exception 'Departamento não encontrado.' using errcode = '22023';
    end if;
  end if;
  return result_id;
end;
$$;

revoke all privileges on function public.banco1_save_department(uuid, text, uuid, boolean) from public, anon;
grant execute on function public.banco1_save_department(uuid, text, uuid, boolean) to authenticated;

create or replace function public.banco1_link_team_department(p_team_id uuid, p_department_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode vincular equipes.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.teams where id = p_team_id and module = 'BANCO_1') then
    raise exception 'Equipe do Banco 1 não encontrada.' using errcode = '22023';
  end if;
  insert into public.banco1_department_teams(team_id, department_id)
  values (p_team_id, p_department_id)
  on conflict (team_id) do update set department_id = excluded.department_id, updated_at = now();
end;
$$;

revoke all privileges on function public.banco1_link_team_department(uuid, uuid) from public, anon;
grant execute on function public.banco1_link_team_department(uuid, uuid) to authenticated;

create or replace function public.banco1_save_activity(
  p_activity_id text,
  p_activity_group_id uuid,
  p_name text,
  p_sort_order integer,
  p_active boolean default true,
  p_activity_type text default 'TRABALHO'
)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  result_id text := nullif(btrim(p_activity_id), '');
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar atividades.' using errcode = '42501';
  end if;
  if result_id is null then
    result_id := regexp_replace(lower(btrim(p_name)), '[^a-z0-9]+', '-', 'g');
  end if;
  insert into public.banco1_activities(id, activity_group_id, name, sort_order, active, activity_type)
  values (result_id, p_activity_group_id, btrim(p_name), p_sort_order, coalesce(p_active, true), coalesce(p_activity_type, 'TRABALHO'))
  on conflict (id) do update set
    activity_group_id = excluded.activity_group_id,
    name = excluded.name,
    sort_order = excluded.sort_order,
    active = excluded.active,
    activity_type = excluded.activity_type,
    updated_at = now();
  return result_id;
end;
$$;

revoke all privileges on function public.banco1_save_activity(text, uuid, text, integer, boolean, text) from public, anon;
grant execute on function public.banco1_save_activity(text, uuid, text, integer, boolean, text) to authenticated;

create or replace function public.banco1_upsert_preregistration(
  p_id uuid,
  p_email text,
  p_full_name text,
  p_job_title text,
  p_department_id uuid,
  p_team_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  result_id uuid;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar pré-cadastros.' using errcode = '42501';
  end if;
  if p_department_id is not null and not exists (select 1 from public.banco1_departments where id = p_department_id) then
    raise exception 'Departamento não encontrado.' using errcode = '22023';
  end if;
  if p_team_id is not null and not exists (select 1 from public.teams where id = p_team_id and module = 'BANCO_1') then
    raise exception 'Equipe do Banco 1 não encontrada.' using errcode = '22023';
  end if;
  if p_id is not null then
    update public.banco1_collaborator_preregistrations
    set corporate_email = lower(btrim(p_email)), full_name = btrim(p_full_name), job_title = nullif(btrim(p_job_title), ''), department_id = p_department_id, team_id = p_team_id, updated_at = now()
    where id = p_id
    returning id into result_id;
    if result_id is null then raise exception 'Pré-cadastro não encontrado.' using errcode = '22023'; end if;
  else
    insert into public.banco1_collaborator_preregistrations(corporate_email, full_name, job_title, department_id, team_id, status)
    values (lower(btrim(p_email)), btrim(p_full_name), nullif(btrim(p_job_title), ''), p_department_id, p_team_id, 'PENDING')
    on conflict (corporate_email) do update set
      full_name = excluded.full_name,
      job_title = excluded.job_title,
      department_id = excluded.department_id,
      team_id = excluded.team_id,
      status = case when banco1_collaborator_preregistrations.status = 'APPLIED' then banco1_collaborator_preregistrations.status else 'PENDING' end,
      updated_at = now()
    returning id into result_id;
  end if;
  return result_id;
end;
$$;

revoke all privileges on function public.banco1_upsert_preregistration(uuid, text, text, text, uuid, uuid) from public, anon;
grant execute on function public.banco1_upsert_preregistration(uuid, text, text, text, uuid, uuid) to authenticated;

create or replace function public.banco1_remove_preregistration(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode remover pré-cadastros.' using errcode = '42501';
  end if;
  update public.banco1_collaborator_preregistrations
  set status = 'REMOVED', updated_at = now()
  where id = p_id and status <> 'APPLIED';
end;
$$;

revoke all privileges on function public.banco1_remove_preregistration(uuid) from public, anon;
grant execute on function public.banco1_remove_preregistration(uuid) to authenticated;

create or replace function public.banco1_apply_preregistration_to_profile(p_preregistration_id uuid, p_profile_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  registration public.banco1_collaborator_preregistrations%rowtype;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode aplicar pré-cadastros.' using errcode = '42501';
  end if;
  select * into registration from public.banco1_collaborator_preregistrations where id = p_preregistration_id;
  if not found then raise exception 'Pré-cadastro não encontrado.' using errcode = '22023'; end if;
  update public.profiles
  set full_name = registration.full_name,
      job_title = registration.job_title,
      updated_at = now()
  where id = p_profile_id;
  if not found then raise exception 'Perfil não encontrado.' using errcode = '22023'; end if;
  update public.team_members
  set active = false
  where profile_id = p_profile_id and module = 'BANCO_1' and (registration.team_id is null or team_id <> registration.team_id);
  if registration.team_id is not null then
    insert into public.team_members(team_id, module, profile_id, active)
    values (registration.team_id, 'BANCO_1', p_profile_id, true)
    on conflict (team_id, profile_id) do update set module = excluded.module, active = true;
  end if;
  insert into public.profile_module_access(profile_id, module, role, active, granted_by)
  values (p_profile_id, 'BANCO_1', 'colaborador', true, auth.uid()::text)
  on conflict (profile_id, module) do update set role = 'colaborador', active = true, granted_by = excluded.granted_by;
  update public.banco1_collaborator_preregistrations
  set status = 'APPLIED', applied_profile_id = p_profile_id, updated_at = now()
  where id = p_preregistration_id;
end;
$$;

revoke all privileges on function public.banco1_apply_preregistration_to_profile(uuid, uuid) from public, anon;
grant execute on function public.banco1_apply_preregistration_to_profile(uuid, uuid) to authenticated;

-- O JIT existente continua usando auth.users e não cria usuários. Quando há
-- pré-cadastro, apenas os dados do perfil novo recebem os valores preparados.
create or replace function private.provision_azure_collaborator(target_auth_user_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  auth_user auth.users%rowtype;
  normalized_email text;
  profile_name text;
  preregistration public.banco1_collaborator_preregistrations%rowtype;
  inserted_count integer;
  new_profile_id uuid;
begin
  select u.* into auth_user from auth.users as u where u.id = target_auth_user_id;
  if not found or lower(coalesce(auth_user.raw_app_meta_data ->> 'provider', '')) <> 'azure' then return; end if;
  normalized_email := nullif(lower(btrim(auth_user.email)), '');
  if normalized_email is null or auth_user.email_confirmed_at is null then return; end if;
  select * into preregistration
  from public.banco1_collaborator_preregistrations
  where corporate_email = normalized_email and status = 'PENDING'
  limit 1;
  profile_name := coalesce(nullif(btrim(preregistration.full_name), ''), nullif(btrim(auth_user.raw_user_meta_data ->> 'full_name'), ''), nullif(btrim(auth_user.raw_user_meta_data ->> 'name'), ''), nullif(split_part(normalized_email, '@', 1), ''), 'Colaborador');
  begin
    insert into public.profiles (id, auth_user_id, email, full_name, role, active, squad_id, job_title)
    values (auth_user.id, auth_user.id, normalized_email, profile_name, 'colaborador'::public.app_role, true, null, preregistration.job_title)
    on conflict (auth_user_id) where auth_user_id is not null do nothing;
    get diagnostics inserted_count = row_count;
    select id into new_profile_id from public.profiles where auth_user_id = auth_user.id;
  exception when unique_violation then return;
  end;
  if inserted_count = 1 and preregistration.id is not null then
    if preregistration.team_id is not null then
      insert into public.team_members(team_id, module, profile_id, active)
      values (preregistration.team_id, 'BANCO_1', new_profile_id, true)
      on conflict (team_id, profile_id) do update set module = excluded.module, active = true;
    end if;
    insert into public.profile_module_access(profile_id, module, role, active, granted_by)
    values (new_profile_id, 'BANCO_1', 'colaborador', true, 'jit-preregistration')
    on conflict (profile_id, module) do update set role = 'colaborador', active = true;
    update public.banco1_collaborator_preregistrations
    set status = 'APPLIED', applied_profile_id = new_profile_id, updated_at = now()
    where id = preregistration.id;
  end if;
end;
$$;

revoke all privileges on function private.provision_azure_collaborator(uuid) from public, anon, authenticated;

comment on table public.banco1_activity_groups is 'Grupos de atividades do Banco 1 por departamento.';
comment on table public.banco1_activities is 'Catálogo estável de atividades, com tipo que participa do saldo.';
comment on table public.banco1_departments is 'Departamentos do Banco 1, cada um associado a um grupo de atividades.';
comment on table public.banco1_collaborator_preregistrations is 'Pré-cadastro corporativo aplicado no primeiro login Azure, sem criar auth.users.';

commit;

notify pgrst, 'reload schema';
