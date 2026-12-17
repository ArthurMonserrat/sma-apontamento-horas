import { useCallback, useEffect, useMemo, useState } from 'react'
import type { CorporatePerson } from '../corporate/corporateData'
import { onlineTeamService, type OnlineTeam, type OnlineTeamService, type PendingPreregisteredPerson, type TeamDepartment } from './infrastructure/onlineTeamService'
import { withTimeout } from '../../shared/lib/withTimeout'

type FormState = {
  id?: string
  name: string
  supervisorId: string
  coSupervisorIds: string[]
  memberIds: string[]
  departmentId: string
  pendingPreregistrationIds: string[]
}

const emptyForm: FormState = { name: '', supervisorId: '', coSupervisorIds: [], memberIds: [], departmentId: '', pendingPreregistrationIds: [] }

const roleLabel: Record<CorporatePerson['role'], string> = {
  colaborador: 'Colaborador',
  supervisor: 'Supervisor',
  diretor: 'Diretoria',
}

const JOB_TITLE_OPTIONS = ['Engenheiro', 'Projetista', 'Desenhista', 'Estagiário', 'Estagiário 4h']

function JobTitleSelect({ person, disabled, onChange }: { person: CorporatePerson; disabled: boolean; onChange: (person: CorporatePerson, jobTitle: string) => void }) {
  const current = person.jobTitle ?? ''
  return (
    <select
      aria-label={`Cargo de ${person.name}`}
      value={current}
      disabled={disabled}
      onChange={(event) => onChange(person, event.target.value)}
      className="rounded-lg border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-2 py-1 text-xs font-semibold text-[var(--color-text)]"
    >
      <option value="">Sem cargo</option>
      {JOB_TITLE_OPTIONS.map((title) => <option key={title} value={title}>{title}</option>)}
      {current && !JOB_TITLE_OPTIONS.includes(current) && <option value={current}>{current}</option>}
    </select>
  )
}

const inputClassName = 'mt-1 w-full rounded-xl border border-[var(--color-border)] bg-[var(--color-surface-subtle)] px-3 py-2 text-sm font-semibold text-[var(--color-text)] outline-none focus:border-[var(--color-primary)] focus:ring-2 focus:ring-[var(--color-primary)]/20'

