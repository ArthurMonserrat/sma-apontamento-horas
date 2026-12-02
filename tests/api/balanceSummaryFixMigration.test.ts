import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const migrationPath = resolve(process.cwd(), 'supabase/migrations/20261202123000_banco1_balance_summary_group_fix.sql')

function readMigration() {
  return readFileSync(migrationPath, 'utf8').toLowerCase()
}

describe('correção da RPC de saldo agregado', () => {
  it('agrega a data do primeiro apontamento sem exigir group by inválido', () => {
    const sql = readMigration()
    expect(sql).toMatch(/^\s*begin;/)
    expect(sql).toMatch(/commit;\s*notify pgrst, 'reload schema';\s*$/)
    expect(sql).toContain('max(f.first_effective_date)')
    expect(sql).not.toContain('select f.first_effective_date,')
  })

  it('mantém a autorização, os status ignorados e a assinatura legada', () => {
    const sql = readMigration()
    expect(sql).toContain('private.banco1_balance_days')
    expect(sql).toContain("caller_role = 'diretor'")
    expect(sql).toContain("private.supervises(p_profile_id, 'banco_1')")
    expect(sql).toContain('drop function if exists public.banco1_get_balance_summary(uuid, date, date)')
    expect(sql).toContain('drop function if exists public.banco1_get_balance_summary(uuid, date, date, date[])')
    expect(sql).toContain('grant execute on function public.banco1_get_balance_summary(uuid, date, date) to authenticated')
    expect(sql).toContain('grant execute on function public.banco1_get_balance_summary(uuid, date, date, date[]) to authenticated')
    expect(sql).not.toMatch(/\b(delete|update)\s+public\./)
  })
})
