import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { dayApprovalService } from '../approvals'
import { timeEntryService } from '../time-entries'
import type { DayApproval } from '../approvals/types'
import { isDayApprovalApplicable } from '../approvals/domain'
import type { TimeEntry } from '../time-entries/types'
import type { WorkloadVersion } from '../workloads/types'
import { getCorporateToday, getMonthKey, isIsoDate } from '../../shared/lib/date'
import { useSession } from '../session/useSession'
import {
  getInitialHistoryPagination,
  resolveHistoryPeriod,
  toServiceStatusFilter,
  type EntrySituationFilter,
  type HistoryPeriodMode,
} from './domain'
import { calendarEventService } from '../calendar/infrastructure/calendarEventService'
import { holidayProvider } from '../calendar/infrastructure/holidayProvider'
import { profileService } from '../profile/infrastructure/profileService'
import { workloadService } from '../workloads/infrastructure/workloadService'
import { calculateDaySummary, calculatePeriodSummary } from '../calendar/domain'
import type { CalendarEvent, DailySummary, PeriodSummary } from '../calendar/types'
import { isCorporateSession } from '../session/sessionActor'
import { getFirstWorkloadDate } from '../workloads/domain'
import { balanceDaysService, toDailySummary, type BalanceDay } from '../collaborator/infrastructure/balanceDaysService'
import { balanceSummaryService, requireBalanceAggregate, type BalanceAggregate } from '../collaborator/infrastructure/balanceSummaryService'
import { getCorporateDataClient } from '../corporate/corporateData'
import { listMyActivityCatalog } from '../time-entries/infrastructure/activityCatalog'

const corporateHolidayLocation = { countryCode: 'BR' as const, stateCode: '', city: '', timeZone: 'America/Sao_Paulo' }

export type HistoryFiltersValue = {
  mode: HistoryPeriodMode
  day: string
  month: string
  startDate: string
  endDate: string
  contractorNumber: string
  activityId: string
  funcaoContrato: string
  status: EntrySituationFilter
}

export type HistoryRow = {
  entry: TimeEntry
  approval: DayApproval | null
  summary: DailySummary
  events: CalendarEvent[]
  canMutate: boolean
}

export function createEmptyCorporateHistoryState() {
  return {
    rows: [] as HistoryRow[],
    nextCursor: null as string | null,
    total: 0,
    periodSummary: null as PeriodSummary | null,
    periodEvents: [] as CalendarEvent[],
    isLoading: false,
    error: null as string | null,
  }
}

const today = getCorporateToday()
function createInitialFilters(date = today): HistoryFiltersValue {
  const safeDate = isIsoDate(date) ? date : today
  return {
    mode: safeDate === today ? 'MONTH' : 'DAY',
    day: safeDate,
    month: getMonthKey(safeDate),
    startDate: `${getMonthKey(safeDate)}-01`,
    endDate: safeDate,
    contractorNumber: '',
    activityId: '',
    funcaoContrato: '',
    status: 'ACTIVE',
  }
}

function holidaysToEvents(collaboratorId: string, holidays: Awaited<ReturnType<typeof holidayProvider.list>>): CalendarEvent[] {
  return holidays.map((holiday) => ({
    id: holiday.id, collaboratorId, type: 'HOLIDAY', startDate: holiday.date, endDate: holiday.date,
    title: holiday.name, source: holiday.source === 'DEMO' ? 'DEMO' : 'COMPANY', createdAt: `${holiday.date}T12:00:00.000Z`,
  }))
}

export function summaryFromDatabase(aggregate: BalanceAggregate, days: BalanceDay[], startDate: string, endDate: string, currentDate: string): PeriodSummary {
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
    hasFutureDates: endDate > currentDate,
    days: days.map(toDailySummary),
    hasWorkload: aggregate.hasWorkload,
    pendingDays: aggregate.pendingDays,
  }
}

