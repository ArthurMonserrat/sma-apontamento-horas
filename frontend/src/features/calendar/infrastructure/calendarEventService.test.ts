import { describe, expect, it } from 'vitest'
import { DemoCalendarEventService, SupabaseCalendarEventService } from './calendarEventService'
import { createFakeSupabase } from '../../corporate/testing/fakeSupabaseClient'

describe('DemoCalendarEventService', () => {
  it('retorna apenas eventos do colaborador e do intervalo solicitado', async () => {
    const service = new DemoCalendarEventService()
    const events = await service.listByRange('demo-collaborator-001', '2026-07-01', '2026-07-31')
    expect(events.map((event) => event.type)).toEqual(['VACATION', 'MEDICAL_LEAVE_PARTIAL', 'MEDICAL_LEAVE_FULL'])
    expect(events.every((event) => event.collaboratorId === 'demo-collaborator-001')).toBe(true)
  })

  it('não expõe eventos a outro colaborador', async () => {
    await expect(new DemoCalendarEventService().listByRange('other', '2026-01-01', '2026-12-31')).resolves.toEqual([])
  })
})

describe('SupabaseCalendarEventService', () => {
  it('converte apenas ausências aprovadas em eventos corporativos', async () => {
    const fake = createFakeSupabase()
    fake.tables.set('banco1_time_off_requests', [
      { id: 'vacation-1', collaborator_id: 'collaborator-1', absence_type: 'Férias', start_date: '2026-11-10', end_date: '2026-11-12', reason: 'Descanso', status: 'APPROVED', decided_by: 'sup-1', created_at: '2026-11-01T10:00:00Z' },
      { id: 'rejected-1', collaborator_id: 'collaborator-1', absence_type: 'Folga', start_date: '2026-11-15', end_date: '2026-11-15', reason: 'Não aprovada', status: 'REJECTED', decided_by: 'sup-1', created_at: '2026-11-01T10:00:00Z' },
      { id: 'cancelled-1', collaborator_id: 'collaborator-1', absence_type: 'Atestado Médico', start_date: '2026-11-20', end_date: '2026-11-20', reason: 'Cancelada', status: 'CANCELLED', decided_by: 'sup-1', created_at: '2026-11-01T10:00:00Z' },
    ])
    const service = new SupabaseCalendarEventService(() => fake.client)

    await expect(service.listByRange('collaborator-1', '2026-11-01', '2026-11-30')).resolves.toEqual([
      expect.objectContaining({ id: 'vacation-1', type: 'VACATION', source: 'COMPANY', startDate: '2026-11-10', endDate: '2026-11-12', recordedBy: 'sup-1' }),
    ])
  })
})
