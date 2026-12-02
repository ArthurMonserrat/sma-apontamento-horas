import type { CalendarEvent } from '../types'
import type { SupabaseClient } from '@supabase/supabase-js'
import { corporateDataError, getCorporateDataClient, isCorporateDataActive } from '../../corporate/corporateData'

export interface CalendarEventService {
  listByRange(collaboratorId: string, startDate: string, endDate: string): Promise<CalendarEvent[]>
}

const demoEvents: CalendarEvent[] = [
  {
    id: 'vacation-demo-july', collaboratorId: 'demo-collaborator-001', type: 'VACATION',
    startDate: '2026-07-06', endDate: '2026-07-10', title: 'Férias corporativas', source: 'DEMO',
    recordedBy: 'supervisor-demo-001', createdAt: '2026-06-15T12:00:00.000Z',
  },
  {
    id: 'medical-partial-demo', collaboratorId: 'demo-collaborator-001', type: 'MEDICAL_LEAVE_PARTIAL',
    startDate: '2026-07-14', endDate: '2026-07-14', justifiedMinutes: 180, title: 'Afastamento parcial corporativo', source: 'DEMO',
    recordedBy: 'supervisor-demo-001', createdAt: '2026-07-14T12:00:00.000Z',
  },
  {
    id: 'medical-full-demo', collaboratorId: 'demo-collaborator-001', type: 'MEDICAL_LEAVE_FULL',
    startDate: '2026-07-16', endDate: '2026-07-16', title: 'Afastamento integral corporativo', source: 'DEMO',
    recordedBy: 'supervisor-demo-001', createdAt: '2026-07-16T12:00:00.000Z',
  },
]

export class DemoCalendarEventService implements CalendarEventService {
  async listByRange(collaboratorId: string, startDate: string, endDate: string) {
    return demoEvents.filter((event) =>
      event.collaboratorId === collaboratorId && event.endDate >= startDate && event.startDate <= endDate)
  }
}

type TimeOffRow = {
  id: string
  collaborator_id: string
  absence_type: string
  start_date: string
  end_date: string
  reason: string
  status: string
  decided_by?: string | null
  created_at: string
}

function eventType(absenceType: string): CalendarEvent['type'] {
  return /atestado|m[eé]dico|afastamento/i.test(absenceType) ? 'MEDICAL_LEAVE_FULL' : 'VACATION'
}

function rowToEvent(row: TimeOffRow): CalendarEvent {
  return {
    id: row.id,
    collaboratorId: row.collaborator_id,
    type: eventType(row.absence_type),
    startDate: row.start_date,
    endDate: row.end_date,
    title: row.absence_type,
    source: 'COMPANY',
    recordedBy: row.decided_by ?? undefined,
    note: row.reason,
    createdAt: row.created_at,
  }
}

export class SupabaseCalendarEventService implements CalendarEventService {
  private readonly getClient: () => SupabaseClient | null

  constructor(getClient: () => SupabaseClient | null = getCorporateDataClient) {
    this.getClient = getClient
  }

  async listByRange(collaboratorId: string, startDate: string, endDate: string) {
    const client = this.getClient()
    if (!client) throw new Error('Sessão corporativa indisponível. Entre novamente.')
    const { data, error } = await client
      .from('banco1_time_off_requests')
      .select('*')
      .eq('collaborator_id', collaboratorId)
      .eq('status', 'APPROVED')
      .lte('start_date', endDate)
      .gte('end_date', startDate)
      .order('start_date', { ascending: true })
    if (error) throw corporateDataError(error, 'Não foi possível carregar as ausências aprovadas.')
    return ((data ?? []) as TimeOffRow[]).map(rowToEvent)
  }
}

const demoCalendarEventService = new DemoCalendarEventService()
const supabaseCalendarEventService = new SupabaseCalendarEventService()

export const calendarEventService: CalendarEventService = {
  listByRange: (collaboratorId, startDate, endDate) => (isCorporateDataActive()
    ? supabaseCalendarEventService
    : demoCalendarEventService).listByRange(collaboratorId, startDate, endDate),
}
