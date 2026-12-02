import { useEffect, useMemo, useState } from 'react'
import { getCorporateToday } from '../../shared/lib/date'
import { formatMinutes } from '../time-entries/domain'
import { workloadService, type WorkloadVersionInput } from './infrastructure/workloadService'
import type { EffectiveWorkloadHistory, WorkloadVersion, WorkloadWeekdayMinutes } from './types'
import { WorkloadHistory } from './WorkloadHistory'
import { getJobTitleLabel } from '../../config/business'

type Collaborator = { id: string; name: string; jobTitle?: string | null }
type Props = { collaborators: Collaborator[] }
type DayKey = keyof WorkloadWeekdayMinutes

const days: Array<[DayKey, string]> = [
  ['monday', 'Segunda-feira'], ['tuesday', 'Terça-feira'], ['wednesday', 'Quarta-feira'], ['thursday', 'Quinta-feira'], ['friday', 'Sexta-feira'],
]

const emptyMinutes = (): WorkloadWeekdayMinutes => ({ monday: 0, tuesday: 0, wednesday: 0, thursday: 0, friday: 0 })

function toHours(minutes: number) {
  return { hours: String(Math.floor(minutes / 60)), minutes: String(minutes % 60) }
}

export function WorkloadManagementPanel({ collaborators }: Props) {
  const [selectedId, setSelectedId] = useState(collaborators[0]?.id ?? '')
  const [versions, setVersions] = useState<WorkloadVersion[]>([])
  const [effectiveHistory, setEffectiveHistory] = useState<EffectiveWorkloadHistory[]>([])
  const [weekdayMinutes, setWeekdayMinutes] = useState<WorkloadWeekdayMinutes>(emptyMinutes)
  const [effectiveFrom, setEffectiveFrom] = useState(getCorporateToday())
  const [isLoading, setLoading] = useState(false)
  const [isSaving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  useEffect(() => {
    if (!selectedId && collaborators[0]) setSelectedId(collaborators[0].id)
  }, [collaborators, selectedId])

  useEffect(() => {
    if (selectedId) setLoading(true)
    if (!selectedId) { setVersions([]); setLoading(false); return }
    void Promise.all([workloadService.listVersions(selectedId), workloadService.listEffectiveHistory(selectedId)]).then(([loaded, history]) => {
      setVersions(loaded)
      setEffectiveHistory(history)
      const currentException = loaded.at(-1)
      if (currentException) setWeekdayMinutes(currentException.weekdayMinutes)
    }).catch((loadError) => setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar a carga horária.')).finally(() => setLoading(false))
  }, [selectedId])

  const selectedName = useMemo(() => collaborators.find((person) => person.id === selectedId)?.name ?? 'colaborador', [collaborators, selectedId])

  function setDayValue(day: DayKey, field: 'hours' | 'minutes', value: string) {
    setWeekdayMinutes((current) => {
      const next = { ...current }
      const parts = toHours(current[day])
      const nextHours = field === 'hours' ? Number(value || 0) : Number(parts.hours)
      const nextMinutes = field === 'minutes' ? Number(value || 0) : Number(parts.minutes)
      next[day] = Math.max(0, Math.min(1440, nextHours * 60 + nextMinutes))
      return next
    })
  }

  async function save() {
    if (!selectedId) return
    setSaving(true); setError(null); setFeedback(null)
    try {
      const input: WorkloadVersionInput = { effectiveFrom, weekdayMinutes }
      const saved = await workloadService.saveVersion(selectedId, input)
      const [nextVersions, nextHistory] = await Promise.all([workloadService.listVersions(selectedId), workloadService.listEffectiveHistory(selectedId)])
      setVersions(nextVersions.length ? nextVersions : [...versions, saved].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)))
      setEffectiveHistory(nextHistory)
      setFeedback(`Carga de ${selectedName} salva com vigência em ${effectiveFrom}.`)
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Não foi possível salvar a carga horária.')
    } finally { setSaving(false) }
  }

  const selectedCollaborator = collaborators.find((person) => person.id === selectedId)
  const today = getCorporateToday()
  const currentEffective = [...effectiveHistory]
    .filter((item) => item.effectiveFrom <= today && (!item.effectiveTo || item.effectiveTo >= today))
    .sort((left, right) => right.effectiveFrom.localeCompare(left.effectiveFrom))[0]

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border ui-border ui-surface p-5" aria-labelledby="workload-management-title">
        <p className="text-xs font-bold uppercase tracking-wider ui-text-subtle">Pré-cadastro e histórico</p>
        <h2 id="workload-management-title" className="mt-1 text-xl font-extrabold ui-heading">Cargas horárias da equipe</h2>
        <p className="mt-2 text-sm leading-6 ui-text-muted">A carga padrão vem do cargo definido pela diretoria. Use esta tela somente para registrar uma exceção individual com vigência; sábado, domingo e feriados têm jornada prevista zero e nunca bloqueiam apontamentos.</p>
        {collaborators.length === 0 ? <p className="mt-5 rounded-xl ui-surface-subtle p-4 text-sm font-semibold ui-text-muted">Nenhum colaborador disponível na equipe.</p> : (
          <>
            <label className="mt-5 block max-w-xl text-sm font-bold ui-text">Colaborador
              <select value={selectedId} onChange={(event) => { setSelectedId(event.target.value); setError(null); setFeedback(null) }} className="mt-2 w-full ui-field rounded-xl px-3 py-2.5 font-normal ui-text">
                {collaborators.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}
              </select>
            </label>
            {isLoading ? <p className="mt-5 text-sm ui-text-muted">Carregando histórico…</p> : (
              <>
                <section className="mt-5 rounded-xl border ui-border ui-surface-subtle p-4" aria-label="Carga efetiva atual">
                  <p className="text-xs font-bold uppercase tracking-wider ui-text-subtle">Carga efetiva atual</p>
                  <p className="mt-2 text-lg font-extrabold ui-heading">{getJobTitleLabel(currentEffective?.jobTitle ?? selectedCollaborator?.jobTitle ?? null)}</p>
                  <p className="mt-1 text-sm ui-text-muted">{currentEffective ? `${formatMinutes(currentEffective.dailyMinutes)} por dia útil · ${currentEffective.source === 'JOB_TITLE' ? 'derivada do cargo' : 'exceção individual'} · vigente desde ${currentEffective.effectiveFrom}` : 'Sem carga efetiva definida para hoje.'}</p>
                </section>
                <h3 className="mt-6 text-sm font-extrabold ui-heading">Registrar exceção individual</h3>
                <div className="mt-5 grid gap-3 md:grid-cols-2 xl:grid-cols-5">
                  {days.map(([day, label]) => {
                    const parts = toHours(weekdayMinutes[day])
                    return <fieldset key={day} className="rounded-xl border ui-border p-3"><legend className="px-1 text-xs font-bold ui-text-muted">{label}</legend><div className="mt-1 grid grid-cols-2 gap-2"><label className="text-xs ui-text-muted">Horas<input aria-label={`${label} horas`} type="number" min="0" max="24" value={parts.hours} onChange={(event) => setDayValue(day, 'hours', event.target.value)} className="mt-1 w-full ui-field rounded-lg px-2 py-2 ui-text" /></label><label className="text-xs ui-text-muted">Minutos<input aria-label={`${label} minutos`} type="number" min="0" max="59" value={parts.minutes} onChange={(event) => setDayValue(day, 'minutes', event.target.value)} className="mt-1 w-full ui-field rounded-lg px-2 py-2 ui-text" /></label></div></fieldset>
                  })}
                </div>
                <p className="mt-3 text-xs ui-text-muted">Sábado: {formatMinutes(0)} · Domingo: {formatMinutes(0)}</p>
                <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end"><label className="text-sm font-bold ui-text">Início de vigência<input type="date" value={effectiveFrom} onChange={(event) => setEffectiveFrom(event.target.value)} className="mt-2 block ui-field rounded-xl px-3 py-2.5 font-normal ui-text" /></label><button type="button" onClick={() => void save()} disabled={isSaving} className="ui-button-primary">{isSaving ? 'Salvando…' : 'Salvar nova vigência'}</button></div>
              </>
            )}
            {error && <p role="alert" className="mt-4 ui-alert-danger rounded-xl p-3 text-sm font-semibold">{error}</p>}
            {feedback && <p role="status" className="mt-4 rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">{feedback}</p>}
          </>
        )}
      </section>
      {selectedId && <WorkloadHistory versions={versions} effectiveHistory={effectiveHistory} />}
    </div>
  )
}
