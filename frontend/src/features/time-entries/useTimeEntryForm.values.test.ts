import { describe, expect, it } from 'vitest'
import { valuesForAnotherActivity, type TimeEntryFormValues } from './useTimeEntryForm'

const current: TimeEntryFormValues = {
  startDate: '2026-12-21', endDate: '2026-12-23', weekdaysOnly: true,
  contractorNumber: '26AU001E', activityId: 'activity-1',
  startTime: '08:00', endTime: '12:00', hours: '4', minutes: '0', hoursPerDay: '4',
  details: 'Primeira atividade', funcaoContrato: 'Projetista', editReason: '',
}

describe('valores para lançar outra atividade', () => {
  it('mantém período, projeto e função; limpa atividade, horários e detalhamento', () => {
    expect(valuesForAnotherActivity(current)).toEqual({
      ...current,
      activityId: '',
      startTime: '',
      endTime: '',
      hours: '',
      minutes: '',
      hoursPerDay: '',
      details: '',
      editReason: '',
    })
  })
})
