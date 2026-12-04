// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PwaUpdatePrompt } from './PwaUpdatePrompt'

const mocks = vi.hoisted(() => ({ registerSW: vi.fn() }))
vi.mock('virtual:pwa-register', () => ({ registerSW: mocks.registerSW }))

let root: Root
let container: HTMLDivElement
let updateSW: ReturnType<typeof vi.fn>
let options: { onNeedRefresh?: () => void } | undefined

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
  updateSW = vi.fn(async () => undefined)
  mocks.registerSW.mockImplementation((nextOptions: typeof options) => { options = nextOptions; return updateSW })
})

afterEach(() => { act(() => root.unmount()); container.remove(); vi.clearAllMocks() })

describe('PwaUpdatePrompt', () => {
  it('mostra aviso ao detectar uma versão nova e recarrega ao atualizar', async () => {
    await act(async () => { root.render(<PwaUpdatePrompt />) })
    expect(mocks.registerSW).toHaveBeenCalledWith(expect.objectContaining({ immediate: true, onNeedRefresh: expect.any(Function) }))
    expect(container.textContent).not.toContain('Nova versão disponível')
    await act(async () => { options?.onNeedRefresh?.() })
    const update = [...container.querySelectorAll('button')].find((button) => button.textContent === 'Atualizar')!
    expect(container.textContent).toContain('Nova versão disponível')
    await act(async () => { update.click() })
    expect(updateSW).toHaveBeenCalledWith(true)
  })
})
