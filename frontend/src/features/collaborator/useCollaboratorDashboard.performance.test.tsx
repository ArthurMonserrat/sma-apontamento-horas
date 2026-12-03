// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getMonthKey } from '../../shared/lib/date'
import { SessionContext } from '../session/sessionContext'
import type { DemoSession } from '../session/types'

const mocks = vi.hoisted(() => ({ listByRange: vi.fn(), listVersions: vi.fn(), getCurrent: vi.fn(), listBalanceDays: vi.fn(), getBalanceSummary: vi.fn(), getBalanceStart: vi.fn() }))
const { listByRange, listVersions, getCurrent, listBalanceDays, getBalanceSummary, getBalanceStart } = mocks

vi.mock('../time-entries', () => ({ timeEntryService: { listByRange: mocks.listByRange } }))
vi.mock('../workloads/infrastructure/workloadService', () => ({ workloadService: { listVersions: mocks.listVersions, getCurrent: mocks.getCurrent } }))
vi.mock('../calendar/infrastructure/calendarEventService', () => ({ calendarEventService: { listByRange: vi.fn().mockResolvedValue([]) } }))
vi.mock('../calendar/infrastructure/holidayProvider', () => ({ holidayProvider: { list: vi.fn().mockResolvedValue([]) } }))
vi.mock('./infrastructure/balanceDaysService', () => ({ balanceDaysService: { list: mocks.listBalanceDays }, toDailySummary: vi.fn() }))
vi.mock('../profile/currentAssignment', () => ({ resolveCurrentAssignment: vi.fn().mockResolvedValue(null) }))
vi.mock('./infrastructure/balanceSummaryService', () => ({
  balanceStartService: { get: mocks.getBalanceStart },
  balanceSummaryService: { get: mocks.getBalanceSummary },
  requireBalanceAggregate: (value: unknown) => value,
}))

import { clearDashboardCache, prefetchCollaboratorDashboard, useCollaboratorDashboard } from './useCollaboratorDashboard'
import { notifyDashboardInvalidation } from './dashboardCacheEvents'

const session: DemoSession = {
  id: 'collaborator-1', name: 'Colaborador', role: 'COLLABORATOR', createdAt: '', explicitLoginAt: '', isDemo: false, version: 2, authProvider: 'supabase',
  corporateProfile: { id: 'collaborator-1', email: 'collaborator@example.com', full_name: 'Colaborador', role: 'colaborador', active: true },
}

function entry(entryDate: string) {
  return {
    id: `entry-${entryDate}`, collaboratorId: 'collaborator-1', entryDate, clientName: '', projectCode: 'P-1', activityId: 'activity-1',
    disciplineCode: '—' as const, documentTypeCode: '—', durationMinutes: 60, details: '', assignmentSnapshot: null, status: 'PENDING' as const,
    version: 1, createdAt: `${entryDate}T12:00:00.000Z`, updatedAt: `${entryDate}T12:00:00.000Z`,
  }
}

