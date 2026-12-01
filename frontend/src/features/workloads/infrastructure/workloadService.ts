import type { EffectiveWorkloadHistory, WorkloadVersion } from '../types'
import type { WorkloadWeekdayMinutes } from '../types'
import { getWorkloadForDate } from '../domain'
import { demoWorkloadVersions } from '../../../demo/fixtures/demoData'
import { isIsoDate } from '../../../shared/lib/date'
import { createBrowserStorage, type StorageLike } from '../../../shared/infrastructure/storage/browserStorage'
import { corporateDataError, getCorporateDataClient, isCorporateDataActive } from '../../corporate/corporateData'
import { balanceMigrationError } from '../../collaborator/infrastructure/balanceSummaryService'

const WORKLOAD_STORAGE_KEY = 'sma:workloads:v1'

type WorkloadStorage = {
  version: 1
  versions: WorkloadVersion[]
}

type WorkloadDependencies = {
  storage: StorageLike
  createId?: () => string
  now?: () => string
  initialVersions?: WorkloadVersion[]
}

export type WorkloadVersionInput = {
  effectiveFrom: string
  weekdayMinutes: WorkloadWeekdayMinutes
}

function validMinutes(minutes: number) {
  return Number.isInteger(minutes) && minutes >= 0 && minutes <= 24 * 60
}

function validWeekdayMinutes(minutes: WorkloadWeekdayMinutes) {
  return Object.values(minutes).every(validMinutes) && Object.values(minutes).some((value) => value > 0)
}

function uniformWeekdayMinutes(dailyMinutes: number): WorkloadWeekdayMinutes {
  return { monday: dailyMinutes, tuesday: dailyMinutes, wednesday: dailyMinutes, thursday: dailyMinutes, friday: dailyMinutes }
}

export class LocalWorkloadService {
  private readonly storage: StorageLike
  private readonly createId: () => string
  private readonly now: () => string
  private readonly initialVersions: WorkloadVersion[]

  constructor({ storage, createId, now, initialVersions }: WorkloadDependencies) {
    this.storage = storage
    this.createId = createId ?? (() => crypto.randomUUID())
    this.now = now ?? (() => new Date().toISOString())
    this.initialVersions = initialVersions ?? []
  }

  private read(): WorkloadStorage {
    try {
      const raw = this.storage.getItem(WORKLOAD_STORAGE_KEY)
      if (!raw) return { version: 1, versions: [...this.initialVersions] }
      const parsed = JSON.parse(raw) as Partial<WorkloadStorage> & { requests?: unknown }
      if (parsed.version !== 1 || !Array.isArray(parsed.versions)) throw new Error('Estrutura de carga inválida.')
      return { version: 1, versions: parsed.versions }
    } catch (error) {
      console.error('Não foi possível ler as cargas locais.', error)
      return { version: 1, versions: [...this.initialVersions] }
    }
  }

  private write(storage: WorkloadStorage) {
    const serialized = JSON.stringify(storage)
    this.storage.setItem(WORKLOAD_STORAGE_KEY, serialized)
    if (this.storage.getItem(WORKLOAD_STORAGE_KEY) !== serialized) throw new Error('Não foi possível confirmar a gravação da carga.')
  }

  async listVersions(collaboratorId: string) {
    return this.read().versions.filter((version) => version.collaboratorId === collaboratorId).sort((left, right) => left.effectiveFrom.localeCompare(right.effectiveFrom))
  }

  async listVersionsForCollaborators(collaboratorIds: string[]): Promise<WorkloadVersionsByCollaborator> {
    const versions = this.read().versions
    return Object.fromEntries(
      Array.from(new Set(collaboratorIds.filter(Boolean))).map((collaboratorId) => [
        collaboratorId,
        versions.filter((version) => version.collaboratorId === collaboratorId).sort((left, right) => left.effectiveFrom.localeCompare(right.effectiveFrom)),
      ]),
    )
  }

  async getCurrent(collaboratorId: string, date: string) {
    return getWorkloadForDate(await this.listVersions(collaboratorId), date) ?? null
  }

  async getEffective(collaboratorId: string, date: string) {
    const version = await this.getCurrent(collaboratorId, date)
    if (!version) return null
    return {
      source: 'SUPERVISOR_EXCEPTION' as const,
      jobTitle: null,
      dailyMinutes: version.weekdayMinutes.monday,
      weekdayMinutes: version.weekdayMinutes,
      effectiveFrom: version.effectiveFrom,
    }
  }

