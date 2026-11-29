import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { demoAssignmentSnapshot, demoCollaborator, demoSquads } from '../../demo/fixtures/demoData'
import { ProfileSummary } from './ProfileSummary'
import { SquadSelector } from './SquadSelector'

describe('interface de perfil profissional', () => {
  it('exibe status, squad e supervisor, sem localização nem carga vigente', () => {
    const markup = renderToStaticMarkup(<ProfileSummary profile={demoCollaborator} assignment={demoAssignmentSnapshot} />)
    for (const text of ['Ativo', 'Engenharia de Automação', 'Jeen Carlos E. Azevedo']) expect(markup).toContain(text)
    for (const text of ['Localização', 'São Paulo', 'Carga diária vigente']) expect(markup).not.toContain(text)
    expect(markup).toContain('Use &quot;Editar Perfil&quot;')
  })

  it('com login Microsoft mostra equipe, supervisor e cargo definidos pela diretoria', () => {
    const markup = renderToStaticMarkup(<ProfileSummary profile={demoCollaborator} managedByCompany jobTitle="Engenheiro"
      assignment={{ squadId: 't1', squadName: 'S12 - RENATO', supervisorId: 'renato', supervisorName: 'Renato Resende' }} />)
    for (const text of ['Equipe atual', 'S12 - RENATO', 'Renato Resende', 'Engenheiro', 'definidos pela diretoria']) expect(markup).toContain(text)
    expect(markup).not.toContain('Jeen Carlos')
    expect(markup).not.toContain('Editar Perfil')
  })

  it('com login Microsoft e sem equipe mostra não definido', () => {
    const markup = renderToStaticMarkup(<ProfileSummary profile={demoCollaborator} managedByCompany jobTitle={null} assignment={null} />)
    expect(markup).toContain('Não definida')
    expect(markup).toContain('Não definido')
    expect(markup).not.toContain(demoCollaborator.jobTitle)
  })

  it('permite escolher somente squad e informa que o supervisor é automático', () => {
    const markup = renderToStaticMarkup(<SquadSelector squads={demoSquads} activeSquadId="squad-automation" isSaving={false} onChange={vi.fn()} />)
    expect(markup).toContain('for="active-squad"')
    expect(markup).toContain('supervisor será definido automaticamente')
    expect(markup).not.toContain('Selecione o supervisor')
  })

})
