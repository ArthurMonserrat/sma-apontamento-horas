begin;

do $$
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.banco1_job_title_history') is null
     or to_regclass('public.banco1_collaborator_preregistrations') is null
     or to_regclass('public.banco1_preregistration_team_roles') is null
     or to_regclass('public.banco1_profile_departments') is null
     or to_regclass('public.banco1_preregistration_department_links') is null
     or to_regclass('public.banco1_time_entries') is null
     or to_regclass('public.banco1_time_off_requests') is null
     or to_regclass('public.banco1_holidays') is null
     or to_regclass('public.workloads') is null then
    raise exception 'As tabelas necessárias para o calendário e as cargas não estão disponíveis.';
  end if;
  if to_regprocedure('private.module_role(text)') is null
     or to_regprocedure('private.supervises(uuid,text)') is null
     or to_regprocedure('private.banco1_first_valid_entry_date(uuid)') is null
     or to_regprocedure('private.banco1_job_title_minutes(text)') is null
     or to_regprocedure('private.banco1_activity_type(text)') is null
     or to_regprocedure('private.banco1_today()') is null then
    raise exception 'As funções de identidade, saldo e carga não estão disponíveis.';
  end if;
end;
$$;

-- Antes do primeiro histórico, derive o cargo da data de pré-cadastro ou de criação do perfil.
-- Histórico explícito continua prevalecendo e exceções de carga continuam prioritárias.
create or replace function private.banco1_effective_workload(target_profile_id uuid, target_date date)
returns table(workload_defined boolean, workload_source text, job_title text, effective_from date, expected_minutes integer)
language sql
stable
security definer
set search_path = ''
as $$
  with supervisor_exception as (
    select e.* from public.workloads e
    where e.profile_id = target_profile_id and e.cancelled_at is null
      and target_date >= e.valid_from and (e.valid_to is null or target_date <= e.valid_to)
    order by case e.exception_type when 'PERIOD' then 0 else 1 end, e.valid_from desc, e.created_at desc
    limit 1
  ),
  role_version as (
    select h.job_title, h.effective_from
    from public.banco1_job_title_history h
    where h.profile_id = target_profile_id and target_date >= h.effective_from
      and (h.effective_to is null or target_date <= h.effective_to)
      and not exists (select 1 from supervisor_exception)
    order by h.effective_from desc limit 1
  ),
  profile_fallback as (
    select p.job_title,
           coalesce(pr.registered_from, (p.created_at at time zone 'America/Sao_Paulo')::date) as effective_from
    from public.profiles p
    left join lateral (
      select min((r.created_at at time zone 'America/Sao_Paulo')::date) as registered_from
      from public.banco1_collaborator_preregistrations r
      where r.applied_profile_id = p.id and r.status = 'APPLIED'
    ) pr on true
    where p.id = target_profile_id
      and target_date >= coalesce(pr.registered_from, (p.created_at at time zone 'America/Sao_Paulo')::date)
      and not exists (select 1 from supervisor_exception)
      and not exists (select 1 from role_version)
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
  union all
  select true, 'JOB_TITLE'::text, f.job_title, f.effective_from,
    case when extract(isodow from target_date) between 1 and 5
      then private.banco1_job_title_minutes(f.job_title) else 0 end::integer
  from profile_fallback f
  limit 1;
$$;
revoke all privileges on function private.banco1_effective_workload(uuid,date) from public, anon, authenticated;

-- Os wrappers precisam ser recriados para acrescentar o indicador que distingue
-- os dias neutros anteriores ao saldo dos dias sem apontamento após o início.
drop function if exists public.banco1_get_balance_summary(uuid,date,date,date[]);
drop function if exists public.banco1_get_balance_summary(uuid,date,date);
drop function if exists public.banco1_get_balance_days(uuid,date,date);
drop function if exists public.banco1_get_team_balance_days(uuid[],date,date);
drop function if exists public.banco1_get_preregistered_calendar_days(uuid[],date,date);
drop function if exists public.banco1_get_calendar_preregistered_collaborators();
drop function if exists private.banco1_balance_days(uuid,date,date);

create function private.banco1_balance_days(target_profile_id uuid, start_date date, end_date date)
returns table(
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
  pending boolean,
  balance_started boolean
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
    from days d
    left join lateral private.banco1_effective_workload(target_profile_id, d.entry_date) w on true
  ),
  request_absences as (
    select s.entry_date, a.absence_type
    from schedules s
    left join lateral (
      select r.absence_type
      from public.banco1_time_off_requests r
      where r.collaborator_id = target_profile_id and r.status = 'APPROVED'
        and r.start_date <= s.entry_date and r.end_date >= s.entry_date
      order by r.start_date, r.created_at limit 1
    ) a on true
  ),
  entries as (
    select e.entry_date,
      sum(case when private.banco1_activity_type(e.activity_id) in ('AUSENCIA_JUSTIFICADA','FOLGA_DESCONTADA') then 0 else e.duration_minutes end)::bigint as worked_minutes,
      bool_or(private.banco1_activity_type(e.activity_id) = 'AUSENCIA_JUSTIFICADA') as justified_activity,
      bool_or(private.banco1_activity_type(e.activity_id) = 'FOLGA_DESCONTADA') as deducted_activity
    from public.banco1_time_entries e
    where e.collaborator_id = target_profile_id and e.entry_date between start_date and end_date
      and e.status not in ('CANCELLED','REJECTED')
    group by e.entry_date
  ),
  raw as (
    select s.entry_date, coalesce(s.workload_defined,false) as workload_defined,
      s.workload_source, s.job_title, s.effective_from,
      (bs.first_valid_entry_date is not null and s.entry_date >= bs.first_valid_entry_date) as balance_started,
      exists(select 1 from public.banco1_holidays h where h.active and h.holiday_date=s.entry_date) as is_holiday,
      coalesce(ra.absence_type, case when e.justified_activity then 'AUSENCIA_JUSTIFICADA'
        when e.deducted_activity then 'FOLGA_DESCONTADA' end) as absence_type,
      (s.entry_date > private.banco1_today()) as is_future,
      case
        when exists(select 1 from public.banco1_holidays h where h.active and h.holiday_date=s.entry_date) then 0
        when e.justified_activity then 0
        when ra.absence_type='FOLGA_DESCONTADA' then s.scheduled_minutes
        when ra.absence_type is not null then 0
        when extract(isodow from s.entry_date)>5 then 0
        when coalesce(s.workload_defined,false) then s.scheduled_minutes
        else 0
      end::bigint as expected_minutes,
      case when s.entry_date > private.banco1_today() then 0 else coalesce(e.worked_minutes,0) end::bigint as worked_minutes
    from schedules s cross join balance_start bs
    left join request_absences ra on ra.entry_date=s.entry_date
    left join entries e on e.entry_date=s.entry_date
  )
  select r.entry_date, r.workload_defined, r.workload_source, r.job_title, r.effective_from,
    r.expected_minutes, r.worked_minutes,
    case when r.balance_started then least(r.worked_minutes,r.expected_minutes) else 0 end::bigint,
    case when r.balance_started then greatest(r.worked_minutes-r.expected_minutes,0) else 0 end::bigint,
    case when r.balance_started then greatest(r.expected_minutes-r.worked_minutes,0) else 0 end::bigint,
    case when r.balance_started and not r.is_future then r.worked_minutes-r.expected_minutes else 0 end::bigint,
    r.is_future, r.is_holiday, r.absence_type,
    (r.entry_date < private.banco1_today() and r.balance_started and r.workload_defined
      and r.expected_minutes>0 and r.worked_minutes=0 and not r.is_holiday and r.absence_type is null),
    r.balance_started
  from raw r order by r.entry_date;
$$;
revoke all privileges on function private.banco1_balance_days(uuid,date,date) from public, anon, authenticated;

create function public.banco1_get_balance_days(p_profile_id uuid,p_start_date date,p_end_date date)
returns table(entry_date date,workload_defined boolean,workload_source text,job_title text,effective_from date,
  expected_minutes bigint,worked_minutes bigint,regular_minutes bigint,extra_minutes bigint,missing_minutes bigint,
  balance_minutes bigint,is_future boolean,is_holiday boolean,absence_type text,pending boolean,balance_started boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare caller_role text:=private.module_role('BANCO_1');
begin
  if auth.uid() is null or not(auth.uid()=p_profile_id or caller_role='diretor'
    or (caller_role='supervisor' and private.supervises(p_profile_id,'BANCO_1'))) then
    raise exception 'Você não tem permissão para consultar este saldo.' using errcode='42501';
  end if;
  if p_start_date is null or p_end_date is null or p_start_date>p_end_date then
    raise exception 'O intervalo do saldo é inválido.' using errcode='22023';
  end if;
  return query select * from private.banco1_balance_days(p_profile_id,p_start_date,p_end_date);
end;
$$;
revoke all privileges on function public.banco1_get_balance_days(uuid,date,date) from public,anon;
grant execute on function public.banco1_get_balance_days(uuid,date,date) to authenticated;

create function public.banco1_get_balance_summary(p_profile_id uuid,p_start_date date,p_end_date date)
returns table(has_workload boolean,first_effective_date date,expected_minutes bigint,worked_minutes bigint,
  regular_minutes bigint,extra_minutes bigint,missing_minutes bigint,balance_minutes bigint,pending_days bigint)
language plpgsql stable security definer set search_path = ''
as $$
declare caller_role text:=private.module_role('BANCO_1');
begin
  if auth.uid() is null or not(auth.uid()=p_profile_id or caller_role='diretor'
    or (caller_role='supervisor' and private.supervises(p_profile_id,'BANCO_1'))) then
    raise exception 'Você não tem permissão para consultar este saldo.' using errcode='42501';
  end if;
  if p_start_date is null or p_end_date is null or p_start_date>p_end_date then
    raise exception 'O intervalo do saldo é inválido.' using errcode='22023';
  end if;
  return query
    with first_effective as (
      select private.banco1_first_valid_entry_date(p_profile_id) as first_effective_date
    ),
    bounds as (
      select f.first_effective_date,
        case when f.first_effective_date is null then p_start_date
          else greatest(p_start_date,f.first_effective_date) end as calculation_start,
        case when f.first_effective_date is null then p_start_date-1
          else least(p_end_date,private.banco1_today()-1) end as calculation_end,
        exists(
          select 1 from public.profiles p
          left join lateral (
            select min((r.created_at at time zone 'America/Sao_Paulo')::date) as registered_from
            from public.banco1_collaborator_preregistrations r
            where r.applied_profile_id=p.id and r.status='APPLIED'
          ) registration on true
          where p.id=p_profile_id
            and p_end_date>=coalesce(registration.registered_from,(p.created_at at time zone 'America/Sao_Paulo')::date)
            and p_start_date<=p_end_date
        ) as has_workload
      from first_effective f
    ),
    days as (
      select d.* from bounds b
      cross join lateral private.banco1_balance_days(p_profile_id,b.calculation_start,b.calculation_end) d
    )
    select b.has_workload,b.first_effective_date,
      coalesce(sum(d.expected_minutes) filter(where d.workload_defined and d.entry_date<private.banco1_today()
        and b.first_effective_date is not null and d.entry_date>=b.first_effective_date),0)::bigint,
      coalesce(sum(d.worked_minutes) filter(where d.workload_defined and d.entry_date<private.banco1_today()
        and b.first_effective_date is not null and d.entry_date>=b.first_effective_date),0)::bigint,
      coalesce(sum(d.regular_minutes) filter(where d.workload_defined and d.entry_date<private.banco1_today()
        and b.first_effective_date is not null and d.entry_date>=b.first_effective_date),0)::bigint,
      coalesce(sum(d.extra_minutes) filter(where d.workload_defined and d.entry_date<private.banco1_today()
        and b.first_effective_date is not null and d.entry_date>=b.first_effective_date),0)::bigint,
      coalesce(sum(d.missing_minutes) filter(where d.workload_defined and d.entry_date<private.banco1_today()
        and b.first_effective_date is not null and d.entry_date>=b.first_effective_date),0)::bigint,
      coalesce(sum(d.balance_minutes) filter(where d.workload_defined and d.entry_date<private.banco1_today()
        and b.first_effective_date is not null and d.entry_date>=b.first_effective_date),0)::bigint,
      coalesce(count(*) filter(where d.workload_defined and d.pending and b.first_effective_date is not null
        and d.entry_date>=b.first_effective_date),0)::bigint
    from bounds b left join days d on true
    group by b.has_workload,b.first_effective_date;
end;
$$;
revoke all privileges on function public.banco1_get_balance_summary(uuid,date,date) from public,anon;
grant execute on function public.banco1_get_balance_summary(uuid,date,date) to authenticated;

create function public.banco1_get_balance_summary(p_profile_id uuid,p_start_date date,p_end_date date,p_legacy_holiday_dates date[])
returns table(has_workload boolean,first_effective_date date,expected_minutes bigint,worked_minutes bigint,
  regular_minutes bigint,extra_minutes bigint,missing_minutes bigint,balance_minutes bigint,pending_days bigint)
language sql stable security definer set search_path = ''
as $$ select * from public.banco1_get_balance_summary(p_profile_id,p_start_date,p_end_date); $$;
revoke all privileges on function public.banco1_get_balance_summary(uuid,date,date,date[]) from public,anon;
grant execute on function public.banco1_get_balance_summary(uuid,date,date,date[]) to authenticated;

create function public.banco1_get_team_balance_days(p_profile_ids uuid[],p_start_date date,p_end_date date)
returns table(collaborator_id uuid,entry_date date,workload_defined boolean,workload_source text,job_title text,effective_from date,
  expected_minutes bigint,worked_minutes bigint,regular_minutes bigint,extra_minutes bigint,missing_minutes bigint,balance_minutes bigint,
  is_future boolean,is_holiday boolean,absence_type text,pending boolean,balance_started boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare caller_role text:=private.module_role('BANCO_1'); target_id uuid;
begin
  if auth.uid() is null or caller_role is null or p_profile_ids is null or cardinality(p_profile_ids)>300
    or p_start_date is null or p_end_date is null or p_start_date>p_end_date or p_end_date-p_start_date>62
    or exists(select 1 from unnest(p_profile_ids) requested(profile_id) where profile_id is null) then
    raise exception 'Parâmetros do calendário da equipe inválidos.' using errcode='22023';
  end if;
  foreach target_id in array p_profile_ids loop
    if not(target_id=auth.uid() or caller_role='diretor' or (caller_role='supervisor' and private.supervises(target_id,'BANCO_1'))) then
      raise exception 'Você não tem permissão para consultar um ou mais colaboradores.' using errcode='42501';
    end if;
  end loop;
  return query select ids.profile_id,d.* from unnest(p_profile_ids) ids(profile_id)
    cross join lateral private.banco1_balance_days(ids.profile_id,p_start_date,p_end_date) d;
end;
$$;
revoke all privileges on function public.banco1_get_team_balance_days(uuid[],date,date) from public,anon;
grant execute on function public.banco1_get_team_balance_days(uuid[],date,date) to authenticated;

create function public.banco1_get_calendar_preregistered_collaborators()
returns table(id uuid,full_name text,job_title text,department_ids uuid[],department_names text[],team_ids uuid[],created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare caller_role text:=private.module_role('BANCO_1');
begin
  if auth.uid() is null or caller_role is null or caller_role not in ('diretor','supervisor') then
    raise exception 'Você não tem permissão para consultar pessoas pré-cadastradas.' using errcode='42501';
  end if;
  return query
    select r.id,r.full_name,r.job_title,
      coalesce(depts.ids,array[]::uuid[]),coalesce(depts.names,array[]::text[]),
      coalesce(teams.ids,array[]::uuid[]),r.created_at
    from public.banco1_collaborator_preregistrations r
    left join lateral (
      select array_agg(links.department_id order by links.name) as ids,
        array_agg(links.name order by links.name) as names
      from (
        select distinct dep.id as department_id,dep.name
        from public.banco1_preregistration_department_links d
        join public.banco1_departments dep on dep.id=d.department_id and dep.active
        where d.preregistration_id=r.id and d.active and d.effective_to is null
        union
        select dep.id as department_id,dep.name
        from public.banco1_departments dep
        where dep.id=r.department_id and dep.active
          and not exists(select 1 from public.banco1_preregistration_department_links d
            where d.preregistration_id=r.id and d.active and d.effective_to is null)
      ) links
      where caller_role='diretor' or exists(
        select 1 from public.banco1_preregistration_team_roles tr
        join public.teams t on t.id=tr.team_id and t.module='BANCO_1' and t.active
        join public.banco1_department_teams dt on dt.team_id=t.id and dt.department_id=links.department_id
        where tr.preregistration_id=r.id and tr.active and tr.role='MEMBER'
          and (t.supervisor_id=auth.uid() or exists(select 1 from public.team_supervisors ts
            where ts.team_id=t.id and ts.profile_id=auth.uid() and ts.module='BANCO_1' and ts.active))
      )
    ) depts on true
    left join lateral (
      select array_agg(distinct tr.team_id order by tr.team_id) as ids
      from public.banco1_preregistration_team_roles tr
      join public.teams t on t.id=tr.team_id and t.module='BANCO_1' and t.active
      where tr.preregistration_id=r.id and tr.active and tr.role='MEMBER'
        and (caller_role='diretor' or t.supervisor_id=auth.uid() or exists(
          select 1 from public.team_supervisors ts
          where ts.team_id=t.id and ts.profile_id=auth.uid() and ts.module='BANCO_1' and ts.active))
    ) teams on true
    where r.status='PENDING' and r.requested_role='colaborador'
      and (caller_role='diretor' or exists(
        select 1 from public.banco1_preregistration_team_roles tr
        join public.teams t on t.id=tr.team_id and t.module='BANCO_1' and t.active
        where tr.preregistration_id=r.id and tr.active and tr.role='MEMBER'
          and (t.supervisor_id=auth.uid() or exists(select 1 from public.team_supervisors ts
            where ts.team_id=t.id and ts.profile_id=auth.uid() and ts.module='BANCO_1' and ts.active))
      ))
    order by r.full_name;
end;
$$;
revoke all privileges on function public.banco1_get_calendar_preregistered_collaborators() from public,anon;
grant execute on function public.banco1_get_calendar_preregistered_collaborators() to authenticated;

create function public.banco1_get_preregistered_calendar_days(p_preregistration_ids uuid[],p_start_date date,p_end_date date)
returns table(preregistration_id uuid,entry_date date,workload_defined boolean,workload_source text,job_title text,effective_from date,
  expected_minutes bigint,worked_minutes bigint,regular_minutes bigint,extra_minutes bigint,missing_minutes bigint,balance_minutes bigint,
  is_future boolean,is_holiday boolean,absence_type text,pending boolean,balance_started boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare caller_role text:=private.module_role('BANCO_1'); target_id uuid;
begin
  if auth.uid() is null or caller_role is null or caller_role not in ('diretor','supervisor') or p_preregistration_ids is null
    or cardinality(p_preregistration_ids)>300 or p_start_date is null or p_end_date is null
    or p_start_date>p_end_date or p_end_date-p_start_date>62
    or exists(select 1 from unnest(p_preregistration_ids) requested(id) where id is null) then
    raise exception 'Parâmetros do calendário pré-cadastrado inválidos.' using errcode='22023';
  end if;
  foreach target_id in array p_preregistration_ids loop
    if not exists(select 1 from public.banco1_collaborator_preregistrations r where r.id=target_id
      and r.status='PENDING' and r.requested_role='colaborador'
      and (caller_role='diretor' or exists(
        select 1 from public.banco1_preregistration_team_roles tr
        join public.teams t on t.id=tr.team_id and t.module='BANCO_1' and t.active
        where tr.preregistration_id=r.id and tr.active and tr.role='MEMBER'
          and (t.supervisor_id=auth.uid() or exists(select 1 from public.team_supervisors ts
            where ts.team_id=t.id and ts.profile_id=auth.uid() and ts.module='BANCO_1' and ts.active))
      ))) then raise exception 'Você não pode consultar um pré-cadastro fora do seu escopo.' using errcode='42501'; end if;
  end loop;
  return query
    select r.id,d.entry_date,(d.entry_date>= (r.created_at at time zone 'America/Sao_Paulo')::date),
      case when d.entry_date>= (r.created_at at time zone 'America/Sao_Paulo')::date then 'JOB_TITLE'::text else null::text end,
      r.job_title,(r.created_at at time zone 'America/Sao_Paulo')::date,
      case when d.entry_date < (r.created_at at time zone 'America/Sao_Paulo')::date then 0
        when h.holiday_date is not null or extract(isodow from d.entry_date)>5 then 0
        else private.banco1_job_title_minutes(r.job_title) end::bigint,
      0::bigint,0::bigint,0::bigint,0::bigint,0::bigint,
      (d.entry_date>private.banco1_today()),h.holiday_date is not null,null::text,false,false
    from unnest(p_preregistration_ids) requested(id)
    join public.banco1_collaborator_preregistrations r on r.id=requested.id
    cross join lateral (select generated::date as entry_date from generate_series(p_start_date,p_end_date,interval '1 day') generated) d
    left join public.banco1_holidays h on h.active and h.holiday_date=d.entry_date
    order by r.full_name,d.entry_date;
end;
$$;
revoke all privileges on function public.banco1_get_preregistered_calendar_days(uuid[],date,date) from public,anon;
grant execute on function public.banco1_get_preregistered_calendar_days(uuid[],date,date) to authenticated;

notify pgrst, 'reload schema';
commit;
