// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { TimeInput24h } from './TimeInput24h'

const originalLanguage = navigator.language
let root: Root
let container: HTMLDivElement

function InputHarness() {
  const [value, setValue] = useState('')
  return <TimeInput24h id="start-time" name="startTime" label="Hora de início" value={value} onChange={setValue} required />
}

beforeEach(() => {
  ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  Object.defineProperty(navigator, 'language', { configurable: true, value: originalLanguage })
})

describe.each(['en-US', 'pt-BR'])('campo de horário no navegador %s', (locale) => {
  it('mascara 0800 como HH:MM sem exibir AM/PM', async () => {
    Object.defineProperty(navigator, 'language', { configurable: true, value: locale })
    await act(async () => { root.render(<InputHarness />) })
    const input = container.querySelector<HTMLInputElement>('#start-time')!
    expect(navigator.language).toBe(locale)
    expect(input.type).toBe('text')
    expect(input.inputMode).toBe('numeric')
    expect(input.placeholder).toBe('HH:MM')

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, '0800')
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(input.value).toBe('08:00')
    expect(container.textContent).not.toMatch(/\b(?:AM|PM)\b/)
  })

  it('normaliza horário salvo com uma casa na hora ao abrir o formulário', async () => {
    Object.defineProperty(navigator, 'language', { configurable: true, value: locale })
    await act(async () => {
      root.render(<TimeInput24h id="start-time" name="startTime" label="Hora de início" value="8:05" onChange={() => undefined} />)
    })
    expect(navigator.language).toBe(locale)
    expect(container.querySelector<HTMLInputElement>('#start-time')?.value).toBe('08:05')
  })
})
