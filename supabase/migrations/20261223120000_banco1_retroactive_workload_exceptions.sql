begin;

create table if not exists public.banco1_workload_exception_audit (
  id uuid primary key default gen_random_uuid(),
  workload_id uuid not null references public.workloads(id) on delete restrict,
  profile_id uuid not null references public.profiles(id) on delete restrict,
  actor_profile_id uuid not null references public.profiles(id) on delete restrict,
  actor_name_snapshot text not null,
  action text not null check (action in ('CREATED', 'CORRECTED')),
  changed_at timestamptz not null default now(),
  retroactive_from date,
  before_snapshot jsonb,
  after_snapshot jsonb not null
);

create index if not exists banco1_workload_exception_audit_profile_idx
  on public.banco1_workload_exception_audit(profile_id, changed_at desc);

alter table public.banco1_workload_exception_audit enable row level security;
revoke all privileges on table public.banco1_workload_exception_audit from public, anon, authenticated;
grant select on table public.banco1_workload_exception_audit to authenticated;
drop policy if exists banco1_workload_exception_audit_read_scope on public.banco1_workload_exception_audit;
create policy banco1_workload_exception_audit_read_scope
on public.banco1_workload_exception_audit for select to authenticated
using (
  private.module_role('BANCO_1') = 'diretor'
  or (private.module_role('BANCO_1') = 'supervisor' and private.supervises(profile_id, 'BANCO_1'))
);

create or replace function private.banco1_workload_minimum_start(target_profile_id uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    private.banco1_first_valid_entry_date(target_profile_id),
    (
      select min((pr.created_at at time zone 'America/Sao_Paulo')::date)
      from public.banco1_collaborator_preregistrations pr
      where pr.applied_profile_id = target_profile_id and pr.status = 'APPLIED'
    ),
    (
      select (p.created_at at time zone 'America/Sao_Paulo')::date
      from public.profiles p where p.id = target_profile_id
    )
  );
$$;
revoke all privileges on function private.banco1_workload_minimum_start(uuid) from public, anon, authenticated;

create or replace function private.banco1_validate_workload_exception(
  p_profile_id uuid,
  p_exception_type text,
  p_valid_from date,
  p_valid_to date,
  p_monday_minutes integer,
  p_tuesday_minutes integer,
  p_wednesday_minutes integer,
  p_thursday_minutes integer,
  p_friday_minutes integer,
  p_exception_id uuid default null
)
returns date
language plpgsql
stable
security definer
set search_path = ''
as $$
declare minimum_date date;
begin
  if p_exception_type is null or p_exception_type not in ('FIXED', 'PERIOD') or p_valid_from is null
    or (p_exception_type = 'FIXED' and p_valid_to is not null)
    or (p_exception_type = 'PERIOD' and (p_valid_to is null or p_valid_to < p_valid_from))
    or p_monday_minutes is null or p_monday_minutes not between 0 and 1440
    or p_tuesday_minutes is null or p_tuesday_minutes not between 0 and 1440
    or p_wednesday_minutes is null or p_wednesday_minutes not between 0 and 1440
    or p_thursday_minutes is null or p_thursday_minutes not between 0 and 1440
    or p_friday_minutes is null or p_friday_minutes not between 0 and 1440 then
    raise exception 'Os dados da exceção de carga são inválidos.' using errcode = '22023';
  end if;
  if p_monday_minutes + p_tuesday_minutes + p_wednesday_minutes + p_thursday_minutes + p_friday_minutes = 0 then
    raise exception 'Informe uma carga positiva em pelo menos um dia útil.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_profile_id and p.active) then
    raise exception 'Colaborador ativo não encontrado.' using errcode = 'P0002';
  end if;
  minimum_date := private.banco1_workload_minimum_start(p_profile_id);
  if minimum_date is null then
    raise exception 'Não foi possível determinar a data de entrada desta pessoa no sistema.' using errcode = 'P0002';
  end if;
  if p_valid_from < minimum_date then
    raise exception 'A vigência retroativa não pode ser anterior a %.', to_char(minimum_date, 'DD/MM/YYYY') using errcode = '22023';
  end if;
  if p_exception_id is not null and not exists (
    select 1 from public.workloads e
    where e.id = p_exception_id and e.profile_id = p_profile_id and e.cancelled_at is null
  ) then
    raise exception 'Exceção ativa não encontrada para este colaborador.' using errcode = 'P0002';
  end if;
  if p_exception_id is null and p_exception_type = 'FIXED' and exists (
    select 1 from public.workloads e
    where e.profile_id = p_profile_id and e.exception_type = 'FIXED' and e.cancelled_at is null
      and e.valid_from >= p_valid_from
  ) then
    raise exception 'Já existe uma exceção fixa nessa data ou depois. Use Corrigir na exceção existente.' using errcode = '23P01';
  end if;
  if exists (
    select 1 from public.workloads e
    where e.profile_id = p_profile_id and e.exception_type = p_exception_type and e.cancelled_at is null
      and (p_exception_id is null or e.id <> p_exception_id)
      and not (p_exception_id is null and p_exception_type = 'FIXED' and e.valid_from < p_valid_from and e.valid_to is null)
      and daterange(e.valid_from, coalesce(e.valid_to, 'infinity'::date), '[]')
          && daterange(p_valid_from, coalesce(p_valid_to, 'infinity'::date), '[]')
  ) then
    raise exception 'Já existe uma exceção do mesmo tipo nesse período.' using errcode = '23P01';
  end if;
  return minimum_date;
