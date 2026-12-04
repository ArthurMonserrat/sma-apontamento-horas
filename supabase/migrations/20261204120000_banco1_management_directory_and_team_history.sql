begin;

-- Mantém histórico dos vínculos de equipe e limita uma equipe por pessoa em cada departamento.
alter table public.team_supervisors
  add column if not exists active boolean not null default true;

alter table public.team_supervisors
  add column if not exists ended_at timestamptz;

alter table public.team_members
  add column if not exists left_at timestamptz;

create index if not exists team_supervisors_active_profile_idx
  on public.team_supervisors (profile_id, team_id) where active;

create table if not exists public.banco1_team_membership_history (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete restrict,
  profile_id uuid not null references public.profiles(id) on delete restrict,
  department_id uuid references public.banco1_departments(id) on delete restrict,
  started_at timestamptz not null,
  ended_at timestamptz not null,
  event_type text not null check (event_type in ('DEPARTMENT_REMOVED', 'DEPARTMENT_CHANGED', 'TEAM_DEPARTMENT_CHANGED', 'MEMBER_REMOVED', 'MOVED_TO_ANOTHER_TEAM', 'TEAM_DEACTIVATED')),
  check (ended_at >= started_at)
);

create index if not exists banco1_team_membership_history_profile_idx
  on public.banco1_team_membership_history (profile_id, started_at desc);
create index if not exists banco1_team_membership_history_team_idx
  on public.banco1_team_membership_history (team_id, started_at desc);
alter table public.banco1_team_membership_history enable row level security;
revoke all privileges on table public.banco1_team_membership_history from public, anon, authenticated;
grant select on table public.banco1_team_membership_history to authenticated;
grant all privileges on table public.banco1_team_membership_history to service_role;

drop policy if exists banco1_team_membership_history_select_visible on public.banco1_team_membership_history;
create policy banco1_team_membership_history_select_visible
on public.banco1_team_membership_history for select to authenticated
using (
  profile_id = auth.uid()
  or private.module_role('BANCO_1') = 'diretor'
  or (private.module_role('BANCO_1') = 'supervisor' and private.is_team_supervisor(team_id))
);

create or replace function private.is_team_supervisor(target_team_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.teams t
    where t.id = target_team_id and t.active
      and (t.supervisor_id = auth.uid() or exists (
        select 1 from public.team_supervisors ts
        where ts.team_id = t.id and ts.profile_id = auth.uid() and ts.active
      ))
  );
$$;

create or replace function private.supervises(target_profile_id uuid, target_module text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.teams t
    join public.team_members m on m.team_id = t.id and m.module = t.module and m.active
    where t.module = target_module and t.active and m.profile_id = target_profile_id
      and (t.supervisor_id = auth.uid() or exists (
        select 1 from public.team_supervisors ts
        where ts.team_id = t.id and ts.profile_id = auth.uid() and ts.active
      ))
  );
$$;

create or replace function private.banco1_archive_team_memberships(
  p_profile_id uuid,
  p_team_ids uuid[],
  p_department_ids uuid[],
  p_exclude_team_id uuid,
  p_exclude_profile_ids uuid[],
  p_event_type text
)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_event_type is null or p_event_type not in ('DEPARTMENT_REMOVED', 'DEPARTMENT_CHANGED', 'TEAM_DEPARTMENT_CHANGED', 'MEMBER_REMOVED', 'MOVED_TO_ANOTHER_TEAM', 'TEAM_DEACTIVATED') then
    raise exception 'Tipo de histórico inválido.' using errcode = '22023';
  end if;
  insert into public.banco1_team_membership_history(team_id, profile_id, department_id, started_at, ended_at, event_type)
  select tm.team_id, tm.profile_id, dt.department_id, tm.joined_at, now(), p_event_type
  from public.team_members tm
  left join public.banco1_department_teams dt on dt.team_id = tm.team_id
  where tm.module = 'BANCO_1' and tm.active
    and (p_profile_id is null or tm.profile_id = p_profile_id)
    and (p_team_ids is null or tm.team_id = any(p_team_ids))
    and (p_department_ids is null or dt.department_id = any(p_department_ids))
    and (p_exclude_team_id is null or tm.team_id <> p_exclude_team_id)
    and (p_exclude_profile_ids is null or not (tm.profile_id = any(p_exclude_profile_ids)));
end;
$$;

revoke all privileges on function private.banco1_archive_team_memberships(uuid, uuid[], uuid[], uuid, uuid[], text) from public, anon, authenticated;

drop policy if exists team_supervisors_select on public.team_supervisors;
create policy team_supervisors_select on public.team_supervisors for select to authenticated
using (
  (active and profile_id = auth.uid())
  or private.module_role(module) = 'diretor'
  or (active and private.is_team_supervisor(team_id))
  or (active and private.is_active_team_member(team_id))
);

