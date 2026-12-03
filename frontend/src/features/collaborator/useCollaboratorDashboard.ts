import { useCallback, useEffect, useRef, useState } from 'react'
import { calculateDaySummary, calculatePeriodSummary } from '../calendar/domain'
import { isCountableTimeEntryStatus } from '../time-entries/domain'
import type { CalendarEvent, DailySummary, PeriodSummary } from '../calendar/types'
import type { DayApproval } from '../approvals/types'
import { isDayApprovalApplicable } from '../approvals/domain'
import type { TimeEntry } from '../time-entries/types'
import { buildAttentionSummary } from './domain'
import { calendarEventService } from '../calendar/infrastructure/calendarEventService'
import { dayApprovalService } from '../approvals'
import { holidayProvider } from '../calendar/infrastructure/holidayProvider'
import { timeEntryService } from '../time-entries'
import type { AssignmentSnapshot } from '../squads/types'
import type { WorkloadVersion } from '../workloads/types'
import type { EffectiveWorkload } from '../workloads/types'
import { addDays, eachIsoDate, getCorporateToday, getMonthKey, getMonthRange } from '../../shared/lib/date'
import { profileService } from '../profile/infrastructure/profileService'
import type { CollaboratorProfile } from '../profile/types'
import { resolveCurrentAssignment } from '../profile/currentAssignment'
import { workloadService } from '../workloads/infrastructure/workloadService'
import { useSession } from '../session/useSession'
import { isCorporateSession } from '../session/sessionActor'
import { getFirstWorkloadDate } from '../workloads/domain'
import { balanceStartService, balanceSummaryService, requireBalanceAggregate, type BalanceAggregate } from './infrastructure/balanceSummaryService'
import { balanceDaysService, toDailySummary, type BalanceDay } from './infrastructure/balanceDaysService'
import { subscribeDashboardInvalidation, type DashboardInvalidation } from './dashboardCacheEvents'

type DashboardData = {
  monthSummary: PeriodSummary
  filteredSummary: PeriodSummary
  totalSummary: PeriodSummary
  todaySummary: DailySummary
  selectedSummary: DailySummary
  calendarDays: DailySummary[]
  selectedEntries: TimeEntry[]
  selectedEvents: CalendarEvent[]
  selectedApproval: DayApproval | null
  approvals: DayApproval[]
  assignment: AssignmentSnapshot | null
  currentWorkload: WorkloadVersion | EffectiveWorkload | null
  attention: ReturnType<typeof buildAttentionSummary>
}

type DashboardState = { data: DashboardData | null; isLoading: boolean; isRefreshing: boolean; error: string | null }

type DashboardContext = {
  collaboratorId: string
  today: string
  workloadVersions: WorkloadVersion[]
  professionalProfile: CollaboratorProfile | null
  totalStartDate: string
  totalSummary: PeriodSummary
  totalAllEvents: CalendarEvent[]
  assignment: AssignmentSnapshot | null
  currentWorkload: WorkloadVersion | EffectiveWorkload | null
  todaySummary: DailySummary
}

type MonthSnapshot = {
  monthKey: string
  monthSummary: PeriodSummary
  monthEntries: TimeEntry[]
  monthAllEvents: CalendarEvent[]
  approvals: DayApproval[]
}

type DashboardCache = {
  context: DashboardContext | null
  contextPromise: Promise<DashboardContext> | null
  months: Map<string, MonthSnapshot>
  monthPromises: Map<string, Promise<MonthSnapshot>>
  periods: Map<string, PeriodSummary>
}

const dashboardCaches = new Map<string, DashboardCache>()

function createDashboardCache(): DashboardCache {
  return { context: null, contextPromise: null, months: new Map(), monthPromises: new Map(), periods: new Map() }
}

function dashboardCacheFor(contextKey: string) {
  const existing = dashboardCaches.get(contextKey)
  if (existing) return existing
  const created = createDashboardCache()
  dashboardCaches.set(contextKey, created)
  return created
}

export function clearDashboardCache() {
  dashboardCaches.clear()
}

function invalidateDashboardCache(event: DashboardInvalidation) {
  for (const [key, cache] of dashboardCaches) {
    if (!key.startsWith(`${event.collaboratorId}:`)) continue
    cache.context = null
    cache.contextPromise = null
    cache.periods.clear()
    if (event.monthKeys.length === 0) {
      cache.months.clear()
      cache.monthPromises.clear()
    } else {
      for (const monthKey of event.monthKeys) {
        cache.months.delete(monthKey)
        cache.monthPromises.delete(monthKey)
      }
    }
  }
}

