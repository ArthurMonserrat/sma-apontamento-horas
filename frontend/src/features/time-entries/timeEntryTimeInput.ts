import { expandTimeEntryDates, timeRangeToMinutes } from './domain'

export type TimeEntryInputMode = 'RANGE' | 'HOURS_PER_DAY'

export const TIME_ENTRY_INPUT_MODE_KEY = 'sma:time-entry-input-mode:v1'

export function maskTimeInput(value: string) {
  const digits = value.replace(/\D/g, '').slice(0, 4)
  if (digits.length <= 2) return digits
  if (digits.length === 3) return `0${digits[0]}:${digits.slice(1)}`
  return `${digits.slice(0, 2)}:${digits.slice(2)}`
}

export function isValidTime24h(value: string) {
  const match = /^(\d{2}):([0-5]\d)$/.exec(value.trim())
  return Boolean(match && Number(match[1]) <= 23)
}

export function getActiveTimeEntryInputMode(formMode: 'CREATE' | 'EDIT' | 'DUPLICATE', preferredMode: TimeEntryInputMode, hasImportedRdo: boolean): TimeEntryInputMode {
  return formMode === 'CREATE' && !hasImportedRdo ? preferredMode : 'RANGE'
}

export type TimeEntryTimeCalculation =
  | { ok: true; startTime: string; endTime: string; durationMinutes: number }
  | { ok: false; field: 'startTime' | 'durationMinutes'; message: string }

export function calculateEndTimeFromDuration(startTime: string, durationText: string): TimeEntryTimeCalculation {
  const startMatch = /^(\d{2}):([0-5]\d)$/.exec(startTime.trim())
  if (!startMatch || Number(startMatch[1]) > 23) {
    return { ok: false, field: 'startTime', message: 'Informe uma hora de início válida.' }
  }

  const normalizedDuration = durationText.trim().replace(/\s*h$/i, '')
  const durationMatch = /^(\d{1,2})(?::([0-5]\d))?$/.exec(normalizedDuration)
  if (!durationMatch) {
    return { ok: false, field: 'durationMinutes', message: 'Informe as horas como 6 ou 06:00.' }
  }

  const hours = Number(durationMatch[1])
  const minutes = Number(durationMatch[2] ?? '0')
  const durationMinutes = hours * 60 + minutes
  if (durationMinutes <= 0) {
    return { ok: false, field: 'durationMinutes', message: 'A quantidade de horas deve ser maior que zero.' }
  }
  if (durationMinutes > 24 * 60) {
    return { ok: false, field: 'durationMinutes', message: 'A quantidade de horas não pode ultrapassar 24 horas.' }
  }

  const startMinutes = Number(startMatch[1]) * 60 + Number(startMatch[2])
  const endMinutes = startMinutes + durationMinutes
  if (endMinutes > 23 * 60 + 59) {
    return { ok: false, field: 'durationMinutes', message: 'O horário de fim deve ficar no mesmo dia, até 23:59. Reduza as horas ou altere o início.' }
  }

  const endTime = `${String(Math.floor(endMinutes / 60)).padStart(2, '0')}:${String(endMinutes % 60).padStart(2, '0')}`
  return { ok: true, startTime, endTime, durationMinutes }
}

export function formatDurationInput(durationMinutes: number) {
  const hours = Math.floor(durationMinutes / 60)
  const minutes = durationMinutes % 60
  return minutes === 0 ? String(hours) : `${hours}:${String(minutes).padStart(2, '0')}`
}

export function readPreferredTimeEntryInputMode(): TimeEntryInputMode {
  try {
    return window.localStorage.getItem(TIME_ENTRY_INPUT_MODE_KEY) === 'HOURS_PER_DAY' ? 'HOURS_PER_DAY' : 'RANGE'
  } catch {
    return 'RANGE'
  }
}

export function rememberTimeEntryInputMode(mode: TimeEntryInputMode) {
  try {
    window.localStorage.setItem(TIME_ENTRY_INPUT_MODE_KEY, mode)
  } catch {
    // Private browsing or storage restrictions should not block the form.
  }
}

export type TimeEntryPeriodPreviewItem = {
  date: string
  startTime: string
  endTime: string
  durationMinutes: number | null
}

export type TimeEntryPeriodPreview = {
  items: TimeEntryPeriodPreviewItem[]
  totalDurationMinutes: number | null
}

export function formatCompactDuration(totalMinutes: number) {
  if (totalMinutes === 0) return '0h'
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  if (hours > 0 && minutes > 0) return `${hours}h${String(minutes).padStart(2, '0')}`
  if (hours > 0) return `${hours}h`
  return `${minutes}min`
}

export function buildTimeEntryPeriodPreview(input: {
  startDate: string
  endDate: string
  weekdaysOnly: boolean
  mode: TimeEntryInputMode
  startTime: string
  endTime: string
  hoursPerDay: string
}): TimeEntryPeriodPreview {
  const dates = expandTimeEntryDates(input.startDate, input.endDate, input.weekdaysOnly)
  const duration = input.mode === 'HOURS_PER_DAY'
    ? calculateEndTimeFromDuration(input.startTime, input.hoursPerDay)
    : null
  const durationMinutes = input.mode === 'HOURS_PER_DAY'
    ? duration?.ok ? duration.durationMinutes : null
    : timeRangeToMinutes(input.startTime, input.endTime)
  const startTime = input.mode === 'HOURS_PER_DAY'
    ? duration?.ok ? duration.startTime : ''
    : isValidTime24h(input.startTime) ? input.startTime : ''
  const endTime = input.mode === 'HOURS_PER_DAY'
    ? duration?.ok ? duration.endTime : ''
    : isValidTime24h(input.endTime) ? input.endTime : ''

  return {
    items: dates.map((date) => ({ date, startTime, endTime, durationMinutes })),
    totalDurationMinutes: durationMinutes === null ? null : durationMinutes * dates.length,
  }
}
