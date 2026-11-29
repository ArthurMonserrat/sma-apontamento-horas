import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ThemeContext } from '../../app/providers/themeContext'
import { SessionContext } from '../../features/session/sessionContext'
import { EcosystemLogin } from './EcosystemLogin'
import { isAllowedOAuthDestination } from './ecosystemModules'
import ecosystemLoginSource from './EcosystemLogin.tsx?raw'
import portalSource from './Portal.tsx?raw'

vi.mock('../../features/auth/infrastructure/supabaseSessionService', () => ({ startCorporateOAuth: vi.fn() }))

function renderEcosystemLogin() {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={['/']}>
      <ThemeContext.Provider value={{ theme: 'light', toggleTheme: vi.fn() }}>
        <SessionContext.Provider value={{ session: null, profile: null, isLoading: false, signIn: vi.fn(), signInWithMicrosoft: vi.fn(), markAuthReady: vi.fn(), signOut: vi.fn() }}>
          <EcosystemLogin />
        </SessionContext.Provider>
      </ThemeContext.Provider>
    </MemoryRouter>,
  )
}

describe('EcosystemLogin', () => {
  it('apresenta somente o acesso ao apontamento de horas do Banco 1', () => {
    const markup = renderEcosystemLogin()

    expect(markup).toContain('Apontamento de horas')
    expect(markup).toContain('access-layout')
    expect(markup).toContain('Registre e acompanhe suas horas')
    expect(markup).toContain('Entrar com a Microsoft')
    expect(markup).not.toContain('Ecossistema SM&amp;A')
    expect(markup).not.toContain('Selecione o sistema que deseja acessar')
    expect(markup).not.toContain('Apontamento 1')
    expect(markup).not.toContain('Apontamento 2')
    expect(markup).not.toContain('3º e 7º andar')
    expect(markup).not.toContain('1º e 8º andar')
    expect(markup).not.toContain('Gestão consolidada de horas e registros da base principal.')
    expect(markup).not.toContain('Escolha seu perfil')
    expect(markup).not.toContain('brand-mark__image-frame')
  })

  it('aceita somente o destino interno do Banco 1 no retorno OAuth', () => {
    expect(isAllowedOAuthDestination('/?modulo=banco1')).toBe(true)
    expect(isAllowedOAuthDestination('/?modulo=banco2')).toBe(false)
    expect(isAllowedOAuthDestination('https://banco2.example.com')).toBe(false)
    expect(isAllowedOAuthDestination('/selecao-perfil')).toBe(false)
  })

  it('usa somente Supabase OAuth e não mantém integração do Banco 2 na entrada', () => {
    expect(ecosystemLoginSource).toContain('startCorporateOAuth')
    expect(ecosystemLoginSource).not.toContain('loginRedirect')
    expect(ecosystemLoginSource).not.toContain('useMsal')
    expect(ecosystemLoginSource).not.toContain('modo demonstrativo')
    expect(ecosystemLoginSource).not.toContain('VITE_BANCO_HORAS_2_URL')
    expect(ecosystemLoginSource).not.toContain('BANCO_2')
    expect(portalSource).not.toContain('VITE_BANCO_HORAS_2_URL')
    expect(portalSource).not.toContain('Banco de Horas 2')
  })
})
