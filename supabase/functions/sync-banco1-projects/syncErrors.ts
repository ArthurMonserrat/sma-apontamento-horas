export function sourceHttpError(status: number): string {
  if (status === 401) return 'A fonte REST recusou a credencial (HTTP 401). Confira a autorização da fonte.'
  if (status === 403) return 'A fonte REST negou acesso à credencial (HTTP 403). Confira as permissões da fonte.'
  if (status === 404) return 'A fonte REST respondeu HTTP 404. Confira a URL e o recurso configurados.'
  if (status === 429) return 'A fonte REST limitou as requisições (HTTP 429).'
  if (status >= 500) return `A fonte REST apresentou falha no servidor (HTTP ${status}).`
  return `A fonte REST respondeu HTTP ${status}.`
}

export function safeFetchError(error: unknown, target: 'fonte' | 'banco'): string {
  const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : ''
  if (name === 'TimeoutError' || name === 'AbortError') {
    return 'tempo limite de 15 segundos excedido'
  }
  return target === 'fonte'
    ? 'falha de rede, DNS ou TLS ao consultar a fonte REST'
    : 'falha de rede ao acessar o Supabase'
}
