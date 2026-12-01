import { useEffect, useState } from 'react'
import { getCorporateDataClient, listCorporatePeople, type CorporatePerson } from '../corporate/corporateData'
import { onlineTeamService } from '../teams/infrastructure/onlineTeamService'
import { applyPreregistrationToProfile, linkTeamDepartment, listOrganization, parseOrganizationWorkbook, removePreregistration, saveActivity, saveDepartment, upsertPreregistration, validateOrganizationImport, type OrganizationImport, type ImportIssue } from './infrastructure/organizationService'

type OrganizationState = Awaited<ReturnType<typeof listOrganization>>

export function OrganizationManagementPanel() {
  const [organization, setOrganization] = useState<OrganizationState | null>(null)
  const [people, setPeople] = useState<CorporatePerson[]>([])
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [departmentName, setDepartmentName] = useState('')
  const [departmentGroupId, setDepartmentGroupId] = useState('')
  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [selectedDepartmentId, setSelectedDepartmentId] = useState('')
  const [activityName, setActivityName] = useState('')
  const [activityGroupId, setActivityGroupId] = useState('')
  const [activityType, setActivityType] = useState('TRABALHO')
  const [preview, setPreview] = useState<{ input: OrganizationImport; issues: ImportIssue[] } | null>(null)
  const [isBusy, setBusy] = useState(false)

  const client = getCorporateDataClient()
  const reload = async () => {
    if (!client) return
    const [loadedOrganization, loadedPeople] = await Promise.all([listOrganization(client), listCorporatePeople()])
    setOrganization(loadedOrganization)
    setPeople(loadedPeople)
    setDepartmentGroupId((current) => current || loadedOrganization.groups[0]?.id || '')
    setActivityGroupId((current) => current || loadedOrganization.groups[0]?.id || '')
  }

  useEffect(() => {
    let active = true
    void reload().catch((loadError) => { if (active) setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar a organização.') })
    return () => { active = false }
  }, [client])

  const saveNewDepartment = async () => {
    if (!client || !departmentName.trim() || !departmentGroupId) return
    setBusy(true); setError(null)
    try { await saveDepartment(client, { name: departmentName, activityGroupId: departmentGroupId }); setDepartmentName(''); await reload(); setFeedback('Departamento salvo.') } catch (saveError) { setError(saveError instanceof Error ? saveError.message : 'Não foi possível salvar o departamento.') } finally { setBusy(false) }
  }

  const linkTeam = async () => {
    if (!client || !selectedTeamId || !selectedDepartmentId) return
    setBusy(true); setError(null)
    try { await linkTeamDepartment(client, selectedTeamId, selectedDepartmentId); await reload(); setFeedback('Equipe vinculada ao departamento.') } catch (saveError) { setError(saveError instanceof Error ? saveError.message : 'Não foi possível vincular a equipe.') } finally { setBusy(false) }
  }

  const saveNewActivity = async () => {
    if (!client || !activityGroupId || !activityName.trim()) return
    setBusy(true); setError(null)
    try { await saveActivity(client, { groupId: activityGroupId, name: activityName, sortOrder: (organization?.activities ?? []).length + 1, type: activityType }); setActivityName(''); await reload(); setFeedback('Atividade salva.') } catch (saveError) { setError(saveError instanceof Error ? saveError.message : 'Não foi possível salvar a atividade.') } finally { setBusy(false) }
  }

  const handleFile = async (file?: File) => {
    if (!file || !organization) return
    setError(null); setFeedback(null)
    try { const input = await parseOrganizationWorkbook(file); setPreview({ input, issues: validateOrganizationImport(input, { ...organization, people }) }) } catch (parseError) { setError(parseError instanceof Error ? parseError.message : 'Não foi possível ler a planilha.') }
  }

  const confirmImport = async () => {
    if (!client || !organization || !preview || preview.issues.length > 0) return
    setBusy(true); setError(null)
    try {
      const groups = new Map(organization.groups.map((group) => [group.name.toLocaleLowerCase(), group]))
      for (const row of preview.input.departments) { const group = groups.get(row.groupName.toLocaleLowerCase()); if (group) await saveDepartment(client, { name: row.name, activityGroupId: group.id }) }
      await reload()
      const fresh = await listOrganization(client)
      const freshDepartments = new Map(fresh.departments.map((department) => [department.name.toLocaleLowerCase(), department]))
      for (const row of preview.input.teams) {
        const supervisor = people.find((person) => person.email.toLocaleLowerCase() === row.supervisorEmail)
        const existing = fresh.teams.find((team) => team.name.toLocaleLowerCase() === row.name.toLocaleLowerCase())
        if (!supervisor) continue
        const teamId = await onlineTeamService.saveTeam({ id: existing?.id, name: row.name, supervisorId: supervisor.id, memberIds: [] })
        const department = freshDepartments.get(row.departmentName.toLocaleLowerCase())
        if (department) await linkTeamDepartment(client, teamId, department.id)
      }
      const afterTeams = await listOrganization(client)
      const teamsByName = new Map(afterTeams.teams.map((team) => [team.name.toLocaleLowerCase(), team]))
      for (const row of preview.input.collaborators) {
        const team = teamsByName.get(row.teamName.toLocaleLowerCase())
        const departmentId = team?.departmentId ?? null
        const id = await upsertPreregistration(client, { email: row.email, name: row.name, jobTitle: row.jobTitle, departmentId, teamId: team?.id ?? null })
        const existingProfile = people.find((person) => person.email.toLocaleLowerCase() === row.email)
        if (existingProfile) await applyPreregistrationToProfile(client, id, existingProfile.id)
      }
      setPreview(null); await reload(); setFeedback('Importação concluída. As linhas válidas foram processadas.')
    } catch (importError) { setError(importError instanceof Error ? importError.message : 'A importação foi interrompida.') } finally { setBusy(false) }
  }

  if (!organization) return <section className="rounded-2xl border ui-border ui-surface p-5"><h2 className="text-xl font-extrabold ui-heading">Organização e pré-cadastro</h2><p className="mt-3 text-sm ui-text-muted">{error ?? 'Carregando departamentos, atividades e pré-cadastros…'}</p></section>

  return <section className="space-y-5 rounded-2xl border ui-border ui-surface p-5" aria-labelledby="organization-management-title">
    <div><p className="ui-eyebrow text-xs font-bold uppercase tracking-[0.16em]">Cadastro mestre</p><h2 id="organization-management-title" className="mt-1 text-xl font-extrabold ui-heading">Departamentos, atividades e pré-cadastro</h2><p className="mt-2 text-sm ui-text-muted">O catálogo ainda não bloqueia apontamentos legados ou sem departamento.</p></div>
    {error && <p role="alert" className="ui-alert-danger rounded-xl p-3 text-sm">{error}</p>}{feedback && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{feedback}</p>}
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="rounded-xl border ui-border p-4"><h3 className="font-bold ui-heading">Novo departamento</h3><input aria-label="Nome do departamento" value={departmentName} onChange={(event) => setDepartmentName(event.target.value)} placeholder="Nome" className="mt-3 w-full ui-field rounded-xl px-3 py-2" /><select aria-label="Grupo do departamento" value={departmentGroupId} onChange={(event) => setDepartmentGroupId(event.target.value)} className="mt-2 w-full ui-field rounded-xl px-3 py-2">{organization.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select><button type="button" onClick={() => void saveNewDepartment()} disabled={isBusy || !departmentName.trim()} className="ui-button-primary mt-3 w-full">Salvar</button></div>
      <div className="rounded-xl border ui-border p-4"><h3 className="font-bold ui-heading">Vincular equipe</h3><select aria-label="Equipe" value={selectedTeamId} onChange={(event) => setSelectedTeamId(event.target.value)} className="mt-3 w-full ui-field rounded-xl px-3 py-2"><option value="">Equipe</option>{organization.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select><select aria-label="Departamento" value={selectedDepartmentId} onChange={(event) => setSelectedDepartmentId(event.target.value)} className="mt-2 w-full ui-field rounded-xl px-3 py-2"><option value="">Departamento</option>{organization.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select><button type="button" onClick={() => void linkTeam()} disabled={isBusy || !selectedTeamId || !selectedDepartmentId} className="ui-button-primary mt-3 w-full">Vincular</button></div>
      <div className="rounded-xl border ui-border p-4"><h3 className="font-bold ui-heading">Nova atividade</h3><input aria-label="Nome da atividade" value={activityName} onChange={(event) => setActivityName(event.target.value)} placeholder="Nome" className="mt-3 w-full ui-field rounded-xl px-3 py-2" /><select aria-label="Grupo da atividade" value={activityGroupId} onChange={(event) => setActivityGroupId(event.target.value)} className="mt-2 w-full ui-field rounded-xl px-3 py-2">{organization.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select><select aria-label="Tipo da atividade" value={activityType} onChange={(event) => setActivityType(event.target.value)} className="mt-2 w-full ui-field rounded-xl px-3 py-2"><option value="TRABALHO">Trabalho</option><option value="AUSENCIA_JUSTIFICADA">Ausência justificada</option><option value="FOLGA_DESCONTADA">Folga descontada</option></select><button type="button" onClick={() => void saveNewActivity()} disabled={isBusy || !activityName.trim()} className="ui-button-primary mt-3 w-full">Salvar</button></div>
    </div>
    <div className="rounded-xl border ui-border p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold ui-heading">Importar pré-cadastro</h3><p className="mt-1 text-sm ui-text-muted">A validação é linha a linha; a confirmação só fica disponível sem erros.</p></div><label className="ui-button-secondary cursor-pointer">Escolher .xlsx<input type="file" accept=".xlsx" className="hidden" onChange={(event) => void handleFile(event.target.files?.[0])} /></label></div>{preview && <div className="mt-4 space-y-3"><p className="text-sm ui-text-muted">{preview.input.collaborators.length} colaborador(es), {preview.input.teams.length} equipe(s), {preview.input.departments.length} departamento(s).</p>{preview.issues.length > 0 && <ul className="space-y-1 text-sm text-[var(--color-danger)]">{preview.issues.map((issue, index) => <li key={`${issue.sourceRow}-${issue.field}-${index}`}>Linha {issue.sourceRow} · {issue.field}: {issue.message}</li>)}</ul>}<button type="button" onClick={() => void confirmImport()} disabled={isBusy || preview.issues.length > 0} className="ui-button-primary">Confirmar importação</button></div>}</div>
    <div className="grid gap-5 lg:grid-cols-2"><div><h3 className="font-bold ui-heading">Atividades cadastradas ({organization.activities.length})</h3><ul className="mt-2 max-h-64 space-y-1 overflow-auto text-sm">{organization.activities.map((activity) => <li key={activity.id} className="flex justify-between gap-3 border-b ui-border py-2"><span>{activity.name}<small className="ml-2 ui-text-muted">{activity.groupName}</small></span><span className="ui-text-muted">{activity.type}</span></li>)}</ul></div><div><h3 className="font-bold ui-heading">Pré-cadastros pendentes ({organization.preregistrations.length})</h3><ul className="mt-2 max-h-64 space-y-1 overflow-auto text-sm">{organization.preregistrations.map((registration) => <li key={registration.id} className="flex items-center justify-between gap-3 border-b ui-border py-2"><span>{registration.fullName} · {registration.corporateEmail}</span><button type="button" onClick={() => { if (client) void removePreregistration(client, registration.id).then(reload).catch((removeError) => setError(removeError instanceof Error ? removeError.message : 'Não foi possível remover.')) }} className="text-xs font-bold text-[var(--color-danger)]">Remover</button></li>)}</ul></div></div>
  </section>
}
