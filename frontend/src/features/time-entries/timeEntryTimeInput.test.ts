// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import {
  buildTimeEntryPeriodPreview,
  calculateEndTimeFromDuration,
  formatCompactDuration,
  formatDurationInput,
  getActiveTimeEntryInputMode,
  readPreferredTimeEntryInputMode,
  rememberTimeEntryInputMode,
  isValidTime24h,
  maskTimeInput,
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

  it('aplica máscara HH:MM e valida o relógio de 24 horas', () => {
    expect(maskTimeInput('0800')).toBe('08:00')
    expect(maskTimeInput('08:00')).toBe('08:00')
    expect(isValidTime24h('00:00')).toBe(true)
    expect(isValidTime24h('23:59')).toBe(true)
    expect(isValidTime24h('24:00')).toBe(false)
    expect(isValidTime24h('23:60')).toBe(false)
    expect(isValidTime24h('08:00 AM')).toBe(false)
  })

  it('monta a prévia do período com a regra de dias úteis e total', () => {
    const preview = buildTimeEntryPeriodPreview({
      startDate: '2026-12-21', endDate: '2026-12-23', weekdaysOnly: true,
      mode: 'RANGE', startTime: '08:00', endTime: '12:00', hoursPerDay: '',
    })
    expect(preview.items).toEqual([
      { date: '2026-12-21', startTime: '08:00', endTime: '12:00', durationMinutes: 240 },
      { date: '2026-12-22', startTime: '08:00', endTime: '12:00', durationMinutes: 240 },
      { date: '2026-12-23', startTime: '08:00', endTime: '12:00', durationMinutes: 240 },
    ])
    expect(preview.totalDurationMinutes).toBe(720)
    expect(formatCompactDuration(preview.totalDurationMinutes!)).toBe('12h')
  })

  it('prévia Horas por dia repete início e duração em cada dia incluído', () => {
    const preview = buildTimeEntryPeriodPreview({
      startDate: '2026-12-05', endDate: '2026-12-07', weekdaysOnly: true,
      mode: 'HOURS_PER_DAY', startTime: '08:00', endTime: '', hoursPerDay: '6',
    })
    expect(preview.items).toEqual([{ date: '2026-12-07', startTime: '08:00', endTime: '14:00', durationMinutes: 360 }])
    expect(preview.totalDurationMinutes).toBe(360)
  })

  it('não informa total até o horário ficar válido', () => {
    const preview = buildTimeEntryPeriodPreview({
      startDate: '2026-12-21', endDate: '2026-12-22', weekdaysOnly: false,
      mode: 'RANGE', startTime: '08:00', endTime: '08:', hoursPerDay: '',
    })
    expect(preview.items).toHaveLength(2)
    expect(preview.totalDurationMinutes).toBeNull()
  })
})
