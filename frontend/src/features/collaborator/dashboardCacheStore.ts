import type { DashboardInvalidation } from './dashboardCacheEvents'

export type SharedDashboardCache<TContext, TMonth, TSummary> = { context: TContext | null; contextPromise: Promise<TContext> | null; months: Map<string, TMonth>; monthPromises: Map<string, Promise<TMonth>>; periods: Map<string, TSummary>; staleContext: boolean; staleMonths: Set<string> }
const caches = new Map<string, SharedDashboardCache<unknown, unknown, unknown>>()
export function dashboardCacheFor<TContext, TMonth, TSummary>(key: string): SharedDashboardCache<TContext, TMonth, TSummary> {
  let cache = caches.get(key)
  if (!cache) { cache = { context: null, contextPromise: null, months: new Map(), monthPromises: new Map(), periods: new Map(), staleContext: false, staleMonths: new Set() }; caches.set(key, cache) }
  return cache as SharedDashboardCache<TContext, TMonth, TSummary>
}
export function clearDashboardCache() { caches.clear() }
export function invalidateDashboardCache(event: DashboardInvalidation) {
  for (const [key, cache] of caches) {
    if (!key.startsWith(`${event.collaboratorId}:`)) continue
    cache.staleContext = true
    cache.periods.clear()
    const affectedMonths = event.monthKeys.length ? event.monthKeys : [...cache.months.keys()]
    for (const month of affectedMonths) cache.staleMonths.add(month)
  }
}
