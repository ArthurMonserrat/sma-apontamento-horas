import type { SupabaseClient } from '@supabase/supabase-js'
import {
  clearCorporatePeopleCache,
  corporateDataError,
  getCorporateDataClient,
  listCorporatePeople,
  type CorporatePerson,
} from '../../corporate/corporateData'

/** Supervisão (equipe) do Banco 1 gravada no banco de dados. */
export type OnlineTeam = {
  id: string
  name: string
  supervisorId: string | null
  supervisorName: string
  /** Supervisores adicionais (também veem e aprovam a equipe). */
  coSupervisorIds: string[]
  coSupervisorNames: string[]
  departmentId: string | null
  members: CorporatePerson[]
}

export type PendingPreregisteredPerson = {
  id: string
  name: string
  email: string
  jobTitle: string | null
  departmentIds: string[]
  teamId: string | null
}

export type TeamDepartment = { id: string; name: string }

export type SaveOnlineTeamInput = {
  id?: string
  name: string
  supervisorId: string
  memberIds: string[]
  coSupervisorIds?: string[]
  departmentId?: string
  pendingPreregistrationIds?: string[]
}

type TeamRow = { id: string; name: string; supervisor_id: string | null }

type Dependencies = {
  getClient?: () => SupabaseClient | null
  listPeople?: () => Promise<CorporatePerson[]>
  onChanged?: () => void
}

export class OnlineTeamService {
  private readonly getClient: () => SupabaseClient | null
  private readonly listPeople: () => Promise<CorporatePerson[]>
  private readonly onChanged: () => void

  constructor({ getClient, listPeople, onChanged }: Dependencies = {}) {
    this.getClient = getClient ?? getCorporateDataClient
    this.listPeople = listPeople ?? listCorporatePeople
    this.onChanged = onChanged ?? clearCorporatePeopleCache
  }

  private client() {
    const client = this.getClient()
    if (!client) throw new Error('Sessão corporativa indisponível. Entre novamente.')
    return client
  }

  /** Pessoas com acesso ao Banco 1 (a diretoria vê todas). */
  async listPeopleForTeams() {
    return this.listPeople()
  }

  async listPendingPreregisteredPeopleForTeams(): Promise<PendingPreregisteredPerson[]> {
    const [registrations, links] = await Promise.all([
      this.client().from('banco1_collaborator_preregistrations').select('id,corporate_email,full_name,job_title,department_id,team_id,status').eq('status', 'PENDING').order('full_name'),
      this.client().from('banco1_preregistration_department_links').select('preregistration_id,department_id').eq('active', true).is('effective_to', null),
    ])
    if (registrations.error && registrations.error.code !== 'PGRST205') throw corporateDataError(registrations.error, 'Não foi possível carregar os pré-cadastros pendentes.')
    if (links.error && links.error.code !== 'PGRST205') throw corporateDataError(links.error, 'Não foi possível carregar os departamentos dos pré-cadastros.')
    const departmentIds = new Map<string, string[]>()
    for (const row of (links.data ?? []) as Array<{ preregistration_id: string; department_id: string }>) departmentIds.set(String(row.preregistration_id), [...(departmentIds.get(String(row.preregistration_id)) ?? []), String(row.department_id)])
    return ((registrations.data ?? []) as Array<Record<string, unknown>>).map((row) => {
      const id = String(row.id)
      const fallbackDepartment = row.department_id ? [String(row.department_id)] : []
      return { id, name: String(row.full_name ?? ''), email: String(row.corporate_email ?? ''), jobTitle: row.job_title ? String(row.job_title) : null, departmentIds: departmentIds.get(id) ?? fallbackDepartment, teamId: row.team_id ? String(row.team_id) : null }
    })
  }

  async listDepartmentsForTeams(): Promise<TeamDepartment[]> {
    const { data, error } = await this.client().from('banco1_departments').select('id,name').eq('active', true).order('name')
    if (error && error.code !== 'PGRST205') throw corporateDataError(error, 'Não foi possível carregar os departamentos.')
    return ((data ?? []) as Array<{ id: string; name: string }>).map((row) => ({ id: String(row.id), name: String(row.name) }))
  }

