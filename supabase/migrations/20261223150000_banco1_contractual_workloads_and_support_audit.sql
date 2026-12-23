begin;

-- Preserve the audit row for José while replacing the mistaken real-user attribution.
alter table public.banco1_workload_exception_audit
  add column if not exists actor_kind text not null default 'USER',
  add column if not exists annotation text;
alter table public.banco1_workload_exception_audit alter column actor_profile_id drop not null;
do $$
begin
  if not exists (select 1 from pg_constraint where conrelid='public.banco1_workload_exception_audit'::regclass and conname='banco1_workload_exception_audit_actor_kind_check') then
    alter table public.banco1_workload_exception_audit add constraint banco1_workload_exception_audit_actor_kind_check check (actor_kind in ('USER','SYSTEM','SUPPORT'));
  end if;
end;
$$;
do $$
declare n integer;
begin
  select count(*) into n
  from public.banco1_workload_exception_audit a join public.profiles p on p.id=a.profile_id
  where upper(trim(p.full_name))='JOSE PEDRO RECLA GIESTAS'
    and a.actor_name_snapshot='FERNANDO ALMEIDA LEITE FERNANDES'
    and a.actor_kind='USER' and a.action='CORRECTED'
    and a.retroactive_from=date '2026-12-21'
    and a.after_snapshot->>'type'='FIXED' and a.after_snapshot->>'valid_from'='2026-12-21';
  if n=1 then
    update public.banco1_workload_exception_audit a
    set actor_profile_id=null, actor_kind='SUPPORT', actor_name_snapshot='Suporte técnico (Codex)',
        annotation='correção administrativa executada via suporte técnico, solicitada por Arthur Monserrat'
    from public.profiles p
    where p.id=a.profile_id and upper(trim(p.full_name))='JOSE PEDRO RECLA GIESTAS'
      and a.actor_name_snapshot='FERNANDO ALMEIDA LEITE FERNANDES'
      and a.actor_kind='USER' and a.action='CORRECTED'
      and a.retroactive_from=date '2026-12-21'
      and a.after_snapshot->>'type'='FIXED' and a.after_snapshot->>'valid_from'='2026-12-21';
  elsif n=0 and exists (
    select 1 from public.banco1_workload_exception_audit a join public.profiles p on p.id=a.profile_id
    where upper(trim(p.full_name))='JOSE PEDRO RECLA GIESTAS' and a.actor_kind='SUPPORT'
      and a.actor_name_snapshot='Suporte técnico (Codex)'
      and a.annotation='correção administrativa executada via suporte técnico, solicitada por Arthur Monserrat'
      and a.action='CORRECTED' and a.retroactive_from=date '2026-12-21'
      and a.after_snapshot->>'type'='FIXED' and a.after_snapshot->>'valid_from'='2026-12-21'
  ) then null;
  else raise exception 'Não foi possível identificar unicamente a auditoria da correção do José Pedro.';
  end if;
end;
$$;

create table if not exists public.banco1_contractual_workloads (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles(id) on delete restrict,
  preregistration_id uuid references public.banco1_collaborator_preregistrations(id) on delete restrict,
  valid_from date not null,
  valid_to date,
  monday_minutes integer not null check (monday_minutes between 0 and 1440),
  tuesday_minutes integer not null check (tuesday_minutes between 0 and 1440),
  wednesday_minutes integer not null check (wednesday_minutes between 0 and 1440),
  thursday_minutes integer not null check (thursday_minutes between 0 and 1440),
  friday_minutes integer not null check (friday_minutes between 0 and 1440),
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  superseded_at timestamptz,
  constraint banco1_contractual_workloads_subject_check
    check ((profile_id is not null) <> (preregistration_id is not null)),
  constraint banco1_contractual_workloads_range_check check (valid_to is null or valid_to >= valid_from),
  constraint banco1_contractual_workloads_nonzero_check
    check (monday_minutes+tuesday_minutes+wednesday_minutes+thursday_minutes+friday_minutes > 0)
);
create unique index if not exists banco1_contractual_workloads_profile_start_uidx
  on public.banco1_contractual_workloads(profile_id,valid_from)
  where profile_id is not null and superseded_at is null;
