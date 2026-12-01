import { useCallback, useEffect, useState } from 'react'
import { timeEntryService } from '../time-entries'
import { workloadService } from '../workloads/infrastructure/workloadService'
import { calculateDaySummary } from '../calendar/domain'
import { balanceDaysService, toDailySummary } from './infrastructure/balanceDaysService'
import type { DailySummary } from '../../shared/types/domain'
import type { TimeEntry } from '../time-entries/types'
import { useSession } from '../session/useSession'
import { isCorporateSession } from '../session/sessionActor'

type DashboardState = {
  entries: TimeEntry[]
  summary: DailySummary | null
  isLoading: boolean
  error: string | null
}

export function useDailyDashboard(date: string) {
  const { profile, session } = useSession()
  const corporate = isCorporateSession(session)
  const collaboratorId = corporate ? session?.id ?? null : profile?.id ?? null
  const [state, setState] = useState<DashboardState>({ entries: [], summary: null, isLoading: true, error: null })

  const load = useCallback(async () => {
    if (!collaboratorId) return
    setState((current) => ({ ...current, isLoading: true, error: null }))
    try {
      const entries = await timeEntryService.listByDate(collaboratorId, date)
      const summary = corporate
        ? toDailySummary((await balanceDaysService.list(collaboratorId, date, date))[0] ?? {
          date,
          workloadDefined: false,
          workloadSource: null,
          jobTitle: null,
          effectiveFrom: null,
          expectedMinutes: 0,
          workedMinutes: 0,
          regularMinutes: 0,
          extraMinutes: 0,
          missingMinutes: 0,
          balanceMinutes: 0,
          isFuture: false,
          isHoliday: false,
          absenceType: null,
          pending: false,
        })
        : calculateDaySummary({ date, today: date, collaboratorId, entries, events: [], workloadVersions: await workloadService.listVersions(collaboratorId) })
      setState({ entries, summary, isLoading: false, error: null })
    } catch (error) {
      console.error('Falha ao carregar o resumo diário.', error)
      setState({ entries: [], summary: null, isLoading: false, error: 'Não foi possível carregar o resumo do dia.' })
    }
  }, [collaboratorId, corporate, date])

  useEffect(() => {
    void load()
  }, [load])

  return { ...state, reload: load }
}