function periodCacheKey(startDate?: string, endDate?: string) {
  return startDate && endDate ? `${startDate}:${endDate}` : 'month'
}

async function loadDashboardContext(collaboratorId: string, corporate: boolean): Promise<DashboardContext> {
  const today = getCorporateToday()
  if (corporate) {
    const [firstValidDate, todayDays, assignment] = await Promise.all([
      balanceStartService.get(collaboratorId),
      balanceDaysService.list(collaboratorId, today, today),
      resolveCurrentAssignment(collaboratorId),
    ])
    const totalStartDate = firstValidDate && firstValidDate <= today ? firstValidDate : today
    const totalAggregate = await balanceSummaryService.get(collaboratorId, totalStartDate, today)
    const todayDay = todayDays[0]
    const todaySummary = todayDay ? toDailySummary(todayDay) : emptyDailySummary(today)
    return {
      collaboratorId,
      today,
      workloadVersions: [],
      professionalProfile: null,
      totalStartDate,
      totalSummary: aggregateToPeriodSummary(totalAggregate, totalStartDate, today, today),
      totalAllEvents: [],
      assignment,
      currentWorkload: null,
      todaySummary,
    }
  }

  const [professionalProfile, workloadVersions] = await Promise.all([profileService.getById(collaboratorId), workloadService.listVersions(collaboratorId)])
  if (!professionalProfile) throw new Error('Perfil profissional não encontrado.')
  const firstWorkloadDate = getFirstWorkloadDate(workloadVersions)
  const totalStartDate = firstWorkloadDate && firstWorkloadDate <= today ? firstWorkloadDate : today
  const [totalEntries, totalHolidays] = await Promise.all([
    timeEntryService.listByRange(collaboratorId, totalStartDate, today),
    holidayProvider.list(professionalProfile.location, totalStartDate, today),
  ])
  const totalAllEvents = holidaysToEvents(collaboratorId, totalHolidays)
  const totalSummary = calculatePeriodSummary({
    startDate: totalStartDate,
    endDate: today,
    today,
    collaboratorId,
    entries: totalEntries,
    events: totalAllEvents,
    workloadVersions,
  })
  const [assignment, currentWorkload] = await Promise.all([
    resolveCurrentAssignment(collaboratorId),
    workloadService.getCurrent(collaboratorId, today),
  ])
  const todaySummary = totalSummary.days.find((day) => day.date === today) ?? emptyDailySummary(today)
  return { collaboratorId, today, workloadVersions, professionalProfile, totalStartDate, totalSummary, totalAllEvents, assignment, currentWorkload, todaySummary }
}

async function loadMonthSnapshot({
  context,
  monthKey,
  corporate,
}: {
  context: DashboardContext
  monthKey: string
  corporate: boolean
}): Promise<MonthSnapshot> {
  const monthRange = getMonthRange(monthKey)
  const [monthEntries, monthEvents, monthDays, monthAggregate, monthHolidays] = await Promise.all([
    timeEntryService.listByRange(context.collaboratorId, monthRange.startDate, monthRange.endDate),
    calendarEventService.listByRange(context.collaboratorId, monthRange.startDate, monthRange.endDate),
    corporate ? balanceDaysService.list(context.collaboratorId, monthRange.startDate, monthRange.endDate) : Promise.resolve([] as BalanceDay[]),
    corporate ? balanceSummaryService.get(context.collaboratorId, monthRange.startDate, monthRange.endDate) : Promise.resolve(null),
    corporate ? Promise.resolve([]) : holidayProvider.list(context.professionalProfile!.location, monthRange.startDate, monthRange.endDate),
  ])
  const monthAllEvents = [...monthEvents, ...holidaysToEvents(context.collaboratorId, monthHolidays)]
  const monthSummary = corporate
    ? balanceDaysToPeriodSummary(requireBalanceAggregate(monthAggregate), monthDays, monthRange.startDate, monthRange.endDate, context.today)
    : calculatePeriodSummary({ ...monthRange, today: context.today, collaboratorId: context.collaboratorId, entries: monthEntries, events: monthAllEvents, workloadVersions: context.workloadVersions })
  const approvals = corporate ? [] : (await Promise.all(eachIsoDate(monthRange.startDate, monthRange.endDate).flatMap((date) => {
    const summary = monthSummary.days.find((day) => day.date === date)
    if (!summary || !isDayApprovalApplicable(summary)) return []
    const entries = monthEntries.filter((entry) => entry.entryDate === date)
    return [dayApprovalService.getForDate(context.collaboratorId, date, entries.some((entry) => isCountableTimeEntryStatus(entry.status)), entries[0]?.assignmentSnapshot ?? context.assignment, true)]
  }))).filter((approval): approval is DayApproval => approval !== null)
  return { monthKey, monthSummary, monthEntries, monthAllEvents, approvals }
}