create unique index if not exists banco1_contractual_workloads_prereg_start_uidx
  on public.banco1_contractual_workloads(preregistration_id,valid_from)
  where preregistration_id is not null and superseded_at is null;
create index if not exists banco1_contractual_workloads_profile_range_idx
  on public.banco1_contractual_workloads(profile_id,valid_from desc,valid_to)
  where profile_id is not null and superseded_at is null;
create index if not exists banco1_contractual_workloads_prereg_range_idx
  on public.banco1_contractual_workloads(preregistration_id,valid_from desc,valid_to)
  where preregistration_id is not null and superseded_at is null;
alter table public.banco1_contractual_workloads enable row level security;
revoke all privileges on public.banco1_contractual_workloads from public,anon,authenticated;
grant select on public.banco1_contractual_workloads to authenticated;
drop policy if exists banco1_contractual_workloads_read_scope on public.banco1_contractual_workloads;
create policy banco1_contractual_workloads_read_scope on public.banco1_contractual_workloads
for select to authenticated using (
  profile_id=(select auth.uid()) or private.module_role('BANCO_1')='diretor'
  or (profile_id is not null and private.module_role('BANCO_1')='supervisor' and private.supervises(profile_id,'BANCO_1'))
);

create table if not exists public.banco1_contractual_workload_audit (
  id uuid primary key default gen_random_uuid(),
  contractual_workload_id uuid not null references public.banco1_contractual_workloads(id) on delete restrict,
  profile_id uuid references public.profiles(id) on delete restrict,
  preregistration_id uuid references public.banco1_collaborator_preregistrations(id) on delete restrict,
  actor_profile_id uuid references public.profiles(id) on delete restrict,
  actor_kind text not null default 'USER' check (actor_kind in ('USER','SYSTEM','SUPPORT')),
  actor_name_snapshot text not null,
  annotation text,
  action text not null check (action in ('CREATED','CORRECTED')),
  changed_at timestamptz not null default now(),
  effective_from date not null,
  before_snapshot jsonb,
  after_snapshot jsonb not null,
  constraint banco1_contractual_workload_audit_subject_check
    check ((profile_id is not null) <> (preregistration_id is not null)),
  constraint banco1_contractual_workload_audit_actor_check
    check ((actor_kind='USER' and actor_profile_id is not null) or (actor_kind in ('SYSTEM','SUPPORT') and actor_profile_id is null))
);
create index if not exists banco1_contractual_workload_audit_profile_idx
  on public.banco1_contractual_workload_audit(profile_id,changed_at desc) where profile_id is not null;
create index if not exists banco1_contractual_workload_audit_prereg_idx
  on public.banco1_contractual_workload_audit(preregistration_id,changed_at desc) where preregistration_id is not null;
alter table public.banco1_contractual_workload_audit enable row level security;
revoke all privileges on public.banco1_contractual_workload_audit from public,anon,authenticated;
grant select on public.banco1_contractual_workload_audit to authenticated;
drop policy if exists banco1_contractual_workload_audit_read_scope on public.banco1_contractual_workload_audit;
create policy banco1_contractual_workload_audit_read_scope on public.banco1_contractual_workload_audit
for select to authenticated using (
  profile_id=(select auth.uid()) or private.module_role('BANCO_1')='diretor'
  or (profile_id is not null and private.module_role('BANCO_1')='supervisor' and private.supervises(profile_id,'BANCO_1'))
);

create or replace function private.banco1_system_entry_date(p_profile_id uuid,p_preregistration_id uuid default null)
returns date language sql stable security definer set search_path=''
as $$
  select case when p_preregistration_id is not null then
    (select (r.created_at at time zone 'America/Sao_Paulo')::date from public.banco1_collaborator_preregistrations r where r.id=p_preregistration_id)
  else coalesce(
    (select min((r.created_at at time zone 'America/Sao_Paulo')::date) from public.banco1_collaborator_preregistrations r where r.applied_profile_id=p_profile_id and r.status='APPLIED'),
    (select (p.created_at at time zone 'America/Sao_Paulo')::date from public.profiles p where p.id=p_profile_id))
  end;
$$;
revoke all privileges on function private.banco1_system_entry_date(uuid,uuid) from public,anon,authenticated;