-- As equipes aceitam vínculos múltiplos por departamento; as validações antigas
-- consultavam apenas profiles.department_id e rejeitavam vínculos válidos.
create or replace function private.banco1_department_team_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (
    select 1
    from public.team_members tm
    join public.profiles p on p.id = tm.profile_id
    where tm.team_id = new.team_id and tm.module = 'BANCO_1' and tm.active
      and (
        (exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.active and pd.effective_to is null)
          and not exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.department_id = new.department_id and pd.active and pd.effective_to is null))
        or (not exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.active and pd.effective_to is null)
          and p.department_id is not null and p.department_id <> new.department_id)
      )
  ) then
    raise exception 'A equipe contém pessoa sem vínculo com o departamento.' using errcode = '23514';
  end if;
  return new;
end;
$$;

create or replace function private.banco1_team_department_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  person_department uuid;
  team_department uuid;
  has_department_links boolean;
begin
  if new.module = 'BANCO_1' and new.active then
    select dt.department_id into team_department
    from public.banco1_department_teams dt where dt.team_id = new.team_id;
    if team_department is not null then
      select exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = new.profile_id and pd.active and pd.effective_to is null)
        into has_department_links;
      if has_department_links then
        if not exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = new.profile_id and pd.department_id = team_department and pd.active and pd.effective_to is null) then
          raise exception 'O colaborador não pertence ao departamento da equipe.' using errcode = '23514';
        end if;
      else
        select p.department_id into person_department from public.profiles p where p.id = new.profile_id;
        if person_department is not null and person_department <> team_department then
          raise exception 'O colaborador pertence a outro departamento.' using errcode = '23514';
        end if;
      end if;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.banco1_deactivate_team(team_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null or private.module_role('BANCO_1') is distinct from 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar supervisões.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.teams t where t.id = banco1_deactivate_team.team_id and t.module = 'BANCO_1') then
    raise exception 'Supervisão não encontrada.' using errcode = 'P0002';
  end if;
  perform private.banco1_archive_team_memberships(null, array[banco1_deactivate_team.team_id], null, null, null, 'TEAM_DEACTIVATED');
  update public.team_members tm set active = false, left_at = coalesce(tm.left_at, now())
  where tm.team_id = banco1_deactivate_team.team_id and tm.module = 'BANCO_1' and tm.active;
  update public.team_supervisors ts set active = false, ended_at = coalesce(ts.ended_at, now())
  where ts.team_id = banco1_deactivate_team.team_id and ts.module = 'BANCO_1' and ts.active;
  update public.banco1_preregistration_team_roles r set active = false, updated_at = now()
  where r.team_id = banco1_deactivate_team.team_id and r.active;
  update public.banco1_collaborator_preregistrations pr set team_id = null, updated_at = now()
  where pr.team_id = banco1_deactivate_team.team_id and pr.status = 'PENDING';
  update public.teams t set active = false, updated_at = now()
  where t.id = banco1_deactivate_team.team_id;
end;
$$;

revoke all privileges on function public.banco1_deactivate_team(uuid) from public, anon;
grant execute on function public.banco1_deactivate_team(uuid) to authenticated;

-- Mantém a trilha legada de departamento e encerra apenas vínculos incompatíveis
-- com os departamentos ativos da pessoa, registrando também a saída da equipe.
create or replace function private.banco1_sync_department_history()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  effective_date date;
  same_day_id uuid;
begin
  if tg_op = 'INSERT' then
    effective_date := coalesce((new.created_at at time zone 'America/Sao_Paulo')::date, private.banco1_today());
  elsif new.department_id is not distinct from old.department_id then
    return new;
  else
    effective_date := private.banco1_today();
  end if;

  select h.id into same_day_id from public.banco1_department_history h
  where h.profile_id = new.id and h.effective_from = effective_date limit 1;
  update public.banco1_department_history set effective_to = effective_date - 1
  where profile_id = new.id and effective_from < effective_date and effective_to is null;

  if same_day_id is not null then
    update public.banco1_department_history
    set department_id = new.department_id, created_at = now(), effective_to = null where id = same_day_id;
  else
    insert into public.banco1_department_history(profile_id, department_id, effective_from)
    values(new.id, new.department_id, effective_date);
  end if;

  insert into public.banco1_team_membership_history(team_id, profile_id, department_id, started_at, ended_at, event_type)
  select tm.team_id, tm.profile_id, dt.department_id, tm.joined_at, now(), 'DEPARTMENT_CHANGED'
  from public.team_members tm
  left join public.banco1_department_teams dt on dt.team_id = tm.team_id
  where tm.profile_id = new.id and tm.module = 'BANCO_1' and tm.active
    and (
      (exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = new.id and pd.active and pd.effective_to is null)
        and not exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = new.id and pd.department_id = dt.department_id and pd.active and pd.effective_to is null))
      or (not exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = new.id and pd.active and pd.effective_to is null)
        and (new.department_id is null or dt.department_id is distinct from new.department_id))
    );

  update public.team_members tm
  set active = false, left_at = coalesce(tm.left_at, now())
  where tm.profile_id = new.id and tm.module = 'BANCO_1' and tm.active
    and (
      (exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = new.id and pd.active and pd.effective_to is null)
        and not exists (
          select 1 from public.banco1_department_teams dt
          join public.banco1_profile_departments pd on pd.department_id = dt.department_id
          where dt.team_id = tm.team_id and pd.profile_id = new.id and pd.active and pd.effective_to is null
        ))
      or (not exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = new.id and pd.active and pd.effective_to is null)
        and (new.department_id is null or not exists (
          select 1 from public.banco1_department_teams dt where dt.team_id = tm.team_id and dt.department_id = new.department_id
        )))
    );
  return new;
