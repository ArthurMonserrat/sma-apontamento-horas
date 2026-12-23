import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { formatDatePtBr, getCorporateToday } from '../../shared/lib/date'
import { FieldError, fieldClassName, TimeEntryFields } from './TimeEntryFields'
import { useTimeEntryForm } from './useTimeEntryForm'
import { CreateRdoButton } from '../rdo/CreateRdoButton'
import { parseRdo, type ParsedRdoDay } from '../rdo/rdoParser'
import { useSession } from '../session/useSession'
import { isCorporateSession } from '../session/sessionActor'
import { MAX_DETAILS_LENGTH } from '../../config/business'
import { timeRangeToMinutes } from './domain'
import { formatTime24h } from '../../shared/lib/time'
import { TimeInput24h } from './TimeInput24h'
import {
  buildTimeEntryPeriodPreview,
  calculateEndTimeFromDuration,
  formatCompactDuration,
  formatDurationInput,
  getActiveTimeEntryInputMode,
  readPreferredTimeEntryInputMode,
  rememberTimeEntryInputMode,
  type TimeEntryInputMode,
} from './timeEntryTimeInput'

function formatPeriodPreviewDate(value: string) {
  const [, , month, day] = value.match(/^(\d{4})-(\d{2})-(\d{2})$/) ?? []
  return day && month ? `${day}/${month}` : value
}