export function useTimeEntryHistory() {
  const { profile, session } = useSession()
  const corporate = isCorporateSession(session)
  const collaboratorId = corporate ? session?.id ?? null : profile?.id ?? null
  const [searchParams] = useSearchParams()
  const initialFilters = createInitialFilters(searchParams.get('date') ?? today)
  const [draftFilters, setDraftFilters] = useState(initialFilters)
  const [filters, setFilters] = useState(initialFilters)
  const [rows, setRows] = useState<HistoryRow[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [cursor, setCursor] = useState<string | undefined>()
  const [cursorHistory, setCursorHistory] = useState<string[]>([])
  const [total, setTotal] = useState(0)
  const [periodSummary, setPeriodSummary] = useState<PeriodSummary | null>(null)
  const [periodEvents, setPeriodEvents] = useState<CalendarEvent[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [activityOptions, setActivityOptions] = useState<Array<{ id: string; name: string; groupName: string }>>([])
  const hasLoadedData = useRef(false)

  useEffect(() => {
    if (!corporate) { setActivityOptions([]); return }
    const client = getCorporateDataClient()
    if (!client) return
    void listMyActivityCatalog(client)
      .then((catalog) => setActivityOptions(catalog.items.map((item) => ({ id: item.id, name: item.name, groupName: item.groupName }))))
      .catch(() => setActivityOptions([]))
  }, [corporate])

  const load = useCallback(async () => {
    if (!collaboratorId) {
      setRows([])
      setPeriodSummary(null)
      setPeriodEvents([])
      setError('Sessão do colaborador não encontrada.')
      setIsLoading(false)
      return
    }
    setIsLoading(true)
    setError(null)
    try {
      const [professionalProfile, workloadVersions] = corporate
        ? [null, [] as WorkloadVersion[]] as const
        : await Promise.all([profileService.getById(collaboratorId), workloadService.listVersions(collaboratorId)])
      if (!corporate && !professionalProfile) throw new Error('Perfil profissional não encontrado.')
      const firstAvailableDate = corporate ? session?.createdAt?.slice(0, 10) ?? today : getFirstWorkloadDate(workloadVersions) ?? today
      const period = resolveHistoryPeriod({ ...filters, firstAvailableDate, today })
      const holidays = await holidayProvider.list(corporate ? corporateHolidayLocation : professionalProfile!.location, period.startDate, period.endDate)
      const holidayDates = holidays.map((holiday) => holiday.date)
      const [page, periodEntries, calendarEvents, balanceDays, balanceAggregate] = await Promise.all([
        timeEntryService.list({
        collaboratorId,
        ...period,
        pageSize: 10,
        cursor,
        filters: {
          contractorNumber: filters.contractorNumber.trim() || undefined,
          activityId: filters.activityId || undefined,
          funcaoContrato: filters.funcaoContrato.trim() || undefined,
          status: toServiceStatusFilter(filters.status),
        },
        }),
        timeEntryService.listByRange(collaboratorId, period.startDate, period.endDate),
        calendarEventService.listByRange(collaboratorId, period.startDate, period.endDate),
        corporate ? balanceDaysService.list(collaboratorId, period.startDate, period.endDate, holidayDates) : Promise.resolve([] as BalanceDay[]),
        corporate ? balanceSummaryService.get(collaboratorId, period.startDate, period.endDate, holidayDates) : Promise.resolve(null),
      ])
      const allEvents = [...calendarEvents, ...holidaysToEvents(collaboratorId, holidays)]
      const summary = corporate
        ? summaryFromDatabase(requireBalanceAggregate(balanceAggregate), balanceDays, period.startDate, period.endDate, today)
        : calculatePeriodSummary({ ...period, today, collaboratorId, entries: periodEntries, events: allEvents, workloadVersions })
      const enriched = await Promise.all(page.items.map(async (entry) => {
        const entriesOfDay = periodEntries.filter((item) => item.entryDate === entry.entryDate)
        const eventsOfDay = allEvents.filter((event) => event.startDate <= entry.entryDate && event.endDate >= entry.entryDate)
        const corporateDay = corporate ? balanceDays.find((day) => day.date === entry.entryDate) : null
        if (corporate && !corporateDay) throw new Error('O banco não retornou o resumo diário do apontamento.')
        const daySummary = corporate
          ? toDailySummary(corporateDay!)
          : calculateDaySummary({ date: entry.entryDate, today, collaboratorId, entries: entriesOfDay, events: eventsOfDay, workloadVersions })
        const approval = corporate ? null : await dayApprovalService.getForDate(collaboratorId, entry.entryDate, entriesOfDay.some((item) => item.status === 'ACTIVE'), entry.assignmentSnapshot, isDayApprovalApplicable(daySummary))
        return {
          entry, approval, events: eventsOfDay,
          summary: daySummary,
          canMutate: corporate ? entry.status !== 'APPROVED' : await dayApprovalService.canMutate(collaboratorId, entry.entryDate),
        }
      }))
      setRows(enriched)
      setNextCursor(page.nextCursor)
      setTotal(page.total)
      setPeriodSummary(summary)
      setPeriodEvents(allEvents)
      hasLoadedData.current = true
    } catch (loadError) {
      if (!hasLoadedData.current) {
        setRows([])
        setPeriodSummary(null)
        setPeriodEvents([])
      }
      setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar o histórico.')
    } finally {
      setIsLoading(false)
    }
  }, [collaboratorId, corporate, cursor, filters, profile, session])

  useEffect(() => { void load() }, [load])

  const applyFilters = () => {
    const pagination = getInitialHistoryPagination()
    setCursor(pagination.cursor)
    setCursorHistory(pagination.cursorHistory)
    setFilters(draftFilters)
  }

  const nextPage = () => {
    if (!nextCursor) return
    setCursorHistory((history) => [...history, cursor ?? '0'])
    setCursor(nextCursor)
  }

  const previousPage = () => {
    const previous = cursorHistory.at(-1)
    if (previous === undefined) return
    setCursorHistory((history) => history.slice(0, -1))
    setCursor(previous === '0' ? undefined : previous)
  }

  const cancel = async (row: HistoryRow, reason: string) => {
    if (!collaboratorId) return
    await timeEntryService.cancel(collaboratorId, row.entry.id, row.entry.version, reason)
    setFeedback('Apontamento cancelado. O registro foi preservado no histórico.')
    await load()
  }

  const completeCorrection = async (row: HistoryRow) => {
    if (!collaboratorId || !row.approval || corporate) return
    await dayApprovalService.completeCorrection(collaboratorId, row.entry.entryDate, row.approval.version)
    setFeedback('Correção concluída. O dia voltou a ficar disponível para aprovação.')
    await load()
  }

  return {
    draftFilters, setDraftFilters, applyFilters, rows, total, isLoading, error, feedback, isCorporate: corporate,
    periodSummary, periodEvents, activityOptions,
    nextCursor, hasPreviousPage: cursorHistory.length > 0, nextPage, previousPage, cancel, completeCorrection, reload: load,
  }
}