end;
$$;

-- A saída do departamento preserva o vínculo antigo como inativo e grava a data de encerramento.
create or replace function public.banco1_set_profile_departments(p_profile_id uuid, p_departments jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  removed_department_ids uuid[];
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode alterar departamentos.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.profiles where id = p_profile_id and active) then
    raise exception 'Perfil não encontrado.' using errcode = '22023';
  end if;

  select coalesce(array_agg(pd.department_id), '{}'::uuid[]) into removed_department_ids
  from public.banco1_profile_departments pd
  where pd.profile_id = p_profile_id and pd.active and pd.effective_to is null
    and not exists (
      select 1 from jsonb_array_elements(coalesce(p_departments, '[]'::jsonb)) x(value)
      where (x.value ->> 'department_id')::uuid = pd.department_id
    );

  perform private.banco1_sync_profile_departments(p_profile_id, coalesce(p_departments, '[]'::jsonb), null);

  perform private.banco1_archive_team_memberships(p_profile_id, null, removed_department_ids, null, null, 'DEPARTMENT_REMOVED');

  update public.team_members tm
  set active = false, left_at = coalesce(tm.left_at, now())
  from public.banco1_department_teams dt
  where tm.profile_id = p_profile_id and tm.module = 'BANCO_1' and tm.active
    and dt.team_id = tm.team_id and dt.department_id = any(removed_department_ids);

  update public.team_supervisors ts
  set active = false, ended_at = coalesce(ts.ended_at, now())
  from public.banco1_department_teams dt
  where ts.profile_id = p_profile_id and ts.module = 'BANCO_1' and ts.active
    and dt.team_id = ts.team_id and dt.department_id = any(removed_department_ids);

  insert into public.team_supervisors as existing (team_id, module, profile_id, active, ended_at)
  select t.id, 'BANCO_1', p_profile_id, false, now()
  from public.teams t
  join public.banco1_department_teams dt on dt.team_id = t.id
  where t.supervisor_id = p_profile_id and t.module = 'BANCO_1'
    and dt.department_id = any(removed_department_ids)
  on conflict on constraint team_supervisors_pkey do update
    set active = false, ended_at = coalesce(existing.ended_at, now());

  update public.teams t
  set supervisor_id = null, updated_at = now()
  from public.banco1_department_teams dt
  where t.supervisor_id = p_profile_id and t.module = 'BANCO_1'
    and dt.team_id = t.id and dt.department_id = any(removed_department_ids);
end;
$$;

revoke all privileges on function public.banco1_set_profile_departments(uuid, jsonb) from public, anon;
grant execute on function public.banco1_set_profile_departments(uuid, jsonb) to authenticated;

-- Corrige o alias que colidia com a variável PL/pgSQL `item` na rotina chamada
-- pela edição de departamentos de pré-cadastros.
create or replace function public.banco1_upsert_preregistration_v2(
  p_id uuid, p_email text, p_full_name text, p_job_title text,
  p_requested_role text, p_departments jsonb
)
returns uuid
language plpgsql security definer set search_path = ''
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

  select (department_json.value ->> 'department_id')::uuid into first_department
  from jsonb_array_elements(p_departments) as department_json(value)
  where jsonb_typeof(department_json.value) = 'object' and department_json.value ? 'department_id'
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
    select distinct (department_json.value ->> 'department_id')::uuid as department_id,
           nullif(upper(btrim(department_json.value ->> 'unit')), '') as unit
    from jsonb_array_elements(p_departments) as department_json(value)
    where jsonb_typeof(department_json.value) = 'object' and department_json.value ? 'department_id'
  loop
    if not exists (select 1 from public.banco1_departments where id = item.department_id and active) then
      raise exception 'Departamento não encontrado ou inativo.' using errcode = '22023';
    end if;
    if item.unit is not null and item.unit not in ('BH', 'VIX') then
      raise exception 'Unidade inválida.' using errcode = '22023';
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

