import { formatDatePtBr } from '../../shared/lib/date'
import { formatMinutes } from '../time-entries/domain'
import { getJobTitleLabel } from '../../config/business'
import type { EffectiveWorkloadHistory, WorkloadVersion } from './types'

type WorkloadHistoryProps = {
  versions: WorkloadVersion[]
  effectiveHistory?: EffectiveWorkloadHistory[]
}

export function WorkloadHistory({ versions, effectiveHistory = [] }: WorkloadHistoryProps) {
  const labels: Array<[keyof WorkloadVersion['weekdayMinutes'], string]> = [
    ['monday', 'Seg'], ['tuesday', 'Ter'], ['wednesday', 'Qua'], ['thursday', 'Qui'], ['friday', 'Sex'],
  ]
  return (
    <section className="rounded-2xl border ui-border p-5" aria-label="Histórico de cargas">
      <h2 className="text-lg font-extrabold ui-heading">Histórico de cargas</h2>
      {effectiveHistory.length === 0 && versions.length === 0 ? <p className="mt-3 text-sm ui-text-muted">Nenhuma carga cadastrada.</p> : (
        <ul className="mt-4 space-y-3">
          {[...effectiveHistory].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom)).map((version) => (
            <li key={version.id} className="rounded-xl ui-surface-subtle p-4">
              <strong className="ui-heading">{version.source === 'JOB_TITLE' ? `Cargo: ${getJobTitleLabel(version.jobTitle)}` : 'Exceção individual'}</strong>
              <p className="mt-1 text-sm ui-text-muted">{labels.map(([day, label]) => `${label} ${formatMinutes(version.weekdayMinutes[day])}`).join(' · ')}</p>
              <p className="mt-1 text-sm ui-text-muted">Vigente desde {formatDatePtBr(version.effectiveFrom)}{version.effectiveTo ? ` até ${formatDatePtBr(version.effectiveTo)}` : ''}</p>
            </li>
          ))}
          {effectiveHistory.length === 0 && [...versions].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom)).map((version) => (
            <li key={version.id} className="rounded-xl ui-surface-subtle p-4">
              <strong className="ui-heading">Exceção individual</strong>
              <p className="mt-1 text-sm ui-text-muted">{labels.map(([day, label]) => `${label} ${formatMinutes(version.weekdayMinutes[day])}`).join(' · ')}</p>
              <p className="mt-1 text-sm ui-text-muted">Vigente desde {formatDatePtBr(version.effectiveFrom)}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
