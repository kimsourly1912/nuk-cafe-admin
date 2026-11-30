import type { ActivityQuery } from '#shared/contracts/platform-activity'
import { ACTIVITY_PATH } from './usePlatformSession'

/** The console's Overview and Activity (step P3, D191). */

/** Activity for one cafe: its page's "See all". */
export const cafeActivityPath = (cafeId: string) => `${ACTIVITY_PATH}?tenantId=${encodeURIComponent(cafeId)}`

/** The Overview's counts, in one read. */
export function usePlatformOverview() {
  return useApiQuery('platform:overview', () => apiClient.platform.overview.get())
}

/** The platform team's actions, a page at a time. Refetches whenever `query` changes. */
export function useActivityList(query: MaybeRefOrGetter<Partial<ActivityQuery>>) {
  return useApiQuery('platform:activity', () => apiClient.platform.activity.list(toValue(query)), {
    watch: [() => ({ ...toValue(query) })],
  })
}

/** The latest platform actions on one cafe, for its page. */
export function useCafeActivity(cafeId: MaybeRefOrGetter<string>, pageSize = 5) {
  return useApiQuery(`platform:cafe-activity:${toValue(cafeId)}`, () =>
    apiClient.platform.activity.list({ tenantId: toValue(cafeId), pageSize }))
}

/** The super admins, for Activity's "Who" filter: a handful of accounts. */
export function useSuperadmins() {
  return useApiQuery('platform:superadmins', () =>
    apiClient.platform.accounts.list({ kind: 'superadmin', pageSize: 100 }))
}

/** The cafe Activity is filtered to, for its name; `null` without one. */
export function useActivityCafe(cafeId: () => string | undefined) {
  return useApiQuery('platform:activity-cafe', async () => {
    const id = cafeId()
    return id ? apiClient.platform.tenants.get({ tenantId: id }) : null
  }, { watch: [cafeId] })
}

/** System health (P4, D192): counts and dates, one read. */
export function usePlatformHealth() {
  return useApiQuery('platform:health', () => apiClient.platform.health.get())
}
