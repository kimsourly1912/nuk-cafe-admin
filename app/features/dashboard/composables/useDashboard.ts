import type { ReportToday } from '#shared/contracts/reports'
import type { AdminSetupStep } from '~/types/admin-setup'
import type { SetupRow } from '../utils/setup'
import { readOnce, requiredLeft, setupRows } from '../utils/setup'

interface SetupChecklistOptions {
  /** This person hid the checklist: only the required steps are checked, unless one is left again. */
  hidden: MaybeRefOrGetter<boolean>
}

/**
 * "Set up your cafe" (D155): every feature's step, checked at once; a failed check doesn't stop the
 * others, and steps reading the same address share one request. Hidden (only possible once the
 * required steps are done), only those are checked: all still done, the checklist stays hidden and
 * the optional checks would be thrown away; one left to do again, the rest are checked too and the
 * whole checklist shows.
 */
export function useSetupChecklist(options: SetupChecklistOptions) {
  const { hidden } = options
  const steps = adminSetupSteps()

  async function check(): Promise<SetupRow[]> {
    const read = readOnce((path, fetchOptions) => apiFetch(path, fetchOptions))
    const run = async (list: AdminSetupStep[]) => setupRows(list, await Promise.allSettled(list.map(step => step.check(read))))
    if (toValue(hidden)) {
      const required = await run(steps.filter(step => !step.optional))
      if (!requiredLeft(required)) return required
    }
    return run(steps)
  }

  return useApiQuery('dashboard:setup', check)
}

/**
 * Today in every branch (D155): each branch's Reports summary for its business date, in one request
 * (`/admin/reports/today`) whatever the number of branches.
 */
export function useToday() {
  return useApiQuery('dashboard:today', () => apiFetch<ReportToday[]>('/admin/reports/today'))
}
