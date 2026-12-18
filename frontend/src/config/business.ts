export const CORPORATE_TIME_ZONE = 'America/Sao_Paulo'
export const DEFAULT_HISTORY_PAGE_SIZE = 10
export const MAX_HISTORY_PAGE_SIZE = 50
export const MAX_PROJECT_CODE_LENGTH = 80
export const MAX_CLIENT_NAME_LENGTH = 120
export const MAX_ENTRY_MINUTES = 24 * 60
export const NOT_APPLICABLE_CODE = '—' as const

export const JOB_TITLE_WORKLOAD_MINUTES = {
  default: 8 * 60,
  intern: 6 * 60,
  internFourHours: 4 * 60,
} as const

export function normalizeJobTitle(jobTitle: string | null | undefined) {
  return (jobTitle ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
}

function isInternTitle(normalized: string) {
  return /^(estagiario|estagiaria|estagio)(?: |$)/.test(normalized)
}

function isFourHourInternTitle(normalized: string) {
  return isInternTitle(normalized) && /\b4\s*(?:h|hora|horas)\b/.test(normalized)
}

export function getJobTitleWorkloadMinutes(jobTitle: string | null | undefined): number {
  const normalized = normalizeJobTitle(jobTitle)
  if (!normalized) return JOB_TITLE_WORKLOAD_MINUTES.default
  if (isFourHourInternTitle(normalized)) return JOB_TITLE_WORKLOAD_MINUTES.internFourHours
  if (isInternTitle(normalized)) return JOB_TITLE_WORKLOAD_MINUTES.intern
  return JOB_TITLE_WORKLOAD_MINUTES.default
}

export function getJobTitleLabel(jobTitle: string | null | undefined) {
  const cleanTitle = jobTitle?.trim() ?? ''
  const minutes = getJobTitleWorkloadMinutes(jobTitle)
  if (!cleanTitle) return 'Cargo não informado (8h)'
  if (minutes === JOB_TITLE_WORKLOAD_MINUTES.internFourHours) return 'Estagiário 4h (4h)'
  if (minutes === JOB_TITLE_WORKLOAD_MINUTES.intern) return 'Estagiário (6h)'
  return `${cleanTitle} (8h)`
}

/** O Banco 1 não tem jornada global: a carga é sempre uma versão por colaborador. */
export const WORKLOAD_WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as const
export const WORKLOAD_DEFAULT_WEEKEND_MINUTES = { saturday: 0, sunday: 0 } as const
export const NO_WORKLOAD_MESSAGE = 'Carga horária ainda não definida pelo supervisor'
export const NO_BALANCE_START_MESSAGE = 'Saldo começa no primeiro apontamento'

export const MAX_DETAILS_LENGTH = 1500
