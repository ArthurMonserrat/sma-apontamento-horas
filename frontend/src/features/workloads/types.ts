export type WorkloadWeekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday'

export type WorkloadWeekdayMinutes = Record<WorkloadWeekday, number>

export type WorkloadSource = 'JOB_TITLE' | 'CONTRACTUAL' | 'SUPERVISOR_EXCEPTION'

export interface EffectiveWorkload {
  source: WorkloadSource
  jobTitle: string | null
  dailyMinutes: number
  weekdayMinutes: WorkloadWeekdayMinutes
  effectiveFrom: string
}

export interface EffectiveWorkloadHistory {
  id: string
  source: WorkloadSource
  jobTitle: string | null
  effectiveFrom: string
  effectiveTo: string | null
  weekdayMinutes: WorkloadWeekdayMinutes
  dailyMinutes: number
}

export interface WorkloadVersion {
  id: string
  collaboratorId: string
  /** Campo legado, mantido para leitura de versões antigas. */
  dailyMinutes: number
  weekdayMinutes: WorkloadWeekdayMinutes
  effectiveFrom: string
  validTo?: string | null
  status: 'APPROVED'
  createdAt: string
  approvedAt: string
}
