import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { PageContainer } from '../../shared/ui/PageContainer'
import { DailyEntryList } from '../../features/collaborator/DailyEntryList'
import { BalanceSummaryCards } from '../../features/collaborator/BalanceSummaryCards'
import { useCollaboratorDashboard } from '../../features/collaborator/useCollaboratorDashboard'
import { MonthlyCalendar } from '../../features/calendar/MonthlyCalendar'
import { DayDetails } from '../../features/calendar/DayDetails'
import { BalancePeriodFilter } from '../../features/calendar/BalancePeriodFilter'
import { useSession } from '../../features/session/useSession'
import { assignmentFromPerson, useCorporatePerson } from '../../features/corporate/useCorporatePerson'
import { getCorporateToday, getMonthKey, getMonthRange, isIsoDate } from '../../shared/lib/date'

function OverviewLoadingShell() {
  return (
    <div data-overview-shell className="space-y-6" aria-label="Estrutura da Visão geral" aria-busy="true">
      <p className="text-sm ui-text-muted" aria-live="polite">Carregando os dados do mês…</p>
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4" aria-label="Cartões de saldo">
        {[1, 2, 3, 4].map((card) => <div key={card} className="h-28 animate-pulse rounded-2xl ui-surface-subtle" />)}
      </section>
      <section className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,0.34fr)]" aria-label="Calendário e detalhes">
        <div className="h-[25rem] animate-pulse rounded-2xl ui-surface-subtle" />
        <div className="h-[25rem] animate-pulse rounded-2xl ui-surface-subtle" />
      </section>
    </div>
  )
}

