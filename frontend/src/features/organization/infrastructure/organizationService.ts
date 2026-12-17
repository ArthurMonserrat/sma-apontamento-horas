import type { SupabaseClient } from '@supabase/supabase-js'
import { readSheet } from 'read-excel-file/browser'
import { corporateDataError, type CorporatePerson } from '../../corporate/corporateData'

export type ActivityGroup = { id: string; name: string; sortOrder: number; active: boolean }
export type Department = { id: string; name: string; activityGroupId: string; active: boolean }
export type OrganizationTeam = { id: string; name: string; supervisorId: string | null; active: boolean; departmentId: string | null }
export type PreregistrationDepartment = { departmentId: string; unit: string | null }
export type Preregistration = { id: string; corporateEmail: string; fullName: string; jobTitle: string | null; departmentId: string | null; teamId: string | null; departments: PreregistrationDepartment[]; requestedRole: 'colaborador' | 'supervisor' | 'diretor'; status: string }
export type CatalogActivity = { id: string; groupId: string; groupName: string; name: string; sortOrder: number; active: boolean; type: string }
export type Banco1AccessRole = 'colaborador' | 'supervisor' | 'diretor'
export type PersonAccessPreview = { previousRole: Banco1AccessRole; newRole: Banco1AccessRole; teams: Array<{ id: string; name: string; assignment: string }> }

export type OrganizationImport = {
  departments: Array<{ name: string; groupName: string; sourceRow: number }>
  teams: Array<{ name: string; departmentName: string; supervisorEmail: string; sourceRow: number }>
  collaborators: Array<{ name: string; email: string; jobTitle: string; departmentName: string; teamName: string; unit?: string; requestedRole?: 'colaborador' | 'supervisor' | 'diretor'; workloadHours?: number; sourceRow: number }>
}

export type ImportIssue = { sourceRow: number; field: string; message: string }

const text = (value: unknown) => typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim()
const email = (value: unknown) => text(value).toLocaleLowerCase()
const rowValues = (rows: unknown[][], expected: string[]): Array<Record<string, string>> => {
  const header = (rows[0] ?? []).map((value) => text(value).toLocaleLowerCase())
  return rows.slice(1).map((row, index) => {
    const values: Record<string, string> = { sourceRow: String(index + 2) }
    for (const name of expected) values[name] = text(row[header.indexOf(name)] ?? '')
    return values
  })
}

const optionalSheet = async (file: File, name: string): Promise<unknown[][]> => {
  try { return await readSheet(file, name) } catch { return [] }
}

function requestedRole(value: string): 'colaborador' | 'supervisor' | 'diretor' {
  const normalized = value.toLocaleLowerCase()
  if (normalized.includes('diretor')) return 'diretor'
  if (normalized.includes('supervis') || normalized.includes('gerente')) return 'supervisor'
  return 'colaborador'
}

export async function parseOrganizationWorkbook(file: File): Promise<OrganizationImport> {
  const [departmentRows, teamRows, collaboratorRows] = await Promise.all([optionalSheet(file, 'Departamentos'), optionalSheet(file, 'Equipes'), optionalSheet(file, 'Colaboradores')])
  if (collaboratorRows.length === 0) throw new Error('A planilha precisa conter a aba Colaboradores.')
  const collaboratorHeader = (collaboratorRows[0] ?? []).map((value) => text(value).toLocaleLowerCase())
  const official = collaboratorHeader.includes('unidade') && collaboratorHeader.includes('grupo de atividades')
  if (official) {
    const departments = rowValues(departmentRows, ['departamento', 'grupo de atividades']).filter((row) => row.departamento).map((row) => ({ name: row.departamento, groupName: row['grupo de atividades'], sourceRow: Number(row.sourceRow) }))
    const rows = rowValues(collaboratorRows, ['nome', 'departamento', 'unidade', 'cargo', 'carga (h/dia)', 'acesso', 'e-mail (corrigido)'])
    return {
      departments,
      teams: [],
      collaborators: rows.filter((row) => row.nome || row['e-mail (corrigido)']).map((row) => ({
        name: row.nome,
        email: email(row['e-mail (corrigido)']),
        jobTitle: row.cargo,
        departmentName: row.departamento,
        teamName: '',
        unit: row.unidade,
        requestedRole: requestedRole(row.acesso),
        workloadHours: Number(row['carga (h/dia)']) || 0,
        sourceRow: Number(row.sourceRow),
      })),
    }
  }
  return {
    departments: rowValues(departmentRows, ['nome do departamento', 'grupo de atividades']).filter((row) => row['nome do departamento']).map((row) => ({ name: row['nome do departamento'], groupName: row['grupo de atividades'], sourceRow: Number(row.sourceRow) })),
    teams: rowValues(teamRows, ['nome da equipe', 'departamento', 'e-mail do supervisor']).filter((row) => row['nome da equipe']).map((row) => ({ name: row['nome da equipe'], departmentName: row.departamento, supervisorEmail: email(row['e-mail do supervisor']), sourceRow: Number(row.sourceRow) })),
    collaborators: rowValues(collaboratorRows, ['nome', 'e-mail', 'cargo', 'departamento', 'equipe']).filter((row) => row.nome || row['e-mail']).map((row) => ({ name: row.nome, email: email(row['e-mail']), jobTitle: row.cargo, departmentName: row.departamento, teamName: row.equipe, unit: '', requestedRole: requestedRole(''), workloadHours: 0, sourceRow: Number(row.sourceRow) })),
  }
}

