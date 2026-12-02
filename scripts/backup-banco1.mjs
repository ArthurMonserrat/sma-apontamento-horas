import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const baseUrl = process.env.SUPABASE_URL?.replace(/\/$/, '')
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
const outputDir = process.argv[2]

if (!baseUrl || !serviceKey || !outputDir) {
  throw new Error('Informe SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY e a pasta de saída.')
}

const tables = [
  'profiles', 'profile_module_access', 'teams', 'team_members', 'team_supervisors',
  'banco1_time_entries', 'banco1_projects', 'banco1_project_activities', 'banco1_project_catalog',
  'banco1_project_sync_runs', 'workloads', 'banco1_job_title_history', 'banco1_departments',
  'banco1_department_history', 'banco1_activity_groups', 'banco1_activities', 'banco1_department_teams',
  'banco1_collaborator_preregistrations', 'banco1_holidays', 'banco1_time_off_requests',
  'banco1_profile_departments', 'banco1_profile_department_history',
  'banco1_preregistration_department_links', 'banco1_preregistration_match_issues',
  'access_preapprovals',
]

async function fetchTable(table) {
  const rows = []
  let offset = 0
  const pageSize = 1000
  while (true) {
    const response = await fetch(`${baseUrl}/rest/v1/${table}?select=*&offset=${offset}&limit=${pageSize}`, {
      headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
    })
    if (!response.ok) {
      const message = await response.text()
      if (response.status === 404 || response.status === 406) return { skipped: true, reason: `HTTP ${response.status}` }
      throw new Error(`Falha ao ler ${table}: HTTP ${response.status} (${message.slice(0, 200)})`)
    }
    const page = await response.json()
    rows.push(...page)
    if (!Array.isArray(page) || page.length < pageSize) break
    offset += pageSize
  }
  return { count: rows.length, rows }
}

await mkdir(outputDir, { recursive: true })
const snapshot = { generatedAt: new Date().toISOString(), tables: {} }
for (const table of tables) snapshot.tables[table] = await fetchTable(table)
const stamp = new Date().toISOString().replace(/[:.]/g, '-')
const file = join(outputDir, `banco1-backup-${stamp}.json`)
await writeFile(file, JSON.stringify(snapshot, null, 2), 'utf8')
console.log(`Backup concluído: ${file}`)
