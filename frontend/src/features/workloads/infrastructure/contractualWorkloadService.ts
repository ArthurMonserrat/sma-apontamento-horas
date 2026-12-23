import type { SupabaseClient } from '@supabase/supabase-js'
import { corporateDataError, getCorporateDataClient } from '../../corporate/corporateData'
import type { WorkloadWeekdayMinutes } from '../types'

export type ContractualWorkloadVersion = {
  id: string
  validFrom: string
  validTo: string | null
  weekdayMinutes: WorkloadWeekdayMinutes
  createdAt: string
  supersededAt: string | null
}

export type ContractualWorkloadAudit = {
  id: string
  effectiveFrom: string
  actorName: string
  actorKind: 'USER' | 'SYSTEM' | 'SUPPORT'
  annotation: string | null
  action: 'CREATED' | 'CORRECTED'
  changedAt: string
}

export type ContractualWorkloadContext = {
  systemEntryDate: string | null
  jobTitle: string | null
  effective: {
    workloadDefined: boolean
    source: 'JOB_TITLE' | 'CONTRACTUAL' | 'SUPERVISOR_EXCEPTION'
    effectiveFrom: string
    weekdayMinutes: WorkloadWeekdayMinutes
  } | null
  versions: ContractualWorkloadVersion[]
  audit: ContractualWorkloadAudit[]
}

export type ContractualWorkloadInput = {
  profileId: string | null
  preregistrationId: string | null
  validFrom: string
  weekdayMinutes: WorkloadWeekdayMinutes
}

export type ContractualWorkloadPreview = {
  minimumEffectiveDate: string | null
  estimatedBalanceDeltaMinutes: number | null
  isValid: boolean
  message: string | null
}

type RawContext = Record<string, unknown>
type RawVersion = Record<string, unknown>
type RawAudit = Record<string, unknown>

const mapWeekdays = (row: Record<string, unknown>, prefix = ''): WorkloadWeekdayMinutes => ({
  monday: Number(row[`${prefix}monday_minutes`] ?? 0),
  tuesday: Number(row[`${prefix}tuesday_minutes`] ?? 0),
  wednesday: Number(row[`${prefix}wednesday_minutes`] ?? 0),
  thursday: Number(row[`${prefix}thursday_minutes`] ?? 0),
  friday: Number(row[`${prefix}friday_minutes`] ?? 0),
})

function mapContext(row: RawContext): ContractualWorkloadContext {
  const effectiveRaw = row.effective && typeof row.effective === 'object' ? row.effective as Record<string, unknown> : null
  const versionsRaw = Array.isArray(row.versions) ? row.versions as RawVersion[] : []
  const auditRaw = Array.isArray(row.audit) ? row.audit as RawAudit[] : []
  const source = effectiveRaw?.workload_source
  return {
    systemEntryDate: typeof row.system_entry_date === 'string' ? row.system_entry_date : null,
    jobTitle: typeof row.job_title === 'string' ? row.job_title : null,
    effective: effectiveRaw ? {
      workloadDefined: Boolean(effectiveRaw.workload_defined),
      source: source === 'CONTRACTUAL' || source === 'SUPERVISOR_EXCEPTION' ? source : 'JOB_TITLE',
      effectiveFrom: String(effectiveRaw.effective_from ?? ''),
      weekdayMinutes: mapWeekdays(effectiveRaw),
    } : null,
    versions: versionsRaw.map((item) => ({
      id: String(item.id ?? ''),
      validFrom: String(item.valid_from ?? ''),
      validTo: typeof item.valid_to === 'string' ? item.valid_to : null,
      weekdayMinutes: mapWeekdays(item),
      createdAt: String(item.created_at ?? ''),
      supersededAt: typeof item.superseded_at === 'string' ? item.superseded_at : null,
    })),
    audit: auditRaw.map((item) => ({
      id: String(item.id ?? ''),
      effectiveFrom: String(item.effective_from ?? ''),
      actorName: String(item.actor_name ?? 'Autor desconhecido'),
      actorKind: item.actor_kind === 'SUPPORT' || item.actor_kind === 'SYSTEM' ? item.actor_kind : 'USER',
      annotation: typeof item.annotation === 'string' ? item.annotation : null,
      action: item.action === 'CORRECTED' ? 'CORRECTED' : 'CREATED',
      changedAt: String(item.changed_at ?? ''),
    })),
  }
}

export class ContractualWorkloadService {
  private readonly getClient: () => SupabaseClient | null

  constructor(getClient: () => SupabaseClient | null = getCorporateDataClient) {
    this.getClient = getClient
  }

  private client() {
    const client = this.getClient()
    if (!client) throw new Error('Entre com sua conta corporativa para consultar a carga contratual.')
    return client
  }

  private payload(input: ContractualWorkloadInput) {
    return {
      p_profile_id: input.profileId,
      p_preregistration_id: input.preregistrationId,
      p_valid_from: input.validFrom,
      p_monday_minutes: input.weekdayMinutes.monday,
      p_tuesday_minutes: input.weekdayMinutes.tuesday,
      p_wednesday_minutes: input.weekdayMinutes.wednesday,
      p_thursday_minutes: input.weekdayMinutes.thursday,
      p_friday_minutes: input.weekdayMinutes.friday,
    }
  }

  async getContext(profileId: string | null, preregistrationId: string | null): Promise<ContractualWorkloadContext> {
    const { data, error } = await this.client().rpc('banco1_get_contractual_workload_context', {
      p_profile_id: profileId, p_preregistration_id: preregistrationId,
    })
    if (error) throw corporateDataError(error, 'Não foi possível carregar o histórico da carga contratual.')
    if (!data || typeof data !== 'object') throw new Error('O banco não retornou o contexto da carga contratual.')
    return mapContext(data as RawContext)
  }

  async preview(input: ContractualWorkloadInput): Promise<ContractualWorkloadPreview> {
    const { data, error } = await this.client().rpc('banco1_preview_contractual_workload', this.payload(input))
    if (error) throw corporateDataError(error, 'Não foi possível estimar o efeito no saldo.')
    const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null
    if (!row) throw new Error('Não foi possível estimar o efeito no saldo.')
    return {
      minimumEffectiveDate: typeof row.minimum_effective_date === 'string' ? row.minimum_effective_date : null,
      estimatedBalanceDeltaMinutes: row.estimated_balance_delta_minutes === null || row.estimated_balance_delta_minutes === undefined
        ? null : Number(row.estimated_balance_delta_minutes),
      isValid: Boolean(row.is_valid),
      message: typeof row.message === 'string' ? row.message : null,
    }
  }

  async save(input: ContractualWorkloadInput): Promise<string> {
    const { data, error } = await this.client().rpc('banco1_save_contractual_workload', this.payload(input))
    if (error) throw corporateDataError(error, 'Não foi possível salvar a carga contratual.')
    return String(data)
  }
}

export const contractualWorkloadService = new ContractualWorkloadService()

