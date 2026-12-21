// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  calculateEndTimeFromDuration,
  formatDurationInput,
  getActiveTimeEntryInputMode,
  readPreferredTimeEntryInputMode,
  rememberTimeEntryInputMode,
  TIME_ENTRY_INPUT_MODE_KEY,
} from './timeEntryTimeInput'

describe('forma alternativa de informar o tempo', () => {
  afterEach(() => window.localStorage.removeItem(TIME_ENTRY_INPUT_MODE_KEY))

  it.each(['6', '06:00', '6h'])('calcula o fim com duração %s', (duration) => {
    expect(calculateEndTimeFromDuration('08:00', duration)).toEqual({
      ok: true,
      startTime: '08:00',
      endTime: '14:00',
      durationMinutes: 360,
    })
  })

  it('aceita minutos na quantidade informada e formata uma duração salva', () => {
    expect(calculateEndTimeFromDuration('08:15', '2:30')).toMatchObject({ ok: true, endTime: '10:45', durationMinutes: 150 })
    expect(formatDurationInput(390)).toBe('6:30')
    expect(formatDurationInput(360)).toBe('6')
  })

  it('recusa duração zero, formato inválido e fim após o mesmo dia', () => {
    expect(calculateEndTimeFromDuration('08:00', '0')).toMatchObject({ ok: false, field: 'durationMinutes' })
    expect(calculateEndTimeFromDuration('08:00', 'seis')).toMatchObject({ ok: false, field: 'durationMinutes' })
    expect(calculateEndTimeFromDuration('18:00', '6')).toMatchObject({ ok: false, field: 'durationMinutes' })
    expect(calculateEndTimeFromDuration('', '6')).toMatchObject({ ok: false, field: 'startTime' })
  })

  it('lembra a opção escolhida e usa início e fim por padrão', () => {
    expect(readPreferredTimeEntryInputMode()).toBe('RANGE')
    rememberTimeEntryInputMode('HOURS_PER_DAY')
    expect(readPreferredTimeEntryInputMode()).toBe('HOURS_PER_DAY')
  })

  it('sempre abre edição, duplicação e importação de RDO no modo Início e fim', () => {
    expect(getActiveTimeEntryInputMode('EDIT', 'HOURS_PER_DAY', false)).toBe('RANGE')
    expect(getActiveTimeEntryInputMode('DUPLICATE', 'HOURS_PER_DAY', false)).toBe('RANGE')
    expect(getActiveTimeEntryInputMode('CREATE', 'HOURS_PER_DAY', true)).toBe('RANGE')
    expect(getActiveTimeEntryInputMode('CREATE', 'HOURS_PER_DAY', false)).toBe('HOURS_PER_DAY')
  })
})
