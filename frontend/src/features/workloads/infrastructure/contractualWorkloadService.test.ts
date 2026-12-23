import { beforeEach, describe, expect, it } from 'vitest'
import { createFakeSupabase } from '../../corporate/testing/fakeSupabaseClient'
import { ContractualWorkloadService } from './contractualWorkloadService'

describe('ContractualWorkloadService', () => {
  const fake = createFakeSupabase()
  const service = new ContractualWorkloadService(() => fake.client)

  beforeEach(() => { fake.calls.length = 0; fake.rpcs.clear() })

  it('loads historical versions and the current effective source for a profile', async () => {
    fake.rpcs.set('banco1_get_contractual_workload_context', () => ({ data: {
      system_entry_date: '2026-01-10',
      job_title: 'Desenhista/Auxiliar',
      effective: { workload_defined: true, workload_source: 'CONTRACTUAL', effective_from: '2026-02-01', monday_minutes: 360, tuesday_minutes: 360, wednesday_minutes: 360, thursday_minutes: 360, friday_minutes: 360 },
      versions: [{ id: 'c1', valid_from: '2026-02-01', valid_to: null, monday_minutes: 360, tuesday_minutes: 360, wednesday_minutes: 360, thursday_minutes: 360, friday_minutes: 360, created_at: '2026-02-01T10:00:00Z', superseded_at: null }],
      audit: [{ id: 'a1', effective_from: '2026-02-01', actor_name: 'Diretoria', actor_kind: 'USER', annotation: null, action: 'CREATED', changed_at: '2026-02-01T10:00:00Z' }],
    }, error: null }))
    await expect(service.getContext('profile-1', null)).resolves.toMatchObject({
      systemEntryDate: '2026-01-10',
      effective: { source: 'CONTRACTUAL', weekdayMinutes: { monday: 360, friday: 360 } },
      versions: [{ id: 'c1', validFrom: '2026-02-01', supersededAt: null }],
      audit: [{ actorKind: 'USER', actorName: 'Diretoria' }],
    })
    expect(fake.calls.at(-1)).toMatchObject({ rpc: 'banco1_get_contractual_workload_context', payload: { p_profile_id: 'profile-1', p_preregistration_id: null } })
  })

  it('previews the balance change and sends the selected weekday minutes', async () => {
    fake.rpcs.set('banco1_preview_contractual_workload', () => ({ data: [{ minimum_effective_date: '2026-01-10', estimated_balance_delta_minutes: 120, is_valid: true, message: null }], error: null }))
    await expect(service.preview({
      profileId: 'profile-1', preregistrationId: null, validFrom: '2026-01-10',
      weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 },
    })).resolves.toEqual({ minimumEffectiveDate: '2026-01-10', estimatedBalanceDeltaMinutes: 120, isValid: true, message: null })
    expect(fake.calls.at(-1)).toMatchObject({ rpc: 'banco1_preview_contractual_workload', payload: {
      p_profile_id: 'profile-1', p_preregistration_id: null, p_valid_from: '2026-01-10', p_monday_minutes: 360, p_friday_minutes: 360,
    } })
  })

  it('saves a pending preregistration for first-login application and never writes the table directly', async () => {
    fake.rpcs.set('banco1_save_contractual_workload', () => ({ data: 'contract-1', error: null }))
    await expect(service.save({
      profileId: null, preregistrationId: 'pending-1', validFrom: '2026-01-10',
      weekdayMinutes: { monday: 240, tuesday: 240, wednesday: 240, thursday: 240, friday: 240 },
    })).resolves.toBe('contract-1')
    expect(fake.calls.at(-1)).toMatchObject({ rpc: 'banco1_save_contractual_workload', payload: {
      p_profile_id: null, p_preregistration_id: 'pending-1', p_valid_from: '2026-01-10', p_monday_minutes: 240,
    } })
    expect(fake.calls.filter((call) => call.table && call.op !== 'select')).toHaveLength(0)
  })
})

