import { useEffect, useMemo, useState } from 'react'
import type { Squad } from '../squads/types'
import type { SupervisorPendingEntry } from '../supervisor/types'
import { formatMinutes } from '../time-entries/domain'
import { formatTime24h } from '../../shared/lib/time'
import { eachIsoDate, formatDatePtBr, getCorporateToday, getMonthKey, getMonthRange } from '../../shared/lib/date'
import { MonthlyCalendar } from './MonthlyCalendar'
import type { CalendarVisualState, DailySummary } from './types'
import { balanceDaysService, toDailySummary, type BalanceDay } from '../collaborator/infrastructure/balanceDaysService'
import { balanceSummaryService, type BalanceAggregate } from '../collaborator/infrastructure/balanceSummaryService'
import { onlineTeamService } from '../teams/infrastructure/onlineTeamService'
import { isCorporateDataActive } from '../corporate/corporateData'
import { calendarPreregisteredService, PREREGISTERED_CALENDAR_ID_PREFIX, type CalendarPreregisteredCollaborator } from './infrastructure/calendarPreregisteredService'
import { workloadExceptionService, type EffectiveWeekdayWorkload } from '../workloads/infrastructure/workloadExceptionService'
import { WorkloadCurrentCard } from '../workloads/WorkloadCurrentCard'

type Collaborator = { id: string; name: string; jobTitle?: string | null; role?: 'colaborador' | 'supervisor' | 'diretor'; isPreregistered?: boolean; squadId?: string | null; teamIds?: string[]; departmentIds?: string[] }
type ManagerCalendarRole = 'SUPERVISOR' | 'DIRECTOR_ADMIN'
type Department = { id: string; name: string }
type ManagerTeam = Pick<Squad, 'id' | 'name'> & { departmentId?: string | null; profileIds?: string[] }
type ManagerCalendarProps = {
  entries: SupervisorPendingEntry[]
  collaborators: Collaborator[]
  squads?: ManagerTeam[]
  departments?: Department[]
  role: ManagerCalendarRole
}
type PreviewEntry = Pick<SupervisorPendingEntry, 'id' | 'collaboratorId' | 'collaboratorName' | 'entryDate' | 'projectCode' | 'projectTitle' | 'activityName' | 'startTime' | 'endTime' | 'durationMinutes' | 'status' | 'details'>

const ALL = 'Todos'
const ALL_DEPARTMENTS = 'Todos os departamentos'
const ALL_TEAMS = 'Todas as equipes'
const EMPTY_TEAMS: ManagerTeam[] = []

function emptyGroupDay(date: string): DailySummary {
  return { date, baseExpectedMinutes: 0, expectedMinutes: 0, justifiedMinutes: 0, workedMinutes: 0, regularMinutes: 0, extraMinutes: 0, missingMinutes: 0, balanceMinutes: 0, isFuture: false, hasIntegralEventConflict: false, visualState: 'NO_SCHEDULE', workloadDefined: true, balanceStarted: false }
}

function unavailableGroupDay(date: string): DailySummary {
  // A falha ou busca em andamento não é evidência de que a pessoa não tenha carga.
  return { ...emptyGroupDay(date), visualState: 'NO_SCHEDULE', workloadDefined: true }
}

function statusLabel(status: SupervisorPendingEntry['status']) {
  if (status === 'APPROVED') return 'Aprovado'
  if (status === 'REJECTED') return 'Rejeitado'
  return 'Pendente'
}

function teamIdsOf(person: Collaborator, teams: ManagerTeam[]) { return person.teamIds?.length ? person.teamIds : person.squadId ? [person.squadId] : teams.filter((team) => team.profileIds?.includes(person.id)).map((team) => team.id) }

