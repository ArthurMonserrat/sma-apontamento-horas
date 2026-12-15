import { calendarStatePresentation } from './presentation'
import { CalendarStateBadge } from './CalendarStateBadge'

export function CalendarLegend({ omitNoWorkload = false }: { omitNoWorkload?: boolean }) {
  return (
    <div aria-label="Legenda do calendário" className="flex flex-wrap gap-2">
      {Object.keys(calendarStatePresentation).filter((state) => !omitNoWorkload || state !== 'NO_WORKLOAD').map((state) => (
        <CalendarStateBadge key={state} state={state as keyof typeof calendarStatePresentation} />
      ))}
    </div>
  )
}
