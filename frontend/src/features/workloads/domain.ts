import { isWeekend } from '../../shared/lib/date'
import type { WorkloadVersion, WorkloadWeekday } from './types'

const weekdayByUtcDay: Record<number, WorkloadWeekday | undefined> = {
  1: 'monday', 2: 'tuesday', 3: 'wednesday', 4: 'thursday', 5: 'friday',
}

export function getWorkloadForDate(versions: WorkloadVersion[], date: string) {
  return versions
    .filter((version) => version.status === 'APPROVED' && version.effectiveFrom <= date && (!version.validTo || version.validTo >= date))
    .sort((left, right) => right.effectiveFrom.localeCompare(left.effectiveFrom))[0]
}

export function getBaseExpectedMinutes(date: string, versions: WorkloadVersion[]) {
  if (isWeekend(date)) return 0
  const workload = getWorkloadForDate(versions, date)
  if (!workload) return 0
  const weekday = weekdayByUtcDay[new Date(`${date}T12:00:00.000Z`).getUTCDay()]
  return weekday ? workload.weekdayMinutes[weekday] : 0
}

export function hasWorkloadForDate(versions: WorkloadVersion[], date: string) {
  return Boolean(getWorkloadForDate(versions, date))
}

export function getFirstWorkloadDate(versions: WorkloadVersion[]) {
  return versions
    .filter((version) => version.status === 'APPROVED')
    .map((version) => version.effectiveFrom)
    .sort()[0] ?? null
}
