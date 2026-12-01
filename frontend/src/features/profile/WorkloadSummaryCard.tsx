import { useEffect, useState } from 'react'
import { getCorporateToday } from '../../shared/lib/date'
import { formatMinutes } from '../time-entries/domain'
import { getJobTitleLabel } from '../../config/business'
import { workloadService } from '../workloads/infrastructure/workloadService'
import type { EffectiveWorkload } from '../workloads/types'

export function WorkloadSummaryCard({ collaboratorId, jobTitle }: { collaboratorId: string; jobTitle?: string | null }) {
  const [workload, setWorkload] = useState<EffectiveWorkload | null>(null)
  const [isLoading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    void workloadService.getEffective(collaboratorId, getCorporateToday()).then((loaded) => {
      if (active) setWorkload(loaded)
    }).catch((loadError) => {
      if (active) setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar a carga horária.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [collaboratorId])

  return (
    <section className="rounded-2xl border ui-border ui-surface p-5" aria-label="Carga horária efetiva">
      <p className="text-xs font-bold uppercase tracking-wider ui-text-subtle">Carga horária</p>
      {isLoading && <p className="mt-2 text-sm ui-text-muted">Carregando carga efetiva…</p>}
      {error && <p role="alert" className="mt-2 text-sm font-semibold text-red-700 dark:text-red-300">{error}</p>}
      {!isLoading && !error && !workload && <p className="mt-2 text-sm font-semibold ui-text-muted">Carga horária ainda não definida pelo supervisor.</p>}
      {!isLoading && !error && workload && (
        <div className="mt-2 space-y-1">
          <p className="text-lg font-extrabold ui-heading">{getJobTitleLabel(workload.jobTitle ?? jobTitle ?? null)}</p>
          <p className="text-sm ui-text-muted">{workload.dailyMinutes > 0 ? `${formatMinutes(workload.dailyMinutes)} por dia útil` : 'Jornada prevista zero no dia consultado'} · {workload.source === 'JOB_TITLE' ? 'derivada do cargo' : 'exceção individual'}</p>
          <p className="text-sm ui-text-muted">Vigente desde {workload.effectiveFrom}.</p>
        </div>
      )}
    </section>
  )
}
