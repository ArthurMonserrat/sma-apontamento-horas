// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkloadSummaryCard } from './WorkloadSummaryCard'

const { getEffective } = vi.hoisted(() => ({ getEffective: vi.fn() }))
vi.mock('../workloads/infrastructure/workloadService', () => ({ workloadService: { getEffective } }))

describe('WorkloadSummaryCard', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
    getEffective.mockResolvedValue({ source: 'JOB_TITLE', jobTitle: 'Estagiário', dailyMinutes: 360, weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 }, effectiveFrom: '2026-10-13' })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.clearAllMocks()
  })

  it('exibe carga, origem e vigência retornadas do banco', async () => {
    await act(async () => {
      root.render(<WorkloadSummaryCard collaboratorId="collaborator-1" />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(container.textContent).toContain('Estagiário (6h)')
    expect(container.textContent).toContain('06:00 por dia útil')
    expect(container.textContent).toContain('derivada do cargo')
    expect(container.textContent).toContain('2026-10-13')
  })

  it('mostra o estado sem carga sem fabricar saldo', async () => {
    getEffective.mockResolvedValue(null)
    await act(async () => {
      root.render(<WorkloadSummaryCard collaboratorId="collaborator-1" />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(container.textContent).toContain('Carga horária ainda não definida pelo supervisor.')
  })
})