async function loadContextFromCache(cache: DashboardCache, collaboratorId: string, corporate: boolean) {
  if (cache.context) return cache.context
  if (!cache.contextPromise) cache.contextPromise = loadDashboardContext(collaboratorId, corporate)
  try {
    cache.context = await cache.contextPromise
    return cache.context
  } finally {
    cache.contextPromise = null
  }
}

async function loadMonthFromCache(cache: DashboardCache, context: DashboardContext, monthKey: string, corporate: boolean, force = false) {
  if (!force) {
    const cached = cache.months.get(monthKey)
    if (cached) return cached
  }
  if (!force) {
    const pending = cache.monthPromises.get(monthKey)
    if (pending) return pending
  }
  const promise = loadMonthSnapshot({ context, monthKey, corporate })
  cache.monthPromises.set(monthKey, promise)
  try {
    const month = await promise
    cache.months.set(monthKey, month)
    return month
  } finally {
    if (cache.monthPromises.get(monthKey) === promise) cache.monthPromises.delete(monthKey)
  }
}

export async function prefetchCollaboratorDashboard(collaboratorId: string, corporate: boolean, monthKey = getMonthKey(getCorporateToday())) {
  const contextKey = `${collaboratorId}:${corporate ? 'corporate' : 'local'}`
  const cache = dashboardCacheFor(contextKey)
  const context = await loadContextFromCache(cache, collaboratorId, corporate)
  await loadMonthFromCache(cache, context, monthKey, corporate)
  const monthRange = getMonthRange(monthKey)
  const adjacentMonthKeys = [getMonthKey(addDays(monthRange.startDate, -1)), getMonthKey(addDays(monthRange.endDate, 1))]
  void Promise.all(adjacentMonthKeys.map((adjacentMonthKey) => loadMonthFromCache(cache, context, adjacentMonthKey, corporate))).catch(() => undefined)
}

async function loadPeriodSummary({
  context,
  month,
  periodStart,
  periodEnd,
  corporate,
}: {
  context: DashboardContext
  month: MonthSnapshot
  periodStart?: string
  periodEnd?: string
  corporate: boolean
}): Promise<PeriodSummary> {
  if (!periodStart || !periodEnd) return month.monthSummary
  if (periodStart > periodEnd) throw new Error('A data inicial do intervalo deve ser anterior à data final.')
  const monthRange = getMonthRange(month.monthKey)
  if (periodStart === monthRange.startDate && periodEnd === monthRange.endDate) return month.monthSummary
  if (corporate) {
    const periodAggregate = await balanceSummaryService.get(context.collaboratorId, periodStart, periodEnd)
    return aggregateToPeriodSummary(periodAggregate, periodStart, periodEnd, context.today)
  }
  const [periodEntries, periodEvents, periodHolidays] = await Promise.all([
    timeEntryService.listByRange(context.collaboratorId, periodStart, periodEnd),
    calendarEventService.listByRange(context.collaboratorId, periodStart, periodEnd),
    holidayProvider.list(context.professionalProfile!.location, periodStart, periodEnd),
  ])
  return calculatePeriodSummary({
    startDate: periodStart,
    endDate: periodEnd,
    today: context.today,
    collaboratorId: context.collaboratorId,
    entries: periodEntries,
    events: [...periodEvents, ...holidaysToEvents(context.collaboratorId, periodHolidays)],
    workloadVersions: context.workloadVersions,
  })
}

