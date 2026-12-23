import { MAX_DETAILS_LENGTH, MAX_ENTRY_MINUTES, MAX_PROJECT_CODE_LENGTH } from '../../../config/business'
import { isIsoDate } from '../../../shared/lib/date'
import { timeRangeToMinutes } from '../domain'
import type { CreateTimeEntryData } from '../types'

/** Validação e limpeza dos dados de um apontamento (mesmas regras no armazenamento local e no banco). */
export function normalizeCreateData(data: CreateTimeEntryData): CreateTimeEntryData {
  const contractorNumber = data.contractorNumber?.trim() ?? data.projectCode?.trim() ?? ''
  const details = data.details.trim()
  if (details.length > MAX_DETAILS_LENGTH) throw new Error(`O detalhamento deve ter no máximo ${MAX_DETAILS_LENGTH} caracteres.`)
  if (!isIsoDate(data.entryDate)) throw new Error('Informe uma data válida.')
  if (data.endDate && !isIsoDate(data.endDate)) throw new Error('Informe uma data final válida.')
  if (data.endDate && data.endDate < data.entryDate) throw new Error('A data final deve ser igual ou posterior à data inicial.')
  if (!contractorNumber || contractorNumber.length > MAX_PROJECT_CODE_LENGTH) throw new Error('Informe um número de projeto ou obra válido.')
  if (!data.activityId) throw new Error('Informe a atividade.')
  if ((data.funcaoContrato?.trim().length ?? 0) > 160) throw new Error('Função contratual inválida.')
  const startTime = data.startTime?.trim() || undefined
  const endTime = data.endTime?.trim() || undefined
  if (!startTime || !endTime) throw new Error('Informe a hora de início e a hora de fim.')
  if (timeRangeToMinutes(startTime, endTime) === null) throw new Error('Use o formato HH:MM entre 00:00 e 23:59 e informe o fim depois do início.')
  if (!Number.isInteger(data.durationMinutes) || data.durationMinutes <= 0 || data.durationMinutes > MAX_ENTRY_MINUTES) {
    throw new Error('Informe uma duração válida.')
  }
  return {
    ...data,
    contractorNumber,
    projectCode: contractorNumber,
    clientName: data.clientName?.trim() ?? '',
    disciplineCode: '—',
    documentTypeCode: '—',
    ldDocument: undefined,
    projectId: undefined,
    projectActivityId: undefined,
    funcaoContrato: data.funcaoContrato?.trim() || undefined,
    startTime,
    endTime,
    details,
  }
}