export function validateOrganizationImport(input: OrganizationImport, context: { groups: ActivityGroup[]; departments: Department[]; teams: OrganizationTeam[]; people: CorporatePerson[] }): ImportIssue[] {
  const issues: ImportIssue[] = []
  const groups = new Set(context.groups.filter((group) => group.active).map((group) => group.name.toLocaleLowerCase()))
  const departments = new Set([...context.departments.map((department) => department.name), ...input.departments.map((department) => department.name)].map((value) => value.toLocaleLowerCase()))
  const departmentIdsByName = new Map(context.departments.map((department) => [department.name.toLocaleLowerCase(), department.id]))
  const teams = new Set([...context.teams.map((team) => team.name), ...input.teams.map((team) => team.name)].map((value) => value.toLocaleLowerCase()))
  const teamDepartments = new Map<string, string>([
    ...context.teams.filter((team) => team.departmentId).map((team) => [team.name.toLocaleLowerCase(), team.departmentId!] as const),
    ...input.teams.map((team) => [team.name.toLocaleLowerCase(), team.departmentName.toLocaleLowerCase()] as const),
  ])
  const supervisors = new Set(context.people.map((person) => email(person.email)))
  const seenEmails = new Set<string>()
  input.departments.forEach((department) => { if (!groups.has(department.groupName.toLocaleLowerCase())) issues.push({ sourceRow: department.sourceRow, field: 'grupo de atividades', message: 'Grupo de atividades inexistente.' }) })
  input.teams.forEach((team) => {
    if (!departments.has(team.departmentName.toLocaleLowerCase())) issues.push({ sourceRow: team.sourceRow, field: 'departamento', message: 'Departamento inexistente.' })
    if (!team.supervisorEmail || !supervisors.has(team.supervisorEmail)) issues.push({ sourceRow: team.sourceRow, field: 'e-mail do supervisor', message: 'Supervisor sem cadastro corporativo.' })
  })
  input.collaborators.forEach((collaborator) => {
    if (!collaborator.email.endsWith('@sma-eng.com.br')) issues.push({ sourceRow: collaborator.sourceRow, field: 'e-mail', message: 'E-mail fora do domínio @sma-eng.com.br.' })
    if (!collaborator.email) issues.push({ sourceRow: collaborator.sourceRow, field: 'e-mail', message: 'E-mail vazio.' })
    const emailDepartmentKey = `${collaborator.email}|${collaborator.departmentName.toLocaleLowerCase()}|${(collaborator.unit ?? '').toLocaleLowerCase()}`
    if (seenEmails.has(emailDepartmentKey)) issues.push({ sourceRow: collaborator.sourceRow, field: 'e-mail', message: 'E-mail duplicado na planilha.' })
    seenEmails.add(emailDepartmentKey)
    if (!collaborator.jobTitle) issues.push({ sourceRow: collaborator.sourceRow, field: 'cargo', message: 'Cargo vazio.' })
    if (collaborator.departmentName && !departments.has(collaborator.departmentName.toLocaleLowerCase())) issues.push({ sourceRow: collaborator.sourceRow, field: 'departamento', message: 'Departamento inexistente.' })
    if (collaborator.teamName && !teams.has(collaborator.teamName.toLocaleLowerCase())) issues.push({ sourceRow: collaborator.sourceRow, field: 'equipe', message: 'Equipe inexistente.' })
    if (!collaborator.departmentName && !collaborator.teamName) issues.push({ sourceRow: collaborator.sourceRow, field: 'departamento', message: 'Informe o departamento ou a equipe.' })
    if (collaborator.workloadHours !== undefined && collaborator.workloadHours !== 0 && ![4, 6, 8].includes(collaborator.workloadHours)) issues.push({ sourceRow: collaborator.sourceRow, field: 'carga (h/dia)', message: 'Carga deve ser 4, 6 ou 8 horas.' })
    if (collaborator.departmentName && collaborator.teamName) {
      const teamDepartment = teamDepartments.get(collaborator.teamName.toLocaleLowerCase())
      const departmentMatches = teamDepartment === collaborator.departmentName.toLocaleLowerCase() || teamDepartment === departmentIdsByName.get(collaborator.departmentName.toLocaleLowerCase())
      if (teamDepartment && !departmentMatches) issues.push({ sourceRow: collaborator.sourceRow, field: 'departamento/equipe', message: 'A equipe não pertence ao departamento informado.' })
    }
  })
  return issues
}

