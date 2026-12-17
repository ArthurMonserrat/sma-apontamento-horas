// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CorporatePerson } from '../corporate/corporateData'
import { OnlineTeamsPanel } from './OnlineTeamsPanel'
import type { OnlineTeam, OnlineTeamService, PendingPreregisteredPerson } from './infrastructure/onlineTeamService'

const renato: CorporatePerson = { id: 'renato', name: 'Renato Resende', email: 'renato@x', role: 'supervisor', teamId: null, teamName: null, supervisorId: null, supervisorName: null, jobTitle: null, departmentIds: ['d-projetos'] }
const hugo: CorporatePerson = { id: 'hugo', name: 'Hugo Barbosa', email: 'hugo@x', role: 'supervisor', teamId: null, teamName: null, supervisorId: null, supervisorName: null, jobTitle: null, departmentIds: ['d-projetos'] }
const hamilton: CorporatePerson = { id: 'hamilton', name: 'Hamilton Junior', email: 'hamilton@x', role: 'colaborador', teamId: 'old', teamName: 'Antiga', supervisorId: null, supervisorName: null, jobTitle: null, departmentIds: ['d-projetos'] }

let root: Root
let container: HTMLDivElement
let teams: OnlineTeam[]
let service: OnlineTeamService
const pendingPatricia: PendingPreregisteredPerson = { id: 'pre-patricia', name: 'Patrícia Costa', email: 'patricia@sma-eng.com.br', jobTitle: 'Estagiário', departmentIds: ['d-projetos'], teamId: null, requestedRole: 'colaborador' }
const pendingSupervisor: PendingPreregisteredPerson = { id: 'pre-supervisor', name: 'Vinícius Simões Passos', email: 'vinicius@sma-eng.com.br', jobTitle: 'Supervisor', departmentIds: ['d-projetos'], teamId: null, requestedRole: 'supervisor' }
const pendingCoSupervisor: PendingPreregisteredPerson = { id: 'pre-co-supervisor', name: 'Marina Duarte', email: 'marina@sma-eng.com.br', jobTitle: 'Supervisora', departmentIds: ['d-projetos'], teamId: null, requestedRole: 'supervisor' }

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  teams = []
  service = {
    listPeopleForTeams: vi.fn(async () => [renato, hugo, hamilton]),
    listTeams: vi.fn(async () => teams),
    listPendingPreregisteredPeopleForTeams: vi.fn(async () => [pendingPatricia, pendingSupervisor]),
    listDepartmentsForTeams: vi.fn(async () => [{ id: 'd-projetos', name: 'Projetos' }]),
    saveTeam: vi.fn(async () => {
      teams = [{ id: 't1', name: 'S12 - RENATO', supervisorId: 'renato', supervisorName: 'Renato Resende', coSupervisorIds: [], coSupervisorNames: [], departmentId: null, members: [hamilton, hugo] }]
      return 't1'
    }),
    deactivateTeam: vi.fn(),
    setJobTitle: vi.fn(async (_id: string, title: string) => { hamilton.jobTitle = title }),
  } as unknown as OnlineTeamService
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function setValue(element: HTMLInputElement | HTMLSelectElement, value: string) {
  const prototype = element instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(element, value)
  element.dispatchEvent(new Event(element instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }))
}

const button = (label: string) => Array.from(container.querySelectorAll('button')).find((item) => item.textContent?.includes(label))!

