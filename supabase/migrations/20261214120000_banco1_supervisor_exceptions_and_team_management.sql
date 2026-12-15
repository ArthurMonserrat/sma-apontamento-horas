begin;

alter table public.workloads add column if not exists exception_type text not null default 'FIXED';
alter table public.workloads add column if not exists created_by uuid references public.profiles(id) on delete restrict;
alter table public.workloads add column if not exists ended_by uuid references public.profiles(id) on delete restrict;
alter table public.workloads add column if not exists ended_at timestamptz;
alter table public.workloads add column if not exists cancelled_by uuid references public.profiles(id) on delete restrict;
alter table public.workloads add column if not exists cancelled_at timestamptz;

do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='public.workloads'::regclass and conname='workloads_exception_type_check') then
    alter table public.workloads add constraint workloads_exception_type_check check (exception_type in ('FIXED','PERIOD'));
  end if;
end $$;

create or replace function private.banco1_workloads_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.valid_to is not null and new.valid_to < new.valid_from then
    raise exception 'A data final da carga não pode ser anterior à vigência.' using errcode = '22023';
  end if;
  if exists (
    select 1
    from public.workloads other
    where other.id <> new.id
      and other.profile_id = new.profile_id
      and coalesce(other.exception_type, 'FIXED') = coalesce(new.exception_type, 'FIXED')
      and daterange(other.valid_from, coalesce(other.valid_to, 'infinity'::date), '[]')
          && daterange(new.valid_from, coalesce(new.valid_to, 'infinity'::date), '[]')
  ) then
    raise exception 'As vigências de exceções do mesmo tipo não podem se sobrepor.' using errcode = '23P01';
  end if;
  if coalesce(new.saturday_minutes_target, 0) <> 0 or coalesce(new.sunday_minutes_target, 0) <> 0 then
    raise exception 'Sábado e domingo devem permanecer com jornada prevista zero.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all privileges on function private.banco1_workloads_guard() from public, anon, authenticated;

create index if not exists workloads_profile_exception_range_idx
  on public.workloads(profile_id, exception_type, valid_from, valid_to) where cancelled_at is null;
revoke insert, update, delete on table public.workloads from public, anon, authenticated;
grant select on table public.workloads to authenticated;

create table if not exists public.banco1_supervisor_team_change_history (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams(id) on delete restrict,
  actor_profile_id uuid not null references public.profiles(id) on delete restrict,
  profile_id uuid references public.profiles(id) on delete restrict,
  preregistration_id uuid references public.banco1_collaborator_preregistrations(id) on delete restrict,
  action text not null check (action in ('MEMBER_ADDED', 'MEMBER_MOVED', 'MEMBER_REMOVED', 'PREREGISTERED', 'PREREGISTRATION_REMOVED')),
  created_at timestamptz not null default now(),
  constraint banco1_supervisor_team_change_target check (profile_id is not null or preregistration_id is not null)
);

create index if not exists banco1_supervisor_team_change_history_team_idx
  on public.banco1_supervisor_team_change_history(team_id, created_at desc);
alter table public.banco1_supervisor_team_change_history enable row level security;
revoke all privileges on table public.banco1_supervisor_team_change_history from public, anon, authenticated;
grant select on table public.banco1_supervisor_team_change_history to authenticated;
drop policy if exists banco1_supervisor_team_change_history_read_scope on public.banco1_supervisor_team_change_history;
create policy banco1_supervisor_team_change_history_read_scope
on public.banco1_supervisor_team_change_history for select to authenticated
using (
  private.module_role('BANCO_1') = 'diretor'
  or (private.module_role('BANCO_1') = 'supervisor' and private.is_team_supervisor(team_id))
);

