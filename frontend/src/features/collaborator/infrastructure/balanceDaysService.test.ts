import { describe, expect, it, vi } from 'vitest'
import { SupabaseBalanceDaysService, toDailySummary } from './balanceDaysService'

describe('linhas diárias do saldo', () => {
  it('consulta a RPC e converte a linha do banco sem recalcular valores', async () => {
    const rpc = vi.fn().mockResolvedValue({
      data: [{
        entry_date: '2026-11-03', workload_defined: true, workload_source: 'JOB_TITLE', job_title: 'Engenheiro',
        effective_from: '2026-10-13', expected_minutes: 480, worked_minutes: 510, regular_minutes: 480,
        extra_minutes: 30, missing_minutes: 0, balance_minutes: 30, is_future: false, is_holiday: false,
        absence_type: null, pending: false,
      }], error: null,
    })
    const service = new SupabaseBalanceDaysService(() => ({ rpc } as never))

    await expect(service.list('collaborator-1', '2026-11-01', '2026-11-30', ['2026-11-20'])).resolves.toEqual([
      expect.objectContaining({ date: '2026-11-03', expectedMinutes: 480, extraMinutes: 30, balanceMinutes: 30 }),
    ])
    expect(rpc).toHaveBeenCalledWith('banco1_get_balance_days', expect.objectContaining({
      p_profile_id: 'collaborator-1', p_start_date: '2026-11-01', p_end_date: '2026-11-30', p_holiday_dates: ['2026-11-20'],
    }))
  })

  it('falha explicitamente quando a migration de saldo não está aplicada', async () => {
    const service = new SupabaseBalanceDaysService(() => ({ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'function does not exist' } }) } as never))
    await expect(service.list('collaborator-1', '2026-11-01', '2026-11-30')).rejects.toThrow('migration de saldo')
  })

  it('preserva horas apontadas sem fabricar débito ou extra quando a carga ainda não existe', () => {
    expect(toDailySummary({
      date: '2026-11-03', workloadDefined: false, workloadSource: null, jobTitle: null, effectiveFrom: null,
      expectedMinutes: 0, workedMinutes: 120, regularMinutes: 0, extraMinutes: 0, missingMinutes: 0,
      balanceMinutes: 0, isFuture: false, isHoliday: false, absenceType: null, pending: false,
    })).toMatchObject({ workedMinutes: 120, expectedMinutes: 0, extraMinutes: 0, balanceMinutes: 0, workloadDefined: false, visualState: 'NO_WORKLOAD' })
  })
})