  async listTeams(people?: CorporatePerson[]): Promise<OnlineTeam[]> {
    const [{ data, error }, coSupervisors, departmentLinks, loadedPeople] = await Promise.all([
      this.client().from('teams').select('id,name,supervisor_id').eq('module', 'BANCO_1').eq('active', true).order('name', { ascending: true }),
      this.client().from('team_supervisors').select('team_id,profile_id').eq('module', 'BANCO_1'),
      this.client().from('banco1_department_teams').select('team_id,department_id'),
      people ? Promise.resolve(people) : this.listPeopleForTeams(),
    ])
    if (error) throw corporateDataError(error, 'Não foi possível carregar as supervisões.')
    const byId = new Map(loadedPeople.map((person) => [person.id, person]))
    // Sem a tabela de supervisores adicionais (migration ainda não aplicada), cada equipe fica só com o principal.
    const coRows = coSupervisors.error ? [] : (coSupervisors.data ?? []) as Array<{ team_id: string; profile_id: string }>
    const departmentByTeam = new Map(((departmentLinks.data ?? []) as Array<{ team_id: string; department_id: string }>).map((item) => [String(item.team_id), String(item.department_id)]))
    return ((data ?? []) as TeamRow[]).map((row) => ({
      id: row.id,
      name: row.name,
      supervisorId: row.supervisor_id,
      supervisorName: (row.supervisor_id && byId.get(row.supervisor_id)?.name) || 'Sem supervisor',
      coSupervisorIds: coRows.filter((item) => item.team_id === row.id).map((item) => item.profile_id),
      coSupervisorNames: coRows.filter((item) => item.team_id === row.id).map((item) => byId.get(item.profile_id)?.name ?? 'Supervisor')
        .sort((left, right) => left.localeCompare(right, 'pt-BR')),
      departmentId: departmentByTeam.get(row.id) ?? null,
      members: loadedPeople
        .filter((person) => person.teamId === row.id)
        .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR')),
    }))
  }

  async saveTeam(input: SaveOnlineTeamInput) {
    const name = input.name.trim()
    if (!name) throw new Error('Informe o nome da supervisão.')
    if (!input.supervisorId) throw new Error('Escolha o supervisor.')
    const coSupervisorIds = Array.from(new Set((input.coSupervisorIds ?? []).filter((id) => id && id !== input.supervisorId)))
    const memberIds = Array.from(new Set(input.memberIds.filter((id) => id && id !== input.supervisorId && !coSupervisorIds.includes(id))))
    const pendingPreregistrationIds = Array.from(new Set(input.pendingPreregistrationIds ?? []))
    const rpcName = pendingPreregistrationIds.length > 0 ? 'banco1_save_team_with_preregistrations' : 'banco1_save_team'
    const rpcArgs: Record<string, unknown> = {
      team_id: input.id ?? null,
      team_name: name,
      supervisor: input.supervisorId,
      member_ids: memberIds,
      co_supervisor_ids: coSupervisorIds,
    }
    if (pendingPreregistrationIds.length > 0) {
      rpcArgs.team_department_id = input.departmentId || null
      rpcArgs.preregistration_ids = pendingPreregistrationIds
    }
    const { data, error } = await this.client().rpc(rpcName, rpcArgs)
    if (error?.code === 'PGRST202' && pendingPreregistrationIds.length > 0) throw new Error('A associação de pré-cadastros às equipes precisa da migration de equipes pendentes.')
    if (error) throw corporateDataError(error, 'Não foi possível salvar a supervisão.')
    const savedTeamId = String(data)
    if (pendingPreregistrationIds.length === 0 && input.departmentId) {
      const { error: linkError } = await this.client().rpc('banco1_link_team_department', { p_team_id: savedTeamId, p_department_id: input.departmentId })
      if (linkError) throw corporateDataError(linkError, 'Não foi possível vincular a equipe ao departamento.')
    }
    this.onChanged()
    return savedTeamId
  }

  /** Diretoria: define o cargo da pessoa (vazio apaga). */
  async setJobTitle(personId: string, jobTitle: string) {
    const { error } = await this.client().rpc('banco1_set_job_title', { target: personId, job_title: jobTitle.trim() || null })
    if (error) throw corporateDataError(error, 'Não foi possível salvar o cargo.')
    this.onChanged()
  }

  async deactivateTeam(teamId: string) {
    const { error } = await this.client().rpc('banco1_deactivate_team', { team_id: teamId })
    if (error) throw corporateDataError(error, 'Não foi possível desativar a supervisão.')
    this.onChanged()
  }
}

export const onlineTeamService = new OnlineTeamService()
