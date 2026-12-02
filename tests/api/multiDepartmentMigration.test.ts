import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migration = resolve(process.cwd(), 'supabase/migrations/20261202120000_banco1_multi_department_preregistration.sql')

describe('migration de departamentos N:N e pré-cadastro final', () => {
  it('cria vínculo atual e histórico sem remover o legado', () => {
    const sql = readFileSync(migration, 'utf8').toLowerCase()
    expect(sql).toMatch(/^\s*begin;/)
    expect(sql).toContain('create table if not exists public.banco1_profile_departments')
    expect(sql).toContain('create table if not exists public.banco1_profile_department_history')
    expect(sql).toContain('effective_from date not null')
    expect(sql).toContain('unit text')
    expect(sql).toContain('on conflict (profile_id, department_id, effective_from) do nothing')
    expect(sql).not.toMatch(/drop\s+column\s+department_id/)
    expect(sql).toMatch(/commit;\s*notify pgrst, 'reload schema';\s*$/)
  })

  it('resolve a união de atividades por todos os departamentos ativos', () => {
    const sql = readFileSync(migration, 'utf8').toLowerCase()
    expect(sql).toMatch(/create (or replace )?function public\.banco1_get_my_activities\(\)/)
    expect(sql).toMatch(/banco1_profile_departments[\s\S]*join public\.banco1_departments/)
    expect(sql).toContain('department_name')
    expect(sql).toContain('department_defined')
  })

  it('faz fallback de JIT por nome normalizado somente quando único', () => {
    const sql = readFileSync(migration, 'utf8').toLowerCase()
    expect(sql).toContain('banco1_normalize_person_name')
    expect(sql).toContain('name_candidate_count = 1')
    expect(sql).toContain('preferred_username')
    expect(sql).toContain('userprincipalname')
  })

  it('protege vínculo/histórico e RPCs com grants mínimos', () => {
    const sql = readFileSync(migration, 'utf8').toLowerCase()
    for (const table of ['banco1_profile_departments', 'banco1_profile_department_history']) expect(sql).toContain(`alter table public.${table} enable row level security`)
    expect(sql).toContain('revoke all privileges on table public.banco1_profile_departments,')
    expect(sql).toContain('public.banco1_profile_department_history')
    expect(sql).toContain('grant execute on function public.banco1_get_my_activities() to authenticated')
    expect(sql).not.toMatch(/delete\s+from\s+/i)
  })
})