create or replace function private.banco1_effective_workload(target_profile_id uuid, target_date date)
returns table (
  workload_defined boolean,
  workload_source text,
  job_title text,
  effective_from date,
  expected_minutes integer
)
language sql stable security definer set search_path = ''
as $$
  with supervisor_exception as (
    select e.* from public.workloads e
    where e.profile_id = target_profile_id and e.cancelled_at is null
      and target_date >= e.valid_from and (e.valid_to is null or target_date <= e.valid_to)
    order by case e.exception_type when 'PERIOD' then 0 else 1 end, e.valid_from desc, e.created_at desc
    limit 1
  ),
  role_version as (
    select h.* from public.banco1_job_title_history h
    where h.profile_id = target_profile_id and target_date >= h.effective_from
      and (h.effective_to is null or target_date <= h.effective_to)
      and not exists (select 1 from supervisor_exception)
    order by h.effective_from desc limit 1
  )
  select true, 'SUPERVISOR_EXCEPTION'::text, null::text, e.valid_from,
    case extract(isodow from target_date)
      when 1 then coalesce(e.monday_minutes_target,e.daily_minutes_target)
      when 2 then coalesce(e.tuesday_minutes_target,e.daily_minutes_target)
      when 3 then coalesce(e.wednesday_minutes_target,e.daily_minutes_target)
      when 4 then coalesce(e.thursday_minutes_target,e.daily_minutes_target)
      when 5 then coalesce(e.friday_minutes_target,e.daily_minutes_target) else 0 end::integer
  from supervisor_exception e
  union all
  select private.banco1_job_title_minutes(r.job_title) is not null, 'JOB_TITLE'::text, r.job_title,
    r.effective_from, case extract(isodow from target_date)
      when 1 then private.banco1_job_title_minutes(r.job_title)
      when 2 then private.banco1_job_title_minutes(r.job_title)
      when 3 then private.banco1_job_title_minutes(r.job_title)
      when 4 then private.banco1_job_title_minutes(r.job_title)
      when 5 then private.banco1_job_title_minutes(r.job_title) else 0 end::integer
  from role_version r
  limit 1;
$$;
revoke all privileges on function private.banco1_effective_workload(uuid, date) from public, anon, authenticated;

create or replace function public.banco1_get_effective_workload(p_profile_id uuid,p_reference_date date)
returns table(workload_defined boolean,workload_source text,job_title text,effective_from date,
  monday_minutes integer,tuesday_minutes integer,wednesday_minutes integer,thursday_minutes integer,friday_minutes integer)
language plpgsql stable security definer set search_path = ''
as $$
declare caller_role text:=private.module_role('BANCO_1'); monday date;
begin
  if auth.uid() is null or p_reference_date is null or not (
    auth.uid()=p_profile_id or caller_role='diretor'
    or (caller_role='supervisor' and private.supervises(p_profile_id,'BANCO_1'))
  ) then raise exception 'Você não tem permissão para consultar a carga deste colaborador.' using errcode='42501'; end if;
  monday:=p_reference_date-(extract(isodow from p_reference_date)::integer-1);
  return query
    select coalesce(d.workload_defined,false),d.workload_source,d.job_title,d.effective_from,
      coalesce(mon.expected_minutes,0),coalesce(tue.expected_minutes,0),coalesce(wed.expected_minutes,0),
      coalesce(thu.expected_minutes,0),coalesce(fri.expected_minutes,0)
    from (select * from private.banco1_effective_workload(p_profile_id,p_reference_date) limit 1) d
    left join lateral (select x.expected_minutes from private.banco1_effective_workload(p_profile_id,monday) x limit 1) mon on true
    left join lateral (select x.expected_minutes from private.banco1_effective_workload(p_profile_id,monday+1) x limit 1) tue on true
    left join lateral (select x.expected_minutes from private.banco1_effective_workload(p_profile_id,monday+2) x limit 1) wed on true
    left join lateral (select x.expected_minutes from private.banco1_effective_workload(p_profile_id,monday+3) x limit 1) thu on true
    left join lateral (select x.expected_minutes from private.banco1_effective_workload(p_profile_id,monday+4) x limit 1) fri on true;