create or replace function public.banco1_set_preregistration_departments(p_preregistration_id uuid, p_departments jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  registration public.banco1_collaborator_preregistrations%rowtype;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode alterar departamentos.' using errcode = '42501';
  end if;
  select * into registration from public.banco1_collaborator_preregistrations
  where id = p_preregistration_id and status = 'PENDING';
  if not found then raise exception 'Pré-cadastro não encontrado.' using errcode = '22023'; end if;

  perform public.banco1_upsert_preregistration_v2(
    registration.id, registration.corporate_email, registration.full_name,
    coalesce(registration.job_title, ''), registration.requested_role, coalesce(p_departments, '[]'::jsonb)
  );

  update public.banco1_preregistration_team_roles r
  set active = false, updated_at = now()
  from public.banco1_department_teams dt
  where r.preregistration_id = p_preregistration_id and r.active and r.team_id = dt.team_id
    and not exists (
      select 1 from public.banco1_preregistration_department_links dl
      where dl.preregistration_id = p_preregistration_id and dl.department_id = dt.department_id
        and dl.active and dl.effective_to is null
    );

  update public.banco1_collaborator_preregistrations pr
  set team_id = (
        select r.team_id from public.banco1_preregistration_team_roles r
        where r.preregistration_id = p_preregistration_id and r.active
        order by r.updated_at desc limit 1
      ),
      updated_at = now()
  where pr.id = p_preregistration_id
    and pr.team_id is distinct from (
      select r.team_id from public.banco1_preregistration_team_roles r
      where r.preregistration_id = p_preregistration_id and r.active
      order by r.updated_at desc limit 1
    );
end;
$$;

revoke all privileges on function public.banco1_set_preregistration_departments(uuid, jsonb) from public, anon;
grant execute on function public.banco1_set_preregistration_departments(uuid, jsonb) to authenticated;

-- Aplica pré-cadastros no primeiro login sem tirar a pessoa de equipes de outros departamentos.
create or replace function private.banco1_apply_preregistration_team_roles(p_profile_id uuid, p_preregistration_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  assignment record;
begin
  if p_profile_id is null or p_preregistration_id is null then return; end if;
  for assignment in
    select r.team_id, r.role, dt.department_id
    from public.banco1_preregistration_team_roles r
    join public.teams t on t.id = r.team_id and t.module = 'BANCO_1' and t.active
    join public.banco1_department_teams dt on dt.team_id = t.id
    where r.preregistration_id = p_preregistration_id and r.active
  loop
    if assignment.role = 'MEMBER' then
      perform private.banco1_archive_team_memberships(p_profile_id, null, array[assignment.department_id], assignment.team_id, null, 'MOVED_TO_ANOTHER_TEAM');
      update public.team_members old_member set active = false, left_at = coalesce(old_member.left_at, now())
      from public.banco1_department_teams old_department
      where old_member.module = 'BANCO_1' and old_member.profile_id = p_profile_id and old_member.active
        and old_member.team_id <> assignment.team_id and old_department.team_id = old_member.team_id
        and old_department.department_id = assignment.department_id;
      insert into public.team_members(team_id, module, profile_id, active, left_at)
      values(assignment.team_id, 'BANCO_1', p_profile_id, true, null)
      on conflict on constraint team_members_pkey do update set active = true, left_at = null,
        joined_at = case when public.team_members.active then public.team_members.joined_at else now() end;
    elsif assignment.role = 'SUPERVISOR' then
      update public.teams set supervisor_id = p_profile_id, updated_at = now()
      where id = assignment.team_id and module = 'BANCO_1' and active and (supervisor_id is null or supervisor_id = p_profile_id);
    elsif assignment.role = 'CO_SUPERVISOR' then
      insert into public.team_supervisors(team_id, module, profile_id, active, ended_at)
      values(assignment.team_id, 'BANCO_1', p_profile_id, true, null)
      on conflict on constraint team_supervisors_pkey do update set active = true, ended_at = null;
    end if;
    update public.banco1_collaborator_preregistrations set team_id = assignment.team_id, updated_at = now()
    where id = p_preregistration_id;
  end loop;
end;
$$;

revoke all privileges on function private.banco1_apply_preregistration_team_roles(uuid, uuid) from public, anon, authenticated;

-- Pessoas e vínculos ativos ficam sujeitos às regras de visibilidade já aplicadas no banco.
create or replace function public.banco1_people()
returns table (
  id uuid, full_name text, email text, module_role text, team_id uuid, team_name text,
  supervisor_id uuid, supervisor_name text, job_title text, department_ids uuid[],
  department_names text[], departments jsonb
)
language sql stable security definer set search_path = ''
as $$
  with caller as (select private.module_role('BANCO_1') as role),
  people as (
    select p.id, p.full_name, p.email, coalesce(a.role, p.role::text) as module_role, p.job_title,
      coalesce((select array_agg(d.id order by d.name) from public.banco1_profile_departments pd join public.banco1_departments d on d.id = pd.department_id and d.active where pd.profile_id = p.id and pd.active and pd.effective_to is null), '{}'::uuid[]) as department_ids,
      coalesce((select array_agg(d.name order by d.name) from public.banco1_profile_departments pd join public.banco1_departments d on d.id = pd.department_id and d.active where pd.profile_id = p.id and pd.active and pd.effective_to is null), '{}'::text[]) as department_names,
      coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name, 'unit', pd.unit) order by d.name) from public.banco1_profile_departments pd join public.banco1_departments d on d.id = pd.department_id and d.active where pd.profile_id = p.id and pd.active and pd.effective_to is null), '[]'::jsonb) as departments
    from public.profiles p
    left join public.profile_module_access a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
    where p.active
  )
  select pe.id, pe.full_name, pe.email, pe.module_role, t.team_id, t.name, t.supervisor_id,
    nullif(concat_ws(', ', nullif(btrim(sp.full_name), ''), (
      select string_agg(nullif(btrim(cp.full_name), ''), ', ' order by cp.full_name)
      from public.team_supervisors ts join public.profiles cp on cp.id = ts.profile_id
      where ts.team_id = t.team_id and ts.active
    )), ''), pe.job_title, pe.department_ids, pe.department_names, pe.departments
  from people pe cross join caller c
  left join lateral (
    select tm.team_id, t0.name, t0.supervisor_id
    from public.team_members tm join public.teams t0 on t0.id = tm.team_id and t0.active and t0.module = 'BANCO_1'
    where tm.profile_id = pe.id and tm.module = 'BANCO_1' and tm.active
    order by tm.joined_at desc limit 1
  ) t on true
  left join public.profiles sp on sp.id = t.supervisor_id
  where auth.uid() is not null and c.role is not null and (
    pe.id = auth.uid() or c.role = 'diretor'
    or (c.role = 'supervisor' and private.supervises(pe.id, 'BANCO_1'))
  )
  order by pe.full_name nulls last, pe.email;
