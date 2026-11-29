import { useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { BrandMark } from '../../shared/ui/BrandMark'
import { ThemeToggle } from '../../app/layouts/ThemeToggle'
import { BANCO1_OAUTH_DESTINATION, OAUTH_DESTINATION_KEY } from './ecosystemModules'
import { startCorporateOAuth } from '../../features/auth/infrastructure/supabaseSessionService'
import { useSession } from '../../features/session/useSession'
import { hasAuthenticatedSession } from '../../features/session/authGuard'
import { getDemoHomePath } from '../../features/session/routePolicy'

const loginLogo = `${import.meta.env.BASE_URL}logo.png`
const NO_ACCESS_MESSAGE = 'Seu usuário não tem acesso ao Apontamento 1. Contate a Administração.'

export function EcosystemLogin() {
  const { session, isLoading, authError, beginAuthentication, markAuthReady } = useSession()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [isAuthenticating, setIsAuthenticating] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const isSignedIn = Boolean(session)
  const banco1Home = session && hasAuthenticatedSession(session) ? getDemoHomePath(session.role) : null
  const requestedModule = searchParams.get('modulo')

  const callbackError = searchParams.get('authError') === 'unauthorized'
    ? 'Não foi possível validar um perfil corporativo ativo. Contate a Administração.'
    : searchParams.get('authError') === 'invalid_callback'
      ? 'Não foi possível validar o retorno da autenticação. Tente novamente.'
      : null
  const returnAccessError = !isLoading && isSignedIn && requestedModule === 'banco1' && !banco1Home
    ? NO_ACCESS_MESSAGE
    : null

  async function handleAccess() {
    if (isAuthenticating) return
    setError(null)

    if (isSignedIn) {
      if (banco1Home) navigate(banco1Home, { replace: true })
      else setError(NO_ACCESS_MESSAGE)
      return
    }

    beginAuthentication?.()
    setIsAuthenticating(true)
    try {
      sessionStorage.setItem(OAUTH_DESTINATION_KEY, BANCO1_OAUTH_DESTINATION)
      const result = await startCorporateOAuth()
      if (result.error) {
        sessionStorage.removeItem(OAUTH_DESTINATION_KEY)
        markAuthReady?.(result.error.message)
        setError(result.error.message)
      }
    } catch (authFailure) {
      sessionStorage.removeItem(OAUTH_DESTINATION_KEY)
      const message = authFailure instanceof Error ? authFailure.message : 'Não foi possível iniciar a autenticação corporativa.'
      markAuthReady?.(message)
      setError(message)
    } finally {
      setIsAuthenticating(false)
    }
  }

  if (!isLoading && banco1Home && requestedModule === 'banco1') {
    return <Navigate to={banco1Home} replace />
  }

  if (isLoading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[var(--color-background)] px-4 text-[var(--color-text)]" aria-busy="true">
        <p className="font-semibold text-[var(--color-primary)]">Validando sessão corporativa...</p>
      </main>
    )
  }

  const busyLabel = 'Processando autenticação...'
  const banco1Blocked = isSignedIn && !banco1Home
  const message = error || returnAccessError || authError || callbackError

  return (
    <main className="relative flex min-h-screen items-center justify-center bg-[var(--color-background)] px-4 py-12 text-[var(--color-text)] sm:px-6">
      <div className="absolute right-4 top-4"><ThemeToggle /></div>
      <section className="w-full max-w-2xl text-center" aria-labelledby="ecosystem-login-title">
        <div className="flex flex-col items-center justify-center gap-3">
          <BrandMark variant="full" src={loginLogo} className="mx-auto" />
          <p className="ui-badge-secondary">Ambiente corporativo</p>
        </div>
        <h1 id="ecosystem-login-title" className="mt-5 text-3xl font-extrabold text-[var(--color-primary)] sm:text-4xl">Apontamento de horas</h1>

        <div className="mx-auto mt-8 max-w-md">
          <article className="ui-card flex flex-col rounded-2xl p-6 text-left">
            <div className="mb-5 flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--color-primary)] text-2xl text-white" aria-hidden="true">◷</div>
            <h2 className="text-xl font-extrabold text-[var(--color-text)]">Apontamento de horas</h2>
            <button type="button" disabled={isAuthenticating || banco1Blocked} onClick={() => void handleAccess()} className="ui-button-primary mt-6 w-full disabled:cursor-not-allowed disabled:opacity-60">
              {isAuthenticating ? busyLabel : banco1Blocked ? 'Acesso não autorizado' : 'Entrar'}
            </button>
          </article>
        </div>

        {message && <p role="alert" className="mx-auto mt-6 max-w-xl text-sm font-semibold text-red-700">{message}</p>}
      </section>
    </main>
  )
}