create or replace function private.banco1_effective_workload(target_profile_id uuid,target_date date)
returns table(workload_defined boolean,workload_source text,job_title text,effective_from date,expected_minutes integer)
language sql stable security definer set search_path=''
as $$
  with system_entry as (
    select private.banco1_system_entry_date(target_profile_id,null::uuid) as effective_from
  ), base_role as (
    select case when h.effective_from is not null then h.job_title else p.job_title end as job_title,
      coalesce(h.effective_from,s.effective_from) as effective_from
    from public.profiles p cross join system_entry s
    left join lateral (
      select j.job_title,j.effective_from from public.banco1_job_title_history j
      where j.profile_id=p.id and target_date>=j.effective_from and (j.effective_to is null or target_date<=j.effective_to)
      order by j.effective_from desc limit 1
    ) h on true
    where p.id=target_profile_id and target_date>=s.effective_from
  ), supervisor_exception as (
    select e.* from public.workloads e where e.profile_id=target_profile_id and e.cancelled_at is null
      and target_date>=e.valid_from and (e.valid_to is null or target_date<=e.valid_to)
    order by case e.exception_type when 'PERIOD' then 0 else 1 end,e.valid_from desc,e.created_at desc limit 1
  ), contractual as (
    select c.* from public.banco1_contractual_workloads c where c.superseded_at is null
      and target_date>=c.valid_from and (c.valid_to is null or target_date<=c.valid_to)
      and (c.profile_id=target_profile_id or c.preregistration_id in (
        select r.id from public.banco1_collaborator_preregistrations r where r.applied_profile_id=target_profile_id and r.status='APPLIED'))
    order by c.valid_from desc,c.created_at desc limit 1
  ), candidates as (
    select true workload_defined,'SUPERVISOR_EXCEPTION'::text workload_source,b.job_title,e.valid_from effective_from,
      case extract(isodow from target_date) when 1 then coalesce(e.monday_minutes_target,e.daily_minutes_target)
       when 2 then coalesce(e.tuesday_minutes_target,e.daily_minutes_target) when 3 then coalesce(e.wednesday_minutes_target,e.daily_minutes_target)
       when 4 then coalesce(e.thursday_minutes_target,e.daily_minutes_target) when 5 then coalesce(e.friday_minutes_target,e.daily_minutes_target) else 0 end::integer expected_minutes,1 priority
    from supervisor_exception e cross join base_role b
    union all
    select true,'CONTRACTUAL'::text,b.job_title,c.valid_from,
      case extract(isodow from target_date) when 1 then c.monday_minutes when 2 then c.tuesday_minutes
       when 3 then c.wednesday_minutes when 4 then c.thursday_minutes when 5 then c.friday_minutes else 0 end::integer,2
    from contractual c cross join base_role b
    union all
    select private.banco1_job_title_minutes(b.job_title) is not null,'JOB_TITLE'::text,b.job_title,b.effective_from,
      case when extract(isodow from target_date) between 1 and 5 then private.banco1_job_title_minutes(b.job_title) else 0 end::integer,3
    from base_role b
  )
  select c.workload_defined,c.workload_source,c.job_title,c.effective_from,c.expected_minutes
  from candidates c order by c.priority,c.effective_from desc limit 1;
$$;
revoke all privileges on function private.banco1_effective_workload(uuid,date) from public,anon,authenticated;

create or replace function public.banco1_get_effective_workload(p_profile_id uuid,p_reference_date date)
returns table(workload_defined boolean,workload_source text,job_title text,effective_from date,
  monday_minutes integer,tuesday_minutes integer,wednesday_minutes integer,thursday_minutes integer,friday_minutes integer)
language plpgsql stable security definer set search_path=''
as $$
declare caller_role text:=private.module_role('BANCO_1');
begin
  if auth.uid() is null or p_profile_id is null or p_reference_date is null or not (
    auth.uid()=p_profile_id or caller_role='diretor' or (caller_role='supervisor' and private.supervises(p_profile_id,'BANCO_1'))
  ) then raise exception 'Você não pode consultar a carga deste colaborador.' using errcode='42501'; end if;
  return query
  select w.workload_defined,w.workload_source,w.job_title,w.effective_from,
    (select x.expected_minutes from private.banco1_effective_workload(p_profile_id,week_start.monday) x limit 1),
    (select x.expected_minutes from private.banco1_effective_workload(p_profile_id,week_start.monday+1) x limit 1),
    (select x.expected_minutes from private.banco1_effective_workload(p_profile_id,week_start.monday+2) x limit 1),
    (select x.expected_minutes from private.banco1_effective_workload(p_profile_id,week_start.monday+3) x limit 1),
    (select x.expected_minutes from private.banco1_effective_workload(p_profile_id,week_start.monday+4) x limit 1)
  from private.banco1_effective_workload(p_profile_id,p_reference_date) w
  cross join lateral (select date_trunc('week',p_reference_date::timestamp)::date monday) week_start;
