begin;

-- Banco 1: carga derivada do cargo, exceções individuais e saldo calculado no banco.
-- Esta migration adiciona somente o histórico novo e funções/políticas; não altera
-- nem apaga linhas de tabelas existentes.

do $$
begin
  if to_regclass('public.profiles') is null
     or to_regclass('public.workloads') is null
     or to_regclass('public.banco1_time_entries') is null
     or to_regclass('public.banco1_time_off_requests') is null then
    raise exception 'As tabelas de identidade, workloads, apontamentos e ausências precisam existir antes desta migration.';
  end if;
  if to_regprocedure('private.module_role(text)') is null
     or to_regprocedure('private.supervises(uuid,text)') is null
     or to_regprocedure('private.banco1_today()') is null then
    raise exception 'Aplique antes as migrations de identidade, equipes e ausências do Banco 1.';
  end if;
end;
$$;

-- A migration seguinte também adiciona estas colunas, mas esta migration já
-- declara funções que as referenciam. Mantê-las aqui torna a cadeia executável
-- em uma base nova e continua idempotente em bases já atualizadas.
alter table public.workloads
  add column if not exists monday_minutes_target integer,
  add column if not exists tuesday_minutes_target integer,
  add column if not exists wednesday_minutes_target integer,
  add column if not exists thursday_minutes_target integer,
  add column if not exists friday_minutes_target integer,
  add column if not exists saturday_minutes_target integer,
  add column if not exists sunday_minutes_target integer;

create table if not exists public.banco1_job_title_history (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references public.profiles(id) on delete restrict,
  job_title text,
  effective_from date not null,
  effective_to date,
  created_at timestamptz not null default now(),
  constraint banco1_job_title_history_range check (effective_to is null or effective_to >= effective_from),
  constraint banco1_job_title_history_title_length check (job_title is null or length(btrim(job_title)) <= 80),
  constraint banco1_job_title_history_profile_date unique (profile_id, effective_from)
);

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.banco1_job_title_history'::regclass
      and conname = 'banco1_job_title_history_range'
  ) then
    alter table public.banco1_job_title_history
      add constraint banco1_job_title_history_range
      check (effective_to is null or effective_to >= effective_from);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.banco1_job_title_history'::regclass
      and conname = 'banco1_job_title_history_title_length'
  ) then
    alter table public.banco1_job_title_history
      add constraint banco1_job_title_history_title_length
      check (job_title is null or length(btrim(job_title)) <= 80);
  end if;
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.banco1_job_title_history'::regclass
      and conname = 'banco1_job_title_history_profile_date'
  ) then
    alter table public.banco1_job_title_history
      add constraint banco1_job_title_history_profile_date
      unique (profile_id, effective_from);
  end if;
end;
$$;

create index if not exists banco1_job_title_history_profile_effective_idx
  on public.banco1_job_title_history (profile_id, effective_from desc);

-- Snapshot permitido da situação atual: a tabela nova é o histórico, e as tabelas
-- existentes permanecem intactas. Perfis sem apontamento válido ainda não têm
-- data de início de saldo; por isso entram no histórico somente quando essa
-- data puder ser derivada do primeiro apontamento válido.
insert into public.banco1_job_title_history (profile_id, job_title, effective_from)
select p.id,
       p.job_title,
       min(e.entry_date)::date
from public.profiles as p
join public.banco1_time_entries as e
  on e.collaborator_id = p.id
 and e.status not in ('CANCELLED', 'REJECTED')
group by p.id, p.job_title
on conflict (profile_id, effective_from) do nothing;

create or replace function private.banco1_job_title_minutes(job_title text)
returns integer
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  normalized text := regexp_replace(
    translate(lower(btrim(coalesce(job_title, ''))),
      'áàãâäéèêëíìîïóòõôöúùûüç',
      'aaaaaeeeeiiiiooooouuuuc'),
    '[^a-z0-9]+', ' ', 'g'
  );
begin
  normalized := btrim(regexp_replace(normalized, '\s+', ' ', 'g'));
  if normalized = '' then
    return 480;
  end if;
  if normalized ~ '^(estagiario|estagiaria|estagio)( |$)' then
    if normalized ~ '(^| )4h( |$)' or normalized ~ '(^| )4 horas?( |$)' then
      return 240;
    end if;
    return 360;
  end if;
  return 480;
