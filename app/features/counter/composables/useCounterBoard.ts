import type { CounterOrder, OrderStatus } from '#shared/contracts/orders'
import { openingText } from '~/features/menu'
import { waitingOrders } from '../utils/waiting'
import { itemPhotos } from '../utils/photos'
import { queueLongStale, queueTitle, repeatedNumbers } from '../utils/counter'
import { newOrderBlocked } from '../utils/new-order'
import { useBranchOpening } from './useBranchOpening'
import { useCounterActions } from './useCounterActions'
import { useCounterQueue } from './useCounterQueue'
import { useCounterSession } from './useCounterSession'
import { useOrderMenu } from './useOrderMenu'

/**
 * The branch's waiting orders and the one that is open (D344): what the phone's page and the tablet's
 * screen share. The queue refreshes every 10 seconds; the open order only changes when the cashier
 * chooses one, or is done with it.
 *
 * Beside the menu an order is always open: after one is paid, moved on or cancelled, the first waiting
 * order takes its place. A refresh never does that: an order that leaves the queue meanwhile says so.
 */
export function useCounterBoard(branchId: Ref<string>, options: { beside: Ref<boolean> }) {
  const { beside } = options
  const live = useCounterQueue(branchId)
  const { query, queue, updatedAt, localNow, muted, sound } = live
  const { can, isBranchLocked } = useCounterSession()
  const orders = computed(() => queue.value?.orders ?? [])
  const waiting = computed(() => waitingOrders(orders.value))
  const duplicates = computed(() => repeatedNumbers(orders.value))
  const actions = useCounterActions(branchId, () => orders.value)
  const menu = useOrderMenu(branchId)
  const photos = computed(() => itemPhotos(menu.data.value))

  // Two minutes without an update while refreshing fails: a red alert, "⚠" in the tab and a warning
  // sound once, for a cashier who isn't looking at the screen (D150).
  const longStale = computed(() => queueLongStale(Boolean(query.error.value), updatedAt.value, localNow.value))
  watch(longStale, (stale) => {
    if (stale && !muted.value) sound.warning()
  })
  // The tab says how many orders wait for payment, so a background tab still shows them (D149).
  useHead({ title: () => queueTitle(orders.value, longStale.value) })

  // The platform paused the whole cafe (D323), or the branch is over its plan (D328): no order can arrive.
  const { paused: cafePaused } = useCafePause()
  const finishing = computed(() => cafePaused.value || isBranchLocked(branchId.value))
  const opening = useBranchOpening(branchId, { fromQueue: true })
  const blocked = computed(() => newOrderBlocked({
    cafePaused: cafePaused.value,
    locked: isBranchLocked(branchId.value),
    openNow: opening.value?.openNow ?? null,
    opensText: opening.value ? openingText(opening.value) : undefined,
  }))
  /** An order can be made here now: the tablet shows the menu. */
  const sells = computed(() => can(branchId.value, 'order:create') && !blocked.value && opening.value?.openNow === true)

  // --- The open order ---
  const selectedId = ref<string | null>(null)
  /** On screen: always beside the menu, over the page on a phone. */
  const opened = ref(false)
  /** Counts the cashier's own choices, so the focus and the next press follow those only. */
  const chosen = ref(0)
  /** Just made here: shown before the queue has it. */
  const made = shallowRef<CounterOrder | null>(null)
  const selected = computed(() => orders.value.find(order => order.id === selectedId.value)
    ?? (made.value?.id === selectedId.value ? made.value : null))
  /** The order the cashier just finished with: not chosen again until the queue has its next state. */
  let left: Pick<CounterOrder, 'id' | 'version'> | null = null

  /** The open order was the cashier's choice, not the next one by itself. */
  let byCashier = false

  function openOrder(order: CounterOrder) {
    byCashier = true
    selectedId.value = order.id
    opened.value = true
    chosen.value++
  }
  function closeOrder() {
    opened.value = false
    if (!beside.value) return
    left = selected.value
    selectedId.value = null
  }
  watch([beside, selectedId, waiting], () => {
    if (!beside.value || (selectedId.value && (opened.value || selected.value))) return
    const next = waiting.value.find(order => order.id !== left?.id || order.version !== left.version)
    selectedId.value = next?.id ?? null
    opened.value = next !== undefined
    byCashier = false
  }, { immediate: true })
  // Turned narrower, an order that opened by itself doesn't cover a phone's page. Turned wider, one
  // that was closed there makes room for the next.
  watch(beside, (wide) => {
    if (!wide && !byCashier) opened.value = false
    if (wide && !opened.value) selectedId.value = null
  })
  watch(branchId, () => {
    selectedId.value = null
    opened.value = false
    made.value = null
  })

  const reload = () => query.refresh()
  async function reloadOrder(orderId: string): Promise<OrderStatus | undefined> {
    await reload()
    const order = selected.value
    if (query.status.value === 'success' && order?.id === orderId) return order.status
  }

  /** Opens an order made here with its payment, before the queue has read it. */
  async function openMade(order: CounterOrder) {
    made.value = order
    openOrder(order)
    await reload()
    if (query.status.value === 'success' && made.value?.id === order.id) made.value = null
  }

  /** A row's own button: the payment opens the order, the other steps are one tap. */
  async function act(order: CounterOrder) {
    if (order.status === 'awaiting_payment') return openOrder(order)
    const advanced = await actions.advance(order)
    if (advanced && beside.value && selectedId.value === order.id) closeOrder()
  }

  return {
    ...live,
    orders,
    waiting,
    duplicates,
    actions,
    photos,
    longStale,
    finishing,
    opening,
    blocked,
    sells,
    selectedId,
    selected,
    opened,
    chosen,
    openOrder,
    openMade,
    closeOrder,
    act,
    reload,
    reloadOrder,
  }
}

export type CounterBoard = ReturnType<typeof useCounterBoard>
