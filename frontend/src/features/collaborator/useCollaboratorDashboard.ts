import { useCallback, useEffect, useState } from 'react'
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
import { eachIsoDate, getCorporateToday, getMonthRange } from '../../shared/lib/date'
import { profileService } from '../profile/infrastructure/profileService'
import { resolveCurrentAssignment } from '../profile/currentAssignment'
import { workloadService } from '../workloads/infrastructure/workloadService'
import { useSession } from '../session/useSession'
import { isCorporateSession } from '../session/sessionActor'
import { getFirstWorkloadDate } from '../workloads/domain'
import { balanceSummaryService, type BalanceAggregate } from './infrastructure/balanceSummaryService'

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
  currentWorkload: WorkloadVersion | null
  attention: ReturnType<typeof buildAttentionSummary>
}

type DashboardState = { data: DashboardData | null; isLoading: boolean; error: string | null }

function holidaysToEvents(collaboratorId: string, holidays: Awaited<ReturnType<typeof holidayProvider.list>>): CalendarEvent[] {
  return holidays.map((holiday) => ({
    id: holiday.id, collaboratorId, type: 'HOLIDAY', startDate: holiday.date, endDate: holiday.date,
    title: holiday.name, source: holiday.source === 'DEMO' ? 'DEMO' : 'COMPANY', createdAt: `${holiday.date}T12:00:00.000Z`,
  }))
}

