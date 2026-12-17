begin;

create table if not exists public.banco1_person_access_change_history (
  id uuid primary key default gen_random_uuid(),
  actor_profile_id uuid not null references public.profiles(id) on delete restrict,
  target_profile_id uuid references public.profiles(id) on delete restrict,
  target_preregistration_id uuid references public.banco1_collaborator_preregistrations(id) on delete restrict,
  previous_role text not null check (previous_role in ('colaborador', 'supervisor', 'diretor')),
  new_role text not null check (new_role in ('colaborador', 'supervisor', 'diretor')),
  affected_teams jsonb not null default '[]'::jsonb,
  changed_at timestamptz not null default now(),
  constraint banco1_person_access_history_one_target check (
    (target_profile_id is not null and target_preregistration_id is null)
    or (target_profile_id is null and target_preregistration_id is not null)
  )
);

alter table public.banco1_person_access_change_history enable row level security;
revoke all privileges on table public.banco1_person_access_change_history from public, anon, authenticated;
grant select on table public.banco1_person_access_change_history to authenticated;
drop policy if exists banco1_person_access_history_director_read on public.banco1_person_access_change_history;
create policy banco1_person_access_history_director_read
  on public.banco1_person_access_change_history
  for select to authenticated
  using (private.module_role('BANCO_1') = 'diretor');

