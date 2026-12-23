import { useEffect, useMemo, useState } from 'react'
import { getJobTitleWorkloadMinutes } from '../../config/business'
import { formatDatePtBr, getCorporateToday } from '../../shared/lib/date'
import { formatSignedMinutes } from '../time-entries/domain'
import type { WorkloadWeekdayMinutes } from '../workloads/types'
import { contractualWorkloadService, type ContractualWorkloadContext } from '../workloads/infrastructure/contractualWorkloadService'

type Props = {
  person: { id: string; name: string; jobTitle: string | null; pending: boolean }
  onClose: () => void
  onSaved: () => void
}
const days: Array<[keyof WorkloadWeekdayMinutes, string]> = [
  ['monday', 'Segunda-feira'], ['tuesday', 'Terça-feira'], ['wednesday', 'Quarta-feira'],
  ['thursday', 'Quinta-feira'], ['friday', 'Sexta-feira'],
]
const minutesFromHours = (value: string) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 24 ? Math.round(parsed * 60) : 0
}
const hoursFromMinutes = (value: number) => String(Number((value / 60).toFixed(2)))
const shortDate = (date: string) => {
  const [year, month, day] = date.split('-')
  return day + '/' + month + '/' + year
}
const emptySchedule = (minutes = 0): WorkloadWeekdayMinutes => ({
  monday: minutes, tuesday: minutes, wednesday: minutes, thursday: minutes, friday: minutes,
})

