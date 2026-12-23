// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { TimeEntryForm } from './TimeEntryForm'

const submit = vi.hoisted(() => vi.fn())

vi.mock('./useTimeEntryForm', () => ({
  useTimeEntryForm: () => ({
    mode: 'CREATE',
    values: {
      startDate: '2026-12-21', endDate: '2026-12-21', weekdaysOnly: true,
      contractorNumber: '26AU001E', activityId: '', startTime: '', endTime: '',
      hours: '', minutes: '', hoursPerDay: '', details: '', funcaoContrato: '', editReason: '',
    },
    errors: {}, editReasonError: null, isLoading: false, isSubmitting: false,
    isReusingLastEntry: false, submitError: null, successMessage: null, reuseLastEntryMessage: null,
    projectCatalog: undefined, projectCodes: undefined, projectLoadError: null,
    activityCatalog: undefined, activityDepartmentDefined: true, activityDepartmentName: undefined, activityLoadError: null,
    setField: vi.fn(), reuseLastEntry: vi.fn(), submit,
  }),
}))
vi.mock('../session/useSession', () => ({ useSession: () => ({ profile: null, session: null }) }))
vi.mock('../rdo/CreateRdoButton', () => ({ CreateRdoButton: () => null }))
vi.mock('../rdo/rdoParser', () => ({ parseRdo: vi.fn() }))

let root: Root
let container: HTMLDivElement

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  submit.mockResolvedValue(true)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.clearAllMocks()
})

describe('ações do formulário de apontamento', () => {
  it('salva e inicia outra atividade com as datas e o projeto mantidos pelo formulário', async () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { callback(0); return 1 })
    await act(async () => {
      root.render(<MemoryRouter><TimeEntryForm /></MemoryRouter>)
    })
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent?.includes('Salvar e lançar outra atividade'))
    expect(button).toBeTruthy()
    await act(async () => { (button as HTMLButtonElement).click() })

    expect(submit).toHaveBeenCalledWith([], undefined, true)
    expect(document.activeElement?.id).toBe('activity')
  })
})
