import { describe, expect, it, vi } from 'vitest'
import { filterActivityCatalog, listMyActivityCatalog, type ActivityCatalogItem } from './activityCatalog'

const items: ActivityCatalogItem[] = [
  { id: 'a1', groupId: 'g1', groupName: 'Projetos', departmentId: 'd1', departmentName: 'Projetos', name: 'Autodiagnóstico PNRs', sortOrder: 1, type: 'TRABALHO' },
  { id: 'a2', groupId: 'g2', groupName: 'Estudos', departmentId: 'd2', departmentName: 'Estudos', name: 'CAPEX', sortOrder: 2, type: 'TRABALHO' },
]

describe('catálogo de atividades', () => {
  it('filtra por nome ou grupo sem alterar o catálogo', () => {
    expect(filterActivityCatalog(items, 'capex')).toEqual([items[1]])
    expect(filterActivityCatalog(items, 'estudos')).toEqual([items[1]])
    expect(items).toHaveLength(2)
  })

  it('converte a RPC sem recalcular regras de saldo', async () => {
    const rpc = vi.fn(async () => ({ data: [{ activity_id: 'a1', activity_group_id: 'g1', activity_group_name: 'Projetos', department_id: 'd1', department_name: 'Projetos', activity_name: 'Autodiagnóstico PNRs', activity_sort_order: 1, activity_type: 'TRABALHO', department_defined: true }], error: null }))
    const result = await listMyActivityCatalog({ rpc } as never)
    expect(rpc).toHaveBeenCalledWith('banco1_get_my_activities')
    expect(result).toEqual({ items: [items[0]], departmentDefined: true, departmentNames: ['Projetos'], departmentName: 'Projetos' })
  })
})