export function ContractualWorkloadEditor({ person, onClose, onSaved }: Props) {
  const [context, setContext] = useState<ContractualWorkloadContext | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [validFrom, setValidFrom] = useState('')
  const [sameForWeekdays, setSameForWeekdays] = useState(true)
  const [sameHours, setSameHours] = useState('')
  const [weekdayMinutes, setWeekdayMinutes] = useState<WorkloadWeekdayMinutes>(emptySchedule())
  const [preview, setPreview] = useState<{ delta: number | null; valid: boolean; message: string | null } | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)
  const today = getCorporateToday()

  useEffect(() => {
    let active = true
    setLoading(true)
    void contractualWorkloadService.getContext(person.pending ? null : person.id, person.pending ? person.id : null)
      .then((loaded) => {
        if (!active) return
        setContext(loaded)
        setValidFrom(loaded.systemEntryDate ?? '')
        const activeContract = loaded.versions.find((version) => !version.supersededAt
          && version.validFrom <= today && (!version.validTo || version.validTo >= today))
        const values = activeContract?.weekdayMinutes ?? emptySchedule(getJobTitleWorkloadMinutes(person.jobTitle))
        setWeekdayMinutes(values)
        setSameForWeekdays(Object.values(values).every((value) => value === values.monday))
        setSameHours(hoursFromMinutes(values.monday))
      })
      .catch((cause) => {
        if (!active) return
        console.error('[Carga contratual] Falha ao carregar contexto', cause)
        setError(cause instanceof Error ? cause.message : 'Não foi possível carregar a carga contratual.')
      })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [person.id, person.jobTitle, person.pending, today])

  const input = useMemo(() => ({
    profileId: person.pending ? null : person.id,
    preregistrationId: person.pending ? person.id : null,
    validFrom,
    weekdayMinutes: sameForWeekdays ? emptySchedule(minutesFromHours(sameHours)) : weekdayMinutes,
  }), [person.id, person.pending, sameForWeekdays, sameHours, validFrom, weekdayMinutes])

  useEffect(() => {
    if (!context || !validFrom || validFrom >= today) {
      setPreview(null)
      setPreviewLoading(false)
      return
    }
    let active = true
    const timer = window.setTimeout(() => {
      setPreviewLoading(true)
      setPreview(null)
      void contractualWorkloadService.preview(input)
        .then((result) => { if (active) setPreview({ delta: result.estimatedBalanceDeltaMinutes, valid: result.isValid, message: result.message }) })
        .catch((cause) => {
          if (!active) return
          console.error('[Carga contratual] Falha ao estimar o recálculo do saldo', cause)
          setPreview({ delta: null, valid: false, message: cause instanceof Error ? cause.message : 'Não foi possível estimar o recálculo.' })
        })
        .finally(() => { if (active) setPreviewLoading(false) })
    }, 200)
    return () => { active = false; window.clearTimeout(timer) }
  }, [context, input, today, validFrom])

  const save = async () => {
    if (!context?.systemEntryDate || !validFrom || validFrom < context.systemEntryDate) {
      setError('A data de início deve ser igual ou posterior à entrada da pessoa no sistema.')
      return
    }
    if (Object.values(input.weekdayMinutes).every((value) => value === 0)) {
      setError('Defina uma carga maior que zero em pelo menos um dia útil.')
      return
    }
    setSaving(true)
    setError(null)
    try {
      if (validFrom < today) {
        const estimate = await contractualWorkloadService.preview(input)
        if (!estimate.isValid || estimate.estimatedBalanceDeltaMinutes === null) {
          throw new Error(estimate.message ?? 'Não foi possível estimar o efeito no saldo.')
        }
        const message = 'O saldo será recalculado desde ' + shortDate(validFrom)
          + '. Diferença estimada no saldo: ' + formatSignedMinutes(estimate.estimatedBalanceDeltaMinutes) + '.'
        if (!window.confirm(message + '\n\nConfirma a carga contratual?')) return
      }
      await contractualWorkloadService.save(input)
      onSaved()
    } catch (cause) {
      console.error('[Carga contratual] Falha ao salvar', cause)
      setError(cause instanceof Error ? cause.message : 'Não foi possível salvar a carga contratual.')
    } finally {
      setSaving(false)
    }
  }
  const setCommonHours = (value: string) => {
    setSameHours(value)
    setWeekdayMinutes(emptySchedule(minutesFromHours(value)))
  }
  const setDayHours = (day: keyof WorkloadWeekdayMinutes, value: string) => {
    setWeekdayMinutes((current) => ({ ...current, [day]: minutesFromHours(value) }))
  }
  const historyRange = (from: string, to: string | null) => formatDatePtBr(from) + (to ? ' a ' + formatDatePtBr(to) : ' em diante')

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="contractual-workload-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <section className="max-h-[90vh] w-full max-w-3xl overflow-auto rounded-2xl ui-surface p-5 shadow-xl">
        <div className="flex items-start justify-between gap-4">
          <div><h2 id="contractual-workload-title" className="text-xl font-extrabold ui-heading">Carga contratual</h2><p className="mt-1 text-sm ui-text-muted">{person.name}{person.pending ? ' · aplicada no primeiro acesso' : ''}</p></div>
          <button type="button" aria-label="Fechar" onClick={onClose} className="ui-button-secondary px-3 py-1">Fechar</button>
        </div>
        {loading ? <p role="status" className="mt-5 text-sm ui-text-muted">Carregando carga contratual e histórico…</p> : <>
          {error && <p role="alert" className="ui-alert-danger mt-4 rounded-xl p-3 text-sm">{error}</p>}
          <div className="mt-5 grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <label className="text-sm font-semibold ui-text">Data de início
              <input aria-label="Data de início da carga contratual" type="date" min={context?.systemEntryDate ?? undefined} value={validFrom} onChange={(event) => setValidFrom(event.target.value)} className="mt-2 block w-full ui-field rounded-xl px-3 py-2.5" />
              <small className="mt-1 block ui-text-muted">Padrão: entrada no sistema ({context?.systemEntryDate ? shortDate(context.systemEntryDate) : '—'}).</small>
            </label>
            <div>
              <fieldset className="flex flex-wrap gap-4 text-sm"><legend className="mb-2 font-semibold ui-text">Carga por dia útil</legend>
                <label className="flex items-center gap-2"><input type="radio" name="contract-weekday-mode" checked={sameForWeekdays} onChange={() => setSameForWeekdays(true)} />Mesmo valor de segunda a sexta</label>
                <label className="flex items-center gap-2"><input type="radio" name="contract-weekday-mode" checked={!sameForWeekdays} onChange={() => setSameForWeekdays(false)} />Definir por dia da semana</label>
              </fieldset>
              {sameForWeekdays
                ? <label className="mt-3 block max-w-xs text-sm ui-text">Horas por dia útil<input aria-label="Horas por dia útil" type="number" min="0" max="24" step="0.25" value={sameHours} onChange={(event) => setCommonHours(event.target.value)} className="mt-1 w-full ui-field rounded-xl px-3 py-2" /></label>
                : <div className="mt-3 grid gap-2 sm:grid-cols-5">{days.map(([day, label]) => <label key={day} className="text-xs font-semibold ui-text-muted">{label}<input aria-label={label} type="number" min="0" max="24" step="0.25" value={hoursFromMinutes(weekdayMinutes[day])} onChange={(event) => setDayHours(day, event.target.value)} className="mt-1 w-full ui-field rounded-lg px-2 py-2 ui-text" /></label>)}</div>}
            </div>
          </div>
          {validFrom && validFrom < today && <div role={preview && !preview.valid ? 'alert' : 'status'} className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100">
            <p className="font-bold">O saldo será recalculado desde {shortDate(validFrom)}.</p>
            {previewLoading && <p className="mt-1">Estimando a diferença no saldo…</p>}
            {preview?.valid && preview.delta !== null && <p className="mt-1">Diferença estimada no saldo: {formatSignedMinutes(preview.delta)}.</p>}
            {preview && !preview.valid && <p className="mt-1">{preview.message ?? 'Não foi possível estimar o recálculo.'}</p>}
          </div>}
          <div className="mt-6 flex justify-end gap-2"><button type="button" onClick={onClose} disabled={saving} className="ui-button-secondary">Cancelar</button><button type="button" onClick={() => void save()} disabled={saving || previewLoading || (validFrom < today && (!preview?.valid || preview.delta === null))} className="ui-button-primary">{saving ? 'Salvando…' : 'Salvar carga contratual'}</button></div>
          <section className="mt-7 border-t ui-border pt-5" aria-label="Histórico de carga contratual"><h3 className="text-lg font-bold ui-heading">Histórico</h3>
            {context?.versions.length ? <ul className="mt-3 divide-y divide-[var(--color-border)]">{context.versions.map((version) => <li key={version.id} className="py-3"><p className="font-semibold ui-text">{historyRange(version.validFrom, version.validTo)}{version.supersededAt ? ' · substituída' : ''}</p><p className="mt-1 text-xs ui-text-muted">{days.map(([day, label]) => label.slice(0, 3) + ' ' + hoursFromMinutes(version.weekdayMinutes[day]) + 'h').join(' · ')}</p>{context.audit.filter((entry) => entry.effectiveFrom === version.validFrom).map((entry) => <p key={entry.id} className="mt-1 text-xs ui-text-muted">{entry.action === 'CORRECTED' ? 'Corrigida' : 'Registrada'} por {entry.actorName} em {new Date(entry.changedAt).toLocaleString('pt-BR')}{entry.annotation ? ' · ' + entry.annotation : ''}</p>)}</li>)}</ul> : <p className="mt-2 text-sm ui-text-muted">Nenhuma carga contratual registrada. Fora das exceções, vale a carga do cargo.</p>}
          </section>
          <p className="mt-3 text-xs ui-text-muted">Prioridade no cálculo: exceção individual vigente, carga contratual e carga do cargo. Fins de semana e feriados têm carga zero.</p>
        </>}
      </section>
    </div>
  )
}

