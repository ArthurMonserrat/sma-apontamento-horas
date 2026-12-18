import { describe, expect, it } from 'vitest'
import { createEmptyCorporateHistoryState, summaryFromDatabase } from './useTimeEntryHistory'

describe('estado vazio do histórico corporativo', () => {
  it('não transforma a ausência de apontamentos em erro demonstrativo', () => {
    expect(createEmptyCorporateHistoryState()).toEqual({
      rows: [],
      nextCursor: null,
      total: 0,
      periodSummary: null,
      periodEvents: [],
      isLoading: false,
      error: null,
    })
  })
})

describe('resumo corporativo do histórico', () => {
  it('usa diretamente os agregados e indicadores diários retornados pelo banco', () => {
    const result = summaryFromDatabase({
      hasWorkload: true,
      firstEffectiveDate: '2026-11-01',
      expectedMinutes: 960,
      workedMinutes: 1020,
      regularMinutes: 960,
      extraMinutes: 60,
      missingMinutes: 0,
      balanceMinutes: 60,
      pendingDays: 2,
    }, [{
      date: '2026-11-03',
      workloadDefined: true,
      workloadSource: 'JOB_TITLE',
      jobTitle: 'Engenheiro',
      effectiveFrom: '2026-11-01',
      expectedMinutes: 480,
      workedMinutes: 510,
      regularMinutes: 480,
      extraMinutes: 30,
      missingMinutes: 0,
      balanceMinutes: 30,
      isFuture: false,
      isHoliday: false,
      absenceType: null,
      pending: false,
      balanceStarted: true,
    }], '2026-11-01', '2026-11-30', '2026-11-30')

    expect(result).toMatchObject({
      expectedMinutes: 960,
      workedMinutes: 1020,
      extraMinutes: 60,
      realBalanceMinutes: 60,
      pendingDays: 2,
    })
    expect(result.days[0]).toMatchObject({ expectedMinutes: 480, workedMinutes: 510, balanceMinutes: 30 })
  })
})
