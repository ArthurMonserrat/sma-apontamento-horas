import { beforeEach, describe, expect, it } from 'vitest'
import { createFakeSupabase } from '../../corporate/testing/fakeSupabaseClient'
import { WorkloadExceptionService } from './workloadExceptionService'

describe('WorkloadExceptionService', () => {
  const fake = createFakeSupabase()
  const service = new WorkloadExceptionService(() => fake.client)

  beforeEach(() => { fake.calls.length = 0; fake.rpcs.clear() })

  it('salva uma exceção fixa sem fim e envia minutos separados por dia', async () => {
    fake.rpcs.set('banco1_save_workload_exception', () => ({ data: 'exception-1', error: null }))
    await service.save({
      profileId: 'profile-1', type: 'FIXED', validFrom: '2026-12-15', validTo: null,
      weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 },
    })
    expect(fake.calls.at(-1)).toMatchObject({ rpc: 'banco1_save_workload_exception', payload: {
      p_profile_id: 'profile-1', p_exception_type: 'FIXED', p_valid_from: '2026-12-15', p_valid_to: null,
      p_monday_minutes: 360, p_tuesday_minutes: 360, p_wednesday_minutes: 360,
      p_thursday_minutes: 360, p_friday_minutes: 360,
    } })
  })

  it('envia as duas datas para uma exceção por período', async () => {
    fake.rpcs.set('banco1_save_workload_exception', () => ({ data: 'exception-2', error: null }))
    await service.save({
      profileId: 'profile-1', type: 'PERIOD', validFrom: '2026-12-20', validTo: '2026-12-20',
      weekdayMinutes: { monday: 0, tuesday: 0, wednesday: 480, thursday: 0, friday: 0 },
    })
    expect(fake.calls.at(-1)?.payload).toMatchObject({ p_exception_type: 'PERIOD', p_valid_from: '2026-12-20', p_valid_to: '2026-12-20' })
  })

  it('estima diferença de saldo e respeita a data mínima retornada pelo banco', async () => {
    fake.rpcs.set('banco1_preview_workload_exception', () => ({ data: [{ minimum_effective_date: '2026-12-21', estimated_balance_delta_minutes: 240, is_valid: true, message: null }], error: null }))
    await expect(service.preview({
      profileId: 'profile-1', type: 'FIXED', validFrom: '2026-12-21', validTo: null,
      weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 },
    })).resolves.toEqual({ minimumEffectiveDate: '2026-12-21', estimatedBalanceDeltaMinutes: 240, isValid: true, message: null })
    expect(fake.calls.at(-1)).toMatchObject({ rpc: 'banco1_preview_workload_exception', payload: {
      p_profile_id: 'profile-1', p_exception_id: null, p_valid_from: '2026-12-21', p_monday_minutes: 360,
    } })
  })

  it('corrige uma exceção existente pela RPC protegida, sem escrita direta na tabela', async () => {
    fake.rpcs.set('banco1_update_workload_exception', () => ({ data: 'exception-1', error: null }))
    await service.save({
      profileId: 'profile-1', exceptionId: 'exception-1', type: 'FIXED', validFrom: '2026-12-21', validTo: null,
      weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 },
    })
    expect(fake.calls.at(-1)).toMatchObject({ rpc: 'banco1_update_workload_exception', payload: {
      p_profile_id: 'profile-1', p_exception_id: 'exception-1', p_exception_type: 'FIXED', p_valid_from: '2026-12-21', p_valid_to: null,
    } })
    expect(fake.calls.filter((call) => call.table && call.op !== 'select')).toHaveLength(0)
  })

  it('mapeia a carga efetiva e o histórico retornado pelo banco', async () => {
    fake.rpcs.set('banco1_get_effective_workload', () => ({ data: [{ workload_defined: true, workload_source: 'SUPERVISOR_EXCEPTION', job_title: null, effective_from: '2026-12-01', monday_minutes: 300, tuesday_minutes: 360, wednesday_minutes: 420, thursday_minutes: 480, friday_minutes: 0 }], error: null }))
    fake.rpcs.set('banco1_list_workload_exceptions', () => ({ data: [{ id: 'e1', profile_id: 'p1', exception_type: 'PERIOD', valid_from: '2026-12-01', valid_to: '2026-12-05', monday_minutes_target: 300, tuesday_minutes_target: 360, wednesday_minutes_target: 420, thursday_minutes_target: 480, friday_minutes_target: 0, created_by: 'supervisor', created_at: '2026-12-01T10:00:00Z', ended_by: null, ended_at: null, cancelled_by: null, cancelled_at: null }], error: null }))
    fake.rpcs.set('banco1_list_workload_exception_audit_details', () => ({ data: [{ id: 'a1', workload_id: 'e1', actor_name: 'Suporte técnico', actor_kind: 'SUPPORT', annotation: 'Anotação administrativa', action: 'CORRECTED', changed_at: '2026-12-02T10:00:00Z', retroactive_from: '2026-12-01' }], error: null }))
    expect(await service.getEffective('p1', '2026-12-02')).toMatchObject({ workloadDefined: true, source: 'SUPERVISOR_EXCEPTION', weekdayMinutes: { monday: 300, friday: 0 } })
    expect(await service.list('p1')).toMatchObject([{ id: 'e1', type: 'PERIOD', weekdayMinutes: { monday: 300, friday: 0 }, history: [{ actorName: 'Suporte técnico', actorKind: 'SUPPORT', annotation: 'Anotação administrativa', action: 'CORRECTED', retroactiveFrom: '2026-12-01' }] }])
  })
})
