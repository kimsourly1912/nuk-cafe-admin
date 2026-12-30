import type { AsyncDataOptions, NuxtApp } from '#app'
import type { ApiQueryRequest } from '~/utils/api-fetch'

/** `staleTime` for reference data: libraries, pickers' options, settings (D173). */
export const REFERENCE_STALE_TIME = 60_000

export interface ApiQueryOptions<T, DefaultT> extends AsyncDataOptions<T, T, never[], DefaultT> {
  /**
   * Keep the data after the last component using it unmounts (D173). When it's next shown: younger
   * than this (ms), no request; older, shown at once and refetched. A write (`invalidate`, here or
   * in another tab) or a failed load means it's never shown again: the next visit loads fresh. Set
   * it where the query is defined, so every call site of the key passes the same options.
   */
  staleTime?: number
  /** Public data used across login and logout. Never enable for identity-bound data. */
  anyIdentity?: boolean
}

/** Not `retryable` alone: a 429 is safe to keep reading through, but its write must wait. */
const keepsData = (error: ApiError) => error.retryable || error.kind === 'rate_limited'

/**
 * `useAsyncData` for API reads, with the same shape as `useMutation`:
 * `pending` is a boolean and `error` is already an `ApiError` (user-safe `message`, `kind`).
 *
 * Keys must be `<feature>:<name>` so `invalidate('<feature>')` can refresh them.
 * Pass the handler's request options to every API read it starts.
 *
 * @example
 * const { data, pending, refreshing, error, refresh } = useApiQuery(
 *   'staff:list',
 *   request => apiClient.admin.staff.list(toValue(query), request),
 *   { watch: [() => ({ ...toValue(query) })] },
 * )
 */
export function useApiQuery<T, DefaultT = undefined>(
  key: MaybeRefOrGetter<string>,
  handler: (request: ApiQueryRequest) => Promise<T>,
  options?: ApiQueryOptions<T, DefaultT>,
) {
  if (import.meta.dev && !/^[\w-]+:/.test(toValue(key))) {
    console.warn(`[useApiQuery] key "${toValue(key)}" should be "<feature>:<name>" so invalidate() can find it.`)
  }

  const { watch: watchSources, staleTime, anyIdentity, ...asyncOptions } = options ?? {}
  const identity = import.meta.client ? useSessionIdentity() : undefined
  // Only the current read may update freshness or trigger session effects. SSR uses Nuxt's
  // request-local signal, with no browser cache or identity state.
  const tracked = async (_nuxtApp: NuxtApp, { signal }: { signal: AbortSignal }) => {
    if (import.meta.server) return handler({ signal, isCurrent: () => !signal.aborted, anyIdentity })
    const startedIn = identity?.generation.value
    const started = queryStarted(toValue(key))
    const isCurrent = () => !signal.aborted && started.isCurrent() && (anyIdentity || identity?.generation.value === startedIn)
    const cancelled = () => new DOMException('This query is no longer current.', 'AbortError')
    const onAbort = () => started.settle(signal.reason?.name === 'TimeoutError' ? false : undefined)
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      const result = await handler({ signal, isCurrent, anyIdentity })
      if (!isCurrent()) throw cancelled()
      started.settle(true)
      return result
    }
    catch (error) {
      if (!isCurrent()) {
        started.settle()
        throw cancelled()
      }
      started.settle(false)
      throw error
    }
    finally {
      signal.removeEventListener('abort', onAbort)
    }
  }
  // `watch` is handled here, not by useAsyncData: in Nuxt 4.5 its watch path (debounceTick) waits
  // for a running request and only then fetches again, so one slow response (e.g. an older
  // search) blocked the newer one and was shown first. `refresh()` cancels instead: the newer
  // request starts at once and the older response is ignored (docs/decisions.md D30).
  // Nuxt's default `dedupe: 'cancel'` also applies to the first fetch: a second component mounting
  // the key while it loads cancelled the load and started another, so a form and a section of it
  // sharing a query read it twice (D173). The first fetch joins instead; every refresh still
  // cancels (`refresh` below, `invalidate`), so a load started before a write never counts after it.
  asyncOptions.dedupe ??= 'defer'
  // Kept data (D173): a custom `getCachedData` also stops Nuxt purging the key on unmount. Only the
  // first fetch asks; refreshes always load.
  if (staleTime !== undefined) {
    asyncOptions.getCachedData = (cacheKey, nuxtApp, context) => {
      if (nuxtApp.isHydrating) return nuxtApp.payload.data[cacheKey]
      if (context.cause === 'initial' && queryReusable(cacheKey)) return nuxtApp.payload.data[cacheKey]
    }
  }
  const asyncData = useAsyncData(key, tracked, asyncOptions)
  const { data, status, error: rawError, clear } = asyncData
  const refresh: typeof asyncData.refresh = (refreshOptions = {}) => asyncData.refresh({ dedupe: 'cancel', ...refreshOptions })
  if (watchSources) watch(watchSources, () => refresh())
  if (import.meta.client) {
    // `invalidate()` refreshes the keys on screen through this (with cancel, see above).
    const unregister = registerQuery({ key: () => toValue(key), refresh: () => refresh(), clear, pending: () => status.value === 'pending' })
    if (getCurrentScope()) onScopeDispose(unregister)
    // Rendered by the server with the page: as fresh as a load now, not "never loaded" (D173).
    if (useNuxtApp().isHydrating && data.value != null) queryHydrated(toValue(key))
    // Shown from what was kept, but older than `staleTime`: refetch behind it.
    if (staleTime !== undefined && data.value != null && !queryRunning(toValue(key)) && queryAge(toValue(key)) >= staleTime) void refresh()
  }

  // Keep what was shown when a refresh fails for the connection or the server (D150), or is asked to
  // wait (429, D327): none of them says the data is gone, or the person signed out. Nuxt resets
  // `data` to its default on any error, which emptied the counter's board and the customer's order
  // page on a Wi-Fi drop (and stopped the order page's polling). Nuxt's failure path sets a new
  // error and then resets `data` in the same tick; only that reset is undone, synchronously, so
  // watchers of `data` never see the gap. Every other reset (`clear()`, the session boundary's
  // `clearNuxtData`) forgets the kept copy: another person's data is never put back. (Nuxt 4.5's
  // clear also drops the error first; this check doesn't rely on that order.) Never for another
  // key, nor after a refusal (401, 403, 404…).
  let last: { key: string, value: T } | null = null
  let justFailed = false
  watch(rawError, (value) => {
    justFailed = Boolean(value)
  }, { flush: 'sync' })
  watch(data, (value) => {
    if (value != null) {
      last = { key: toValue(key), value: value as T }
      justFailed = false
      return
    }
    const keep = justFailed && last?.key === toValue(key) && rawError.value != null && keepsData(ApiError.from(rawError.value))
    justFailed = false
    if (!keep || !last) {
      last = null
      return
    }
    ;(data as Ref<unknown>).value = last.value
  }, { flush: 'sync', immediate: true })

  const pending = computed(() => status.value === 'pending')
  return {
    data,
    status,
    refresh,
    execute: refresh,
    clear,
    /** Any request in flight (first load or refresh). */
    pending,
    /** First load: nothing to show yet. */
    loading: computed(() => pending.value && data.value == null),
    /** Reloading while previous data is still shown. */
    refreshing: computed(() => pending.value && data.value != null),
    error: computed(() => (rawError.value ? ApiError.from(rawError.value) : undefined)),
  }
}
