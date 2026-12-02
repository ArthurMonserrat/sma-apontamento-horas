import { useEffect, useState } from 'react'
import { clearCorporatePeopleCache, getCorporateDataClient, listCorporatePeople, type CorporatePerson } from '../corporate/corporateData'
import { onlineTeamService } from '../teams/infrastructure/onlineTeamService'
import { applyPreregistrationToProfile, linkTeamDepartment, listOrganization, parseOrganizationWorkbook, removePreregistration, saveActivity, saveDepartment, upsertPreregistration, validateOrganizationImport, type OrganizationImport, type ImportIssue } from './infrastructure/organizationService'

type OrganizationState = Awaited<ReturnType<typeof listOrganization>>
type ImportResult = { sourceRow: number; entity: string; status: 'OK' | 'ERRO'; message: string }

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
  const [importResults, setImportResults] = useState<ImportResult[]>([])
  const [editingRegistrationId, setEditingRegistrationId] = useState<string | null>(null)
  const [editingRegistration, setEditingRegistration] = useState({ name: '', jobTitle: '', departmentId: '', teamId: '', departments: [] as Array<{ departmentId: string; unit: string | null }> })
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

  const setPersonDepartments = async (personId: string, departmentIds: string[]) => {
    if (!client) return
    setBusy(true); setError(null)
    try {
      const { error: saveError } = await client.rpc('banco1_set_profile_departments', { p_profile_id: personId, p_departments: departmentIds.map((departmentId) => ({ department_id: departmentId, unit: null })) })
      if (saveError) throw saveError
      clearCorporatePeopleCache(); await reload(); setFeedback('Departamento do colaborador atualizado.')
    } catch (saveError) { setError(saveError instanceof Error ? saveError.message : 'Não foi possível atualizar o departamento do colaborador.') } finally { setBusy(false) }
  }

  const saveNewActivity = async () => {
    if (!client || !activityGroupId || !activityName.trim()) return
    setBusy(true); setError(null)
    try { await saveActivity(client, { groupId: activityGroupId, name: activityName, sortOrder: (organization?.activities ?? []).length + 1, type: activityType }); setActivityName(''); await reload(); setFeedback('Atividade salva.') } catch (saveError) { setError(saveError instanceof Error ? saveError.message : 'Não foi possível salvar a atividade.') } finally { setBusy(false) }
  }

  const handleFile = async (file?: File) => {
    if (!file || !organization) return
    setError(null); setFeedback(null)
    try { const input = await parseOrganizationWorkbook(file); setPreview({ input, issues: validateOrganizationImport(input, { ...organization, people }) }); setImportResults([]) } catch (parseError) { setError(parseError instanceof Error ? parseError.message : 'Não foi possível ler a planilha.') }
  }

  const confirmImport = async () => {
    if (!client || !organization || !preview) return
    setBusy(true); setError(null)
    const results: ImportResult[] = []
    const issuesFor = (sourceRow: number) => preview.issues.filter((issue) => issue.sourceRow === sourceRow)
    const recordIssues = (sourceRow: number, entity: string) => issuesFor(sourceRow).forEach((issue) => results.push({ sourceRow, entity, status: 'ERRO', message: `${issue.field}: ${issue.message}` }))
    const runRow = async (sourceRow: number, entity: string, action: () => Promise<void>) => {
      try { await action(); results.push({ sourceRow, entity, status: 'OK', message: 'Processado.' }) } catch (rowError) { results.push({ sourceRow, entity, status: 'ERRO', message: rowError instanceof Error ? rowError.message : 'Falha ao processar a linha.' }) }
    }
    try {
      const groups = new Map(organization.groups.map((group) => [group.name.toLocaleLowerCase(), group]))
      const departmentIds = new Map(organization.departments.map((department) => [department.name.toLocaleLowerCase(), department.id]))
      for (const row of preview.input.departments) {
        const rowIssues = issuesFor(row.sourceRow)
        if (rowIssues.length > 0) { recordIssues(row.sourceRow, 'Departamento'); continue }
        const group = groups.get(row.groupName.toLocaleLowerCase())
        if (!group) { results.push({ sourceRow: row.sourceRow, entity: 'Departamento', status: 'ERRO', message: 'Grupo de atividades inexistente.' }); continue }
        await runRow(row.sourceRow, 'Departamento', async () => { const id = await saveDepartment(client, { id: departmentIds.get(row.name.toLocaleLowerCase()), name: row.name, activityGroupId: group.id }); departmentIds.set(row.name.toLocaleLowerCase(), id) })
      }
      const fresh = await listOrganization(client)
      for (const department of fresh.departments) departmentIds.set(department.name.toLocaleLowerCase(), department.id)
      const teamIds = new Map(fresh.teams.map((team) => [team.name.toLocaleLowerCase(), team.id]))
      for (const row of preview.input.teams) {
        const rowIssues = issuesFor(row.sourceRow)
        if (rowIssues.length > 0) { recordIssues(row.sourceRow, 'Equipe'); continue }
        const supervisor = people.find((person) => person.email.toLocaleLowerCase() === row.supervisorEmail)
        const departmentId = departmentIds.get(row.departmentName.toLocaleLowerCase())
        if (!supervisor || !departmentId) { results.push({ sourceRow: row.sourceRow, entity: 'Equipe', status: 'ERRO', message: !supervisor ? 'Supervisor sem cadastro corporativo.' : 'Departamento não encontrado.' }); continue }
        await runRow(row.sourceRow, 'Equipe', async () => { const teamId = await onlineTeamService.saveTeam({ id: teamIds.get(row.name.toLocaleLowerCase()), name: row.name, supervisorId: supervisor.id, memberIds: [] }); await linkTeamDepartment(client, teamId, departmentId); teamIds.set(row.name.toLocaleLowerCase(), teamId) })
      }
      const afterTeams = await listOrganization(client)
      for (const team of afterTeams.teams) teamIds.set(team.name.toLocaleLowerCase(), team.id)
      const departmentIdsByName = new Map(afterTeams.departments.map((department) => [department.name.toLocaleLowerCase(), department.id]))
      const departmentByTeamId = new Map(afterTeams.teams.map((team) => [team.id, team.departmentId]))
      const collaboratorsByEmail = new Map<string, typeof preview.input.collaborators>()
      for (const row of preview.input.collaborators) collaboratorsByEmail.set(row.email, [...(collaboratorsByEmail.get(row.email) ?? []), row])
      for (const rows of collaboratorsByEmail.values()) {
        const rowIssues = rows.flatMap((row) => issuesFor(row.sourceRow))
        if (rowIssues.length > 0) { for (const row of rows) recordIssues(row.sourceRow, 'Colaborador'); continue }
        const first = rows[0]
        const departmentLinks = rows.map((row) => ({ departmentId: departmentIdsByName.get(row.departmentName.toLocaleLowerCase()) ?? (row.teamName ? departmentByTeamId.get(teamIds.get(row.teamName.toLocaleLowerCase()) ?? '') ?? null : null), unit: row.unit || null })).filter((link): link is { departmentId: string; unit: string | null } => Boolean(link.departmentId))
        await runRow(first.sourceRow, 'Colaborador', async () => { const id = await upsertPreregistration(client, { email: first.email, name: first.name, jobTitle: first.jobTitle, requestedRole: first.requestedRole, departments: departmentLinks, teamId: first.teamName ? teamIds.get(first.teamName.toLocaleLowerCase()) ?? null : null }); const existingProfile = people.find((person) => person.email.toLocaleLowerCase() === first.email); if (existingProfile) await applyPreregistrationToProfile(client, id, existingProfile.id) })
        for (const row of rows.slice(1)) results.push({ sourceRow: row.sourceRow, entity: 'Vínculo', status: 'OK', message: 'Incluído no mesmo pré-cadastro da pessoa.' })
      }
      setImportResults(results); await reload(); setFeedback('Importação concluída. As linhas válidas foram processadas; as demais estão listadas abaixo.')
    } catch (importError) { setImportResults(results); setError(importError instanceof Error ? importError.message : 'A importação foi interrompida.') } finally { setBusy(false) }
  }

  const startEditingRegistration = (registration: OrganizationState['preregistrations'][number]) => { setEditingRegistrationId(registration.id); setEditingRegistration({ name: registration.fullName, jobTitle: registration.jobTitle ?? '', departmentId: registration.departmentId ?? '', teamId: registration.teamId ?? '', departments: registration.departments }) }
  const saveEditedRegistration = async () => {
    if (!client || !organization || !editingRegistrationId) return
    setBusy(true); setError(null)
    try { const registration = organization.preregistrations.find((item) => item.id === editingRegistrationId); if (!registration) return; await upsertPreregistration(client, { id: registration.id, email: registration.corporateEmail, name: editingRegistration.name, jobTitle: editingRegistration.jobTitle, requestedRole: registration.requestedRole, departmentId: editingRegistration.departmentId || null, teamId: editingRegistration.teamId || null, departments: editingRegistration.departments.length ? editingRegistration.departments : (editingRegistration.departmentId ? [{ departmentId: editingRegistration.departmentId, unit: null }] : []) }); setEditingRegistrationId(null); await reload(); setFeedback('Pré-cadastro atualizado.') } catch (saveError) { setError(saveError instanceof Error ? saveError.message : 'Não foi possível atualizar o pré-cadastro.') } finally { setBusy(false) }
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
    <div className="rounded-xl border ui-border p-4"><h3 className="font-bold ui-heading">Departamentos dos colaboradores</h3><p className="mt-1 text-sm ui-text-muted">Uma pessoa pode pertencer a vários departamentos. Equipes existentes continuam opcionais e não são criadas pela importação.</p><div className="mt-3 max-h-64 overflow-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b ui-border"><th className="py-2 pr-3">Colaborador</th><th className="py-2 pr-3">Equipe legada</th><th className="py-2">Departamentos</th></tr></thead><tbody>{people.map((person) => <tr key={person.id} className="border-b ui-border"><td className="py-2 pr-3">{person.name}</td><td className="py-2 pr-3">{person.teamName ?? 'Não definida'}</td><td className="py-2"><div className="flex flex-wrap gap-x-3 gap-y-1">{organization.departments.map((department) => { const selected = (person.departmentIds ?? []).includes(department.id); const next = selected ? (person.departmentIds ?? []).filter((id) => id !== department.id) : [...(person.departmentIds ?? []), department.id]; return <label key={department.id} className="inline-flex items-center gap-1 text-xs"><input type="checkbox" checked={selected} onChange={() => void setPersonDepartments(person.id, next)} disabled={isBusy} />{department.name}</label> })}</div></td></tr>)}</tbody></table></div></div>
    <div className="rounded-xl border ui-border p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-bold ui-heading">Importar pré-cadastro</h3><p className="mt-1 text-sm ui-text-muted">A validação é linha a linha; as 208 linhas de vínculo podem formar 205 pessoas. A aba Contratos é ignorada e nenhuma equipe é criada.</p></div><label className="ui-button-secondary cursor-pointer">Escolher .xlsx<input type="file" accept=".xlsx" className="hidden" onChange={(event) => void handleFile(event.target.files?.[0])} /></label></div>{preview && <div className="mt-4 space-y-3"><p className="text-sm ui-text-muted">{preview.input.collaborators.length} vínculo(s), {new Set(preview.input.collaborators.map((row) => row.email)).size} pessoa(s), {preview.input.departments.length} departamento(s).</p>{preview.issues.length > 0 && <ul className="space-y-1 text-sm text-[var(--color-danger)]">{preview.issues.map((issue, index) => <li key={`${issue.sourceRow}-${issue.field}-${index}`}>Linha {issue.sourceRow} · {issue.field}: {issue.message}</li>)}</ul>}<button type="button" onClick={() => void confirmImport()} disabled={isBusy} className="ui-button-primary">Confirmar linhas válidas</button></div>}{importResults.length > 0 && <div className="mt-4 overflow-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b ui-border"><th className="py-2 pr-3">Linha</th><th className="py-2 pr-3">Entidade</th><th className="py-2 pr-3">Resultado</th><th className="py-2">Mensagem</th></tr></thead><tbody>{importResults.map((result, index) => <tr key={`${result.sourceRow}-${result.entity}-${index}`} className="border-b ui-border"><td className="py-2 pr-3">{result.sourceRow}</td><td className="py-2 pr-3">{result.entity}</td><td className="py-2 pr-3">{result.status}</td><td className="py-2">{result.message}</td></tr>)}</tbody></table></div>}</div>
    <div className="grid gap-5 lg:grid-cols-2"><div><h3 className="font-bold ui-heading">Atividades cadastradas ({organization.activities.length})</h3><ul className="mt-2 max-h-64 space-y-1 overflow-auto text-sm">{organization.activities.map((activity) => <li key={activity.id} className="flex justify-between gap-3 border-b ui-border py-2"><span>{activity.name}<small className="ml-2 ui-text-muted">{activity.groupName}</small></span><span className="ui-text-muted">{activity.type}</span></li>)}</ul></div><div><h3 className="font-bold ui-heading">Pré-cadastros pendentes ({organization.preregistrations.length})</h3><ul className="mt-2 max-h-64 space-y-2 overflow-auto text-sm">{organization.preregistrations.map((registration) => <li key={registration.id} className="border-b ui-border py-2"><div className="flex items-center justify-between gap-3"><span>{registration.fullName} · {registration.corporateEmail}</span><span className="flex gap-3"><button type="button" onClick={() => startEditingRegistration(registration)} className="text-xs font-bold ui-text">Editar</button><button type="button" onClick={() => { if (client) void removePreregistration(client, registration.id).then(reload).catch((removeError) => setError(removeError instanceof Error ? removeError.message : 'Não foi possível remover.')) }} className="text-xs font-bold text-[var(--color-danger)]">Remover</button></span></div>{editingRegistrationId === registration.id && <div className="mt-3 grid gap-2 sm:grid-cols-2"><input aria-label="Nome do pré-cadastro" value={editingRegistration.name} onChange={(event) => setEditingRegistration((current) => ({ ...current, name: event.target.value }))} className="ui-field rounded-xl px-3 py-2" /><input aria-label="Cargo do pré-cadastro" value={editingRegistration.jobTitle} onChange={(event) => setEditingRegistration((current) => ({ ...current, jobTitle: event.target.value }))} className="ui-field rounded-xl px-3 py-2" /><select aria-label="Departamento do pré-cadastro" value={editingRegistration.departmentId} onChange={(event) => setEditingRegistration((current) => ({ ...current, departmentId: event.target.value }))} className="ui-field rounded-xl px-3 py-2"><option value="">Sem departamento</option>{organization.departments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}</select><select aria-label="Equipe do pré-cadastro" value={editingRegistration.teamId} onChange={(event) => setEditingRegistration((current) => ({ ...current, teamId: event.target.value }))} className="ui-field rounded-xl px-3 py-2"><option value="">Sem equipe</option>{organization.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select><span className="flex gap-2 sm:col-span-2"><button type="button" onClick={() => void saveEditedRegistration()} disabled={isBusy} className="ui-button-primary">Salvar edição</button><button type="button" onClick={() => setEditingRegistrationId(null)} className="ui-button-secondary">Cancelar</button></span></div>}</li>)}</ul></div></div>
  </section>
}