function buildDashboardDataFromCache(context: DashboardContext, month: MonthSnapshot, filteredSummary: PeriodSummary, selectedDate: string): DashboardData {
  const corporate = context.professionalProfile === null
  const selectedEntries = month.monthEntries.filter((entry) => entry.entryDate === selectedDate)
  const selectedEvents = month.monthAllEvents.filter((event) => event.startDate <= selectedDate && event.endDate >= selectedDate)
  const selectedSummary = month.monthSummary.days.find((day) => day.date === selectedDate)
    ?? (corporate ? emptyDailySummary(selectedDate) : calculateDaySummary({ date: selectedDate, today: context.today, collaboratorId: context.collaboratorId, entries: selectedEntries, events: selectedEvents, workloadVersions: context.workloadVersions }))
  const todaySummary = month.monthKey === context.today.slice(0, 7)
    ? month.monthSummary.days.find((day) => day.date === context.today) ?? selectedSummary
    : corporate ? context.todaySummary : calculateDaySummary({ date: context.today, today: context.today, collaboratorId: context.collaboratorId, entries: [], events: context.totalAllEvents, workloadVersions: context.workloadVersions })
  return {
    monthSummary: month.monthSummary,
    filteredSummary,
    totalSummary: context.totalSummary,
    todaySummary,
    selectedSummary,
    calendarDays: month.monthSummary.days,
    selectedEntries,
    selectedEvents,
    selectedApproval: month.approvals.find((approval) => approval.entryDate === selectedDate) ?? null,
    approvals: month.approvals,
    assignment: context.assignment,
    currentWorkload: context.currentWorkload,
    attention: buildAttentionSummary({ today: context.today, days: month.monthSummary.days, approvals: month.approvals, pendingDays: filteredSummary.pendingDays ?? month.monthSummary.pendingDays }),
  }
}

function holidaysToEvents(collaboratorId: string, holidays: Awaited<ReturnType<typeof holidayProvider.list>>): CalendarEvent[] {
  return holidays.map((holiday) => ({
    id: holiday.id, collaboratorId, type: 'HOLIDAY', startDate: holiday.date, endDate: holiday.date,
    title: holiday.name, source: holiday.source === 'DEMO' ? 'DEMO' : 'COMPANY', createdAt: `${holiday.date}T12:00:00.000Z`,
  }))
}

function emptyDailySummary(date: string): DailySummary {
  return {
    date,
    baseExpectedMinutes: 0,
    expectedMinutes: 0,
    justifiedMinutes: 0,
    workedMinutes: 0,
    regularMinutes: 0,
    extraMinutes: 0,
    missingMinutes: 0,
    balanceMinutes: 0,
    isFuture: date > getCorporateToday(),
    hasIntegralEventConflict: false,
    visualState: 'NO_WORKLOAD',
    workloadDefined: false,
  }
}

function aggregateToPeriodSummary(aggregate: BalanceAggregate, startDate: string, endDate: string, today: string, days: DailySummary[] = []): PeriodSummary {
  return {
    startDate,
    endDate,
    expectedMinutes: aggregate.expectedMinutes,
    workedMinutes: aggregate.workedMinutes,
    regularMinutes: aggregate.regularMinutes,
    extraMinutes: aggregate.extraMinutes,
    missingMinutes: aggregate.missingMinutes,
    justifiedMinutes: 0,
    realBalanceMinutes: aggregate.balanceMinutes,
    hasFutureDates: endDate > today,
    days,
    hasWorkload: aggregate.hasWorkload,
    pendingDays: aggregate.pendingDays,
  }
}

function balanceDaysToPeriodSummary(aggregate: BalanceAggregate, days: BalanceDay[], startDate: string, endDate: string, today: string): PeriodSummary {
  const dailySummaries = days.map(toDailySummary)
  return aggregateToPeriodSummary(aggregate, startDate, endDate, today, dailySummaries)
}

export function buildEmptyCorporateDashboardData({
  collaboratorId,
  monthKey,
  selectedDate,
  today,
  periodStart,
  periodEnd,
}: {
  collaboratorId: string
  monthKey: string
  selectedDate: string
  today: string
  periodStart?: string
  periodEnd?: string
}): DashboardData {
  const monthRange = getMonthRange(monthKey)
  const entries: TimeEntry[] = []
  const events: CalendarEvent[] = []
  const workloadVersions: WorkloadVersion[] = []
  const monthSummary = calculatePeriodSummary({
    ...monthRange,
    today,
    collaboratorId,
    entries,
    events,
    workloadVersions,
  })
  const totalSummary = calculatePeriodSummary({
    startDate: today,
    endDate: today,
    today,
    collaboratorId,
    entries,
    events,
    workloadVersions,
  })
  const filteredSummary = periodStart && periodEnd
    ? calculatePeriodSummary({ startDate: periodStart, endDate: periodEnd, today, collaboratorId, entries, events, workloadVersions })
    : monthSummary
  const selectedSummary = monthSummary.days.find((day) => day.date === selectedDate) ?? calculateDaySummary({
    date: selectedDate,
    today,
    collaboratorId,
    entries,
    events,
    workloadVersions,
  })
  const todaySummary = monthKey === today.slice(0, 7)
    ? monthSummary.days.find((day) => day.date === today) ?? selectedSummary
    : calculateDaySummary({ date: today, today, collaboratorId, entries, events, workloadVersions })

  return {
    monthSummary,
    filteredSummary,
    totalSummary,
    todaySummary,
    selectedSummary,
    calendarDays: monthSummary.days,
    selectedEntries: entries,
    selectedEvents: events,
    selectedApproval: null,
    approvals: [],
    assignment: null,
    currentWorkload: null,
    attention: buildAttentionSummary({ today, days: monthSummary.days, approvals: [] }),
  }
}

