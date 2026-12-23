import { useCallback, useEffect, useMemo, useState } from 'react'
import { formatDatePtBr, getCorporateToday } from '../../shared/lib/date'
import { formatMinutes, formatSignedMinutes } from '../time-entries/domain'
import { isCorporateDataActive } from '../corporate/corporateData'
import type { EffectiveWorkloadHistory, WorkloadWeekdayMinutes } from './types'
import { WorkloadCurrentCard } from './WorkloadCurrentCard'
import { workloadExceptionService, type WorkloadException, type WorkloadExceptionType } from './infrastructure/workloadExceptionService'
import { contractualWorkloadService, type ContractualWorkloadContext } from './infrastructure/contractualWorkloadService'

type Collaborator = { id: string; name: string; jobTitle?: string | null }
type Props = { collaborators: Collaborator[] }
type DayKey = keyof WorkloadWeekdayMinutes

const days: Array<[DayKey, string]> = [
  ['monday', 'Segunda-feira'], ['tuesday', 'Terça-feira'], ['wednesday', 'Quarta-feira'], ['thursday', 'Quinta-feira'], ['friday', 'Sexta-feira'],
]
const emptyMinutes = (): WorkloadWeekdayMinutes => ({ monday: 0, tuesday: 0, wednesday: 0, thursday: 0, friday: 0 })
function toHours(minutes: number) { return { hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60).padStart(2, '0') } }
function exceptionLabel(type: WorkloadExceptionType) { return type === 'FIXED' ? 'Fixa' : 'Por período' }
function formatDate(date: string) {
  const [year, month, day] = date.split('-')
  return `${day}/${month}/${year}`
}

function effectiveHistory(exceptions: WorkloadException[]): EffectiveWorkloadHistory[] {
  return exceptions.map((item) => ({
    id: item.id,
    source: 'SUPERVISOR_EXCEPTION',
    jobTitle: null,
    effectiveFrom: item.validFrom,
    effectiveTo: item.cancelledAt ? item.validTo ?? item.validFrom : item.validTo,
    weekdayMinutes: item.weekdayMinutes,
    dailyMinutes: Math.round(Object.values(item.weekdayMinutes).reduce((sum, value) => sum + value, 0) / 5),
  }))
}