function aggregateToPeriodSummary(aggregate: BalanceAggregate, startDate: string, endDate: string, today: string): PeriodSummary {
  return {
    startDate,
    endDate,
    expectedMinutes: aggregate.expectedMinutes,
    workedMinutes: aggregate.workedMinutes,
    regularMinutes: aggregate.regularMinutes,
    extraMinutes: aggregate.extraMinutes,
    missingMinutes: aggregate.missingMinutes,
    justifiedMinutes: 0,
    realBalanceMinutes: aggregate.hasWorkload ? aggregate.workedMinutes - aggregate.expectedMinutes : 0,
    hasFutureDates: endDate > today,
    days: [],
    hasWorkload: aggregate.hasWorkload,
  }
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
  const [state, setState] = useState<DashboardState>({ data: null, isLoading: true, error: null })

  const load = useCallback(async () => {
    if (!collaboratorId) {
      setState({ data: null, isLoading: false, error: 'Sessão do colaborador não encontrada.' })
      return
    }
    setState((current) => ({ ...current, isLoading: true, error: null }))
    try {
      const today = getCorporateToday()
      const monthRange = getMonthRange(monthKey)
      const [professionalProfile, workloadVersions] = corporate
        ? [null, await workloadService.listVersions(collaboratorId)] as const
        : await Promise.all([profileService.getById(collaboratorId), workloadService.listVersions(collaboratorId)])
      if (!corporate && !professionalProfile) throw new Error('Perfil profissional não encontrado.')
      const firstWorkloadDate = getFirstWorkloadDate(workloadVersions)
      const totalStartDate = firstWorkloadDate && firstWorkloadDate <= today ? firstWorkloadDate : today
      const [monthEntries, totalEntries, monthEvents, monthHolidays, totalHolidays] = await Promise.all([
        timeEntryService.listByRange(collaboratorId, monthRange.startDate, monthRange.endDate),
        corporate ? Promise.resolve([] as TimeEntry[]) : timeEntryService.listByRange(collaboratorId, totalStartDate, today),
        corporate ? Promise.resolve([] as CalendarEvent[]) : calendarEventService.listByRange(collaboratorId, monthRange.startDate, monthRange.endDate),
        corporate ? holidayProvider.list(corporateHolidayLocation, monthRange.startDate, monthRange.endDate) : holidayProvider.list(professionalProfile!.location, monthRange.startDate, monthRange.endDate),
        corporate ? holidayProvider.list(corporateHolidayLocation, totalStartDate, today) : holidayProvider.list(professionalProfile!.location, totalStartDate, today),
      ])
      const monthAllEvents = [...monthEvents, ...holidaysToEvents(collaboratorId, monthHolidays)]
      const totalAllEvents = holidaysToEvents(collaboratorId, totalHolidays)
      const monthSummary = calculatePeriodSummary({
        ...monthRange, today, collaboratorId, entries: monthEntries, events: monthAllEvents, workloadVersions,
      })
      const totalAggregate = corporate && firstWorkloadDate && firstWorkloadDate <= today
        ? await balanceSummaryService.get(collaboratorId, totalStartDate, today, totalHolidays.map((holiday) => holiday.date))
        : null
      const fallbackTotalEntries = totalAggregate || !corporate
        ? totalEntries
        : !firstWorkloadDate || firstWorkloadDate > today
          ? []
        : await timeEntryService.listByRange(collaboratorId, totalStartDate, today)
      const totalSummary = totalAggregate
        ? aggregateToPeriodSummary(totalAggregate, totalStartDate, today, today)
        : calculatePeriodSummary({ startDate: totalStartDate, endDate: today, today, collaboratorId, entries: fallbackTotalEntries, events: totalAllEvents, workloadVersions })
      let filteredSummary = monthSummary
      if (periodStart && periodEnd) {
        if (periodStart > periodEnd) throw new Error('A data inicial do intervalo deve ser anterior à data final.')
        const [periodEntries, periodEvents, periodHolidays] = await Promise.all([
          timeEntryService.listByRange(collaboratorId, periodStart, periodEnd),
          corporate ? Promise.resolve([] as CalendarEvent[]) : calendarEventService.listByRange(collaboratorId, periodStart, periodEnd),
          corporate ? holidayProvider.list(corporateHolidayLocation, periodStart, periodEnd) : holidayProvider.list(professionalProfile!.location, periodStart, periodEnd),
        ])
        filteredSummary = calculatePeriodSummary({
          startDate: periodStart, endDate: periodEnd, today, collaboratorId, entries: periodEntries,
          events: [...periodEvents, ...holidaysToEvents(collaboratorId, periodHolidays)], workloadVersions,
        })
      }
      const selectedEntries = monthEntries.filter((entry) => entry.entryDate === selectedDate)
      const selectedEvents = monthAllEvents.filter((event) => event.startDate <= selectedDate && event.endDate >= selectedDate)
      const selectedSummary = monthSummary.days.find((day) => day.date === selectedDate) ?? calculateDaySummary({
        date: selectedDate, today, collaboratorId, entries: selectedEntries, events: selectedEvents, workloadVersions,
      })
      const todaySummary = monthKey === today.slice(0, 7)
        ? monthSummary.days.find((day) => day.date === today) ?? selectedSummary
        : calculateDaySummary({ date: today, today, collaboratorId, entries: monthEntries.filter((entry) => entry.entryDate === today), events: totalAllEvents, workloadVersions })
      const currentAssignment = await resolveCurrentAssignment(collaboratorId)
      const calendarDates = eachIsoDate(monthRange.startDate, monthRange.endDate)
      const approvals = corporate ? [] : (await Promise.all(calendarDates.flatMap((date) => {
        const summary = monthSummary.days.find((day) => day.date === date)
        if (!summary || !isDayApprovalApplicable(summary)) return []
        const entries = monthEntries.filter((entry) => entry.entryDate === date)
        return [dayApprovalService.getForDate(collaboratorId, date, entries.some((entry) => isCountableTimeEntryStatus(entry.status)), entries[0]?.assignmentSnapshot ?? currentAssignment, true)]
      }))).filter((approval): approval is DayApproval => approval !== null)
      const selectedApproval = corporate ? null : isDayApprovalApplicable(selectedSummary)
        ? approvals.find((approval) => approval.entryDate === selectedDate)
          ?? await dayApprovalService.getForDate(
            collaboratorId,
            selectedDate,
            selectedEntries.some((entry) => isCountableTimeEntryStatus(entry.status)),
            selectedEntries[0]?.assignmentSnapshot ?? currentAssignment,
            true,
          )
        : null
      setState({
        data: {
          monthSummary, filteredSummary, totalSummary, todaySummary, selectedSummary, calendarDays: monthSummary.days,
          selectedEntries, selectedEvents, selectedApproval: corporate ? null : selectedApproval, approvals,
          assignment: currentAssignment,
          currentWorkload: await workloadService.getCurrent(collaboratorId, today),
          attention: buildAttentionSummary({ today, days: monthSummary.days, approvals }),
        },
        isLoading: false,
        error: null,
      })
    } catch (error) {
      setState({ data: null, isLoading: false, error: error instanceof Error ? error.message : 'Não foi possível carregar a visão geral.' })
    }
  }, [collaboratorId, corporate, monthKey, periodEnd, periodStart, profile, selectedDate, session])

  useEffect(() => { void load() }, [load])
  return { ...state, reload: load }
}