/** A diretoria organiza supervisões, departamentos e pessoas da equipe. */
export function OnlineTeamsPanel({ service = onlineTeamService, onExportTeam, isExporting = false }: {
  service?: OnlineTeamService
  /** Exporta as horas da supervisão no mês/ano escolhido na página. */
  onExportTeam?: (team: OnlineTeam) => void
  isExporting?: boolean
}) {
  const [teams, setTeams] = useState<OnlineTeam[]>([])
  const [people, setPeople] = useState<CorporatePerson[]>([])
  const [pendingPeople, setPendingPeople] = useState<PendingPreregisteredPerson[]>([])
  const [departments, setDepartments] = useState<TeamDepartment[]>([])
  const [isLoading, setLoading] = useState(true)
  const [isSaving, setSaving] = useState(false)
  const [form, setForm] = useState<FormState | null>(null)
  const [personSearch, setPersonSearch] = useState('')
  const [supervisorSearch, setSupervisorSearch] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const [loadedPeople, loadedPendingPeople, loadedDepartments, loadedTeams] = await withTimeout((async () => {
        const loadedPeople = await service.listPeopleForTeams()
        const [loadedPendingPeople, loadedDepartments] = await Promise.all([
          typeof service.listPendingPreregisteredPeopleForTeams === 'function' ? service.listPendingPreregisteredPeopleForTeams() : Promise.resolve([]),
          typeof service.listDepartmentsForTeams === 'function' ? service.listDepartmentsForTeams() : Promise.resolve([]),
        ])
        const loadedTeams = await service.listTeams(loadedPeople, loadedPendingPeople)
        return [loadedPeople, loadedPendingPeople, loadedDepartments, loadedTeams] as const
      })(), 15_000, 'O carregamento das supervisões demorou mais que o esperado. Verifique sua conexão e tente novamente.')
      setPeople(loadedPeople)
      setTeams(loadedTeams)
      setPendingPeople(loadedPendingPeople)
      setDepartments(loadedDepartments)
    } catch (cause) {
      console.error('[Equipes] Falha ao carregar supervisões', cause)
      setError(cause instanceof Error ? cause.message : 'Não foi possível carregar as supervisões.')
    } finally {
      setLoading(false)
    }
  }, [service])

  useEffect(() => { void load() }, [load])

  const sortedPeople = useMemo(() => [...people].sort((left, right) => left.name.localeCompare(right.name, 'pt-BR')), [people])

  function startCreate() {
    setMessage(null)
    setError(null)
    setPersonSearch('')
    setSupervisorSearch('')
    setForm({ ...emptyForm })
  }

  function startEdit(team: OnlineTeam) {
    setMessage(null)
    setError(null)
    setPersonSearch('')
    setSupervisorSearch('')
    setForm({ id: team.id, name: team.name, supervisorId: team.supervisorPreregistrationId ? `prereg:${team.supervisorPreregistrationId}` : team.supervisorId ?? '', coSupervisorIds: [...team.coSupervisorIds, ...(team.coSupervisorPreregistrationIds ?? []).map((id) => `prereg:${id}`)], memberIds: team.members.map((member) => member.id), departmentId: team.departmentId ?? '', pendingPreregistrationIds: pendingPeople.filter((person) => (person.requestedRole === 'colaborador' || person.requestedRole === 'supervisor') && person.id !== team.supervisorPreregistrationId && !(team.coSupervisorPreregistrationIds ?? []).includes(person.id) && (person.teamIds?.includes(team.id) || person.teamId === team.id)).map((person) => person.id) })
  }

  function toggleCoSupervisor(personId: string) {
    setForm((current) => current && ({
      ...current,
      coSupervisorIds: current.coSupervisorIds.includes(personId)
        ? current.coSupervisorIds.filter((id) => id !== personId)
        : [...current.coSupervisorIds, personId],
      // Quem vira supervisor sai da lista de colaboradores.
      memberIds: current.memberIds.filter((id) => id !== personId),
    }))
  }

  function toggleMember(personId: string) {
    setForm((current) => current && ({
      ...current,
      memberIds: current.memberIds.includes(personId)
        ? current.memberIds.filter((id) => id !== personId)
        : [...current.memberIds, personId],
    }))
  }

  function selectSupervisor(supervisorId: string) {
    const active = people.find((person) => person.id === supervisorId)
    const pending = pendingPeople.find((person) => `prereg:${person.id}` === supervisorId)
    const departmentIds = active?.departmentIds ?? pending?.departmentIds ?? []
    setForm((current) => current && ({
      ...current,
      supervisorId,
      // A função de supervisor é independente do departamento da equipe.
      departmentId: current.departmentId,
      coSupervisorIds: current.coSupervisorIds.filter((id) => id !== supervisorId),
      memberIds: current.memberIds.filter((id) => id !== supervisorId),
      pendingPreregistrationIds: current.pendingPreregistrationIds.filter((id) => `prereg:${id}` !== supervisorId),
    }))
    if (departmentIds.length > 0) setPersonSearch('')
  }

  function togglePendingMember(preregistrationId: string) {
    setForm((current) => current && ({
      ...current,
      pendingPreregistrationIds: current.pendingPreregistrationIds.includes(preregistrationId)
        ? current.pendingPreregistrationIds.filter((id) => id !== preregistrationId)
        : [...current.pendingPreregistrationIds, preregistrationId],
    }))
  }

  async function save() {
    if (!form || isSaving) return
    setSaving(true)
    setError(null)
    try {
      const payload = {
        ...(form.id ? { id: form.id } : {}),
        name: form.name,
        supervisorId: form.supervisorId,
        coSupervisorIds: form.coSupervisorIds,
        memberIds: form.memberIds,
        ...(form.departmentId ? { departmentId: form.departmentId } : {}),
        pendingPreregistrationIds: form.pendingPreregistrationIds,
      }
      await service.saveTeam(payload)
      setMessage(form.id ? 'Supervisão atualizada.' : 'Supervisão criada.')
      setForm(null)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível salvar a supervisão.')
    } finally {
      setSaving(false)
    }
  }

  async function changeJobTitle(person: CorporatePerson, jobTitle: string) {
    if (isSaving) return
    setSaving(true)
    setError(null)
    try {
      await service.setJobTitle(person.id, jobTitle)
      setMessage(jobTitle ? `Cargo de ${person.name}: ${jobTitle}.` : `Cargo de ${person.name} removido.`)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível salvar o cargo.')
    } finally {
      setSaving(false)
    }
  }

  async function deactivate(team: OnlineTeam) {
    if (isSaving) return
    if (typeof window !== 'undefined' && !window.confirm(`Desativar a supervisão ${team.name}? Os colaboradores ficam sem equipe.`)) return
    setSaving(true)
    setError(null)
    try {
      await service.deactivateTeam(team.id)
      setMessage(`Supervisão ${team.name} desativada.`)
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Não foi possível desativar a supervisão.')
    } finally {
      setSaving(false)
    }
  }

  const supervisor = form && !form.supervisorId.startsWith('prereg:') ? people.find((person) => person.id === form.supervisorId) : undefined
  const pendingSupervisor = form?.supervisorId.startsWith('prereg:') ? pendingPeople.find((person) => person.id === form.supervisorId.slice('prereg:'.length)) : undefined
  const supervisorCandidates = form
    ? [
        ...sortedPeople.filter((person) => person.role === 'supervisor' || person.role === 'diretor').map((person) => ({ key: person.id, name: person.name, email: person.email, role: roleLabel[person.role], pending: false, departmentIds: person.departmentIds ?? [] })),
        ...pendingPeople.filter((person) => person.requestedRole === 'supervisor' || person.requestedRole === 'diretor').map((person) => ({ key: `prereg:${person.id}`, name: person.name, email: person.email, role: roleLabel[person.requestedRole], pending: true, departmentIds: person.departmentIds })),
      ].filter((candidate) => `${candidate.name} ${candidate.email}`.toLocaleLowerCase('pt-BR').includes(supervisorSearch.trim().toLocaleLowerCase('pt-BR')))
    : []
  const eligibleDepartments = departments
  const selectedDepartmentPeople = form?.departmentId ? sortedPeople.filter((person) => person.departmentIds?.includes(form.departmentId)) : []
  const candidates = form
    ? selectedDepartmentPeople.filter((person) => (person.role === 'colaborador' || person.role === 'supervisor') && person.id !== form.supervisorId && !form.coSupervisorIds.includes(person.id)).filter((person) => `${person.name} ${person.email}`.toLocaleLowerCase('pt-BR').includes(personSearch.trim().toLocaleLowerCase('pt-BR')))
    : []
  const pendingCandidates = form?.departmentId
    ? pendingPeople.filter((person) => (person.requestedRole === 'colaborador' || person.requestedRole === 'supervisor') && person.departmentIds.includes(form.departmentId) && `prereg:${person.id}` !== form.supervisorId && !form.coSupervisorIds.includes(`prereg:${person.id}`) && (!(person.teamIds ?? (person.teamId ? [person.teamId] : [])).length || (person.teamIds ?? [person.teamId]).includes(form.id ?? ''))).filter((person) => `${person.name} ${person.email}`.toLocaleLowerCase('pt-BR').includes(personSearch.trim().toLocaleLowerCase('pt-BR')))
    : []
  const coSupervisorCandidates = form
    ? supervisorCandidates.filter((person) => person.key !== form.supervisorId)
    : []
  const coSupervisorsAsCollaborators = form ? people.filter((person) => form.coSupervisorIds.includes(person.id) && person.role === 'colaborador') : []
  const withoutTeamByDepartment = useMemo(() => {
    const groups = new Map<string, { name: string; people: Array<{ id: string; name: string; jobTitle: string | null; pending: boolean }> }>()
    for (const person of sortedPeople) {
      const departmentIds = person.departmentIds?.length ? person.departmentIds : ['']
      for (const departmentId of departmentIds) {
        const assigned = teams.some((team) => team.departmentId === departmentId && (
          team.supervisorId === person.id || team.coSupervisorIds.includes(person.id) || team.members.some((member) => member.id === person.id)
        ))
        if (assigned) continue
        const department = departments.find((item) => item.id === departmentId)
        const key = departmentId || 'none'
        const group = groups.get(key) ?? { name: department?.name ?? 'Sem departamento', people: [] }
        group.people.push({ id: person.id, name: person.name, jobTitle: person.jobTitle, pending: false })
        groups.set(key, group)
      }
    }
    for (const person of pendingPeople) {
      const departmentIds = person.departmentIds.length ? person.departmentIds : ['']
      for (const departmentId of departmentIds) {
        const personTeamIds = person.teamIds ?? (person.teamId ? [person.teamId] : [])
        const assigned = teams.some((team) => team.departmentId === departmentId && personTeamIds.includes(team.id))
        if (assigned) continue
        const department = departments.find((item) => item.id === departmentId)
        const key = departmentId || 'none'
        const group = groups.get(key) ?? { name: department?.name ?? 'Sem departamento', people: [] }
        group.people.push({ id: person.id, name: person.name, jobTitle: person.jobTitle, pending: true })
        groups.set(key, group)
      }
    }
    return Array.from(groups.values()).map((group) => ({ ...group, people: group.people.sort((left, right) => left.name.localeCompare(right.name, 'pt-BR')) })).sort((left, right) => left.name.localeCompare(right.name, 'pt-BR'))
  }, [departments, pendingPeople, sortedPeople, teams])

  return (
    <section className="space-y-4 rounded-2xl border border-[var(--color-border)] bg-[var(--color-surface)] p-5 shadow-sm" aria-labelledby="online-teams-title">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="online-teams-title" className="text-xl font-extrabold text-[var(--color-text)]">Supervisões</h2>
          <p className="mt-1 text-sm text-[var(--color-text-muted)]">O supervisor vê e aprova os apontamentos dos colaboradores da supervisão dele.</p>
        </div>
        {!form && (
          <button type="button" onClick={startCreate} disabled={isLoading} className="rounded-xl bg-[var(--color-primary)] px-4 py-2.5 text-sm font-bold text-white hover:opacity-90 disabled:opacity-60">
            + Nova supervisão
          </button>
        )}
      </div>

      {error && <p role="alert" className="rounded-xl border border-[var(--color-danger)] p-3 text-sm font-semibold text-[var(--color-danger)]">{error}</p>}
      {message && <p role="status" className="rounded-xl border border-[var(--color-primary)] p-3 text-sm font-semibold text-[var(--color-primary)]">{message}</p>}

      {form && (
        <div className="rounded-2xl border border-[var(--color-primary)] p-4" aria-label={form.id ? 'Editar supervisão' : 'Nova supervisão'}>
          <div className="grid gap-4 md:grid-cols-2">
            <label className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--color-text-muted)]">
              Nome da supervisão
              <input type="text" value={form.name} maxLength={120} placeholder="Ex.: S12 - RENATO" onChange={(event) => setForm({ ...form, name: event.target.value })} className={inputClassName} />
            </label>
            <label className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--color-text-muted)]">
              Supervisor
              <input value={supervisorSearch} onChange={(event) => setSupervisorSearch(event.target.value)} placeholder="Buscar supervisor" className={inputClassName} />
              <select aria-label="Supervisor" value={form.supervisorId} onChange={(event) => selectSupervisor(event.target.value)} className={inputClassName}>
                <option value="">Escolha o supervisor</option>
                {supervisorCandidates.map((candidate) => <option key={candidate.key} value={candidate.key}>{candidate.name} ({candidate.role}){candidate.pending ? ' — aguardando primeiro acesso' : ''}</option>)}
              </select>
            </label>
          </div>
          <label className="mt-4 block max-w-xl text-xs font-bold uppercase tracking-[0.12em] text-[var(--color-text-muted)]">
            Departamento da supervisão <span className="normal-case">(obrigatório)</span>
            <select aria-label="Departamento da supervisão" required value={form.departmentId} onChange={(event) => setForm({ ...form, departmentId: event.target.value, pendingPreregistrationIds: [], memberIds: [] })} className={inputClassName}>
              <option value="">Escolha o departamento</option>
              {eligibleDepartments.map((department) => <option key={department.id} value={department.id}>{department.name}</option>)}
            </select>
          </label>
          {supervisor?.role === 'colaborador' && (
            <p className="mt-2 text-xs font-semibold text-[var(--color-text-muted)]">{supervisor.name} está como colaborador e passará a supervisor ao salvar.</p>
          )}
          {pendingSupervisor && <p className="mt-2 text-xs font-semibold text-[var(--color-primary)]">{pendingSupervisor.name} está aguardando primeiro acesso; o papel de supervisor será aplicado no login.</p>}
          <fieldset className="mt-4">
            <legend className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--color-text-muted)]">Supervisores adicionais ({form.coSupervisorIds.length})</legend>
            <p className="mt-1 text-xs text-[var(--color-text-muted)]">Também veem e aprovam os apontamentos e ausências desta supervisão.</p>
            <div className="mt-2 grid max-h-48 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3">
              {coSupervisorCandidates.map((person) => {
                const checked = form.coSupervisorIds.includes(person.key)
                return (
                  <label key={person.key} className={`flex cursor-pointer items-center gap-2 rounded-xl border p-2 text-sm ${checked ? 'border-[var(--color-primary)] bg-[var(--color-surface-subtle)]' : 'border-[var(--color-border)]'}`}>
                    <input type="checkbox" aria-label={`Supervisor adicional: ${person.name}`} checked={checked} onChange={() => toggleCoSupervisor(person.key)} className="accent-[var(--color-primary)]" />
                    <span className="font-bold text-[var(--color-text)]">{person.name}</span>
                    {person.pending && <span className="text-xs text-[var(--color-primary)]">aguardando primeiro acesso</span>}
                  </label>
                )
              })}
            </div>
            {coSupervisorsAsCollaborators.length > 0 && (
              <p className="mt-2 text-xs font-semibold text-[var(--color-text-muted)]">{coSupervisorsAsCollaborators.map((person) => person.name).join(', ')} passará(ão) a supervisor ao salvar.</p>
            )}
          </fieldset>
          <fieldset className="mt-4">
            <legend className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--color-text-muted)]">Colaboradores ({candidates.length + pendingCandidates.length})</legend>
            <input value={personSearch} onChange={(event) => setPersonSearch(event.target.value)} placeholder="Buscar colaboradores" className={inputClassName} />
            {!form.departmentId && <p className="mt-2 text-sm font-semibold text-[var(--color-text-muted)]">Escolha o departamento antes de selecionar as pessoas.</p>}
            {candidates.length === 0 && pendingCandidates.length === 0 ? (
              <p className="mt-2 text-sm text-[var(--color-text-muted)]">Nenhuma pessoa disponível.</p>
            ) : (
              <div className="mt-2 grid max-h-72 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 xl:grid-cols-3">
                {candidates.map((person) => {
                  const checked = form.memberIds.includes(person.id)
                  const currentTeam = teams.find((team) => team.id !== form.id && team.departmentId === form.departmentId && team.members.some((member) => member.id === person.id))
                  return (
                    <label key={person.id} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm ${checked ? 'border-[var(--color-primary)] bg-[var(--color-surface-subtle)]' : 'border-[var(--color-border)]'}`}>
                      <input type="checkbox" checked={checked} onChange={() => toggleMember(person.id)} className="mt-1 accent-[var(--color-primary)]" />
                      <span>
                        <span className="block font-bold text-[var(--color-text)]">{person.name}</span>
                        <span className="block text-xs text-[var(--color-text-muted)]">{person.role === 'supervisor' ? 'supervisor · ' : ''}{person.jobTitle ? `${person.jobTitle} · ` : ''}{person.email}</span>
                        {currentTeam && <span className="block text-xs font-semibold text-[var(--color-text-muted)]">Hoje em {currentTeam.name}{checked ? ' — será movido' : ''}</span>}
                      </span>
                    </label>
                  )
                })}
                {pendingCandidates.map((person) => {
                  const checked = form.pendingPreregistrationIds.includes(person.id)
                  return (
                    <label key={person.id} className={`flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm ${checked ? 'border-[var(--color-primary)] bg-[var(--color-surface-subtle)]' : 'border-[var(--color-border)]'}`}>
                      <input type="checkbox" checked={checked} onChange={() => togglePendingMember(person.id)} className="mt-1 accent-[var(--color-primary)]" />
                      <span>
                        <span className="block font-bold text-[var(--color-text)]">{person.name}</span>
                        <span className="block text-xs text-[var(--color-text-muted)]">{person.jobTitle ? `${person.jobTitle} · ` : ''}{person.email}</span>
                        <span className="block text-xs font-semibold text-[var(--color-primary)]">{person.requestedRole === 'supervisor' ? 'supervisor · ' : ''}aguardando primeiro acesso</span>
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
          </fieldset>
          <p className="mt-3 text-xs text-[var(--color-text-muted)]">Pessoas pré-cadastradas do departamento aparecem como “aguardando primeiro acesso”; o vínculo será aplicado no primeiro login.</p>
          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => setForm(null)} disabled={isSaving} className="rounded-xl border border-[var(--color-border)] px-4 py-2 text-sm font-bold text-[var(--color-text-muted)]">Cancelar</button>
            <button type="button" onClick={() => void save()} disabled={isSaving || !form.name.trim() || !form.supervisorId || !form.departmentId} className="rounded-xl bg-[var(--color-primary)] px-4 py-2 text-sm font-bold text-white hover:opacity-90 disabled:opacity-60">
              {isSaving ? 'Salvando…' : 'Salvar'}
            </button>
          </div>
        </div>
      )}

      {error && <div className="flex flex-wrap items-center gap-3" role="alert"><p className="text-sm text-[var(--color-danger)]">{error}</p><button type="button" onClick={() => void load()} disabled={isLoading} className="rounded-lg border border-[var(--color-border)] px-3 py-1.5 text-sm font-bold text-[var(--color-primary)] disabled:opacity-60">{isLoading ? 'Tentando…' : 'Tentar novamente'}</button></div>}
      {isLoading ? (
        <p className="text-sm text-[var(--color-text-muted)]">Carregando supervisões…</p>
      ) : teams.length === 0 ? (
        <p className="rounded-xl border border-dashed border-[var(--color-border)] p-6 text-center text-sm font-semibold text-[var(--color-text-muted)]">Nenhuma supervisão cadastrada ainda.</p>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {teams.map((team) => (
            <article key={team.id} className="rounded-2xl border border-[var(--color-border)] p-4">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-extrabold text-[var(--color-text)]">{team.name}</h3>
                  <p className="text-sm font-bold text-[var(--color-primary)]">
                    {team.coSupervisorNames.length > 0 ? 'Supervisores' : 'Supervisor'}:{' '}
                    {[team.supervisorName, ...team.coSupervisorNames].map((name, index) => {
                      const pendingIds = [team.supervisorPreregistrationId, ...(team.coSupervisorPreregistrationIds ?? [])]
                      const personId = pendingIds.find((id) => id && pendingPeople.find((person) => person.id === id)?.name === name)
                      return <span key={`${name}:${index}`}>{index > 0 ? ', ' : ''}{name}{personId && <small className="ml-1 font-normal text-[var(--color-text-muted)]">{' '}aguardando primeiro acesso</small>}</span>
                    })}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button type="button" onClick={() => startEdit(team)} disabled={isSaving} className="rounded-lg border border-[var(--color-border)] px-2.5 py-1 text-xs font-bold text-[var(--color-primary)]">Editar</button>
                  <button type="button" onClick={() => void deactivate(team)} disabled={isSaving} className="rounded-lg border border-[var(--color-border)] px-2.5 py-1 text-xs font-bold text-[var(--color-danger)]">Desativar</button>
                </div>
              </div>
              <p className="mt-3 text-xs font-bold uppercase tracking-[0.12em] text-[var(--color-text-muted)]">{team.members.length + (team.pendingMembers?.length ?? 0)} colaboradores{(team.pendingMembers?.length ?? 0) > 0 && `, ${team.pendingMembers!.length} aguardando primeiro acesso`}</p>
              <ul className="mt-1 space-y-1.5 text-sm text-[var(--color-text)]">
                {team.members.map((member) => (
                  <li key={member.id} className="flex items-center justify-between gap-2">
                    <span>{member.name}</span>
                    <JobTitleSelect person={member} disabled={isSaving} onChange={(person, title) => void changeJobTitle(person, title)} />
                  </li>
                ))}
                {(team.pendingMembers ?? []).map((member) => (
                  <li key={member.id} className="text-sm text-[var(--color-text)]">
                    <span>{member.name}</span>
                    <small className="ml-2 text-xs text-[var(--color-primary)]">aguardando primeiro acesso</small>
                  </li>
                ))}
              </ul>
              {onExportTeam && (
                <button type="button" onClick={() => onExportTeam(team)} disabled={isExporting} className="mt-3 inline-flex items-center gap-2 rounded-lg border border-[var(--color-border)] px-2.5 py-1.5 text-xs font-bold text-[var(--color-primary)] disabled:opacity-60">
                  <span className="rounded bg-[var(--color-navigation-active-detail)] px-1 text-[10px] font-black">XL</span>
                  Exportar horas da supervisão
                </button>
              )}
            </article>
          ))}
        </div>
      )}

      {!isLoading && withoutTeamByDepartment.length > 0 && (
        <div className="rounded-2xl border border-dashed border-[var(--color-border)] p-4">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-[var(--color-text-muted)]">Sem supervisão ({withoutTeamByDepartment.reduce((sum, group) => sum + group.people.length, 0)})</p>
          <div className="mt-3 space-y-4">
            {withoutTeamByDepartment.map((group) => (
              <section key={group.name} aria-label={`Sem supervisão em ${group.name}`}>
                <h3 className="text-sm font-bold text-[var(--color-text)]">{group.name} ({group.people.length})</h3>
                <ul className="mt-2 grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                  {group.people.map((person) => (
                    <li key={`${group.name}:${person.id}`} className="flex items-center justify-between gap-2 text-sm text-[var(--color-text)]">
                      <span>{person.name}{person.pending && <small className="ml-2 text-xs text-[var(--color-primary)]">aguardando primeiro acesso</small>}</span>
                      {!person.pending && <JobTitleSelect person={people.find((item) => item.id === person.id)!} disabled={isSaving} onChange={(changed, title) => void changeJobTitle(changed, title)} />}
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      )}
    </section>
  )
}
