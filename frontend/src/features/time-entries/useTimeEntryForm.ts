import { useCallback, useEffect, useState } from 'react'
import { demoActivities } from '../../demo/fixtures/demoData'
import { dayApprovalService } from '../approvals'
import { entryDateAvailabilityService } from '../approvals'
import { timeEntryService } from './infrastructure/timeEntryService'
import type { CreateTimeEntryData, TimeEntry, TimeEntryValidationErrors } from './types'
import { expandTimeEntryDates } from './domain'
import { getCorporateToday, isIsoDate } from '../../shared/lib/date'
import { useSession } from '../session/useSession'
import { isCorporateSession } from '../session/sessionActor'
import { areValidDurationParts, hoursAndMinutesToMinutes, timeRangeToMinutes, validateTimeEntry } from './domain'
import { offlineQueueService } from '../offline/infrastructure/offlineQueueService'
import type { ParsedRdoDay } from '../rdo/rdoParser'
import { getCorporateDataClient } from '../corporate/corporateData'
import { listProjectCatalog, type ProjectCatalogItem } from './infrastructure/projectCatalog'
import { listMyActivityCatalog, type ActivityCatalogItem } from './infrastructure/activityCatalog'
import { formatDurationInput } from './timeEntryTimeInput'

export type TimeEntryFormValues = {
  startDate: string
  endDate: string
  weekdaysOnly: boolean
  contractorNumber: string
  funcaoContrato: string
  activityId: string
  startTime: string
  endTime: string
  hours: string
  minutes: string
  hoursPerDay: string
  details: string
  editReason: string
}

type TimeEntryTimeOverride = {
  startTime: string
  endTime: string
  durationMinutes: number
  error?: { field: 'startTime' | 'durationMinutes'; message: string }
}

const emptyValues = (entryDate: string): TimeEntryFormValues => ({
  startDate: entryDate,
  endDate: entryDate,
  weekdaysOnly: true,
  contractorNumber: '',
  activityId: '',
  startTime: '',
  endTime: '',
  hours: '8',
  minutes: '0',
  hoursPerDay: '8',
  details: '',
  funcaoContrato: '',
  editReason: '',
})

export function valuesForAnotherActivity(current: TimeEntryFormValues): TimeEntryFormValues {
  return {
    ...emptyValues(current.startDate),
    endDate: current.endDate || current.startDate,
    weekdaysOnly: current.weekdaysOnly,
    contractorNumber: current.contractorNumber,
    funcaoContrato: current.funcaoContrato,
    hours: '',
    minutes: '',
    hoursPerDay: '',
  }
}

function valuesFromEntry(entry: TimeEntry): TimeEntryFormValues {
  return {
    startDate: entry.entryDate,
    endDate: entry.entryDate,
    weekdaysOnly: true,
    contractorNumber: entry.contractorNumber ?? '',
    funcaoContrato: entry.funcaoContrato ?? '',
    activityId: entry.activityId,
    startTime: entry.startTime ?? '',
    endTime: entry.endTime ?? '',
    hours: String(Math.floor(entry.durationMinutes / 60)),
    minutes: String(entry.durationMinutes % 60),
    hoursPerDay: formatDurationInput(entry.durationMinutes),
    details: entry.details,
    editReason: '',
  }
}

type FormMode = 'CREATE' | 'EDIT' | 'DUPLICATE'

