import { useCounterSession } from './useCounterSession'

/** Named for what changes it: a sold-out switch reads it again (`invalidate('menu')`), a payment doesn't. */
export const orderMenuKey = (branchId: string) => `menu:counter:${branchId}`

/**
 * The branch's menu as customers see it: what New order sells (D340), and where the orders' photos
 * come from (D344). One request for both, kept for a minute between the counter's pages. Nothing
 * waits for it. Refused while the cafe is paused or the branch is over its plan, so not asked then.
 */
export function useOrderMenu(branchId: MaybeRefOrGetter<string>) {
  const { isBranchLocked } = useCounterSession()
  const { paused } = useCafePause()
  return useApiQuery(
    () => orderMenuKey(toValue(branchId)),
    async request => paused.value || isBranchLocked(toValue(branchId)) ? null : await apiClient.public.menu.get({ branchId: toValue(branchId) }, request),
    { server: false, staleTime: REFERENCE_STALE_TIME },
  )
}
