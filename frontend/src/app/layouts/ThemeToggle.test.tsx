import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { ThemeContext } from '../providers/themeContext'
import { ThemeToggle } from './ThemeToggle'

function render(theme: 'light' | 'dark') {
  return renderToStaticMarkup(
    <ThemeContext.Provider value={{ theme, toggleTheme: vi.fn() }}>
      <ThemeToggle />
    </ThemeContext.Provider>,
  )
}

describe('ThemeToggle', () => {
  it('exibe lua no tema claro e mantém rótulo acessível', () => {
    const markup = render('light')

    expect(markup).toContain('aria-label="Ativar tema escuro"')
    expect(markup).toContain('data-theme-icon="moon"')
    expect(markup).not.toContain('Tema escuro')
  })

  it('exibe sol no tema escuro e mantém rótulo acessível', () => {
    const markup = render('dark')

    expect(markup).toContain('aria-label="Ativar tema claro"')
    expect(markup).toContain('data-theme-icon="sun"')
    expect(markup).not.toContain('Tema claro')
  })
})
