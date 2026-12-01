import type { SupabaseClient } from '@supabase/supabase-js'

export type ActivityCatalogItem = {
  id: string
  groupId: string
  groupName: string
  name: string
  sortOrder: number
  type: 'TRABALHO' | 'AUSENCIA_JUSTIFICADA' | 'FOLGA_DESCONTADA'
}

export type ActivityCatalogResult = {
  items: ActivityCatalogItem[]
  departmentDefined: boolean
  departmentName: string | null
}

type ActivityRow = {
  activity_id: string
  activity_group_id: string
  activity_group_name: string
  activity_name: string
  activity_sort_order: number
  activity_type: ActivityCatalogItem['type']
  department_defined: boolean
  department_name: string | null
}

export function filterActivityCatalog(items: ActivityCatalogItem[], query: string) {
  const normalized = query.trim().toLocaleLowerCase()
  return items.filter((item) => !normalized || `${item.name} ${item.groupName}`.toLocaleLowerCase().includes(normalized))
}

export async function listMyActivityCatalog(client: SupabaseClient): Promise<ActivityCatalogResult> {
  const { data, error } = await client.rpc('banco1_get_my_activities')
  if (error) throw new Error('Não foi possível carregar as atividades do seu departamento.')
  const rows = (data ?? []) as ActivityRow[]
  return {
    items: rows.map((row) => ({
      id: row.activity_id,
      groupId: row.activity_group_id,
      groupName: row.activity_group_name,
      name: row.activity_name,
      sortOrder: row.activity_sort_order,
      type: row.activity_type,
    })),
    departmentDefined: rows[0]?.department_defined ?? false,
    departmentName: rows[0]?.department_name ?? null,
  }
}