export function ColaboradorPage() {
  const { profile, session } = useSession()
  const { corporate, person } = useCorporatePerson()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedDate = searchParams.get('date') ?? getCorporateToday()
  const monthKey = getMonthKey(selectedDate)
  const customStart = searchParams.get('start') ?? undefined
  const customEnd = searchParams.get('end') ?? undefined
  const hasCustomRange = Boolean(customStart && customEnd && isIsoDate(customStart) && isIsoDate(customEnd) && customStart <= customEnd)
  const monthRange = getMonthRange(monthKey)
  const [range, setRange] = useState({ startDate: customStart ?? monthRange.startDate, endDate: customEnd ?? monthRange.endDate })
  const [rangeError, setRangeError] = useState<string | null>(null)
  const dashboard = useCollaboratorDashboard(selectedDate, monthKey, hasCustomRange ? customStart : undefined, hasCustomRange ? customEnd : undefined)

  useEffect(() => {
    if (!customStart || !customEnd) setRange(getMonthRange(monthKey))
  }, [customEnd, customStart, monthKey])

  function applyRange() {
    if (!isIsoDate(range.startDate) || !isIsoDate(range.endDate) || range.startDate > range.endDate) {
      setRangeError('Informe um intervalo válido, com a data inicial anterior à data final.')
      return
    }
    setRangeError(null)
    setSearchParams({ date: selectedDate, start: range.startDate, end: range.endDate })
  }

  function useCalendarMonth() {
    setRangeError(null)
    setRange(getMonthRange(monthKey))
    setSearchParams({ date: selectedDate })
  }

  function openDateWorkflow(date: string, hasEntries: boolean) {
    if (hasEntries) {
      navigate(`/colaborador/historico?date=${date}`)
      return
    }
    navigate(`/colaborador/apontamentos/novo?date=${date}`)
  }

  if (!profile && !corporate) {
    return (
      <PageContainer title="Visão geral" description="Preparando seu ambiente de apontamento.">
        <p className="rounded-2xl ui-surface p-8 text-center font-semibold ui-text-muted" aria-live="polite">Carregando seu perfil…</p>
      </PageContainer>
    )
  }
  // Login Microsoft: cargo e supervisão definidos pela diretoria (banco de dados).
  const displayName = corporate ? person?.name ?? session?.name ?? 'Colaborador' : profile?.name ?? 'Colaborador'
  const jobTitle = (corporate ? person?.jobTitle : profile?.jobTitle) || 'Cargo não definido'
  const assignment = dashboard.data?.assignment ?? (corporate ? assignmentFromPerson(person) : null)
  const contextDescription = `${jobTitle} · ${assignment?.squadName ?? (corporate ? 'Equipe não definida' : 'Squad não definida')} · Supervisão: ${assignment?.supervisorName || 'não definida'}.`

  return (
    <PageContainer
      title={`Olá, ${displayName}`}
      description={contextDescription}
      contained={false}
    >
      <div className="space-y-6">
        {dashboard.isRefreshing && !dashboard.isLoading && <p className="text-sm ui-text-muted" aria-live="polite">Atualizando o mês…</p>}
        {dashboard.error && <div role="alert" className="ui-alert-danger rounded-2xl p-5"><p>{dashboard.error}</p><button type="button" onClick={() => void dashboard.reload()} className="mt-3 font-bold underline">Tentar novamente</button></div>}
        {rangeError && <p role="alert" className="ui-alert-danger rounded-xl p-4 text-sm font-semibold">{rangeError}</p>}
        {!dashboard.data && !dashboard.error && <OverviewLoadingShell />}
        {dashboard.data && (
          <>
            <BalancePeriodFilter startDate={range.startDate} endDate={range.endDate} isCustomRange={hasCustomRange} onChange={(field, value) => setRange((current) => ({ ...current, [field]: value }))} onApply={applyRange} onClear={useCalendarMonth} />
            <BalanceSummaryCards
              todaySummary={dashboard.data.todaySummary}
              filteredSummary={dashboard.data.filteredSummary}
              totalSummary={dashboard.data.totalSummary}
              periodLabel={hasCustomRange ? 'Saldo do intervalo' : 'Saldo do mês'}
            />

            <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Pendências e ações">
              <article className="rounded-2xl border border-l-4 ui-border ui-surface p-4 [border-left-color:#C99393]"><p className="text-sm font-bold ui-text-muted">Dias pendentes</p><p className="mt-2 text-2xl font-extrabold ui-text">{dashboard.data.attention.pendingDays}</p></article>
              <article className="rounded-2xl border border-l-4 ui-border ui-surface p-4 [border-left-color:#8AB7C7]"><p className="text-sm font-bold ui-text-muted">Disponíveis para aprovação</p><p className="mt-2 text-2xl font-extrabold ui-text">{dashboard.data.attention.availableForApprovalDays}</p></article>
              <article className="rounded-2xl border border-l-4 ui-border ui-surface p-4 [border-left-color:#C9A66B]"><p className="text-sm font-bold ui-text-muted">Correções solicitadas</p><p className="mt-2 text-2xl font-extrabold ui-text">{dashboard.data.attention.correctionRequestedDays}</p></article>
            </section>

            {dashboard.data.approvals.some((approval) => approval.status === 'CORRECTION_REQUESTED') && (
              <section className="rounded-2xl border border-l-4 ui-border ui-surface p-5 [border-left-color:#C9A66B]" aria-labelledby="corrections-title">
                <h2 id="corrections-title" className="font-extrabold ui-text">Correções que exigem sua atenção</h2>
                <ul className="mt-3 space-y-2 text-sm ui-text-muted">
                  {dashboard.data.approvals.filter((approval) => approval.status === 'CORRECTION_REQUESTED').map((approval) => (
                    <li key={approval.id}><strong>{approval.entryDate}:</strong> {approval.correctionReason ?? 'Consulte os detalhes do dia.'}</li>
                  ))}
                </ul>
              </section>
            )}

            <MonthlyCalendar
              monthKey={monthKey}
              selectedDate={selectedDate}
              days={dashboard.data.calendarDays}
              onMonthChange={(nextMonth) => setSearchParams({ date: `${nextMonth}-01` })}
              onSelectDate={(date) => setSearchParams(hasCustomRange ? { date, start: customStart!, end: customEnd! } : { date })}
              onOpenDate={openDateWorkflow}
              omitNoWorkloadLegend={corporate}
            />
            <DayDetails summary={dashboard.data.selectedSummary} events={dashboard.data.selectedEvents} approval={dashboard.data.selectedApproval} />
            <DailyEntryList entries={dashboard.data.selectedEntries} />
          </>
        )}
      </div>
    </PageContainer>
  )
}