end;
$$;

comment on function private.banco1_job_title_minutes(text) is
  'Mapeia cargo normalizado para minutos de segunda a sexta: cargo vazio ou comum 8h, Estagiário 6h e Estagiário 4h 4h.';

revoke all privileges on function private.banco1_job_title_minutes(text) from public, anon, authenticated;

create or replace function private.banco1_first_valid_entry_date(target_profile_id uuid)
returns date
language sql
stable
security definer
set search_path = ''
as $$
  select min(e.entry_date)::date
  from public.banco1_time_entries as e
  where e.collaborator_id = target_profile_id
    and e.status not in ('CANCELLED', 'REJECTED');
$$;

revoke all privileges on function private.banco1_first_valid_entry_date(uuid) from public, anon, authenticated;

create or replace function private.banco1_sync_job_title_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  effective_date date;
  same_day_id uuid;
begin
  if tg_op = 'INSERT' then
    effective_date := coalesce((new.created_at at time zone 'America/Sao_Paulo')::date, private.banco1_today());
  elsif new.job_title is not distinct from old.job_title then
    return new;
  else
    effective_date := private.banco1_today();
  end if;

  select h.id into same_day_id
  from public.banco1_job_title_history as h
  where h.profile_id = new.id and h.effective_from = effective_date
  limit 1;

  update public.banco1_job_title_history
  set effective_to = effective_date - 1
  where profile_id = new.id
    and effective_from < effective_date
    and effective_to is null;

  if same_day_id is not null then
    update public.banco1_job_title_history
    set job_title = new.job_title, created_at = now(), effective_to = null
    where id = same_day_id;
  else
    insert into public.banco1_job_title_history (profile_id, job_title, effective_from)
    values (new.id, new.job_title, effective_date);
  end if;
  return new;
end;
$$;

revoke all privileges on function private.banco1_sync_job_title_history() from public, anon, authenticated;

drop trigger if exists banco1_job_title_history_sync on public.profiles;
create trigger banco1_job_title_history_sync
after insert or update of job_title on public.profiles
for each row execute function private.banco1_sync_job_title_history();

alter table public.banco1_job_title_history enable row level security;
revoke all privileges on table public.banco1_job_title_history from public, anon, authenticated;
grant select on table public.banco1_job_title_history to authenticated;
grant all privileges on table public.banco1_job_title_history to service_role;

drop policy if exists banco1_job_title_history_select_own on public.banco1_job_title_history;
create policy banco1_job_title_history_select_own on public.banco1_job_title_history
for select to authenticated
using (profile_id = auth.uid());

drop policy if exists banco1_job_title_history_select_supervisor on public.banco1_job_title_history;
create policy banco1_job_title_history_select_supervisor on public.banco1_job_title_history
for select to authenticated
using (private.module_role('BANCO_1') = 'supervisor' and private.supervises(profile_id, 'BANCO_1'));

drop policy if exists banco1_job_title_history_select_director on public.banco1_job_title_history;
create policy banco1_job_title_history_select_director on public.banco1_job_title_history
for select to authenticated
using (private.module_role('BANCO_1') = 'diretor');

-- Workloads existentes são exceções individuais. Recriar somente as políticas
-- dessa tabela mantém o escopo: colaborador lê o próprio, gestão lê/escreve a equipe.
alter table public.workloads enable row level security;
revoke all privileges on table public.workloads from public, anon, authenticated;
grant select, insert, update on table public.workloads to authenticated;

drop policy if exists workloads_select_own on public.workloads;
drop policy if exists workloads_select_supervisor_team on public.workloads;
drop policy if exists workloads_select_director on public.workloads;
drop policy if exists workloads_insert_management on public.workloads;
drop policy if exists workloads_update_management on public.workloads;

create policy workloads_select_own on public.workloads for select to authenticated
using (profile_id = auth.uid());

create policy workloads_select_supervisor_team on public.workloads for select to authenticated
using (private.module_role('BANCO_1') = 'supervisor' and private.supervises(profile_id, 'BANCO_1'));

