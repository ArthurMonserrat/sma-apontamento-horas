// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrganizationManagementPanel } from './OrganizationManagementPanel'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), listOrganization: vi.fn(), listPeople: vi.fn(), listPending: vi.fn(), listTeams: vi.fn(),
  listDepartments: vi.fn(), client: {} as { rpc: typeof vi.fn; from: () => unknown },
}))

vi.mock('../corporate/corporateData', () => ({
  getCorporateDataClient: () => mocks.client,
  listCorporatePeople: (...args: unknown[]) => mocks.listPeople(...args),
  clearCorporatePeopleCache: vi.fn(),
}))
vi.mock('../teams/infrastructure/onlineTeamService', () => ({ onlineTeamService: {
  listPendingPreregisteredPeopleForTeams: (...args: unknown[]) => mocks.listPending(...args),
  listTeams: (...args: unknown[]) => mocks.listTeams(...args),
  listDepartmentsForTeams: (...args: unknown[]) => mocks.listDepartments(...args),
} }))
vi.mock('./infrastructure/organizationService', () => ({
  listOrganization: (...args: unknown[]) => mocks.listOrganization(...args),
  saveActivity: vi.fn(), saveDepartment: vi.fn(),
}))

let root: Root
let container: HTMLDivElement
const activePerson = { id: 'profile-1', name: 'Arthur Monserrat', email: 'arthur@sma-eng.com.br', role: 'colaborador' as const, teamId: null, teamName: null, supervisorId: null, supervisorName: null, jobTitle: 'Estagiário', departmentIds: ['d-projects'], departmentNames: ['Projetos'] }
const pendingPerson = { id: 'pre-1', name: 'Pessoa Pré-cadastrada', email: 'pre@sma-eng.com.br', jobTitle: 'Projetista', departmentIds: ['d-projects'], teamId: null, teamIds: [], requestedRole: 'colaborador' as const }

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div'); document.body.appendChild(container); root = createRoot(container)
  mocks.client = { rpc: mocks.rpc, from: () => ({ select() { return this }, eq() { return this }, is() { return Promise.resolve({ data: [], error: null }) } }) }
  mocks.rpc.mockResolvedValue({ data: null, error: null })
  mocks.listPeople.mockResolvedValue([activePerson])
  mocks.listPending.mockResolvedValue([pendingPerson])
  mocks.listTeams.mockResolvedValue([])
  mocks.listDepartments.mockResolvedValue([{ id: 'd-projects', name: 'Projetos' }, { id: 'd-civil', name: 'Civil' }])
  mocks.listOrganization.mockResolvedValue({
    groups: [{ id: 'g-projects', name: 'Projetos', sortOrder: 1, active: true }, { id: 'g-civil', name: 'Civil', sortOrder: 2, active: true }],
    departments: [{ id: 'd-projects', name: 'Projetos', activityGroupId: 'g-projects', active: true }, { id: 'd-civil', name: 'Civil', activityGroupId: 'g-civil', active: true }],
    teams: [], preregistrations: [],
    activities: [
      { id: 'a1', groupId: 'g-projects', groupName: 'Projetos', name: 'Projeto executivo', sortOrder: 1, active: true, type: 'TRABALHO' },
      { id: 'a2', groupId: 'g-projects', groupName: 'Projetos', name: 'Especificação técnica', sortOrder: 2, active: true, type: 'FOLGA_DESCONTADA' },
      { id: 'a3', groupId: 'g-civil', groupName: 'Civil', name: 'Inspeção civil', sortOrder: 1, active: true, type: 'AUSENCIA_JUSTIFICADA' },
    ],
  })
})

afterEach(() => { act(() => root.unmount()); container.remove(); vi.clearAllMocks() })

function setValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}

describe('OrganizationManagementPanel', () => {
  it('mostra pessoas ativas e pré-cadastradas juntas e organiza atividades por grupo', async () => {
    await act(async () => { root.render(<OrganizationManagementPanel />) })
    expect(container.textContent).toContain('Arthur Monserrat')
    expect(container.textContent).toContain('Pessoa Pré-cadastrada')
    expect(container.textContent).toContain('aguardando primeiro acesso')
    expect(container.textContent).toContain('Projetos (2)')
    expect(container.textContent).not.toContain('Importar pré-cadastro')
    expect(container.textContent).not.toContain('Pré-cadastros pendentes')
    const search = container.querySelector<HTMLInputElement>('input[aria-label="Buscar atividades"]')!
    await act(async () => { setValue(search, 'Especificação') })
    expect(container.textContent).toContain('Especificação técnica')
    expect(container.textContent).not.toContain('Projeto executivo')
    await act(async () => { setValue(search, '') })
    const civil = [...container.querySelectorAll('button[role="tab"]')].find((button) => button.textContent?.includes('Civil'))!
    await act(async () => { (civil as HTMLButtonElement).click() })
    expect(container.textContent).toContain('Inspeção civil')
    expect(container.textContent).not.toContain('Especificação técnica')
  })

  it('salva departamentos de um pré-cadastro pela operação autorizada', async () => {
    await act(async () => { root.render(<OrganizationManagementPanel />) })
    const pendingRow = [...container.querySelectorAll('tr')].find((row) => row.textContent?.includes('Pessoa Pré-cadastrada'))!
    await act(async () => { (pendingRow.querySelector('button') as HTMLButtonElement).click() })
    const civil = [...container.querySelectorAll<HTMLInputElement>('[role="dialog"] input[type="checkbox"]')].find((input) => input.parentElement?.textContent?.includes('Civil'))!
    await act(async () => { civil.click() })
    const save = [...container.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent === 'Salvar')!
    await act(async () => { (save as HTMLButtonElement).click() })
    expect(mocks.rpc).toHaveBeenCalledWith('banco1_set_preregistration_departments', {
      p_preregistration_id: 'pre-1', p_departments: [{ department_id: 'd-projects', unit: null }, { department_id: 'd-civil', unit: null }],
    })
  })
})
