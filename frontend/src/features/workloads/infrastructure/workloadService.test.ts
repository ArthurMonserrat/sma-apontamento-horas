import { describe, expect, it } from 'vitest'
import { LocalWorkloadService, SupabaseWorkloadService } from './workloadService'
import { createFakeSupabase } from '../../corporate/testing/fakeSupabaseClient'
import type { StorageLike } from '../../../shared/infrastructure/storage/browserStorage'

class MemoryStorage implements StorageLike {
  private values: Map<string, string>

  constructor(initial: Record<string, string> = {}) {
    this.values = new Map(Object.entries(initial))
  }

  getItem(key: string) { return this.values.get(key) ?? null }
  setItem(key: string, value: string) { this.values.set(key, value) }
}

function buildService(storage = new MemoryStorage()) {
  return new LocalWorkloadService({
    storage,
    createId: (() => { let id = 0; return () => `id-${++id}` })(),
    now: () => '2026-07-20T12:00:00.000Z',
  })
}

describe('carga horária administrativa', () => {
  it('permite primeiro cadastro quando a carga está ausente e impede duplicidade', async () => {
    const service = buildService()
    expect(await service.getCurrent('collaborator-1', '2026-07-20')).toBeNull()
    const created = await service.createInitial('collaborator-1', 480, '2026-07-20')
    expect(created).toMatchObject({ dailyMinutes: 480, effectiveFrom: '2026-07-20', status: 'APPROVED' })
    await expect(service.createInitial('collaborator-1', 360, '2026-07-20')).rejects.toThrow('já possui')
  })

  it('ignora solicitações antigas e não expõe API para mudança de carga pelo colaborador', async () => {
    const legacyStorage = new MemoryStorage({
      'sma:workloads:v1': JSON.stringify({
        version: 1,
        versions: [],
        requests: [{ id: 'legacy-request', status: 'PENDING' }],
      }),
    })
    const service = buildService(legacyStorage)

    expect(await service.listVersions('collaborator-1')).toEqual([])
    expect('listRequests' in service).toBe(false)
    expect('requestChange' in service).toBe(false)
    expect('applyApprovedRequest' in service).toBe(false)
    expect('rejectRequest' in service).toBe(false)
  })

  it('não persiste solicitações legadas ao cadastrar a carga administrativa', async () => {
    const legacyStorage = new MemoryStorage({
      'sma:workloads:v1': JSON.stringify({
        version: 1,
        versions: [],
        requests: [{ id: 'legacy-request', status: 'PENDING' }],
      }),
    })
    const service = buildService(legacyStorage)

    await service.createInitial('collaborator-1', 480, '2026-07-20')
    expect(JSON.parse(legacyStorage.getItem('sma:workloads:v1') ?? '{}')).not.toHaveProperty('requests')
  })
})

describe('carga efetiva corporativa', () => {
  it('lista o histórico combinado de cargo e exceções pela RPC protegida', async () => {
    const fake = createFakeSupabase()
    fake.rpcs.set('banco1_get_workload_history', () => ({ data: [{
      id: 'role-history-1', source: 'JOB_TITLE', job_title: 'Engenheiro', effective_from: '2026-10-13', effective_to: null,
      monday_minutes_target: 480, tuesday_minutes_target: 480, wednesday_minutes_target: 480, thursday_minutes_target: 480, friday_minutes_target: 480,
    }], error: null }))
    const service = new SupabaseWorkloadService(() => fake.client)

    await expect(service.listEffectiveHistory('collaborator-1')).resolves.toMatchObject([
      expect.objectContaining({ source: 'JOB_TITLE', jobTitle: 'Engenheiro', effectiveFrom: '2026-10-13', dailyMinutes: 480 }),
    ])
    expect(fake.calls.at(-1)).toMatchObject({ rpc: 'banco1_get_workload_history' })
  })

  it('obtém origem, cargo, minutos e vigência exclusivamente da RPC do banco', async () => {
    const fake = createFakeSupabase()
    fake.rpcs.set('banco1_get_balance_days', () => ({ data: [{
      entry_date: '2026-11-03', workload_defined: true, workload_source: 'JOB_TITLE', job_title: 'Estagiário',
      effective_from: '2026-10-13', expected_minutes: 360, worked_minutes: 0, regular_minutes: 0,
      extra_minutes: 0, missing_minutes: 360, balance_minutes: -360, is_future: false, is_holiday: false,
      absence_type: null, pending: true,
    }], error: null }))
    const service = new SupabaseWorkloadService(() => fake.client)

    await expect(service.getEffective('collaborator-1', '2026-11-03')).resolves.toMatchObject({
      source: 'JOB_TITLE', jobTitle: 'Estagiário', dailyMinutes: 360, effectiveFrom: '2026-10-13',
    })
    expect(fake.calls.at(-1)).toMatchObject({ rpc: 'banco1_get_balance_days' })
  })

  it('retorna nulo quando o banco informa que não há carga vigente', async () => {
    const fake = createFakeSupabase()
    fake.rpcs.set('banco1_get_balance_days', () => ({ data: [{
      entry_date: '2026-11-03', workload_defined: false, workload_source: null, job_title: null,
      effective_from: null, expected_minutes: 0, worked_minutes: 120, regular_minutes: 0,
      extra_minutes: 0, missing_minutes: 0, balance_minutes: 0, is_future: false, is_holiday: false,
      absence_type: null, pending: false,
    }], error: null }))
    const service = new SupabaseWorkloadService(() => fake.client)

    await expect(service.getEffective('collaborator-1', '2026-11-03')).resolves.toBeNull()
  })

  it('grava exceção fixa pela RPC autorizada, sem insert ou update direto na tabela', async () => {
    const fake = createFakeSupabase()
    fake.rpcs.set('banco1_save_workload_exception', (args, tables) => {
      const row = {
        id: 'exception-1', profile_id: args.p_profile_id, daily_minutes_target: 360,
        monday_minutes_target: args.p_monday_minutes, tuesday_minutes_target: args.p_tuesday_minutes,
        wednesday_minutes_target: args.p_wednesday_minutes, thursday_minutes_target: args.p_thursday_minutes,
        friday_minutes_target: args.p_friday_minutes, valid_from: args.p_valid_from, valid_to: null,
        created_at: '2026-12-14T10:00:00Z',
      }
      tables.set('workloads', [row])
      return { data: 'exception-1', error: null }
    })
    const service = new SupabaseWorkloadService(() => fake.client)
    await expect(service.saveVersion('collaborator-1', {
      effectiveFrom: '2026-12-15', weekdayMinutes: { monday: 360, tuesday: 360, wednesday: 360, thursday: 360, friday: 360 },
    })).resolves.toMatchObject({ id: 'exception-1', collaboratorId: 'collaborator-1', effectiveFrom: '2026-12-15' })
    expect(fake.calls.find((call) => call.rpc === 'banco1_save_workload_exception')).toBeDefined()
    expect(fake.calls.filter((call) => call.table && call.op !== 'select')).toHaveLength(0)
  })
})
