// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContractualWorkloadEditor } from './ContractualWorkloadEditor'

const mocks = vi.hoisted(() => ({ getContext: vi.fn(), preview: vi.fn(), save: vi.fn() }))
vi.mock('../workloads/infrastructure/contractualWorkloadService', () => ({
  contractualWorkloadService: { getContext: mocks.getContext, preview: mocks.preview, save: mocks.save },
}))

describe('ContractualWorkloadEditor', () => {
  let root: Root
  let container: HTMLDivElement

  beforeEach(() => {
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    vi.setSystemTime(new Date('2026-12-23T12:00:00-03:00'))
    mocks.getContext.mockResolvedValue({ systemEntryDate: '2026-01-10', jobTitle: 'Desenhista/Auxiliar', effective: null, versions: [], audit: [] })
    mocks.preview.mockResolvedValue({ minimumEffectiveDate: '2026-01-10', estimatedBalanceDeltaMinutes: 120, isValid: true, message: null })
    mocks.save.mockResolvedValue('contract-1')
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

  it('defaults to the system-entry date, shows retroactive impact, confirms, and saves weekday minutes', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await act(async () => { root.render(<ContractualWorkloadEditor person={{ id: 'profile-1', name: 'Pessoa', jobTitle: 'Desenhista/Auxiliar', pending: false }} onClose={vi.fn()} onSaved={vi.fn()} />) })
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 300)) })
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Data de início da carga contratual"]')?.value).toBe('2026-01-10')
    expect(container.textContent).toContain('O saldo será recalculado desde 10/01/2026.')
    expect(container.textContent).toContain('Diferença estimada no saldo: +02:00.')
    await act(async () => {
      ;[...container.querySelectorAll('button')].find((button) => button.textContent === 'Salvar carga contratual')?.click()
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('O saldo será recalculado desde 10/01/2026.'))
    expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({
      profileId: 'profile-1', preregistrationId: null, validFrom: '2026-01-10',
      weekdayMinutes: { monday: 480, tuesday: 480, wednesday: 480, thursday: 480, friday: 480 },
    }))
  })

  it('targets a pre-registration for automatic application at first login', async () => {
    await act(async () => {
      root.render(<ContractualWorkloadEditor person={{ id: 'pending-1', name: 'Pessoa pendente', jobTitle: 'Estagiário 4h', pending: true }} onClose={vi.fn()} onSaved={vi.fn()} />)
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(mocks.getContext).toHaveBeenCalledWith(null, 'pending-1')
    expect(container.textContent).toContain('aplicada no primeiro acesso')
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Horas por dia útil"]')?.value).toBe('4')
  })
})

