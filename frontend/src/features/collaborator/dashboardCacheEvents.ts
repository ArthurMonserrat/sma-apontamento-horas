import { getMonthKey } from '../../shared/lib/date'
import { invalidateDashboardCache } from './dashboardCacheStore'

export type DashboardInvalidation = {
  collaboratorId: string
  monthKeys: string[]
}

type Listener = (event: DashboardInvalidation) => void
const listeners = new Set<Listener>()

export function subscribeDashboardInvalidation(listener: Listener) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function notifyDashboardInvalidation(collaboratorId: string, dates: string[]) {
  const monthKeys = [...new Set(dates.filter(Boolean).map(getMonthKey))]
  const event = { collaboratorId, monthKeys }
  invalidateDashboardCache(event)
  for (const listener of listeners) listener(event)
}
