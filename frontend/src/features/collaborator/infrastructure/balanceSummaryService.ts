import type { SupabaseClient } from '@supabase/supabase-js'
import { corporateDataError, getCorporateDataClient } from '../../corporate/corporateData'

export type BalanceAggregate = {
  hasWorkload: boolean
  firstEffectiveDate: string | null
  expectedMinutes: number
  workedMinutes: number
  regularMinutes: number
  extraMinutes: number
  missingMinutes: number
  balanceMinutes: number
  pendingDays: number
}

type BalanceRow = {
  has_workload: boolean
  first_effective_date: string | null
  expected_minutes: number
  worked_minutes: number
  regular_minutes: number
  extra_minutes: number
  missing_minutes: number
  balance_minutes: number
  pending_days: number
}

export function balanceMigrationError() {
  return new Error('A migration de saldo do Banco 1 ainda não foi aplicada neste ambiente.')
}

export function requireBalanceAggregate(aggregate: BalanceAggregate | null): BalanceAggregate {
  if (!aggregate) throw new Error('O banco não retornou o resumo de saldo do Banco 1.')
  return aggregate
}

function toAggregate(row: BalanceRow): BalanceAggregate {
  return {
    hasWorkload: Boolean(row.has_workload),
    firstEffectiveDate: row.first_effective_date,
    expectedMinutes: Number(row.expected_minutes ?? 0),
    workedMinutes: Number(row.worked_minutes ?? 0),
    regularMinutes: Number(row.regular_minutes ?? 0),
    extraMinutes: Number(row.extra_minutes ?? 0),
    missingMinutes: Number(row.missing_minutes ?? 0),
    balanceMinutes: Number(row.balance_minutes ?? 0),
    pendingDays: Number(row.pending_days ?? 0),
  }
}

export class SupabaseBalanceSummaryService {
  private readonly getClient: () => SupabaseClient | null

  constructor(getClient: () => SupabaseClient | null = getCorporateDataClient) {
    this.getClient = getClient
  }

  async get(collaboratorId: string, startDate: string, endDate: string) {
    const client = this.getClient()
    if (!client) throw new Error('Sessão corporativa indisponível. Entre novamente.')
    const { data, error } = await client.rpc('banco1_get_balance_summary', {
      p_profile_id: collaboratorId,
      p_start_date: startDate,
      p_end_date: endDate,
    })
    if (error) {
      if (error.code === 'PGRST202' || /banco1_get_balance_summary|function .* does not exist/i.test(error.message ?? '')) throw balanceMigrationError()
      throw corporateDataError(error, 'Não foi possível carregar o saldo acumulado.')
    }
    const row = Array.isArray(data) ? data[0] : data
    if (!row) throw new Error('O banco não retornou o resumo de saldo do Banco 1.')
    return toAggregate(row as BalanceRow)
  }
}

export class SupabaseBalanceStartService {
  private readonly getClient: () => SupabaseClient | null

  constructor(getClient: () => SupabaseClient | null = getCorporateDataClient) {
    this.getClient = getClient
  }

  async get(collaboratorId: string) {
    const client = this.getClient()
    if (!client) throw new Error('Sessão corporativa indisponível. Entre novamente.')
    const { data, error } = await client.rpc('banco1_get_balance_start', { p_profile_id: collaboratorId })
    if (error) {
      if (error.code === 'PGRST202' || /banco1_get_balance_start|function .* does not exist/i.test(error.message ?? '')) throw balanceMigrationError()
      throw corporateDataError(error, 'Não foi possível carregar o início do saldo.')
    }
    return typeof data === 'string' ? data : null
  }
}

export const balanceSummaryService = new SupabaseBalanceSummaryService()
export const balanceStartService = new SupabaseBalanceStartService()
