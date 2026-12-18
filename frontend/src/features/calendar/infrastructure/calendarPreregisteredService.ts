import type { SupabaseClient } from '@supabase/supabase-js'
import { corporateDataError, getCorporateDataClient } from '../../corporate/corporateData'
import { toBalanceDay, type BalanceDay, type BalanceDayRow } from '../../collaborator/infrastructure/balanceDaysService'

export const PREREGISTERED_CALENDAR_ID_PREFIX = 'prereg:'

export type CalendarPreregisteredCollaborator = {
  id: string
  name: string
  jobTitle: string | null
  departmentIds: string[]
  teamIds: string[]
  isPreregistered: true
}

type CollaboratorRow = {
  id: string
  full_name: string
  job_title: string | null
  department_ids: string[] | null
  team_ids: string[] | null
}

type CalendarDayRow = BalanceDayRow & { preregistration_id: string }

export class CalendarPreregisteredService {
  private readonly getClient: () => SupabaseClient | null

  constructor(getClient: () => SupabaseClient | null = getCorporateDataClient) {
    this.getClient = getClient
  }

  private client() {
    const client = this.getClient()
    if (!client) throw new Error('Sessão corporativa indisponível. Entre novamente.')
    return client
  }

  async list(): Promise<CalendarPreregisteredCollaborator[]> {
    const { data, error } = await this.client().rpc('banco1_get_calendar_preregistered_collaborators')
    if (error) throw corporateDataError(error, 'Não foi possível carregar os colaboradores aguardando primeiro acesso.')
    return ((data ?? []) as CollaboratorRow[]).map((row) => ({
      id: `${PREREGISTERED_CALENDAR_ID_PREFIX}${row.id}`,
      name: row.full_name,
      jobTitle: row.job_title,
      departmentIds: row.department_ids ?? [],
      teamIds: row.team_ids ?? [],
      isPreregistered: true,
    }))
  }

  async listDays(collaboratorIds: string[], startDate: string, endDate: string): Promise<Array<{ collaboratorId: string; day: BalanceDay }>> {
    const ids = Array.from(new Set(collaboratorIds
      .filter((id) => id.startsWith(PREREGISTERED_CALENDAR_ID_PREFIX))
      .map((id) => id.slice(PREREGISTERED_CALENDAR_ID_PREFIX.length))))
    if (ids.length === 0) return []
    const { data, error } = await this.client().rpc('banco1_get_preregistered_calendar_days', {
      p_preregistration_ids: ids,
      p_start_date: startDate,
      p_end_date: endDate,
    })
    if (error) throw corporateDataError(error, 'Não foi possível carregar a carga dos pré-cadastrados.')
    return ((data ?? []) as CalendarDayRow[]).map((row) => ({
      collaboratorId: `${PREREGISTERED_CALENDAR_ID_PREFIX}${row.preregistration_id}`,
      day: toBalanceDay(row),
    }))
  }
}

export const calendarPreregisteredService = new CalendarPreregisteredService()