export async function listOrganization(client: SupabaseClient) {
  const [groups, departments, teams, preregistrations, activities, preregistrationLinks] = await Promise.all([
    client.from('banco1_activity_groups').select('id,name,sort_order,active').order('sort_order'),
    client.from('banco1_departments').select('id,name,activity_group_id,active').order('name'),
    client.from('teams').select('id,name,supervisor_id,active').eq('module', 'BANCO_1').order('name'),
    client.from('banco1_collaborator_preregistrations').select('id,corporate_email,full_name,job_title,department_id,team_id,status,requested_role').eq('status', 'PENDING').order('corporate_email'),
    client.rpc('banco1_get_activity_catalog').then((response) => response.error?.code === 'PGRST202' ? { data: [], error: null } : response),
    client.from('banco1_preregistration_department_links').select('preregistration_id,department_id,unit,active,effective_to').eq('active', true),
  ])
  for (const response of [groups, departments, teams, preregistrations, activities, preregistrationLinks]) if (response.error && response.error.code !== 'PGRST205') throw corporateDataError(response.error, 'Não foi possível carregar departamentos e atividades.')
  const links = await client.from('banco1_department_teams').select('team_id,department_id')
  if (links.error) throw corporateDataError(links.error, 'Não foi possível carregar os departamentos das equipes.')
  const departmentByTeam = new Map((links.data ?? []).map((row) => [String(row.team_id), String(row.department_id)]))
  return {
    groups: (groups.data ?? []).map((row) => ({ id: String(row.id), name: String(row.name), sortOrder: Number(row.sort_order), active: Boolean(row.active) })),
    departments: (departments.data ?? []).map((row) => ({ id: String(row.id), name: String(row.name), activityGroupId: String(row.activity_group_id), active: Boolean(row.active) })),
    teams: (teams.data ?? []).map((row) => ({ id: String(row.id), name: String(row.name), supervisorId: row.supervisor_id ? String(row.supervisor_id) : null, active: Boolean(row.active), departmentId: departmentByTeam.get(String(row.id)) ?? null })),
    preregistrations: (preregistrations.data ?? []).map((row) => ({ id: String(row.id), corporateEmail: String(row.corporate_email), fullName: String(row.full_name), jobTitle: row.job_title ? String(row.job_title) : null, departmentId: row.department_id ? String(row.department_id) : null, teamId: row.team_id ? String(row.team_id) : null, departments: (preregistrationLinks.data ?? []).filter((link) => String(link.preregistration_id) === String(row.id)).map((link) => ({ departmentId: String(link.department_id), unit: link.unit ? String(link.unit) : null })), requestedRole: (String(row.requested_role ?? 'colaborador') as Preregistration['requestedRole']), status: String(row.status) })),
    activities: ((activities.data ?? []) as Array<Record<string, unknown>>).map((row) => ({ id: String(row.activity_id), groupId: String(row.activity_group_id), groupName: String(row.activity_group_name), name: String(row.activity_name), sortOrder: Number(row.activity_sort_order), active: Boolean(row.active), type: String(row.activity_type) })),
  }
}

