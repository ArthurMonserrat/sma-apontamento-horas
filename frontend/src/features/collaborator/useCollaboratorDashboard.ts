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
import { balanceSummaryService, type BalanceAggregate } from './infrastructure/balanceSummaryService'
import { balanceDaysService, toDailySummary, type BalanceDay } from './infrastructure/balanceDaysService'

const corporateHolidayLocation = { countryCode: 'BR' as const, stateCode: '', city: '', timeZone: 'America/Sao_Paulo' }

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
  contextKey: string | null
  context: DashboardContext | null
  months: Map<string, MonthSnapshot>
  periods: Map<string, PeriodSummary>
}

function periodCacheKey(startDate?: string, endDate?: string) {
  return startDate && endDate ? `${startDate}:${endDate}` : 'month'
}

async function loadDashboardContext(collaboratorId: string, corporate: boolean, corporateCreatedAt?: string): Promise<DashboardContext> {
  const today = getCorporateToday()
  if (corporate) {
    const createdDate = corporateCreatedAt?.slice(0, 10)
    const totalStartDate = createdDate && createdDate <= today ? createdDate : today
    const totalHolidays = await holidayProvider.list(corporateHolidayLocation, totalStartDate, today)
    const totalHolidayDates = totalHolidays.map((holiday) => holiday.date)
    const [totalEvents, totalAggregate, todayDays, assignment] = await Promise.all([
      calendarEventService.listByRange(collaboratorId, totalStartDate, today),
      balanceSummaryService.get(collaboratorId, totalStartDate, today, totalHolidayDates),
      balanceDaysService.list(collaboratorId, today, today, totalHolidayDates.filter((date) => date === today)),
      resolveCurrentAssignment(collaboratorId),
    ])
    const totalAllEvents = [...totalEvents, ...holidaysToEvents(collaboratorId, totalHolidays)]
    const todayDay = todayDays[0]
    const todaySummary = todayDay ? toDailySummary(todayDay) : emptyDailySummary(today)
    return {
      collaboratorId,
      today,
      workloadVersions: [],
      professionalProfile: null,
      totalStartDate,
      totalSummary: aggregateToPeriodSummary(totalAggregate, totalStartDate, today, today),
      totalAllEvents,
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
  const monthHolidays = await holidayProvider.list(corporate ? corporateHolidayLocation : context.professionalProfile!.location, monthRange.startDate, monthRange.endDate)
  const monthHolidayDates = monthHolidays.map((holiday) => holiday.date)
  const [monthEntries, monthEvents, monthDays, monthAggregate] = await Promise.all([
    timeEntryService.listByRange(context.collaboratorId, monthRange.startDate, monthRange.endDate),
    calendarEventService.listByRange(context.collaboratorId, monthRange.startDate, monthRange.endDate),
    corporate ? balanceDaysService.list(context.collaboratorId, monthRange.startDate, monthRange.endDate, monthHolidayDates) : Promise.resolve([] as BalanceDay[]),
    corporate ? balanceSummaryService.get(context.collaboratorId, monthRange.startDate, monthRange.endDate, monthHolidayDates) : Promise.resolve(null),
  ])
  const monthAllEvents = [...monthEvents, ...holidaysToEvents(context.collaboratorId, monthHolidays)]
  const monthSummary = corporate
    ? balanceDaysToPeriodSummary(monthAggregate, monthDays, monthRange.startDate, monthRange.endDate, context.today)
    : calculatePeriodSummary({ ...monthRange, today: context.today, collaboratorId: context.collaboratorId, entries: monthEntries, events: monthAllEvents, workloadVersions: context.workloadVersions })
  const approvals = corporate ? [] : (await Promise.all(eachIsoDate(monthRange.startDate, monthRange.endDate).flatMap((date) => {
    const summary = monthSummary.days.find((day) => day.date === date)
    if (!summary || !isDayApprovalApplicable(summary)) return []
    const entries = monthEntries.filter((entry) => entry.entryDate === date)
    return [dayApprovalService.getForDate(context.collaboratorId, date, entries.some((entry) => isCountableTimeEntryStatus(entry.status)), entries[0]?.assignmentSnapshot ?? context.assignment, true)]
  }))).filter((approval): approval is DayApproval => approval !== null)
  return { monthKey, monthSummary, monthEntries, monthAllEvents, approvals }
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
    const periodHolidays = await holidayProvider.list(corporateHolidayLocation, periodStart, periodEnd)
    const periodAggregate = await balanceSummaryService.get(context.collaboratorId, periodStart, periodEnd, periodHolidays.map((holiday) => holiday.date))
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

function balanceDaysToPeriodSummary(aggregate: BalanceAggregate | null, days: BalanceDay[], startDate: string, endDate: string, today: string): PeriodSummary {
  const dailySummaries = days.map(toDailySummary)
  if (!aggregate) {
    return {
      startDate,
      endDate,
      expectedMinutes: 0,
      workedMinutes: 0,
      regularMinutes: 0,
      extraMinutes: 0,
      missingMinutes: 0,
      justifiedMinutes: 0,
      realBalanceMinutes: 0,
      hasFutureDates: endDate > today,
      days: dailySummaries,
      hasWorkload: dailySummaries.some((day) => day.workloadDefined),
      pendingDays: dailySummaries.filter((day) => day.pending).length,
    }
  }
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
  const cacheRef = useRef<DashboardCache>({ contextKey: null, context: null, months: new Map(), periods: new Map() })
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
    const cache = cacheRef.current
    if (cache.contextKey !== contextKey) {
      cache.contextKey = contextKey
      cache.context = null
      cache.months.clear()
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
      const context = cache.context ?? await loadDashboardContext(collaboratorId, corporate, session?.createdAt)
      cache.context = context
      const month = await loadMonthSnapshot({ context, monthKey, corporate })
      cache.months.set(monthKey, month)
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
        const adjacentMonth = await loadMonthSnapshot({ context, monthKey: adjacentMonthKey, corporate })
        cache.months.set(adjacentMonthKey, adjacentMonth)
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
  }, [collaboratorId, contextKey, corporate, monthKey, periodEnd, periodStart, session?.createdAt])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const cache = cacheRef.current
    if (cache.contextKey !== contextKey || !cache.context) return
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