create policy workloads_select_director on public.workloads for select to authenticated
using (private.module_role('BANCO_1') = 'diretor');

create policy workloads_insert_management on public.workloads for insert to authenticated
with check (
  private.module_role('BANCO_1') = 'diretor'
  or (private.module_role('BANCO_1') = 'supervisor' and private.supervises(profile_id, 'BANCO_1'))
);

create policy workloads_update_management on public.workloads for update to authenticated
using (
  private.module_role('BANCO_1') = 'diretor'
  or (private.module_role('BANCO_1') = 'supervisor' and private.supervises(profile_id, 'BANCO_1'))
)
with check (
  private.module_role('BANCO_1') = 'diretor'
  or (private.module_role('BANCO_1') = 'supervisor' and private.supervises(profile_id, 'BANCO_1'))
);

create or replace function private.banco1_effective_workload(
  target_profile_id uuid,
  target_date date
)
returns table (
  workload_defined boolean,
  workload_source text,
  job_title text,
  effective_from date,
  expected_minutes integer
)
language sql
stable
security definer
set search_path = ''
as $$
  with exception_version as (
    select w.*
    from public.workloads as w
    where w.profile_id = target_profile_id
      and target_date >= w.valid_from
      and (w.valid_to is null or target_date <= w.valid_to)
    order by w.valid_from desc
    limit 1
  ),
  role_version as (
    select h.*
    from public.banco1_job_title_history as h
    where h.profile_id = target_profile_id
      and target_date >= h.effective_from
      and (h.effective_to is null or target_date <= h.effective_to)
    order by h.effective_from desc
    limit 1
  )
  select true,
         'SUPERVISOR_EXCEPTION',
         null::text,
         e.valid_from,
         case extract(isodow from target_date)
           when 1 then coalesce(e.monday_minutes_target, e.daily_minutes_target)
           when 2 then coalesce(e.tuesday_minutes_target, e.daily_minutes_target)
           when 3 then coalesce(e.wednesday_minutes_target, e.daily_minutes_target)
           when 4 then coalesce(e.thursday_minutes_target, e.daily_minutes_target)
           when 5 then coalesce(e.friday_minutes_target, e.daily_minutes_target)
           else 0
         end::integer
  from exception_version as e
  union all
  select (private.banco1_job_title_minutes(r.job_title) is not null),
         'JOB_TITLE',
         r.job_title,
         r.effective_from,
         case extract(isodow from target_date)
           when 1 then private.banco1_job_title_minutes(r.job_title)
           when 2 then private.banco1_job_title_minutes(r.job_title)
           when 3 then private.banco1_job_title_minutes(r.job_title)
           when 4 then private.banco1_job_title_minutes(r.job_title)
           when 5 then private.banco1_job_title_minutes(r.job_title)
           else 0
         end::integer
  from role_version as r
  where not exists (select 1 from exception_version)
  limit 1;
$$;

revoke all privileges on function private.banco1_effective_workload(uuid, date) from public, anon, authenticated;