$$;

revoke all privileges on function public.banco1_people() from public, anon;
grant execute on function public.banco1_people() to authenticated;

-- Resumo diário de várias pessoas em uma chamada, com a mesma regra de autorização por pessoa.
create or replace function public.banco1_get_team_balance_days(
  p_profile_ids uuid[], p_start_date date, p_end_date date
)
returns table (
  collaborator_id uuid, entry_date date, workload_defined boolean, workload_source text,
  job_title text, effective_from date, expected_minutes bigint, worked_minutes bigint,
  regular_minutes bigint, extra_minutes bigint, missing_minutes bigint, balance_minutes bigint,
  is_future boolean, is_holiday boolean, absence_type text, pending boolean
)
language plpgsql stable security definer set search_path = ''
as $$
declare
  caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null or caller_role is null then
    raise exception 'Entre com uma conta corporativa autorizada.' using errcode = '42501';
  end if;
  if p_start_date is null or p_end_date is null or p_start_date > p_end_date then
    raise exception 'O intervalo do calendário é inválido.' using errcode = '22023';
  end if;
  if p_end_date - p_start_date > 62 then
    raise exception 'O calendário deve consultar no máximo 63 dias por chamada.' using errcode = '22023';
  end if;
  if coalesce(cardinality(p_profile_ids), 0) > 300 then
    raise exception 'O calendário permite consultar até 300 pessoas por vez.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(coalesce(p_profile_ids, '{}')) requested(profile_id) where profile_id is null) then
    raise exception 'A lista de pessoas do calendário é inválida.' using errcode = '22023';
  end if;
  if exists (
    select 1 from (select distinct unnest(coalesce(p_profile_ids, '{}')) as profile_id) requested
    where not (
      requested.profile_id = auth.uid()
      or caller_role = 'diretor'
      or (caller_role = 'supervisor' and private.supervises(requested.profile_id, 'BANCO_1'))
    )
  ) then
    raise exception 'Você não tem permissão para consultar o calendário de uma das pessoas.' using errcode = '42501';
  end if;
  return query
  select requested.profile_id, balance.entry_date, balance.workload_defined,
    balance.workload_source, balance.job_title, balance.effective_from,
    balance.expected_minutes, balance.worked_minutes, balance.regular_minutes,
    balance.extra_minutes, balance.missing_minutes, balance.balance_minutes,
    balance.is_future, balance.is_holiday, balance.absence_type, balance.pending
  from (select distinct unnest(coalesce(p_profile_ids, '{}')) as profile_id) requested
  cross join lateral private.banco1_balance_days(requested.profile_id, p_start_date, p_end_date) balance
  order by requested.profile_id, balance.entry_date;
