import { useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { ThemeToggle } from '../../app/layouts/ThemeToggle'
import { BANCO1_OAUTH_DESTINATION, OAUTH_DESTINATION_KEY } from './ecosystemModules'
import { startCorporateOAuth } from '../../features/auth/infrastructure/supabaseSessionService'
import { useSession } from '../../features/session/useSession'
import { hasAuthenticatedSession } from '../../features/session/authGuard'
import { getDemoHomePath } from '../../features/session/routePolicy'
import { AccessBrand } from './AccessBrand'

const NO_ACCESS_MESSAGE = 'Seu usuário não tem acesso ao apontamento de horas. Contate a Administração.'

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
    <main className="access-page" aria-labelledby="ecosystem-login-title">
      <div className="absolute right-4 top-4 z-10 sm:right-6 sm:top-6"><ThemeToggle /></div>
      <div className="access-layout">
        <section className="access-hero" aria-label="Sobre o apontamento de horas">
          <div className="access-hero__brand">
            <AccessBrand />
          </div>
          <div className="access-hero__copy">
            <p className="access-hero__eyebrow">GESTÃO DE JORNADA</p>
            <h1 id="ecosystem-login-title">Apontamento de horas</h1>
            <span className="access-hero__rule" aria-hidden="true" />
            <p className="access-hero__lead">Registre e acompanhe suas horas com segurança, clareza e histórico confiável.</p>
            <ul className="access-hero__highlights" aria-label="Recursos do apontamento">
              <li><span aria-hidden="true">◷</span>Registros organizados por projeto e atividade</li>
              <li><span aria-hidden="true">✓</span>Aprovação acompanhada pela sua equipe</li>
              <li><span aria-hidden="true">↗</span>Histórico disponível em todas as suas sessões</li>
            </ul>
          </div>
          <p className="access-hero__footer">SM&amp;A Sistemas Elétricos e Automação</p>
        </section>

        <section className="access-panel" aria-label="Entrada corporativa">
          <article className="access-panel__card">
            <div className="access-panel__icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" className="h-6 w-6 fill-none stroke-current" strokeWidth="1.7">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 5.5h16v13H4zM8 9.5h8M8 13h5" />
              </svg>
            </div>
            <p className="ui-badge-secondary">Ambiente corporativo</p>
            <h2>Entrar no apontamento</h2>
            <p className="access-panel__description">Use sua conta Microsoft corporativa para acessar seus registros de horas.</p>
            <button type="button" disabled={isAuthenticating || banco1Blocked} onClick={() => void handleAccess()} className="access-panel__login-button ui-button-primary w-full disabled:cursor-not-allowed disabled:opacity-60">
              <span className="access-panel__microsoft-icon" aria-hidden="true">
                <span />
                <span />
                <span />
                <span />
              </span>
              <span>{isAuthenticating ? busyLabel : banco1Blocked ? 'Acesso não autorizado' : 'Entrar com a Microsoft'}</span>
            </button>
            <div className="access-panel__separator" aria-hidden="true" />
            <p className="access-panel__privacy">Acesso restrito a colaboradores autorizados da SM&amp;A.</p>
            {message && <p role="alert" className="access-panel__error">{message}</p>}
          </article>
        </section>
      </div>
    </main>
  )
}
