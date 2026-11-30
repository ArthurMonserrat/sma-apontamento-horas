import type { ChangeEvent, FormEvent } from 'react'
import { demoActivities } from '../../demo/fixtures/demoData'
import { fieldClassName } from '../time-entries/TimeEntryFields'
import type { HistoryFiltersValue } from './useTimeEntryHistory'

type HistoryFiltersProps = {
  value: HistoryFiltersValue
  onChange: (value: HistoryFiltersValue) => void
  onApply: () => void
  isCorporate?: boolean
}

export function HistoryFilters({ value, onChange, onApply, isCorporate = false }: HistoryFiltersProps) {
  const set = <Key extends keyof HistoryFiltersValue>(key: Key, next: HistoryFiltersValue[Key]) => onChange({ ...value, [key]: next })
  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    onApply()
  }
  const handleModeChange = (event: ChangeEvent<HTMLSelectElement>) => set('mode', event.target.value as HistoryFiltersValue['mode'])
  const handleMonthChange = (event: ChangeEvent<HTMLInputElement>) => set('month', event.target.value)
  const handleDayChange = (event: ChangeEvent<HTMLInputElement>) => set('day', event.target.value)
  const handleStartDateChange = (event: ChangeEvent<HTMLInputElement>) => set('startDate', event.target.value)
  const handleEndDateChange = (event: ChangeEvent<HTMLInputElement>) => set('endDate', event.target.value)
  const handleContractorChange = (event: ChangeEvent<HTMLInputElement>) => set('contractorNumber', event.target.value)
  const handleActivityChange = (event: ChangeEvent<HTMLInputElement>) => set('activityId', event.target.value)
  const handleFunctionChange = (event: ChangeEvent<HTMLInputElement>) => set('funcaoContrato', event.target.value)
  const handleStatusChange = (event: ChangeEvent<HTMLSelectElement>) => set('status', event.target.value as HistoryFiltersValue['status'])

  return (
    <form onSubmit={handleSubmit} className="grid gap-4 rounded-2xl border ui-border ui-surface p-5 md:grid-cols-2 xl:grid-cols-4" aria-label="Filtros do histórico">
      <div>
        <label htmlFor="history-mode" className="text-sm font-bold ui-text">Período</label>
        <select id="history-mode" value={value.mode} onChange={handleModeChange} className={fieldClassName}>
          <option value="MONTH">Mês</option><option value="DAY">Dia específico</option><option value="RANGE">Intervalo</option><option value="ALL">Todos disponíveis</option>
        </select>
      </div>
      {value.mode === 'MONTH' && <div><label htmlFor="history-month" className="text-sm font-bold ui-text">Mês</label><input id="history-month" type="month" value={value.month} onChange={handleMonthChange} className={fieldClassName} /></div>}
      {value.mode === 'DAY' && <div><label htmlFor="history-day" className="text-sm font-bold ui-text">Data</label><input id="history-day" type="date" value={value.day} onChange={handleDayChange} className={fieldClassName} /></div>}
      {value.mode === 'RANGE' && <><div><label htmlFor="history-start" className="text-sm font-bold ui-text">Data inicial</label><input id="history-start" type="date" value={value.startDate} onChange={handleStartDateChange} className={fieldClassName} /></div><div><label htmlFor="history-end" className="text-sm font-bold ui-text">Data final</label><input id="history-end" type="date" value={value.endDate} onChange={handleEndDateChange} className={fieldClassName} /></div></>}
      <div><label htmlFor="history-contractor" className="text-sm font-bold ui-text">Número do projeto / obra</label><input id="history-contractor" value={value.contractorNumber} onChange={handleContractorChange} className={fieldClassName} /></div>
      {!isCorporate && <><div><label htmlFor="history-primary-code" className="text-sm font-bold ui-text">Código primário</label><input id="history-primary-code" value={value.primaryCode} onChange={(event) => set('primaryCode', event.target.value)} className={fieldClassName} /></div><div><label htmlFor="history-secondary-code" className="text-sm font-bold ui-text">Código secundário</label><input id="history-secondary-code" value={value.secondaryCode} onChange={(event) => set('secondaryCode', event.target.value)} className={fieldClassName} /></div></>}
      <div><label htmlFor="history-activity" className="text-sm font-bold ui-text">Atividade</label>{isCorporate ? <input id="history-activity" value={value.activityId} onChange={handleActivityChange} className={fieldClassName} placeholder="Código da atividade" /> : <select id="history-activity" value={value.activityId} onChange={(event) => set('activityId', event.target.value)} className={fieldClassName}><option value="">Todas</option>{demoActivities.map((activity) => <option key={activity.id} value={activity.id}>{activity.name}</option>)}</select>}</div>
      <div><label htmlFor="history-function" className="text-sm font-bold ui-text">Função contratual</label><input id="history-function" value={value.funcaoContrato} onChange={handleFunctionChange} className={fieldClassName} /></div>
      <div><label htmlFor="history-status" className="text-sm font-bold ui-text">Situação do apontamento</label><select id="history-status" value={value.status} onChange={handleStatusChange} className={fieldClassName}><option value="ACTIVE">Somente ativos</option><option value="CANCELLED">Somente cancelados</option><option value="ALL">Todos</option></select></div>
      <div className="flex items-end"><button type="submit" className="w-full rounded-xl ui-button-primary px-4 py-3 text-sm font-bold">Aplicar filtros</button></div>
    </form>
  )
}
