begin isolation level repeatable read;

-- A support migration has no human profile. Normal director writes retain USER attribution.
alter table public.banco1_contractual_workloads
  add column if not exists created_by_kind text not null default 'USER';
alter table public.banco1_contractual_workloads
  alter column created_by drop not null;
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid='public.banco1_contractual_workloads'::regclass
      and conname='banco1_contractual_workloads_creator_kind_check'
  ) then
    alter table public.banco1_contractual_workloads
      add constraint banco1_contractual_workloads_creator_kind_check
      check (
        (created_by_kind='USER' and created_by is not null)
        or (created_by_kind in ('SUPPORT','SYSTEM') and created_by is null)
      );
  end if;
end;
$$;

do $$
declare
  target_profile constant uuid := 'c7d6536c-b7c9-4c6b-a0f0-c2027cbcd798';
  target_exception constant uuid := 'd12f345b-be92-41a4-8d7f-6b41f3dde5a1';
  target_start constant date := date '2026-12-21';
  support_note constant text := 'migração administrativa da exceção fixa para carga contratual, solicitada por Arthur Monserrat';
  old_exception public.workloads%rowtype;
  contract_id uuid;
  today_date date := private.banco1_today();
  prior_days jsonb;
  later_days jsonb;
  prior_balance jsonb;
  later_balance jsonb;
  prior_summary jsonb;
  later_summary jsonb;
  old_snapshot jsonb;
  closed_snapshot jsonb;
