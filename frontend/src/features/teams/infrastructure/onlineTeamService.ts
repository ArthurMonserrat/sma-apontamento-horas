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
  supervisorPreregistrationId?: string | null
  coSupervisorPreregistrationIds?: string[]
  departmentId: string | null
  members: CorporatePerson[]
  /** Pessoas pré-cadastradas vinculadas à equipe, ainda sem perfil autenticado. */
  pendingMembers?: PendingPreregisteredPerson[]
}

export type PendingPreregisteredPerson = {
  id: string
  name: string
  email: string
  jobTitle: string | null
  departmentIds: string[]
  teamId: string | null
  teamIds?: string[]
  requestedRole: 'colaborador' | 'supervisor' | 'diretor'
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

function isPreregistrationCandidate(value: string) {
  return value.startsWith('prereg:')
}

function preregistrationId(value: string) {
  return value.slice('prereg:'.length)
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
    const [registrations, links, teamRoles] = await Promise.all([
      this.client().from('banco1_collaborator_preregistrations').select('id,corporate_email,full_name,job_title,department_id,team_id,status,requested_role').eq('status', 'PENDING').order('full_name'),
      this.client().from('banco1_preregistration_department_links').select('preregistration_id,department_id').eq('active', true).is('effective_to', null),
      this.client().from('banco1_preregistration_team_roles').select('preregistration_id,team_id').eq('active', true),
    ])
    if (registrations.error && registrations.error.code !== 'PGRST205') throw corporateDataError(registrations.error, 'Não foi possível carregar os pré-cadastros pendentes.')
    if (links.error && links.error.code !== 'PGRST205') throw corporateDataError(links.error, 'Não foi possível carregar os departamentos dos pré-cadastros.')
    if (teamRoles.error && teamRoles.error.code !== 'PGRST205') throw corporateDataError(teamRoles.error, 'Não foi possível carregar as equipes dos pré-cadastros.')
    const departmentIds = new Map<string, string[]>()
    for (const row of (links.data ?? []) as Array<{ preregistration_id: string; department_id: string }>) departmentIds.set(String(row.preregistration_id), [...(departmentIds.get(String(row.preregistration_id)) ?? []), String(row.department_id)])
    const teamIds = new Map<string, string[]>()
    for (const row of (teamRoles.data ?? []) as Array<{ preregistration_id: string; team_id: string }>) teamIds.set(String(row.preregistration_id), [...new Set([...(teamIds.get(String(row.preregistration_id)) ?? []), String(row.team_id)])])
    return ((registrations.data ?? []) as Array<Record<string, unknown>>).map((row) => {
      const id = String(row.id)
      const fallbackDepartment = row.department_id ? [String(row.department_id)] : []
      const requestedRole = row.requested_role === 'diretor' || row.requested_role === 'supervisor' ? row.requested_role : 'colaborador'
      const assignedTeamIds = teamIds.get(id) ?? (row.team_id ? [String(row.team_id)] : [])
      return { id, name: String(row.full_name ?? ''), email: String(row.corporate_email ?? ''), jobTitle: row.job_title ? String(row.job_title) : null, departmentIds: departmentIds.get(id) ?? fallbackDepartment, teamId: assignedTeamIds[0] ?? null, teamIds: assignedTeamIds, requestedRole }
    })
  }

  async listDepartmentsForTeams(): Promise<TeamDepartment[]> {
    const { data, error } = await this.client().from('banco1_departments').select('id,name').eq('active', true).order('name')
    if (error && error.code !== 'PGRST205') throw corporateDataError(error, 'Não foi possível carregar os departamentos.')
    return ((data ?? []) as Array<{ id: string; name: string }>).map((row) => ({ id: String(row.id), name: String(row.name) }))
  }

  async listTeams(people?: CorporatePerson[], pendingPeople: PendingPreregisteredPerson[] = []): Promise<OnlineTeam[]> {
    const client = this.client()
    const activeCoSupervisors = client.from('team_supervisors').select('team_id,profile_id').eq('module', 'BANCO_1').eq('active', true)
    const coSupervisorQuery = activeCoSupervisors.then(async (response) => {
      if (response.error?.code === '42703' || response.error?.code === 'PGRST204') {
        return client.from('team_supervisors').select('team_id,profile_id').eq('module', 'BANCO_1')
      }
      return response
    })
    const [{ data, error }, coSupervisors, departmentLinks, pendingRoles, memberLinks, loadedPeople] = await Promise.all([
      client.from('teams').select('id,name,supervisor_id').eq('module', 'BANCO_1').eq('active', true).order('name', { ascending: true }),
      coSupervisorQuery,
      client.from('banco1_department_teams').select('team_id,department_id'),
      client.from('banco1_preregistration_team_roles').select('team_id,preregistration_id,role').eq('active', true),
      client.from('team_members').select('team_id,profile_id').eq('module', 'BANCO_1').eq('active', true),
      people ? Promise.resolve(people) : this.listPeopleForTeams(),
    ])
    if (error) throw corporateDataError(error, 'Não foi possível carregar as supervisões.')
    const byId = new Map(loadedPeople.map((person) => [person.id, person]))
    // Sem a tabela de supervisores adicionais (migration ainda não aplicada), cada equipe fica só com o principal.
    const coRows = coSupervisors.error ? [] : (coSupervisors.data ?? []) as Array<{ team_id: string; profile_id: string }>
    const pendingRoleRows = pendingRoles.error ? [] : (pendingRoles.data ?? []) as Array<{ team_id: string; preregistration_id: string; role: string }>
    const memberRows = memberLinks.error ? [] : (memberLinks.data ?? []) as Array<{ team_id: string; profile_id: string }>
    const membersByTeam = new Map<string, string[]>()
    for (const item of memberRows) membersByTeam.set(String(item.team_id), [...(membersByTeam.get(String(item.team_id)) ?? []), String(item.profile_id)])
    const pendingById = new Map(pendingPeople.map((person) => [person.id, person]))
    const departmentByTeam = new Map(((departmentLinks.data ?? []) as Array<{ team_id: string; department_id: string }>).map((item) => [String(item.team_id), String(item.department_id)]))
    return ((data ?? []) as TeamRow[]).map((row) => {
      const pendingMembers = pendingRoleRows
        .filter((item) => item.team_id === row.id && item.role === 'MEMBER')
        .map((item) => pendingById.get(item.preregistration_id))
        .filter((person): person is PendingPreregisteredPerson => Boolean(person && person.requestedRole === 'colaborador'))
        .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'))
      return ({
      id: row.id,
      name: row.name,
      supervisorId: row.supervisor_id,
      supervisorName: (row.supervisor_id && byId.get(row.supervisor_id)?.name)
        || (pendingRoleRows.find((item) => item.team_id === row.id && item.role === 'SUPERVISOR')?.preregistration_id && pendingById.get(pendingRoleRows.find((item) => item.team_id === row.id && item.role === 'SUPERVISOR')!.preregistration_id)?.name)
        || 'Sem supervisor',
      coSupervisorIds: coRows.filter((item) => item.team_id === row.id).map((item) => item.profile_id),
      coSupervisorNames: [
        ...coRows.filter((item) => item.team_id === row.id).map((item) => byId.get(item.profile_id)?.name ?? 'Supervisor'),
        ...pendingRoleRows.filter((item) => item.team_id === row.id && item.role === 'CO_SUPERVISOR').map((item) => pendingById.get(item.preregistration_id)?.name ?? 'Supervisor'),
      ]
        .sort((left, right) => left.localeCompare(right, 'pt-BR')),
      supervisorPreregistrationId: pendingRoleRows.find((item) => item.team_id === row.id && item.role === 'SUPERVISOR')?.preregistration_id ?? null,
      coSupervisorPreregistrationIds: pendingRoleRows.filter((item) => item.team_id === row.id && item.role === 'CO_SUPERVISOR').map((item) => item.preregistration_id),
      departmentId: departmentByTeam.get(row.id) ?? null,
      members: (memberLinks.error || memberRows.length === 0 ? loadedPeople.filter((person) => person.teamId === row.id) : (membersByTeam.get(row.id) ?? []).map((id) => byId.get(id)).filter((person): person is CorporatePerson => Boolean(person)))
        .sort((left, right) => left.name.localeCompare(right.name, 'pt-BR')),
      ...(pendingMembers.length > 0 ? { pendingMembers } : {}),
    })
    })
  }

  async saveTeam(input: SaveOnlineTeamInput) {
    const name = input.name.trim()
    if (!name) throw new Error('Informe o nome da supervisão.')
    if (!input.supervisorId) throw new Error('Escolha o supervisor.')
    if (!input.departmentId) throw new Error('Escolha o departamento.')
    const coSupervisorIds = Array.from(new Set((input.coSupervisorIds ?? []).filter((id) => id && id !== input.supervisorId)))
    const activeCoSupervisorIds = coSupervisorIds.filter((id) => !isPreregistrationCandidate(id)).map(String)
    const pendingCoSupervisorIds = coSupervisorIds.filter(isPreregistrationCandidate).map(preregistrationId)
    const memberIds = Array.from(new Set(input.memberIds.filter((id) => id && !isPreregistrationCandidate(id) && id !== input.supervisorId && !coSupervisorIds.includes(id))))
    const pendingPreregistrationIds = Array.from(new Set(input.pendingPreregistrationIds ?? []))
    const pendingSupervisorId = isPreregistrationCandidate(input.supervisorId) ? preregistrationId(input.supervisorId) : null
    const { data, error } = await this.client().rpc('banco1_save_team_directory', {
      p_team_id: input.id ?? null,
      p_team_name: name,
      p_supervisor_id: pendingSupervisorId ? null : input.supervisorId,
      p_supervisor_preregistration_id: pendingSupervisorId,
      p_member_ids: memberIds,
      p_co_supervisor_ids: activeCoSupervisorIds,
      p_co_supervisor_preregistration_ids: pendingCoSupervisorIds,
      p_team_department_id: input.departmentId,
      p_member_preregistration_ids: pendingPreregistrationIds,
    })
    if (error) throw corporateDataError(error, 'Não foi possível salvar a supervisão.')
    const savedTeamId = String(data)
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
