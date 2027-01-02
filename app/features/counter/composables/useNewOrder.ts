import { useDocumentVisibility, useIntervalFn } from '@vueuse/core'
import type { CounterOrder, CreateCounterOrderInput } from '#shared/contracts/orders'
import { ORDER_MAX_LINES } from '#shared/contracts/order-values'
import type { CartLine } from '~/features/menu'
import { addLine, canAddLine, menuItems, menuSections, orderLines, resolveCart, setLineNote, setLineQuantity } from '~/features/menu'
import type { CreateFailure, PriceChange } from '../utils/new-order'
import { changedPrices, createFailure, unitPrices } from '../utils/new-order'
import { useMadeHere } from './useMadeHere'
import { useOrderMenu } from './useOrderMenu'

/** As the Sold out page promises: an open menu shows a change within a minute. */
const MENU_REFRESH_MS = 60_000

/** The request as it was sent: trying again sends exactly this, with the same key. */
interface SentOrder {
  key: string
  input: CreateCounterOrderInput & { branchId: string }
}

/**
 * The order being made at the counter (D340). It lives with the page only, never in this browser's
 * storage or the customer's cart: leaving the page (which asks first), signing out, another account
 * or another branch ends it.
 *
 * Prices and sold-out items come from the menu customers see; the server prices the order again and
 * refuses one whose prices changed. While no answer came, the order can't be edited: it may have been
 * made, so only the same request with the same key is sent again. Like a payment in the order panel,
 * it keeps its own state, because a refusal is shown next to the order and not as a toast.
 */
export function useNewOrder(branchId: string) {
  const { note: noteMadeHere } = useMadeHere()
  const toast = useToast()

  // --- What can be chosen ---
  const menu = useOrderMenu(branchId)
  /** Once something is in the order. Until then nobody sees the tables, and the counter's screen is open all day. */
  const wantsTables = ref(false)
  const tables = useApiQuery(`counter:order-tables:${branchId}`, async request => (wantsTables.value ? await apiClient.counter.orders.tables({ branchId }, request) : null), { server: false, watch: [wantsTables] })
  const visibility = useDocumentVisibility()
  useIntervalFn(() => {
    if (visibility.value === 'visible' && !menu.pending.value) void menu.refresh()
  }, MENU_REFRESH_MS)
  const sections = computed(() => menuSections(menu.data.value))
  const items = computed(() => menuItems(sections.value))

  // --- The order ---
  const lines = ref<CartLine[]>([])
  const tableId = ref<string | null>(null)
  const customerName = ref('')
  const cart = computed(() => resolveCart(lines.value, items.value))
  watch(() => lines.value.length, (count) => {
    if (count) wantsTables.value = true
  })

  const sent = shallowRef<SentOrder | null>(null)
  const failure = shallowRef<{ kind: CreateFailure, message: string } | null>(null)
  const sending = ref(false)
  const lost = computed(() => failure.value?.kind === 'lost')
  /** Being sent, or sent without an answer. */
  const frozen = computed(() => sending.value || lost.value)

  // --- Prices that changed meanwhile, not by the cashier ---
  let seen = new Map<string, number>()
  const priceChanges = shallowRef<PriceChange[]>([])
  watch(menu.data, () => {
    const found = changedPrices(seen, cart.value)
    if (found.length) priceChanges.value = found
  })
  watch(cart, (next) => {
    seen = unitPrices(next)
    priceChanges.value = priceChanges.value.filter(change => seen.has(change.key))
  }, { flush: 'post' })

  const tableGone = computed(() => Boolean(tableId.value && tables.data.value && !tables.data.value.some(table => table.id === tableId.value)))

  function edit(next: CartLine[]) {
    if (frozen.value) return
    lines.value = next
    failure.value = null
  }

  function add(line: Omit<CartLine, 'key'>) {
    if (!canAddLine(lines.value, line)) {
      toast.add({ title: 'This order is full', description: `An order can have up to ${ORDER_MAX_LINES} different items. Create this one first.`, color: 'warning', icon: 'i-lucide-triangle-alert' })
      return
    }
    edit(addLine(lines.value, line))
  }

  // Chosen again: the message about the earlier table is out of date.
  watch(tableId, () => {
    if (failure.value?.kind === 'table') failure.value = null
  })

  const ready = computed(() => cart.value.count > 0 && cart.value.lines.every(line => line.available) && !tableGone.value)

  function clear() {
    lines.value = []
    wantsTables.value = false
    tableId.value = null
    customerName.value = ''
    sent.value = null
    failure.value = null
    priceChanges.value = []
  }

  /** Sends the order, or the same one again while its answer is unknown. Resolves to it once it's made. */
  async function submit(): Promise<CounterOrder | undefined> {
    if (sending.value || (!lost.value && !ready.value)) return
    const lostBefore = lost.value
    if (!lostBefore || !sent.value) {
      sent.value = {
        key: crypto.randomUUID(),
        input: {
          branchId,
          tableId: tableId.value,
          customerName: customerName.value,
          lines: orderLines(lines.value, { withNotes: true }),
          expectedTotalMinor: cart.value.subtotalMinor,
          expectedUnitPricesMinor: cart.value.lines.map(line => line.unitPriceMinor),
        },
      }
    }
    sending.value = true
    try {
      const order = await apiClient.counter.orders.create(sent.value.input, { idempotencyKey: sent.value.key })
      noteMadeHere(order.id)
      failure.value = null
      return order
    }
    catch (error) {
      failure.value = createFailure(error, lostBefore)
      if (failure.value.kind === 'menu') void menu.refresh()
      if (failure.value.kind === 'table') void tables.refresh()
    }
    finally {
      sending.value = false
    }
  }

  return {
    menu,
    tables,
    sections,
    items,
    lines,
    tableId,
    customerName,
    cart,
    priceChanges,
    tableGone,
    failure: readonly(failure),
    sending: readonly(sending),
    lost,
    frozen,
    ready,
    add,
    setQuantity: (key: string, quantity: number) => edit(setLineQuantity(lines.value, key, quantity)),
    setNote: (key: string, note: string) => edit(setLineNote(lines.value, key, note)),
    clear,
    submit,
  }
}