begin
  -- Fresh installations have no production profile to migrate.
  if not exists (select 1 from public.profiles where id=target_profile) then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target_profile::text || ':contractual-workload',0));
  select * into old_exception from public.workloads
    where id=target_exception and profile_id=target_profile for update;
  if not found or old_exception.exception_type<>'FIXED'
    or old_exception.valid_from<>target_start or old_exception.cancelled_at is not null
    or coalesce(old_exception.monday_minutes_target,old_exception.daily_minutes_target)<>360
    or coalesce(old_exception.tuesday_minutes_target,old_exception.daily_minutes_target)<>360
    or coalesce(old_exception.wednesday_minutes_target,old_exception.daily_minutes_target)<>360
    or coalesce(old_exception.thursday_minutes_target,old_exception.daily_minutes_target)<>360
    or coalesce(old_exception.friday_minutes_target,old_exception.daily_minutes_target)<>360
    or coalesce(old_exception.saturday_minutes_target,0)<>0
    or coalesce(old_exception.sunday_minutes_target,0)<>0 then
    raise exception 'A exceção do José mudou; migração cancelada.';
  end if;
  if private.banco1_first_valid_entry_date(target_profile)<>target_start then
    raise exception 'A data inicial do saldo do José mudou; migração cancelada.';
  end if;
  if today_date<=target_start then
    raise exception 'A data atual não permite encerrar a exceção antes do início da carga.';
  end if;

  -- The balance RPC is called with José's identity for an exact before/after check.
  perform set_config('request.jwt.claims',jsonb_build_object('sub',target_profile,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',target_profile::text,true);
  select to_jsonb(s) into prior_summary
    from public.banco1_get_balance_summary(target_profile,target_start,today_date) s;
  select coalesce(jsonb_agg(to_jsonb(d)-'workload_source' order by d.entry_date),'[]'::jsonb)
    into prior_balance
    from private.banco1_balance_days(target_profile,target_start,today_date) d;
  select coalesce(jsonb_agg(jsonb_build_object('date',day_series.day::date,
      'workload_defined',w.workload_defined,'expected_minutes',w.expected_minutes,
      'job_title',w.job_title) order by day_series.day),'[]'::jsonb)
    into prior_days
    from generate_series(target_start::timestamp,(today_date+31)::timestamp,interval '1 day') day_series(day)
    left join lateral private.banco1_effective_workload(target_profile,day_series.day::date) w on true;

  select c.id into contract_id from public.banco1_contractual_workloads c
    where c.profile_id=target_profile and c.valid_from=target_start and c.superseded_at is null
    for update;
  if contract_id is null then
    if exists (select 1 from public.banco1_contractual_workloads c
      where c.profile_id=target_profile and c.superseded_at is null) then
      raise exception 'José já tem outra carga contratual vigente; migração cancelada.';
    end if;
    insert into public.banco1_contractual_workloads
      (profile_id,valid_from,valid_to,monday_minutes,tuesday_minutes,wednesday_minutes,
       thursday_minutes,friday_minutes,created_by,created_by_kind)
    values (target_profile,target_start,null,360,360,360,360,360,null,'SUPPORT')
    returning id into contract_id;
    insert into public.banco1_contractual_workload_audit
      (contractual_workload_id,profile_id,actor_profile_id,actor_kind,actor_name_snapshot,
       annotation,action,effective_from,before_snapshot,after_snapshot)
    values (contract_id,target_profile,null,'SUPPORT','Suporte técnico (Codex)',
      support_note,'CREATED',target_start,
      jsonb_build_object('exception_id',target_exception,'valid_from',old_exception.valid_from,
        'valid_to',old_exception.valid_to,'weekday_minutes',360),
      jsonb_build_object('valid_from',target_start,'valid_to',null,'monday_minutes',360,
        'tuesday_minutes',360,'wednesday_minutes',360,'thursday_minutes',360,'friday_minutes',360));
  end if;
  if not exists (select 1 from public.banco1_contractual_workloads c
    where c.id=contract_id and c.profile_id=target_profile and c.valid_from=target_start
      and c.valid_to is null and c.superseded_at is null and c.created_by is null
      and c.created_by_kind='SUPPORT' and c.monday_minutes=360 and c.tuesday_minutes=360
      and c.wednesday_minutes=360 and c.thursday_minutes=360 and c.friday_minutes=360) then
    raise exception 'A carga contratual não corresponde aos 6h solicitados.';
  end if;
  if not exists (select 1 from public.banco1_contractual_workload_audit a
    where a.contractual_workload_id=contract_id and a.actor_kind='SUPPORT'
      and a.actor_profile_id is null and a.annotation=support_note) then
    raise exception 'Auditoria de suporte da carga contratual ausente.';
  end if;

  if old_exception.valid_to is null then
    old_snapshot:=jsonb_build_object('type','FIXED','valid_from',old_exception.valid_from,
      'valid_to',old_exception.valid_to,'weekday_minutes',360);
    update public.workloads set valid_to=today_date-1,ended_at=now(),ended_by=null
      where id=target_exception and valid_to is null;
    closed_snapshot:=jsonb_build_object('type','FIXED','valid_from',target_start,
      'valid_to',today_date-1,'weekday_minutes',360);
    insert into public.banco1_workload_exception_audit
      (workload_id,profile_id,actor_profile_id,actor_kind,actor_name_snapshot,annotation,
       action,retroactive_from,before_snapshot,after_snapshot)
    values (target_exception,target_profile,null,'SUPPORT','Suporte técnico (Codex)',
      support_note,'CORRECTED',target_start,old_snapshot,closed_snapshot);
  elsif old_exception.valid_to>=target_start and old_exception.ended_at is not null then
    -- Reapplying the migration keeps its previously closed historical interval.
    null;
  else
    raise exception 'A exceção fixa não está aberta nem encerrada corretamente.';
  end if;
  if not exists (select 1 from public.workloads e where e.id=target_exception
    and e.valid_to<today_date and e.ended_at is not null and e.ended_by is null
    and e.cancelled_at is null) then
    raise exception 'A exceção fixa não foi encerrada antes do dia atual.';
  end if;
  if not exists (select 1 from public.banco1_workload_exception_audit a
    where a.workload_id=target_exception and a.actor_kind='SUPPORT'
      and a.actor_profile_id is null and a.annotation=support_note) then
    raise exception 'Auditoria de suporte do encerramento da exceção ausente.';
  end if;

  select to_jsonb(s) into later_summary
    from public.banco1_get_balance_summary(target_profile,target_start,today_date) s;
  select coalesce(jsonb_agg(to_jsonb(d)-'workload_source' order by d.entry_date),'[]'::jsonb)
    into later_balance
    from private.banco1_balance_days(target_profile,target_start,today_date) d;
  select coalesce(jsonb_agg(jsonb_build_object('date',day_series.day::date,
      'workload_defined',w.workload_defined,'expected_minutes',w.expected_minutes,
      'job_title',w.job_title) order by day_series.day),'[]'::jsonb)
    into later_days
    from generate_series(target_start::timestamp,(today_date+31)::timestamp,interval '1 day') day_series(day)
    left join lateral private.banco1_effective_workload(target_profile,day_series.day::date) w on true;
  if prior_summary is distinct from later_summary or prior_balance is distinct from later_balance
    or prior_days is distinct from later_days then
    raise exception 'Saldo ou carga diária alterados; transação cancelada.';
  end if;
end;
$$;

commit;
notify pgrst, 'reload schema';
