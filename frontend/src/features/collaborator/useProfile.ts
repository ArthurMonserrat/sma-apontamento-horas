import { useCallback, useEffect, useState } from 'react'
import type { CorporatePerson } from '../corporate/corporateData'
import { listCorporatePeople } from '../corporate/corporateData'
import { isCorporateSession } from '../session/sessionActor'
import type { CorporateProfile } from '../session/types'
import type { CollaboratorProfile } from '../profile/types'
import type { AssignmentSnapshot, Squad } from '../squads/types'
import { profileService } from '../profile/infrastructure/profileService'
import { resolveCurrentAssignment } from '../profile/currentAssignment'
import { squadService } from '../squads/infrastructure/squadService'
import { useSession } from '../session/useSession'
import { resolveDisplayName } from '../profile/corporateIdentity'

export type CollaboratorProfileView = Pick<CollaboratorProfile, 'id' | 'name' | 'email' | 'jobTitle' | 'active' | 'activeSquadId'> & {
  assinaturaBase64?: string
}

type ProfileData = {
  profile: CollaboratorProfileView
  assignment: AssignmentSnapshot | null
  squads: Squad[]
}

type ProfileState = { data: ProfileData | null; isLoading: boolean; error: string | null }

export function toCorporateProfileView(profile: CorporateProfile, person: CorporatePerson | null): CollaboratorProfileView {
  return {
    id: profile.id,
    name: person?.name || resolveDisplayName(profile),
    email: person?.email || profile.email,
    jobTitle: person?.jobTitle || '',
    active: profile.active,
    activeSquadId: person?.teamId ?? '',
  }
}

export function useProfile() {
  const { profile: sessionProfile, session, corporateProfile } = useSession()
  const [state, setState] = useState<ProfileState>({ data: null, isLoading: true, error: null })
  const [isSaving, setIsSaving] = useState(false)

  const load = useCallback(async () => {
    if (isCorporateSession(session) && corporateProfile) {
      try {
        const person = (await listCorporatePeople()).find((item) => item.id === corporateProfile.id) ?? null
        setState({
          data: {
            profile: toCorporateProfileView(corporateProfile, person),
            assignment: person?.teamId
              ? { squadId: person.teamId, squadName: person.teamName ?? 'Equipe', supervisorId: person.supervisorId ?? '', supervisorName: person.supervisorName ?? 'Não definido' }
              : null,
            squads: [],
          },
          isLoading: false,
          error: null,
        })
      } catch (error) {
        console.error('Falha ao carregar perfil corporativo.', error)
        setState({ data: null, isLoading: false, error: error instanceof Error ? error.message : 'Não foi possível carregar o perfil corporativo.' })
      }
      return
    }
    if (!sessionProfile) {
      setState({ data: null, isLoading: false, error: 'Sessão corporativa não encontrada.' })
      return
    }
    setState((current) => ({ ...current, isLoading: true, error: null }))
    try {
      const [profile, squads] = await Promise.all([
        profileService.getById(sessionProfile.id),
        squadService.listActive(),
      ])
      if (!profile) throw new Error('Perfil profissional não encontrado.')
      setState({
        data: {
          profile,
          assignment: await resolveCurrentAssignment(profile.id),
          squads,
        },
        isLoading: false,
        error: null,
      })
    } catch (error) {
      console.error('Falha ao carregar perfil.', error)
      setState({ data: null, isLoading: false, error: error instanceof Error ? error.message : 'Não foi possível carregar o perfil profissional.' })
    }
  }, [corporateProfile, session, sessionProfile])

  useEffect(() => { void load() }, [load])

  const runAndReload = useCallback(async (operation: (collaboratorId: string) => Promise<unknown>) => {
    if (!sessionProfile) throw new Error('Sessão corporativa não encontrada.')
    setIsSaving(true)
    try {
      await operation(sessionProfile.id)
      await load()
    } finally {
      setIsSaving(false)
    }
  }, [load, sessionProfile])

  return {
    ...state,
    isSaving,
    reload: load,
    updateProfile: (input: { name: string; email: string; jobTitle: string; activeSquadId: string }) => {
      if (isCorporateSession(session)) return Promise.reject(new Error('Nome, e-mail, cargo e equipe são administrados pela diretoria.'))
      return runAndReload((collaboratorId) => profileService.updateProfile(collaboratorId, input))
    },
    updateSignature: (assinaturaBase64: string) => {
      if (isCorporateSession(session)) return Promise.reject(new Error('A assinatura corporativa ainda não possui armazenamento no servidor.'))
      return runAndReload((collaboratorId) => profileService.updateSignature(collaboratorId, assinaturaBase64))
    },
    changeSquad: (squadId: string) => {
      if (isCorporateSession(session)) return Promise.reject(new Error('A equipe corporativa é administrada pela diretoria.'))
      return runAndReload((collaboratorId) => profileService.changeActiveSquad(collaboratorId, squadId))
    },
  }
}