  async listEffectiveHistory(collaboratorId: string): Promise<EffectiveWorkloadHistory[]> {
    return (await this.listVersions(collaboratorId)).map((version) => ({
      id: version.id,
      source: 'SUPERVISOR_EXCEPTION' as const,
      jobTitle: null,
      effectiveFrom: version.effectiveFrom,
      effectiveTo: version.validTo ?? null,
      weekdayMinutes: version.weekdayMinutes,
      dailyMinutes: version.dailyMinutes,
    }))
  }

  async createInitial(collaboratorId: string, dailyMinutes: number, effectiveFrom: string) {
    if (!validMinutes(dailyMinutes) || dailyMinutes === 0) throw new Error('Informe uma carga diária válida.')
    if (!isIsoDate(effectiveFrom)) throw new Error('Informe uma data de início válida.')
    const storage = this.read()
    if (storage.versions.some((version) => version.collaboratorId === collaboratorId)) throw new Error('O colaborador já possui carga horária cadastrada.')
    const timestamp = this.now()
    const version: WorkloadVersion = {
      id: this.createId(), collaboratorId, dailyMinutes, weekdayMinutes: uniformWeekdayMinutes(dailyMinutes), effectiveFrom, status: 'APPROVED', createdAt: timestamp, approvedAt: timestamp,
    }
    storage.versions.push(version)
    this.write(storage)
    return version
  }

  async saveVersion(collaboratorId: string, input: WorkloadVersionInput) {
    if (!isIsoDate(input.effectiveFrom) || !validWeekdayMinutes(input.weekdayMinutes)) throw new Error('Informe uma carga horária válida e uma data de vigência válida.')
    const storage = this.read()
    const sameDate = storage.versions.find((version) => version.collaboratorId === collaboratorId && version.effectiveFrom === input.effectiveFrom)
    if (sameDate) {
      sameDate.weekdayMinutes = input.weekdayMinutes
      sameDate.dailyMinutes = Math.round(Object.values(input.weekdayMinutes).reduce((sum, value) => sum + value, 0) / 5)
      this.write(storage)
      return sameDate
    }
    const previous = storage.versions
      .filter((version) => version.collaboratorId === collaboratorId && version.effectiveFrom < input.effectiveFrom)
      .sort((left, right) => left.effectiveFrom.localeCompare(right.effectiveFrom)).at(-1)
    const validTo = new Date(`${input.effectiveFrom}T12:00:00.000Z`)
    validTo.setUTCDate(validTo.getUTCDate() - 1)
    if (previous) {
      previous.effectiveFrom < input.effectiveFrom && Object.assign(previous, { validTo: validTo.toISOString().slice(0, 10) })
    }
    const timestamp = this.now()
    const dailyMinutes = Math.round(Object.values(input.weekdayMinutes).reduce((sum, value) => sum + value, 0) / 5)
    const version: WorkloadVersion = { id: this.createId(), collaboratorId, dailyMinutes, weekdayMinutes: input.weekdayMinutes, effectiveFrom: input.effectiveFrom, status: 'APPROVED', createdAt: timestamp, approvedAt: timestamp }
    storage.versions.push(version)
    this.write(storage)
    return version
  }
}

type WorkloadRow = {
  id: string
  profile_id: string
  daily_minutes_target: number
  monday_minutes_target?: number | null
  tuesday_minutes_target?: number | null
  wednesday_minutes_target?: number | null
  thursday_minutes_target?: number | null
  friday_minutes_target?: number | null
  valid_from: string
  valid_to?: string | null
  created_at: string
}

type EffectiveWorkloadHistoryRow = {
  id: string
  source: 'JOB_TITLE' | 'SUPERVISOR_EXCEPTION'
  job_title: string | null
  effective_from: string
  effective_to: string | null
  monday_minutes_target: number | null
  tuesday_minutes_target: number | null
  wednesday_minutes_target: number | null
  thursday_minutes_target: number | null
  friday_minutes_target: number | null
  saturday_minutes_target: number | null
  sunday_minutes_target: number | null
}

