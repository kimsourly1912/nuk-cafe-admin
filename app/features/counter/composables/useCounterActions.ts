import type { CancelOrderInput, CounterOrder, KhqrCharge, KhqrCurrency, PayOrderInput } from '#shared/contracts/orders'
import { orderNumber } from '../utils/counter'

/**
 * The counter's commands (D101, D102). Every one names the order's `version` and sends an
 * `Idempotency-Key`; a refused one leaves the order as it is.
 *
 * - **Mark ready** and **Complete** are one tap on a card: `useMutation` (one per order at a time,
 *   the order's lock, a toast if refused, the queue refreshed).
 * - **Take payment** and **Cancel** run in the order panel, which keeps its own state and shows a
 *   refusal next to the order, with Reload or Try again (like Review order, D100). Their key stays
 *   the same for a retry of the same request: a payment is never recorded twice.
 */
export function useCounterActions(branchId: MaybeRefOrGetter<string>, queueOrders?: () => CounterOrder[]) {
  /** The order at this branch, as the contract's path names it. */
  const at = (order: CounterOrder) => ({ branchId: toValue(branchId), orderId: order.id })
  /** The idempotency key goes in the header (`Idempotency-Key`): the same one for a retry. */
  const once = (idempotencyKey: string = crypto.randomUUID()) => ({ idempotencyKey })

  const lock = (order: CounterOrder) => `counter-order:${order.id}`

  // The POST can finish before the queue refresh, and failed reads retain the old cards.
  // Share successful versions across the queue and its panel until those versions disappear.
  const acknowledged = reactive(new Map<string, number>())
  function acknowledge(_result: CounterOrder, order: CounterOrder) {
    acknowledged.set(order.id, order.version)
  }
  if (queueOrders) {
    watchEffect(() => {
      if (!acknowledged.size) return
      const orders = queueOrders()
      for (const [id, version] of acknowledged) {
        if (!orders.some(order => order.id === id && order.version === version)) acknowledged.delete(id)
      }
    })
  }

  const markReady = useMutation(
    (order: CounterOrder) => apiClient.counter.orders.ready({ ...at(order), version: order.version }, once()),
    {
      id: 'counter:ready',
      key: order => order.id,
      lock,
      onSuccess: acknowledge,
      successMessage: false,
      errorMessage: order => `Couldn't mark order ${orderNumber(order)} ready`,
      invalidate: ['counter'],
    },
  )

  const complete = useMutation(
    (order: CounterOrder) => apiClient.counter.orders.complete({ ...at(order), version: order.version }, once()),
    {
      id: 'counter:complete',
      key: order => order.id,
      lock,
      onSuccess: acknowledge,
      successMessage: order => `Order ${orderNumber(order)} completed`,
      errorMessage: order => `Couldn't complete order ${orderNumber(order)}`,
      invalidate: ['counter'],
    },
  )

  async function pay(order: CounterOrder, input: PayOrderInput, key: string) {
    const paid = await apiClient.counter.orders.pay({ ...input, ...at(order) }, once(key))
    await invalidate('counter')
    return paid
  }

  /** The order's KHQR in a currency (step 10.15, D130): the open one, or a new one. Changes no order. */
  function khqr(order: CounterOrder, currency: KhqrCurrency) {
    return apiClient.counter.orders.khqr.create({ ...at(order), currency })
  }

  /**
   * Asks the server to check the QR with Bakong (step 10.15b, D131). Paid as it should be, the server
   * records the payment as this cashier. The caller refreshes the queue once it has shown the
   * answer: refreshed first, the paid order leaves the payment form and the answer goes unseen.
   */
  function checkKhqr(order: CounterOrder, charge: KhqrCharge) {
    return apiClient.counter.orders.khqr.check({ ...at(order), chargeId: charge.id })
  }

  async function cancel(order: CounterOrder, input: CancelOrderInput, key: string) {
    const cancelled = await apiClient.counter.orders.cancel({ ...input, ...at(order) }, once(key))
    await invalidate('counter')
    return cancelled
  }

  const isBusy = (order: CounterOrder) => acknowledged.get(order.id) === order.version
    || markReady.isPending(order.id) || complete.isPending(order.id)

  async function advance(order: CounterOrder) {
    if (isBusy(order)) return false
    if (order.status === 'preparing') return (await markReady.execute(order)).ok
    if (order.status === 'ready') return (await complete.execute(order)).ok
    return false
  }

  return { advance, pay, khqr, checkKhqr, cancel, isBusy }
}
