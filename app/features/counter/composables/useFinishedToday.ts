import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'

/** Finished orders are looked up less often than the active queue, and each page holds at most 500 rows. */
const FINISHED_REFRESH_MS = 30_000

/** Refresh the branch's finished list while it is visible so another device's changes appear (D117). */
export function useFinishedToday(branchId: MaybeRefOrGetter<string>) {
  const query = useApiQuery(
    () => `counter:finished:${toValue(branchId)}`,
    async (request) => {
      const branch = toValue(branchId)
      const read = (cursor?: string) => apiClient.counter.orders.finished({ branchId: branch, cursor }, request)
      let first = await read()
      const orders = [...first.orders]
      let cursor = first.nextCursor
      while (cursor) {
        const page = await read(cursor)
        // The branch crossed 04:00 between reads. Start the new day without the old cursor.
        if (page.businessDate !== first.businessDate) {
          first = await read()
          orders.length = 0
          orders.push(...first.orders)
          cursor = first.nextCursor
          continue
        }
        orders.push(...page.orders)
        cursor = page.nextCursor
      }
      return { businessDate: first.businessDate, orders, nextCursor: null }
    },
    { server: false },
  )

  const visibility = useDocumentVisibility()
  useIntervalFn(() => {
    if (visibility.value === 'visible' && !query.pending.value) void query.refresh()
  }, FINISHED_REFRESH_MS)

  return query
}

/** One order with every step and who took it, for the panel (`null`: nothing open). */
export function useOrderHistory(branchId: MaybeRefOrGetter<string>, orderId: MaybeRefOrGetter<string | null>) {
  return useApiQuery(
    () => `counter:history:${toValue(orderId) ?? 'none'}`,
    async (request) => {
      const id = toValue(orderId)
      if (!id) return null
      return apiClient.counter.orders.history({ branchId: toValue(branchId), orderId: id }, request)
    },
    { server: false },
  )
}