end;
$$;
revoke all privileges on function public.banco1_get_effective_workload(uuid,date) from public,anon;
grant execute on function public.banco1_get_effective_workload(uuid,date) to authenticated;

create or replace function public.banco1_list_workload_exception_audit_details(p_profile_id uuid)
returns table(id uuid,workload_id uuid,actor_name text,actor_kind text,annotation text,action text,changed_at timestamptz,
  retroactive_from date,before_snapshot jsonb,after_snapshot jsonb)
language plpgsql stable security definer set search_path=''
as $$
declare caller_role text:=private.module_role('BANCO_1');
begin
  if auth.uid() is null or not (auth.uid()=p_profile_id or caller_role='diretor'
    or (caller_role='supervisor' and private.supervises(p_profile_id,'BANCO_1'))) then
    raise exception 'Você não pode consultar o histórico das exceções deste colaborador.' using errcode='42501';
  end if;
  return query select a.id,a.workload_id,a.actor_name_snapshot,a.actor_kind,a.annotation,a.action,a.changed_at,
    a.retroactive_from,a.before_snapshot,a.after_snapshot
  from public.banco1_workload_exception_audit a where a.profile_id=p_profile_id order by a.changed_at desc;
end;
$$;
revoke all privileges on function public.banco1_list_workload_exception_audit_details(uuid) from public,anon;
grant execute on function public.banco1_list_workload_exception_audit_details(uuid) to authenticated;

create or replace function public.banco1_get_contractual_workload_context(p_profile_id uuid,p_preregistration_id uuid default null)
returns jsonb language plpgsql stable security definer set search_path=''
as $$
declare
  caller_role text:=private.module_role('BANCO_1');
  system_date date;
  resolved_profile_id uuid;
  target_title text;
  versions jsonb;
  audit_rows jsonb;
  effective_load jsonb;
begin
  if (p_profile_id is null)=(p_preregistration_id is null) then raise exception 'Informe exatamente uma pessoa.' using errcode='22023'; end if;
  if auth.uid() is null then raise exception 'Entre novamente para continuar.' using errcode='42501'; end if;
  if p_preregistration_id is not null then
    if caller_role<>'diretor' then raise exception 'Somente a diretoria pode consultar cargas de pré-cadastros.' using errcode='42501'; end if;
    select (r.created_at at time zone 'America/Sao_Paulo')::date,r.applied_profile_id,r.job_title
      into system_date,resolved_profile_id,target_title from public.banco1_collaborator_preregistrations r where r.id=p_preregistration_id;
    if not found then raise exception 'Pré-cadastro não encontrado.' using errcode='P0002'; end if;
  else
    if not (auth.uid()=p_profile_id or caller_role='diretor'
      or (caller_role='supervisor' and private.supervises(p_profile_id,'BANCO_1'))) then
      raise exception 'Você não pode consultar a carga deste colaborador.' using errcode='42501';
    end if;
    system_date:=private.banco1_system_entry_date(p_profile_id,null::uuid);
    select p.job_title into target_title from public.profiles p where p.id=p_profile_id;
    resolved_profile_id:=p_profile_id;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('id',c.id,'valid_from',c.valid_from,'valid_to',c.valid_to,
    'monday_minutes',c.monday_minutes,'tuesday_minutes',c.tuesday_minutes,'wednesday_minutes',c.wednesday_minutes,
    'thursday_minutes',c.thursday_minutes,'friday_minutes',c.friday_minutes,'created_at',c.created_at,'superseded_at',c.superseded_at)
    order by c.valid_from desc,c.created_at desc),'[]'::jsonb) into versions
  from public.banco1_contractual_workloads c
  where c.profile_id=p_profile_id or c.preregistration_id=p_preregistration_id
    or (p_profile_id is not null and c.preregistration_id in (select r.id from public.banco1_collaborator_preregistrations r
      where r.applied_profile_id=p_profile_id and r.status='APPLIED'));
  select coalesce(jsonb_agg(jsonb_build_object('id',a.id,'effective_from',a.effective_from,'actor_name',a.actor_name_snapshot,
    'actor_kind',a.actor_kind,'annotation',a.annotation,'action',a.action,'changed_at',a.changed_at,
    'before_snapshot',a.before_snapshot,'after_snapshot',a.after_snapshot) order by a.changed_at desc),'[]'::jsonb)
    into audit_rows from public.banco1_contractual_workload_audit a
  where a.profile_id=p_profile_id or a.preregistration_id=p_preregistration_id
    or (p_profile_id is not null and a.preregistration_id in (select r.id from public.banco1_collaborator_preregistrations r
      where r.applied_profile_id=p_profile_id and r.status='APPLIED'));
  if resolved_profile_id is not null then
    select jsonb_build_object('workload_defined',w.workload_defined,'workload_source',w.workload_source,'job_title',w.job_title,
      'effective_from',w.effective_from,'monday_minutes',w.monday_minutes,'tuesday_minutes',w.tuesday_minutes,
      'wednesday_minutes',w.wednesday_minutes,'thursday_minutes',w.thursday_minutes,'friday_minutes',w.friday_minutes)
    into effective_load from public.banco1_get_effective_workload(resolved_profile_id,private.banco1_today()) w;
  end if;
  return jsonb_build_object('system_entry_date',system_date,'job_title',target_title,'effective',effective_load,'versions',versions,'audit',audit_rows);
