begin;

-- Banco 1: carga semanal por colaborador, com histórico por vigência.
-- Esta migration é idempotente e não altera nem apaga linhas existentes.

do $$
begin
  if to_regclass('public.workloads') is null then
    raise exception 'A tabela public.workloads precisa existir antes desta migration.';
  end if;
  if to_regprocedure('private.supervises(uuid,text)') is null
     or to_regprocedure('private.module_role(text)') is null then
    raise exception 'Aplique as migrations de equipes e acessos do Banco 1 antes desta migration.';
  end if;
end;
$$;

alter table public.workloads
  add column if not exists monday_minutes_target integer,
  add column if not exists tuesday_minutes_target integer,
  add column if not exists wednesday_minutes_target integer,
  add column if not exists thursday_minutes_target integer,
  add column if not exists friday_minutes_target integer,
  add column if not exists saturday_minutes_target integer,
  add column if not exists sunday_minutes_target integer;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'workloads_monday_minutes_valid') then
    alter table public.workloads add constraint workloads_monday_minutes_valid check (monday_minutes_target is null or monday_minutes_target between 0 and 1440);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'workloads_tuesday_minutes_valid') then
    alter table public.workloads add constraint workloads_tuesday_minutes_valid check (tuesday_minutes_target is null or tuesday_minutes_target between 0 and 1440);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'workloads_wednesday_minutes_valid') then
    alter table public.workloads add constraint workloads_wednesday_minutes_valid check (wednesday_minutes_target is null or wednesday_minutes_target between 0 and 1440);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'workloads_thursday_minutes_valid') then
    alter table public.workloads add constraint workloads_thursday_minutes_valid check (thursday_minutes_target is null or thursday_minutes_target between 0 and 1440);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'workloads_friday_minutes_valid') then
    alter table public.workloads add constraint workloads_friday_minutes_valid check (friday_minutes_target is null or friday_minutes_target between 0 and 1440);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'workloads_saturday_is_zero') then
    alter table public.workloads add constraint workloads_saturday_is_zero check (saturday_minutes_target is null or saturday_minutes_target = 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'workloads_sunday_is_zero') then
    alter table public.workloads add constraint workloads_sunday_is_zero check (sunday_minutes_target is null or sunday_minutes_target = 0);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'workloads_weekday_has_minutes') then
    alter table public.workloads add constraint workloads_weekday_has_minutes check (
      coalesce(monday_minutes_target, daily_minutes_target) > 0
      or coalesce(tuesday_minutes_target, daily_minutes_target) > 0
      or coalesce(wednesday_minutes_target, daily_minutes_target) > 0
      or coalesce(thursday_minutes_target, daily_minutes_target) > 0
      or coalesce(friday_minutes_target, daily_minutes_target) > 0
    );
  end if;
end;
$$;

create index if not exists workloads_profile_valid_from_idx
  on public.workloads (profile_id, valid_from desc);

create or replace function private.banco1_workloads_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.valid_to is not null and new.valid_to < new.valid_from then
    raise exception 'A data final da carga não pode ser anterior à vigência.' using errcode = '22023';
  end if;
  if exists (
    select 1
    from public.workloads as other
    where other.id <> new.id
      and other.profile_id = new.profile_id
      and daterange(other.valid_from, coalesce(other.valid_to, 'infinity'::date), '[]')
          && daterange(new.valid_from, coalesce(new.valid_to, 'infinity'::date), '[]')
  ) then
    raise exception 'As vigências de um colaborador não podem se sobrepor.' using errcode = '23P01';
  end if;
  if coalesce(new.saturday_minutes_target, 0) <> 0 or coalesce(new.sunday_minutes_target, 0) <> 0 then
    raise exception 'Sábado e domingo devem permanecer com jornada prevista zero.' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists banco1_workloads_guard on public.workloads;
create trigger banco1_workloads_guard
before insert or update on public.workloads
for each row execute function private.banco1_workloads_guard();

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