function Probe({ date, onRender }: { date: string; onRender: (value: ReturnType<typeof useCollaboratorDashboard>) => void }) {
  const value = useCollaboratorDashboard(date, getMonthKey(date))
  onRender(value)
  return <output data-date={value.data?.selectedSummary.date ?? ''} data-month={value.data?.monthSummary.startDate ?? ''} data-loading={String(value.isLoading)} data-refreshing={String(value.isRefreshing)} />
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

describe('cache da Visão geral corporativa', () => {
  let root: Root
  let container: HTMLDivElement
  let latest: ReturnType<typeof useCollaboratorDashboard> | null

  beforeEach(() => {
    clearDashboardCache()
    listVersions.mockResolvedValue([])
    getCurrent.mockResolvedValue(null)
    getBalanceStart.mockResolvedValue('2026-12-01')
    listBalanceDays.mockResolvedValue([])
    getBalanceSummary.mockResolvedValue({ hasWorkload: false, firstEffectiveDate: null, expectedMinutes: 0, workedMinutes: 0, regularMinutes: 0, extraMinutes: 0, missingMinutes: 0, balanceMinutes: 0, pendingDays: 0 })
    listByRange.mockImplementation(async (_id: string, startDate: string) => startDate === '2026-12-01' ? [entry('2026-12-01')] : [])
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    latest = null
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.clearAllMocks()
  })

  it('trocar o dia dentro do mês não chama os serviços nem ativa carregamento', async () => {
    await act(async () => {
      root.render(<SessionContext.Provider value={{ session, profile: null, isLoading: false, signIn: vi.fn(), signOut: vi.fn() }}><Probe date="2026-12-01" onRender={(value) => { latest = value }} /></SessionContext.Provider>)
      await flush()
      await flush()
    })
    const callsBefore = [listByRange.mock.calls.length, listBalanceDays.mock.calls.length, getBalanceSummary.mock.calls.length]

    await act(async () => {
      root.render(<SessionContext.Provider value={{ session, profile: null, isLoading: false, signIn: vi.fn(), signOut: vi.fn() }}><Probe date="2026-12-02" onRender={(value) => { latest = value }} /></SessionContext.Provider>)
      await flush()
    })

    expect([listByRange.mock.calls.length, listBalanceDays.mock.calls.length, getBalanceSummary.mock.calls.length]).toEqual(callsBefore)
    expect(container.querySelector('output')?.dataset.date).toBe('2026-12-02')
    expect(latest?.isLoading).toBe(false)
    expect(latest?.isRefreshing).toBe(false)
  })

  it('reaproveita o prefetch do login e revalida o mês em segundo plano', async () => {
    clearDashboardCache()
    await prefetchCollaboratorDashboard('collaborator-1', true, '2026-12')
    const callsAfterPrefetch = {
      entries: listByRange.mock.calls.length,
      days: listBalanceDays.mock.calls.length,
      summary: getBalanceSummary.mock.calls.length,
    }

    await act(async () => {
      root.render(<SessionContext.Provider value={{ session, profile: null, isLoading: false, signIn: vi.fn(), signOut: vi.fn() }}><Probe date="2026-12-02" onRender={(value) => { latest = value }} /></SessionContext.Provider>)
      await flush()
    })

    expect(listByRange.mock.calls.length).toBeGreaterThan(callsAfterPrefetch.entries)
    expect(listBalanceDays.mock.calls.length).toBeGreaterThan(callsAfterPrefetch.days)
    expect(getBalanceSummary.mock.calls.length).toBeGreaterThan(callsAfterPrefetch.summary)
    expect(latest?.isLoading).toBe(false)
  })

  it('trocar de mês preserva o calendário anterior enquanto a busca chega', async () => {
    let releaseFarMonth!: (value: ReturnType<typeof entry>[]) => void
    const farMonth = new Promise<ReturnType<typeof entry>[]>((resolve) => { releaseFarMonth = resolve })
    listByRange.mockImplementation((_id: string, startDate: string) => startDate === '2027-02-01' ? farMonth : Promise.resolve(startDate === '2026-12-01' ? [entry('2026-12-01')] : []))

    await act(async () => {
      root.render(<SessionContext.Provider value={{ session, profile: null, isLoading: false, signIn: vi.fn(), signOut: vi.fn() }}><Probe date="2026-12-01" onRender={(value) => { latest = value }} /></SessionContext.Provider>)
      await flush()
      await flush()
    })

    await act(async () => {
      root.render(<SessionContext.Provider value={{ session, profile: null, isLoading: false, signIn: vi.fn(), signOut: vi.fn() }}><Probe date="2027-02-01" onRender={(value) => { latest = value }} /></SessionContext.Provider>)
      await flush()
    })

    expect(container.querySelector('output')?.dataset.month).toBe('2026-12-01')
    expect(latest?.isLoading).toBe(false)
    expect(latest?.isRefreshing).toBe(true)

    await act(async () => {
      releaseFarMonth([])
      await flush()
      await flush()
    })
    expect(container.querySelector('output')?.dataset.month).toBe('2027-02-01')
    expect(latest?.isRefreshing).toBe(false)
  })

  it('atualiza a visão geral após uma mutação sem recarregar a página', async () => {
    await act(async () => {
      root.render(<SessionContext.Provider value={{ session, profile: null, isLoading: false, signIn: vi.fn(), signOut: vi.fn() }}><Probe date="2026-12-01" onRender={(value) => { latest = value }} /></SessionContext.Provider>)
      await flush()
      await flush()
    })
    const callsBefore = listByRange.mock.calls.length
    await act(async () => {
      notifyDashboardInvalidation('collaborator-1', ['2026-12-01'])
      await flush()
    })
    expect(listByRange.mock.calls.length).toBeGreaterThan(callsBefore)
    expect(latest?.isLoading).toBe(false)
  })

  it('Visão geral → Novo apontamento → salvar → voltar: mostra cache e revalida sem recarregar', async () => {
    await act(async () => {
      root.render(<SessionContext.Provider value={{ session, profile: null, isLoading: false, signIn: vi.fn(), signOut: vi.fn() }}><Probe date="2026-12-03" onRender={(value) => { latest = value }} /></SessionContext.Provider>)
      await flush(); await flush()
    })
    const callsBefore = listByRange.mock.calls.length
    await act(async () => { root.render(<></>); await flush() })
    let finishSave!: (rows: ReturnType<typeof entry>[]) => void
    const savedRows = new Promise<ReturnType<typeof entry>[]>((resolve) => { finishSave = resolve })
    listByRange.mockImplementation((_id: string, startDate: string) => startDate === '2026-12-01' ? savedRows : Promise.resolve([]))
    notifyDashboardInvalidation('collaborator-1', ['2026-12-03'])

    await act(async () => {
      root.render(<SessionContext.Provider value={{ session, profile: null, isLoading: false, signIn: vi.fn(), signOut: vi.fn() }}><Probe date="2026-12-03" onRender={(value) => { latest = value }} /></SessionContext.Provider>)
      await flush()
    })

    expect(listByRange.mock.calls.length).toBeGreaterThan(callsBefore)
    expect(latest?.data?.selectedEntries).toHaveLength(0)
    expect(latest?.isLoading).toBe(false)

    await act(async () => { finishSave([entry('2026-12-01'), entry('2026-12-03')]); await flush(); await flush() })
    expect(latest?.data?.selectedEntries).toHaveLength(1)
    expect(latest?.data?.selectedEntries[0]?.details).toBe('')
  })
})
