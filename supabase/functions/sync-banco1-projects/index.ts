import { normalizeExternalProjects } from './catalog.ts'
import { sourceHttpError, safeFetchError } from './syncErrors.ts'

const read = (name: string) => Deno.env.get(name)?.trim() || ''
const PAGE_SIZE = 1000
const REQUEST_TIMEOUT_MS = 15000

type SyncStats = { items_read: number; items_new: number; items_updated: number; items_not_seen: number }

class SyncFailure extends Error {
  constructor(message: string, readonly status = 502) {
    super(message)
  }
}

async function readResponse(response: Response, stage: string) {
  try {
    return await response.json()
  } catch {
    throw new SyncFailure(`${stage}: a resposta não é JSON válido.`)
  }
}

async function createRun(supabaseUrl: string, serviceKey: string) {
  let response: Response
  try {
    response = await fetch(`${supabaseUrl}/rest/v1/banco1_project_catalog_sync_runs?select=id,started_at`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
        prefer: 'return=representation',
      },
      body: JSON.stringify({ status: 'running' }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new SyncFailure(`Não foi possível iniciar o histórico: ${safeFetchError(error, 'banco')}.`, 503)
  }
  if (!response.ok) throw new SyncFailure(`Não foi possível iniciar o histórico (HTTP ${response.status}).`, 503)
  const rows = await readResponse(response, 'Histórico') as Array<{ id?: number; started_at?: string }>
  if (!Array.isArray(rows) || !rows[0]?.id) throw new SyncFailure('O banco não retornou o identificador do histórico.', 503)
  return rows[0]
}

async function finishRun(
  supabaseUrl: string,
  serviceKey: string,
  id: number,
  result: { status: 'success' | 'error'; stats?: SyncStats; itemsRead?: number; errorMessage?: string },
) {
  const body = {
    finished_at: new Date().toISOString(),
    status: result.status,
    items_read: result.itemsRead ?? result.stats?.items_read ?? 0,
    items_new: result.stats?.items_new ?? 0,
    items_updated: result.stats?.items_updated ?? 0,
    items_not_seen: result.stats?.items_not_seen ?? 0,
    error_message: result.errorMessage ?? null,
  }
  let response: Response
  try {
    response = await fetch(`${supabaseUrl}/rest/v1/banco1_project_catalog_sync_runs?id=eq.${id}`, {
      method: 'PATCH',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
        prefer: 'return=minimal',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  } catch (error) {
    throw new SyncFailure(`Não foi possível finalizar o histórico: ${safeFetchError(error, 'banco')}.`, 503)
  }
  if (!response.ok) throw new SyncFailure(`Não foi possível finalizar o histórico (HTTP ${response.status}).`, 503)
}

async function readSource(sourceUrl: string, sourceKey: string) {
  let url: URL
  try {
    url = new URL(sourceUrl)
  } catch {
    throw new SyncFailure('A URL configurada para a fonte REST é inválida.', 503)
  }
  if (url.protocol !== 'https:') throw new SyncFailure('A URL configurada para a fonte REST deve usar HTTPS.', 503)
  url.searchParams.set('select', 'pro_st_apelido,pro_st_descricao')
  const rows: unknown[] = []

  for (let offset = 0; offset < 100000; offset += PAGE_SIZE) {
    let response: Response
    try {
      response = await fetch(url, {
        headers: {
          apikey: sourceKey,
          authorization: `Bearer ${sourceKey}`,
          range: `${offset}-${offset + PAGE_SIZE - 1}`,
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      throw new SyncFailure(`Falha ao consultar a fonte REST: ${safeFetchError(error, 'fonte')}.`)
    }
    if (!response.ok) throw new SyncFailure(sourceHttpError(response.status))
    const page: unknown = await readResponse(response, 'Fonte REST')
    if (!Array.isArray(page)) throw new SyncFailure('A fonte REST retornou uma estrutura diferente de uma lista.')
    rows.push(...page)
    if (page.length < PAGE_SIZE) return rows
    if (offset + PAGE_SIZE >= 100000) throw new SyncFailure('O catálogo excede o limite de 100.000 registros.')
  }
  return rows
}

Deno.serve(async (request) => {
  const syncSecret = read('BANCO1_PROJECT_SYNC_SECRET')
  const supabaseUrl = read('SUPABASE_URL')
  const serviceKey = read('SUPABASE_SERVICE_ROLE_KEY')
  if (!supabaseUrl || !serviceKey) return new Response('Configuração do histórico indisponível.', { status: 503 })
  if (!syncSecret) return new Response('Configuração de autenticação indisponível.', { status: 503 })
  if (request.method !== 'POST' || request.headers.get('authorization') !== `Bearer ${syncSecret}`) {
    return new Response('Não autorizado.', { status: 401 })
  }

  let runId: number | null = null
  let itemsRead = 0
  let latestStats: SyncStats | undefined
  try {
    const run = await createRun(supabaseUrl, serviceKey)
    runId = run.id!
    const sourceUrl = read('BANCO1_PROJECT_SOURCE_URL')
    const sourceKey = read('BANCO1_PROJECT_SOURCE_KEY')
    if (!sourceUrl || !sourceKey) throw new SyncFailure('Configuração da fonte REST incompleta (BANCO1_PROJECT_SOURCE_URL/BANCO1_PROJECT_SOURCE_KEY).', 503)

    const rows = await readSource(sourceUrl, sourceKey)
    itemsRead = rows.length
    let projects: ReturnType<typeof normalizeExternalProjects>
    try {
      projects = normalizeExternalProjects(rows)
    } catch (error) {
      const message = error instanceof Error ? error.message : 'dados inválidos'
      throw new SyncFailure(`A fonte REST retornou dados inválidos: ${message}`)
    }
    if (projects.length === 0) throw new SyncFailure('A fonte REST não retornou projetos válidos.')

    let importResponse: Response
    try {
      importResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/banco1_sync_project_catalog_snapshot`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ p_codes: projects }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
    } catch (error) {
      throw new SyncFailure(`Falha ao gravar o catálogo no banco: ${safeFetchError(error, 'banco')}.`)
    }
    if (!importResponse.ok) throw new SyncFailure(`A RPC de importação recusou o catálogo (HTTP ${importResponse.status}).`)

    const stats = await readResponse(importResponse, 'RPC de importação') as SyncStats
    latestStats = stats
    if (!stats || !Number.isInteger(stats.items_new) || !Number.isInteger(stats.items_updated) || !Number.isInteger(stats.items_not_seen)) {
      throw new SyncFailure('A RPC de importação retornou contagens inválidas.')
    }
    stats.items_read = projects.length
    await finishRun(supabaseUrl, serviceKey, runId, { status: 'success', stats, itemsRead })
    return Response.json({ run_id: runId, ...stats, source_rows_read: itemsRead })
  } catch (error) {
    const failure = error instanceof SyncFailure ? error : new SyncFailure('Falha interna não identificada na sincronização.')
    if (runId !== null) {
      try {
        await finishRun(supabaseUrl, serviceKey, runId, { status: 'error', stats: latestStats, itemsRead, errorMessage: failure.message })
      } catch {
        console.error('[project-catalog-sync] Não foi possível persistir o erro no histórico.')
      }
    }
    console.error(`[project-catalog-sync] ${failure.message}`)
    return Response.json({ error: failure.message, run_id: runId }, { status: failure.status })
  }
})