-- A migration anterior usa a mesma assinatura com um retorno diferente. O
-- PostgreSQL não permite CREATE OR REPLACE quando mudam os OUT parameters;
-- remova explicitamente a versão intermediária antes de substituí-la. A
-- migration 20261202123000 cria a versão final com todas as colunas.
drop function if exists public.banco1_get_balance_summary(uuid, date, date, date[]);

create or replace function public.banco1_get_balance_summary(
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
  with first_load as (
    select min(w.valid_from)::date as first_effective_date
    from public.workloads as w
    where w.profile_id = p_profile_id
  ),
  days as (
    select generated::date as entry_date
    from generate_series(p_start_date, p_end_date, interval '1 day') as generated
  ),
  daily_workload as (
    select d.entry_date,
      (w.id is not null) as workload_defined,
      case
        when d.entry_date = any(coalesce(p_holiday_dates, '{}')) then 0
        else case extract(isodow from d.entry_date)
          when 1 then coalesce(w.monday_minutes_target, w.daily_minutes_target)
          when 2 then coalesce(w.tuesday_minutes_target, w.daily_minutes_target)
          when 3 then coalesce(w.wednesday_minutes_target, w.daily_minutes_target)
          when 4 then coalesce(w.thursday_minutes_target, w.daily_minutes_target)
          when 5 then coalesce(w.friday_minutes_target, w.daily_minutes_target)
          else 0
        end
      end::bigint as expected_minutes
    from days as d
    left join lateral (
      select w.*
      from public.workloads as w
      where w.profile_id = p_profile_id
        and w.valid_from <= d.entry_date
        and (w.valid_to is null or w.valid_to >= d.entry_date)
      order by w.valid_from desc
      limit 1
    ) as w on true
  ),
  entries_by_day as (
    select e.entry_date, sum(e.duration_minutes)::bigint as worked_minutes
    from public.banco1_time_entries as e
    where e.collaborator_id = p_profile_id
      and e.entry_date between p_start_date and p_end_date
        and e.status not in ('CANCELLED', 'REJECTED')
    group by e.entry_date
  ),
  totals as (
    select
      count(dw.entry_date) filter (where dw.workload_defined)::bigint > 0 as has_workload,
      coalesce(sum(dw.expected_minutes), 0)::bigint as expected_minutes,
      coalesce(sum(coalesce(ed.worked_minutes, 0)), 0)::bigint as worked_minutes,
      coalesce(sum(least(coalesce(ed.worked_minutes, 0), dw.expected_minutes)), 0)::bigint as regular_minutes,
      coalesce(sum(greatest(coalesce(ed.worked_minutes, 0) - dw.expected_minutes, 0)), 0)::bigint as extra_minutes,
      coalesce(sum(greatest(dw.expected_minutes - coalesce(ed.worked_minutes, 0), 0)), 0)::bigint as missing_minutes,
      count(*) filter (where dw.expected_minutes > 0 and coalesce(ed.worked_minutes, 0) = 0 and dw.entry_date <= current_date)::bigint as pending_days
    from daily_workload as dw
    left join entries_by_day as ed on ed.entry_date = dw.entry_date
    where dw.workload_defined
  )
  select totals.has_workload, first_load.first_effective_date, totals.expected_minutes,
    totals.worked_minutes, totals.regular_minutes, totals.extra_minutes,
    totals.missing_minutes, totals.pending_days
  from totals cross join first_load;
end;
$$;

revoke all privileges on function public.banco1_get_balance_summary(uuid, date, date, date[]) from public, anon;
grant execute on function public.banco1_get_balance_summary(uuid, date, date, date[]) to authenticated;

comment on table public.workloads is 'Banco 1: versões de carga por colaborador. Os minutos de segunda a sexta são configuráveis; sábado e domingo são zero.';
comment on function public.banco1_get_balance_summary(uuid, date, date, date[]) is 'Agrega saldo de um colaborador a partir das versões de carga vigentes, sem cálculo diário no navegador.';

commit;

notify pgrst, 'reload schema';