end;
$$;
revoke all privileges on function public.banco1_get_effective_workload(uuid,date) from public, anon;
grant execute on function public.banco1_get_effective_workload(uuid,date) to authenticated;

create or replace function public.banco1_list_workload_exceptions(p_profile_id uuid)
returns table (
  id uuid, profile_id uuid, exception_type text, valid_from date, valid_to date,
  monday_minutes_target integer, tuesday_minutes_target integer, wednesday_minutes_target integer,
  thursday_minutes_target integer, friday_minutes_target integer, created_by uuid, created_at timestamptz,
  ended_by uuid, ended_at timestamptz, cancelled_by uuid, cancelled_at timestamptz
)
language plpgsql stable security definer set search_path = ''
as $$
declare caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null or not (
    auth.uid() = p_profile_id or caller_role = 'diretor'
    or (caller_role = 'supervisor' and private.supervises(p_profile_id, 'BANCO_1'))
  ) then raise exception 'Você não tem permissão para consultar as exceções deste colaborador.' using errcode = '42501'; end if;
  return query select e.id,e.profile_id,e.exception_type,e.valid_from,e.valid_to,
    e.monday_minutes_target,e.tuesday_minutes_target,e.wednesday_minutes_target,e.thursday_minutes_target,e.friday_minutes_target,
    e.created_by,e.created_at,e.ended_by,e.ended_at,e.cancelled_by,e.cancelled_at
  from public.workloads e where e.profile_id=p_profile_id order by e.valid_from desc,e.created_at desc;
end;
$$;
revoke all privileges on function public.banco1_list_workload_exceptions(uuid) from public, anon;
grant execute on function public.banco1_list_workload_exceptions(uuid) to authenticated;

create or replace function public.banco1_save_workload_exception(
  p_profile_id uuid, p_exception_type text, p_valid_from date, p_valid_to date,
  p_monday_minutes integer, p_tuesday_minutes integer, p_wednesday_minutes integer,
  p_thursday_minutes integer, p_friday_minutes integer
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare caller_role text := private.module_role('BANCO_1'); created_id uuid;
begin
  if auth.uid() is null or not (
    caller_role='diretor' or (caller_role='supervisor' and private.supervises(p_profile_id,'BANCO_1'))
  ) then raise exception 'Você não pode alterar a carga deste colaborador.' using errcode='42501'; end if;
  if p_exception_type is null or p_exception_type not in ('FIXED','PERIOD') or p_valid_from is null
    or (p_exception_type='FIXED' and p_valid_to is not null)
    or (p_exception_type='PERIOD' and (p_valid_to is null or p_valid_to<p_valid_from))
    or p_monday_minutes is null or p_monday_minutes not between 0 and 1440
    or p_tuesday_minutes is null or p_tuesday_minutes not between 0 and 1440
    or p_wednesday_minutes is null or p_wednesday_minutes not between 0 and 1440
    or p_thursday_minutes is null or p_thursday_minutes not between 0 and 1440
    or p_friday_minutes is null or p_friday_minutes not between 0 and 1440 then
    raise exception 'Os dados da exceção de carga são inválidos.' using errcode='22023';
  end if;
  if p_monday_minutes+p_tuesday_minutes+p_wednesday_minutes+p_thursday_minutes+p_friday_minutes=0 then
    raise exception 'Informe uma carga positiva em pelo menos um dia útil.' using errcode='22023';
  end if;
  if p_valid_from<private.banco1_today() then
    raise exception 'Uma nova exceção não pode alterar datas passadas.' using errcode='22023';
  end if;
  if not exists(select 1 from public.profiles p where p.id=p_profile_id and p.active) then
    raise exception 'Colaborador ativo não encontrado.' using errcode='P0002';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_profile_id::text || ':' || p_exception_type, 0));
  if p_exception_type='FIXED' then
    if exists(select 1 from public.workloads e
      where e.profile_id=p_profile_id and e.exception_type='FIXED' and e.cancelled_at is null and e.valid_from>=p_valid_from) then
      raise exception 'Já existe uma exceção fixa com vigência nessa data ou depois.' using errcode='23P01';
    end if;
    update public.workloads e set valid_to=p_valid_from-1,ended_by=auth.uid(),ended_at=now()
    where e.profile_id=p_profile_id and e.exception_type='FIXED' and e.cancelled_at is null
      and e.valid_to is null and e.valid_from<p_valid_from;
  end if;
  if exists (
    select 1 from public.workloads e
    where e.profile_id=p_profile_id and e.exception_type=p_exception_type and e.cancelled_at is null
      and daterange(e.valid_from, coalesce(e.valid_to, 'infinity'::date), '[]')
          && daterange(p_valid_from, coalesce(p_valid_to, 'infinity'::date), '[]')
  ) then raise exception 'Já existe uma exceção do mesmo tipo nesse período.' using errcode='23P01'; end if;
  insert into public.workloads(profile_id,daily_minutes_target,valid_from,valid_to,exception_type,
    monday_minutes_target,tuesday_minutes_target,wednesday_minutes_target,thursday_minutes_target,friday_minutes_target,
    saturday_minutes_target,sunday_minutes_target,created_by)
  values(p_profile_id,greatest(1,round((p_monday_minutes+p_tuesday_minutes+p_wednesday_minutes+p_thursday_minutes+p_friday_minutes)::numeric/5)::integer),
    p_valid_from,p_valid_to,p_exception_type,p_monday_minutes,p_tuesday_minutes,p_wednesday_minutes,p_thursday_minutes,p_friday_minutes,0,0,auth.uid()) returning id into created_id;
  return created_id;
