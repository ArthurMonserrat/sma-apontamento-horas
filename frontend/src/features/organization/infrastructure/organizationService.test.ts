import { describe, expect, it } from 'vitest'
import { validateOrganizationImport, type ActivityGroup, type Department, type OrganizationImport, type OrganizationTeam } from './organizationService'

const input: OrganizationImport = {
  departments: [{ name: 'Projetos BH', groupName: 'Projetos', sourceRow: 2 }],
  teams: [{ name: 'S2', departmentName: 'Projetos BH', supervisorEmail: 'supervisor@sma-eng.com.br', sourceRow: 2 }],
  collaborators: [
    { name: 'A', email: 'a@gmail.com', jobTitle: '', departmentName: 'Projetos BH', teamName: 'S2', sourceRow: 2 },
    { name: 'B', email: 'a@gmail.com', jobTitle: 'Estagiário', departmentName: 'Projetos BH', teamName: 'S2', sourceRow: 3 },
  ],
}

describe('validação do pré-cadastro', () => {
  it('aponta domínio, duplicidade e cargo vazio sem interromper a análise', () => {
    const groups: ActivityGroup[] = [{ id: 'g1', name: 'Projetos', sortOrder: 1, active: true }]
    const departments: Department[] = []
    const teams: OrganizationTeam[] = []
    const issues = validateOrganizationImport(input, { groups, departments, teams, people: [] })
    expect(issues.map((issue) => issue.message)).toEqual(expect.arrayContaining([
      'Supervisor sem cadastro corporativo.',
      'E-mail fora do domínio @sma-eng.com.br.',
      'Cargo vazio.',
      'E-mail duplicado na planilha.',
    ]))
    expect(issues.every((issue) => issue.sourceRow >= 2)).toBe(true)
  })
})
