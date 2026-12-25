import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import type { BranchOpening } from '#shared/contracts/branches'
import { useCounterQueueQuery } from './useCounterQueue'

/** The header on pages without the queue reads the branch this often while the tab is visible. */
export const HEADER_REFRESH_MS = 30_000

function openingAlone(branchId: MaybeRefOrGetter<string>): ComputedRef<BranchOpening | null> {
  const { data, pending, refresh } = useApiQuery('counter:branch-status', request => apiClient.public.branches.list(undefined, request), { server: false })
  const visibility = useDocumentVisibility()
  // Refused while the platform has paused the whole cafe (D320).
  const { paused } = useCafePause()
  useIntervalFn(() => {
    if (visibility.value === 'visible' && !paused.value && !pending.value) void refresh()
  }, HEADER_REFRESH_MS)
  return computed(() => data.value?.find(branch => branch.id === toValue(branchId)) ?? null)
}

/**
 * Whether the branch is open now, followed while a counter page stays open past opening or closing
 * time; `null` until known. `fromQueue` (the queue page and its header): read from the queue's
 * answer, like the pause (`useBranchPause`, D310), so it asks nothing more.
 */
export function useBranchOpening(branchId: MaybeRefOrGetter<string>, options: { fromQueue?: boolean } = {}): ComputedRef<BranchOpening | null> {
  if (!options.fromQueue) return openingAlone(branchId)
  const { data } = useCounterQueueQuery(branchId)
  return computed(() => data.value?.opening ?? null)
}
