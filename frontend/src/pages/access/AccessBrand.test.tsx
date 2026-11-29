import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ThemeContext } from '../../app/providers/themeContext'
import { AccessBrand } from './AccessBrand'

describe('AccessBrand', () => {
  it('renderiza a marca sem moldura opaca para uso sobre o painel escuro', () => {
    const markup = renderToStaticMarkup(
      <ThemeContext.Provider value={{ theme: 'dark', toggleTheme: () => undefined }}>
        <AccessBrand />
      </ThemeContext.Provider>,
    )

    expect(markup).toContain('data-access-brand="true"')
    expect(markup).toContain('data-logo-tone="on-dark"')
    expect(markup).not.toContain('brand-mark__image-frame')
    expect(markup).toContain('SM&amp;A')
  })
})
