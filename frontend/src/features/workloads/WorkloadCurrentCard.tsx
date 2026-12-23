import { getJobTitleWorkloadMinutes } from '../../config/business'
import { formatMinutes } from '../time-entries/domain'
import type { WorkloadWeekday } from './types'
import type { EffectiveWeekdayWorkload } from './infrastructure/workloadExceptionService'

type Props = {
  workload: EffectiveWeekdayWorkload | null
  jobTitle?: string | null
  isLoading?: boolean
  error?: string | null
  label?: string
}

const weekdays: Array<[WorkloadWeekday, string]> = [
  ['monday', 'Seg'], ['tuesday', 'Ter'], ['wednesday', 'Qua'], ['thursday', 'Qui'], ['friday', 'Sex'],
]

function compactHours(minutes: number) {
  const hours = Math.floor(minutes / 60)
  const remainingMinutes = minutes % 60
  return remainingMinutes === 0 ? `${hours}h` : `${hours}h${String(remainingMinutes).padStart(2, '0')}`
}

function formatDate(date: string) {
  const [year, month, day] = date.split('-')
  return `${day}/${month}/${year}`
}

export function WorkloadCurrentCard({ workload, jobTitle, isLoading = false, error = null, label = 'Carga atual' }: Props) {
  const weekdayValues = workload ? Object.values(workload.weekdayMinutes) : []
  const uniform = weekdayValues.length > 0 && weekdayValues.every((minutes) => minutes === weekdayValues[0])
  const headline = uniform ? `${compactHours(weekdayValues[0])} por dia útil` : 'Carga variável por dia útil'
  const cleanJobTitle = jobTitle?.trim() || 'Cargo não informado'
  const standardMinutes = getJobTitleWorkloadMinutes(jobTitle)

  return (
    <section className="rounded-xl border ui-border ui-surface-subtle p-4" aria-label={label}>
      <p className="text-xs font-bold uppercase tracking-wider ui-text-subtle">{label}</p>
      {isLoading && <p role="status" className="mt-2 text-sm ui-text-muted">Carregando carga vigente…</p>}
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-700 dark:text-red-300">{error}</p>}
      {!isLoading && !error && !workload?.workloadDefined && <p className="mt-2 text-sm font-semibold ui-text-muted">Carga horária ainda não definida pelo supervisor.</p>}
      {!isLoading && !error && workload?.workloadDefined && (
        <div className="mt-2 space-y-1">
          <p className="text-lg font-extrabold ui-heading">
            {headline}{workload.source === 'JOB_TITLE' ? ' · definida pelo cargo' : ''}
            {workload.source === 'CONTRACTUAL' ? ` · carga contratual desde ${formatDate(workload.effectiveFrom)}` : ''}
          </p>
          {workload.source === 'SUPERVISOR_EXCEPTION' && (
            <p className="text-sm ui-text-muted">Exceção individual desde {formatDate(workload.effectiveFrom)}.</p>
          )}
          <p className="text-xs ui-text-muted">Cargo: {cleanJobTitle}, padrão {compactHours(standardMinutes)}.</p>
          {!uniform && <p className="pt-1 text-xs ui-text-muted">{weekdays.map(([day, shortLabel]) => `${shortLabel} ${formatMinutes(workload.weekdayMinutes[day])}`).join(' · ')}</p>}
        </div>
      )}
    </section>
  )
}
