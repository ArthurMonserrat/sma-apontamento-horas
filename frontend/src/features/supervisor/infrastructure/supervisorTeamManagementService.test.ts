import { beforeEach, describe, expect, it } from 'vitest'
import { createFakeSupabase } from '../../corporate/testing/fakeSupabaseClient'
import { SupervisorTeamManagementService } from './supervisorTeamManagementService'

describe('SupervisorTeamManagementService', () => {
  const fake = createFakeSupabase()
  const service = new SupervisorTeamManagementService(() => fake.client)

  beforeEach(() => { fake.calls.length = 0; fake.rpcs.clear() })

  it('separa perfis ativos e pré-cadastros e preserva a equipe atual', async () => {
    fake.rpcs.set('banco1_supervisor_team_candidates', () => ({ data: [
      { profile_id: 'p1', preregistration_id: null, full_name: 'Ana Souza', email: 'ana@sma-eng.com.br', job_title: 'Engenheira', is_preregistered: false, assigned_team_id: null, department_id: 'd1' },
      { profile_id: null, preregistration_id: 'r1', full_name: 'Bruno Lima', email: 'bruno@sma-eng.com.br', job_title: 'Estagiário', is_preregistered: true, assigned_team_id: 't1', department_id: 'd1' },
    ], error: null }))
    expect(await service.listCandidates('t1')).toEqual([
      { id: 'p1', profileId: 'p1', preregistrationId: null, name: 'Ana Souza', email: 'ana@sma-eng.com.br', jobTitle: 'Engenheira', isPreregistered: false, assignedTeamId: null },
      { id: 'prereg:r1', profileId: null, preregistrationId: 'r1', name: 'Bruno Lima', email: 'bruno@sma-eng.com.br', jobTitle: 'Estagiário', isPreregistered: true, assignedTeamId: 't1' },
    ])
  })

  it('passa a confirmação explícita ao mover alguém entre equipes', async () => {
    fake.rpcs.set('banco1_supervisor_add_team_member', () => ({ data: null, error: null }))
    await service.addMember('t2', { id: 'p1', profileId: 'p1', preregistrationId: null, name: 'Ana', email: '', jobTitle: null, isPreregistered: false, assignedTeamId: 't1' }, true)
    expect(fake.calls.at(-1)).toMatchObject({ rpc: 'banco1_supervisor_add_team_member', payload: { p_team_id: 't2', p_profile_id: 'p1', p_preregistration_id: null, p_confirm_move: true } })
  })

  it('cria pré-cadastro pela RPC de supervisão e remove sem escrita direta em tabelas', async () => {
    fake.rpcs.set('banco1_supervisor_create_preregistration', () => ({ data: 'r2', error: null }))
    fake.rpcs.set('banco1_supervisor_remove_team_member', () => ({ data: null, error: null }))
    await expect(service.createPreregistration({ teamId: 't1', name: 'Carla', email: 'carla@sma-eng.com.br', jobTitle: 'Estagiário 4h' })).resolves.toBe('r2')
    await service.removeMember('t1', { id: 'prereg:r2', profileId: null, preregistrationId: 'r2', name: 'Carla', email: '', jobTitle: null, isPreregistered: true, assignedTeamId: 't1' })
    expect(fake.calls.filter((call) => call.table)).toHaveLength(0)
    expect(fake.calls.map((call) => call.rpc)).toEqual(['banco1_supervisor_create_preregistration', 'banco1_supervisor_remove_team_member'])
  })
})