export async function saveDepartment(client: SupabaseClient, department: { id?: string; name: string; activityGroupId: string; active?: boolean }) {
  const { data, error } = await client.rpc('banco1_save_department', { p_department_id: department.id ?? null, p_name: department.name, p_activity_group_id: department.activityGroupId, p_active: department.active ?? true })
  if (error) throw corporateDataError(error, 'Não foi possível salvar o departamento.')
  return String(data)
}

export async function linkTeamDepartment(client: SupabaseClient, teamId: string, departmentId: string) {
  const { error } = await client.rpc('banco1_link_team_department', { p_team_id: teamId, p_department_id: departmentId })
  if (error) throw corporateDataError(error, 'Não foi possível vincular a equipe ao departamento.')
}

export async function upsertPreregistration(client: SupabaseClient, registration: { id?: string; email: string; name: string; jobTitle: string; requestedRole?: 'colaborador' | 'supervisor' | 'diretor'; departments: PreregistrationDepartment[]; departmentId?: string | null; teamId?: string | null }) {
  const departments = registration.departments.length > 0 ? registration.departments : registration.departmentId ? [{ departmentId: registration.departmentId, unit: null }] : []
  const rpcName = registration.teamId ? 'banco1_upsert_preregistration_v3' : 'banco1_upsert_preregistration_v2'
  const args: Record<string, unknown> = { p_id: registration.id ?? null, p_email: registration.email, p_full_name: registration.name, p_job_title: registration.jobTitle, p_requested_role: registration.requestedRole ?? 'colaborador', p_departments: departments.map((department) => ({ department_id: department.departmentId, unit: department.unit })) }
  if (registration.teamId) args.p_team_id = registration.teamId
  const { data, error } = await client.rpc(rpcName, args)
  if (error?.code === 'PGRST202' && registration.teamId) throw new Error('A associação do pré-cadastro à equipe precisa da migration de equipes pendentes.')
  if (error) throw corporateDataError(error, 'Não foi possível salvar o pré-cadastro.')
  return String(data)
}

export async function removePreregistration(client: SupabaseClient, id: string) {
  const { error } = await client.rpc('banco1_remove_preregistration', { p_id: id })
  if (error) throw corporateDataError(error, 'Não foi possível remover o pré-cadastro.')
}

export async function saveActivity(client: SupabaseClient, activity: { id?: string; groupId: string; name: string; sortOrder: number; active?: boolean; type?: string }) {
  const { data, error } = await client.rpc('banco1_save_activity', { p_activity_id: activity.id ?? null, p_activity_group_id: activity.groupId, p_name: activity.name, p_sort_order: activity.sortOrder, p_active: activity.active ?? true, p_activity_type: activity.type ?? 'TRABALHO' })
  if (error) throw corporateDataError(error, 'Não foi possível salvar a atividade.')
  return String(data)
}

export async function applyPreregistrationToProfile(client: SupabaseClient, preregistrationId: string, profileId: string) {
  const { error } = await client.rpc('banco1_apply_preregistration_to_profile', { p_preregistration_id: preregistrationId, p_profile_id: profileId })
  if (error) throw corporateDataError(error, 'Não foi possível aplicar o pré-cadastro ao perfil existente.')
}

export async function previewPersonAccessChange(client: SupabaseClient, targetId: string, isPreregistration: boolean, newRole: Banco1AccessRole): Promise<PersonAccessPreview> {
  const { data, error } = await client.rpc('banco1_preview_person_access_change', { p_target_id: targetId, p_is_preregistration: isPreregistration, p_new_role: newRole })
  if (error) throw corporateDataError(error, 'Não foi possível verificar a alteração de acesso.')
  const result = data as { previous_role?: Banco1AccessRole; new_role?: Banco1AccessRole; teams?: Array<{ id: string; name: string; assignment: string }> } | null
  if (!result?.previous_role || !result.new_role) throw new Error('A resposta do banco para a alteração de acesso está incompleta.')
  return { previousRole: result.previous_role, newRole: result.new_role, teams: result.teams ?? [] }
}

export async function updatePersonAccess(client: SupabaseClient, targetId: string, isPreregistration: boolean, newRole: Banco1AccessRole) {
  const { data, error } = await client.rpc('banco1_update_person_access', { p_target_id: targetId, p_is_preregistration: isPreregistration, p_new_role: newRole })
  if (error) throw corporateDataError(error, 'Não foi possível alterar o acesso.')
  return data as { changed: boolean; previous_role: Banco1AccessRole; new_role: Banco1AccessRole; teams: Array<{ id: string; name: string; assignment: string }> }
}
