begin;

-- Banco 1: equipes da diretoria aceitam perfis ativos e pré-cadastros.
-- A migration não altera banco1_time_entries nem seus objetos.

do $$
begin
  if to_regclass('public.banco1_collaborator_preregistrations') is null
     or to_regclass('public.banco1_preregistration_department_links') is null
     or to_regclass('public.banco1_department_teams') is null
     or to_regprocedure('public.banco1_save_team(uuid,text,uuid,uuid[],uuid[])') is null then
    raise exception 'Aplique antes as migrations de pré-cadastro, departamentos e equipes do Banco 1.';
  end if;
end;
$$;

create table if not exists public.banco1_preregistration_team_roles (
  preregistration_id uuid not null references public.banco1_collaborator_preregistrations(id) on delete restrict,
  team_id uuid not null references public.teams(id) on delete restrict,
  role text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint banco1_preregistration_team_roles_pkey primary key (preregistration_id, team_id, role),
  constraint banco1_preregistration_team_roles_role_check check (role in ('MEMBER', 'SUPERVISOR', 'CO_SUPERVISOR'))
);

-- A tela consulta os pré-cadastros diretamente como diretoria; a migration
-- anterior criou a política, mas não concedeu SELECT ao papel authenticated.
revoke all privileges on table public.banco1_collaborator_preregistrations from public, anon;
grant select on table public.banco1_collaborator_preregistrations to authenticated;

create index if not exists banco1_preregistration_team_roles_team_idx
  on public.banco1_preregistration_team_roles (team_id, role, active);
create index if not exists banco1_preregistration_team_roles_prereg_idx
  on public.banco1_preregistration_team_roles (preregistration_id, active);

alter table public.banco1_preregistration_team_roles enable row level security;
revoke all privileges on table public.banco1_preregistration_team_roles from public, anon, authenticated;
grant select on table public.banco1_preregistration_team_roles to authenticated;
grant all privileges on table public.banco1_preregistration_team_roles to service_role;

drop policy if exists banco1_preregistration_team_roles_select_director on public.banco1_preregistration_team_roles;
create policy banco1_preregistration_team_roles_select_director
on public.banco1_preregistration_team_roles
for select to authenticated
using (private.module_role('BANCO_1') = 'diretor');

