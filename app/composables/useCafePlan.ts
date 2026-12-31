import type { PlanNeed } from '#shared/contracts/plan-values'

/**
 * The cafe's plan with its days and usage, for its owner only (D328): the plan page, the reminder and
 * whether Add branch or Add staff is at the limit. Nobody else asks for it (the route refuses them),
 * nor while the platform has paused the cafe. A write that adds or removes staff or a branch
 * invalidates `plan`.
 */
export function useCafePlan() {
  const { isOwner } = usePlan()
  const { paused } = useCafePause()
  const allowed = computed(() => isOwner.value && !paused.value)
  const query = useApiQuery(
    'plan:overview',
    async request => (allowed.value ? await apiClient.admin.plan.get(undefined, request) : null),
    { watch: [allowed], immediate: allowed.value, staleTime: REFERENCE_STALE_TIME },
  )

  /** At the limit: what is missing to add one more. Unknown: nothing, and the server answers. */
  const atLimit = (limit: 'branches' | 'staff'): PlanNeed | undefined => {
    const plan = query.data.value
    return plan && plan.usage[limit] >= plan.limits[limit] ? { limit, max: plan.limits[limit] } : undefined
  }

  return { ...query, atLimit }
}
