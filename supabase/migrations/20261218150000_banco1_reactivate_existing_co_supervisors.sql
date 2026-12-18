begin;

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
  invalid_people text;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar supervisões.' using errcode = '42501';
  end if;
  if length(clean_name) not between 1 and 120 then raise exception 'Informe o nome da supervisão (até 120 caracteres).' using errcode = '22023'; end if;
  if p_team_department_id is null or not exists (select 1 from public.banco1_departments where id = p_team_department_id and active) then
    raise exception 'Escolha um departamento ativo.' using errcode = '22023';
  end if;
  if (p_supervisor_id is null) = (p_supervisor_preregistration_id is null) then raise exception 'Escolha um supervisor ativo ou pré-cadastrado.' using errcode = '22023'; end if;

  if p_supervisor_id is not null then
    select case when exists (
      select 1 from public.profiles p
      join public.profile_module_access a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
      where p.id = p_supervisor_id and p.active and a.role in ('supervisor', 'diretor')
    ) then null else coalesce((select p.full_name from public.profiles p where p.id = p_supervisor_id), p_supervisor_id::text) || ': perfil inativo ou sem acesso de supervisão/diretoria no BANCO_1' end
    into invalid_people;
    if invalid_people is not null then raise exception 'Supervisor recusado: %', invalid_people using errcode = '23514'; end if;
  end if;
  if p_supervisor_preregistration_id is not null then
    select case when exists (
      select 1 from public.banco1_collaborator_preregistrations pr
      where pr.id = p_supervisor_preregistration_id and pr.status = 'PENDING' and pr.requested_role in ('supervisor', 'diretor')
    ) then null else coalesce((select pr.full_name from public.banco1_collaborator_preregistrations pr where pr.id = p_supervisor_preregistration_id), p_supervisor_preregistration_id::text) || ': pré-cadastro não pendente ou sem acesso de supervisão/diretoria' end
    into invalid_people;
    if invalid_people is not null then raise exception 'Supervisor recusado: %', invalid_people using errcode = '23514'; end if;
  end if;
  if p_supervisor_id = any(coalesce(p_co_supervisor_ids, '{}'))
     or p_supervisor_preregistration_id = any(coalesce(p_co_supervisor_preregistration_ids, '{}')) then
    raise exception 'Pessoa recusada: %: supervisor principal não pode também ser supervisor adicional',
      coalesce(
        (select p.full_name from public.profiles p where p.id = p_supervisor_id),
        (select pr.full_name from public.banco1_collaborator_preregistrations pr where pr.id = p_supervisor_preregistration_id),
        coalesce(p_supervisor_id, p_supervisor_preregistration_id)::text
      ) using errcode = '23514';
  end if;

  select string_agg(format('%s: %s', coalesce(p.full_name, m.id::text), case
    when m.id = p_supervisor_id or m.id = any(coalesce(p_co_supervisor_ids, '{}')) then 'não pode ser membro e supervisor da mesma equipe'
    when p.id is null or not p.active or a.active is distinct from true then 'perfil inativo ou sem acesso ativo ao BANCO_1'
    when a.role not in ('colaborador', 'supervisor') then 'papel sem permissão para integrar equipe'
    else 'fora do departamento da equipe'
  end), '; ' order by coalesce(p.full_name, m.id::text))
  into invalid_people
  from unnest(coalesce(p_member_ids, '{}')) m(id)
  left join public.profiles p on p.id = m.id
  left join public.profile_module_access a on a.profile_id = p.id and a.module = 'BANCO_1'
  where m.id = p_supervisor_id or m.id = any(coalesce(p_co_supervisor_ids, '{}'))
     or p.id is null or not p.active or a.active is distinct from true or a.role not in ('colaborador', 'supervisor')
     or not (
       (exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.active and pd.effective_to is null)
        and exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.department_id = p_team_department_id and pd.active and pd.effective_to is null))
       or (not exists (select 1 from public.banco1_profile_departments pd where pd.profile_id = p.id and pd.active and pd.effective_to is null)
        and p.department_id = p_team_department_id)
     );
  if invalid_people is not null then raise exception 'Pessoas recusadas na lista de membros: %', invalid_people using errcode = '23514'; end if;

  select string_agg(format('%s: %s', coalesce(pr.full_name, m.id::text), case
    when m.id = p_supervisor_preregistration_id or m.id = any(coalesce(p_co_supervisor_preregistration_ids, '{}')) then 'não pode ser membro e supervisor da mesma equipe'
    when pr.id is null or pr.status <> 'PENDING' then 'pré-cadastro inexistente ou não pendente'
    when pr.requested_role not in ('colaborador', 'supervisor') then 'papel sem permissão para integrar equipe'
    else 'fora do departamento da equipe'
  end), '; ' order by coalesce(pr.full_name, m.id::text))
  into invalid_people
  from unnest(coalesce(p_member_preregistration_ids, '{}')) m(id)
  left join public.banco1_collaborator_preregistrations pr on pr.id = m.id
  where m.id = p_supervisor_preregistration_id or m.id = any(coalesce(p_co_supervisor_preregistration_ids, '{}'))
     or pr.id is null or pr.status <> 'PENDING' or pr.requested_role not in ('colaborador', 'supervisor')
     or not exists (
       select 1 from public.banco1_preregistration_department_links dl
       where dl.preregistration_id = m.id and dl.department_id = p_team_department_id and dl.active and dl.effective_to is null
     );
  if invalid_people is not null then raise exception 'Pessoas recusadas na lista de membros: %', invalid_people using errcode = '23514'; end if;

  select string_agg(format('%s: %s', coalesce(p.full_name, c.id::text), 'perfil inativo ou sem acesso ativo de supervisão/diretoria no BANCO_1'), '; ' order by coalesce(p.full_name, c.id::text))
  into invalid_people
  from unnest(coalesce(p_co_supervisor_ids, '{}')) c(id)
  left join public.profiles p on p.id = c.id
  left join public.profile_module_access a on a.profile_id = p.id and a.module = 'BANCO_1'
  where p.id is null or not p.active or a.active is distinct from true or a.role not in ('supervisor', 'diretor');
  if invalid_people is not null then raise exception 'Supervisores adicionais recusados: %', invalid_people using errcode = '23514'; end if;

  select string_agg(format('%s: %s', coalesce(pr.full_name, c.id::text), 'pré-cadastro não pendente ou sem papel de supervisão/diretoria'), '; ' order by coalesce(pr.full_name, c.id::text))
  into invalid_people
  from unnest(coalesce(p_co_supervisor_preregistration_ids, '{}')) c(id)
  left join public.banco1_collaborator_preregistrations pr on pr.id = c.id
  where pr.id is null or pr.status <> 'PENDING' or pr.requested_role not in ('supervisor', 'diretor');
  if invalid_people is not null then raise exception 'Supervisores adicionais recusados: %', invalid_people using errcode = '23514'; end if;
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
    ) then
      raise exception 'Supervisor adicional recusado: %: perfil inativo ou sem acesso ativo de supervisão/diretoria no BANCO_1', coalesce((select p.full_name from public.profiles p where p.id = item_id), item_id::text) using errcode = '23514';
    end if;
    insert into public.team_supervisors as existing (team_id, module, profile_id, active, ended_at)
    values (target_id, 'BANCO_1', item_id, true, null)
    on conflict on constraint team_supervisors_pkey do update
      set active = true, ended_at = null;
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
      where pr.id = item_id and pr.status = 'PENDING' and pr.requested_role in ('supervisor', 'diretor')
    ) then raise exception 'Supervisor adicional pré-cadastrado recusado: %: cadastro não pendente ou sem papel de supervisão/diretoria', coalesce((select pr.full_name from public.banco1_collaborator_preregistrations pr where pr.id = item_id), item_id::text) using errcode = '23514'; end if;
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

commit;
notify pgrst, 'reload schema';

