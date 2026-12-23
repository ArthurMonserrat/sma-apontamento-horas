// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { WorkloadManagementPanel } from './WorkloadManagementPanel'

const { list, getEffective, preview, save, close, removeFuture, getContractContext } = vi.hoisted(() => ({
  list: vi.fn(), getEffective: vi.fn(), preview: vi.fn(), save: vi.fn(), close: vi.fn(), removeFuture: vi.fn(), getContractContext: vi.fn(),
}))

vi.mock('../corporate/corporateData', () => ({ isCorporateDataActive: () => true }))
vi.mock('./infrastructure/workloadExceptionService', () => ({
  workloadExceptionService: { list, getEffective, preview, save, close, removeFuture },
}))
vi.mock('./infrastructure/contractualWorkloadService', () => ({ contractualWorkloadService: { getContext: getContractContext } }))

describe('WorkloadManagementPanel', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
    vi.setSystemTime(new Date('2026-12-23T15:00:00-03:00'))
    list.mockResolvedValue([{
      id: 'exception-1', profileId: 'jose', type: 'PERIOD', validFrom: '2026-12-23', validTo: '2026-12-23',
      weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 },
      createdBy: 'supervisor', createdAt: '2026-12-23T10:00:00Z', endedBy: null, endedAt: null, cancelledBy: null, cancelledAt: null, history: [],
    }])
    getEffective.mockResolvedValue({ workloadDefined: true, source: 'SUPERVISOR_EXCEPTION', jobTitle: null, effectiveFrom: '2026-12-23', weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 } })
    getContractContext.mockResolvedValue({ systemEntryDate: '2026-12-01', jobTitle: 'Desenhista/Auxiliar', effective: null, versions: [], audit: [] })
    preview.mockResolvedValue({ minimumEffectiveDate: '2026-12-21', estimatedBalanceDeltaMinutes: 240, isValid: true, message: null })
    save.mockResolvedValue('exception-1')
    close.mockResolvedValue(undefined)
    removeFuture.mockResolvedValue(undefined)
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(() => {
    act(() => root.unmount())
    container.remove()
    vi.restoreAllMocks()
    vi.clearAllMocks()
  })

  it('mostra a carga vigente do cargo ou da exceção em destaque, com data brasileira', async () => {
    await act(async () => {
      root.render(<WorkloadManagementPanel collaborators={[{ id: 'jose', name: 'José Pedro', jobTitle: 'Desenhista/Auxiliar' }]} />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(container.textContent).toContain('6h por dia útil')
    expect(container.textContent).toContain('Exceção individual desde 23/12/2026.')
    expect(container.textContent).toContain('Cargo: Desenhista/Auxiliar, padrão 8h.')
  })

  it('estima o saldo antes de corrigir uma exceção com vigência retroativa', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await act(async () => {
      root.render(<WorkloadManagementPanel collaborators={[{ id: 'jose', name: 'José Pedro', jobTitle: 'Desenhista/Auxiliar' }]} />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const correct = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Corrigir')
    expect(correct).toBeTruthy()
    await act(async () => { correct?.click(); await new Promise((resolve) => setTimeout(resolve, 0)) })
    const start = container.querySelector<HTMLInputElement>('input[aria-label="Início da exceção"]')
    await act(async () => {
      if (start) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(start, '2026-12-21')
        start.dispatchEvent(new Event('input', { bubbles: true }))
      }
      await new Promise((resolve) => setTimeout(resolve, 300))
    })
    expect(container.textContent).toContain('O saldo será recalculado desde 21/12/2026.')
    expect(container.textContent).toContain('Diferença estimada no saldo: +04:00.')
    const saveButton = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Salvar correção')
    await act(async () => { saveButton?.click(); await new Promise((resolve) => setTimeout(resolve, 0)) })
    expect(confirmSpy).toHaveBeenCalledWith(expect.stringContaining('O saldo será recalculado desde 21/12/2026.'))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ exceptionId: 'exception-1', validFrom: '2026-12-21', type: 'PERIOD' }))
  })
})
