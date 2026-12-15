-- Pós-verificações somente leitura da migration de funções do supervisor.

select table_name,column_name,data_type,is_nullable,column_default
from information_schema.columns
where table_schema='public' and table_name in ('workloads','banco1_supervisor_team_change_history')
  and (table_name<>'workloads' or column_name in ('exception_type','created_by','ended_by','ended_at','cancelled_by','cancelled_at'))
order by table_name,ordinal_position;

select schemaname,tablename,policyname,cmd,roles,qual,with_check
from pg_policies
where schemaname='public' and tablename in ('workloads','banco1_supervisor_team_change_history')
order by tablename,policyname;

select n.nspname as schema_name,p.proname as function_name,
  pg_get_function_identity_arguments(p.oid) as arguments,p.prosecdef as security_definer,
  p.proconfig as function_settings,
  has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
  has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where (n.nspname='public' and p.proname in (
  'banco1_get_effective_workload','banco1_list_workload_exceptions','banco1_save_workload_exception',
  'banco1_close_workload_exception','banco1_remove_workload_exception','banco1_supervisor_team_candidates',
  'banco1_supervisor_add_team_member','banco1_supervisor_create_preregistration',
  'banco1_supervisor_remove_team_member','banco1_get_team_balance_days'
)) or (n.nspname='private' and p.proname in ('banco1_effective_workload','supervises','is_team_supervisor'))
order by n.nspname,p.proname,arguments;

select has_table_privilege('authenticated','public.workloads','SELECT') as authenticated_can_read_workloads,
  has_table_privilege('authenticated','public.workloads','INSERT') as authenticated_can_insert_workloads,
  has_table_privilege('authenticated','public.workloads','UPDATE') as authenticated_can_update_workloads,
  has_table_privilege('authenticated','public.workloads','DELETE') as authenticated_can_delete_workloads,
  relrowsecurity as workloads_rls_enabled
from pg_class where oid='public.workloads'::regclass;

select left_row.profile_id,left_row.exception_type,left_row.id as first_exception,right_row.id as second_exception
from public.workloads left_row
join public.workloads right_row on right_row.profile_id=left_row.profile_id
  and right_row.exception_type=left_row.exception_type and right_row.id>left_row.id
  and right_row.cancelled_at is null
where left_row.cancelled_at is null
  and daterange(left_row.valid_from,coalesce(left_row.valid_to,'infinity'::date),'[]')
      && daterange(right_row.valid_from,coalesce(right_row.valid_to,'infinity'::date),'[]')
order by left_row.profile_id,left_row.exception_type;

select relrowsecurity as audit_rls_enabled
from pg_class where oid='public.banco1_supervisor_team_change_history'::regclass;

do $$
declare supervisor_check text;
  workload_guard_check text;
begin
  select pg_get_functiondef('private.supervises(uuid,text)'::regprocedure) into supervisor_check;
  if position('t.supervisor_id = auth.uid()' in supervisor_check)=0
     or position('team_supervisors' in supervisor_check)=0
     or position('m.active' in supervisor_check)=0
     or position('t.active' in supervisor_check)=0 then
    raise exception 'private.supervises não limita supervisor principal/adicional a equipes e membros ativos.';
  end if;
  select pg_get_functiondef('private.banco1_workloads_guard()'::regprocedure) into workload_guard_check;
  if position('coalesce(other.exception_type' in workload_guard_check)=0
     or position('coalesce(new.exception_type' in workload_guard_check)=0 then
    raise exception 'O trigger workloads_guard não separa sobreposição por tipo de exceção.';
  end if;
  if has_table_privilege('authenticated','public.workloads','INSERT')
     or has_table_privilege('authenticated','public.workloads','UPDATE')
     or has_table_privilege('authenticated','public.workloads','DELETE') then
    raise exception 'authenticated ainda tem escrita direta em workloads.';
  end if;
end;
$$;
