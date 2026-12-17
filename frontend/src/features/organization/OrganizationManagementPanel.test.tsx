// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OrganizationManagementPanel } from './OrganizationManagementPanel'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(), listOrganization: vi.fn(), listPeople: vi.fn(), listPending: vi.fn(), listTeams: vi.fn(),
  listDepartments: vi.fn(), previewAccess: vi.fn(), saveAccess: vi.fn(), corporateUserId: null as string | null, client: {} as { rpc: typeof vi.fn; from: () => unknown },
}))

vi.mock('../corporate/corporateData', () => ({
  getCorporateDataClient: () => mocks.client,
  getCorporateUserId: () => mocks.corporateUserId,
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
  previewPersonAccessChange: (...args: unknown[]) => mocks.previewAccess(...args),
  updatePersonAccess: (...args: unknown[]) => mocks.saveAccess(...args),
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
  mocks.corporateUserId = null
  mocks.previewAccess.mockResolvedValue({ previousRole: 'colaborador', newRole: 'supervisor', teams: [] })
  mocks.saveAccess.mockResolvedValue({ changed: true })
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

afterEach(() => { act(() => root.unmount()); container.remove(); vi.restoreAllMocks(); vi.clearAllMocks() })

function setValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}

describe('OrganizationManagementPanel', () => {
  it('mostra erro e oferece nova tentativa quando a consulta falha', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.listOrganization.mockRejectedValueOnce(new Error('Não foi possível consultar departamentos.'))
    await act(async () => { root.render(<OrganizationManagementPanel />) })
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Não foi possível consultar departamentos.')
    expect(container.textContent).not.toContain('Carregando departamentos e atividades…')
    expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Tentar novamente')).toBe(true)
    expect(log).toHaveBeenCalledWith('[Departamentos e atividades] Falha ao carregar dados', expect.any(Error))
    await act(async () => { [...container.querySelectorAll('button')].find((button) => button.textContent === 'Tentar novamente')!.click() })
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).toContain('Atividades cadastradas')
  })

  it('encerra o estado de carregamento quando uma consulta não responde', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    mocks.listOrganization.mockImplementationOnce(() => new Promise(() => undefined))
    await act(async () => { root.render(<OrganizationManagementPanel />) })
    expect(container.textContent).toContain('Carregando departamentos e atividades…')
    await act(async () => { vi.advanceTimersByTime(15_000) })
    expect(container.textContent).toContain('O carregamento de departamentos e atividades demorou mais que o esperado.')
    expect(container.textContent).not.toContain('Carregando departamentos e atividades…')
    expect([...container.querySelectorAll('button')].some((button) => button.textContent === 'Tentar novamente')).toBe(true)
    vi.useRealTimers()
  })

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

  it('confirma e atualiza o acesso de um pré-cadastro para o primeiro login', async () => {
    await act(async () => { root.render(<OrganizationManagementPanel />) })
    const pendingRow = [...container.querySelectorAll('tr')].find((row) => row.textContent?.includes('Pessoa Pré-cadastrada'))!
    await act(async () => { [...pendingRow.querySelectorAll('button')].find((button) => button.textContent === 'Alterar acesso')!.click() })
    expect(container.textContent).toContain('aplicado no primeiro login')
    const role = container.querySelector<HTMLSelectElement>('select[aria-label="Novo acesso"]')!
    await act(async () => { setValue(role, 'supervisor') })
    await act(async () => { ([...container.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent === 'Continuar') as HTMLButtonElement).click() })
    expect(mocks.previewAccess).toHaveBeenCalledWith(mocks.client, 'pre-1', true, 'supervisor')
    expect(mocks.saveAccess).not.toHaveBeenCalled()
    await act(async () => { ([...container.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent === 'Confirmar alteração') as HTMLButtonElement).click() })
    expect(mocks.saveAccess).toHaveBeenCalledWith(mocks.client, 'pre-1', true, 'supervisor')
  })

  it('avisa as equipes do supervisor antes de confirmar e mantém a confirmação explícita', async () => {
    mocks.listPeople.mockResolvedValueOnce([{ ...activePerson, role: 'supervisor' }])
    mocks.previewAccess.mockResolvedValueOnce({ previousRole: 'supervisor', newRole: 'colaborador', teams: [{ id: 'team-s6', name: 'S6- Vinicius', assignment: 'SUPERVISOR' }] })
    await act(async () => { root.render(<OrganizationManagementPanel />) })
    const activeRow = [...container.querySelectorAll('tr')].find((row) => row.textContent?.includes('Arthur Monserrat'))!
    await act(async () => { [...activeRow.querySelectorAll('button')].find((button) => button.textContent === 'Alterar acesso')!.click() })
    await act(async () => { setValue(container.querySelector<HTMLSelectElement>('select[aria-label="Novo acesso"]')!, 'colaborador') })
    await act(async () => { ([...container.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent === 'Continuar') as HTMLButtonElement).click() })
    expect(container.textContent).toContain('S6- Vinicius')
    expect(container.textContent).toContain('Nenhum vínculo será removido automaticamente')
    expect(mocks.saveAccess).not.toHaveBeenCalled()
    await act(async () => { ([...container.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent === 'Confirmar alteração') as HTMLButtonElement).click() })
    expect(mocks.saveAccess).toHaveBeenCalledWith(mocks.client, 'profile-1', false, 'colaborador')
  })

  it('impede a diretoria de selecionar a remoção do próprio acesso', async () => {
    mocks.corporateUserId = 'director-1'
    mocks.listPeople.mockResolvedValueOnce([{ ...activePerson, id: 'director-1', role: 'diretor' }])
    await act(async () => { root.render(<OrganizationManagementPanel />) })
    const row = [...container.querySelectorAll('tr')].find((item) => item.textContent?.includes('Arthur Monserrat'))!
    await act(async () => { [...row.querySelectorAll('button')].find((button) => button.textContent === 'Alterar acesso')!.click() })
    const role = container.querySelector<HTMLSelectElement>('select[aria-label="Novo acesso"]')!
    expect([...role.options].filter((option) => option.disabled).map((option) => option.value)).toEqual(['colaborador', 'supervisor'])
    const continueButton = [...container.querySelectorAll('[role="dialog"] button')].find((button) => button.textContent === 'Continuar') as HTMLButtonElement
    expect(continueButton.disabled).toBe(true)
    expect(container.textContent).toContain('Você não pode remover seu próprio acesso de diretoria.')
  })
})
