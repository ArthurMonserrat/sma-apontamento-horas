import { describe, expect, it } from 'vitest'
import { getJobTitleLabel, getJobTitleWorkloadMinutes, normalizeJobTitle } from './business'

describe('mapeamento de cargo para carga horária', () => {
  it.each([
    ['Engenheiro', 480],
    ['Desenhista', 480],
    ['Estagiário', 360],
    ['estagiária', 360],
    ['ESTÁGIO', 360],
    ['estagiario', 360],
    ['Estagiário 4h', 240],
    ['Estagiária 4 horas', 240],
    ['estagio 4h', 240],
  ])('%s recebe %i minutos de segunda a sexta', (jobTitle, expectedMinutes) => {
    expect(getJobTitleWorkloadMinutes(jobTitle)).toBe(expectedMinutes)
  })

  it.each([null, '', '   '])('cargo %j usa a jornada padrão de 8 horas', (jobTitle) => {
    expect(getJobTitleWorkloadMinutes(jobTitle)).toBe(480)
  })

  it('normaliza acentos e separadores para comparação', () => {
    expect(normalizeJobTitle('  Estagiária-4h  ')).toBe('estagiaria 4h')
  })

  it('gera rótulos explícitos para os dois tipos de estágio', () => {
    expect(getJobTitleLabel('Estagiário')).toBe('Estagiário (6h)')
    expect(getJobTitleLabel('Estagiário 4h')).toBe('Estagiário 4h (4h)')
    expect(getJobTitleLabel('Engenheiro')).toBe('Engenheiro (8h)')
    expect(getJobTitleLabel(null)).toBe('Cargo não informado (8h)')
  })
})
