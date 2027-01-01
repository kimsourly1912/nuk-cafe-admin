import { useDocumentVisibility, useIntervalFn, useLocalStorage } from '@vueuse/core'
import type { CounterOrder } from '#shared/contracts/orders'
import type { OrderSeen } from '../utils/counter'
import { NEW_FOR_MS, trackQueueOrders } from '../utils/counter'
import { useCounterSession } from './useCounterSession'
import { useCounterSound } from './useCounterSound'
import { useMadeHere } from './useMadeHere'

/** The new-order sound, on or off in this browser (the header's user menu, on every counter page). */
export const useCounterMuted = () => useLocalStorage('counter:muted', false, { initOnMounted: true })

/** The queue refreshes this often while the tab is visible (owner, 2026-09-29, D102). */
export const QUEUE_REFRESH_MS = 10_000

/** The queue's read, shared by the page and its header: one request for both (`useBranchPause`, D310). */
export function useCounterQueueQuery(branchId: MaybeRefOrGetter<string>) {
  return useApiQuery(
    () => `counter:queue:${toValue(branchId)}`,
    request => apiClient.counter.orders.queue({ branchId: toValue(branchId) }, request),
    { server: false },
  )
}

/**
 * The branch's queue (`GET /api/counter/{branchId}/orders`, D101), refreshed every 10 seconds while
 * the tab is visible (and on return, by the data-freshness plugin). Orders that appear after the
 * first load are marked new for a minute and play a short chime (`useCounterSound`), unless muted in
 * this browser or made on this device (D340).
 * `now` follows the server's clock (the answer carries it), so "Pay by" doesn't depend on the
 * tablet's.
 */
export function useCounterQueue(branchId: MaybeRefOrGetter<string>) {
  const query = useCounterQueueQuery(branchId)
  const { noteBranchLock } = useCounterSession()

  const visibility = useDocumentVisibility()
  useIntervalFn(() => {
    if (visibility.value === 'visible' && !query.pending.value) void query.refresh()
  }, QUEUE_REFRESH_MS)

  // --- The server's clock ---
  const offset = ref(0)
  const tick = ref(Date.now())
  useIntervalFn(() => {
    tick.value = Date.now()
  }, 15_000)
  const now = computed(() => tick.value + offset.value)

  // --- When the queue last loaded (D149) ---
  // A failed refresh keeps the board (`useApiQuery`, D150); this says how old it is.
  const updatedAt = ref<string | null>(null)

  // --- New orders ---
  const muted = useCounterMuted()
  const sound = useCounterSound()
  const { madeHere } = useMadeHere()
  const history = shallowRef<Map<string, OrderSeen> | null>(null)
  watch(() => toValue(branchId), () => {
    updatedAt.value = null
    history.value = null
  })
  // The orders, not the whole answer: a pause saved here changes only `pause` (`useBranchPause`),
  // and is not a newer load.
  watch(() => query.data.value?.orders, () => {
    const queue = query.data.value
    if (!queue) return
    noteBranchLock(toValue(branchId), queue.branchLocked)
    offset.value = Date.parse(queue.serverTime) - Date.now()
    tick.value = Date.now()
    updatedAt.value = new Date().toISOString()
    const { history: next, arrived } = trackQueueOrders(history.value, queue.orders, now.value, madeHere.value)
    history.value = next
    if (arrived && !muted.value) sound.chime()
  }, { immediate: true })

  const isNew = (order: CounterOrder) => {
    const seen = history.value?.get(order.id)?.firstSeen
    return Boolean(seen) && now.value - seen! < NEW_FOR_MS
  }

  return {
    query,
    /** The queue as last loaded: kept while a refresh fails (`query.error` says so, D150). */
    queue: computed(() => query.data.value ?? null),
    now,
    /** The server's clock minus this tablet's, for countdowns by the second (the KHQR's). */
    serverOffset: readonly(offset),
    /** When the queue last loaded, on this tablet's clock (`localNow`). */
    updatedAt: readonly(updatedAt),
    localNow: computed(() => tick.value),
    isNew,
    muted,
    /** The chime and the stale-queue warning; `blocked` until someone taps the page (D150). */
    sound,
  }
}
