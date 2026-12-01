import type { DayApprovalStatus } from '../approvals/types'
import type { TimeEntryStatus } from '../time-entries/types'
import { isCountableTimeEntryStatus } from '../time-entries/domain'

type HistoryEntryActionContext = {
  entryStatus: TimeEntryStatus
  approvalStatus: DayApprovalStatus | null
  canMutate: boolean
  hasIntegralEventConflict: boolean
}

export function getHistoryEntryActions(context: HistoryEntryActionContext) {
  const mutable = isCountableTimeEntryStatus(context.entryStatus)
    && context.entryStatus !== 'APPROVED'
    && context.canMutate
    && context.approvalStatus !== 'APPROVED'
    && !context.hasIntegralEventConflict

  return {
    edit: mutable,
    duplicate: mutable,
    cancel: mutable,
    completeCorrection: mutable && context.approvalStatus === 'CORRECTION_REQUESTED',
    readOnly: !mutable,
  }
}
