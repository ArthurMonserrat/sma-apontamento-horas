// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SupervisorTeamManagementPanel } from './SupervisorTeamManagementPanel'

const mocks = vi.hoisted(() => ({
  listTeams: vi.fn(),
  listCandidates: vi.fn(),
  addMember: vi.fn(),
  createPreregistration: vi.fn(),
  removeMember: vi.fn(),
}))

vi.mock('../corporate/corporateData', () => ({ isCorporateDataActive: () => true }))
vi.mock('./infrastructure/supervisorTeamManagementService', () => ({
  supervisorTeamManagementService: {
    listTeams: (...args: unknown[]) => mocks.listTeams(...args),
    listCandidates: (...args: unknown[]) => mocks.listCandidates(...args),
    addMember: (...args: unknown[]) => mocks.addMember(...args),
    createPreregistration: (...args: unknown[]) => mocks.createPreregistration(...args),
    removeMember: (...args: unknown[]) => mocks.removeMember(...args),
  },
}))

let root: Root
let container: HTMLDivElement

const candidates = [
  { id: 'ana', profileId: 'ana', preregistrationId: null, name: 'Ana Souza', email: 'ana@sma-eng.com.br', jobTitle: 'Engenheira', isPreregistered: false, assignedTeamId: null },
  { id: 'bruno', profileId: null, preregistrationId: 'bruno', name: 'Bruno Lima', email: 'bruno@sma-eng.com.br', jobTitle: 'Projetista', isPreregistered: true, assignedTeamId: null },
  { id: 'carla', profileId: 'carla', preregistrationId: null, name: 'Carla Alves', email: 'carla@sma-eng.com.br', jobTitle: 'Analista', isPreregistered: false, assignedTeamId: 'team-1' },
]

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  mocks.listTeams.mockResolvedValue([{ id: 'team-1', name: 'S1 - Projetos', departmentId: 'department-1' }])
  mocks.listCandidates.mockResolvedValue(candidates)
  mocks.addMember.mockResolvedValue(undefined)
  mocks.createPreregistration.mockResolvedValue('new-preregistration')
  mocks.removeMember.mockResolvedValue(undefined)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
  vi.clearAllMocks()
})

async function renderPanel() {
  await act(async () => {
    root.render(<SupervisorTeamManagementPanel />)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function button(label: string) {
  const found = [...container.querySelectorAll('button')].find((item) => item.textContent === label)
  if (!(found instanceof HTMLButtonElement)) throw new Error(`Botão não encontrado: ${label}`)
  return found
}

async function search(value: string) {
  const input = [...container.querySelectorAll('input')].find((item) => item.previousElementSibling?.textContent?.includes('Buscar'))
    ?? container.querySelector<HTMLInputElement>('input:not([type="checkbox"]):not([type="email"])')
  if (!(input instanceof HTMLInputElement)) throw new Error('Campo de busca não encontrado.')
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

describe('seleção em Minha equipe', () => {
  it('seleciona e desmarca apenas candidatos visíveis e confirma a quantidade adicionada', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    await renderPanel()

    await search('Ana')
    expect(button('Selecionar todos').disabled).toBe(false)
    await act(async () => { button('Selecionar todos').click() })
    expect(button('Desmarcar todos')).toBeTruthy()

    await search('Bruno')
    await act(async () => { button('Selecionar todos').click() })
    await search('Ana')
    await act(async () => { button('Desmarcar todos').click() })
    await search('')

    expect(button('Selecionar todos')).toBeTruthy()
    expect(button('Adicionar selecionados (1)')).toBeTruthy()
    await act(async () => { button('Adicionar selecionados (1)').click() })

    expect(confirm).toHaveBeenCalledWith('Adicionar 1 pessoa(s) à equipe?')
    expect(mocks.addMember).toHaveBeenCalledTimes(1)
    expect(mocks.addMember).toHaveBeenCalledWith('team-1', expect.objectContaining({ id: 'bruno' }), false)
  })
})
