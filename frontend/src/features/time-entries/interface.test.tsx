import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ConfirmDialog } from '../../shared/ui/ConfirmDialog'
import { demoCollaborator } from '../../demo/fixtures/demoData'
import { SessionContext } from '../session/sessionContext'
import { HistoryFilters } from '../history/HistoryFilters'
import type { HistoryFiltersValue } from '../history/useTimeEntryHistory'
import { TimeEntryForm } from './TimeEntryForm'
import { TimeEntryFields } from './TimeEntryFields'
import type { TimeEntryFormValues } from './useTimeEntryForm'

const values: TimeEntryFormValues = {
  startDate: '2026-07-20', endDate: '2026-07-20', weekdaysOnly: true, contractorNumber: '', activityId: '',
  startTime: '', endTime: '', hours: '8', minutes: '0', hoursPerDay: '8', details: '', funcaoContrato: '', editReason: '',
}

const filters: HistoryFiltersValue = {
  mode: 'MONTH', day: '2026-07-20', month: '2026-07', startDate: '2026-07-01', endDate: '2026-07-20',
  contractorNumber: '', activityId: '', funcaoContrato: '', status: 'ACTIVE',
}

describe('markup acessível de apontamentos e histórico', () => {
  it('oferece número do projeto/obra e atividade realizada', () => {
    const markup = renderToStaticMarkup(<TimeEntryFields values={values} errors={{}} maxDate="2026-07-20" onChange={vi.fn()} />)
    expect(markup).toContain('Número do projeto / obra')
    expect(markup).toContain('Atividade realizada')
    expect(markup).toContain('Outros')
  })
  it('associa labels aos campos e limita somente a data inicial ao dia corporativo', () => {
    const markup = renderToStaticMarkup(<TimeEntryFields values={values} errors={{}} maxDate="2026-07-20" onChange={vi.fn()} />)
    expect(markup).toContain('for="entry-start-date"')
    expect(markup).toContain('for="entry-end-date"')
    expect(markup).toContain('max="2026-07-20"')
    expect(markup).not.toMatch(/id="entry-end-date"[^>]*max=/)
    expect(markup).toContain('for="project-code"')
    expect(markup).toContain('text-base')
  })

  it('oferece busca por código e título reduzido sem cliente', () => {
    const markup = renderToStaticMarkup(<TimeEntryFields values={values} errors={{}} maxDate="2026-07-20" projectCatalog={[{ code: 'OBRA-01', title: 'Teste' }, { code: 'OBRA-02', title: null }]} onChange={vi.fn()} />)
    expect(markup).not.toContain('name="clientName"')
    expect(markup).toContain('Número do projeto / obra')
    expect(markup).toContain('OBRA-01')
    expect(markup).toContain('OBRA-02')
    expect(markup).toContain('OBRA-01 — Teste')
    expect(markup).toContain('Pesquisar projetos')
    expect(markup).toContain('Abrir lista de projetos')
    expect(markup).not.toContain('LD')
  })

  it('usa o mesmo seletor pesquisável do projeto para atividades e agrupa por departamento', () => {
    const markup = renderToStaticMarkup(<TimeEntryFields
      values={values}
      errors={{}}
      maxDate="2026-07-20"
      corporateSession
      activityCatalog={[
        { id: 'a1', groupId: 'g1', groupName: 'Projetos', departmentId: 'd1', departmentName: 'Projetos', name: 'Autodiagnóstico PNRs', sortOrder: 1, type: 'TRABALHO' },
        { id: 'a2', groupId: 'g2', groupName: 'Civil', departmentId: 'd2', departmentName: 'Civil', name: 'CAPEX', sortOrder: 2, type: 'TRABALHO' },
      ]}
      activityDepartmentName="Projetos"
      onChange={vi.fn()}
    />)
    expect(markup).toContain('Pesquisar atividades')
    expect(markup).toContain('Abrir lista de atividades')
    expect(markup).toContain('Projetos')
    expect(markup).toContain('Civil')
    expect(markup).toContain('Autodiagnóstico PNRs')
    expect(markup).not.toContain('Autodiagnóstico PNRs — Projetos')
  })

  it('usa somente os campos manuais de projeto/obra e atividade', () => {
    const markup = renderToStaticMarkup(<TimeEntryFields values={values} errors={{}} maxDate="2026-07-20" onChange={vi.fn()} />)
    expect(markup).toContain('Número do projeto / obra')
    expect(markup).toContain('Atividade realizada')
    expect(markup).not.toContain('Cliente')
    expect(markup).not.toContain('Disciplina')
    expect(markup).not.toContain('Tipo de documento')
    expect(markup).toContain('Com data final diferente, o mesmo horário é repetido em cada dia. Para horários diferentes por dia, faça um apontamento para cada dia.')
  })

  it('mantém o intervalo de datas disponível para um novo apontamento', () => {
    const markup = renderToStaticMarkup(<TimeEntryFields values={values} errors={{}} maxDate="2026-07-20" allowBatchMode onChange={vi.fn()} />)
    expect(markup).toContain('id="entry-end-date"')
    expect(markup).not.toContain('id="entry-end-date" type="date" min="2026-07-20" max="2026-07-20" disabled')
    expect(markup).toContain('Somente dias úteis')
  })

  it('replica a sequência do formulário sem duração visível e com função contratual', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <SessionContext.Provider value={{ session: null, profile: demoCollaborator, isLoading: false, signIn: vi.fn(), signOut: vi.fn() }}>
          <TimeEntryForm />
        </SessionContext.Provider>
      </MemoryRouter>,
    )
    expect(markup).toContain('Importar arquivo RDO para preenchimento automático')
    expect(markup).toContain('Detalhamento das atividades')
    expect(markup).toMatch(/id="details"[^>]*maxLength="1500"/)
    expect(markup).toContain('0/1500')
    expect(markup).toContain('Hora de início')
    expect(markup).toContain('Hora de fim')
    expect(markup).toContain('Como deseja informar o tempo?')
    expect(markup).toContain('Início e fim')
    expect(markup).toContain('Horas por dia')
    expect(markup).toContain('Esses horários definem a quantidade de horas apontada em cada dia.')
    expect(markup).toMatch(/id="start-time"[^>]*type="text"[^>]*required/)
    expect(markup).toMatch(/id="end-time"[^>]*type="text"[^>]*required/)
    expect(markup).toContain('Mostrar horários para hora de início')
    expect(markup).toContain('Salvar e lançar outra atividade')
    expect(markup).toContain('ui-file-input')
    expect(markup).toContain('Função do profissional de acordo com o contrato do cliente final')
    expect(markup).toContain('Opcional. Preencha a categoria conforme o contrato ou a orientação do gestor.')
    expect(markup).toContain('Gerar RDO (PDF)')
    expect(markup).toContain('Gerar RDO (Word)')
    expect(markup).not.toContain('Como deseja preencher?')
    expect(markup).not.toContain('Duração em horas e minutos')
  })


  it('oferece filtros de período e dados individuais com labels', () => {
    const markup = renderToStaticMarkup(<HistoryFilters value={filters} onChange={vi.fn()} onApply={vi.fn()} />)
    expect(markup).toContain('aria-label="Filtros do histórico"')
    expect(markup).toContain('for="history-mode"')
    expect(markup).toContain('for="history-contractor"')
    expect(markup).toContain('for="history-activity"')
    expect(markup).toContain('for="history-function"')
    expect(markup).toContain('Número do projeto / obra')
    expect(markup).not.toContain('Cliente')
    expect(markup).not.toContain('Disciplina')
    expect(markup).not.toContain('Tipo de documento')
    expect(markup).toContain('Situação do apontamento')
    expect(markup).toContain('Somente ativos')
    expect(markup).toContain('Somente cancelados')
    expect(markup).not.toContain('Exibição paginada')
  })

  it('nomeia a confirmação de cancelamento sem usar alert do navegador', () => {
    const markup = renderToStaticMarkup(<ConfirmDialog open title="Cancelar apontamento?" description="Confirme a operação" confirmLabel="Confirmar" onCancel={vi.fn()} onConfirm={vi.fn()} />)
    expect(markup).toContain('role="dialog"')
    expect(markup).toContain('aria-modal="true"')
    expect(markup).toContain('Cancelar apontamento?')
  })

  it('oferece o atalho para reutilizar o último apontamento em um novo lançamento', () => {
    const markup = renderToStaticMarkup(
      <MemoryRouter>
        <SessionContext.Provider value={{ session: null, profile: demoCollaborator, isLoading: false, signIn: vi.fn(), signOut: vi.fn() }}>
          <TimeEntryForm />
        </SessionContext.Provider>
      </MemoryRouter>,
    )

    expect(markup).toContain('Usar último apontamento')
    expect(markup).toContain('Dados de identificação serão preenchidos; data e detalhamento permanecem para revisão.')
    expect(markup).not.toContain('Lista de Documentos (LD)')
    expect(markup).not.toContain('Selecionar projeto')
  })
})