export function WorkloadManagementPanel({ collaborators }: Props) {
  const [selectedId, setSelectedId] = useState(collaborators[0]?.id ?? '')
  const [exceptions, setExceptions] = useState<WorkloadException[]>([])
  const [contractContext, setContractContext] = useState<ContractualWorkloadContext | null>(null)
  const [current, setCurrent] = useState<Awaited<ReturnType<typeof workloadExceptionService.getEffective>>>(null)
  const [weekdayMinutes, setWeekdayMinutes] = useState<WorkloadWeekdayMinutes>(emptyMinutes)
  const [sameMinutes, setSameMinutes] = useState('')
  const [type, setType] = useState<WorkloadExceptionType>('FIXED')
  const [validFrom, setValidFrom] = useState(getCorporateToday())
  const [validTo, setValidTo] = useState('')
  const [editingExceptionId, setEditingExceptionId] = useState<string | null>(null)
  const [retroPreview, setRetroPreview] = useState<{ minimumEffectiveDate: string | null; estimatedBalanceDeltaMinutes: number | null; isValid: boolean; message: string | null } | null>(null)
  const [retroPreviewLoading, setRetroPreviewLoading] = useState(false)
  const [retroPreviewError, setRetroPreviewError] = useState<string | null>(null)
  const [closeDates, setCloseDates] = useState<Record<string, string>>({})
  const [isLoading, setLoading] = useState(false)
  const [isSaving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const today = getCorporateToday()
  const corporate = isCorporateDataActive()
  const isRetroactive = Boolean(validFrom && validFrom < today)

  useEffect(() => { if (!selectedId && collaborators[0]) setSelectedId(collaborators[0].id) }, [collaborators, selectedId])

  const reload = useCallback(async (profileId: string) => {
    if (!profileId) { setExceptions([]); setCurrent(null); setContractContext(null); return }
    setExceptions([])
    setCurrent(null)
    setContractContext(null)
    setLoading(true); setError(null)
    try {
      const [loadedExceptions, effective, loadedContractContext] = await Promise.all([
        workloadExceptionService.list(profileId),
        workloadExceptionService.getEffective(profileId, getCorporateToday()),
        contractualWorkloadService.getContext(profileId, null),
      ])
      setExceptions(loadedExceptions)
      setCurrent(effective)
      setContractContext(loadedContractContext)
      setWeekdayMinutes(effective?.weekdayMinutes ?? emptyMinutes())
    } catch (loadError) {
      console.error('Falha ao carregar exceções e carga efetiva.', loadError)
      setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar a carga horária.')
    } finally { setLoading(false) }
  }, [])

  useEffect(() => { void reload(selectedId) }, [reload, selectedId])

  useEffect(() => {
    if (!corporate || !selectedId || !isRetroactive || (type === 'PERIOD' && (!validTo || validTo < validFrom))) {
      setRetroPreview(null)
      setRetroPreviewError(null)
      setRetroPreviewLoading(false)
      return
    }
    let active = true
    setRetroPreview(null)
    setRetroPreviewError(null)
    setRetroPreviewLoading(true)
    const timer = window.setTimeout(() => {
      void workloadExceptionService.preview({
        profileId: selectedId, exceptionId: editingExceptionId, type, validFrom,
        validTo: type === 'PERIOD' ? validTo : null, weekdayMinutes,
      }).then((preview) => { if (active) setRetroPreview(preview) })
        .catch((previewError) => {
          if (!active) return
          console.error('Falha ao estimar o efeito retroativo da exceção de carga.', previewError)
          setRetroPreviewError(previewError instanceof Error ? previewError.message : 'Não foi possível estimar a alteração de saldo.')
        })
        .finally(() => { if (active) setRetroPreviewLoading(false) })
    }, 250)
    return () => { active = false; window.clearTimeout(timer) }
  }, [corporate, editingExceptionId, isRetroactive, selectedId, type, validFrom, validTo, weekdayMinutes])

  const selectedName = useMemo(() => collaborators.find((person) => person.id === selectedId)?.name ?? 'colaborador', [collaborators, selectedId])
  const history = useMemo(() => effectiveHistory(exceptions), [exceptions])

  function setDayValue(day: DayKey, field: 'hours' | 'minutes', value: string) {
    setWeekdayMinutes((currentValue) => {
      const parts = toHours(currentValue[day])
      const hours = field === 'hours' ? Number(value || 0) : Number(parts.hours)
      const minutes = field === 'minutes' ? Number(value || 0) : Number(parts.minutes)
      return { ...currentValue, [day]: Math.max(0, Math.min(1440, hours * 60 + minutes)) }
    })
  }

  function applySameMinutes(value: string) {
    setSameMinutes(value)
    const minutes = Math.max(0, Math.min(1440, Math.round(Number(value || 0) * 60)))
    setWeekdayMinutes({ monday: minutes, tuesday: minutes, wednesday: minutes, thursday: minutes, friday: minutes })
  }

  async function save() {
    if (!selectedId) return
    setSaving(true); setError(null); setFeedback(null)
    try {
      const input = { profileId: selectedId, exceptionId: editingExceptionId, type, validFrom, validTo: type === 'PERIOD' ? validTo : null, weekdayMinutes }
      if (isRetroactive) {
        const estimate = await workloadExceptionService.preview(input)
        if (!estimate.isValid || estimate.estimatedBalanceDeltaMinutes === null) {
          throw new Error(estimate.message ?? 'Não foi possível estimar a alteração retroativa.')
        }
        const explanation = `O saldo será recalculado desde ${formatDate(validFrom)}. Diferença estimada no saldo: ${formatSignedMinutes(estimate.estimatedBalanceDeltaMinutes)}.`
        if (!window.confirm(`${explanation}\n\nConfirma a alteração retroativa?`)) return
      }
      await workloadExceptionService.save(input)
      await reload(selectedId)
      setEditingExceptionId(null)
      setRetroPreview(null)
      setFeedback(`Exceção ${exceptionLabel(type).toLocaleLowerCase('pt-BR')} salva para ${selectedName}.`)
    } catch (saveError) {
      console.error('Falha ao salvar exceção de carga.', saveError)
      setError(saveError instanceof Error ? saveError.message : 'Não foi possível salvar a exceção de carga.')
    } finally { setSaving(false) }
  }

  async function closeException(item: WorkloadException) {
    setSaving(true); setError(null); setFeedback(null)
    try {
      await workloadExceptionService.close(item.id, closeDates[item.id] ?? getCorporateToday())
      await reload(selectedId)
      setFeedback('Exceção fixa encerrada. Os dias anteriores foram preservados.')
    } catch (closeError) {
      console.error('Falha ao encerrar exceção fixa.', closeError)
      setError(closeError instanceof Error ? closeError.message : 'Não foi possível encerrar a exceção fixa.')
    } finally { setSaving(false) }
  }

  async function removeFuture(item: WorkloadException) {
    if (!window.confirm('Remover esta exceção futura? O histórico da alteração será mantido.')) return
    setSaving(true); setError(null); setFeedback(null)
    try {
      await workloadExceptionService.removeFuture(item.id)
      await reload(selectedId)
      setFeedback('Exceção futura removida do cálculo e mantida no histórico.')
    } catch (removeError) {
      console.error('Falha ao remover exceção futura.', removeError)
      setError(removeError instanceof Error ? removeError.message : 'Não foi possível remover a exceção futura.')
    } finally { setSaving(false) }
  }

  if (!corporate) return <section className="rounded-2xl border ui-border ui-surface p-5"><h2 className="text-lg font-extrabold ui-heading">Cargas horárias da equipe</h2><p className="mt-2 text-sm ui-text-muted">Entre com a conta corporativa para consultar ou alterar cargas horárias.</p></section>

  const selectedCollaborator = collaborators.find((person) => person.id === selectedId)
  const canSave = Boolean(selectedId && validFrom && (type !== 'PERIOD' || (validTo && validTo >= validFrom))
    && (!isRetroactive || (retroPreview && retroPreview.isValid && !retroPreviewLoading && !retroPreviewError)))

  function startCorrection(item: WorkloadException) {
    setEditingExceptionId(item.id)
    setType(item.type)
    setValidFrom(item.validFrom)
    setValidTo(item.validTo ?? '')
    setWeekdayMinutes(item.weekdayMinutes)
    setSameMinutes(Object.values(item.weekdayMinutes).every((value) => value === item.weekdayMinutes.monday)
      ? String(item.weekdayMinutes.monday / 60) : '')
    setError(null)
    setFeedback(null)
  }

  function cancelCorrection() {
    setEditingExceptionId(null)
    setType('FIXED')
    setValidFrom(today)
    setValidTo('')
    setWeekdayMinutes(current?.weekdayMinutes ?? emptyMinutes())
    setSameMinutes('')
    setError(null)
    setFeedback(null)
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border ui-border ui-surface p-5" aria-labelledby="workload-management-title">
        <p className="text-xs font-bold uppercase tracking-wider ui-text-subtle">Exceções individuais</p>
        <h2 id="workload-management-title" className="mt-1 text-xl font-extrabold ui-heading">Cargas horárias da equipe</h2>
        <p className="mt-2 text-sm leading-6 ui-text-muted">A prioridade é exceção individual, carga contratual e depois carga do cargo. Uma exceção por período prevalece sobre uma fixa nos dias em que coincidem.</p>
        {collaborators.length === 0 ? <p className="mt-5 rounded-xl ui-surface-subtle p-4 text-sm font-semibold ui-text-muted">Nenhum colaborador ativo nas suas equipes.</p> : <>
          <label className="mt-5 block max-w-xl text-sm font-bold ui-text">Colaborador
            <select aria-label="Colaborador da carga" value={selectedId} onChange={(event) => { setSelectedId(event.target.value); setEditingExceptionId(null); setError(null); setFeedback(null) }} className="mt-2 w-full ui-field rounded-xl px-3 py-2.5 font-normal ui-text">
              {collaborators.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
            </select>
          </label>
          {isLoading ? <p role="status" className="mt-5 text-sm ui-text-muted">Carregando carga efetiva e histórico…</p> : <>
            <WorkloadCurrentCard workload={current} jobTitle={current?.jobTitle ?? selectedCollaborator?.jobTitle} error={error} label="Carga vigente hoje" />
            {current?.workloadDefined && <div className="mt-3 grid gap-2 sm:grid-cols-5" aria-label="Carga por dia útil">{days.map(([day, label]) => <p key={day} className="rounded-lg border ui-border p-2 text-center text-xs"><span className="block ui-text-muted">{label}</span><strong>{formatMinutes(current.weekdayMinutes[day])}</strong></p>)}</div>}
            <h3 className="mt-6 text-sm font-extrabold ui-heading">{editingExceptionId ? 'Corrigir exceção' : 'Registrar exceção'}</h3>
            <fieldset className="mt-3 flex flex-wrap gap-4 text-sm"><legend className="sr-only">Tipo de exceção</legend><label className="flex items-center gap-2"><input type="radio" name="workload-exception-type" value="FIXED" checked={type === 'FIXED'} onChange={() => setType('FIXED')} />Fixa, até ser encerrada ou substituída</label><label className="flex items-center gap-2"><input type="radio" name="workload-exception-type" value="PERIOD" checked={type === 'PERIOD'} onChange={() => setType('PERIOD')} />Por período</label></fieldset>
            <label className="mt-3 inline-flex items-center gap-2 text-sm ui-text">Aplicar o mesmo valor aos cinco dias úteis<input aria-label="Horas iguais nos dias úteis" type="number" min="0" max="24" step="0.25" value={sameMinutes} onChange={(event) => applySameMinutes(event.target.value)} className="ui-field w-24 rounded-lg px-2 py-1.5" /> horas</label>
            <div className="mt-4 grid gap-3 md:grid-cols-2 xl:grid-cols-5">{days.map(([day, label]) => { const parts = toHours(weekdayMinutes[day]); return <fieldset key={day} className="rounded-xl border ui-border p-3"><legend className="px-1 text-xs font-bold ui-text-muted">{label}</legend><div className="mt-1 grid grid-cols-2 gap-2"><label className="text-xs ui-text-muted">Horas<input aria-label={`${label} horas`} type="number" min="0" max="24" value={parts.hours} onChange={(event) => setDayValue(day, 'hours', event.target.value)} className="mt-1 w-full ui-field rounded-lg px-2 py-2 ui-text" /></label><label className="text-xs ui-text-muted">Minutos<input aria-label={`${label} minutos`} type="number" min="0" max="59" value={parts.minutes} onChange={(event) => setDayValue(day, 'minutes', event.target.value)} className="mt-1 w-full ui-field rounded-lg px-2 py-2 ui-text" /></label></div></fieldset> })}</div>
            <p className="mt-3 text-xs ui-text-muted">Sábado e domingo: 00:00. Alterações retroativas recalculam o saldo desde a data escolhida, com estimativa antes de salvar.</p>
            {isRetroactive && <div role={retroPreviewError || (retroPreview && !retroPreview.isValid) ? 'alert' : 'status'} className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
              <p className="font-bold">O saldo será recalculado desde {formatDate(validFrom)}.</p>
              {retroPreviewLoading && <p className="mt-1">Estimando a diferença no saldo…</p>}
              {retroPreview && !retroPreview.isValid && <p className="mt-1">{retroPreview.message}{retroPreview.minimumEffectiveDate ? ` Data mínima permitida: ${formatDate(retroPreview.minimumEffectiveDate)}.` : ''}</p>}
              {retroPreview?.isValid && retroPreview.estimatedBalanceDeltaMinutes !== null && <p className="mt-1">Diferença estimada no saldo: {formatSignedMinutes(retroPreview.estimatedBalanceDeltaMinutes)}.</p>}
              {retroPreviewError && <p className="mt-1">{retroPreviewError}</p>}
            </div>}
            <div className="mt-4 flex flex-wrap items-end gap-3"><label className="text-sm font-bold ui-text">Início<input aria-label="Início da exceção" type="date" value={validFrom} onChange={(event) => setValidFrom(event.target.value)} className="mt-2 block ui-field rounded-xl px-3 py-2.5 font-normal ui-text" /></label>{type === 'PERIOD' && <label className="text-sm font-bold ui-text">Fim<input aria-label="Fim da exceção" type="date" min={validFrom} value={validTo} onChange={(event) => setValidTo(event.target.value)} className="mt-2 block ui-field rounded-xl px-3 py-2.5 font-normal ui-text" /></label>}<button type="button" onClick={() => void save()} disabled={isSaving || !canSave} className="ui-button-primary">{isSaving ? 'Salvando…' : editingExceptionId ? 'Salvar correção' : 'Salvar exceção'}</button>{editingExceptionId && <button type="button" onClick={cancelCorrection} disabled={isSaving} className="ui-button-secondary">Cancelar correção</button>}</div>
          </>}
          {error && <p role="alert" className="mt-4 ui-alert-danger rounded-xl p-3 text-sm font-semibold">{error}</p>}
          {feedback && <p role="status" className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">{feedback}</p>}
        </>}
      </section>
      {selectedId && <section className="rounded-2xl border ui-border ui-surface p-5" aria-label="Histórico de exceções"><h3 className="text-lg font-extrabold ui-heading">Histórico de exceções</h3>{history.length === 0 ? <p className="mt-3 text-sm ui-text-muted">Nenhuma exceção registrada.</p> : <ul className="mt-3 divide-y divide-[var(--color-border)]">{exceptions.map((item) => { const cancelled = Boolean(item.cancelledAt); const fixedOpen = item.type === 'FIXED' && !item.validTo && !cancelled; const future = item.validFrom > today && !cancelled; return <li key={item.id} className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between"><div><p className="font-semibold ui-text">{exceptionLabel(item.type)} · {formatDatePtBr(item.validFrom)}{item.validTo ? ` a ${formatDatePtBr(item.validTo)}` : ' em diante'}{cancelled ? ' · removida' : ''}</p><p className="mt-1 text-xs ui-text-muted">Seg–Sex: {days.map(([day, label]) => `${label.slice(0, 3)} ${formatMinutes(item.weekdayMinutes[day])}`).join(' · ')}</p><p className="mt-1 text-xs ui-text-muted">Criada em {new Date(item.createdAt).toLocaleString('pt-BR')}</p>{item.history.map((change) => <p key={change.id} className="mt-2 text-xs ui-text-muted">{change.action === 'CORRECTED' ? 'Corrigida' : 'Registrada'} por {change.actorName} em {new Date(change.changedAt).toLocaleString('pt-BR')}{change.retroactiveFrom ? ` · vigência retroativa desde ${formatDatePtBr(change.retroactiveFrom)}` : ''}{change.annotation ? ` · ${change.annotation}` : ''}</p>)}</div><div className="flex flex-wrap gap-2">{!cancelled && <button type="button" disabled={isSaving} onClick={() => startCorrection(item)} className="ui-button-secondary">Corrigir</button>}{fixedOpen && <><label className="text-xs font-semibold ui-text-muted">Encerrar em<input aria-label={`Encerrar exceção ${item.id}`} type="date" min={item.validFrom > today ? item.validFrom : today} value={closeDates[item.id] ?? (item.validFrom > today ? item.validFrom : today)} onChange={(event) => setCloseDates((currentValue) => ({ ...currentValue, [item.id]: event.target.value }))} className="ml-2 ui-field rounded-lg px-2 py-1.5" /></label><button type="button" disabled={isSaving} onClick={() => void closeException(item)} className="ui-button-secondary">Encerrar fixa</button></>}{future && <button type="button" disabled={isSaving} onClick={() => void removeFuture(item)} className="rounded-lg border border-[var(--color-danger)] px-3 py-1.5 text-xs font-bold text-[var(--color-danger)]">Remover exceção futura</button>}</div></li> })}</ul>}</section>}
      {selectedId && <section className="rounded-2xl border ui-border ui-surface p-5" aria-label="Histórico de cargas contratuais"><h3 className="text-lg font-extrabold ui-heading">Histórico de cargas contratuais</h3><p className="mt-1 text-xs ui-text-muted">Consulta somente leitura. A diretoria administra as cargas contratuais.</p>{!contractContext || contractContext.versions.length === 0 ? <p className="mt-3 text-sm ui-text-muted">Nenhuma carga contratual registrada.</p> : <ul className="mt-3 divide-y divide-[var(--color-border)]">{contractContext.versions.map((version) => <li key={version.id} className="py-3"><p className="font-semibold ui-text">Vigente desde {formatDatePtBr(version.validFrom)}{version.validTo ? ` até ${formatDatePtBr(version.validTo)}` : ' em diante'}{version.supersededAt ? ' · substituída' : ''}</p><p className="mt-1 text-xs ui-text-muted">{days.map(([day, label]) => `${label.slice(0, 3)} ${formatMinutes(version.weekdayMinutes[day])}`).join(' · ')}</p>{contractContext.audit.filter((item) => item.effectiveFrom === version.validFrom).map((item) => <p key={item.id} className="mt-1 text-xs ui-text-muted">{item.action === 'CORRECTED' ? 'Corrigida' : 'Registrada'} por {item.actorName} em {new Date(item.changedAt).toLocaleString('pt-BR')}{item.annotation ? ` · ${item.annotation}` : ''}</p>)}</li>)}</ul>}</section>}
    </div>
  )
}