end;
$$;
revoke all privileges on function public.banco1_get_contractual_workload_context(uuid,uuid) from public,anon;
grant execute on function public.banco1_get_contractual_workload_context(uuid,uuid) to authenticated;

create or replace function public.banco1_preview_contractual_workload(
  p_profile_id uuid,p_preregistration_id uuid,p_valid_from date,
  p_monday_minutes integer,p_tuesday_minutes integer,p_wednesday_minutes integer,p_thursday_minutes integer,p_friday_minutes integer)
returns table(minimum_effective_date date,estimated_balance_delta_minutes bigint,is_valid boolean,message text)
language plpgsql stable security definer set search_path=''
as $$
declare
  caller_role text:=private.module_role('BANCO_1');
  system_date date;
  first_entry date;
  resolved_profile_id uuid;
  target_prereg_id uuid;
  next_version date;
  estimate bigint:=0;
begin
  if auth.uid() is null or caller_role<>'diretor' then raise exception 'Somente a diretoria pode definir carga contratual.' using errcode='42501'; end if;
  if (p_profile_id is null)=(p_preregistration_id is null) then raise exception 'Informe exatamente uma pessoa.' using errcode='22023'; end if;
  if p_profile_id is not null then
    system_date:=private.banco1_system_entry_date(p_profile_id,null::uuid);
    resolved_profile_id:=p_profile_id;
    select r.id into target_prereg_id from public.banco1_collaborator_preregistrations r
      where r.applied_profile_id=p_profile_id and r.status='APPLIED' order by r.created_at limit 1;
  else
    select (r.created_at at time zone 'America/Sao_Paulo')::date,r.applied_profile_id,r.id
      into system_date,resolved_profile_id,target_prereg_id
    from public.banco1_collaborator_preregistrations r where r.id=p_preregistration_id;
    if not found then raise exception 'Pré-cadastro não encontrado.' using errcode='P0002'; end if;
  end if;
  if p_valid_from is null or system_date is null or p_valid_from<system_date
    or p_monday_minutes is null or p_monday_minutes not between 0 and 1440
    or p_tuesday_minutes is null or p_tuesday_minutes not between 0 and 1440
    or p_wednesday_minutes is null or p_wednesday_minutes not between 0 and 1440
    or p_thursday_minutes is null or p_thursday_minutes not between 0 and 1440
    or p_friday_minutes is null or p_friday_minutes not between 0 and 1440
    or p_monday_minutes+p_tuesday_minutes+p_wednesday_minutes+p_thursday_minutes+p_friday_minutes=0 then
    return query select system_date,null::bigint,false,
      case when system_date is not null and p_valid_from<system_date
       then 'A data deve ser igual ou posterior à entrada da pessoa no sistema.'
       else 'Informe uma data e uma carga válida, com ao menos um dia útil maior que zero.' end;
    return;
  end if;
  if resolved_profile_id is not null then
    first_entry:=private.banco1_first_valid_entry_date(resolved_profile_id);
    select min(c.valid_from) into next_version from public.banco1_contractual_workloads c
    where c.superseded_at is null and c.valid_from>p_valid_from
      and (c.profile_id=p_profile_id or c.preregistration_id=target_prereg_id);
    if first_entry is not null and first_entry<=private.banco1_today()-1 and p_valid_from<=private.banco1_today()-1 then
      estimate:=coalesce((select sum(case
        when d.balance_started and d.workload_source is distinct from 'SUPERVISOR_EXCEPTION'
          and not d.is_holiday and d.absence_type is distinct from 'AUSENCIA_JUSTIFICADA'
          and extract(isodow from d.entry_date) between 1 and 5
        then d.expected_minutes-case extract(isodow from d.entry_date)
          when 1 then p_monday_minutes when 2 then p_tuesday_minutes when 3 then p_wednesday_minutes
          when 4 then p_thursday_minutes when 5 then p_friday_minutes else 0 end
        else 0 end)
        from private.banco1_balance_days(resolved_profile_id,greatest(p_valid_from,first_entry),
          least(private.banco1_today()-1,coalesce(next_version-1,private.banco1_today()-1))) d),0);
    end if;
  end if;
  return query select system_date,estimate,true,null::text;
