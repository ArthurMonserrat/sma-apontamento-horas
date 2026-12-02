-- Verificações pós-aplicação da migration 20261201120000.
-- Somente leitura: execute cada consulta no SQL Editor, sem envolver dados reais em mutações.

select to_regclass('public.banco1_job_title_history') as job_title_history_table;

select routine_schema, routine_name, routine_type
from information_schema.routines
where (routine_schema, routine_name) in (
  ('public', 'banco1_get_balance_days'),
  ('public', 'banco1_get_balance_summary')
)
order by routine_schema, routine_name;

select table_schema, table_name, policyname, cmd, roles, qual, with_check
from pg_policies
where schemaname = 'public'
  and tablename in ('workloads', 'banco1_job_title_history')
order by tablename, policyname;

select n.nspname as schema_name,
       p.proname as function_name,
       pg_get_function_identity_arguments(p.oid) as arguments,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_can_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_can_execute
from pg_proc as p
join pg_namespace as n on n.oid = p.pronamespace
where (n.nspname, p.proname) in (
  ('public', 'banco1_get_balance_days'),
  ('public', 'banco1_get_balance_summary')
)
order by p.proname, arguments;

select conrelid::regclass as table_name, conname, pg_get_constraintdef(oid) as definition
from pg_constraint
where conrelid = 'public.banco1_job_title_history'::regclass
order by conname;

select indexrelid::regclass as index_name
from pg_index
where indrelid = 'public.banco1_job_title_history'::regclass;

select tgname
from pg_trigger
where tgrelid = 'public.profiles'::regclass
  and not tgisinternal
  and tgname = 'banco1_job_title_history_sync';

select count(*) as history_rows,
       count(*) filter (where private.banco1_job_title_minutes(job_title) is not null) as effective_role_rows
from public.banco1_job_title_history;
