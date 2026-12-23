import { describe, expect, it } from 'vitest'
import { formatTime24h } from './time'

describe('formatTime24h', () => {
  it.each(['en-US', 'pt-BR'])('mantém HH:MM sob locale %s', (locale) => {
    expect(new Intl.DateTimeFormat(locale).resolvedOptions().locale).toBe(locale)
    expect(formatTime24h('08:05:00')).toBe('08:05')
    expect(formatTime24h('23:59')).toBe('23:59')
  })

  it('normaliza hora de um dígito e identifica valor fora do formato', () => {
    expect(formatTime24h('8:05')).toBe('08:05')
    expect(formatTime24h('08:05 AM')).toBe('Horário inválido')
    expect(formatTime24h(undefined)).toBe('')
  })
})
