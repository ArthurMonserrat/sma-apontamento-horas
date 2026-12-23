import { useCallback, useEffect, useMemo, useState } from 'react'
import { clearCorporatePeopleCache, getCorporateDataClient, listCorporatePeople, type CorporatePerson } from '../corporate/corporateData'
import { getCorporateUserId } from '../corporate/corporateData'
import { onlineTeamService, type OnlineTeam, type PendingPreregisteredPerson } from '../teams/infrastructure/onlineTeamService'
import { listOrganization, previewPersonAccessChange, saveActivity, saveDepartment, updatePersonAccess, type Banco1AccessRole, type PersonAccessPreview } from './infrastructure/organizationService'
import { withTimeout } from '../../shared/lib/withTimeout'
import { ContractualWorkloadEditor } from './ContractualWorkloadEditor'

type OrganizationState = Awaited<ReturnType<typeof listOrganization>>
type PersonRow = { id: string; name: string; email: string; jobTitle: string | null; departments: Array<{ id: string; name: string; unit: string | null }>; teams: string[]; access: string; pending: boolean; profile?: CorporatePerson; registration?: PendingPreregisteredPerson }
const accessLabel = (person: CorporatePerson) => person.role === 'diretor' ? 'Diretoria' : person.role === 'supervisor' ? 'Supervisão' : 'Colaborador'