describe('OnlineTeamsPanel', () => {
  it('mostra erro claro e permite tentar novamente quando o carregamento falha', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    service.listPeopleForTeams = vi.fn()
      .mockRejectedValueOnce(new Error('Falha ao consultar banco1_people.'))
      .mockResolvedValueOnce([renato, hugo, hamilton])
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Falha ao consultar banco1_people.')
    expect(button('Tentar novamente')).toBeTruthy()
    expect(log).toHaveBeenCalledWith('[Equipes] Falha ao carregar supervisões', expect.any(Error))
    await act(async () => { button('Tentar novamente').click() })
    expect(container.querySelector('[role="alert"]')).toBeNull()
    expect(container.textContent).toContain('Sem supervisão')
  })

  it('encerra o indicador de carregamento se o serviço nunca responder', async () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    service.listPeopleForTeams = vi.fn(() => new Promise<CorporatePerson[]>(() => undefined))
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    expect(container.textContent).toContain('Carregando supervisões…')
    await act(async () => { vi.advanceTimersByTime(15_000) })
    expect(container.textContent).toContain('O carregamento das supervisões demorou mais que o esperado.')
    expect(button('Tentar novamente')).toBeTruthy()
    expect(container.textContent).not.toContain('Carregando supervisões…')
  })

  it('cria a supervisão do Renato com Hugo e Hamilton e mostra na lista', async () => {
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    expect(container.textContent).toContain('Nenhuma supervisão cadastrada ainda.')

    await act(async () => { button('Nova supervisão').click() })
    await act(async () => { setValue(container.querySelector('input[type="text"]')!, 'S12 - RENATO') })
    await act(async () => { setValue(container.querySelector('select[aria-label="Supervisor"]')!, 'renato') })
    expect(container.querySelector<HTMLSelectElement>('select[aria-label="Departamento da supervisão"]')?.value).toBe('')
    await act(async () => { setValue(container.querySelector('select[aria-label="Departamento da supervisão"]')!, 'd-projetos') })
    const boxes = Array.from(container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')).filter((box) => !box.getAttribute('aria-label')?.startsWith('Supervisor adicional'))
    expect(boxes).toHaveLength(4)
    expect(container.textContent).toContain('supervisor · hugo@x')
    await act(async () => { boxes.forEach((box) => box.click()) })
    await act(async () => { button('Salvar').click() })
    expect(service.saveTeam).toHaveBeenCalledWith({ name: 'S12 - RENATO', supervisorId: 'renato', coSupervisorIds: [], memberIds: ['hamilton', 'hugo'], departmentId: 'd-projetos', pendingPreregistrationIds: ['pre-patricia', 'pre-supervisor'] })
    expect(container.textContent).toContain('Supervisão criada.')
    expect(container.textContent).toContain('Supervisor: Renato Resende')
    expect(container.textContent).toContain('2 colaboradores')
  })

  it('mostra pré-cadastrados no card, inclui-os na contagem e marca supervisores pendentes', async () => {
    const assignedMember = { ...pendingPatricia, teamId: 't1', teamIds: ['t1'] }
    const assignedSupervisor = { ...pendingSupervisor, teamId: 't1', teamIds: ['t1'] }
    const assignedCoSupervisor = { ...pendingCoSupervisor, teamId: 't1', teamIds: ['t1'] }
    teams = [{
      id: 't1', name: 'Projetos S20', supervisorId: null, supervisorName: pendingSupervisor.name,
      supervisorPreregistrationId: pendingSupervisor.id, coSupervisorIds: [],
      coSupervisorNames: [pendingCoSupervisor.name], coSupervisorPreregistrationIds: [pendingCoSupervisor.id],
      departmentId: 'd-projetos', members: [hamilton], pendingMembers: [assignedMember],
    } as OnlineTeam]
    service.listPendingPreregisteredPeopleForTeams = vi.fn(async () => [assignedMember, assignedSupervisor, assignedCoSupervisor])

    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })

    expect(container.textContent).toContain('2 colaboradores, 1 aguardando primeiro acesso')
    expect(container.textContent).toContain('Patrícia Costa')
    expect(container.textContent).toContain('Vinícius Simões Passos aguardando primeiro acesso')
    expect(container.textContent).toContain('Marina Duarte aguardando primeiro acesso')
    const unassignedProjects = container.querySelector('section[aria-label="Sem supervisão em Projetos"]')
    expect(unassignedProjects?.textContent).not.toContain('Patrícia Costa')
  })

  it('abre a edição com pré-cadastrados já marcados e permite removê-los da equipe', async () => {
    const assignedMember = { ...pendingPatricia, teamId: 't1', teamIds: ['t1'] }
    teams = [{
      id: 't1', name: 'Projetos S20', supervisorId: 'renato', supervisorName: renato.name,
      coSupervisorIds: [], coSupervisorNames: [], departmentId: 'd-projetos',
      members: [hamilton], pendingMembers: [assignedMember],
    } as OnlineTeam]
    service.listPendingPreregisteredPeopleForTeams = vi.fn(async () => [assignedMember, pendingSupervisor])

    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    await act(async () => { button('Editar').click() })
    const checkbox = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')]
      .find((item) => item.closest('label')?.textContent?.includes('Patrícia Costa'))
    expect(checkbox?.checked).toBe(true)
    await act(async () => { checkbox!.click() })
    await act(async () => { button('Salvar').click() })

    expect(service.saveTeam).toHaveBeenCalledWith(expect.objectContaining({ id: 't1', pendingPreregistrationIds: [] }))
  })

  it('a diretoria define o cargo de quem está na supervisão e de quem está sem supervisão', async () => {
    teams = [{ id: 't1', name: 'S12 - RENATO', supervisorId: 'renato', supervisorName: 'Renato Resende', coSupervisorIds: [], coSupervisorNames: [], departmentId: 'd-projetos', members: [hamilton] }]
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    expect(container.textContent).toContain('Sem supervisão (3)')
    expect(container.textContent).toContain('Projetos (3)')
    expect(container.textContent).toContain('Projetos (3)')
    expect(container.querySelector('select[aria-label="Cargo de Hugo Barbosa"]')).toBeTruthy()
    const select = container.querySelector<HTMLSelectElement>('select[aria-label="Cargo de Hamilton Junior"]')!
    await act(async () => { setValue(select, 'Projetista') })
    expect(service.setJobTitle).toHaveBeenCalledWith('hamilton', 'Projetista')
    expect(container.textContent).toContain('Cargo de Hamilton Junior: Projetista.')
  })

  it('adiciona um segundo supervisor, que sai da lista de colaboradores', async () => {
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    await act(async () => { button('Nova supervisão').click() })
    await act(async () => { setValue(container.querySelector('input[type="text"]')!, 'Estudos') })
    await act(async () => { setValue(container.querySelector('select[aria-label="Departamento da supervisão"]')!, 'd-projetos') })
    await act(async () => { setValue(container.querySelector('select:not([aria-label="Departamento da supervisão"])')!, 'renato') })
    const memberNames = () => Array.from(container.querySelectorAll('input[type="checkbox"]:not([aria-label])')).map((box) => box.closest('label')?.textContent ?? '')
    expect(memberNames().some((name) => name.includes('Hugo Barbosa'))).toBe(true)
    await act(async () => { (container.querySelector('input[aria-label="Supervisor adicional: Hugo Barbosa"]') as HTMLInputElement).click() })
    expect(memberNames().some((name) => name.includes('Hugo Barbosa'))).toBe(false)
    await act(async () => { button('Salvar').click() })
    expect(service.saveTeam).toHaveBeenCalledWith(expect.objectContaining({ name: 'Estudos', supervisorId: 'renato', coSupervisorIds: ['hugo'], memberIds: [], departmentId: 'd-projetos' }))
  })

  it('permite supervisor como membro de outra equipe, identifica seu papel e mantém departamentos independentes', async () => {
    service.listDepartmentsForTeams = vi.fn(async () => [
      { id: 'd-projetos', name: 'Projetos' },
      { id: 'd-campo', name: 'Campo' },
    ])
    const campoSupervisor: PendingPreregisteredPerson = { ...pendingSupervisor, id: 'pre-campo-supervisor', name: 'Supervisor de Campo', departmentIds: ['d-campo'] }
    const projetoSupervisor = { ...renato, departmentIds: ['d-projetos'] }
    service.listPeopleForTeams = vi.fn(async () => [projetoSupervisor, hugo, hamilton])
    service.listPendingPreregisteredPeopleForTeams = vi.fn(async () => [pendingPatricia, pendingSupervisor, campoSupervisor])

    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    await act(async () => { button('Nova supervisão').click() })
    await act(async () => { setValue(container.querySelector('input[type="text"]')!, 'Equipe Campo') })
    await act(async () => { setValue(container.querySelector('select[aria-label="Supervisor"]')!, 'prereg:pre-supervisor') })
    const department = container.querySelector<HTMLSelectElement>('select[aria-label="Departamento da supervisão"]')!
    expect([...department.options].some((option) => option.value === 'd-campo')).toBe(true)
    await act(async () => { setValue(department, 'd-campo') })

    const memberOption = [...container.querySelectorAll<HTMLLabelElement>('fieldset label')]
      .find((label) => label.closest('fieldset')?.querySelector('legend')?.textContent?.startsWith('Colaboradores') && label.textContent?.includes('Supervisor de Campo'))
    expect(memberOption?.textContent).toContain('supervisor')
    await act(async () => { (memberOption!.querySelector('input') as HTMLInputElement).click() })
    await act(async () => { button('Salvar').click() })
    expect(service.saveTeam).toHaveBeenCalledWith(expect.objectContaining({
      supervisorId: 'prereg:pre-supervisor',
      departmentId: 'd-campo',
      pendingPreregistrationIds: ['pre-campo-supervisor'],
    }))
  })

  it('mostra a equipe atual quando a pessoa será movida dentro do mesmo departamento', async () => {
    teams = [{ id: 'old', name: 'Antiga', supervisorId: 'renato', supervisorName: 'Renato Resende', coSupervisorIds: [], coSupervisorNames: [], departmentId: 'd-projetos', members: [hamilton] }]
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    await act(async () => { button('Nova supervisão').click() })
    await act(async () => { setValue(container.querySelector('select[aria-label="Supervisor"]')!, 'renato') })
    await act(async () => { setValue(container.querySelector('select[aria-label="Departamento da supervisão"]')!, 'd-projetos') })
    expect(container.textContent).toContain('Hoje em Antiga')
    const hamiltonLabel = [...container.querySelectorAll('label')].find((label) => label.textContent?.includes('Hamilton Junior') && label.querySelector('input[type="checkbox"]'))!
    await act(async () => { (hamiltonLabel.querySelector('input') as HTMLInputElement).click() })
    expect(container.textContent).toContain('Hoje em Antiga — será movido')
  })

  it('mostra o erro do banco sem fechar o formulário', async () => {
    service.saveTeam = vi.fn(async () => { throw new Error('Somente a diretoria pode gerenciar supervisões.') })
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    await act(async () => { button('Nova supervisão').click() })
    await act(async () => { setValue(container.querySelector('input[type="text"]')!, 'X') })
    await act(async () => { setValue(container.querySelector('select[aria-label="Departamento da supervisão"]')!, 'd-projetos') })
    await act(async () => { setValue(container.querySelector('select:not([aria-label="Departamento da supervisão"])')!, 'renato') })
    await act(async () => { button('Salvar').click() })
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('Somente a diretoria pode gerenciar supervisões.')
    expect(button('Salvar')).toBeTruthy()
  })

  it('mostra pré-cadastrados do departamento e envia o vínculo pendente ao salvar', async () => {
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    await act(async () => { button('Nova supervisão').click() })
    await act(async () => { setValue(container.querySelector('input[type="text"]')!, 'Projetos S20') })
    await act(async () => { setValue(container.querySelector('select[aria-label="Departamento da supervisão"]')!, 'd-projetos') })
    await act(async () => { setValue(container.querySelector('select:not([aria-label="Departamento da supervisão"])')!, 'renato') })
    expect(container.textContent).toContain('Patrícia Costa')
    expect(container.textContent).toContain('aguardando primeiro acesso')
    const pendingBox = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((box) => box.closest('label')?.textContent?.includes('Patrícia Costa'))
    expect(pendingBox).toBeTruthy()
    await act(async () => { pendingBox!.click(); button('Salvar').click() })
    expect(service.saveTeam).toHaveBeenCalledWith(expect.objectContaining({ pendingPreregistrationIds: ['pre-patricia'] }))
  })

  it('exige departamento e lista supervisor pré-cadastrado, com busca e contagem por departamento', async () => {
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    await act(async () => { button('Nova supervisão').click() })
    expect(container.textContent).toContain('Escolha o departamento antes de selecionar as pessoas')
    expect(button('Salvar').hasAttribute('disabled')).toBe(true)
    await act(async () => { setValue(container.querySelector('select[aria-label="Departamento da supervisão"]')!, 'd-projetos') })
    expect(container.textContent).toContain('Vinícius Simões Passos')
    expect(container.textContent).toContain('aguardando primeiro acesso')
    expect(container.textContent).toContain('Colaboradores (5)')
    const search = container.querySelector('input[placeholder="Buscar colaboradores"]') as HTMLInputElement
    await act(async () => { setValue(search, 'Hugo') })
    expect(container.textContent).toContain('Hugo Barbosa')
    const checkboxLabels = [...container.querySelectorAll('label')].filter((label) => label.querySelector('input[type="checkbox"]') && !label.querySelector('input[aria-label]'))
    expect(checkboxLabels.some((label) => label.textContent?.includes('Hamilton Junior'))).toBe(false)
  })

  it('permite escolher departamento diferente do supervisor', async () => {
    service.listDepartmentsForTeams = vi.fn(async () => [
      { id: 'd-projetos', name: 'Projetos' },
      { id: 'd-campo', name: 'Campo' },
    ])
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    await act(async () => { button('Nova supervisão').click() })
    await act(async () => { setValue(container.querySelector('select[aria-label="Supervisor"]')!, 'renato') })
    const departmentSelect = container.querySelector<HTMLSelectElement>('select[aria-label="Departamento da supervisão"]')!
    expect(departmentSelect.value).toBe('')
    expect(Array.from(departmentSelect.options).map((option) => option.value)).toEqual(['', 'd-projetos', 'd-campo'])
    await act(async () => { setValue(departmentSelect, 'd-campo') })
    expect(departmentSelect.value).toBe('d-campo')
  })

  it('envia supervisor pré-cadastrado e colaborador pendente no mesmo salvamento', async () => {
    await act(async () => { root.render(<OnlineTeamsPanel service={service} />) })
    await act(async () => { button('Nova supervisão').click() })
    await act(async () => { setValue(container.querySelector('select[aria-label="Departamento da supervisão"]')!, 'd-projetos') })
    await act(async () => { setValue(container.querySelector('select:not([aria-label="Departamento da supervisão"])')!, 'prereg:pre-supervisor') })
    const pendingBox = [...container.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((box) => box.closest('label')?.textContent?.includes('Patrícia Costa'))
    await act(async () => { pendingBox!.click() })
    await act(async () => { setValue(container.querySelector('input[type="text"]')!, 'S20 - VINICIUS') })
    await act(async () => { button('Salvar').click() })
    expect(service.saveTeam).toHaveBeenCalledWith(expect.objectContaining({ supervisorId: 'prereg:pre-supervisor', pendingPreregistrationIds: ['pre-patricia'], departmentId: 'd-projetos' }))
  })
})