create or replace function public.banco1_preview_person_access_change(
  p_target_id uuid,
  p_is_preregistration boolean,
  p_new_role text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller_id uuid := auth.uid();
  caller_role text := private.module_role('BANCO_1');
  old_role text;
  result_teams jsonb := '[]'::jsonb;
begin
  if caller_id is null or caller_role is distinct from 'diretor' then
    raise exception 'Somente a diretoria pode alterar o acesso.' using errcode = '42501';
  end if;
  if p_target_id is null or p_new_role is null or p_new_role not in ('colaborador', 'supervisor', 'diretor') then
    raise exception 'Pessoa ou nível de acesso inválido.' using errcode = '22023';
  end if;

  if p_is_preregistration then
    select pr.requested_role into old_role
    from public.banco1_collaborator_preregistrations pr
    where pr.id = p_target_id and pr.status = 'PENDING';
    if not found then raise exception 'Pré-cadastro pendente não encontrado.' using errcode = 'P0002'; end if;
    if old_role = 'diretor' and p_new_role <> 'diretor' and exists (
      select 1 from public.profiles actor
      join public.banco1_collaborator_preregistrations pr on lower(btrim(pr.corporate_email)) = lower(btrim(actor.email))
      where actor.id = caller_id and pr.id = p_target_id
    ) then
      raise exception 'Você não pode remover seu próprio acesso de diretoria.' using errcode = '42501';
    end if;
    if old_role in ('supervisor', 'diretor') and p_new_role = 'colaborador' then
      select coalesce(jsonb_agg(jsonb_build_object('id', team.id, 'name', team.name, 'assignment', roles.role) order by team.name), '[]'::jsonb)
      into result_teams
      from (
        select distinct t.id, t.name, r.role
        from public.banco1_preregistration_team_roles r
        join public.teams t on t.id = r.team_id
        where r.preregistration_id = p_target_id and r.active and r.role in ('SUPERVISOR', 'CO_SUPERVISOR')
          and t.module = 'BANCO_1' and t.active
      ) as team;
    end if;
  else
    select a.role into old_role
    from public.profiles p
    join public.profile_module_access a on a.profile_id = p.id and a.module = 'BANCO_1' and a.active
    where p.id = p_target_id and p.active;
    if not found then raise exception 'Perfil ativo com acesso ao BANCO_1 não encontrado.' using errcode = 'P0002'; end if;
    if p_target_id = caller_id and old_role = 'diretor' and p_new_role <> 'diretor' then
      raise exception 'Você não pode remover seu próprio acesso de diretoria.' using errcode = '42501';
    end if;
    if old_role in ('supervisor', 'diretor') and p_new_role = 'colaborador' then
      select coalesce(jsonb_agg(jsonb_build_object('id', team.id, 'name', team.name, 'assignment', team.assignment) order by team.name), '[]'::jsonb)
      into result_teams
      from (
        select t.id, t.name, 'SUPERVISOR'::text as assignment
        from public.teams t where t.module = 'BANCO_1' and t.active and t.supervisor_id = p_target_id
        union
        select t.id, t.name, 'CO_SUPERVISOR'::text as assignment
        from public.team_supervisors ts join public.teams t on t.id = ts.team_id
        where ts.profile_id = p_target_id and ts.module = 'BANCO_1' and ts.active and t.active
      ) as team;
    end if;
  end if;

  return jsonb_build_object('previous_role', old_role, 'new_role', p_new_role, 'teams', result_teams);
end;
$function$;

create or replace function public.banco1_update_person_access(
  p_target_id uuid,
  p_is_preregistration boolean,
  p_new_role text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $function$
declare
  caller_id uuid := auth.uid();
  caller_role text := private.module_role('BANCO_1');
  old_role text;
  affected jsonb;
begin
  if caller_id is null or caller_role is distinct from 'diretor' then
    raise exception 'Somente a diretoria pode alterar o acesso.' using errcode = '42501';
  end if;
  if p_target_id is null or p_new_role is null or p_new_role not in ('colaborador', 'supervisor', 'diretor') then
    raise exception 'Pessoa ou nível de acesso inválido.' using errcode = '22023';
  end if;

  if p_is_preregistration then
    select pr.requested_role into old_role
    from public.banco1_collaborator_preregistrations pr
    where pr.id = p_target_id and pr.status = 'PENDING'
    for update;
    if not found then raise exception 'Pré-cadastro pendente não encontrado.' using errcode = 'P0002'; end if;
  else
    select a.role into old_role
    from public.profile_module_access a
    join public.profiles p on p.id = a.profile_id
    where a.profile_id = p_target_id and a.module = 'BANCO_1' and a.active and p.active
    for update of a;
    if not found then raise exception 'Perfil ativo com acesso ao BANCO_1 não encontrado.' using errcode = 'P0002'; end if;
  end if;

  affected := public.banco1_preview_person_access_change(p_target_id, p_is_preregistration, p_new_role);
  old_role := affected->>'previous_role';
  if old_role = p_new_role then
    return jsonb_build_object('changed', false, 'previous_role', old_role, 'new_role', p_new_role, 'teams', affected->'teams');
  end if;

  if p_is_preregistration then
    update public.banco1_collaborator_preregistrations
    set requested_role = p_new_role, updated_at = now()
    where id = p_target_id and status = 'PENDING';
    if not found then raise exception 'Pré-cadastro pendente não encontrado.' using errcode = 'P0002'; end if;
    insert into public.banco1_person_access_change_history
      (actor_profile_id, target_preregistration_id, previous_role, new_role, affected_teams)
    values (caller_id, p_target_id, old_role, p_new_role, coalesce(affected->'teams', '[]'::jsonb));
  else
    if p_target_id = caller_id and old_role = 'diretor' and p_new_role <> 'diretor' then
      raise exception 'Você não pode remover seu próprio acesso de diretoria.' using errcode = '42501';
    end if;
    insert into public.profile_module_access (profile_id, module, role, active, granted_at, granted_by)
    values (p_target_id, 'BANCO_1', p_new_role, true, now(), caller_id::text)
    on conflict (profile_id, module) do update
      set role = excluded.role, active = true, granted_at = now(), granted_by = caller_id::text;
    insert into public.banco1_person_access_change_history
      (actor_profile_id, target_profile_id, previous_role, new_role, affected_teams)
    values (caller_id, p_target_id, old_role, p_new_role, coalesce(affected->'teams', '[]'::jsonb));
  end if;

  return jsonb_build_object('changed', true, 'previous_role', old_role, 'new_role', p_new_role, 'teams', affected->'teams');
end;
$function$;

revoke all on function public.banco1_preview_person_access_change(uuid, boolean, text) from public, anon;
revoke all on function public.banco1_update_person_access(uuid, boolean, text) from public, anon;
grant execute on function public.banco1_preview_person_access_change(uuid, boolean, text) to authenticated;
grant execute on function public.banco1_update_person_access(uuid, boolean, text) to authenticated;

commit;
notify pgrst, 'reload schema';
