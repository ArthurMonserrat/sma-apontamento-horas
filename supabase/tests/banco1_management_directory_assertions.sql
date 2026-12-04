-- Verificações pós-aplicação da migration 20261204120000.
-- A primeira parte é somente leitura. Os testes com claims devem ser feitos em
-- transação controlada e revertida, usando ids de contas de teste autorizadas.

select table_name, column_name, data_type, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name in ('team_members', 'team_supervisors', 'banco1_team_membership_history')
  and column_name in ('active', 'left_at', 'ended_at', 'team_id', 'profile_id', 'department_id', 'started_at', 'event_type')
order by table_name, column_name;

select schemaname, tablename, policyname, cmd, roles, qual
from pg_policies
where schemaname = 'public' and tablename in ('team_supervisors', 'teams', 'team_members', 'banco1_team_membership_history')
order by tablename, policyname;

select n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) as arguments,
       p.prosecdef as security_definer, p.proconfig as function_settings,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated_execute,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon_execute
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where (n.nspname = 'public' and p.proname in (
  'banco1_people', 'banco1_save_team_directory', 'banco1_set_profile_departments',
  'banco1_set_preregistration_departments', 'banco1_save_team',
  'banco1_save_team_with_preregistrations', 'banco1_get_team_balance_days'
)) or (n.nspname = 'private' and p.proname in ('is_team_supervisor', 'supervises', 'banco1_archive_team_memberships'))
order by n.nspname, p.proname;

select indexname, indexdef
from pg_indexes
where schemaname = 'public' and indexname = 'team_supervisors_active_profile_idx';

select count(*) filter (where active) as active_team_supervisors,
       count(*) filter (where not active) as historical_team_supervisors
from public.team_supervisors;

select count(*) filter (where active) as active_memberships,
       count(*) filter (where not active and left_at is not null) as ended_memberships_with_date
from public.team_members where module = 'BANCO_1';

do $$
declare
  people_definition text := pg_get_functiondef('public.banco1_people()'::regprocedure);
  preregistration_definition text := pg_get_functiondef('public.banco1_upsert_preregistration_v2(uuid,text,text,text,text,jsonb)'::regprocedure);
begin
  if position('t.id' in people_definition) > 0 then
    raise exception 'banco1_people referencia coluna inexistente t.id no alias lateral';
  end if;
  if position('t.team_id' in people_definition) = 0 then
    raise exception 'banco1_people deve retornar e usar t.team_id';
  end if;
  if position('item record;' in preregistration_definition) > 0
     and position('as item(value)' in preregistration_definition) > 0 then
    raise exception 'banco1_upsert_preregistration_v2 reutiliza item como variável e alias';
  end if;
end;
$$;
