import { describe, expect, it, vi } from 'vitest'
import { SupabaseBalanceSummaryService } from './balanceSummaryService'

describe('saldo acumulado agregado', () => {
  it('faz uma única chamada RPC e converte os minutos retornados pelo banco', async () => {
    const rpc = vi.fn().mockResolvedValue({ data: [{ has_workload: true, first_effective_date: '2026-11-01', expected_minutes: 960, worked_minutes: 1020, regular_minutes: 960, extra_minutes: 60, missing_minutes: 0, balance_minutes: 60, pending_days: 0 }], error: null })
    const service = new SupabaseBalanceSummaryService(() => ({ rpc } as never))
    await expect(service.get('collaborator-1', '2026-11-01', '2026-11-30', ['2026-11-20'])).resolves.toMatchObject({ hasWorkload: true, expectedMinutes: 960, workedMinutes: 1020, extraMinutes: 60, balanceMinutes: 60 })
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith('banco1_get_balance_summary', expect.objectContaining({ p_profile_id: 'collaborator-1', p_start_date: '2026-11-01', p_end_date: '2026-11-30', p_holiday_dates: ['2026-11-20'] }))
  })

  it('não calcula localmente quando a RPC ainda não existe', async () => {
    const service = new SupabaseBalanceSummaryService(() => ({ rpc: vi.fn().mockResolvedValue({ data: null, error: { code: 'PGRST202', message: 'function banco1_get_balance_summary does not exist' } }) } as never))
    await expect(service.get('collaborator-1', '2026-11-01', '2026-11-30')).rejects.toThrow('migration de saldo')
  })
})
