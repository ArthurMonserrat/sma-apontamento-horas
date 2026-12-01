export type WorkloadWeekday = 'monday' | 'tuesday' | 'wednesday' | 'thursday' | 'friday'

export type WorkloadWeekdayMinutes = Record<WorkloadWeekday, number>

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
