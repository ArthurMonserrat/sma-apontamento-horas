import type { SupabaseClient } from '@supabase/supabase-js'
import { corporateDataError, getCorporateDataClient } from '../../corporate/corporateData'
import { balanceMigrationError } from './balanceSummaryService'
import type { DailySummary, CalendarVisualState } from '../../calendar/types'

export type BalanceDay = {
  date: string
  workloadDefined: boolean
  workloadSource: 'JOB_TITLE' | 'CONTRACTUAL' | 'SUPERVISOR_EXCEPTION' | null
  jobTitle: string | null
  effectiveFrom: string | null
  expectedMinutes: number
  workedMinutes: number
  regularMinutes: number
  extraMinutes: number
  missingMinutes: number
  balanceMinutes: number
  isFuture: boolean
  isHoliday: boolean
  absenceType: string | null
  pending: boolean
  balanceStarted: boolean
}

export type BalanceDayRow = {
  entry_date: string
  workload_defined: boolean
  workload_source: string | null
  job_title: string | null
  effective_from: string | null
  expected_minutes: number
  worked_minutes: number
  regular_minutes: number
  extra_minutes: number
  missing_minutes: number
  balance_minutes: number
  is_future: boolean
  is_holiday: boolean
  absence_type: string | null
  pending: boolean
  balance_started?: boolean
}

export type CollaboratorBalanceDay = { collaboratorId: string; day: BalanceDay }

function sourceOf(value: string | null): BalanceDay['workloadSource'] {
  return value === 'JOB_TITLE' || value === 'CONTRACTUAL' || value === 'SUPERVISOR_EXCEPTION' ? value : null
}

export function toBalanceDay(row: BalanceDayRow): BalanceDay {
  return {
    date: row.entry_date,
    workloadDefined: Boolean(row.workload_defined),
    workloadSource: sourceOf(row.workload_source),
    jobTitle: row.job_title,
    effectiveFrom: row.effective_from,
    expectedMinutes: Number(row.expected_minutes ?? 0),
    workedMinutes: Number(row.worked_minutes ?? 0),
    regularMinutes: Number(row.regular_minutes ?? 0),
    extraMinutes: Number(row.extra_minutes ?? 0),
    missingMinutes: Number(row.missing_minutes ?? 0),
    balanceMinutes: Number(row.balance_minutes ?? 0),
    isFuture: Boolean(row.is_future),
    isHoliday: Boolean(row.is_holiday),
    absenceType: row.absence_type,
    pending: Boolean(row.pending),
    balanceStarted: Boolean(row.balance_started),
  }
}

function visualState(day: BalanceDay): CalendarVisualState {
  if (day.isHoliday) return 'HOLIDAY'
  if (day.absenceType) return /atestado|m[eé]dico|afastamento/i.test(day.absenceType) ? 'MEDICAL_LEAVE' : 'VACATION'
  if (day.expectedMinutes === 0 && day.workedMinutes === 0) return 'NO_SCHEDULE'
  if (!day.balanceStarted) return 'PRE_BALANCE'
  if (!day.workloadDefined) return 'NO_WORKLOAD'
  if (day.workedMinutes === 0) return 'NO_ENTRY'
  if (day.workedMinutes < day.expectedMinutes) return 'INCOMPLETE'
  if (day.workedMinutes === day.expectedMinutes) return 'COMPLETE'
  return 'EXCEEDED'
}

export function toDailySummary(day: BalanceDay): DailySummary {
  return {
    date: day.date,
    baseExpectedMinutes: day.expectedMinutes,
    expectedMinutes: day.expectedMinutes,
    justifiedMinutes: 0,
    workedMinutes: day.workedMinutes,
    regularMinutes: day.regularMinutes,
    extraMinutes: day.extraMinutes,
    missingMinutes: day.missingMinutes,
    balanceMinutes: day.balanceMinutes,
    isFuture: day.isFuture,
    hasIntegralEventConflict: false,
    visualState: visualState(day),
    workloadDefined: day.workloadDefined,
    balanceStarted: day.balanceStarted,
  }
}

export class SupabaseBalanceDaysService {
  private readonly getClient: () => SupabaseClient | null

  constructor(getClient: () => SupabaseClient | null = getCorporateDataClient) {
    this.getClient = getClient
  }

  async list(collaboratorId: string, startDate: string, endDate: string) {
    const client = this.getClient()
    if (!client) throw new Error('Sessão corporativa indisponível. Entre novamente.')
    const { data, error } = await client.rpc('banco1_get_balance_days', {
      p_profile_id: collaboratorId,
      p_start_date: startDate,
      p_end_date: endDate,
    })
    if (error) {
      if (error.code === 'PGRST202' || /banco1_get_balance_days|function .* does not exist/i.test(error.message ?? '')) throw balanceMigrationError()
      throw corporateDataError(error, 'Não foi possível carregar o calendário de saldo.')
    }
    return (Array.isArray(data) ? data : []).map((row) => toBalanceDay(row as BalanceDayRow))
  }

  async listForCollaborators(collaboratorIds: string[], startDate: string, endDate: string): Promise<CollaboratorBalanceDay[]> {
    const client = this.getClient()
    if (!client) throw new Error('Sessão corporativa indisponível. Entre novamente.')
    const profileIds = Array.from(new Set(collaboratorIds.filter(Boolean)))
    if (profileIds.length === 0) return []
    const { data, error } = await client.rpc('banco1_get_team_balance_days', {
      p_profile_ids: profileIds,
      p_start_date: startDate,
      p_end_date: endDate,
    })
    if (error) {
      if (error.code === 'PGRST202' || /banco1_get_team_balance_days|function .* does not exist/i.test(error.message ?? '')) {
        const rows = await Promise.all(profileIds.map(async (collaboratorId) => ({
          collaboratorId,
          days: await this.list(collaboratorId, startDate, endDate),
        })))
        return rows.flatMap(({ collaboratorId, days }) => days.map((day) => ({ collaboratorId, day })))
      }
      throw corporateDataError(error, 'Não foi possível carregar o calendário da equipe.')
    }
    return (Array.isArray(data) ? data : []).map((row) => {
      const balanceRow = row as BalanceDayRow & { collaborator_id: string }
      return { collaboratorId: balanceRow.collaborator_id, day: toBalanceDay(balanceRow) }
    })
  }
}

export const balanceDaysService = new SupabaseBalanceDaysService()
