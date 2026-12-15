import { corporateDataError, getCorporateDataClient } from '../../corporate/corporateData'
import type { SupabaseClient } from '@supabase/supabase-js'
import { onlineTeamService } from '../../teams/infrastructure/onlineTeamService'

export type SupervisorManagedTeam = {
  id: string
  name: string
  departmentId: string | null
}

export type SupervisorTeamCandidate = {
  id: string
  profileId: string | null
  preregistrationId: string | null
  name: string
  email: string
  jobTitle: string | null
  isPreregistered: boolean
  assignedTeamId: string | null
}

type CandidateRow = {
  profile_id: string | null
  preregistration_id: string | null
  full_name: string
  email: string
  job_title: string | null
  is_preregistered: boolean
  assigned_team_id: string | null
  department_id: string
}

export class SupervisorTeamManagementService {
  private readonly getClient: () => SupabaseClient | null

  constructor(getClient: () => SupabaseClient | null = getCorporateDataClient) {
    this.getClient = getClient
  }

  private client() {
    const client = this.getClient()
    if (!client) throw new Error('Entre com sua conta corporativa para administrar a equipe.')
    return client
  }

  async listTeams(): Promise<SupervisorManagedTeam[]> {
    const teams = await onlineTeamService.listTeams()
    return teams.map(({ id, name, departmentId }) => ({ id, name, departmentId }))
  }

  async listCandidates(teamId: string): Promise<SupervisorTeamCandidate[]> {
    const { data, error } = await this.client().rpc('banco1_supervisor_team_candidates', { p_team_id: teamId })
    if (error) throw corporateDataError(error, 'Não foi possível carregar as pessoas deste departamento.')
    return ((data ?? []) as CandidateRow[]).map((row) => {
      const profileId = row.profile_id ?? null
      const preregistrationId = row.preregistration_id ?? null
      return {
        id: profileId ?? `prereg:${preregistrationId}`,
        profileId,
        preregistrationId,
        name: row.full_name,
        email: row.email,
        jobTitle: row.job_title,
        isPreregistered: row.is_preregistered,
        assignedTeamId: row.assigned_team_id,
      }
    })
  }

  async addMember(teamId: string, candidate: SupervisorTeamCandidate, confirmMove: boolean) {
    const { error } = await this.client().rpc('banco1_supervisor_add_team_member', {
      p_team_id: teamId,
      p_profile_id: candidate.profileId,
      p_preregistration_id: candidate.preregistrationId,
      p_confirm_move: confirmMove,
    })
    if (error) throw corporateDataError(error, 'Não foi possível adicionar a pessoa à equipe.')
  }

  async createPreregistration(input: { teamId: string; name: string; email: string; jobTitle: string }) {
    const { data, error } = await this.client().rpc('banco1_supervisor_create_preregistration', {
      p_team_id: input.teamId,
      p_full_name: input.name,
      p_corporate_email: input.email,
      p_job_title: input.jobTitle,
    })
    if (error) throw corporateDataError(error, 'Não foi possível pré-cadastrar o profissional.')
    return String(data)
  }

  async removeMember(teamId: string, candidate: SupervisorTeamCandidate) {
    const { error } = await this.client().rpc('banco1_supervisor_remove_team_member', {
      p_team_id: teamId,
      p_profile_id: candidate.profileId,
      p_preregistration_id: candidate.preregistrationId,
    })
    if (error) throw corporateDataError(error, 'Não foi possível remover a pessoa da equipe.')
  }
}

export const supervisorTeamManagementService = new SupervisorTeamManagementService()
