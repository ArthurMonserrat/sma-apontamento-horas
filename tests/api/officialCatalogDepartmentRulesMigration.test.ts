import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migrationPath = resolve(process.cwd(), 'supabase/migrations/20261201140000_banco1_official_catalog_departments_holidays.sql')
const baseMigrationPath = resolve(process.cwd(), 'supabase/migrations/20261201130000_banco1_departments_activities_preregistration.sql')
const read = () => readFileSync(migrationPath, 'utf8').toLowerCase()

describe('migration final de catálogo, departamento e feriados', () => {
  it('é uma transação idempotente e recarrega o schema', () => {
    const sql = read()
    expect(sql).toMatch(/^\s*begin;/)
    expect(sql).toMatch(/commit;\s*notify pgrst, 'reload schema';\s*$/)
    expect(sql).toContain('alter table public.profiles add column if not exists department_id uuid')
    expect(sql).toContain('create table if not exists public.banco1_department_history')
    expect(sql).toContain('create table if not exists public.banco1_holidays')
    expect(sql).toContain('on conflict do nothing')
  })

  it('carrega as 161 atividades oficiais com a distribuição confirmada', () => {
    const sql = read()
    expect(sql).toContain("raise exception 'catálogo oficial incompleto: esperado 161")
    expect(sql).toContain("'campo e automação'")
    expect(sql).toMatch(/\('campo', 'campo e automação'\)[\s\S]*\('automação', 'campo e automação'\)/)
    expect(sql).not.toContain("'coorporativo'")
    expect(sql).toContain('corporativo')
    expect(sql).toContain("'apreciação de risco nr-12'")
    expect(sql).toContain("'ausencia_justificada'")
    expect(sql).toContain("'folga_descontada'")
    expect(sql).toMatch(/select count\(\*\)[\s\S]*where id like 'fa-%'/)
  })

  it('resolve atividades pelo departamento do perfil e aceita pessoa sem equipe', () => {
    const sql = read()
    expect(sql).toContain('select p.department_id into caller_department_id')
    expect(sql).toContain('create or replace function public.banco1_get_my_activities()')
    expect(sql).toContain('department_id is null or a.activity_group_id = d.activity_group_id')
    expect(sql).toContain('create trigger banco1_team_department_guard')
  })

  it('limita o catálogo de leitura às atividades ativas para não diretores', () => {
    const sql = readFileSync(baseMigrationPath, 'utf8').toLowerCase()
    expect(sql).toMatch(/get_activity_catalog\(\)[\s\S]*where \(a\.active and g\.active\) or private\.module_role\('banco_1'\) = 'diretor'/)
  })

  it('usa feriados no banco e não recebe datas de feriado do frontend', () => {
    const sql = read()
    expect(sql).toContain('public.banco1_holidays')
    expect(sql).toContain("('2026-01-01'")
    expect(sql).toContain("('2027-12-25'")
    expect(sql).toContain('create function public.banco1_get_balance_days(')
    expect(sql).toMatch(/create function public\.banco1_get_balance_days\(\s*p_profile_id uuid,\s*p_start_date date,\s*p_end_date date\s*\)/)
    expect(sql).not.toContain('p_holiday_dates')
  })

  it('protege tabelas novas e exclui cancelados e rejeitados dos totais', () => {
    const sql = read()
    expect(sql).toContain('alter table public.banco1_department_history enable row level security')
    expect(sql).toContain('alter table public.banco1_holidays enable row level security')
    expect(sql).toContain("e.status not in ('cancelled', 'rejected')")
    expect(sql).not.toMatch(/delete\s+from\s+/i)
    expect(sql).not.toMatch(/drop\s+(?:table|column)\s+/i)
    expect(sql).not.toMatch(/alter table public\.banco1_time_entries/i)
  })

  it('mantém o débito de uma folga descontada aprovada', () => {
    const sql = read()
    expect(sql).toMatch(/when ra\.absence_type = 'folga_descontada' then s\.scheduled_minutes/)
    expect(sql).toMatch(/when ra\.absence_type is not null then 0/)
  })
})
