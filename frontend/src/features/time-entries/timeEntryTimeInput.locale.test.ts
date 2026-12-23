import { describe, expect, it } from 'vitest'
import { isValidTime24h, maskTimeInput } from './timeEntryTimeInput'

describe.each(['en-US', 'pt-BR'])('entrada de horário no locale %s', (locale) => {
  it('aplica a mesma máscara HH:MM, sem depender do idioma do navegador', () => {
    expect(new Intl.DateTimeFormat(locale).resolvedOptions().locale).toBe(locale)
    expect(maskTimeInput('0800')).toBe('08:00')
    expect(maskTimeInput('08:00')).toBe('08:00')
    expect(isValidTime24h('00:00')).toBe(true)
    expect(isValidTime24h('23:59')).toBe(true)
    expect(isValidTime24h('24:00')).toBe(false)
    expect(isValidTime24h('23:60')).toBe(false)
    expect(isValidTime24h('08:00 AM')).toBe(false)
  })
})
