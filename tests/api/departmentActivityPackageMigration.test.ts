import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const balanceMigration = resolve(process.cwd(), 'supabase/migrations/20261201120000_banco1_role_workloads_and_balance.sql')
const catalogMigration = resolve(process.cwd(), 'supabase/migrations/20261201130000_banco1_departments_activities_preregistration.sql')

const read = (path: string) => readFileSync(path, 'utf8').toLowerCase()

describe('pacote de departamentos, atividades e pré-cadastro', () => {
  it('usa o primeiro apontamento válido como início do saldo', () => {
    const sql = read(balanceMigration)
    expect(sql).toContain('create or replace function private.banco1_first_valid_entry_date')
    expect(sql).toContain("e.status not in ('cancelled', 'rejected')")
    expect(sql).toContain('private.banco1_first_valid_entry_date(p_profile_id)')
    expect(sql).not.toContain('exception when others then')
    expect(sql).not.toContain('raise warning')
    expect(sql).toContain('banco1_job_title_history_select_supervisor')
    expect(sql).toContain('banco1_job_title_history_select_director')
  })

  it('cria o catálogo e as RPCs novas sem tocar banco1_time_entries', () => {
    const sql = read(catalogMigration)
    expect(sql).toMatch(/^\s*begin;/)
    expect(sql).toMatch(/commit;\s*notify pgrst, 'reload schema';\s*$/)
    expect(sql).toContain('create table if not exists public.banco1_departments')
    expect(sql).toContain('create table if not exists public.banco1_activity_groups')
    expect(sql).toContain('create table if not exists public.banco1_activities')
    expect(sql).toContain('create table if not exists public.banco1_department_teams')
    expect(sql).toContain('create table if not exists public.banco1_collaborator_preregistrations')
    expect(sql).toContain("'ausencia_justificada'")
    expect(sql).toContain("'folga_descontada'")
    expect(sql).toContain('banco1_get_my_activities')
    expect(sql).toContain('provision_azure_collaborator')
    expect(sql).not.toMatch(/alter table public\.banco1_time_entries/)
    expect(sql).not.toMatch(/drop (?:trigger|policy|constraint)[^;]*on public\.banco1_time_entries/)
  })

  it('protege as tabelas novas e classifica ausências no cálculo SQL', () => {
    const sql = read(catalogMigration)
    for (const table of ['banco1_activity_groups', 'banco1_activities', 'banco1_departments', 'banco1_department_teams', 'banco1_collaborator_preregistrations']) {
      expect(sql).toContain(`alter table public.${table} enable row level security`)
    }
    expect(sql).toContain("activity_type in ('trabalho', 'ausencia_justificada', 'folga_descontada')")
    expect(sql).toContain("private.banco1_activity_type(e.activity_id) in ('ausencia_justificada', 'folga_descontada')")
    expect(sql).toContain("e.status not in ('cancelled', 'rejected')")
    expect(sql).toContain("private.module_role('banco_1') <> 'diretor'")
    expect(sql).not.toMatch(/delete\s+from\s+/i)
    expect(sql).not.toMatch(/drop\s+(?:table|column)\s+/i)
  })
})
