// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkloadSummaryCard } from './WorkloadSummaryCard'

const { getEffective } = vi.hoisted(() => ({ getEffective: vi.fn() }))
vi.mock('../workloads/infrastructure/workloadExceptionService', () => ({ workloadExceptionService: { getEffective } }))

describe('WorkloadSummaryCard', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
    getEffective.mockResolvedValue({ workloadDefined: true, source: 'JOB_TITLE', jobTitle: 'Estagiário', weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 }, effectiveFrom: '2026-10-13' })
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.clearAllMocks()
  })

  it('destaca a carga vigente do cargo e formata a data em padrão brasileiro', async () => {
    await act(async () => {
      root.render(<WorkloadSummaryCard collaboratorId="collaborator-1" />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(container.textContent).toContain('6h por dia útil · definida pelo cargo')
    expect(container.textContent).toContain('Cargo: Estagiário, padrão 6h.')
  })

  it('destaca a exceção individual e mantém o cargo padrão em texto menor', async () => {
    getEffective.mockResolvedValue({ workloadDefined: true, source: 'SUPERVISOR_EXCEPTION', jobTitle: null, weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 }, effectiveFrom: '2026-12-21' })
    await act(async () => {
      root.render(<WorkloadSummaryCard collaboratorId="collaborator-1" jobTitle="Desenhista/Auxiliar" />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(container.textContent).toContain('6h por dia útil')
    expect(container.textContent).toContain('Exceção individual desde 21/12/2026.')
    expect(container.textContent).toContain('Cargo: Desenhista/Auxiliar, padrão 8h.')
  })

  it('destaca a carga contratual e a data de vigência', async () => {
    getEffective.mockResolvedValue({ workloadDefined: true, source: 'CONTRACTUAL', jobTitle: 'Desenhista/Auxiliar', weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 }, effectiveFrom: '2026-10-01' })
    await act(async () => {
      root.render(<WorkloadSummaryCard collaboratorId="collaborator-1" />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(container.textContent).toContain('6h por dia útil · carga contratual desde 01/10/2026')
    expect(container.textContent).toContain('Cargo: Desenhista/Auxiliar, padrão 8h.')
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
