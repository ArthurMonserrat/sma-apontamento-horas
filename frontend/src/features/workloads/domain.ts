import { isWeekend } from '../../shared/lib/date'
import { DEFAULT_WORK_SCHEDULE } from '../../config/business'
import type { WorkloadVersion } from './types'

export function getWorkloadForDate(versions: WorkloadVersion[], date: string) {
  return versions
    .filter((version) => version.status === 'APPROVED' && version.effectiveFrom <= date)
    .sort((left, right) => right.effectiveFrom.localeCompare(left.effectiveFrom))[0]
}

export function getBaseExpectedMinutes(date: string, versions: WorkloadVersion[], fallbackToDefault = false) {
  if (isWeekend(date)) return 0
  return getWorkloadForDate(versions, date)?.dailyMinutes ?? (fallbackToDefault ? DEFAULT_WORK_SCHEDULE.weekdayMinutes : 0)
}
