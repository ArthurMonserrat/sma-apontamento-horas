import { corporateDataError, getCorporateDataClient } from '../../corporate/corporateData'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { WorkloadWeekdayMinutes } from '../types'

export type WorkloadExceptionType = 'FIXED' | 'PERIOD'

export type WorkloadException = {
  id: string
  profileId: string
  type: WorkloadExceptionType
  validFrom: string
  validTo: string | null
  weekdayMinutes: WorkloadWeekdayMinutes
  createdBy: string
  createdAt: string
  endedBy: string | null
  endedAt: string | null
  cancelledBy: string | null
  cancelledAt: string | null
}

export type EffectiveWeekdayWorkload = {
  workloadDefined: boolean
  source: 'JOB_TITLE' | 'SUPERVISOR_EXCEPTION'
  jobTitle: string | null
  effectiveFrom: string
  weekdayMinutes: WorkloadWeekdayMinutes
}

type ExceptionRow = {
  id: string; profile_id: string; exception_type: WorkloadExceptionType; valid_from: string; valid_to: string | null
  monday_minutes_target: number; tuesday_minutes_target: number; wednesday_minutes_target: number; thursday_minutes_target: number; friday_minutes_target: number
  created_by: string; created_at: string; ended_by: string | null; ended_at: string | null; cancelled_by: string | null; cancelled_at: string | null
}

function mapException(row: ExceptionRow): WorkloadException {
  return {
    id: row.id, profileId: row.profile_id, type: row.exception_type, validFrom: row.valid_from, validTo: row.valid_to,
    weekdayMinutes: { monday: Number(row.monday_minutes_target), tuesday: Number(row.tuesday_minutes_target), wednesday: Number(row.wednesday_minutes_target), thursday: Number(row.thursday_minutes_target), friday: Number(row.friday_minutes_target) },
    createdBy: row.created_by, createdAt: row.created_at, endedBy: row.ended_by, endedAt: row.ended_at,
    cancelledBy: row.cancelled_by, cancelledAt: row.cancelled_at,
  }
}

export class WorkloadExceptionService {
  private readonly getClient: () => SupabaseClient | null

  constructor(getClient: () => SupabaseClient | null = getCorporateDataClient) {
    this.getClient = getClient
  }

  private client() {
    const client = this.getClient()
    if (!client) throw new Error('Entre com sua conta corporativa para consultar exceções de carga.')
    return client
  }

  async getEffective(profileId: string, date: string): Promise<EffectiveWeekdayWorkload | null> {
    const { data, error } = await this.client().rpc('banco1_get_effective_workload', { p_profile_id: profileId, p_reference_date: date })
    if (error) throw corporateDataError(error, 'Não foi possível carregar a carga efetiva do colaborador.')
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
    if (!row) return null
    return {
      workloadDefined: Boolean(row.workload_defined),
      source: row.workload_source === 'SUPERVISOR_EXCEPTION' ? 'SUPERVISOR_EXCEPTION' : 'JOB_TITLE',
      jobTitle: typeof row.job_title === 'string' ? row.job_title : null,
      effectiveFrom: String(row.effective_from ?? ''),
      weekdayMinutes: { monday: Number(row.monday_minutes ?? 0), tuesday: Number(row.tuesday_minutes ?? 0), wednesday: Number(row.wednesday_minutes ?? 0), thursday: Number(row.thursday_minutes ?? 0), friday: Number(row.friday_minutes ?? 0) },
    }
  }

  async list(profileId: string) {
    const { data, error } = await this.client().rpc('banco1_list_workload_exceptions', { p_profile_id: profileId })
    if (error) throw corporateDataError(error, 'Não foi possível carregar as exceções de carga.')
    return ((data ?? []) as ExceptionRow[]).map(mapException)
  }

  async save(input: { profileId: string; type: WorkloadExceptionType; validFrom: string; validTo: string | null; weekdayMinutes: WorkloadWeekdayMinutes }) {
    const { data, error } = await this.client().rpc('banco1_save_workload_exception', {
      p_profile_id: input.profileId, p_exception_type: input.type, p_valid_from: input.validFrom, p_valid_to: input.validTo,
      p_monday_minutes: input.weekdayMinutes.monday, p_tuesday_minutes: input.weekdayMinutes.tuesday,
      p_wednesday_minutes: input.weekdayMinutes.wednesday, p_thursday_minutes: input.weekdayMinutes.thursday,
      p_friday_minutes: input.weekdayMinutes.friday,
    })
    if (error) throw corporateDataError(error, 'Não foi possível salvar a exceção de carga.')
    return String(data)
  }

  async close(exceptionId: string, validTo: string) {
    const { error } = await this.client().rpc('banco1_close_workload_exception', { p_exception_id: exceptionId, p_valid_to: validTo })
    if (error) throw corporateDataError(error, 'Não foi possível encerrar a exceção fixa.')
  }

  async removeFuture(exceptionId: string) {
    const { error } = await this.client().rpc('banco1_remove_workload_exception', { p_exception_id: exceptionId })
    if (error) throw corporateDataError(error, 'Não foi possível remover a exceção futura.')
  }
}

export const workloadExceptionService = new WorkloadExceptionService()
