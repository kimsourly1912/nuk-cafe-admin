import type { PlanFeature, PlanNeed } from '#shared/contracts/plan-values'

/**
 * What the cafe's plan includes (D328), from the session of the workspace on screen: for fading what
 * isn't in it. The server decides; a screen that is wrong gets a 403 `PLAN_REQUIRED`, which opens the
 * plan window too (`plugins/api.ts`).
 *
 * @example
 * const { needs } = usePlan()
 * <PlanButton :need="needs('promotions')" label="New promotion" @click="newPromotion()" />
 */
export function usePlan() {
  const router = useRouter()
  const { user: admin } = useWorkspaceSession('admin')
  const { user: counter } = useWorkspaceSession('counter')
  const atCounter = computed(() => /^\/counter(?:\/|$)/.test(splitTenantUrl(router.currentRoute.value.path)?.path ?? ''))
  /** `undefined` while the session isn't known: nothing is faded then. */
  const features = computed(() => (atCounter.value ? counter.value : admin.value)?.plan.features)

  const has = (feature: PlanFeature) => features.value?.includes(feature) ?? true
  /** What is missing for a control that uses `feature`, or nothing. */
  const needs = (feature: PlanFeature): PlanNeed | undefined => (has(feature) ? undefined : { feature })

  /** The cafe's owner, in the admin: only they see prices and the plan page. Never at the counter. */
  const isOwner = computed(() => !atCounter.value && Boolean(admin.value?.permissions.includes('plan:read')))
  /** The plan whose rules apply now; the admin only. */
  const applies = computed(() => (atCounter.value ? undefined : admin.value?.plan.applies))

  return { has, needs, isOwner, applies, atCounter }
}