end;
$$;
revoke all privileges on function public.banco1_save_workload_exception(uuid,text,date,date,integer,integer,integer,integer,integer) from public, anon;
grant execute on function public.banco1_save_workload_exception(uuid,text,date,date,integer,integer,integer,integer,integer) to authenticated;

create or replace function public.banco1_close_workload_exception(p_exception_id uuid,p_valid_to date)
returns void language plpgsql security definer set search_path = ''
as $$
declare target public.workloads%rowtype; caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null then raise exception 'Autenticação obrigatória.' using errcode='42501'; end if;
  select * into target from public.workloads e where e.id=p_exception_id for update;
  if not found then raise exception 'Exceção não encontrada.' using errcode='P0002'; end if;
  if not (caller_role='diretor' or (caller_role='supervisor' and private.supervises(target.profile_id,'BANCO_1'))) then
    raise exception 'Você não pode encerrar esta exceção.' using errcode='42501'; end if;
  if target.exception_type<>'FIXED' or target.valid_to is not null or target.cancelled_at is not null
    or p_valid_to is null or p_valid_to<greatest(target.valid_from,private.banco1_today()) then
    raise exception 'A exceção fixa não pode ser encerrada nessa data.' using errcode='22023'; end if;
  update public.workloads set valid_to=p_valid_to,ended_by=auth.uid(),ended_at=now() where id=p_exception_id;
end;
$$;
revoke all privileges on function public.banco1_close_workload_exception(uuid,date) from public, anon;
grant execute on function public.banco1_close_workload_exception(uuid,date) to authenticated;

