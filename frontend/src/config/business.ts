export const CORPORATE_TIME_ZONE = 'America/Sao_Paulo'
export const DEFAULT_HISTORY_PAGE_SIZE = 10
export const MAX_HISTORY_PAGE_SIZE = 50
export const MAX_PROJECT_CODE_LENGTH = 80
export const MAX_CLIENT_NAME_LENGTH = 120
export const MAX_ENTRY_MINUTES = 24 * 60
export const NOT_APPLICABLE_CODE = '—' as const

/** O Banco 1 não tem jornada global: a carga é sempre uma versão por colaborador. */
export const WORKLOAD_WEEKDAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday'] as const
export const WORKLOAD_DEFAULT_WEEKEND_MINUTES = { saturday: 0, sunday: 0 } as const
export const NO_WORKLOAD_MESSAGE = 'Carga horária ainda não definida pelo supervisor'

export const MAX_DETAILS_LENGTH = 1500
