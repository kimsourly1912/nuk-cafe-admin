import type { CounterOrder } from '#shared/contracts/orders'
import type { CommandFailure } from '../utils/counter'
import { orderNumber } from '../utils/counter'

/** One payment or cancellation as it was sent: trying again sends exactly this, with the same key. */
export interface CounterAttempt<TInput> {
  branchId: string
  order: CounterOrder
  input: TInput
  key: string
  /** Its answer hasn't come yet. */
  sending: boolean
  /** No answer came: it may have been saved. */
  lost: { kind: CommandFailure, message: string } | null
}

/** What the cashier reads when the answer comes while another order, or none, is open. */
const NOTICES = {
  payment: {
    lost: 'payment not confirmed',
    next: 'It may have been saved. Open the order to check before taking the money again.',
    refused: 'payment not recorded',
  },
  cancellation: {
    lost: 'cancellation not confirmed',
    next: 'It may have been saved. If the order is still in the queue, open it and try again before giving any money back.',
    refused: 'not cancelled',
  },
} as const

const KEYS = { payment: 'counter:payment-attempts', cancellation: 'counter:cancellation-attempts' } as const

const useAttempts = <TInput>(action: keyof typeof KEYS) => useState<Record<string, CounterAttempt<TInput>>>(KEYS[action], () => ({}))

/**
 * The counter's payments or cancellations that have no answer yet, by order. They stay while the
 * cashier opens other orders or another page of the branch, so the order offers the same request
 * (same key) again. In memory only. They end with the branch here, and with the session in
 * `plugins/session-boundary.client.ts`.
 */
export function useCounterAttempts<TInput>(action: keyof typeof KEYS, branchId: () => string) {
  const attempts = useAttempts<TInput>(action)
  const toast = useToast()

  watch(branchId, (id) => {
    attempts.value = Object.fromEntries(Object.entries(attempts.value).filter(([, attempt]) => attempt.branchId === id))
  }, { immediate: true })

  const get = (orderId: string | undefined) => (orderId ? attempts.value[orderId] : undefined)
  const noticeId = (orderId: string) => `counter-${action}-${orderId}`

  function save(attempt: CounterAttempt<TInput>) {
    attempts.value = { ...attempts.value, [attempt.order.id]: attempt }
    // Being tried again: the message about the earlier try is out of date. Not `toast.remove`: it takes
    // the message away 200 ms later, by its id, and with it the one a quick answer has shown meanwhile.
    if (attempt.sending) toast.toasts.value = toast.toasts.value.filter(({ id }) => id !== noticeId(attempt.order.id))
  }

  function remove(orderId: string) {
    const { [orderId]: _, ...others } = attempts.value
    attempts.value = others
  }

  /** Names the order, for a cashier who isn't looking at it. Stays until it's closed or the order is tried again. */
  function notify(order: CounterOrder, failure: { kind: CommandFailure, message: string }) {
    const lost = failure.kind === 'retry'
    toast.add({
      id: noticeId(order.id),
      title: `Order ${orderNumber(order)}: ${NOTICES[action][lost ? 'lost' : 'refused']}`,
      description: lost ? NOTICES[action].next : failure.message,
      color: lost ? 'error' : 'warning',
      icon: 'i-lucide-triangle-alert',
      duration: Number.POSITIVE_INFINITY,
      progress: false,
    })
  }

  return { get, save, remove, notify }
}

/** The signed-in person changed: nothing of the previous one's stays. */
export function clearCounterAttempts() {
  useAttempts('payment').value = {}
  useAttempts('cancellation').value = {}
}
