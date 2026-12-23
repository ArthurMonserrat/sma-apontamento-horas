import { useEffect, useState } from 'react'
import { getCorporateToday } from '../../shared/lib/date'
import { workloadExceptionService, type EffectiveWeekdayWorkload } from '../workloads/infrastructure/workloadExceptionService'
import { WorkloadCurrentCard } from '../workloads/WorkloadCurrentCard'

export function WorkloadSummaryCard({ collaboratorId, jobTitle }: { collaboratorId: string; jobTitle?: string | null }) {
  const [workload, setWorkload] = useState<EffectiveWeekdayWorkload | null>(null)
  const [isLoading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    void workloadExceptionService.getEffective(collaboratorId, getCorporateToday()).then((loaded) => {
      if (active) setWorkload(loaded)
    }).catch((loadError) => {
      if (active) setError(loadError instanceof Error ? loadError.message : 'Não foi possível carregar a carga horária.')
    }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [collaboratorId])

  return <WorkloadCurrentCard workload={workload} jobTitle={workload?.jobTitle ?? jobTitle} isLoading={isLoading} error={error} label="Carga horária efetiva" />
}