export function OrganizationManagementPanel() {
  const [organization, setOrganization] = useState<OrganizationState | null>(null)
  const [people, setPeople] = useState<CorporatePerson[]>([])
  const [pending, setPending] = useState<PendingPreregisteredPerson[]>([])
  const [teams, setTeams] = useState<OnlineTeam[]>([])
  const [profileUnits, setProfileUnits] = useState<Record<string, Record<string, string | null>>>({})
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setLoading] = useState(true)
  const [feedback, setFeedback] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [departmentName, setDepartmentName] = useState('')
  const [departmentGroupId, setDepartmentGroupId] = useState('')
  const [activityName, setActivityName] = useState('')
  const [activityGroupId, setActivityGroupId] = useState('')
  const [activityType, setActivityType] = useState('TRABALHO')
  const [activitySearch, setActivitySearch] = useState('')
  const [selectedActivityGroup, setSelectedActivityGroup] = useState('')
  const [personSearch, setPersonSearch] = useState('')
  const [departmentFilter, setDepartmentFilter] = useState('ALL')
  const [teamFilter, setTeamFilter] = useState('ALL')
  const [accessFilter, setAccessFilter] = useState('ALL')
  const [onlyNoTeam, setOnlyNoTeam] = useState(false)
  const [editing, setEditing] = useState<PersonRow | null>(null)
  const [editDepartments, setEditDepartments] = useState<Array<{ id: string; unit: string | null }>>([])
  const [accessEditing, setAccessEditing] = useState<PersonRow | null>(null)
  const [contractEditing, setContractEditing] = useState<PersonRow | null>(null)
  const [newAccess, setNewAccess] = useState<Banco1AccessRole>('colaborador')
  const [accessPreview, setAccessPreview] = useState<PersonAccessPreview | null>(null)

  const client = getCorporateDataClient()
  const reload = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      if (!client) throw new Error('Sessão corporativa indisponível. Entre novamente e tente carregar a organização.')
      const [loadedOrganization, loadedPeople, loadedPending, loadedProfileLinks] = await withTimeout(Promise.all([
        listOrganization(client), listCorporatePeople(), onlineTeamService.listPendingPreregisteredPeopleForTeams(),
        client.from('banco1_profile_departments').select('profile_id,department_id,unit,active,effective_to').eq('active', true).is('effective_to', null),
      ]), 15_000, 'O carregamento de departamentos e atividades demorou mais que o esperado. Verifique sua conexão e tente novamente.')
      if (loadedProfileLinks.error) throw loadedProfileLinks.error
      const loadedTeams = await withTimeout(onlineTeamService.listTeams(loadedPeople, loadedPending), 15_000, 'O carregamento das equipes demorou mais que o esperado. Verifique sua conexão e tente novamente.')
      const units: Record<string, Record<string, string | null>> = {}
      for (const row of (loadedProfileLinks.data ?? []) as Array<{ profile_id: string; department_id: string; unit: string | null }>) {
        units[row.profile_id] ??= {}
        units[row.profile_id][row.department_id] = row.unit
      }
      setOrganization(loadedOrganization); setPeople(loadedPeople); setPending(loadedPending); setTeams(loadedTeams); setProfileUnits(units)
      setDepartmentGroupId((current) => current || loadedOrganization.groups[0]?.id || '')
      setActivityGroupId((current) => current || loadedOrganization.groups[0]?.id || '')
      setSelectedActivityGroup((current) => current || loadedOrganization.groups[0]?.id || '')
    } catch (cause) {
      console.error('[Departamentos e atividades] Falha ao carregar dados', cause)
      setError(cause instanceof Error ? cause.message : 'Não foi possível carregar departamentos e atividades.')
    } finally {
      setLoading(false)
    }
  }, [client])

  useEffect(() => {
    void reload()
  }, [reload])

  const rows = useMemo<PersonRow[]>(() => {
    const activeRows = people.map((person) => ({
      id: person.id, name: person.name, email: person.email, jobTitle: person.jobTitle,
      departments: (person.departmentIds ?? []).map((id, index) => ({ id, name: person.departmentNames?.[index] ?? organization?.departments.find((item) => item.id === id)?.name ?? 'Departamento', unit: profileUnits[person.id]?.[id] ?? null })),
      teams: teams.filter((team) => team.members.some((member) => member.id === person.id)).map((team) => team.name),
      access: accessLabel(person), pending: false, profile: person,
    }))
    const pendingRows = pending.map((person) => ({
      id: person.id, name: person.name, email: person.email, jobTitle: person.jobTitle,
      departments: person.departmentIds.map((id) => ({ id, name: organization?.departments.find((item) => item.id === id)?.name ?? 'Departamento', unit: null })),
      teams: (person.teamIds ?? (person.teamId ? [person.teamId] : [])).map((id) => teams.find((team) => team.id === id)?.name).filter((name): name is string => Boolean(name)),
      access: person.requestedRole === 'diretor' ? 'Diretoria' : person.requestedRole === 'supervisor' ? 'Supervisão' : 'Colaborador', pending: true, registration: person,
    }))
    return [...activeRows, ...pendingRows].sort((a, b) => a.name.localeCompare(b.name, 'pt-BR'))
  }, [organization?.departments, people, pending, profileUnits, teams])

  const filteredPeople = rows.filter((person) => {
    const query = personSearch.trim().toLocaleLowerCase('pt-BR')
    return (!query || `${person.name} ${person.email} ${person.jobTitle ?? ''}`.toLocaleLowerCase('pt-BR').includes(query))
      && (departmentFilter === 'ALL' || person.departments.some((department) => department.id === departmentFilter))
      && (teamFilter === 'ALL' || (teamFilter === 'NONE' ? person.teams.length === 0 : person.teams.some((team) => team === teamFilter)))
      && (accessFilter === 'ALL' || person.access === accessFilter)
      && (!onlyNoTeam || person.teams.length === 0)
  })

  const saveNewDepartment = async () => {
    if (!client || !departmentName.trim() || !departmentGroupId) return
    setBusy(true); setError(null)
    try { await saveDepartment(client, { name: departmentName, activityGroupId: departmentGroupId }); setDepartmentName(''); await reload(); setFeedback('Departamento salvo.') }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível salvar o departamento.') } finally { setBusy(false) }
  }

  const saveNewActivity = async () => {
    if (!client || !activityGroupId || !activityName.trim()) return
    setBusy(true); setError(null)
    try { await saveActivity(client, { groupId: activityGroupId, name: activityName, sortOrder: (organization?.activities ?? []).filter((item) => item.groupId === activityGroupId).length + 1, type: activityType }); setActivityName(''); await reload(); setFeedback('Atividade salva.') }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível salvar a atividade.') } finally { setBusy(false) }
  }

  const openDepartmentEditor = (person: PersonRow) => {
    setEditing(person)
    setEditDepartments(person.departments.map(({ id, unit }) => ({ id, unit })))
  }
  const openAccessEditor = (person: PersonRow) => {
    setAccessEditing(person)
    setNewAccess(person.profile?.role ?? person.registration?.requestedRole ?? 'colaborador')
    setAccessPreview(null)
    setError(null)
  }
  const continueAccessChange = async () => {
    if (!client || !accessEditing) return
    setBusy(true); setError(null)
    try {
      const preview = await previewPersonAccessChange(client, accessEditing.id, accessEditing.pending, newAccess)
      setAccessPreview(preview)
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível verificar a alteração de acesso.') } finally { setBusy(false) }
  }
  const confirmAccessChange = async () => {
    if (!client || !accessEditing || !accessPreview) return
    setBusy(true); setError(null)
    try {
      await updatePersonAccess(client, accessEditing.id, accessEditing.pending, newAccess)
      clearCorporatePeopleCache(); setAccessEditing(null); setAccessPreview(null); await reload(); setFeedback('Acesso atualizado.')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível alterar o acesso.') } finally { setBusy(false) }
  }
  const toggleDepartment = (departmentId: string) => setEditDepartments((current) => current.some((item) => item.id === departmentId) ? current.filter((item) => item.id !== departmentId) : [...current, { id: departmentId, unit: null }])
  const savePersonDepartments = async () => {
    if (!client || !editing) return
    setBusy(true); setError(null)
    try {
      if (editing.profile) {
        const { error: saveError } = await client.rpc('banco1_set_profile_departments', { p_profile_id: editing.id, p_departments: editDepartments.map(({ id, unit }) => ({ department_id: id, unit })) })
        if (saveError) throw saveError
      } else if (editing.registration) {
        const row = editing.registration
        const { error: saveError } = await client.rpc('banco1_set_preregistration_departments', { p_preregistration_id: row.id, p_departments: editDepartments.map(({ id, unit }) => ({ department_id: id, unit })) })
        if (saveError) throw saveError
      }
      clearCorporatePeopleCache(); setEditing(null); await reload(); setFeedback('Departamentos atualizados.')
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Não foi possível atualizar os departamentos.') } finally { setBusy(false) }
  }

  if (!organization) return <section className="rounded-2xl border ui-border ui-surface p-5"><h2 className="text-xl font-extrabold ui-heading">Departamentos e atividades</h2>{error ? <div className="mt-3 flex flex-wrap items-center gap-3" role="alert"><p className="text-sm ui-text-muted">{error}</p><button type="button" onClick={() => void reload()} disabled={isLoading} className="ui-button-secondary px-3 py-1.5 text-sm">{isLoading ? 'Tentando…' : 'Tentar novamente'}</button></div> : <p className="mt-3 text-sm ui-text-muted">Carregando departamentos e atividades…</p>}</section>

  const activities = organization.activities.filter((activity) => activity.groupId === selectedActivityGroup && activity.name.toLocaleLowerCase('pt-BR').includes(activitySearch.trim().toLocaleLowerCase('pt-BR')))
  return <section className="space-y-5 rounded-2xl border ui-border ui-surface p-5" aria-labelledby="organization-management-title">
    <div><h2 id="organization-management-title" className="text-xl font-extrabold ui-heading">Departamentos e atividades</h2><p className="mt-2 text-sm ui-text-muted">Organize as áreas e as atividades disponíveis nos apontamentos.</p></div>
    {error && <p role="alert" className="ui-alert-danger rounded-xl p-3 text-sm">{error}</p>}{feedback && <p role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-900">{feedback}</p>}
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
      <div className="rounded-xl border ui-border p-4"><h3 className="font-bold ui-heading">Novo departamento</h3><input aria-label="Nome do departamento" value={departmentName} onChange={(event) => setDepartmentName(event.target.value)} placeholder="Nome" className="mt-3 w-full ui-field rounded-xl px-3 py-2" /><select aria-label="Grupo do departamento" value={departmentGroupId} onChange={(event) => setDepartmentGroupId(event.target.value)} className="mt-2 w-full ui-field rounded-xl px-3 py-2">{organization.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select><button type="button" onClick={() => void saveNewDepartment()} disabled={busy || !departmentName.trim()} className="ui-button-primary mt-3 w-full">Salvar</button><ul className="mt-4 space-y-2 text-sm">{organization.departments.map((department) => <li key={department.id} className="flex justify-between gap-3 border-b ui-border py-2"><span>{department.name}</span><small className="ui-text-muted">{organization.groups.find((group) => group.id === department.activityGroupId)?.name}</small></li>)}</ul></div>
      <div className="rounded-xl border ui-border p-4"><div className="flex flex-wrap items-start justify-between gap-4"><div><h3 className="font-bold ui-heading">Atividades cadastradas</h3><div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="Grupos de atividades">{organization.groups.map((group) => { const count = organization.activities.filter((item) => item.groupId === group.id && item.active).length; return <button key={group.id} type="button" role="tab" aria-selected={selectedActivityGroup === group.id} onClick={() => setSelectedActivityGroup(group.id)} className={`rounded-full border px-3 py-1.5 text-sm font-semibold ${selectedActivityGroup === group.id ? 'ui-button-primary' : 'ui-button-secondary'}`}>{group.name} ({count})</button> })}</div></div><div className="w-full max-w-xs"><h4 className="text-sm font-bold ui-heading">Nova atividade</h4><input aria-label="Nome da atividade" value={activityName} onChange={(event) => setActivityName(event.target.value)} placeholder="Nome da atividade" className="mt-2 w-full ui-field rounded-xl px-3 py-2" /><div className="mt-2 flex gap-2"><select aria-label="Grupo da atividade" value={activityGroupId} onChange={(event) => setActivityGroupId(event.target.value)} className="min-w-0 flex-1 ui-field rounded-xl px-3 py-2">{organization.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select><select aria-label="Tipo da atividade" value={activityType} onChange={(event) => setActivityType(event.target.value)} className="min-w-0 flex-1 ui-field rounded-xl px-3 py-2"><option value="TRABALHO">Trabalho</option><option value="AUSENCIA_JUSTIFICADA">Ausência justificada</option><option value="FOLGA_DESCONTADA">Folga descontada</option></select></div><button type="button" onClick={() => void saveNewActivity()} disabled={busy || !activityName.trim()} className="ui-button-primary mt-2 w-full">Adicionar atividade</button></div></div><input aria-label="Buscar atividades" value={activitySearch} onChange={(event) => setActivitySearch(event.target.value)} placeholder="Buscar atividade" className="mt-4 w-full ui-field rounded-xl px-3 py-2" /><ul className="mt-2 max-h-80 overflow-auto text-sm">{activities.map((activity) => <li key={activity.id} className="flex items-center justify-between gap-4 border-b ui-border py-2"><span>{activity.name}{!activity.active && <small className="ml-2 ui-text-muted">Inativa</small>}</span><span className="whitespace-nowrap text-xs ui-text-muted">{activity.type === 'AUSENCIA_JUSTIFICADA' ? 'Ausência justificada' : activity.type === 'FOLGA_DESCONTADA' ? 'Folga descontada' : 'Trabalho'}</span></li>)}{activities.length === 0 && <li className="py-4 ui-text-muted">Nenhuma atividade neste grupo.</li>}</ul></div>
    </div>
    <div className="rounded-xl border ui-border p-4"><div className="flex flex-wrap items-end justify-between gap-3"><div><h3 className="font-bold ui-heading">Pessoas e departamentos ({filteredPeople.length})</h3><p className="mt-1 text-sm ui-text-muted">Perfis ativos e pessoas aguardando primeiro acesso.</p></div><input aria-label="Buscar pessoas" value={personSearch} onChange={(event) => setPersonSearch(event.target.value)} placeholder="Buscar por nome, e-mail ou cargo" className="w-full max-w-sm ui-field rounded-xl px-3 py-2" /></div><div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-4"><select aria-label="Filtrar por departamento" value={departmentFilter} onChange={(event) => setDepartmentFilter(event.target.value)} className="ui-field rounded-xl px-3 py-2"><option value="ALL">Todos os departamentos</option>{organization.departments.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select><select aria-label="Filtrar por equipe" value={teamFilter} onChange={(event) => setTeamFilter(event.target.value)} className="ui-field rounded-xl px-3 py-2"><option value="ALL">Todas as equipes</option><option value="NONE">Sem equipe</option>{teams.map((item) => <option key={item.id} value={item.name}>{item.name}</option>)}</select><select aria-label="Filtrar por acesso" value={accessFilter} onChange={(event) => setAccessFilter(event.target.value)} className="ui-field rounded-xl px-3 py-2"><option value="ALL">Todos os acessos</option><option>Colaborador</option><option>Supervisão</option><option>Diretoria</option></select><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyNoTeam} onChange={(event) => setOnlyNoTeam(event.target.checked)} />Sem equipe</label></div><div className="mt-3 max-h-[32rem] overflow-auto"><table className="w-full min-w-[850px] text-left text-sm"><thead className="sticky top-0 ui-surface"><tr className="border-b ui-border"><th className="py-2 pr-3">Nome</th><th className="py-2 pr-3">Departamento(s)</th><th className="py-2 pr-3">Cargo</th><th className="py-2 pr-3">Equipe(s)</th><th className="py-2 pr-3">Acesso</th><th className="py-2">Ação</th></tr></thead><tbody>{filteredPeople.map((person) => <tr key={`${person.pending ? 'pending' : 'profile'}:${person.id}`} className="border-b ui-border"><td className="py-2 pr-3"><span className="font-semibold">{person.name}</span>{person.pending && <small className="ml-2 text-xs ui-text-muted">aguardando primeiro acesso</small>}<small className="block ui-text-muted">{person.email}</small></td><td className="py-2 pr-3">{person.departments.map((department) => `${department.name}${department.unit ? ` (${department.unit})` : ''}`).join(', ') || 'Sem departamento'}</td><td className="py-2 pr-3">{person.jobTitle ?? '—'}</td><td className="py-2 pr-3">{person.teams.join(', ') || 'Sem equipe'}</td><td className="py-2 pr-3">{person.access}</td><td className="py-2"><div className="flex flex-wrap gap-2"><button type="button" onClick={() => openDepartmentEditor(person)} className="ui-button-secondary px-3 py-1.5 text-xs">Alterar departamento</button><button type="button" onClick={() => openAccessEditor(person)} className="ui-button-secondary px-3 py-1.5 text-xs">Alterar acesso</button><button type="button" onClick={() => setContractEditing(person)} className="ui-button-secondary px-3 py-1.5 text-xs">Carga contratual</button></div></td></tr>)}</tbody></table></div></div>
    {editing && <div role="dialog" aria-modal="true" aria-labelledby="edit-department-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><div className="w-full max-w-md rounded-2xl ui-surface p-5 shadow-xl"><div className="flex items-start justify-between"><div><h3 id="edit-department-title" className="text-lg font-bold ui-heading">Departamentos de {editing.name}</h3><p className="mt-1 text-sm ui-text-muted">A remoção registra a vigência e retira a pessoa das equipes daquele departamento.</p></div><button type="button" aria-label="Fechar" onClick={() => setEditing(null)}>×</button></div><div className="mt-4 space-y-3">{organization.departments.filter((item) => item.active).map((department) => { const selected = editDepartments.find((item) => item.id === department.id); return <div key={department.id} className="rounded-xl border ui-border p-3"><label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={Boolean(selected)} onChange={() => toggleDepartment(department.id)} />{department.name}</label>{selected && /projetos/i.test(department.name) && <select aria-label={`Unidade de ${department.name}`} value={selected.unit ?? ''} onChange={(event) => setEditDepartments((current) => current.map((item) => item.id === department.id ? { ...item, unit: event.target.value || null } : item))} className="mt-2 w-full ui-field rounded-lg px-3 py-2"><option value="">Unidade não definida</option><option value="BH">BH</option><option value="VIX">VIX</option></select>}</div> })}</div><div className="mt-5 flex justify-end gap-2"><button type="button" className="ui-button-secondary" onClick={() => setEditing(null)}>Cancelar</button><button type="button" className="ui-button-primary" disabled={busy} onClick={() => void savePersonDepartments()}>Salvar</button></div></div></div>}
    {accessEditing && <div role="dialog" aria-modal="true" aria-labelledby="edit-access-title" className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"><div className="w-full max-w-sm rounded-2xl ui-surface p-5 shadow-xl"><div className="flex items-start justify-between gap-3"><div><h3 id="edit-access-title" className="text-lg font-bold ui-heading">Alterar acesso</h3><p className="mt-1 text-sm ui-text-muted">{accessEditing.name}{accessEditing.pending ? ' · aplicado no primeiro login' : ''}</p></div><button type="button" aria-label="Fechar" onClick={() => { setAccessEditing(null); setAccessPreview(null); setError(null) }}>×</button></div>{error && <p role="alert" className="ui-alert-danger mt-3 rounded-xl p-3 text-sm">{error}</p>}<label className="mt-4 block text-sm font-semibold">Nível de acesso<select aria-label="Novo acesso" value={newAccess} onChange={(event) => { setNewAccess(event.target.value as Banco1AccessRole); setAccessPreview(null) }} className="ui-field mt-1 w-full rounded-lg px-3 py-2">{(['colaborador', 'supervisor', 'diretor'] as const).map((role) => <option key={role} value={role} disabled={accessEditing.profile?.id === getCorporateUserId() && accessEditing.profile.role === 'diretor' && role !== 'diretor'}>{role === 'colaborador' ? 'Colaborador' : role === 'supervisor' ? 'Supervisor' : 'Diretoria'}</option>)}</select></label>{accessEditing.profile?.id === getCorporateUserId() && accessEditing.profile.role === 'diretor' && <p className="mt-2 text-xs ui-text-muted">Você não pode remover seu próprio acesso de diretoria.</p>}{accessPreview && <div className="mt-3 rounded-xl border ui-border p-3"><p className="text-sm">Confirma alterar de <strong>{accessPreview.previousRole}</strong> para <strong>{accessPreview.newRole}</strong>?</p>{accessPreview.teams.length > 0 && <div className="mt-2 text-sm"><p className="font-semibold">Atenção: estas equipes ficarão sem este supervisor. Nenhum vínculo será removido automaticamente:</p><ul className="mt-1 list-inside list-disc">{accessPreview.teams.map((team) => <li key={`${team.id}:${team.assignment}`}>{team.name}</li>)}</ul></div>}</div>}<div className="mt-5 flex justify-end gap-2"><button type="button" className="ui-button-secondary px-3 py-1.5" onClick={() => { setAccessEditing(null); setAccessPreview(null); setError(null) }}>Cancelar</button>{accessPreview ? <button type="button" className="ui-button-primary px-3 py-1.5" disabled={busy} onClick={() => void confirmAccessChange()}>Confirmar alteração</button> : <button type="button" className="ui-button-primary px-3 py-1.5" disabled={busy || newAccess === (accessEditing.profile?.role ?? accessEditing.registration?.requestedRole) || (accessEditing.profile?.id === getCorporateUserId() && accessEditing.profile.role === 'diretor' && newAccess !== 'diretor')} onClick={() => void continueAccessChange()}>{busy ? 'Verificando…' : 'Continuar'}</button>}</div></div></div>}
    {contractEditing && <ContractualWorkloadEditor person={{ id: contractEditing.id, name: contractEditing.name, jobTitle: contractEditing.jobTitle, pending: contractEditing.pending }} onClose={() => setContractEditing(null)} onSaved={() => { setContractEditing(null); setFeedback('Carga contratual salva e adicionada ao histórico.') }} />}
  </section>
}