end;
$$;
revoke all privileges on function public.banco1_preview_contractual_workload(uuid,uuid,date,integer,integer,integer,integer,integer) from public,anon;
grant execute on function public.banco1_preview_contractual_workload(uuid,uuid,date,integer,integer,integer,integer,integer) to authenticated;

create or replace function public.banco1_save_contractual_workload(
  p_profile_id uuid,p_preregistration_id uuid,p_valid_from date,
  p_monday_minutes integer,p_tuesday_minutes integer,p_wednesday_minutes integer,p_thursday_minutes integer,p_friday_minutes integer)
returns uuid language plpgsql security definer set search_path=''
as $$
declare
  caller_id uuid:=auth.uid();
  system_date date;
  resolved_profile_id uuid;
  target_prereg_id uuid;
  stored_prereg_id uuid;
  target_name text;
  next_version date;
  new_valid_to date;
  new_id uuid:=gen_random_uuid();
  before_state jsonb;
  after_state jsonb;
  action_name text;
  prior record;
begin
  if caller_id is null or private.module_role('BANCO_1')<>'diretor' then raise exception 'Somente a diretoria pode definir carga contratual.' using errcode='42501'; end if;
  if (p_profile_id is null)=(p_preregistration_id is null) then raise exception 'Informe exatamente uma pessoa.' using errcode='22023'; end if;
  if p_profile_id is not null then
    system_date:=private.banco1_system_entry_date(p_profile_id,null::uuid);
    resolved_profile_id:=p_profile_id;
    select p.full_name into target_name from public.profiles p where p.id=p_profile_id;
    if target_name is null then raise exception 'Perfil não encontrado.' using errcode='P0002'; end if;
    select r.id into target_prereg_id from public.banco1_collaborator_preregistrations r
      where r.applied_profile_id=p_profile_id and r.status='APPLIED' order by r.created_at limit 1;
    stored_prereg_id:=null;
  else
    select (r.created_at at time zone 'America/Sao_Paulo')::date,r.applied_profile_id,r.id,r.full_name
      into system_date,resolved_profile_id,target_prereg_id,target_name
    from public.banco1_collaborator_preregistrations r where r.id=p_preregistration_id;
    stored_prereg_id:=p_preregistration_id;
    if not found then raise exception 'Pré-cadastro não encontrado.' using errcode='P0002'; end if;
  end if;
  if p_valid_from is null or p_valid_from<system_date
    or p_monday_minutes is null or p_monday_minutes not between 0 and 1440
    or p_tuesday_minutes is null or p_tuesday_minutes not between 0 and 1440
    or p_wednesday_minutes is null or p_wednesday_minutes not between 0 and 1440
    or p_thursday_minutes is null or p_thursday_minutes not between 0 and 1440
    or p_friday_minutes is null or p_friday_minutes not between 0 and 1440
    or p_monday_minutes+p_tuesday_minutes+p_wednesday_minutes+p_thursday_minutes+p_friday_minutes=0 then
    raise exception 'Informe uma data desde a entrada no sistema e minutos válidos para ao menos um dia útil.' using errcode='22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(coalesce(resolved_profile_id,target_prereg_id)::text||':contractual-workload',0));
  select c.id,c.valid_from,c.valid_to,c.monday_minutes,c.tuesday_minutes,c.wednesday_minutes,c.thursday_minutes,c.friday_minutes
    into prior from public.banco1_contractual_workloads c
  where c.superseded_at is null and c.valid_from<=p_valid_from and (c.valid_to is null or c.valid_to>=p_valid_from)
    and (c.profile_id=p_profile_id or c.preregistration_id=target_prereg_id)
  order by c.valid_from desc,c.created_at desc limit 1;
  if found then
    before_state:=jsonb_build_object('valid_from',prior.valid_from,'valid_to',prior.valid_to,'monday_minutes',prior.monday_minutes,
      'tuesday_minutes',prior.tuesday_minutes,'wednesday_minutes',prior.wednesday_minutes,'thursday_minutes',prior.thursday_minutes,'friday_minutes',prior.friday_minutes);
    if prior.valid_from=p_valid_from and prior.monday_minutes=p_monday_minutes and prior.tuesday_minutes=p_tuesday_minutes
      and prior.wednesday_minutes=p_wednesday_minutes and prior.thursday_minutes=p_thursday_minutes and prior.friday_minutes=p_friday_minutes then
      return prior.id;
    end if;
    action_name:='CORRECTED';
  else action_name:='CREATED';
  end if;
  select min(c.valid_from) into next_version from public.banco1_contractual_workloads c
  where c.superseded_at is null and c.valid_from>p_valid_from and (c.profile_id=p_profile_id or c.preregistration_id=target_prereg_id);
  new_valid_to:=case when next_version is null then null else next_version-1 end;
  update public.banco1_contractual_workloads c set superseded_at=now()
  where c.superseded_at is null and c.valid_from=p_valid_from
    and (c.profile_id=p_profile_id or c.preregistration_id=target_prereg_id);
  update public.banco1_contractual_workloads c set valid_to=p_valid_from-1
  where c.superseded_at is null and c.valid_from<p_valid_from and (c.valid_to is null or c.valid_to>=p_valid_from)
    and (c.profile_id=p_profile_id or c.preregistration_id=target_prereg_id);
  insert into public.banco1_contractual_workloads(id,profile_id,preregistration_id,valid_from,valid_to,
    monday_minutes,tuesday_minutes,wednesday_minutes,thursday_minutes,friday_minutes,created_by)
  values(new_id,p_profile_id,stored_prereg_id,p_valid_from,new_valid_to,
    p_monday_minutes,p_tuesday_minutes,p_wednesday_minutes,p_thursday_minutes,p_friday_minutes,caller_id);
  after_state:=jsonb_build_object('valid_from',p_valid_from,'valid_to',new_valid_to,'monday_minutes',p_monday_minutes,
    'tuesday_minutes',p_tuesday_minutes,'wednesday_minutes',p_wednesday_minutes,'thursday_minutes',p_thursday_minutes,'friday_minutes',p_friday_minutes);
  insert into public.banco1_contractual_workload_audit(contractual_workload_id,profile_id,preregistration_id,actor_profile_id,
    actor_kind,actor_name_snapshot,action,effective_from,before_snapshot,after_snapshot)
  values(new_id,p_profile_id,stored_prereg_id,caller_id,'USER',
    (select p.full_name from public.profiles p where p.id=caller_id),action_name,p_valid_from,before_state,after_state);
  return new_id;
end;
$$;
revoke all privileges on function public.banco1_save_contractual_workload(uuid,uuid,date,integer,integer,integer,integer,integer) from public,anon;
grant execute on function public.banco1_save_contractual_workload(uuid,uuid,date,integer,integer,integer,integer,integer) to authenticated;

commit;
notify pgrst, 'reload schema';
