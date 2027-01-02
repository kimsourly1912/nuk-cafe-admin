import type { CounterOrder } from '#shared/contracts/orders'
import { useNewOrder } from './useNewOrder'

/** The order being made, with its "leave without it?" question: on the tablet's screen and a phone's New order page (D340). */
export function useDraftOrder(branchId: string) {
  const order = useNewOrder(branchId)
  const { lines, tableId, customerName } = order
  const unsaved = useUnsavedChanges(computed(() => ({
    lines: lines.value.map(({ variationId, modifierIds, quantity, note }) => ({ variationId, modifierIds, quantity, note: note ?? null })),
    tableId: tableId.value,
    customerName: customerName.value.trim(),
  })), { onDiscard: order.clear })
  /** Something is in it. */
  const started = computed(() => lines.value.length > 0 || tableId.value !== null || customerName.value.trim() !== '')

  let left = false
  onBeforeUnmount(() => {
    left = true
  })
  /** Sends it. Resolves to the order once it's made, unless the page was left: it's in the queue then, and nothing moves. */
  async function create(): Promise<CounterOrder | undefined> {
    const made = await order.submit()
    if (!made || left) return
    clear()
    return made
  }
  function clear() {
    order.clear()
    unsaved.markClean()
  }

  return { order, started, create, clear }
}

export type DraftOrder = ReturnType<typeof useDraftOrder>