create or replace function private.banco1_apply_preregistration_team_roles(
  p_profile_id uuid,
  p_preregistration_id uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  assignment record;
begin
  if p_profile_id is null or p_preregistration_id is null then
    return;
  end if;

  for assignment in
    select r.team_id, r.role
    from public.banco1_preregistration_team_roles as r
    join public.teams as t on t.id = r.team_id and t.module = 'BANCO_1' and t.active
    where r.preregistration_id = p_preregistration_id and r.active
  loop
    if assignment.role = 'MEMBER' then
      update public.team_members as old_member
      set active = false
      where old_member.module = 'BANCO_1'
        and old_member.profile_id = p_profile_id
        and old_member.team_id <> assignment.team_id
        and old_member.active;
      insert into public.team_members (team_id, module, profile_id, active)
      values (assignment.team_id, 'BANCO_1', p_profile_id, true)
      on conflict on constraint team_members_pkey do update
        set active = true,
            joined_at = case when public.team_members.active then public.team_members.joined_at else now() end;
    elsif assignment.role = 'SUPERVISOR' then
      update public.teams
      set supervisor_id = p_profile_id, updated_at = now()
      where id = assignment.team_id
        and module = 'BANCO_1'
        and active
        and (supervisor_id is null or supervisor_id = p_profile_id);
    elsif assignment.role = 'CO_SUPERVISOR' then
      insert into public.team_supervisors (team_id, module, profile_id)
      values (assignment.team_id, 'BANCO_1', p_profile_id)
      on conflict on constraint team_supervisors_pkey do nothing;
    end if;

    update public.banco1_collaborator_preregistrations
    set team_id = assignment.team_id, updated_at = now()
    where id = p_preregistration_id;
  end loop;
end;
$$;

revoke all privileges on function private.banco1_apply_preregistration_team_roles(uuid, uuid) from public, anon, authenticated;

create or replace function private.banco1_apply_preregistration_team_roles_after_access()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  registration_id uuid;
begin
  if new.module <> 'BANCO_1' or not new.active then
    return new;
  end if;

  select pr.id into registration_id
  from public.banco1_collaborator_preregistrations as pr
  join public.profiles as p on p.id = new.profile_id
  where pr.status = 'PENDING'
    and lower(pr.corporate_email) = lower(p.email)
  order by pr.created_at
  limit 1;

  if registration_id is not null then
    begin
      perform private.banco1_apply_preregistration_team_roles(new.profile_id, registration_id);
    exception when others then
      -- O vínculo é aplicado de forma oportunista e nunca bloqueia o primeiro login.
      null;
    end;
  end if;
  return new;
end;
$$;

revoke all privileges on function private.banco1_apply_preregistration_team_roles_after_access() from public, anon, authenticated;
drop trigger if exists banco1_preregistration_team_roles_after_access on public.profile_module_access;
create trigger banco1_preregistration_team_roles_after_access
after insert or update of active, role on public.profile_module_access
for each row execute function private.banco1_apply_preregistration_team_roles_after_access();

create or replace function public.banco1_save_team_directory(
  p_team_id uuid default null,
  p_team_name text default null,
  p_supervisor_id uuid default null,
  p_supervisor_preregistration_id uuid default null,
  p_member_ids uuid[] default '{}',
  p_co_supervisor_ids uuid[] default '{}',
  p_co_supervisor_preregistration_ids uuid[] default '{}',
  p_team_department_id uuid default null,
  p_member_preregistration_ids uuid[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_name text := btrim(coalesce(p_team_name, ''));
  target_id uuid := p_team_id;
  existing public.teams;
  invalid_count integer;
  member uuid;
  pending_id uuid;
  pending_ids uuid[] := array(
    select distinct id
    from unnest(array_cat(coalesce(p_member_preregistration_ids, '{}'),
      array_cat(case when p_supervisor_preregistration_id is null then '{}'::uuid[] else array[p_supervisor_preregistration_id] end,
        coalesce(p_co_supervisor_preregistration_ids, '{}')))) as id
    where id is not null
  );
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar supervisões.' using errcode = '42501';
  end if;
  if length(clean_name) not between 1 and 120 then
    raise exception 'Informe o nome da supervisão (até 120 caracteres).' using errcode = '22023';
  end if;
  if p_team_department_id is null or not exists (
    select 1 from public.banco1_departments where id = p_team_department_id and active
  ) then
    raise exception 'Escolha um departamento ativo.' using errcode = '22023';
  end if;
  if (p_supervisor_id is null) = (p_supervisor_preregistration_id is null) then
    raise exception 'Escolha um supervisor ativo ou pré-cadastrado.' using errcode = '22023';
  end if;

  if p_supervisor_id is not null and not exists (
    select 1
    from public.profiles as p
    join public.profile_module_access as a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
    where p.id = p_supervisor_id and p.active and a.role in ('supervisor', 'diretor')
  ) then
    raise exception 'O supervisor escolhido não tem acesso ativo de supervisão ao Banco 1.' using errcode = '22023';
  end if;

  if p_supervisor_preregistration_id is not null and not exists (
    select 1 from public.banco1_collaborator_preregistrations as pr
    where pr.id = p_supervisor_preregistration_id
      and pr.status = 'PENDING'
      and pr.requested_role in ('supervisor', 'diretor')
      and exists (
        select 1 from public.banco1_preregistration_department_links as link
        where link.preregistration_id = pr.id
          and link.department_id = p_team_department_id
          and link.active and link.effective_to is null
      )
  ) then
    raise exception 'O supervisor pré-cadastrado não pertence ao departamento escolhido.' using errcode = '23514';
  end if;

  select count(*) into invalid_count
  from unnest(coalesce(p_co_supervisor_ids, '{}')) as ids(id)
  where not exists (
    select 1 from public.profiles as p
    join public.profile_module_access as a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
    where p.id = ids.id and p.active and a.role in ('supervisor', 'diretor')
  );
  if invalid_count > 0 then
    raise exception 'Há supervisor adicional sem acesso ativo de supervisão ao Banco 1.' using errcode = '22023';
  end if;

  foreach pending_id in array coalesce(p_co_supervisor_preregistration_ids, '{}') loop
    if not exists (
      select 1 from public.banco1_collaborator_preregistrations as pr
      where pr.id = pending_id and pr.status = 'PENDING'
        and pr.requested_role in ('supervisor', 'diretor')
        and exists (
          select 1 from public.banco1_preregistration_department_links as link
          where link.preregistration_id = pr.id and link.department_id = p_team_department_id
            and link.active and link.effective_to is null
        )
    ) then
      raise exception 'Há supervisor adicional pré-cadastrado inválido.' using errcode = '23514';
    end if;
  end loop;

  select count(*) into invalid_count
  from unnest(coalesce(p_member_ids, '{}')) as ids(id)
  where not exists (
    select 1 from public.profiles as p
    join public.profile_module_access as a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
    where p.id = ids.id and p.active and a.role = 'colaborador'
  );
  if invalid_count > 0 then
    raise exception 'Há colaborador sem acesso ativo ao Banco 1 na lista.' using errcode = '22023';
  end if;

  foreach pending_id in array coalesce(p_member_preregistration_ids, '{}') loop
    if not exists (
      select 1 from public.banco1_collaborator_preregistrations as pr
      where pr.id = pending_id and pr.status = 'PENDING' and pr.requested_role = 'colaborador'
        and exists (
          select 1 from public.banco1_preregistration_department_links as link
          where link.preregistration_id = pr.id and link.department_id = p_team_department_id
            and link.active and link.effective_to is null
        )
    ) then
      raise exception 'Há colaborador pré-cadastrado inválido ou fora do departamento.' using errcode = '23514';
    end if;
  end loop;

  if p_supervisor_id is not null then
    target_id := public.banco1_save_team(
      p_team_id, clean_name, p_supervisor_id,
      coalesce(p_member_ids, '{}'), coalesce(p_co_supervisor_ids, '{}')
    );
  else
    if target_id is null then
      select * into existing
      from public.teams as t
      where t.module = 'BANCO_1' and t.name = clean_name;
      if found and existing.active then
        raise exception 'Já existe uma supervisão com esse nome.' using errcode = '23505';
      elsif found then
        target_id := existing.id;
      else
        insert into public.teams (module, name, supervisor_id)
        values ('BANCO_1', clean_name, null)
        returning * into existing;
        target_id := existing.id;
      end if;
    elsif not exists (select 1 from public.teams where id = target_id and module = 'BANCO_1') then
      raise exception 'Supervisão não encontrada.' using errcode = 'P0002';
    elsif exists (select 1 from public.teams where module = 'BANCO_1' and name = clean_name and id <> target_id) then
      raise exception 'Já existe uma supervisão com esse nome.' using errcode = '23505';
    end if;

    update public.teams
    set name = clean_name, supervisor_id = null, active = true, updated_at = now()
    where id = target_id;

    delete from public.team_supervisors
    where team_id = target_id
      and not (profile_id = any(coalesce(p_co_supervisor_ids, '{}')));
    foreach member in array coalesce(p_co_supervisor_ids, '{}') loop
      insert into public.team_supervisors (team_id, module, profile_id)
      values (target_id, 'BANCO_1', member)
      on conflict on constraint team_supervisors_pkey do nothing;
    end loop;

    update public.team_members
    set active = false
    where module = 'BANCO_1' and team_id = target_id and active
      and not (profile_id = any(coalesce(p_member_ids, '{}')));
    foreach member in array coalesce(p_member_ids, '{}') loop
      update public.team_members
      set active = false
      where module = 'BANCO_1' and profile_id = member and team_id <> target_id and active;
      insert into public.team_members (team_id, module, profile_id, active)
      values (target_id, 'BANCO_1', member, true)
      on conflict on constraint team_members_pkey do update
        set active = true,
            joined_at = case when public.team_members.active then public.team_members.joined_at else now() end;
    end loop;
  end if;

  perform public.banco1_link_team_department(target_id, p_team_department_id);

  delete from public.banco1_preregistration_team_roles as r
  where r.team_id = target_id
    and not (
      (r.role = 'SUPERVISOR' and r.preregistration_id = p_supervisor_preregistration_id)
      or (r.role = 'CO_SUPERVISOR' and r.preregistration_id = any(coalesce(p_co_supervisor_preregistration_ids, '{}')))
      or (r.role = 'MEMBER' and r.preregistration_id = any(coalesce(p_member_preregistration_ids, '{}')))
    );

  if p_supervisor_preregistration_id is not null then
    insert into public.banco1_preregistration_team_roles (preregistration_id, team_id, role, active, updated_at)
    values (p_supervisor_preregistration_id, target_id, 'SUPERVISOR', true, now())
    on conflict (preregistration_id, team_id, role) do update set active = true, updated_at = now();
  end if;
  foreach pending_id in array coalesce(p_co_supervisor_preregistration_ids, '{}') loop
    insert into public.banco1_preregistration_team_roles (preregistration_id, team_id, role, active, updated_at)
    values (pending_id, target_id, 'CO_SUPERVISOR', true, now())
    on conflict (preregistration_id, team_id, role) do update set active = true, updated_at = now();
  end loop;
  foreach pending_id in array coalesce(p_member_preregistration_ids, '{}') loop
    insert into public.banco1_preregistration_team_roles (preregistration_id, team_id, role, active, updated_at)
    values (pending_id, target_id, 'MEMBER', true, now())
    on conflict (preregistration_id, team_id, role) do update set active = true, updated_at = now();
  end loop;

  if cardinality(pending_ids) > 0 then
    update public.banco1_collaborator_preregistrations
    set team_id = target_id, updated_at = now()
    where id = any(pending_ids);
  end if;

  return target_id;
end;
$$;

revoke all privileges on function public.banco1_save_team_directory(uuid,text,uuid,uuid,uuid[],uuid[],uuid[],uuid,uuid[]) from public, anon;
grant execute on function public.banco1_save_team_directory(uuid,text,uuid,uuid,uuid[],uuid[],uuid[],uuid,uuid[]) to authenticated;
comment on function public.banco1_save_team_directory(uuid,text,uuid,uuid,uuid[],uuid[],uuid[],uuid,uuid[])
is 'Diretoria: salva equipe, departamento e candidatos ativos/pré-cadastrados em uma operação.';

commit;

notify pgrst, 'reload schema';
