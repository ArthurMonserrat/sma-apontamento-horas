const INVALID_TIME_LABEL = 'Horário inválido'

/** Normaliza valores SQL time para HH:MM sem depender do locale do navegador. */
export function formatTime24h(value?: string | null): string {
  const normalized = value?.trim() ?? ''
  if (!normalized) return ''

  const match = /^(\d{1,2}):([0-5]\d)(?::[0-5]\d(?:\.\d+)?)?$/.exec(normalized)
  if (!match || Number(match[1]) > 23) return INVALID_TIME_LABEL

  return `${match[1].padStart(2, '0')}:${match[2]}`
}
