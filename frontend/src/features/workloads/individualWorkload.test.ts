import { describe, expect, it } from 'vitest'
import { calculateDaySummary } from '../calendar/domain'
import { resolveEntryDateBlock } from '../calendar/entryDatePolicy'
import { getBaseExpectedMinutes, getWorkloadForDate } from './domain'
import type { WorkloadVersion } from './types'
import type { TimeEntry } from '../time-entries/types'

const workload: WorkloadVersion = {
  id: 'workload-1', collaboratorId: 'collaborator-1', dailyMinutes: 480,
  weekdayMinutes: { monday: 480, tuesday: 450, wednesday: 480, thursday: 420, friday: 360 },
  effectiveFrom: '2026-11-01', status: 'APPROVED', createdAt: '2026-10-01T12:00:00.000Z', approvedAt: '2026-10-01T12:00:00.000Z',
}

const entry = (date: string, durationMinutes: number): TimeEntry => ({
  id: `entry-${date}`, collaboratorId: 'collaborator-1', entryDate: date,
  clientName: 'Cliente', projectCode: 'P-1', activityId: 'A-1', disciplineCode: '—', documentTypeCode: '—',
  durationMinutes, details: '', assignmentSnapshot: null, status: 'ACTIVE', version: 1,
  createdAt: `${date}T12:00:00.000Z`, updatedAt: `${date}T12:00:00.000Z`,
})

describe('carga individual semanal', () => {
  it('usa o minuto configurado para o dia da semana', () => {
    expect(getBaseExpectedMinutes('2026-11-02', [workload])).toBe(480)
    expect(getBaseExpectedMinutes('2026-11-03', [workload])).toBe(450)
    expect(getBaseExpectedMinutes('2026-11-06', [workload])).toBe(360)
  })

  it('mantém a versão anterior antes da vigência da nova carga', () => {
    const newer = { ...workload, id: 'workload-2', effectiveFrom: '2026-11-10', weekdayMinutes: { ...workload.weekdayMinutes, monday: 300 } }
    expect(getWorkloadForDate([workload, newer], '2026-11-09')?.id).toBe('workload-1')
    expect(getBaseExpectedMinutes('2026-11-10', [workload, newer])).toBe(450)
  })

  it('não cria saldo quando a carga ainda não existe', () => {
    const summary = calculateDaySummary({ date: '2026-10-30', today: '2026-10-30', collaboratorId: 'collaborator-1', entries: [entry('2026-10-30', 480)], events: [], workloadVersions: [workload] })
    expect(summary).toMatchObject({ workloadDefined: false, workedMinutes: 480, expectedMinutes: 0, balanceMinutes: 0, extraMinutes: 0, visualState: 'NO_WORKLOAD' })
  })

  it.each(['2026-11-07', '2026-11-08'])('conta apontamento no %s como extra, sem bloquear', (date) => {
    const summary = calculateDaySummary({ date, today: date, collaboratorId: 'collaborator-1', entries: [entry(date, 120)], events: [], workloadVersions: [workload] })
    expect(summary).toMatchObject({ workloadDefined: true, expectedMinutes: 0, workedMinutes: 120, extraMinutes: 120, balanceMinutes: 120 })
  })

  it('não bloqueia feriado no formulário/política de data', () => {
    expect(resolveEntryDateBlock('2026-11-20', [{ id: 'holiday', collaboratorId: 'collaborator-1', type: 'HOLIDAY', startDate: '2026-11-20', endDate: '2026-11-20', title: 'Feriado', source: 'DEMO', createdAt: '2026-11-01T00:00:00.000Z' }])).toEqual({ blocked: false })
  })
})
