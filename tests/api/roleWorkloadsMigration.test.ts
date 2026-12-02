import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migrationPath = resolve(process.cwd(), 'supabase/migrations/20261201120000_banco1_role_workloads_and_balance.sql')

function readMigration() {
  return readFileSync(migrationPath, 'utf8').toLowerCase()
}

describe('migration de cargos, exceções e saldo do Banco 1', () => {
  it('é transacional, idempotente e recarrega o schema ao final', () => {
    const sql = readMigration()
    expect(sql).toMatch(/^\s*begin;/)
    expect(sql).toMatch(/commit;\s*notify pgrst, 'reload schema';\s*$/)
    expect(sql).toContain('create table if not exists public.banco1_job_title_history')
    expect(sql).toContain('if not exists (')
    expect(sql).toContain('drop trigger if exists')
    expect(sql).toContain('drop function if exists public.banco1_get_balance_summary')
  })

  it('cria o snapshot inicial a partir do primeiro apontamento válido sem alterar tabelas existentes', () => {
    const sql = readMigration()
    expect(sql).toMatch(/insert into public\.banco1_job_title_history[\s\S]*from public\.profiles[\s\S]*min\(e\.entry_date\)::date/)
    expect(sql).toContain("e.status not in ('cancelled', 'rejected')")
    expect(sql).toContain('on conflict (profile_id, effective_from) do nothing')
    expect(sql).not.toMatch(/\bdelete\s+from\s+public\.(profiles|workloads|banco1_time_entries)/)
    expect(sql).not.toMatch(/\bupdate\s+public\.(profiles|workloads|banco1_time_entries)/)
    expect(sql).not.toMatch(/drop\s+(?:table|column)\s+public\.(?:profiles|workloads|banco1_time_entries)/)
  })

  it('centraliza variações de cargo no SQL e usa 8h quando o cargo está vazio', () => {
    const sql = readMigration()
    expect(sql).toMatch(/create or replace function private\.banco1_job_title_minutes\(job_title text\)/)
    expect(sql).toMatch(/translate\(/)
    expect(sql).toMatch(/estagiario[\s\S]*estagiaria[\s\S]*estagio/)
    expect(sql).toMatch(/240[\s\S]*360[\s\S]*480/)
    expect(sql).toMatch(/if normalized = '' then[\s\S]*return 480/)
  })

  it('define as RPCs protegidas para dias e resumo agregado', () => {
    const sql = readMigration()
    expect(sql).toContain('create or replace function public.banco1_get_balance_days(')
    expect(sql).toContain('create function public.banco1_get_balance_summary(')
    expect(sql).toMatch(/security definer[\s\S]*set search_path = ''/)
    expect(sql).toMatch(/auth\.uid\(\)[\s\S]*private\.module_role\('banco_1'\)/)
    expect(sql).toMatch(/grant execute on function public\.banco1_get_balance_days[\s\S]*to authenticated/)
    expect(sql).toMatch(/grant execute on function public\.banco1_get_balance_summary[\s\S]*to authenticated/)
    expect(sql).toMatch(/revoke all privileges on function public\.banco1_get_balance_days[\s\S]*from public, anon/)
    expect(sql).toMatch(/revoke all privileges on function public\.banco1_get_balance_summary[\s\S]*from public, anon/)
    expect(sql).toContain('create or replace function public.banco1_get_workload_history(')
  })

  it('aplica as regras de datas, ausências e status dos apontamentos no banco', () => {
    const sql = readMigration()
    expect(sql).toContain("e.status not in ('cancelled', 'rejected')")
    expect(sql).toMatch(/entry_date < private\.banco1_today\(\)/)
    expect(sql).toMatch(/sum\(d\.worked_minutes\) filter \(where d\.workload_defined and d\.entry_date < private\.banco1_today\(\)[\s\S]*d\.entry_date >= f\.first_effective_date\)/)
    expect(sql).toMatch(/banco1_time_off_requests[\s\S]*status = 'approved'/)
    expect(sql).toMatch(/extract\(isodow from/)
    expect(sql).toMatch(/holiday_dates/)
  })

  it('mantém as políticas de workloads com leitura própria e gestão por escopo', () => {
    const sql = readMigration()
    expect(sql).toContain('create policy workloads_select_own on public.workloads')
    expect(sql).toContain('create policy workloads_select_supervisor_team on public.workloads')
    expect(sql).toContain('create policy workloads_select_director on public.workloads')
    expect(sql).toContain('create policy workloads_insert_management on public.workloads')
    expect(sql).toContain('create policy workloads_update_management on public.workloads')
    expect(sql).toContain("private.supervises(profile_id, 'banco_1')")
    expect(sql).toContain("private.module_role('banco_1') = 'diretor'")
  })

  it('propaga falhas do histórico de cargo e não as transforma em warning', () => {
    const sql = readMigration()
    expect(sql).not.toContain('exception when others then')
    expect(sql).not.toContain('raise warning')
    expect(sql).toContain('insert into public.banco1_job_title_history')
  })

  it('não recria nem altera triggers, constraints ou políticas de banco1_time_entries', () => {
    const sql = readMigration()
    expect(sql).not.toMatch(/alter table public\.banco1_time_entries/)
    expect(sql).not.toMatch(/drop (?:trigger|policy|constraint)[^;]*on public\.banco1_time_entries/)
    expect(sql).not.toMatch(/create trigger[^;]*on public\.banco1_time_entries/)
  })
})
