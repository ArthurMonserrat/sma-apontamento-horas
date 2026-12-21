import { useCallback, useEffect, useMemo, useState } from 'react'
import { isCorporateDataActive } from '../corporate/corporateData'
import {
  supervisorTeamManagementService,
  type SupervisorManagedTeam,
  type SupervisorTeamCandidate,
} from './infrastructure/supervisorTeamManagementService'

type Props = { refreshDashboard?: () => Promise<void> }

export function SupervisorTeamManagementPanel({ refreshDashboard }: Props) {
  const [teams, setTeams] = useState<SupervisorManagedTeam[]>([])
  const [teamId, setTeamId] = useState('')
  const [candidates, setCandidates] = useState<SupervisorTeamCandidate[]>([])
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [query, setQuery] = useState('')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [jobTitle, setJobTitle] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const reload = useCallback(async (selectedTeam: string) => {
    setError(null)
    try {
      const nextTeams = await supervisorTeamManagementService.listTeams()
      setTeams(nextTeams)
      const nextTeamId = nextTeams.some((team) => team.id === selectedTeam) ? selectedTeam : (nextTeams[0]?.id ?? '')
      setTeamId(nextTeamId)
      const people = nextTeamId ? await supervisorTeamManagementService.listCandidates(nextTeamId) : []
      setCandidates(people)
      setSelectedIds(people.filter((person) => person.assignedTeamId === nextTeamId).map((person) => person.id))
    } catch (loadError) {
      console.error('Falha ao carregar administração da equipe do supervisor.', loadError)
      setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar as equipes.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (!isCorporateDataActive()) { setLoading(false); return }
    void reload('')
  }, [reload])

  const activeTeam = teams.find((team) => team.id === teamId)
  const visibleCandidates = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase('pt-BR')
    return candidates.filter((person) => !normalized || `${person.name} ${person.email}`.toLocaleLowerCase('pt-BR').includes(normalized))
  }, [candidates, query])
  const assignedCandidates = candidates.filter((person) => person.assignedTeamId === teamId)
  const visibleSelectableIds = visibleCandidates
    .filter((person) => person.assignedTeamId !== teamId && Boolean(activeTeam?.departmentId))
    .map((person) => person.id)
  const allVisibleSelected = visibleSelectableIds.length > 0 && visibleSelectableIds.every((id) => selectedIds.includes(id))
  const selectedToAdd = candidates.filter((person) => selectedIds.includes(person.id) && person.assignedTeamId !== teamId)

  function toggleCandidate(id: string) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }

  function toggleAllVisibleCandidates() {
    setSelectedIds((current) => allVisibleSelected
      ? current.filter((id) => !visibleSelectableIds.includes(id))
      : Array.from(new Set([...current, ...visibleSelectableIds])))
  }

  async function addSelected() {
    if (!teamId) return
    const selected = selectedToAdd
    if (selected.length === 0) { setNotice('Selecione alguém que ainda não esteja nesta equipe.'); return }
    const moving = selected.filter((person) => person.assignedTeamId)
    const confirmation = moving.length
      ? `Adicionar ${selected.length} pessoa(s) à equipe? ${moving.length} já está(ão) em outra equipe deste departamento e será(ão) transferida(s).`
      : `Adicionar ${selected.length} pessoa(s) à equipe?`
    if (!window.confirm(confirmation)) return
    setSaving(true); setError(null); setNotice(null)
    try {
      for (const person of selected) await supervisorTeamManagementService.addMember(teamId, person, Boolean(person.assignedTeamId))
      setNotice(`${selected.length} pessoa(s) adicionada(s) à equipe.`)
      await reload(teamId)
      await refreshDashboard?.()
    } catch (saveError) {
      console.error('Falha ao adicionar membro à equipe do supervisor.', saveError)
      setError(saveError instanceof Error ? saveError.message : 'Não foi possível adicionar as pessoas selecionadas.')
      await reload(teamId)
    } finally { setSaving(false) }
  }

  async function createPreregistration(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!teamId) return
    setSaving(true); setError(null); setNotice(null)
    try {
      await supervisorTeamManagementService.createPreregistration({ teamId, name, email, jobTitle })
      setName(''); setEmail(''); setJobTitle('')
      setNotice('Pré-cadastro criado e vinculado à equipe. A pessoa entrará nela no primeiro acesso.')
      await reload(teamId)
    } catch (saveError) {
      console.error('Falha ao criar pré-cadastro pela supervisão.', saveError)
      setError(saveError instanceof Error ? saveError.message : 'Não foi possível pré-cadastrar o profissional.')
    } finally { setSaving(false) }
  }

  async function remove(person: SupervisorTeamCandidate) {
    if (!teamId || !window.confirm(`Remover ${person.name} desta equipe?`)) return
    setSaving(true); setError(null); setNotice(null)
    try {
      await supervisorTeamManagementService.removeMember(teamId, person)
      setNotice(`${person.name} foi removido(a) da equipe; o histórico foi mantido.`)
      await reload(teamId)
      await refreshDashboard?.()
    } catch (removeError) {
      console.error('Falha ao remover membro da equipe do supervisor.', removeError)
      setError(removeError instanceof Error ? removeError.message : 'Não foi possível remover a pessoa da equipe.')
    } finally { setSaving(false) }
  }

  if (!isCorporateDataActive()) return (
    <section className="rounded-2xl border ui-border ui-surface p-5" aria-label="Equipe do supervisor">
      <h2 className="text-lg font-extrabold ui-heading">Equipe</h2>
      <p className="mt-2 text-sm ui-text-muted">Entre com a conta corporativa para administrar os membros das suas equipes.</p>
    </section>
  )

  return (
    <section className="space-y-5 rounded-2xl border ui-border ui-surface p-5" aria-label="Administrar membros da equipe">
      <div>
        <p className="text-xs font-bold uppercase tracking-wider ui-text-subtle">Minha equipe</p>
        <h2 className="mt-1 text-xl font-extrabold ui-heading">Adicionar ou remover profissionais</h2>
      </div>
      {error && <p role="alert" className="ui-alert-danger rounded-xl p-3 text-sm font-semibold">{error}</p>}
      {notice && <p role="status" className="rounded-xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">{notice}</p>}
      {loading ? <p role="status" className="text-sm ui-text-muted">Carregando suas equipes…</p> : teams.length === 0 ? <p className="text-sm ui-text-muted">Você não possui equipe ativa para administrar.</p> : <>
        <label className="block max-w-xl text-sm font-bold ui-text">Equipe
          <select aria-label="Equipe para administrar" value={teamId} onChange={(event) => { setTeamId(event.target.value); setSelectedIds([]); setQuery(''); void reload(event.target.value) }} className="mt-2 block w-full ui-field rounded-xl px-3 py-2.5 font-normal">
            {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </label>
        {!activeTeam?.departmentId && <p role="alert" className="text-sm text-[var(--color-danger)]">Esta equipe ainda não tem departamento vinculado. Peça à diretoria para definir o departamento.</p>}
        <div className="grid gap-5 lg:grid-cols-2">
          <section className="rounded-xl border ui-border p-4" aria-labelledby="supervisor-add-member-title">
            <h3 id="supervisor-add-member-title" className="font-extrabold ui-heading">Adicionar pessoa do departamento</h3>
            <label className="mt-3 block text-sm font-bold ui-text">Buscar por nome ou e-mail
              <input value={query} onChange={(event) => setQuery(event.target.value)} className="mt-1 block w-full ui-field rounded-xl px-3 py-2 font-normal" />
            </label>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs ui-text-muted">{visibleCandidates.length} pessoas encontradas{activeTeam?.departmentId ? '' : ' · departamento necessário'}</p>
              <button type="button" onClick={toggleAllVisibleCandidates} disabled={saving || visibleSelectableIds.length === 0} className="rounded-lg border ui-border px-3 py-1.5 text-xs font-bold ui-text disabled:cursor-not-allowed disabled:opacity-50">
                {allVisibleSelected ? 'Desmarcar todos' : 'Selecionar todos'}
              </button>
            </div>
            <div className="mt-2 max-h-64 space-y-1 overflow-y-auto">
              {visibleCandidates.map((person) => {
                const current = person.assignedTeamId === teamId
                const moving = Boolean(person.assignedTeamId && !current)
                return <label key={person.id} className="flex items-start gap-3 rounded-lg p-2 hover:bg-[var(--color-surface-subtle)]">
                  <input type="checkbox" checked={selectedIds.includes(person.id)} disabled={current || saving || !activeTeam?.departmentId} onChange={() => toggleCandidate(person.id)} className="mt-1" />
                  <span className="min-w-0 text-sm"><span className="font-semibold ui-text">{person.name}</span><span className="block truncate text-xs ui-text-muted">{person.email}</span>
                    {person.isPreregistered && <span className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">aguardando primeiro acesso</span>}
                    {moving && <span className="mt-1 block text-xs text-amber-700">Já está em outra equipe; será solicitada confirmação para mover.</span>}
                    {current && <span className="mt-1 block text-xs text-emerald-700">Já faz parte desta equipe.</span>}
                  </span>
                </label>
              })}
              {visibleCandidates.length === 0 && <p className="p-3 text-sm ui-text-muted">Nenhuma pessoa encontrada.</p>}
            </div>
            <button type="button" onClick={() => void addSelected()} disabled={saving || !activeTeam?.departmentId || selectedToAdd.length === 0} className="ui-button-primary mt-3">{saving ? 'Salvando…' : `Adicionar selecionados (${selectedToAdd.length})`}</button>
          </section>
          <section className="rounded-xl border ui-border p-4" aria-labelledby="supervisor-preregister-title">
            <h3 id="supervisor-preregister-title" className="font-extrabold ui-heading">Novo profissional</h3>
            <p className="mt-1 text-xs ui-text-muted">O acesso será criado no primeiro login corporativo e a pessoa já estará vinculada a {activeTeam?.name ?? 'esta equipe'}.</p>
            <form className="mt-3 space-y-3" onSubmit={(event) => void createPreregistration(event)}>
              <label className="block text-sm font-semibold ui-text">Nome<input required maxLength={160} value={name} onChange={(event) => setName(event.target.value)} className="mt-1 block w-full ui-field rounded-xl px-3 py-2 font-normal" /></label>
              <label className="block text-sm font-semibold ui-text">E-mail corporativo<input required type="email" pattern=".+@sma-eng\.com\.br" value={email} onChange={(event) => setEmail(event.target.value.trim().toLowerCase())} className="mt-1 block w-full ui-field rounded-xl px-3 py-2 font-normal" /></label>
              <label className="block text-sm font-semibold ui-text">Cargo<input required maxLength={80} value={jobTitle} onChange={(event) => setJobTitle(event.target.value)} className="mt-1 block w-full ui-field rounded-xl px-3 py-2 font-normal" /></label>
              <button type="submit" disabled={saving || !activeTeam?.departmentId} className="ui-button-primary">{saving ? 'Salvando…' : 'Pré-cadastrar na equipe'}</button>
            </form>
          </section>
        </div>
        <section className="rounded-xl border ui-border p-4" aria-labelledby="supervisor-current-members-title">
          <h3 id="supervisor-current-members-title" className="font-extrabold ui-heading">Membros atuais ({assignedCandidates.length})</h3>
          {assignedCandidates.length === 0 ? <p className="mt-2 text-sm ui-text-muted">Ainda não há membros vinculados nesta equipe.</p> : <ul className="mt-3 divide-y divide-[var(--color-border)]">
            {assignedCandidates.map((person) => <li key={person.id} className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"><span className="text-sm"><strong>{person.name}</strong><span className="ml-2 text-xs ui-text-muted">{person.email}</span>{person.isPreregistered && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900">aguardando primeiro acesso</span>}</span><button type="button" disabled={saving} onClick={() => void remove(person)} className="rounded-lg border border-[var(--color-danger)] px-3 py-1.5 text-xs font-bold text-[var(--color-danger)] disabled:opacity-50">Remover da equipe</button></li>)}
          </ul>}
        </section>
      </>}
    </section>
  )
}