create or replace function private.banco1_balance_days(
  target_profile_id uuid,
  start_date date,
  end_date date,
  holiday_dates date[] default '{}'
)
returns table (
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
  pending boolean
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
    from days as d
    left join lateral private.banco1_effective_workload(target_profile_id, d.entry_date) as w on true
  ),
  absences as (
    select s.entry_date, a.absence_type
    from schedules as s
    left join lateral (
      select r.absence_type
      from public.banco1_time_off_requests as r
      where r.collaborator_id = target_profile_id
        and r.status = 'APPROVED'
        and r.start_date <= s.entry_date
        and r.end_date >= s.entry_date
      order by r.start_date, r.created_at
      limit 1
    ) as a on true
  ),
  entries as (
    select e.entry_date, sum(e.duration_minutes)::bigint as worked_minutes
    from public.banco1_time_entries as e
    where e.collaborator_id = target_profile_id
      and e.entry_date between start_date and end_date
      and e.status not in ('CANCELLED', 'REJECTED')
    group by e.entry_date
  ),
  raw as (
    select s.entry_date,
           (coalesce(s.workload_defined, false)
            and bs.first_valid_entry_date is not null
            and s.entry_date >= bs.first_valid_entry_date) as workload_defined,
           s.workload_source,
           s.job_title,
           s.effective_from,
           (s.entry_date = any(coalesce(holiday_dates, '{}'::date[]))) as is_holiday,
           a.absence_type,
           (s.entry_date > private.banco1_today()) as is_future,
           case
             when s.entry_date = any(coalesce(holiday_dates, '{}'::date[])) then 0
             when a.absence_type is not null then 0
             when extract(isodow from s.entry_date) > 5 then 0
             when coalesce(s.workload_defined, false)
                  and bs.first_valid_entry_date is not null
                  and s.entry_date >= bs.first_valid_entry_date then s.scheduled_minutes
             else 0
           end::bigint as expected_minutes,
           case when s.entry_date > private.banco1_today()
                     or bs.first_valid_entry_date is null
                     or s.entry_date < bs.first_valid_entry_date
                then 0 else coalesce(e.worked_minutes, 0) end::bigint as worked_minutes
    from schedules as s
    cross join balance_start as bs
    join absences as a on a.entry_date = s.entry_date
    left join entries as e on e.entry_date = s.entry_date
  )
  select r.entry_date,
         coalesce(r.workload_defined, false),
         r.workload_source,
         r.job_title,
         r.effective_from,
         r.expected_minutes,
         r.worked_minutes,
         case when r.workload_defined then least(r.worked_minutes, r.expected_minutes) else 0 end::bigint,
         case when r.workload_defined then greatest(r.worked_minutes - r.expected_minutes, 0) else 0 end::bigint,
         case when r.workload_defined then greatest(r.expected_minutes - r.worked_minutes, 0) else 0 end::bigint,
         case when r.workload_defined and not r.is_future then r.worked_minutes - r.expected_minutes else 0 end::bigint,
         r.is_future,
         r.is_holiday,
         r.absence_type,
         (r.entry_date < private.banco1_today()
          and r.workload_defined
          and r.expected_minutes > 0
          and r.worked_minutes = 0
          and not r.is_holiday
          and r.absence_type is null) as pending
  from raw as r
  order by r.entry_date;
$$;

revoke all privileges on function private.banco1_balance_days(uuid, date, date, date[]) from public, anon, authenticated;