create or replace function public.banco1_remove_workload_exception(p_exception_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare target public.workloads%rowtype; caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null then raise exception 'Autenticação obrigatória.' using errcode='42501'; end if;
  select * into target from public.workloads e where e.id=p_exception_id for update;
  if not found then raise exception 'Exceção não encontrada.' using errcode='P0002'; end if;
  if not (caller_role='diretor' or (caller_role='supervisor' and private.supervises(target.profile_id,'BANCO_1'))) then
    raise exception 'Você não pode remover esta exceção.' using errcode='42501'; end if;
  if target.valid_from<=private.banco1_today() or target.cancelled_at is not null then
    raise exception 'Só é possível remover uma exceção futura.' using errcode='22023'; end if;
  update public.workloads set cancelled_by=auth.uid(),cancelled_at=now() where id=p_exception_id;
end;
$$;
revoke all privileges on function public.banco1_remove_workload_exception(uuid) from public, anon;
grant execute on function public.banco1_remove_workload_exception(uuid) to authenticated;

create or replace function public.banco1_supervisor_team_candidates(p_team_id uuid)
returns table(profile_id uuid,preregistration_id uuid,full_name text,email text,job_title text,
  is_preregistered boolean,assigned_team_id uuid,department_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
declare caller_role text := private.module_role('BANCO_1'); target_department uuid;
begin
  if auth.uid() is null or not (
    caller_role='diretor' or (caller_role='supervisor' and private.is_team_supervisor(p_team_id))
  ) then raise exception 'Você não tem permissão para consultar esta equipe.' using errcode='42501'; end if;
  select dt.department_id into target_department from public.teams t
  join public.banco1_department_teams dt on dt.team_id=t.id
  where t.id=p_team_id and t.module='BANCO_1' and t.active;
  if target_department is null then raise exception 'Equipe ou departamento ativo não encontrado.' using errcode='P0002'; end if;
  return query
  select distinct p.id,null::uuid,p.full_name,p.email,p.job_title,false,tm.team_id,target_department
  from public.profiles p
  join public.profile_module_access a on a.profile_id=p.id and a.module='BANCO_1' and a.active and a.role='colaborador'
  join public.banco1_profile_departments pd on pd.profile_id=p.id and pd.department_id=target_department and pd.active and pd.effective_to is null
  left join lateral (select m.team_id from public.team_members m join public.teams t on t.id=m.team_id and t.active
    join public.banco1_department_teams dtx on dtx.team_id=t.id and dtx.department_id=target_department
    where m.profile_id=p.id and m.module='BANCO_1' and m.active order by m.joined_at desc limit 1) tm on true
  where p.active
  union all
  select distinct null::uuid,pr.id,pr.full_name,pr.corporate_email,pr.job_title,true,
    coalesce((select r.team_id from public.banco1_preregistration_team_roles r
      join public.banco1_department_teams rdt on rdt.team_id=r.team_id and rdt.department_id=target_department
      where r.preregistration_id=pr.id and r.role='MEMBER' and r.active order by r.updated_at desc limit 1),
      case when exists(select 1 from public.banco1_department_teams pdt where pdt.team_id=pr.team_id and pdt.department_id=target_department) then pr.team_id end),target_department
  from public.banco1_collaborator_preregistrations pr
  join public.banco1_preregistration_department_links dl on dl.preregistration_id=pr.id and dl.department_id=target_department and dl.active and dl.effective_to is null
  where pr.status='PENDING' and pr.requested_role='colaborador'
  order by 3;
end;
$$;
revoke all privileges on function public.banco1_supervisor_team_candidates(uuid) from public, anon;
grant execute on function public.banco1_supervisor_team_candidates(uuid) to authenticated;

create or replace function public.banco1_supervisor_add_team_member(
  p_team_id uuid,p_profile_id uuid,p_preregistration_id uuid,p_confirm_move boolean default false
)
returns void language plpgsql security definer set search_path = ''
as $$
declare caller_role text := private.module_role('BANCO_1'); team_department uuid; member_department uuid; assigned_team uuid; target_name text;
begin
  if auth.uid() is null or not (caller_role='diretor' or (caller_role='supervisor' and private.is_team_supervisor(p_team_id))) then
    raise exception 'Você não pode administrar esta equipe.' using errcode='42501'; end if;
  if num_nonnulls(p_profile_id,p_preregistration_id)<>1 then raise exception 'Escolha uma pessoa ou um pré-cadastro.' using errcode='22023'; end if;
  select dt.department_id into team_department from public.teams t join public.banco1_department_teams dt on dt.team_id=t.id
    where t.id=p_team_id and t.module='BANCO_1' and t.active;
  if team_department is null then raise exception 'Equipe ativa com departamento não encontrada.' using errcode='P0002'; end if;
  if p_profile_id is not null then
    if not exists(select 1 from public.profiles p join public.profile_module_access a on a.profile_id=p.id and a.module='BANCO_1' and a.active and a.role='colaborador' where p.id=p_profile_id and p.active) then
      raise exception 'Colaborador ativo não encontrado.' using errcode='P0002'; end if;
    if not exists(select 1 from public.banco1_profile_departments pd where pd.profile_id=p_profile_id and pd.department_id=team_department and pd.active and pd.effective_to is null) then
      raise exception 'O colaborador não pertence ao departamento desta equipe.' using errcode='23514'; end if;
    select t.team_id into assigned_team from public.team_members t join public.teams tm on tm.id=t.team_id and tm.active
      join public.banco1_department_teams dt on dt.team_id=tm.id and dt.department_id=team_department
      where t.profile_id=p_profile_id and t.module='BANCO_1' and t.active and t.team_id<>p_team_id limit 1;
    if assigned_team is not null and not coalesce(p_confirm_move,false) then raise exception 'MOVER_CONFIRMATION_REQUIRED' using errcode='P0001'; end if;
    perform private.banco1_archive_team_memberships(p_profile_id,null,array[team_department],p_team_id,null,'MOVED_TO_ANOTHER_TEAM');
    update public.team_members m set active=false,left_at=coalesce(m.left_at,now()) from public.banco1_department_teams dt
      where m.profile_id=p_profile_id and m.module='BANCO_1' and m.active and m.team_id<>p_team_id
        and dt.team_id=m.team_id and dt.department_id=team_department;
    insert into public.team_members(team_id,module,profile_id,active,left_at) values(p_team_id,'BANCO_1',p_profile_id,true,null)
      on conflict on constraint team_members_pkey do update set active=true,left_at=null,
        joined_at=case when public.team_members.active then public.team_members.joined_at else now() end;
    insert into public.banco1_supervisor_team_change_history(team_id,actor_profile_id,profile_id,action)
      values(p_team_id,auth.uid(),p_profile_id,case when assigned_team is null then 'MEMBER_ADDED' else 'MEMBER_MOVED' end);
  else
    if not exists(select 1 from public.banco1_collaborator_preregistrations pr
      join public.banco1_preregistration_department_links dl on dl.preregistration_id=pr.id and dl.department_id=team_department and dl.active and dl.effective_to is null
      where pr.id=p_preregistration_id and pr.status='PENDING' and pr.requested_role='colaborador') then
      raise exception 'Pré-cadastro não pertence ao departamento da equipe.' using errcode='23514'; end if;
    if exists(select 1 from public.banco1_preregistration_team_roles r join public.banco1_department_teams rdt on rdt.team_id=r.team_id and rdt.department_id=team_department
      where r.preregistration_id=p_preregistration_id and r.role='MEMBER' and r.active and r.team_id<>p_team_id)
      and not coalesce(p_confirm_move,false) then raise exception 'MOVER_CONFIRMATION_REQUIRED' using errcode='P0001'; end if;
    update public.banco1_preregistration_team_roles r set active=false,updated_at=now()
      from public.banco1_department_teams rdt
      where rdt.team_id=r.team_id and rdt.department_id=team_department
        and r.preregistration_id=p_preregistration_id and r.role='MEMBER' and r.active and r.team_id<>p_team_id;
    insert into public.banco1_preregistration_team_roles(preregistration_id,team_id,role,active,updated_at)
      values(p_preregistration_id,p_team_id,'MEMBER',true,now())
      on conflict(preregistration_id,team_id,role) do update set active=true,updated_at=now();
    update public.banco1_collaborator_preregistrations set team_id=p_team_id,updated_at=now() where id=p_preregistration_id;
    insert into public.banco1_supervisor_team_change_history(team_id,actor_profile_id,preregistration_id,action)
      values(p_team_id,auth.uid(),p_preregistration_id,'MEMBER_ADDED');
  end if;
end;
$$;
revoke all privileges on function public.banco1_supervisor_add_team_member(uuid,uuid,uuid,boolean) from public, anon;
grant execute on function public.banco1_supervisor_add_team_member(uuid,uuid,uuid,boolean) to authenticated;

create or replace function public.banco1_supervisor_create_preregistration(
  p_team_id uuid,p_full_name text,p_corporate_email text,p_job_title text
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare caller_role text := private.module_role('BANCO_1'); team_department uuid; target_prereg uuid;
begin
  if auth.uid() is null or not (caller_role='diretor' or (caller_role='supervisor' and private.is_team_supervisor(p_team_id))) then
    raise exception 'Você não pode pré-cadastrar pessoas para esta equipe.' using errcode='42501'; end if;
  select dt.department_id into team_department from public.teams t join public.banco1_department_teams dt on dt.team_id=t.id
    where t.id=p_team_id and t.module='BANCO_1' and t.active;
  if team_department is null then raise exception 'Equipe ativa com departamento não encontrada.' using errcode='P0002'; end if;
  if length(btrim(coalesce(p_full_name,''))) not between 1 and 160 or length(btrim(coalesce(p_job_title,''))) not between 1 and 80 then
    raise exception 'Nome e cargo são obrigatórios.' using errcode='22023'; end if;
  if lower(btrim(coalesce(p_corporate_email,''))) !~ '^[^[:space:]@]+@sma-eng[.]com[.]br$' then raise exception 'Use um e-mail @sma-eng.com.br.' using errcode='22023'; end if;
  if exists(select 1 from public.profiles p where lower(btrim(p.email))=lower(btrim(p_corporate_email)))
    or exists(select 1 from public.banco1_collaborator_preregistrations pr where lower(btrim(pr.corporate_email))=lower(btrim(p_corporate_email))) then
    raise exception 'Já existe um perfil ou pré-cadastro com este e-mail.' using errcode='23505'; end if;
  insert into public.banco1_collaborator_preregistrations(corporate_email,full_name,job_title,department_id,team_id,status,requested_role)
    values(lower(btrim(p_corporate_email)),btrim(p_full_name),btrim(p_job_title),team_department,p_team_id,'PENDING','colaborador') returning id into target_prereg;
  insert into public.banco1_preregistration_department_links(preregistration_id,department_id,effective_from,active)
    values(target_prereg,team_department,private.banco1_today(),true);
  insert into public.banco1_preregistration_team_roles(preregistration_id,team_id,role,active,updated_at)
    values(target_prereg,p_team_id,'MEMBER',true,now());
  insert into public.banco1_supervisor_team_change_history(team_id,actor_profile_id,preregistration_id,action)
    values(p_team_id,auth.uid(),target_prereg,'PREREGISTERED');
  return target_prereg;
end;
$$;
revoke all privileges on function public.banco1_supervisor_create_preregistration(uuid,text,text,text) from public, anon;
grant execute on function public.banco1_supervisor_create_preregistration(uuid,text,text,text) to authenticated;

create or replace function public.banco1_supervisor_remove_team_member(p_team_id uuid,p_profile_id uuid,p_preregistration_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare caller_role text := private.module_role('BANCO_1'); team_department uuid;
begin
  if auth.uid() is null or not (caller_role='diretor' or (caller_role='supervisor' and private.is_team_supervisor(p_team_id))) then
    raise exception 'Você não pode administrar esta equipe.' using errcode='42501'; end if;
  select dt.department_id into team_department from public.teams t join public.banco1_department_teams dt on dt.team_id=t.id
    where t.id=p_team_id and t.module='BANCO_1' and t.active;
  if team_department is null then raise exception 'Equipe ativa com departamento não encontrada.' using errcode='P0002'; end if;
  if num_nonnulls(p_profile_id,p_preregistration_id)<>1 then raise exception 'Informe um único membro.' using errcode='22023'; end if;
  if p_profile_id is not null then
    if not exists(select 1 from public.team_members m where m.team_id=p_team_id and m.module='BANCO_1' and m.profile_id=p_profile_id and m.active) then
      raise exception 'O colaborador não está ativo nesta equipe.' using errcode='P0002'; end if;
    perform private.banco1_archive_team_memberships(p_profile_id,array[p_team_id],null,null,null,'MEMBER_REMOVED');
    update public.team_members set active=false,left_at=now() where team_id=p_team_id and module='BANCO_1' and profile_id=p_profile_id and active;
    insert into public.banco1_supervisor_team_change_history(team_id,actor_profile_id,profile_id,action)
      values(p_team_id,auth.uid(),p_profile_id,'MEMBER_REMOVED');
  else
    if not exists(select 1 from public.banco1_preregistration_team_roles r join public.banco1_collaborator_preregistrations pr on pr.id=r.preregistration_id
      where r.team_id=p_team_id and r.preregistration_id=p_preregistration_id and r.role='MEMBER' and r.active and pr.status='PENDING') then
      raise exception 'O pré-cadastro não está ativo nesta equipe.' using errcode='P0002'; end if;
    update public.banco1_preregistration_team_roles set active=false,updated_at=now() where team_id=p_team_id and preregistration_id=p_preregistration_id and role='MEMBER' and active;
    update public.banco1_collaborator_preregistrations set team_id=null,updated_at=now() where id=p_preregistration_id and status='PENDING' and team_id=p_team_id;
    insert into public.banco1_supervisor_team_change_history(team_id,actor_profile_id,preregistration_id,action)
      values(p_team_id,auth.uid(),p_preregistration_id,'PREREGISTRATION_REMOVED');
  end if;
end;
$$;
revoke all privileges on function public.banco1_supervisor_remove_team_member(uuid,uuid,uuid) from public, anon;
grant execute on function public.banco1_supervisor_remove_team_member(uuid,uuid,uuid) to authenticated;

create or replace function public.banco1_get_team_balance_days(p_profile_ids uuid[],p_start_date date,p_end_date date)
returns table(collaborator_id uuid,entry_date date,workload_defined boolean,workload_source text,job_title text,effective_from date,
  expected_minutes bigint,worked_minutes bigint,regular_minutes bigint,extra_minutes bigint,missing_minutes bigint,balance_minutes bigint,
  is_future boolean,is_holiday boolean,absence_type text,pending boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare caller_role text:=private.module_role('BANCO_1'); target_id uuid;
begin
  if auth.uid() is null or caller_role is null or p_profile_ids is null or cardinality(p_profile_ids)>300
    or p_start_date is null or p_end_date is null or p_start_date>p_end_date or p_end_date-p_start_date>62
    or exists(select 1 from unnest(p_profile_ids) requested(profile_id) where profile_id is null) then
    raise exception 'Parâmetros do calendário da equipe inválidos.' using errcode='22023'; end if;
  foreach target_id in array p_profile_ids loop
    if not (target_id=auth.uid() or caller_role='diretor' or (caller_role='supervisor' and private.supervises(target_id,'BANCO_1'))) then
      raise exception 'Você não tem permissão para consultar um ou mais colaboradores.' using errcode='42501'; end if;
  end loop;
  return query select ids.profile_id,d.* from unnest(p_profile_ids) ids(profile_id)
    cross join lateral private.banco1_balance_days(ids.profile_id,p_start_date,p_end_date) d;
end;
$$;
revoke all privileges on function public.banco1_get_team_balance_days(uuid[],date,date) from public, anon;
grant execute on function public.banco1_get_team_balance_days(uuid[],date,date) to authenticated;

notify pgrst, 'reload schema';
commit;