end;
$$;
revoke all privileges on function private.banco1_validate_workload_exception(uuid, text, date, date, integer, integer, integer, integer, integer, uuid) from public, anon, authenticated;

create or replace function public.banco1_preview_workload_exception(
  p_profile_id uuid,
  p_exception_type text,
  p_valid_from date,
  p_valid_to date,
  p_monday_minutes integer,
  p_tuesday_minutes integer,
  p_wednesday_minutes integer,
  p_thursday_minutes integer,
  p_friday_minutes integer,
  p_exception_id uuid default null
)
returns table(minimum_effective_date date, estimated_balance_delta_minutes bigint, is_valid boolean, message text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare caller_role text := private.module_role('BANCO_1'); minimum_date date; delta bigint;
begin
  if auth.uid() is null or not (
    caller_role = 'diretor' or (caller_role = 'supervisor' and private.supervises(p_profile_id, 'BANCO_1'))
  ) then raise exception 'Você não pode pré-visualizar a carga deste colaborador.' using errcode = '42501'; end if;
  minimum_date := private.banco1_workload_minimum_start(p_profile_id);
  begin
    minimum_date := private.banco1_validate_workload_exception(
      p_profile_id, p_exception_type, p_valid_from, p_valid_to,
      p_monday_minutes, p_tuesday_minutes, p_wednesday_minutes, p_thursday_minutes, p_friday_minutes, p_exception_id
    );
  exception when others then
    if sqlstate in ('22023', '23P01', 'P0002') then
      return query select minimum_date, null::bigint, false, sqlerrm;
      return;
    end if;
    raise;
  end;

  select coalesce(sum(d.expected_minutes - case
    when d.is_holiday or (d.absence_type is not null and d.absence_type <> 'FOLGA_DESCONTADA') then 0
    when extract(isodow from d.entry_date) = 1 then p_monday_minutes
    when extract(isodow from d.entry_date) = 2 then p_tuesday_minutes
    when extract(isodow from d.entry_date) = 3 then p_wednesday_minutes
    when extract(isodow from d.entry_date) = 4 then p_thursday_minutes
    when extract(isodow from d.entry_date) = 5 then p_friday_minutes
    else 0
  end), 0)::bigint
  into delta
  from private.banco1_balance_days(
    p_profile_id,
    p_valid_from,
    least(coalesce(p_valid_to, private.banco1_today() - 1), private.banco1_today() - 1)
  ) d
  where d.balance_started and d.entry_date between p_valid_from and coalesce(p_valid_to, 'infinity'::date)
    and not (
      p_exception_type = 'FIXED'
      and exists (
        select 1 from public.workloads e
        where e.profile_id = p_profile_id and e.exception_type = 'PERIOD' and e.cancelled_at is null
          and (p_exception_id is null or e.id <> p_exception_id)
          and d.entry_date >= e.valid_from and (e.valid_to is null or d.entry_date <= e.valid_to)
      )
    );
  return query select minimum_date, delta, true, null::text;
end;
$$;
revoke all privileges on function public.banco1_preview_workload_exception(uuid, text, date, date, integer, integer, integer, integer, integer, uuid) from public, anon;
grant execute on function public.banco1_preview_workload_exception(uuid, text, date, date, integer, integer, integer, integer, integer, uuid) to authenticated;

create or replace function public.banco1_save_workload_exception(
  p_profile_id uuid, p_exception_type text, p_valid_from date, p_valid_to date,
  p_monday_minutes integer, p_tuesday_minutes integer, p_wednesday_minutes integer,
  p_thursday_minutes integer, p_friday_minutes integer
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare caller_role text := private.module_role('BANCO_1'); created_id uuid; minimum_date date; actor_name text;
begin
  if auth.uid() is null or not (
    caller_role = 'diretor' or (caller_role = 'supervisor' and private.supervises(p_profile_id, 'BANCO_1'))
  ) then raise exception 'Você não pode alterar a carga deste colaborador.' using errcode = '42501'; end if;
  if p_exception_type is null or p_exception_type not in ('FIXED', 'PERIOD') then
    raise exception 'Os dados da exceção de carga são inválidos.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_profile_id::text || ':' || p_exception_type, 0));
  minimum_date := private.banco1_validate_workload_exception(
    p_profile_id, p_exception_type, p_valid_from, p_valid_to,
    p_monday_minutes, p_tuesday_minutes, p_wednesday_minutes, p_thursday_minutes, p_friday_minutes, null
  );
  if p_exception_type = 'FIXED' then
    update public.workloads e set valid_to = p_valid_from - 1, ended_by = auth.uid(), ended_at = now()
    where e.profile_id = p_profile_id and e.exception_type = 'FIXED' and e.cancelled_at is null
      and e.valid_to is null and e.valid_from < p_valid_from;
  end if;
  insert into public.workloads(profile_id, daily_minutes_target, valid_from, valid_to, exception_type,
    monday_minutes_target, tuesday_minutes_target, wednesday_minutes_target, thursday_minutes_target, friday_minutes_target,
    saturday_minutes_target, sunday_minutes_target, created_by)
  values (p_profile_id,
    greatest(1, round((p_monday_minutes + p_tuesday_minutes + p_wednesday_minutes + p_thursday_minutes + p_friday_minutes)::numeric / 5)::integer),
    p_valid_from, p_valid_to, p_exception_type, p_monday_minutes, p_tuesday_minutes, p_wednesday_minutes,
    p_thursday_minutes, p_friday_minutes, 0, 0, auth.uid())
  returning id into created_id;
  select coalesce(p.full_name, p.email, 'Usuário') into actor_name from public.profiles p where p.id = auth.uid();
  insert into public.banco1_workload_exception_audit(
    workload_id, profile_id, actor_profile_id, actor_name_snapshot, action, retroactive_from, after_snapshot
  ) values (
    created_id, p_profile_id, auth.uid(), coalesce(actor_name, 'Usuário'), 'CREATED',
    case when p_valid_from < private.banco1_today() then p_valid_from else null end,
    jsonb_build_object('type', p_exception_type, 'valid_from', p_valid_from, 'valid_to', p_valid_to,
      'monday_minutes', p_monday_minutes, 'tuesday_minutes', p_tuesday_minutes, 'wednesday_minutes', p_wednesday_minutes,
      'thursday_minutes', p_thursday_minutes, 'friday_minutes', p_friday_minutes)
  );
  return created_id;
end;
$$;
revoke all privileges on function public.banco1_save_workload_exception(uuid, text, date, date, integer, integer, integer, integer, integer) from public, anon;
grant execute on function public.banco1_save_workload_exception(uuid, text, date, date, integer, integer, integer, integer, integer) to authenticated;

create or replace function public.banco1_update_workload_exception(
  p_exception_id uuid, p_exception_type text, p_valid_from date, p_valid_to date,
  p_monday_minutes integer, p_tuesday_minutes integer, p_wednesday_minutes integer,
  p_thursday_minutes integer, p_friday_minutes integer
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare target public.workloads%rowtype; caller_role text := private.module_role('BANCO_1'); minimum_date date; actor_name text;
  before_data jsonb; after_data jsonb;
begin
  if auth.uid() is null then raise exception 'Autenticação obrigatória.' using errcode = '42501'; end if;
  select * into target from public.workloads e where e.id = p_exception_id for update;
  if not found or target.cancelled_at is not null then raise exception 'Exceção ativa não encontrada.' using errcode = 'P0002'; end if;
  if not (caller_role = 'diretor' or (caller_role = 'supervisor' and private.supervises(target.profile_id, 'BANCO_1'))) then
    raise exception 'Você não pode corrigir esta exceção de carga.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(target.profile_id::text || ':FIXED', 0));
  perform pg_advisory_xact_lock(hashtextextended(target.profile_id::text || ':PERIOD', 0));
  minimum_date := private.banco1_validate_workload_exception(
    target.profile_id, p_exception_type, p_valid_from, p_valid_to,
    p_monday_minutes, p_tuesday_minutes, p_wednesday_minutes, p_thursday_minutes, p_friday_minutes, p_exception_id
  );
  before_data := jsonb_build_object('type', target.exception_type, 'valid_from', target.valid_from, 'valid_to', target.valid_to,
    'monday_minutes', target.monday_minutes_target, 'tuesday_minutes', target.tuesday_minutes_target,
    'wednesday_minutes', target.wednesday_minutes_target, 'thursday_minutes', target.thursday_minutes_target,
    'friday_minutes', target.friday_minutes_target);
  update public.workloads set exception_type = p_exception_type, valid_from = p_valid_from, valid_to = p_valid_to,
    daily_minutes_target = greatest(1, round((p_monday_minutes + p_tuesday_minutes + p_wednesday_minutes + p_thursday_minutes + p_friday_minutes)::numeric / 5)::integer),
    monday_minutes_target = p_monday_minutes, tuesday_minutes_target = p_tuesday_minutes,
    wednesday_minutes_target = p_wednesday_minutes, thursday_minutes_target = p_thursday_minutes,
    friday_minutes_target = p_friday_minutes
  where id = p_exception_id;
  after_data := jsonb_build_object('type', p_exception_type, 'valid_from', p_valid_from, 'valid_to', p_valid_to,
    'monday_minutes', p_monday_minutes, 'tuesday_minutes', p_tuesday_minutes, 'wednesday_minutes', p_wednesday_minutes,
    'thursday_minutes', p_thursday_minutes, 'friday_minutes', p_friday_minutes);
  select coalesce(p.full_name, p.email, 'Usuário') into actor_name from public.profiles p where p.id = auth.uid();
  insert into public.banco1_workload_exception_audit(
    workload_id, profile_id, actor_profile_id, actor_name_snapshot, action, retroactive_from, before_snapshot, after_snapshot
  ) values (
    p_exception_id, target.profile_id, auth.uid(), coalesce(actor_name, 'Usuário'), 'CORRECTED',
    case when p_valid_from < private.banco1_today() then p_valid_from else null end, before_data, after_data
  );
  return p_exception_id;
end;
$$;
revoke all privileges on function public.banco1_update_workload_exception(uuid, text, date, date, integer, integer, integer, integer, integer) from public, anon;
grant execute on function public.banco1_update_workload_exception(uuid, text, date, date, integer, integer, integer, integer, integer) to authenticated;

create or replace function public.banco1_list_workload_exception_audit(p_profile_id uuid)
returns table(id uuid, workload_id uuid, actor_name text, action text, changed_at timestamptz,
  retroactive_from date, before_snapshot jsonb, after_snapshot jsonb)
language plpgsql stable security definer set search_path = ''
as $$
declare caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null or not (
    auth.uid() = p_profile_id or caller_role = 'diretor'
    or (caller_role = 'supervisor' and private.supervises(p_profile_id, 'BANCO_1'))
  ) then raise exception 'Você não pode consultar o histórico das exceções deste colaborador.' using errcode = '42501'; end if;
  return query select a.id, a.workload_id, a.actor_name_snapshot, a.action, a.changed_at,
    a.retroactive_from, a.before_snapshot, a.after_snapshot
  from public.banco1_workload_exception_audit a
  where a.profile_id = p_profile_id order by a.changed_at desc;
end;
$$;
revoke all privileges on function public.banco1_list_workload_exception_audit(uuid) from public, anon;
grant execute on function public.banco1_list_workload_exception_audit(uuid) to authenticated;

commit;
notify pgrst, 'reload schema';
