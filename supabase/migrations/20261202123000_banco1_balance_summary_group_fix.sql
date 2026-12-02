begin;

drop function if exists public.banco1_get_balance_summary(uuid, date, date, date[]);
drop function if exists public.banco1_get_balance_summary(uuid, date, date);

create function public.banco1_get_balance_summary(
  p_profile_id uuid,
  p_start_date date,
  p_end_date date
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
      select * from private.banco1_balance_days(p_profile_id, p_start_date, p_end_date)
    ),
    first_effective as (
      select private.banco1_first_valid_entry_date(p_profile_id) as first_effective_date
    )
    select coalesce(bool_or(d.workload_defined), false),
           max(f.first_effective_date),
           coalesce(sum(d.expected_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.worked_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.regular_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.extra_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.missing_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(sum(d.balance_minutes) filter (where d.workload_defined and d.entry_date < private.banco1_today() and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint,
           coalesce(count(*) filter (where d.workload_defined and d.pending and f.first_effective_date is not null and d.entry_date >= f.first_effective_date), 0)::bigint
    from days as d cross join first_effective as f;
end;
$$;

revoke all privileges on function public.banco1_get_balance_summary(uuid, date, date) from public, anon;
grant execute on function public.banco1_get_balance_summary(uuid, date, date) to authenticated;

create function public.banco1_get_balance_summary(
  p_profile_id uuid,
  p_start_date date,
  p_end_date date,
  p_legacy_holiday_dates date[]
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
language sql
stable
security definer
set search_path = ''
as $$
  select *
  from public.banco1_get_balance_summary(p_profile_id, p_start_date, p_end_date);
$$;

revoke all privileges on function public.banco1_get_balance_summary(uuid, date, date, date[]) from public, anon;
grant execute on function public.banco1_get_balance_summary(uuid, date, date, date[]) to authenticated;

commit;
notify pgrst, 'reload schema';
