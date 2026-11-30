export const CORPORATE_TIME_ZONE = 'America/Sao_Paulo'
export const DEFAULT_HISTORY_PAGE_SIZE = 10
export const MAX_HISTORY_PAGE_SIZE = 50
export const MAX_PROJECT_CODE_LENGTH = 80
export const MAX_CLIENT_NAME_LENGTH = 120
export const MAX_ENTRY_MINUTES = 24 * 60
export const NOT_APPLICABLE_CODE = '—' as const

/** Jornada padrão do Banco 1 enquanto não existe carga horária individual online. */
export const DEFAULT_WORK_SCHEDULE = {
  weekdayMinutes: 8 * 60 + 48,
  saturdayMinutes: 0,
  sundayMinutes: 0,
} as const

export const MAX_DETAILS_LENGTH = 1500
