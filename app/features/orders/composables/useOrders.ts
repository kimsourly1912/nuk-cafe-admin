import type { ApiFetchOptions } from '~/utils/api-fetch'
import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import type { CustomerOrders, Order } from '#shared/contracts/orders'
import { isInProgress } from '../utils/order'

/** How often an order in progress is read again while its page is visible (D114, like the counter, D102). */
export const ORDER_REFRESH_MS = 10_000

/** Past orders shown at first, and added by each "Load more". */
export const PAST_PAGE_SIZE = 20

/**
 * Polls `refresh` every 10 seconds while the tab is visible and `active` holds; the data-freshness
 * plugin already refetches when the customer comes back to the tab (D22). Live pushes may replace
 * this later (docs/plans/live-updates.md).
 */
function usePolling(active: () => boolean, pending: () => boolean, refresh: () => unknown) {
  const visibility = useDocumentVisibility()
  useIntervalFn(() => {
    if (visibility.value === 'visible' && active() && !pending()) void refresh()
  }, ORDER_REFRESH_MS)
}

/**
 * One order (`GET /api/shop/orders/{id}`), refreshed while it's still in progress, and when it
 * last arrived ("Updated just now"). Browser-only: only its customer may read it.
 */
export function useOrderTracking(id: MaybeRefOrGetter<string>) {
  const query = useApiQuery(
    () => `orders:order:${toValue(id)}`,
    request => apiClient.shop.orders.get({ orderId: toValue(id) }, request),
    { server: false },
  )
  const updatedAt = ref<number | null>(null)
  watch(() => query.data.value, (order) => {
    if (order) updatedAt.value = Date.now()
  })
  usePolling(() => Boolean(query.data.value && isInProgress(query.data.value.status)), () => query.pending.value, query.refresh)
  return { ...query, updatedAt }
}

/**
 * The customer's orders (`GET /api/shop/orders`, D106): in progress, then the past ones, 20 at a
 * time. Keep a single query for the history screen so a failed expansion retains its rows.
 */
export function useCustomerOrders(options: { poll?: boolean, pages?: Ref<number> } = {}) {
  const { poll = false, pages = ref(1) } = options
  const query = useApiQuery(
    options.pages ? 'orders:history' : 'orders:list:1',
    request => loadPages(pages.value, request),
    { server: false, watch: [pages] },
  )
  if (poll) usePolling(() => Boolean(query.data.value?.inProgress.length), () => query.pending.value, query.refresh)
  return query
}

async function loadPages(count: number, request: ApiFetchOptions): Promise<CustomerOrders> {
  // Each page is a snapshot. Completing or cancelling an order increases the past total,
  // shifting offsets. Retry the whole window once instead of displaying a gap or duplicate.
  for (let attempt = 0; attempt < 2; attempt++) {
    const answers = await Promise.all(Array.from({ length: count }, (_, index) =>
      apiClient.shop.orders.list({ page: index + 1, pageSize: PAST_PAGE_SIZE }, request)))
    const first = answers[0]!
    if (answers.every(answer => answer.past.total === first.past.total)) {
      const items = answers.flatMap(answer => answer.past.items)
      return { inProgress: first.inProgress, past: { ...first.past, items } }
    }
  }
  throw new Error('Order history changed while loading. Please retry.')
}

/**
 * The customer's cancel while unpaid (`POST /api/shop/orders/{id}/cancel`, D106). The sheet keeps
 * its own state and shows a refusal in place (like the counter's panel, D102); the key stays the
 * same for Try again, so a lost answer never cancels twice.
 */
export async function cancelOrder(order: Pick<Order, 'id' | 'version'>, key: string) {
  const cancelled = await apiClient.shop.orders.cancel({ orderId: order.id, version: order.version }, { idempotencyKey: key })
  await invalidate('orders')
  return cancelled
}

/** How often a link made but not used yet is checked, to show "We'll message you" once Start was tapped. */
export const READY_ALERT_WAITING_MS = 3_000

/**
 * "Message me on Telegram when it's ready" for one order (D157): whether the customer asked
 * (`GET /api/shop/orders/{id}/telegram`), read again every 3 seconds while a link waits for its
 * Start in Telegram and the tab is visible, and the mutation that makes a link.
 */
export function useOrderReadyAlert(id: MaybeRefOrGetter<string>) {
  const query = useApiQuery(
    () => `orders:telegram:${toValue(id)}`,
    request => apiClient.shop.orders.telegram.status({ orderId: toValue(id) }, request),
    { server: false },
  )
  const visibility = useDocumentVisibility()
  useIntervalFn(() => {
    if (visibility.value === 'visible' && query.data.value?.status === 'waiting' && !query.pending.value) void query.refresh()
  }, READY_ALERT_WAITING_MS)

  const createLink = useMutation(
    (orderId: string) => apiClient.shop.orders.telegram.link({ orderId }),
    { id: 'orders:telegram-link', key: orderId => orderId, successMessage: false, errorMessage: 'Couldn\'t make the Telegram link' },
  )
  return { query, createLink }
}
