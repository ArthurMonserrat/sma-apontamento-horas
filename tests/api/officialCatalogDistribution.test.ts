import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const sql = readFileSync(resolve(process.cwd(), 'supabase/migrations/20261201140000_banco1_official_catalog_departments_holidays.sql'), 'utf8').toLocaleLowerCase()

describe('catálogo oficial do DOCX', () => {
  it('mantém a distribuição 11/69/60/21 e a ordem por prefixo estável', () => {
    expect((sql.match(/\('fa-\d{3}'/g) ?? []).length).toBe(11)
    expect((sql.match(/\('est-\d{3}'/g) ?? []).length).toBe(69)
    expect((sql.match(/\('proj-\d{3}'/g) ?? []).length).toBe(60)
    expect((sql.match(/\('civil-\d{3}'/g) ?? []).length).toBe(21)
    expect(sql).toContain("('fa-001'")
    expect(sql).toContain("('fa-011'")
    expect(sql).toContain("('est-001'")
    expect(sql).toContain("('est-069'")
    expect(sql).toContain("('proj-001'")
    expect(sql).toContain("('proj-060'")
    expect(sql).toContain("('civil-001'")
    expect(sql).toContain("('civil-021'")
  })

  it('preserva as 12 duplicidades por grupo e aplica as correções acordadas', () => {
    const duplicates = [
      'autodiagnóstico pnrs', 'especificação técnica', 'folha de dados', 'capex',
      'critérios e premissas de projetos', 'engenharia do proprietário', 'levantamento de campo',
      'memorial descritivo', 'memória de cálculo', 'modelo 3d', 'parecer técnico', 'planilha de quantidade',
    ]
    for (const activity of duplicates) expect(sql).toContain(activity)
    expect(sql).not.toContain('coorporativo')
    expect(sql).toContain('corporativo')
    expect(sql).toContain('apreciação de risco nr-12')
    expect(sql).not.toContain('aparência de risco nr-12')
  })
})