function rowToEffectiveHistory(row: EffectiveWorkloadHistoryRow): EffectiveWorkloadHistory {
  const weekdayMinutes = {
    monday: Number(row.monday_minutes_target ?? 0),
    tuesday: Number(row.tuesday_minutes_target ?? 0),
    wednesday: Number(row.wednesday_minutes_target ?? 0),
    thursday: Number(row.thursday_minutes_target ?? 0),
    friday: Number(row.friday_minutes_target ?? 0),
  }
  return {
    id: row.id,
    source: row.source,
    jobTitle: row.job_title,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    weekdayMinutes,
    dailyMinutes: Math.round(Object.values(weekdayMinutes).reduce((sum, value) => sum + value, 0) / 5),
  }
}

function rowToVersion(row: WorkloadRow): WorkloadVersion {
  const legacy = Number(row.daily_minutes_target ?? 0)
  return {
    id: row.id,
    collaboratorId: row.profile_id,
    dailyMinutes: legacy,
    weekdayMinutes: {
      monday: Number(row.monday_minutes_target ?? legacy),
      tuesday: Number(row.tuesday_minutes_target ?? legacy),
      wednesday: Number(row.wednesday_minutes_target ?? legacy),
      thursday: Number(row.thursday_minutes_target ?? legacy),
      friday: Number(row.friday_minutes_target ?? legacy),
    },
    effectiveFrom: row.valid_from,
    validTo: row.valid_to ?? null,
    status: 'APPROVED',
    createdAt: row.created_at,
    approvedAt: row.created_at,
  }
}

export class SupabaseWorkloadService {
  private readonly getClient: () => ReturnType<typeof getCorporateDataClient>

  constructor(getClient: () => ReturnType<typeof getCorporateDataClient> = getCorporateDataClient) {
    this.getClient = getClient
  }

  private client() {
    const client = this.getClient()
    if (!client) throw new Error('Sessão corporativa indisponível. Entre novamente.')
    return client
  }

  async listVersions(collaboratorId: string) {
    const { data, error } = await this.client().from('workloads').select('*').eq('profile_id', collaboratorId).order('valid_from', { ascending: true })
    if (error) throw corporateDataError(error, 'Não foi possível carregar a carga horária.')
    return ((data ?? []) as WorkloadRow[]).map(rowToVersion)
  }

  async listVersionsForCollaborators(collaboratorIds: string[]): Promise<WorkloadVersionsByCollaborator> {
    const ids = Array.from(new Set(collaboratorIds.filter(Boolean)))
    if (ids.length === 0) return {}
    const { data, error } = await this.client().from('workloads').select('*').in('profile_id', ids).order('valid_from', { ascending: true })
    if (error) throw corporateDataError(error, 'Não foi possível carregar as cargas horárias.')
    return ((data ?? []) as WorkloadRow[]).reduce<WorkloadVersionsByCollaborator>((result, row) => {
      const version = rowToVersion(row)
      result[version.collaboratorId] = [...(result[version.collaboratorId] ?? []), version]
      return result
    }, Object.fromEntries(ids.map((id) => [id, [] as WorkloadVersion[]])))
  }

  async getCurrent(collaboratorId: string, date: string) {
    return getWorkloadForDate(await this.listVersions(collaboratorId), date) ?? null
  }

  async getEffective(collaboratorId: string, date: string) {
    const { data, error } = await this.client().rpc('banco1_get_balance_days', {
      p_profile_id: collaboratorId,
      p_start_date: date,
      p_end_date: date,
      p_holiday_dates: [],
    })
    if (error) {
      if (error.code === 'PGRST202' || /banco1_get_balance_days|function .* does not exist/i.test(error.message ?? '')) throw balanceMigrationError()
      throw corporateDataError(error, 'Não foi possível carregar a carga horária efetiva.')
    }
    const row = Array.isArray(data) ? data[0] : data
    if (!row || !row.workload_defined) return null
    const dailyMinutes = Number(row.expected_minutes ?? 0)
    return {
      source: row.workload_source === 'SUPERVISOR_EXCEPTION' ? 'SUPERVISOR_EXCEPTION' as const : 'JOB_TITLE' as const,
      jobTitle: row.job_title ?? null,
      dailyMinutes,
      weekdayMinutes: uniformWeekdayMinutes(dailyMinutes),
      effectiveFrom: row.effective_from,
    }
  }

  async listEffectiveHistory(collaboratorId: string) {
    const { data, error } = await this.client().rpc('banco1_get_workload_history', { p_profile_id: collaboratorId })
    if (error) {
      if (error.code === 'PGRST202' || /banco1_get_workload_history|function .* does not exist/i.test(error.message ?? '')) throw balanceMigrationError()
      throw corporateDataError(error, 'Não foi possível carregar o histórico de carga horária.')
    }
    return ((data ?? []) as EffectiveWorkloadHistoryRow[]).map(rowToEffectiveHistory)
  }

