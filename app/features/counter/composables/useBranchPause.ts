import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import type { BranchPause, PauseBranchInput } from '#shared/contracts/branches'
import { HEADER_REFRESH_MS } from './useBranchOpening'
import { useCounterQueueQuery } from './useCounterQueue'
import { useCounterSession } from './useCounterSession'

/** Where a counter page reads the pause from, and where a pause saved here goes at once. */
interface PauseSource {
  current: ComputedRef<BranchPause | null>
  save: (saved: BranchPause) => void
  refresh: () => Promise<unknown>
}

/** The queue's answer carries it (D310): the page that shows the queue asks nothing more. */
function pauseInQueue(branchId: MaybeRefOrGetter<string>): PauseSource {
  const { data, refresh } = useCounterQueueQuery(branchId)
  return {
    current: computed(() => data.value?.pause ?? null),
    save: (saved) => {
      if (data.value) data.value = { ...data.value, pause: saved }
    },
    refresh,
  }
}

function pauseAlone(branchId: MaybeRefOrGetter<string>): PauseSource {
  // Refused at a branch over the plan (D328), which takes no online orders anyway.
  const { isBranchLocked } = useCounterSession()
  const { data, pending, refresh } = useApiQuery(() => `counter:pause:${toValue(branchId)}`, async request => isBranchLocked(toValue(branchId)) ? null : await apiClient.counter.pause.get({ branchId: toValue(branchId) }, request), { server: false })
  const visibility = useDocumentVisibility()
  // Refused while the platform has paused the whole cafe (D323).
  const { paused } = useCafePause()
  useIntervalFn(() => {
    if (visibility.value === 'visible' && !paused.value && !pending.value) void refresh()
  }, HEADER_REFRESH_MS)
  return {
    current: computed(() => data.value ?? null),
    save: (saved) => {
      data.value = saved
    },
    refresh,
  }
}

/**
 * The branch's pause of online orders (D199): read by everyone at the counter (the header's badge,
 * the queue's banner), set by managers and owners (the server checks `branch: ['pause']`).
 *
 * `fromQueue` (the queue page and its header): read from the queue's answer, so each refresh is one
 * request and another tablet's pause shows within 10 seconds. The other counter pages
 * ask for it, every 30 seconds.
 *
 * A saved pause shows at once. An answer asked for before it can't put the old state back: the
 * mutation's `invalidate` drops every counter read already on its way, then reads again.
 */
export function useBranchPause(branchId: MaybeRefOrGetter<string>, options: { fromQueue?: boolean } = {}) {
  const { current, save, refresh } = options.fromQueue ? pauseInQueue(branchId) : pauseAlone(branchId)
  const pausedUntil = computed(() => current.value?.pausedUntil ?? null)
  // The answer to a branch this page has left changes nothing here.
  const saveHere = (saved: BranchPause) => {
    if (saved.branchId === toValue(branchId)) save(saved)
  }

  const pause = useMutation(
    (input: PauseBranchInput) => apiClient.counter.pause.pause({ ...input, branchId: toValue(branchId) }),
    {
      id: 'counter:pause',
      key: () => toValue(branchId),
      lock: () => `branch-pause:${toValue(branchId)}`,
      successMessage: (saved: BranchPause) => `Online orders paused until ${saved.pausedUntil ? formatTime(saved.pausedUntil) : 'later'}`,
      errorMessage: 'Could not pause online orders',
      onSuccess: saveHere,
      invalidate: ['counter'],
    },
  )

  // Takes the branch, so its pending state can be read per branch (`isPending(branchId)`).
  const resume = useMutation(
    (input: { branchId: string, expectedUntil: string }) => apiClient.counter.pause.resume(input),
    {
      id: 'counter:resume',
      key: input => input.branchId,
      lock: input => `branch-pause:${input.branchId}`,
      onError: () => { void refresh() },
      successMessage: 'Online orders are on again',
      errorMessage: 'Could not resume online orders',
      onSuccess: saveHere,
      invalidate: ['counter'],
    },
  )

  function resumeCurrent(id: string) {
    if (current.value?.branchId === id && current.value.pausedUntil) {
      return resume.execute({ branchId: id, expectedUntil: current.value.pausedUntil })
    }
  }

  return { current, pausedUntil, pause, resume: { isPending: resume.isPending, execute: resumeCurrent } }
}
