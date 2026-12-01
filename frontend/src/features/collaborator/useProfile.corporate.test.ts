import { describe, expect, it } from 'vitest'
import type { CorporatePerson } from '../corporate/corporateData'
import type { CorporateProfile } from '../session/types'
import { toCorporateProfileView } from './useProfile'

const corporateProfile: CorporateProfile = {
  id: 'auth-user-1',
  email: 'arthur@sma-eng.com.br',
  full_name: 'Arthur Monserrat',
  role: 'colaborador',
  active: true,
}

const person: CorporatePerson = {
  id: corporateProfile.id,
  name: corporateProfile.full_name,
  email: corporateProfile.email,
  role: 'colaborador',
  teamId: 'team-1',
  teamName: 'Engenharia',
  supervisorId: 'supervisor-1',
  supervisorName: 'Maria Souza',
  jobTitle: 'Engenheiro de campo',
}

describe('perfil corporativo do colaborador', () => {
  it('deriva somente identidade e atribuição reais, sem localização ou squad de demonstração', () => {
    expect(toCorporateProfileView(corporateProfile, person)).toEqual({
      id: 'auth-user-1',
      name: 'Arthur Monserrat',
      email: 'arthur@sma-eng.com.br',
      jobTitle: 'Engenheiro de campo',
      active: true,
      activeSquadId: 'team-1',
    })
  })

  it('mantém a identidade validada quando a pessoa ainda não tem equipe', () => {
    expect(toCorporateProfileView(corporateProfile, null)).toMatchObject({
      id: 'auth-user-1',
      name: 'Arthur Monserrat',
      email: 'arthur@sma-eng.com.br',
      active: true,
      activeSquadId: '',
    })
  })
})
