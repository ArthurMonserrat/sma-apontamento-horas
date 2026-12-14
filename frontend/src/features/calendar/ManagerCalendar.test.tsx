// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ManagerCalendar } from './ManagerCalendar'
import { getCorporateToday } from '../../shared/lib/date'

const { balanceDaysList, balanceSummaryGet } = vi.hoisted(() => ({ balanceDaysList: vi.fn(), balanceSummaryGet: vi.fn() }))
vi.mock('../collaborator/infrastructure/balanceDaysService', () => ({
  balanceDaysService: { list: (...args: unknown[]) => balanceDaysList(...args), listForCollaborators: vi.fn().mockResolvedValue([]) },
  toDailySummary: (day: Record<string, unknown>) => ({ date: day.date, expectedMinutes: day.expectedMinutes, workedMinutes: day.workedMinutes, regularMinutes: day.regularMinutes, extraMinutes: day.extraMinutes, missingMinutes: day.missingMinutes, balanceMinutes: day.balanceMinutes, visualState: 'COMPLETE', workloadDefined: true, baseExpectedMinutes: day.expectedMinutes, justifiedMinutes: 0, isFuture: false, hasIntegralEventConflict: false }),
}))
vi.mock('../collaborator/infrastructure/balanceSummaryService', () => ({ balanceSummaryService: { get: (...args: unknown[]) => balanceSummaryGet(...args) } }))

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  balanceDaysList.mockResolvedValue([])
  balanceSummaryGet.mockResolvedValue({ hasWorkload: true, firstEffectiveDate: '2026-01-01', expectedMinutes: 6000, workedMinutes: 6100, regularMinutes: 6000, extraMinutes: 100, missingMinutes: 0, balanceMinutes: 100, pendingDays: 2 })
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

const optionsOf = (select: HTMLSelectElement) => Array.from(select.options).map((option) => option.textContent)

describe('ManagerCalendar (diretoria)', () => {
  it('lista os colaboradores da equipe escolhida mesmo sem apontamentos', async () => {
    await act(async () => {
      root.render(<ManagerCalendar
        role="DIRECTOR_ADMIN"
        entries={[]}
        squads={[{ id: 't1', name: 'Automação' }, { id: 't2', name: 'Elétrica' }]}
        collaborators={[
          { id: 'hugo', name: 'Hugo Barbosa', squadId: 't1' },
          { id: 'hamilton', name: 'Hamilton Junior', squadId: 't1' },
          { id: 'eva', name: 'Eva Lima', squadId: 't2' },
        ]}
      />)
    })
    const [squadSelect, collaboratorSelect] = Array.from(container.querySelectorAll('select'))
    expect(optionsOf(collaboratorSelect)).toEqual(expect.arrayContaining(['Eva Lima', 'Hamilton Junior', 'Hugo Barbosa']))

    const automacao = Array.from(squadSelect.options).find((option) => option.textContent === 'Automação')!
    await act(async () => {
      squadSelect.value = automacao.value
      squadSelect.dispatchEvent(new Event('change', { bubbles: true }))
    })
    const names = optionsOf(container.querySelectorAll('select')[1] as HTMLSelectElement)
    expect(names).toContain('Hamilton Junior')
    expect(names).toContain('Hugo Barbosa')
    expect(names).not.toContain('Eva Lima')
  })

  it('filtra departamento, equipe e colaborador em cascata e usa o olho para detalhes', async () => {
    await act(async () => {
      root.render(<ManagerCalendar
        role="DIRECTOR_ADMIN"
        entries={[{ id: 'e1', collaboratorId: 'arthur', collaboratorName: 'Arthur Monserrat', entryDate: '2026-12-02', projectCode: 'PRJ-7', projectTitle: 'Projeto teste', activityName: 'Inspeção', startTime: '08:00', endTime: '09:30', durationMinutes: 90, details: 'Detalhes do dia', status: 'APPROVED' }]}
        departments={[{ id: 'd-projects', name: 'Projetos' }, { id: 'd-civil', name: 'Civil' }]}
        squads={[{ id: 't-projects', name: 'Equipe BH', departmentId: 'd-projects', profileIds: ['arthur'] }, { id: 't-civil', name: 'Equipe Civil', departmentId: 'd-civil', profileIds: ['eva'] }]}
        collaborators={[{ id: 'arthur', name: 'Arthur Monserrat', teamIds: ['t-projects'], departmentIds: ['d-projects'] }, { id: 'eva', name: 'Eva Lima', teamIds: ['t-civil'], departmentIds: ['d-civil'] }]}
      />)
    })
    const department = container.querySelector<HTMLSelectElement>('select[aria-label="Departamento do calendário"]')!
    await act(async () => { department.value = 'd-projects'; department.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(optionsOf(container.querySelector<HTMLSelectElement>('select[aria-label="Equipe do calendário"]')!)).toEqual(['Todas as equipes', 'Equipe BH'])
    expect(optionsOf(container.querySelector<HTMLSelectElement>('select[aria-label="Colaborador"]')!)).toContain('Arthur Monserrat')
    expect(optionsOf(container.querySelector<HTMLSelectElement>('select[aria-label="Colaborador"]')!)).not.toContain('Eva Lima')
    expect(container.querySelector('[data-calendar-day="2026-12-02"]')?.textContent).not.toContain('PRJ-7')
    await act(async () => { container.querySelector<HTMLButtonElement>('button[title="Ver apontamentos"]')!.click() })
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain('PRJ-7 · Projeto teste')
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain('08:00–09:30')
    expect(container.querySelector('[role="dialog"]')?.textContent).toContain('Detalhes do dia')
    const collaborator = container.querySelector<HTMLSelectElement>('select[aria-label="Colaborador"]')!
    await act(async () => { collaborator.value = 'arthur'; collaborator.dispatchEvent(new Event('change', { bubbles: true })) })
    expect(balanceDaysList).toHaveBeenCalledWith('arthur', '2026-12-01', '2026-12-31')
    expect(balanceSummaryGet).toHaveBeenCalledWith('arthur', '1900-01-01', getCorporateToday())
    expect(container.textContent).toContain('Saldo acumulado')
  })

  it('mostra o erro da consulta sem converter a falha em “Carga não definida”', async () => {
    balanceDaysList.mockRejectedValueOnce(new Error('Você não tem permissão para consultar esta pessoa.'))
    await act(async () => {
      root.render(<ManagerCalendar
        role="SUPERVISOR"
        entries={[]}
        squads={[{ id: 't1', name: 'S6' }]}
        collaborators={[{ id: 'arthur', name: 'Arthur', teamIds: ['t1'] }]}
      />)
    })
    const collaborator = container.querySelector<HTMLSelectElement>('select[aria-label="Colaborador"]')!
    await act(async () => {
      collaborator.value = 'arthur'
      collaborator.dispatchEvent(new Event('change', { bubbles: true }))
    })
    expect(container.textContent).toContain('Você não tem permissão para consultar esta pessoa.')
    expect(container.textContent).not.toContain('Carga não definida')
  })
})