export function useTimeEntryForm({ initialDate, entryId, duplicateId }: { initialDate: string; entryId?: string; duplicateId?: string }) {
  const { profile, session } = useSession()
  const corporate = isCorporateSession(session)
  const collaboratorId = corporate ? session?.id ?? null : profile?.id ?? null
  const mode: FormMode = entryId ? 'EDIT' : duplicateId ? 'DUPLICATE' : 'CREATE'
  const sourceId = entryId ?? duplicateId
  const [source, setSource] = useState<TimeEntry | null>(null)
  const [values, setValues] = useState<TimeEntryFormValues>(() => emptyValues(initialDate))
  const [errors, setErrors] = useState<TimeEntryValidationErrors>({})
  const [editReasonError, setEditReasonError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(Boolean(sourceId))
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [successMessage, setSuccessMessage] = useState<string | null>(null)
  const [isReusingLastEntry, setIsReusingLastEntry] = useState(false)
  const [reuseLastEntryMessage, setReuseLastEntryMessage] = useState<string | null>(null)
  const [projectCatalog, setProjectCatalog] = useState<ProjectCatalogItem[] | undefined>()
  const [projectLoadError, setProjectLoadError] = useState<string | null>(null)
  const [activityCatalog, setActivityCatalog] = useState<ActivityCatalogItem[] | undefined>()
  const [activityDepartmentDefined, setActivityDepartmentDefined] = useState(true)
  const [activityDepartmentName, setActivityDepartmentName] = useState<string | null>(null)
  const [activityLoadError, setActivityLoadError] = useState<string | null>(null)

  useEffect(() => {
    if (!collaboratorId) return
    const client = getCorporateDataClient()
    if (!client) return
    let active = true
    setProjectCatalog([])
    setActivityCatalog([])
    listProjectCatalog(client).then((projects) => {
      if (active) { setProjectCatalog(projects); setProjectLoadError(null) }
    }).catch(() => {
      if (active) setProjectLoadError('Não foi possível carregar os projetos. Tente novamente.')
    })
    listMyActivityCatalog(client).then((catalog) => {
      if (!active) return
      setActivityCatalog(catalog.items)
      setActivityDepartmentDefined(catalog.departmentDefined)
      setActivityDepartmentName(catalog.departmentName)
      setActivityLoadError(null)
    }).catch(() => {
      if (active) setActivityLoadError('Não foi possível carregar a lista. Você ainda pode informar a atividade manualmente.')
    })
    return () => { active = false }
  }, [collaboratorId])

  const projectCodes = projectCatalog?.map((project) => project.code)

  useEffect(() => {
    if (!collaboratorId || !sourceId) return
    let active = true
    setIsLoading(true)
    timeEntryService.getById(collaboratorId, sourceId)
      .then((entry) => {
        if (!active) return
        if (!entry) {
          setSubmitError('O apontamento solicitado não foi encontrado.')
          return
        }
        setSource(entry)
        setValues(valuesFromEntry(entry))
      })
      .catch(() => active && setSubmitError('Não foi possível carregar o apontamento.'))
      .finally(() => active && setIsLoading(false))
    return () => { active = false }
  }, [collaboratorId, sourceId])

  const setField = useCallback(<Key extends keyof TimeEntryFormValues>(field: Key, value: TimeEntryFormValues[Key]) => {
    setValues((current) => {
      if (field !== 'startDate' || typeof value !== 'string') return { ...current, [field]: value }
      const shouldResetEndDate = !current.endDate || current.endDate < value || current.endDate === current.startDate
      return { ...current, startDate: value, endDate: shouldResetEndDate ? value : current.endDate }
    })
    if (field === 'editReason') setEditReasonError(null)
    else setErrors((current) => ({ ...current, [field]: undefined }))
  }, [])

  const reuseLastEntry = async () => {
    if (!collaboratorId || isReusingLastEntry || mode !== 'CREATE') return false
    setIsReusingLastEntry(true)
    setReuseLastEntryMessage(null)
    try {
      const { items } = await timeEntryService.list({
        collaboratorId,
        startDate: '1900-01-01',
        endDate: getCorporateToday(),
        pageSize: 1,
        filters: { status: 'ACTIVE' },
      })
      const lastEntry = items[0]
      if (!lastEntry) {
        setReuseLastEntryMessage('Ainda não há um apontamento anterior para reutilizar.')
        return false
      }
      setValues((current) => ({
        ...current,
        contractorNumber: lastEntry.contractorNumber ?? lastEntry.projectCode ?? '',
        activityId: lastEntry.activityId,
        funcaoContrato: lastEntry.funcaoContrato ?? '',
        startTime: lastEntry.startTime ?? '',
        endTime: lastEntry.endTime ?? '',
        hours: String(Math.floor(lastEntry.durationMinutes / 60)),
        minutes: String(lastEntry.durationMinutes % 60),
        hoursPerDay: formatDurationInput(lastEntry.durationMinutes),
      }))
      setErrors({})
      setReuseLastEntryMessage('Dados do último apontamento aplicados. Data e detalhamento foram mantidos para revisão.')
      return true
    } catch {
      setReuseLastEntryMessage('Não foi possível carregar o último apontamento. Tente novamente.')
      return false
    } finally {
      setIsReusingLastEntry(false)
    }
  }

  const submit = async (importedRdoDays: ParsedRdoDay[] = [], timeOverride?: TimeEntryTimeOverride, startAnotherActivity = false) => {
    if (!collaboratorId || isSubmitting) return false
    setSubmitError(null)
    setSuccessMessage(null)
    const hasImportedRdo = mode === 'CREATE' && importedRdoDays.length > 0
    const firstImportedRdoDay = importedRdoDays[0]
    const durationHours = Number(values.hours || 0)
    const durationRemainderMinutes = Number(values.minutes || 0)
    const startTime = timeOverride?.startTime ?? values.startTime
    const endTime = timeOverride?.endTime ?? values.endTime
    const rangeDurationMinutes = timeOverride ? timeOverride.durationMinutes : timeRangeToMinutes(startTime, endTime)
    const projectNumber = values.contractorNumber.trim() || firstImportedRdoDay?.numeroObra?.trim() || ''
    if (projectCodes && (projectLoadError || !projectCodes.includes(projectNumber))) {
      setSubmitError(projectLoadError ?? 'Selecione um projeto disponível no catálogo sincronizado.')
      return false
    }
    const effectiveEntryDate = firstImportedRdoDay?.data ?? values.startDate
    const effectiveEndDate = hasImportedRdo ? effectiveEntryDate : mode === 'CREATE' ? values.endDate : values.startDate
    const effectiveWeekdaysOnly = hasImportedRdo ? false : mode === 'CREATE' ? values.weekdaysOnly : true
    const periodDates = hasImportedRdo
      ? importedRdoDays.map((day) => day.data)
      : mode === 'CREATE'
      ? expandTimeEntryDates(values.startDate, effectiveEndDate, effectiveWeekdaysOnly)
      : [values.startDate]
    const data: CreateTimeEntryData = {
      entryDate: effectiveEntryDate,
      endDate: effectiveEndDate,
      weekdaysOnly: effectiveWeekdaysOnly,
      contractorNumber: projectNumber,
      funcaoContrato: values.funcaoContrato,
      startTime,
      endTime,
      activityId: values.activityId,
      durationMinutes: rangeDurationMinutes ?? (hasImportedRdo && firstImportedRdoDay
        ? hoursAndMinutesToMinutes(firstImportedRdoDay.horas, firstImportedRdoDay.minutos)
        : hoursAndMinutesToMinutes(durationHours, durationRemainderMinutes)),
      details: hasImportedRdo && firstImportedRdoDay ? firstImportedRdoDay.detalhamento : values.details,
    }
    let canMutateDate = true
    let dateBlock = { blocked: false } as Awaited<ReturnType<typeof entryDateAvailabilityService.getBlock>>
    if (isIsoDate(data.entryDate)) {
      try {
        const datesToCheck = periodDates.length > 0 ? periodDates : [data.entryDate]
        const [mutationAllowed, dateBlocks] = await Promise.all([
          corporate
            ? Promise.resolve(true)
            : mode === 'CREATE' && periodDates.length > 0
              ? dayApprovalService.canMutateRange(collaboratorId, periodDates)
              : dayApprovalService.canMutate(collaboratorId, data.entryDate),
          corporate
            ? Promise.resolve(datesToCheck.map(() => ({ blocked: false } as Awaited<ReturnType<typeof entryDateAvailabilityService.getBlock>>)))
            : Promise.all(datesToCheck.map((date) => entryDateAvailabilityService.getBlock(collaboratorId, date))),
        ])
        canMutateDate = mutationAllowed
        dateBlock = dateBlocks.find((block) => block.blocked) ?? { blocked: false }
      } catch {
        setSubmitError('Não foi possível verificar os eventos desta data. Tente novamente.')
        return false
      }
    }
    const validationActivities = corporate
      ? [{ id: data.activityId, name: data.activityId, active: true }]
      : demoActivities
    const validationErrors = validateTimeEntry(data, validationActivities, { today: getCorporateToday(), canMutateDate })
    if (timeOverride?.error?.field === 'startTime') validationErrors.startTime = timeOverride.error.message
    if (timeOverride?.error?.field === 'durationMinutes') {
      validationErrors.durationMinutes = timeOverride.error.message
      if (startTime.trim()) delete validationErrors.startTime
    }
    if (dateBlock.blocked) validationErrors.entryDate = dateBlock.message
    if (periodDates.some((date) => date > getCorporateToday())) {
      validationErrors.entryDate = 'Não é permitido apontar horas em uma data futura.'
    }
    if (!hasImportedRdo && !timeOverride && !areValidDurationParts(durationHours, durationRemainderMinutes)) {
      validationErrors.durationMinutes = 'Informe horas inteiras entre 0 e 24 e minutos inteiros entre 0 e 59, com total máximo de 24 horas.'
    }
    if (mode === 'CREATE') {
      if (hasImportedRdo) {
        const invalidDay = importedRdoDays.find((day) => !isIsoDate(day.data) || day.data > getCorporateToday() || !day.detalhamento.trim() || !areValidDurationParts(day.horas, day.minutos))
        if (invalidDay) {
          setSubmitError('O RDO possui um ou mais dias com data, duração ou detalhamento inválido.')
          return false
        }
      } else if (!isIsoDate(values.endDate)) {
        validationErrors.entryDate = validationErrors.entryDate ?? 'Informe uma data final válida.'
      } else if (values.endDate < values.startDate) {
        validationErrors.entryDate = validationErrors.entryDate ?? 'A data final deve ser igual ou posterior à data inicial.'
      } else if (values.startDate !== values.endDate && periodDates.length === 0) {
        setSubmitError('O período selecionado não contém dias úteis para lançamento.')
        return false
      }
    }
    const reasonError = mode === 'EDIT' && !values.editReason.trim() ? 'Informe o motivo da edição.' : null
    setErrors(validationErrors)
    setEditReasonError(reasonError)
    if (Object.keys(validationErrors).length > 0 || reasonError) return false
    if ((mode === 'EDIT' || mode === 'DUPLICATE') && !source) {
      setSubmitError('O apontamento de origem não está disponível.')
      return false
    }

    setIsSubmitting(true)
    try {
      if (mode === 'EDIT' && source) {
        const updated = await timeEntryService.update(collaboratorId, source.id, source.version, data, values.editReason)
        setSource(updated)
        setValues(valuesFromEntry(updated))
        setSuccessMessage('Apontamento atualizado com sucesso.')
      } else if (mode === 'DUPLICATE' && source) {
        await timeEntryService.duplicate(collaboratorId, source.id, source.version, data)
        setSuccessMessage('Apontamento duplicado com sucesso.')
      } else {
        if (hasImportedRdo) {
          const importedEntries = importedRdoDays.map((day) => ({
            ...data,
            entryDate: day.data,
            endDate: day.data,
            weekdaysOnly: false,
            durationMinutes: hoursAndMinutesToMinutes(day.horas, day.minutos),
            details: day.detalhamento,
            contractorNumber: projectNumber || day.numeroObra,
          }))
          await Promise.all(importedEntries.map(async (entry) => {
            if (!corporate && typeof navigator !== 'undefined' && !navigator.onLine) {
              await offlineQueueService.enqueue({ id: crypto.randomUUID(), status: 'PENDING', collaboratorId, data: entry })
              return
            }
            await timeEntryService.create(collaboratorId, entry)
          }))
          setSuccessMessage(`${importedRdoDays.length} lançamentos do RDO salvos individualmente com sucesso.`)
        } else if (!corporate && typeof navigator !== 'undefined' && !navigator.onLine) {
          await offlineQueueService.enqueue({
            id: crypto.randomUUID(),
            status: 'PENDING',
            collaboratorId,
            data,
          })
          setSuccessMessage('Sem conexão. Apontamento salvo localmente e aguardando rede.')
        } else {
          await timeEntryService.create(collaboratorId, data)
          setSuccessMessage(periodDates.length > 1
            ? `${periodDates.length} lançamentos salvos com sucesso para o período selecionado.`
            : 'Apontamento salvo com sucesso.')
        }
      }
      setErrors({})
      setEditReasonError(null)
      if (mode !== 'EDIT') setValues(startAnotherActivity ? valuesForAnotherActivity(values) : emptyValues(data.entryDate))
      return true
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : 'Não foi possível salvar o apontamento localmente.')
      return false
    } finally {
      setIsSubmitting(false)
    }
  }

  return {
    mode,
    values,
    errors,
    editReasonError,
    isLoading,
    isSubmitting,
    isReusingLastEntry,
    submitError,
    successMessage,
    reuseLastEntryMessage,
    projectCatalog,
    projectCodes,
    projectLoadError,
    activityCatalog,
    activityDepartmentDefined,
    activityDepartmentName,
    activityLoadError,
    setField,
    reuseLastEntry,
    submit,
  }
}
