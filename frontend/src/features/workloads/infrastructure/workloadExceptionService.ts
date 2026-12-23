import { corporateDataError, getCorporateDataClient } from '../../corporate/corporateData'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { WorkloadWeekdayMinutes } from '../types'

export type WorkloadExceptionType = 'FIXED' | 'PERIOD'

export type WorkloadExceptionAuditItem = {
  id: string
  exceptionId: string
  actorName: string
  actorKind: 'USER' | 'SYSTEM' | 'SUPPORT'
  annotation: string | null
  action: 'CREATED' | 'CORRECTED'
  changedAt: string
  retroactiveFrom: string | null
}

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
  history: WorkloadExceptionAuditItem[]
}

export type WorkloadExceptionPreview = {
  minimumEffectiveDate: string | null
  estimatedBalanceDeltaMinutes: number | null
  isValid: boolean
  message: string | null
}

export type EffectiveWeekdayWorkload = {
  workloadDefined: boolean
  source: 'JOB_TITLE' | 'CONTRACTUAL' | 'SUPERVISOR_EXCEPTION'
  jobTitle: string | null
  effectiveFrom: string
  weekdayMinutes: WorkloadWeekdayMinutes
}

type ExceptionRow = {
  id: string; profile_id: string; exception_type: WorkloadExceptionType; valid_from: string; valid_to: string | null
  monday_minutes_target: number; tuesday_minutes_target: number; wednesday_minutes_target: number; thursday_minutes_target: number; friday_minutes_target: number
  created_by: string; created_at: string; ended_by: string | null; ended_at: string | null; cancelled_by: string | null; cancelled_at: string | null
}

type AuditRow = { id: string; workload_id: string; actor_name: string; actor_kind: 'USER' | 'SYSTEM' | 'SUPPORT'; annotation: string | null; action: 'CREATED' | 'CORRECTED'; changed_at: string; retroactive_from: string | null }

function mapException(row: ExceptionRow): WorkloadException {
  return {
    id: row.id, profileId: row.profile_id, type: row.exception_type, validFrom: row.valid_from, validTo: row.valid_to,
    weekdayMinutes: { monday: Number(row.monday_minutes_target), tuesday: Number(row.tuesday_minutes_target), wednesday: Number(row.wednesday_minutes_target), thursday: Number(row.thursday_minutes_target), friday: Number(row.friday_minutes_target) },
    createdBy: row.created_by, createdAt: row.created_at, endedBy: row.ended_by, endedAt: row.ended_at,
    cancelledBy: row.cancelled_by, cancelledAt: row.cancelled_at, history: [],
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
      source: row.workload_source === 'SUPERVISOR_EXCEPTION' || row.workload_source === 'CONTRACTUAL' ? row.workload_source : 'JOB_TITLE',
      jobTitle: typeof row.job_title === 'string' ? row.job_title : null,
      effectiveFrom: String(row.effective_from ?? ''),
      weekdayMinutes: { monday: Number(row.monday_minutes ?? 0), tuesday: Number(row.tuesday_minutes ?? 0), wednesday: Number(row.wednesday_minutes ?? 0), thursday: Number(row.thursday_minutes ?? 0), friday: Number(row.friday_minutes ?? 0) },
    }
  }

  async list(profileId: string) {
    const client = this.client()
    const [exceptionResult, auditResult] = await Promise.all([
      client.rpc('banco1_list_workload_exceptions', { p_profile_id: profileId }),
      client.rpc('banco1_list_workload_exception_audit_details', { p_profile_id: profileId }),
    ])
    const { data, error } = exceptionResult
    if (error) throw corporateDataError(error, 'Não foi possível carregar as exceções de carga.')
    if (auditResult.error) throw corporateDataError(auditResult.error, 'Não foi possível carregar o histórico das exceções de carga.')
    const history = ((auditResult.data ?? []) as AuditRow[]).map((row) => ({
      id: row.id, exceptionId: row.workload_id, actorName: row.actor_name, actorKind: row.actor_kind,
      annotation: row.annotation, action: row.action, changedAt: row.changed_at, retroactiveFrom: row.retroactive_from,
    }))
    return ((data ?? []) as ExceptionRow[]).map((row) => ({
      ...mapException(row),
      history: history.filter((item) => item.exceptionId === row.id),
    }))
  }

  private exceptionPayload(input: { profileId: string; type: WorkloadExceptionType; validFrom: string; validTo: string | null; weekdayMinutes: WorkloadWeekdayMinutes }) {
    return {
      p_profile_id: input.profileId, p_exception_type: input.type, p_valid_from: input.validFrom, p_valid_to: input.validTo,
      p_monday_minutes: input.weekdayMinutes.monday, p_tuesday_minutes: input.weekdayMinutes.tuesday,
      p_wednesday_minutes: input.weekdayMinutes.wednesday, p_thursday_minutes: input.weekdayMinutes.thursday,
      p_friday_minutes: input.weekdayMinutes.friday,
    }
  }

  async preview(input: { profileId: string; exceptionId?: string | null; type: WorkloadExceptionType; validFrom: string; validTo: string | null; weekdayMinutes: WorkloadWeekdayMinutes }): Promise<WorkloadExceptionPreview> {
    const { data, error } = await this.client().rpc('banco1_preview_workload_exception', {
      ...this.exceptionPayload(input), p_exception_id: input.exceptionId ?? null,
    })
    if (error) throw corporateDataError(error, 'Não foi possível estimar a alteração de saldo.')
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
    if (!row) throw new Error('Não foi possível estimar a alteração de saldo.')
    return {
      minimumEffectiveDate: typeof row.minimum_effective_date === 'string' ? row.minimum_effective_date : null,
      estimatedBalanceDeltaMinutes: row.estimated_balance_delta_minutes === null || row.estimated_balance_delta_minutes === undefined
        ? null : Number(row.estimated_balance_delta_minutes),
      isValid: Boolean(row.is_valid),
      message: typeof row.message === 'string' ? row.message : null,
    }
  }

  async save(input: { profileId: string; exceptionId?: string | null; type: WorkloadExceptionType; validFrom: string; validTo: string | null; weekdayMinutes: WorkloadWeekdayMinutes }) {
    const payload = this.exceptionPayload(input)
    const { data, error } = input.exceptionId
      ? await this.client().rpc('banco1_update_workload_exception', { ...payload, p_exception_id: input.exceptionId })
      : await this.client().rpc('banco1_save_workload_exception', payload)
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