end;
$$;

revoke all privileges on function public.banco1_get_team_balance_days(uuid[], date, date) from public, anon;
grant execute on function public.banco1_get_team_balance_days(uuid[], date, date) to authenticated;

-- Diretoria grava associações sem remover histórico e respeitando a equipe por departamento.
create or replace function public.banco1_save_team_directory(
  p_team_id uuid default null, p_team_name text default null,
  p_supervisor_id uuid default null, p_supervisor_preregistration_id uuid default null,
  p_member_ids uuid[] default '{}', p_co_supervisor_ids uuid[] default '{}',
  p_co_supervisor_preregistration_ids uuid[] default '{}', p_team_department_id uuid default null,
  p_member_preregistration_ids uuid[] default '{}'
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  clean_name text := btrim(coalesce(p_team_name, ''));
  target_id uuid := p_team_id;
  current_team public.teams%rowtype;
  current_department_id uuid;
  item_id uuid;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar supervisões.' using errcode = '42501';
  end if;
  if length(clean_name) not between 1 and 120 then raise exception 'Informe o nome da supervisão (até 120 caracteres).' using errcode = '22023'; end if;
  if p_team_department_id is null or not exists (select 1 from public.banco1_departments where id = p_team_department_id and active) then
    raise exception 'Escolha um departamento ativo.' using errcode = '22023';
  end if;
  if (p_supervisor_id is null) = (p_supervisor_preregistration_id is null) then raise exception 'Escolha um supervisor ativo ou pré-cadastrado.' using errcode = '22023'; end if;

  if p_supervisor_id is not null and not exists (
    select 1 from public.profiles p join public.profile_module_access a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
    where p.id = p_supervisor_id and p.active and a.role in ('supervisor', 'diretor')
      and ((exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.active and pd.effective_to is null)
          and exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.department_id = p_team_department_id and pd.active and pd.effective_to is null))
        or (not exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.active and pd.effective_to is null)
          and (p.department_id is null or p.department_id = p_team_department_id)))
  ) then raise exception 'O supervisor ativo não pertence ao departamento escolhido.' using errcode = '23514'; end if;
  if p_supervisor_preregistration_id is not null and not exists (
    select 1 from public.banco1_collaborator_preregistrations pr
    join public.banco1_preregistration_department_links dl on dl.preregistration_id = pr.id and dl.department_id = p_team_department_id and dl.active and dl.effective_to is null
    where pr.id = p_supervisor_preregistration_id and pr.status = 'PENDING' and pr.requested_role in ('supervisor', 'diretor')
  ) then raise exception 'O supervisor pré-cadastrado não pertence ao departamento escolhido.' using errcode = '23514'; end if;
  if p_supervisor_id = any(coalesce(p_co_supervisor_ids, '{}'))
     or p_supervisor_preregistration_id = any(coalesce(p_co_supervisor_preregistration_ids, '{}')) then
    raise exception 'O supervisor principal não pode também ser supervisor adicional.' using errcode = '23514';
  end if;

  if exists (
    select 1 from unnest(coalesce(p_member_ids, '{}')) m(id)
    where not exists (
      select 1 from public.profiles p join public.profile_module_access a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
      join public.banco1_profile_departments pd on pd.profile_id = p.id and pd.department_id = p_team_department_id and pd.active and pd.effective_to is null
      where p.id = m.id and p.active and a.role = 'colaborador'
        and ((exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.active and pd.effective_to is null)
            and exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.department_id = p_team_department_id and pd.active and pd.effective_to is null))
          or (not exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.active and pd.effective_to is null)
            and p.department_id = p_team_department_id))
    )
  ) then raise exception 'Há colaborador ativo inválido ou fora do departamento.' using errcode = '23514'; end if;
  if exists (
    select 1 from unnest(coalesce(p_member_preregistration_ids, '{}')) m(id)
    where not exists (
      select 1 from public.banco1_collaborator_preregistrations pr
      join public.banco1_preregistration_department_links dl on dl.preregistration_id = pr.id and dl.department_id = p_team_department_id and dl.active and dl.effective_to is null
      where pr.id = m.id and pr.status = 'PENDING' and pr.requested_role = 'colaborador'
    )
  ) then raise exception 'Há colaborador pré-cadastrado inválido ou fora do departamento.' using errcode = '23514'; end if;

  if target_id is null then
    select * into current_team from public.teams where module = 'BANCO_1' and name = clean_name;
    if found and current_team.active then raise exception 'Já existe uma supervisão com esse nome.' using errcode = '23505'; end if;
    if found then target_id := current_team.id; else
      insert into public.teams(module, name, supervisor_id) values ('BANCO_1', clean_name, null) returning id into target_id;
    end if;
  else
    select * into current_team from public.teams where id = target_id and module = 'BANCO_1' for update;
    if not found then raise exception 'Supervisão não encontrada.' using errcode = 'P0002'; end if;
    if exists (select 1 from public.teams where module = 'BANCO_1' and name = clean_name and id <> target_id) then raise exception 'Já existe uma supervisão com esse nome.' using errcode = '23505'; end if;
  end if;

  select dt.department_id into current_department_id
  from public.banco1_department_teams dt where dt.team_id = target_id;
  if current_department_id is distinct from p_team_department_id then
    perform private.banco1_archive_team_memberships(null, array[target_id], null, null, null, 'TEAM_DEPARTMENT_CHANGED');
    update public.team_members tm set active = false, left_at = coalesce(tm.left_at, now())
    where tm.module = 'BANCO_1' and tm.team_id = target_id and tm.active;
    update public.team_supervisors ts set active = false, ended_at = coalesce(ts.ended_at, now())
    where ts.module = 'BANCO_1' and ts.team_id = target_id and ts.active;
    update public.banco1_preregistration_team_roles r set active = false, updated_at = now()
    where r.team_id = target_id and r.active;
    update public.banco1_collaborator_preregistrations pr set team_id = null, updated_at = now()
    where pr.team_id = target_id and pr.status = 'PENDING';
    perform public.banco1_link_team_department(target_id, p_team_department_id);
  end if;

  insert into public.team_supervisors as existing (team_id, module, profile_id, active, ended_at)
  select t.id, 'BANCO_1', t.supervisor_id, false, now()
  from public.teams t
  where t.id = target_id and t.supervisor_id is not null and t.supervisor_id is distinct from p_supervisor_id
  on conflict on constraint team_supervisors_pkey do update
    set active = false, ended_at = coalesce(existing.ended_at, now());
  update public.teams set name = clean_name, supervisor_id = p_supervisor_id, active = true, updated_at = now() where id = target_id;
  perform private.banco1_archive_team_memberships(null, array[target_id], null, null, coalesce(p_member_ids, '{}'), 'MEMBER_REMOVED');
  update public.team_members tm set active = false, left_at = coalesce(tm.left_at, now())
  where tm.module = 'BANCO_1' and tm.team_id = target_id and tm.active
    and not (tm.profile_id = any(coalesce(p_member_ids, '{}')));

  foreach item_id in array coalesce(p_member_ids, '{}') loop
    perform private.banco1_archive_team_memberships(item_id, null, array[p_team_department_id], target_id, null, 'MOVED_TO_ANOTHER_TEAM');
    update public.team_members tm set active = false, left_at = coalesce(tm.left_at, now())
    from public.banco1_department_teams dt
    where tm.module = 'BANCO_1' and tm.profile_id = item_id and tm.active and tm.team_id <> target_id
      and dt.team_id = tm.team_id and dt.department_id = p_team_department_id;
    insert into public.team_members(team_id, module, profile_id, active, left_at)
    values(target_id, 'BANCO_1', item_id, true, null)
    on conflict on constraint team_members_pkey do update set active = true, left_at = null,
      joined_at = case when public.team_members.active then public.team_members.joined_at else now() end;
  end loop;

  update public.team_supervisors ts set active = false, ended_at = coalesce(ts.ended_at, now())
  where ts.team_id = target_id and ts.module = 'BANCO_1' and ts.active
    and not (ts.profile_id = any(coalesce(p_co_supervisor_ids, '{}')));
  foreach item_id in array coalesce(p_co_supervisor_ids, '{}') loop
    if not exists (
      select 1 from public.profiles p
      join public.profile_module_access a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
      where p.id = item_id and p.active and a.role in ('supervisor', 'diretor')
        and ((exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.active and pd.effective_to is null)
            and exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.department_id = p_team_department_id and pd.active and pd.effective_to is null))
          or (not exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.active and pd.effective_to is null)
            and (p.department_id is null or p.department_id = p_team_department_id)))
    ) then
      raise exception 'Supervisor adicional inválido ou fora do departamento.' using errcode = '23514';
    end if;
    insert into public.team_supervisors(team_id, module, profile_id, active, ended_at)
    values(target_id, 'BANCO_1', item_id, true, null)
    on conflict on constraint team_supervisors_pkey do update set active = true, ended_at = null;
  end loop;

  update public.banco1_preregistration_team_roles r set active = false, updated_at = now()
  where r.team_id = target_id and r.active and not (
    (r.role = 'SUPERVISOR' and r.preregistration_id = p_supervisor_preregistration_id)
    or (r.role = 'CO_SUPERVISOR' and r.preregistration_id = any(coalesce(p_co_supervisor_preregistration_ids, '{}')))
    or (r.role = 'MEMBER' and r.preregistration_id = any(coalesce(p_member_preregistration_ids, '{}')))
  );

  foreach item_id in array coalesce(p_member_preregistration_ids, '{}') loop
    update public.banco1_preregistration_team_roles r set active = false, updated_at = now()
    from public.banco1_department_teams dt
    where r.preregistration_id = item_id and r.role = 'MEMBER' and r.active and r.team_id <> target_id
      and dt.team_id = r.team_id and dt.department_id = p_team_department_id;
  end loop;

  foreach item_id in array coalesce(p_co_supervisor_preregistration_ids, '{}') loop
    if not exists (
      select 1 from public.banco1_collaborator_preregistrations pr
      join public.banco1_preregistration_department_links dl on dl.preregistration_id = pr.id and dl.department_id = p_team_department_id and dl.active and dl.effective_to is null
      where pr.id = item_id and pr.status = 'PENDING' and pr.requested_role in ('supervisor', 'diretor')
    ) then raise exception 'Supervisor adicional pré-cadastrado inválido ou fora do departamento.' using errcode = '23514'; end if;
  end loop;
  if p_supervisor_preregistration_id is not null then
    insert into public.banco1_preregistration_team_roles(preregistration_id, team_id, role, active, updated_at) values(p_supervisor_preregistration_id, target_id, 'SUPERVISOR', true, now()) on conflict(preregistration_id, team_id, role) do update set active = true, updated_at = now();
  end if;
  foreach item_id in array coalesce(p_co_supervisor_preregistration_ids, '{}') loop
    insert into public.banco1_preregistration_team_roles(preregistration_id, team_id, role, active, updated_at) values(item_id, target_id, 'CO_SUPERVISOR', true, now()) on conflict(preregistration_id, team_id, role) do update set active = true, updated_at = now();
  end loop;
  foreach item_id in array coalesce(p_member_preregistration_ids, '{}') loop
    insert into public.banco1_preregistration_team_roles(preregistration_id, team_id, role, active, updated_at) values(item_id, target_id, 'MEMBER', true, now()) on conflict(preregistration_id, team_id, role) do update set active = true, updated_at = now();
    update public.banco1_preregistration_team_roles r set active = false, updated_at = now()
    from public.banco1_department_teams dt where r.preregistration_id = item_id and r.role = 'MEMBER' and r.active and r.team_id <> target_id
      and dt.team_id = r.team_id and dt.department_id = p_team_department_id;
  end loop;

  update public.banco1_collaborator_preregistrations pr
  set team_id = null, updated_at = now()
  where pr.team_id = target_id and pr.status = 'PENDING'
    and pr.id <> all(coalesce(p_member_preregistration_ids, '{}')
      || coalesce(p_co_supervisor_preregistration_ids, '{}')
      || case when p_supervisor_preregistration_id is null then '{}'::uuid[] else array[p_supervisor_preregistration_id] end);
  update public.banco1_collaborator_preregistrations set team_id = target_id, updated_at = now()
  where id = any(coalesce(p_member_preregistration_ids, '{}') || coalesce(p_co_supervisor_preregistration_ids, '{}') || coalesce(case when p_supervisor_preregistration_id is null then '{}'::uuid[] else array[p_supervisor_preregistration_id] end, '{}'));
  return target_id;
end;
$$;

revoke all privileges on function public.banco1_save_team_directory(uuid,text,uuid,uuid,uuid[],uuid[],uuid[],uuid,uuid[]) from public, anon;
grant execute on function public.banco1_save_team_directory(uuid,text,uuid,uuid,uuid[],uuid[],uuid[],uuid,uuid[]) to authenticated;

-- Fecha os pontos de entrada antigos que removiam vínculos sem preservar histórico
-- ou moviam colaboradores entre departamentos. O frontend atual usa a RPC acima.
revoke all privileges on function public.banco1_save_team(uuid, text, uuid, uuid[], uuid[]) from public, anon, authenticated;
revoke all privileges on function public.banco1_save_team_with_preregistrations(uuid, text, uuid, uuid[], uuid[], uuid, uuid[]) from public, anon, authenticated;

commit;
notify pgrst, 'reload schema';