  async saveVersion(collaboratorId: string, input: WorkloadVersionInput) {
    if (!isIsoDate(input.effectiveFrom) || !validWeekdayMinutes(input.weekdayMinutes)) throw new Error('Informe uma carga horária válida e uma data de vigência válida.')
    const client = this.client()
    const versions = await this.listVersions(collaboratorId)
    const sameDate = versions.find((version) => version.effectiveFrom === input.effectiveFrom)
    const dailyMinutes = Math.round(Object.values(input.weekdayMinutes).reduce((sum, value) => sum + value, 0) / 5)
    if (sameDate) {
      const { data, error } = await client.from('workloads').update({
        daily_minutes_target: dailyMinutes,
        monday_minutes_target: input.weekdayMinutes.monday,
        tuesday_minutes_target: input.weekdayMinutes.tuesday,
        wednesday_minutes_target: input.weekdayMinutes.wednesday,
        thursday_minutes_target: input.weekdayMinutes.thursday,
        friday_minutes_target: input.weekdayMinutes.friday,
        saturday_minutes_target: 0,
        sunday_minutes_target: 0,
      }).eq('id', sameDate.id).select('*').single()
      if (error) throw corporateDataError(error, 'Não foi possível atualizar a carga horária.')
      return rowToVersion(data as WorkloadRow)
    }
    const previous = versions.filter((version) => version.effectiveFrom < input.effectiveFrom).at(-1)
    if (previous) {
      const validTo = new Date(`${input.effectiveFrom}T12:00:00.000Z`)
      validTo.setUTCDate(validTo.getUTCDate() - 1)
      const { error } = await client.from('workloads').update({ valid_to: validTo.toISOString().slice(0, 10) }).eq('id', previous.id)
      if (error) throw corporateDataError(error, 'Não foi possível encerrar a vigência anterior.')
    }
    const { data, error } = await client.from('workloads').insert({
      profile_id: collaboratorId,
      daily_minutes_target: dailyMinutes,
      monday_minutes_target: input.weekdayMinutes.monday,
      tuesday_minutes_target: input.weekdayMinutes.tuesday,
      wednesday_minutes_target: input.weekdayMinutes.wednesday,
      thursday_minutes_target: input.weekdayMinutes.thursday,
      friday_minutes_target: input.weekdayMinutes.friday,
      saturday_minutes_target: 0,
      sunday_minutes_target: 0,
      valid_from: input.effectiveFrom,
      valid_to: null,
    }).select('*').single()
    if (error) throw corporateDataError(error, 'Não foi possível salvar a carga horária.')
    return rowToVersion(data as WorkloadRow)
  }
}

export type WorkloadService = LocalWorkloadService | SupabaseWorkloadService

export type WorkloadVersionsByCollaborator = Record<string, WorkloadVersion[]>

const localWorkloadService = new LocalWorkloadService({
  storage: createBrowserStorage(), initialVersions: demoWorkloadVersions,
})
const supabaseWorkloadService = new SupabaseWorkloadService()

export const workloadService = {
  listVersions: (collaboratorId: string) => (isCorporateDataActive() ? supabaseWorkloadService : localWorkloadService).listVersions(collaboratorId),
  listVersionsForCollaborators: (collaboratorIds: string[]) => (isCorporateDataActive() ? supabaseWorkloadService : localWorkloadService).listVersionsForCollaborators(collaboratorIds),
  getCurrent: (collaboratorId: string, date: string) => (isCorporateDataActive() ? supabaseWorkloadService : localWorkloadService).getCurrent(collaboratorId, date),
  getEffective: (collaboratorId: string, date: string) => (isCorporateDataActive() ? supabaseWorkloadService : localWorkloadService).getEffective(collaboratorId, date),
  listEffectiveHistory: (collaboratorId: string) => (isCorporateDataActive() ? supabaseWorkloadService : localWorkloadService).listEffectiveHistory(collaboratorId),
  createInitial: (collaboratorId: string, dailyMinutes: number, effectiveFrom: string) => localWorkloadService.createInitial(collaboratorId, dailyMinutes, effectiveFrom),
  saveVersion: (collaboratorId: string, input: WorkloadVersionInput) => (isCorporateDataActive() ? supabaseWorkloadService : localWorkloadService).saveVersion(collaboratorId, input),
}
