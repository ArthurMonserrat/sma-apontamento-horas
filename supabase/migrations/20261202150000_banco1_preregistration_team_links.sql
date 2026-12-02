begin;

-- Banco 1: mantém a equipe escolhida pela diretoria no pré-cadastro.
-- Esta migration é necessária para a tela Equipes conseguir incluir pessoas
-- que ainda não fizeram o primeiro login sem criar registros em auth.users.

do $$
begin
  if to_regprocedure('public.banco1_upsert_preregistration_v2(uuid,text,text,text,text,jsonb)') is null then
    raise exception 'Aplique antes a migration de pré-cadastro por departamentos.';
  end if;
  if to_regprocedure('public.banco1_save_team(uuid,text,uuid,uuid[],uuid[])') is null then
    raise exception 'Aplique antes a migration de supervisores adicionais.';
  end if;
end;
$$;

create or replace function public.banco1_upsert_preregistration_v3(
  p_id uuid,
  p_email text,
  p_full_name text,
  p_job_title text,
  p_requested_role text,
  p_departments jsonb,
  p_team_id uuid default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  result_id uuid;
  first_department uuid;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar pré-cadastros.' using errcode = '42501';
  end if;

  select (value ->> 'department_id')::uuid
    into first_department
  from jsonb_array_elements(coalesce(p_departments, '[]'::jsonb)) as item(value)
  where jsonb_typeof(item.value) = 'object' and item.value ? 'department_id'
  limit 1;

  if p_team_id is not null and not exists (
    select 1
    from public.banco1_department_teams as dt
    where dt.team_id = p_team_id and dt.department_id = first_department
  ) then
    raise exception 'A equipe não pertence ao departamento informado.' using errcode = '23514';
  end if;

  result_id := public.banco1_upsert_preregistration_v2(
    p_id, p_email, p_full_name, p_job_title, p_requested_role, p_departments
  );

  update public.banco1_collaborator_preregistrations
  set team_id = p_team_id, updated_at = now()
  where id = result_id;

  return result_id;
end;
$$;

revoke all privileges on function public.banco1_upsert_preregistration_v3(uuid,text,text,text,text,jsonb,uuid) from public, anon;
grant execute on function public.banco1_upsert_preregistration_v3(uuid,text,text,text,text,jsonb,uuid) to authenticated;

create or replace function public.banco1_save_team_with_preregistrations(
  team_id uuid,
  team_name text,
  supervisor uuid,
  member_ids uuid[] default '{}',
  co_supervisor_ids uuid[] default '{}',
  team_department_id uuid default null,
  preregistration_ids uuid[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  target_id uuid;
  preregistration_id uuid;
  registration public.banco1_collaborator_preregistrations%rowtype;
begin
  if auth.uid() is null or private.module_role('BANCO_1') <> 'diretor' then
    raise exception 'Somente a diretoria pode gerenciar supervisões.' using errcode = '42501';
  end if;

  target_id := public.banco1_save_team(team_id, team_name, supervisor, member_ids, co_supervisor_ids);

  if team_department_id is not null then
    perform public.banco1_link_team_department(target_id, team_department_id);
  end if;

  foreach preregistration_id in array coalesce(preregistration_ids, '{}') loop
    select * into registration
    from public.banco1_collaborator_preregistrations
    where id = preregistration_id and status = 'PENDING';

    if not found then
      raise exception 'Pré-cadastro pendente não encontrado.' using errcode = 'P0002';
    end if;

    if team_department_id is not null and not exists (
      select 1
      from public.banco1_preregistration_department_links as link
      where link.preregistration_id = registration.id
        and link.department_id = team_department_id
        and link.active
        and link.effective_to is null
    ) then
      raise exception 'O pré-cadastro não pertence ao departamento da equipe.' using errcode = '23514';
    end if;

    update public.banco1_collaborator_preregistrations
    set team_id = target_id, updated_at = now()
    where id = registration.id;
  end loop;

  return target_id;
end;
$$;

revoke all privileges on function public.banco1_save_team_with_preregistrations(uuid,text,uuid,uuid[],uuid[],uuid,uuid[]) from public, anon;
grant execute on function public.banco1_save_team_with_preregistrations(uuid,text,uuid,uuid[],uuid[],uuid,uuid[]) to authenticated;

comment on function public.banco1_upsert_preregistration_v3(uuid,text,text,text,text,jsonb,uuid) is
  'Diretoria: grava pré-cadastro por departamentos e equipe, sem criar auth.users.';
comment on function public.banco1_save_team_with_preregistrations(uuid,text,uuid,uuid[],uuid[],uuid,uuid[]) is
  'Diretoria: cria/edita equipe e associa pré-cadastros pendentes atomicamente.';

commit;

notify pgrst, 'reload schema';