export function ManagerCalendar({ entries, collaborators, squads = EMPTY_TEAMS, departments = [], role }: ManagerCalendarProps) {
  const today = getCorporateToday()
  const isDirector = role === 'DIRECTOR_ADMIN'
  const [selectedDepartment, setSelectedDepartment] = useState(ALL_DEPARTMENTS)
  const [selectedTeam, setSelectedTeam] = useState(ALL_TEAMS)
  const [selectedCollaboratorId, setSelectedCollaboratorId] = useState(ALL)
  const [monthKey, setMonthKey] = useState(getMonthKey(today))
  const [selectedDate, setSelectedDate] = useState(today)
  const [openedEntries, setOpenedEntries] = useState<PreviewEntry[] | null>(null)
  const [balanceDaysByCollaborator, setBalanceDaysByCollaborator] = useState<Record<string, BalanceDay[]>>({})
  const [balanceAggregate, setBalanceAggregate] = useState<BalanceAggregate | null>(null)
  const [balanceLoading, setBalanceLoading] = useState(false)
  const [balanceError, setBalanceError] = useState<string | null>(null)
  const [loadedTeams, setLoadedTeams] = useState<ManagerTeam[]>(squads)
  const [pendingCollaborators, setPendingCollaborators] = useState<CalendarPreregisteredCollaborator[]>([])
  const [selectedWorkload, setSelectedWorkload] = useState<EffectiveWeekdayWorkload | null>(null)
  const [selectedWorkloadLoading, setSelectedWorkloadLoading] = useState(false)
  const [selectedWorkloadError, setSelectedWorkloadError] = useState<string | null>(null)
  const monthRange = getMonthRange(monthKey)

  useEffect(() => {
    if (!isCorporateDataActive()) return
    let active = true
    void calendarPreregisteredService.list()
      .then((people) => { if (active) setPendingCollaborators(people) })
      .catch((error) => { if (active) setBalanceError(error instanceof Error ? error.message : 'Não foi possível carregar os colaboradores aguardando primeiro acesso.') })
    return () => { active = false }
  }, [])

  useEffect(() => { setLoadedTeams(squads) }, [squads])
  useEffect(() => {
    if (isDirector || squads.length > 0) return
    let active = true
    void onlineTeamService.listTeams().then((teams) => { if (active) setLoadedTeams(teams.map((team) => ({ id: team.id, name: team.name, departmentId: team.departmentId, profileIds: [team.supervisorId, ...team.coSupervisorIds, ...team.members.map((person) => person.id)].filter((id): id is string => Boolean(id)) }))) }).catch(() => undefined)
    return () => { active = false }
  }, [isDirector, squads])

  const calendarPeople = useMemo(() => [
    ...collaborators.filter((person) => !person.role || person.role === 'colaborador'),
    ...pendingCollaborators,
  ], [collaborators, pendingCollaborators])
  const visiblePeople = useMemo(() => calendarPeople.filter((person) => {
    const personTeams = teamIdsOf(person, loadedTeams)
    const teamMatches = selectedTeam === ALL_TEAMS || personTeams.includes(selectedTeam)
    const departmentMatches = selectedDepartment === ALL_DEPARTMENTS || person.departmentIds?.includes(selectedDepartment)
    return teamMatches && departmentMatches
  }).sort((a, b) => a.name.localeCompare(b.name, 'pt-BR')), [calendarPeople, loadedTeams, selectedDepartment, selectedTeam])
  const visibleIds = useMemo(() => new Set(visiblePeople.map((person) => person.id)), [visiblePeople])
  const visibleEntries = useMemo(() => entries.filter((entry) => visibleIds.has(entry.collaboratorId) && (selectedCollaboratorId === ALL || entry.collaboratorId === selectedCollaboratorId)), [entries, selectedCollaboratorId, visibleIds])
  const selectedCollaboratorIds = useMemo(() => selectedCollaboratorId === ALL ? visiblePeople.map((person) => person.id) : [selectedCollaboratorId], [selectedCollaboratorId, visiblePeople])
  const selectedPreregistered = visiblePeople.find((person) => person.id === selectedCollaboratorId)?.isPreregistered === true
  const corporate = isCorporateDataActive()
  const selectedPerson = visiblePeople.find((person) => person.id === selectedCollaboratorId)

  useEffect(() => {
    if (!corporate || selectedCollaboratorId === ALL || selectedPreregistered) {
      setSelectedWorkload(null)
      setSelectedWorkloadError(null)
      setSelectedWorkloadLoading(false)
      return
    }
    let active = true
    setSelectedWorkloadLoading(true)
    setSelectedWorkloadError(null)
    void workloadExceptionService.getEffective(selectedCollaboratorId, today)
      .then((workload) => { if (active) setSelectedWorkload(workload) })
      .catch((error) => {
        if (!active) return
        console.error('Falha ao carregar a carga vigente do calendário gerencial.', error)
        setSelectedWorkloadError(error instanceof Error ? error.message : 'Não foi possível carregar a carga horária vigente.')
      })
      .finally(() => { if (active) setSelectedWorkloadLoading(false) })
    return () => { active = false }
  }, [corporate, selectedCollaboratorId, selectedPreregistered, today])

  useEffect(() => {
    if (selectedCollaboratorIds.length === 0) { setBalanceDaysByCollaborator({}); setBalanceAggregate(null); setBalanceError(null); return }
    let active = true
    setBalanceLoading(true); setBalanceError(null)
    const load = selectedCollaboratorId === ALL
      ? Promise.all([
          balanceDaysService.listForCollaborators(selectedCollaboratorIds.filter((id) => !id.startsWith(PREREGISTERED_CALENDAR_ID_PREFIX)), monthRange.startDate, monthRange.endDate),
          corporate
            ? calendarPreregisteredService.listDays(selectedCollaboratorIds, monthRange.startDate, monthRange.endDate)
            : Promise.resolve([] as Array<{ collaboratorId: string; day: BalanceDay }>),
        ]).then(([profileRows, pendingRows]) => {
          const grouped: Record<string, BalanceDay[]> = {}
          ;[...profileRows, ...pendingRows].forEach(({ collaboratorId, day }) => { grouped[collaboratorId] = [...(grouped[collaboratorId] ?? []), day] })
          return { grouped, aggregate: null }
        })
      : selectedPreregistered
        ? calendarPreregisteredService.listDays([selectedCollaboratorId], monthRange.startDate, monthRange.endDate).then((rows) => {
            const grouped: Record<string, BalanceDay[]> = {}
            rows.forEach(({ collaboratorId, day }) => { grouped[collaboratorId] = [...(grouped[collaboratorId] ?? []), day] })
            return { grouped, aggregate: null }
          })
        : Promise.all([
            balanceDaysService.list(selectedCollaboratorId, monthRange.startDate, monthRange.endDate),
            balanceSummaryService.get(selectedCollaboratorId, '1900-01-01', today),
          ]).then(([days, aggregate]) => ({ grouped: { [selectedCollaboratorId]: days }, aggregate }))
    void load
      .then(({ grouped, aggregate }) => { if (active) { setBalanceDaysByCollaborator(grouped); setBalanceAggregate(aggregate) } })
      .catch((error) => { if (active) { setBalanceDaysByCollaborator({}); setBalanceAggregate(null); setBalanceError(error instanceof Error ? error.message : 'Não foi possível carregar o saldo do calendário.') } })
      .finally(() => { if (active) setBalanceLoading(false) })
    return () => { active = false }
  }, [corporate, monthRange.endDate, monthRange.startDate, selectedCollaboratorId, selectedCollaboratorIds, selectedPreregistered, today])

  const days = useMemo(() => {
    return eachIsoDate(monthRange.startDate, monthRange.endDate).map((date) => {
      if (selectedCollaboratorId !== ALL) {
        const exact = balanceDaysByCollaborator[selectedCollaboratorId]?.find((day) => day.date === date)
        if (exact) return toDailySummary(exact)
        return balanceLoading || balanceError ? unavailableGroupDay(date) : emptyGroupDay(date)
      }
      const rows = selectedCollaboratorIds.flatMap((id) => {
        const day = balanceDaysByCollaborator[id]?.find((candidate) => candidate.date === date)
        return day ? [day] : []
      })
      const expected = rows.reduce((sum, row) => sum + row.expectedMinutes, 0)
      const worked = rows.reduce((sum, row) => sum + row.workedMinutes, 0)
      const balanceExpected = rows.reduce((sum, row) => sum + row.regularMinutes + row.missingMinutes, 0)
      const visualState: CalendarVisualState = expected === 0 && worked === 0 ? 'NO_SCHEDULE'
        : balanceExpected === 0 && worked === 0 ? 'PRE_BALANCE'
          : worked === 0 ? 'NO_ENTRY'
            : worked > balanceExpected ? 'EXCEEDED'
              : worked === balanceExpected ? 'COMPLETE' : 'INCOMPLETE'
      return {
        date, baseExpectedMinutes: expected, expectedMinutes: expected, justifiedMinutes: 0, workedMinutes: worked,
        regularMinutes: rows.reduce((sum, row) => sum + row.regularMinutes, 0), extraMinutes: rows.reduce((sum, row) => sum + row.extraMinutes, 0),
        missingMinutes: rows.reduce((sum, row) => sum + row.missingMinutes, 0), balanceMinutes: rows.reduce((sum, row) => sum + row.balanceMinutes, 0),
        isFuture: date > today, hasIntegralEventConflict: false, visualState, workloadDefined: true, balanceStarted: rows.some((row) => row.balanceStarted),
      }
    })
  }, [balanceDaysByCollaborator, balanceError, balanceLoading, monthRange.endDate, monthRange.startDate, selectedCollaboratorId, selectedCollaboratorIds, today])

  const entryGroupsByDate = useMemo(() => visibleEntries.reduce<Record<string, PreviewEntry[]>>((result, entry) => {
    const preview: PreviewEntry = { id: entry.id, collaboratorId: entry.collaboratorId, collaboratorName: entry.collaboratorName, entryDate: entry.entryDate, projectCode: entry.projectCode, projectTitle: entry.projectTitle, activityName: entry.activityName, startTime: entry.startTime, endTime: entry.endTime, durationMinutes: entry.durationMinutes, status: entry.status, details: entry.details }
    result[entry.entryDate] = [...(result[entry.entryDate] ?? []), preview]
    return result
  }, {}), [visibleEntries])

  const managerDayLabels = useMemo(() => {
    if (selectedCollaboratorId !== ALL) return {}
    return Object.fromEntries(days.map((day) => {
      const pendingCount = selectedCollaboratorIds.filter((id) => {
        const balanceDay = balanceDaysByCollaborator[id]?.find((candidate) => candidate.date === day.date)
        return balanceDay && (balanceDay.pending || balanceDay.missingMinutes > 0)
      }).length
      return [day.date, `${formatMinutes(day.workedMinutes)} apontadas · ${pendingCount} pendente(s)`]
    }))
  }, [balanceDaysByCollaborator, days, selectedCollaboratorId, selectedCollaboratorIds])

  const entryDates = Object.keys(entryGroupsByDate)
  const filteredSquads = loadedTeams.filter((team) => selectedDepartment === ALL_DEPARTMENTS || team.departmentId === selectedDepartment)
  function changeDepartment(id: string) { setSelectedDepartment(id); setSelectedTeam(ALL_TEAMS); setSelectedCollaboratorId(ALL); setOpenedEntries(null) }
  function changeTeam(id: string) { setSelectedTeam(id); setSelectedCollaboratorId(ALL); setOpenedEntries(null) }

  return <section className="space-y-4" aria-label="Calendário gerencial">
    <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-[var(--color-secondary)]">Gestão</p><h2 className="text-xl font-extrabold text-[var(--color-text)]">Calendário da equipe</h2></div><div className="flex flex-col gap-2 sm:flex-row sm:items-end">
      {isDirector && departments.length > 0 && <label className="text-sm font-bold text-[var(--color-text)]">Departamento<select aria-label="Departamento do calendário" value={selectedDepartment} onChange={(event) => changeDepartment(event.target.value)} className="mt-1 block min-w-48 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm font-normal"><option>{ALL_DEPARTMENTS}</option>{departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select></label>}
      <label className="text-sm font-bold text-[var(--color-text)]">Equipe<select aria-label="Equipe do calendário" value={selectedTeam} onChange={(event) => changeTeam(event.target.value)} className="mt-1 block min-w-48 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm font-normal"><option>{ALL_TEAMS}</option>{filteredSquads.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
      <label className="text-sm font-bold text-[var(--color-text)]">Colaborador<select aria-label="Colaborador" value={selectedCollaboratorId} onChange={(event) => { setSelectedCollaboratorId(event.target.value); setOpenedEntries(null) }} className="mt-1 block min-w-48 rounded-xl border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-2 text-sm font-normal"><option value={ALL}>Todos</option>{visiblePeople.map((person) => <option key={person.id} value={person.id}>{person.isPreregistered ? `${person.name} (aguardando primeiro acesso)` : person.name}</option>)}</select></label>
    </div></div>
    {balanceError && <p role="alert" className="text-xs text-[var(--color-danger)]">{balanceError}</p>}{balanceLoading && <p role="status" className="text-xs text-[var(--color-text-muted)]">Atualizando saldo do colaborador…</p>}
    {selectedCollaboratorId !== ALL && !selectedPreregistered && <WorkloadCurrentCard workload={selectedWorkload} jobTitle={selectedWorkload?.jobTitle ?? selectedPerson?.jobTitle} isLoading={selectedWorkloadLoading} error={selectedWorkloadError} label="Carga vigente hoje" />}
    {selectedCollaboratorId !== ALL && selectedPreregistered && !balanceError && <section className="grid gap-3 sm:grid-cols-3" aria-label="Saldo do colaborador"><article className="rounded-xl border ui-border p-3"><p className="text-xs ui-text-muted">Saldo acumulado</p><p className="mt-1 font-bold">Saldo começa no primeiro apontamento</p></article><article className="rounded-xl border ui-border p-3"><p className="text-xs ui-text-muted">Horas extras</p><p className="mt-1 font-bold">—</p></article><article className="rounded-xl border ui-border p-3"><p className="text-xs ui-text-muted">Dias pendentes</p><p className="mt-1 font-bold">Saldo começa no primeiro apontamento</p></article></section>}
    {selectedCollaboratorId !== ALL && !selectedPreregistered && balanceAggregate && <section className="grid gap-3 sm:grid-cols-3" aria-label="Saldo do colaborador"><article className="rounded-xl border ui-border p-3"><p className="text-xs ui-text-muted">Saldo acumulado</p><p className="mt-1 font-bold">{balanceAggregate.firstEffectiveDate === null ? 'Saldo começa no primeiro apontamento' : balanceAggregate.hasWorkload ? formatMinutes(balanceAggregate.balanceMinutes) : '—'}</p></article><article className="rounded-xl border ui-border p-3"><p className="text-xs ui-text-muted">Horas extras</p><p className="mt-1 font-bold">{balanceAggregate.hasWorkload ? formatMinutes(balanceAggregate.extraMinutes) : '—'}</p></article><article className="rounded-xl border ui-border p-3"><p className="text-xs ui-text-muted">Dias pendentes</p><p className="mt-1 font-bold">{balanceAggregate.firstEffectiveDate === null ? 'Saldo começa no primeiro apontamento' : balanceAggregate.hasWorkload ? balanceAggregate.pendingDays : '—'}</p></article></section>}
    <MonthlyCalendar monthKey={monthKey} selectedDate={selectedDate} days={days} managerDayLabels={managerDayLabels} managerEntryDates={entryDates} omitNoWorkloadLegend={corporate || balanceLoading || Boolean(balanceError)} onMonthChange={(next) => { setMonthKey(next); setOpenedEntries(null) }} onSelectDate={setSelectedDate} onOpenManagerDay={(date) => setOpenedEntries(entryGroupsByDate[date] ?? [])} />
    {openedEntries && <div role="dialog" aria-modal="true" aria-labelledby="manager-calendar-detail-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setOpenedEntries(null)}><div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-xl" onClick={(event) => event.stopPropagation()}><div className="flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[0.16em] text-[var(--color-secondary)]">Detalhes dos apontamentos</p><h3 id="manager-calendar-detail-title" className="mt-1 text-xl font-extrabold text-[var(--color-text)]">{formatDatePtBr(openedEntries[0]?.entryDate ?? selectedDate)}</h3></div><button type="button" onClick={() => setOpenedEntries(null)} className="rounded-lg px-2 py-1 text-xl text-[var(--color-text-muted)]" aria-label="Fechar detalhes">×</button></div>{openedEntries.length === 0 ? <p className="mt-4 text-sm ui-text-muted">Nenhum apontamento neste dia.</p> : <div className="mt-5 space-y-5">{Array.from(openedEntries.reduce<Map<string, PreviewEntry[]>>((groups, entry) => { groups.set(entry.collaboratorId, [...(groups.get(entry.collaboratorId) ?? []), entry]); return groups }, new Map()).entries()).map(([id, group]) => <section key={id} aria-label={`Apontamentos de ${group[0].collaboratorName}`}><h4 className="mb-2 font-bold text-[var(--color-text)]">{group[0].collaboratorName}</h4><div className="space-y-2">{group.map((entry) => <article key={entry.id} className="rounded-xl border border-[var(--color-border)] bg-[var(--color-background)] p-4"><div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between"><div><h5 className="font-extrabold text-[var(--color-text)]">{entry.projectCode}{entry.projectTitle ? ` · ${entry.projectTitle}` : ''}</h5><p className="mt-1 text-sm text-[var(--color-text-muted)]">{entry.activityName || 'Atividade não informada'}</p><p className="mt-1 text-xs text-[var(--color-text-muted)]">{entry.startTime && entry.endTime ? `${formatTime24h(entry.startTime)}–${formatTime24h(entry.endTime)}` : 'Horário não informado'}</p></div><span className="text-sm font-bold text-[var(--color-text)]">{formatMinutes(entry.durationMinutes)} · {statusLabel(entry.status)}</span></div>{entry.details && <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-[var(--color-text)]">{entry.details}</p>}</article>)}</div></section>)}</div>}</div></div>}
  </section>
}