create or replace function public.banco1_get_balance_days(
  p_profile_id uuid,
  p_start_date date,
  p_end_date date,
  p_holiday_dates date[] default '{}'
)
returns table (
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
  pending boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null or not (
    auth.uid() = p_profile_id
    or caller_role = 'diretor'
    or (caller_role = 'supervisor' and private.supervises(p_profile_id, 'BANCO_1'))
  ) then
    raise exception 'Você não tem permissão para consultar este saldo.' using errcode = '42501';
  end if;
  if p_start_date is null or p_end_date is null or p_start_date > p_end_date then
    raise exception 'O intervalo do saldo é inválido.' using errcode = '22023';
  end if;
  return query
    select * from private.banco1_balance_days(p_profile_id, p_start_date, p_end_date, p_holiday_dates);
end;
$$;

revoke all privileges on function public.banco1_get_balance_days(uuid, date, date, date[]) from public, anon;
grant execute on function public.banco1_get_balance_days(uuid, date, date, date[]) to authenticated;

-- Remova todas as assinaturas que existirem no banco, inclusive versões antigas
-- com a mesma quantidade de argumentos e retorno incompatível.
do $$
declare
  function_record record;
begin
  for function_record in
    select p.oid, pg_get_function_identity_arguments(p.oid) as identity_args
    from pg_proc as p
    join pg_namespace as n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'banco1_get_balance_summary'
      and p.prokind = 'f'
  loop
    execute format(
      'drop function if exists public.banco1_get_balance_summary(%s)',
      function_record.identity_args
    );
  end loop;
end;
$$;

create function public.banco1_get_balance_summary(
  p_profile_id uuid,
  p_start_date date,
  p_end_date date,
  p_holiday_dates date[] default '{}'
)
returns table (
  has_workload boolean,
  first_effective_date date,
  expected_minutes bigint,
  worked_minutes bigint,
  regular_minutes bigint,
  extra_minutes bigint,
  missing_minutes bigint,
  balance_minutes bigint,
  pending_days bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null or not (
    auth.uid() = p_profile_id
    or caller_role = 'diretor'
    or (caller_role = 'supervisor' and private.supervises(p_profile_id, 'BANCO_1'))
  ) then
    raise exception 'Você não tem permissão para consultar este saldo.' using errcode = '42501';
  end if;
  if p_start_date is null or p_end_date is null or p_start_date > p_end_date then
    raise exception 'O intervalo do saldo é inválido.' using errcode = '22023';
  end if;
  return query
    with days as (
      select *
      from private.banco1_balance_days(p_profile_id, p_start_date, p_end_date, p_holiday_dates)
    ),
    first_effective as (
      select private.banco1_first_valid_entry_date(p_profile_id) as first_effective_date
    )
    select coalesce(bool_or(d.workload_defined), false),
           f.first_effective_date,
           coalesce(sum(d.expected_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.worked_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.regular_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.extra_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.missing_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.balance_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(count(*) filter (where d.workload_defined and d.pending and d.entry_date >= f.first_effective_date), 0)::bigint
    from days as d
    cross join first_effective as f;
end;
$$;

revoke all privileges on function public.banco1_get_balance_summary(uuid, date, date, date[]) from public, anon;
grant execute on function public.banco1_get_balance_summary(uuid, date, date, date[]) to authenticated;

create or replace function public.banco1_get_workload_history(p_profile_id uuid)
returns table (
  id uuid,
  source text,
  job_title text,
  effective_from date,
  effective_to date,
  monday_minutes_target integer,
  tuesday_minutes_target integer,
  wednesday_minutes_target integer,
  thursday_minutes_target integer,
  friday_minutes_target integer,
  saturday_minutes_target integer,
  sunday_minutes_target integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  caller_role text := private.module_role('BANCO_1');
begin
  if auth.uid() is null or not (
    auth.uid() = p_profile_id
    or caller_role = 'diretor'
    or (caller_role = 'supervisor' and private.supervises(p_profile_id, 'BANCO_1'))
  ) then
    raise exception 'Você não tem permissão para consultar o histórico de carga.' using errcode = '42501';
  end if;

  return query
    select h.id,
           'JOB_TITLE'::text,
           h.job_title,
           h.effective_from,
           h.effective_to,
           private.banco1_job_title_minutes(h.job_title),
           private.banco1_job_title_minutes(h.job_title),
           private.banco1_job_title_minutes(h.job_title),
           private.banco1_job_title_minutes(h.job_title),
           private.banco1_job_title_minutes(h.job_title),
           0,
           0
    from public.banco1_job_title_history as h
    where h.profile_id = p_profile_id
    union all
    select w.id,
           'SUPERVISOR_EXCEPTION'::text,
           null::text,
           w.valid_from,
           w.valid_to,
           coalesce(w.monday_minutes_target, w.daily_minutes_target),
           coalesce(w.tuesday_minutes_target, w.daily_minutes_target),
           coalesce(w.wednesday_minutes_target, w.daily_minutes_target),
           coalesce(w.thursday_minutes_target, w.daily_minutes_target),
           coalesce(w.friday_minutes_target, w.daily_minutes_target),
           coalesce(w.saturday_minutes_target, 0),
           coalesce(w.sunday_minutes_target, 0)
    from public.workloads as w
    where w.profile_id = p_profile_id
    order by effective_from asc, source asc;
end;
$$;

revoke all privileges on function public.banco1_get_workload_history(uuid) from public, anon;
grant execute on function public.banco1_get_workload_history(uuid) to authenticated;

comment on table public.banco1_job_title_history is
  'Histórico de cargos do Banco 1. A carga é derivada pelo cargo; registros não são apagados.';
comment on function public.banco1_get_balance_days(uuid, date, date, date[]) is
  'Retorna os indicadores diários do Banco 1 calculados pelo PostgreSQL.';
comment on function public.banco1_get_balance_summary(uuid, date, date, date[]) is
  'Agrega saldo, débitos, extras e pendências do Banco 1 sem cálculo numérico no frontend.';

commit;

notify pgrst, 'reload schema';