export function TimeEntryForm({ entryId }: { entryId?: string }) {
  const [searchParams] = useSearchParams()
  const formRef = useRef<HTMLFormElement>(null)
  const { profile, session } = useSession()
  const corporateSession = isCorporateSession(session)
  const [rdoDays, setRdoDays] = useState<ParsedRdoDay[]>([])
  const [rdoStatus, setRdoStatus] = useState<'idle' | 'reading' | 'success' | 'error'>('idle')
  const [rdoMessage, setRdoMessage] = useState<string | null>(null)
  const controller = useTimeEntryForm({
    initialDate: searchParams.get('date') ?? getCorporateToday(),
    entryId,
    duplicateId: entryId ? undefined : searchParams.get('duplicate') ?? undefined,
  })
  const [preferredTimeInputMode, setPreferredTimeInputMode] = useState<TimeEntryInputMode>(readPreferredTimeEntryInputMode)
  const timeInputMode = getActiveTimeEntryInputMode(controller.mode, preferredTimeInputMode, rdoDays.length > 0)
  const durationCalculation = timeInputMode === 'HOURS_PER_DAY'
    ? calculateEndTimeFromDuration(controller.values.startTime, controller.values.hoursPerDay)
    : null
  const showPeriodPreview = controller.mode === 'CREATE' && controller.values.startDate !== controller.values.endDate
  const periodPreview = buildTimeEntryPeriodPreview({
    startDate: controller.values.startDate,
    endDate: controller.values.endDate,
    weekdaysOnly: controller.values.weekdaysOnly,
    mode: timeInputMode,
    startTime: controller.values.startTime,
    endTime: controller.values.endTime,
    hoursPerDay: controller.values.hoursPerDay,
  })
  const previewItems = rdoDays.length > 0
    ? rdoDays.map((day) => ({ date: day.data, startTime: controller.values.startTime, endTime: controller.values.endTime, durationMinutes: day.horas * 60 + day.minutos }))
    : periodPreview.items
  const previewTotalMinutes = rdoDays.length > 0
    ? rdoDays.reduce((total, day) => total + day.horas * 60 + day.minutos, 0)
    : periodPreview.totalDurationMinutes

  useEffect(() => {
    if (Object.keys(controller.errors).length === 0 && !controller.editReasonError) return
    requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
  }, [controller.editReasonError, controller.errors])

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const startAnotherActivity = (event.nativeEvent as SubmitEvent).submitter?.getAttribute('data-save-action') === 'another'
    const timeOverride = timeInputMode === 'HOURS_PER_DAY' && durationCalculation
      ? {
          startTime: controller.values.startTime,
          endTime: durationCalculation.ok ? durationCalculation.endTime : '',
          durationMinutes: durationCalculation.ok ? durationCalculation.durationMinutes : 0,
          error: durationCalculation.ok ? undefined : { field: durationCalculation.field, message: durationCalculation.message },
        }
      : undefined
    const saved = await controller.submit(rdoDays, timeOverride, startAnotherActivity)
    if (saved) {
      setRdoDays([])
      setRdoMessage(null)
      setRdoStatus('idle')
      if (startAnotherActivity) window.requestAnimationFrame(() => document.getElementById('activity')?.focus())
    }
  }

  const handleRdoImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setRdoStatus('reading')
    setRdoMessage('Lendo PDF localmente…')
    try {
      const parsed = await parseRdo(file, { collaboratorName: profile?.name ?? session?.name })
      if (parsed.aviso) {
        setRdoDays([])
        setRdoStatus('error')
        setRdoMessage(parsed.aviso)
        return
      }
      if (parsed.dias.length === 0) {
        setRdoDays([])
        setRdoStatus('error')
        setRdoMessage('Não foi possível encontrar dias com horas no RDO informado.')
        return
      }
      const orderedDays = [...parsed.dias].sort((left, right) => left.data.localeCompare(right.data))
      const firstDay = orderedDays[0]
      const lastDay = orderedDays.at(-1) ?? firstDay
      setRdoDays(orderedDays)
      controller.setField('startDate', firstDay.data)
      controller.setField('endDate', lastDay.data)
      controller.setField('weekdaysOnly', false)
      controller.setField('hours', String(firstDay.horas))
      controller.setField('minutes', String(firstDay.minutos))
      controller.setField('hoursPerDay', formatDurationInput(firstDay.horas * 60 + firstDay.minutos))
      controller.setField('details', firstDay.detalhamento)
      if (parsed.numeroObra) controller.setField('contractorNumber', parsed.numeroObra)
      setRdoStatus('success')
      setRdoMessage(`${orderedDays.length} dia(s) lido(s). Revise a atividade e os dados antes de salvar.`)
    } catch (error) {
      setRdoStatus('error')
      setRdoMessage(error instanceof Error ? error.message : 'Não foi possível ler o PDF informado.')
    }
  }

  if (controller.isLoading) return <p aria-live="polite" className="text-sm font-semibold ui-text-muted">Carregando apontamento…</p>

  const submitLabel = controller.mode === 'EDIT' ? 'Salvar alterações' : controller.mode === 'DUPLICATE' ? 'Salvar duplicação' : 'Salvar apontamento'

  function changeTimeInputMode(nextMode: TimeEntryInputMode) {
    if (nextMode === 'HOURS_PER_DAY') {
      const currentDuration = timeRangeToMinutes(controller.values.startTime, controller.values.endTime)
      if (currentDuration !== null) controller.setField('hoursPerDay', formatDurationInput(currentDuration))
    } else {
      const calculated = calculateEndTimeFromDuration(controller.values.startTime, controller.values.hoursPerDay)
      if (calculated.ok) controller.setField('endTime', calculated.endTime)
    }
    setPreferredTimeInputMode(nextMode)
    rememberTimeEntryInputMode(nextMode)
  }

  return (
    <form ref={formRef} onSubmit={handleSubmit} noValidate className="space-y-6">
      {controller.successMessage && (
        <div role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-sm text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100">
          <p className="font-bold">{controller.successMessage}</p>
          <Link className="mt-2 inline-block font-bold underline" to={`/colaborador?date=${controller.values.startDate}`}>Ver resumo atualizado do período</Link>
        </div>
      )}
      {controller.submitError && <p role="alert" className="ui-alert-danger rounded-xl p-4 text-sm font-semibold">{controller.submitError}</p>}

      {controller.mode === 'CREATE' && (
        <section className="flex flex-col gap-3 rounded-xl border ui-border ui-surface-subtle p-4 sm:flex-row sm:items-center sm:justify-between" aria-labelledby="reuse-last-entry-title">
          <div>
            <h2 id="reuse-last-entry-title" className="font-bold ui-heading">Apontamento recorrente</h2>
            <p className="mt-1 text-sm ui-text-muted">Dados de identificação serão preenchidos; data e detalhamento permanecem para revisão.</p>
          </div>
          <button type="button" onClick={() => void controller.reuseLastEntry()} disabled={controller.isReusingLastEntry} className="shrink-0 rounded-xl border ui-border px-4 py-2.5 text-sm font-bold ui-text hover:bg-[var(--color-surface)] disabled:cursor-not-allowed disabled:opacity-60">
            {controller.isReusingLastEntry ? 'Carregando…' : 'Usar último apontamento'}
          </button>
          {controller.reuseLastEntryMessage && <p role="status" className="text-sm font-semibold ui-text-muted sm:col-span-2">{controller.reuseLastEntryMessage}</p>}
        </section>
      )}

      <TimeEntryFields values={controller.values} errors={controller.errors} maxDate={getCorporateToday()} allowBatchMode={controller.mode === 'CREATE'} dateFieldsLocked={rdoDays.length > 0} projectCatalog={controller.projectCatalog} projectCodes={controller.projectCodes} projectLoadError={controller.projectLoadError} activityCatalog={controller.activityCatalog} activityDepartmentDefined={controller.activityDepartmentDefined} activityDepartmentName={controller.activityDepartmentName} activityLoadError={controller.activityLoadError} corporateSession={corporateSession} onChange={controller.setField} />

      {controller.mode === 'CREATE' && (
        <section className="rounded-2xl border ui-border ui-surface-subtle p-4" aria-labelledby="rdo-import-title">
          <label id="rdo-import-title" htmlFor="rdo-upload" className="text-sm font-bold ui-text">Importar arquivo RDO para preenchimento automático</label>
          <input id="rdo-upload" name="rdoUpload" type="file" accept=".pdf,application/pdf" onChange={(event) => void handleRdoImport(event)} disabled={rdoStatus === 'reading'} className={`${fieldClassName} ui-file-input disabled:opacity-60`} />
          <p className="mt-2 text-xs ui-text-subtle">O PDF é lido apenas neste navegador para preencher os campos. O arquivo não é salvo nem enviado.</p>
          {rdoMessage && <p className={`mt-2 text-sm font-semibold ${rdoStatus === 'error' ? 'ui-text-danger' : 'ui-accent'}`} role={rdoStatus === 'error' ? 'alert' : 'status'}>{rdoMessage}</p>}
          {rdoDays.length > 0 && (
            <ul className="mt-3 grid gap-2 sm:grid-cols-2" aria-label="Dias importados do RDO">
              {rdoDays.map((day) => <li key={day.data} className="rounded-lg border ui-border ui-surface px-3 py-2 text-sm"><strong>{formatDatePtBr(day.data)}</strong><span className="ml-2 ui-text-muted">{String(day.horas).padStart(2, '0')}:{String(day.minutos).padStart(2, '0')}</span><p className="mt-1 ui-text-muted">{day.detalhamento}</p></li>)}
            </ul>
          )}
        </section>
      )}

      {controller.mode === 'CREATE' && rdoDays.length === 0 && (
        <fieldset className="rounded-xl border ui-border p-4" aria-label="Forma de informar o tempo">
          <legend className="px-1 text-sm font-bold ui-text">Como deseja informar o tempo?</legend>
          <div className="flex flex-wrap gap-x-6 gap-y-2">
            <label className="inline-flex items-center gap-2 text-sm font-semibold ui-text">
              <input type="radio" name="time-input-mode" value="RANGE" checked={timeInputMode === 'RANGE'} onChange={() => changeTimeInputMode('RANGE')} />
              Início e fim
            </label>
            <label className="inline-flex items-center gap-2 text-sm font-semibold ui-text">
              <input type="radio" name="time-input-mode" value="HOURS_PER_DAY" checked={timeInputMode === 'HOURS_PER_DAY'} onChange={() => changeTimeInputMode('HOURS_PER_DAY')} />
              Horas por dia
            </label>
          </div>
        </fieldset>
      )}

      <div>
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label htmlFor="start-time" className="text-sm font-bold ui-text">Hora de início</label>
            <TimeInput24h id="start-time" name="startTime" label="Hora de início" required value={controller.values.startTime} onChange={(value) => controller.setField('startTime', value)} className={fieldClassName} invalid={Boolean(controller.errors.startTime)} describedBy={controller.errors.startTime ? 'start-time-error' : undefined} />
          </div>
          {timeInputMode === 'RANGE' ? (
            <div>
              <label htmlFor="end-time" className="text-sm font-bold ui-text">Hora de fim</label>
              <TimeInput24h id="end-time" name="endTime" label="Hora de fim" required value={controller.values.endTime} onChange={(value) => controller.setField('endTime', value)} className={fieldClassName} invalid={Boolean(controller.errors.startTime)} describedBy={controller.errors.startTime ? 'start-time-error' : undefined} />
            </div>
          ) : (
            <div>
              <label htmlFor="hours-per-day" className="text-sm font-bold ui-text">Horas por dia</label>
              <input id="hours-per-day" name="hoursPerDay" type="text" inputMode="numeric" required value={controller.values.hoursPerDay} onChange={(event) => controller.setField('hoursPerDay', event.target.value)} className={fieldClassName} placeholder="6 ou 06:00" aria-invalid={Boolean(controller.errors.durationMinutes)} aria-describedby="hours-per-day-help" />
              <p id="hours-per-day-help" className={`mt-1.5 text-xs ${controller.errors.durationMinutes ? 'ui-text-danger' : 'ui-text-subtle'}`} aria-live="polite">
                {controller.errors.durationMinutes ?? (durationCalculation?.ok
                  ? `Termina às ${durationCalculation.endTime}`
                  : controller.values.startTime && controller.values.hoursPerDay.trim()
                    ? durationCalculation?.message
                    : 'Informe as horas como 6 ou 06:00. O fim precisa ficar no mesmo dia, até 23:59.')}
              </p>
            </div>
          )}
        </div>
        <p className="mt-2 text-xs ui-text-subtle">{timeInputMode === 'HOURS_PER_DAY' ? 'No período, o mesmo horário de início e a mesma duração serão usados em cada dia gerado.' : 'Esses horários definem a quantidade de horas apontada em cada dia.'}</p>
        <FieldError id="start-time-error" message={controller.errors.startTime} />
      </div>

      <div>
        <label htmlFor="details" className="text-sm font-bold ui-text">Detalhamento das atividades</label>
        <textarea id="details" name="details" rows={5} maxLength={MAX_DETAILS_LENGTH} value={controller.values.details} onChange={(event) => controller.setField('details', event.target.value)} className={fieldClassName} placeholder="Descreva objetivamente o trabalho realizado" aria-invalid={Boolean(controller.errors.details)} aria-describedby={controller.errors.details ? 'details-error' : 'details-help'} />
        <p id="details-help" className="mt-1.5 flex justify-between gap-3 text-xs ui-text-subtle"><span>Opcional. Não inclua senhas, dados pessoais ou informações sensíveis.</span><span aria-live="polite">{controller.values.details.length}/{MAX_DETAILS_LENGTH}</span></p>
        <FieldError id="details-error" message={controller.errors.details} />
      </div>

      <div>
        <label htmlFor="funcao-contrato" className="text-sm font-bold ui-text">Função do profissional de acordo com o contrato do cliente final</label>
        <input id="funcao-contrato" name="funcaoContrato" maxLength={160} value={controller.values.funcaoContrato} onChange={(event) => controller.setField('funcaoContrato', event.target.value)} className={fieldClassName} placeholder="Informe a função conforme o contrato" aria-invalid={Boolean(controller.errors.funcaoContrato)} aria-describedby={controller.errors.funcaoContrato ? 'funcao-contrato-error' : 'funcao-contrato-help'} />
        <p id="funcao-contrato-help" className="mt-1.5 text-xs ui-text-subtle">Opcional. Preencha a categoria conforme o contrato ou a orientação do gestor.</p>
        <FieldError id="funcao-contrato-error" message={controller.errors.funcaoContrato} />
      </div>

      {controller.mode === 'EDIT' && (
        <div>
          <label htmlFor="edit-reason" className="text-sm font-bold ui-text">Motivo da edição</label>
          <textarea id="edit-reason" name="editReason" rows={3} value={controller.values.editReason} onChange={(event) => controller.setField('editReason', event.target.value)} className={fieldClassName} aria-invalid={Boolean(controller.editReasonError)} aria-describedby={controller.editReasonError ? 'edit-reason-error' : undefined} />
          <FieldError id="edit-reason-error" message={controller.editReasonError} />
        </div>
      )}

      {showPeriodPreview && (
        <section aria-label="Prévia dos apontamentos do período" aria-live="polite" className="rounded-xl border ui-border ui-surface-subtle p-4">
          <h2 className="font-bold ui-heading">Serão criados {previewItems.length} apontamentos</h2>
          {previewItems.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm ui-text">
              {previewItems.map((item) => {
                const timeLabel = item.startTime && item.endTime
                  ? `${formatTime24h(item.startTime)}–${formatTime24h(item.endTime)}`
                  : rdoDays.length > 0 ? 'Horário não informado' : 'Horário pendente'
                const durationLabel = item.durationMinutes === null ? 'horas pendentes' : formatCompactDuration(item.durationMinutes)
                return <li key={item.date}>{formatPeriodPreviewDate(item.date)} · {timeLabel} ({durationLabel})</li>
              })}
            </ul>
          ) : <p className="mt-2 text-sm ui-text-muted">Nenhum apontamento será criado com os dias selecionados.</p>}
          <p className="mt-3 text-sm font-bold ui-text">
            {previewTotalMinutes === null ? 'Total: informe horários válidos.' : `Total ${formatCompactDuration(previewTotalMinutes)}`}
          </p>
        </section>
      )}

      <div className="flex flex-col-reverse gap-3 border-t ui-border pt-5 sm:flex-row sm:justify-end">
        <Link to="/colaborador/historico" className="rounded-xl border ui-border px-5 py-3 text-center text-sm font-bold ui-text hover:bg-[var(--color-surface-subtle)]">Voltar ao histórico</Link>
        {controller.mode === 'CREATE' && <button type="submit" data-save-action="another" disabled={controller.isSubmitting} className="rounded-xl border ui-border px-6 py-3 text-sm font-bold ui-text hover:bg-[var(--color-surface-subtle)] disabled:cursor-not-allowed disabled:opacity-60">
          Salvar e lançar outra atividade
        </button>}
        <button type="submit" data-save-action="finish" disabled={controller.isSubmitting} className="rounded-xl ui-button-primary px-6 py-3 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-60">
          {controller.isSubmitting ? 'Salvando…' : submitLabel}
        </button>
      </div>
      <CreateRdoButton values={controller.values} />
    </form>
  )
}
