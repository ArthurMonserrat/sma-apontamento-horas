import { describe, expect, it, vi } from 'vitest'
import { CalendarPreregisteredService } from './calendarPreregisteredService'

describe('calendário de colaboradores pré-cadastrados', () => {
  it('converte os dados recebidos da RPC sem expor acesso direto à tabela', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{
      id: 'prereg-1', full_name: 'Pessoa aguardando', job_title: 'Estagiário',
      department_ids: ['department-1'], department_names: ['Projetos'], team_ids: ['team-1'], created_at: '2026-12-02T10:00:00Z',
    }], error: null })
    const service = new CalendarPreregisteredService(() => ({ rpc } as never))

    await expect(service.list()).resolves.toEqual([{
      id: 'prereg:prereg-1', name: 'Pessoa aguardando', jobTitle: 'Estagiário',
      departmentIds: ['department-1'], teamIds: ['team-1'], isPreregistered: true,
    }])
    expect(rpc).toHaveBeenCalledWith('banco1_get_calendar_preregistered_collaborators')
  })

  it('envia somente IDs de pré-cadastro e mapeia a carga diária da RPC', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{
      preregistration_id: 'prereg-1', entry_date: '2026-12-03', workload_defined: true,
      workload_source: 'JOB_TITLE', job_title: 'Estagiário', effective_from: '2026-12-02',
      expected_minutes: 360, worked_minutes: 0, regular_minutes: 0, extra_minutes: 0,
      missing_minutes: 0, balance_minutes: 0, is_future: false, is_holiday: false,
      absence_type: null, pending: false, balance_started: false,
    }], error: null })
    const service = new CalendarPreregisteredService(() => ({ rpc } as never))

    await expect(service.listDays(['prereg:prereg-1', 'active-profile'], '2026-12-01', '2026-12-31')).resolves.toEqual([{
      collaboratorId: 'prereg:prereg-1',
      day: expect.objectContaining({ expectedMinutes: 360, balanceStarted: false, pending: false }),
    }])
    expect(rpc).toHaveBeenCalledWith('banco1_get_preregistered_calendar_days', {
      p_preregistration_ids: ['prereg-1'], p_start_date: '2026-12-01', p_end_date: '2026-12-31',
    })
  })
})