export function useCollaboratorDashboard(selectedDate: string, monthKey: string, periodStart?: string, periodEnd?: string) {
  const { profile, session } = useSession()
  const corporate = isCorporateSession(session)
  const collaboratorId = corporate ? session?.id ?? null : profile?.id ?? null
  const [state, setState] = useState<DashboardState>({ data: null, isLoading: true, isRefreshing: false, error: null })
  const selectedDateRef = useRef(selectedDate)
  const requestIdRef = useRef(0)
  selectedDateRef.current = selectedDate
  const contextKey = `${collaboratorId ?? 'none'}:${corporate ? 'corporate' : 'local'}`

  const load = useCallback(async (force = false) => {
    const requestId = ++requestIdRef.current
    if (!collaboratorId) {
      setState({ data: null, isLoading: false, isRefreshing: false, error: 'Sessão do colaborador não encontrada.' })
      return
    }
    const cache = dashboardCacheFor(contextKey)
    if (force) {
      cache.months.delete(monthKey)
      cache.monthPromises.delete(monthKey)
      cache.periods.clear()
    }
    const cachedMonth = cache.months.get(monthKey)
    const cachedContext = cache.context
    if (cachedMonth && cachedContext && !force) {
      const cachedPeriod = periodStart && periodEnd ? cache.periods.get(periodCacheKey(periodStart, periodEnd)) : cachedMonth.monthSummary
      setState((current) => ({
        data: buildDashboardDataFromCache(cachedContext, cachedMonth, cachedPeriod ?? current.data?.filteredSummary ?? cachedMonth.monthSummary, selectedDateRef.current),
        isLoading: false,
        isRefreshing: true,
        error: null,
      }))
    } else {
      setState((current) => ({ ...current, isLoading: !current.data, isRefreshing: true, error: null }))
    }
    try {
      const context = await loadContextFromCache(cache, collaboratorId, corporate)
      const month = await loadMonthFromCache(cache, context, monthKey, corporate, force)
      const filteredSummary = await loadPeriodSummary({ context, month, periodStart, periodEnd, corporate })
      if (periodStart && periodEnd) cache.periods.set(periodCacheKey(periodStart, periodEnd), filteredSummary)
      const data = buildDashboardDataFromCache(context, month, filteredSummary, selectedDateRef.current)
      if (requestId !== requestIdRef.current) return
      setState({
        data,
        isLoading: false,
        isRefreshing: false,
        error: null,
      })
      const monthRange = getMonthRange(monthKey)
      const adjacentMonthKeys = [getMonthKey(addDays(monthRange.startDate, -1)), getMonthKey(addDays(monthRange.endDate, 1))]
      void Promise.all(adjacentMonthKeys.map(async (adjacentMonthKey) => {
        if (cache.months.has(adjacentMonthKey)) return
        await loadMonthFromCache(cache, context, adjacentMonthKey, corporate)
      })).catch(() => undefined)
    } catch (error) {
      if (requestId !== requestIdRef.current) return
      setState((current) => ({
        data: current.data,
        isLoading: false,
        isRefreshing: false,
        error: error instanceof Error ? error.message : 'Não foi possível carregar a visão geral.',
      }))
    }
  }, [collaboratorId, contextKey, corporate, monthKey, periodEnd, periodStart])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    if (!collaboratorId) return
    return subscribeDashboardInvalidation((event) => {
      if (event.collaboratorId !== collaboratorId) return
      invalidateDashboardCache(event)
      void load(true)
    })
  }, [collaboratorId, load])
  useEffect(() => {
    const cache = dashboardCacheFor(contextKey)
    if (!cache.context) return
    const month = cache.months.get(monthKey)
    if (!month) return
    const filteredSummary = periodStart && periodEnd ? cache.periods.get(periodCacheKey(periodStart, periodEnd)) : month.monthSummary
    if (!filteredSummary && periodStart && periodEnd) return
    setState((current) => ({
      ...current,
      data: buildDashboardDataFromCache(cache.context!, month, filteredSummary ?? month.monthSummary, selectedDate),
      isLoading: false,
      error: null,
    }))
  }, [contextKey, monthKey, periodEnd, periodStart, selectedDate])
  return { ...state, reload: () => load(true) }
}
