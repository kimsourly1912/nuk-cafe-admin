import { refDebounced } from '@vueuse/core'
import type { CounterOrder, ExchangeRate, KhqrCharge, KhqrCheck, KhqrCurrency, OrderStatus, PaymentMethod, PayOrderInput } from '#shared/contracts/orders'
import { toRiel } from '#shared/contracts/order-values'
import type { CashBox, CashReceived } from '../utils/cash'
import { boxText, cashChange, cashMethod, cashPayment, NOTHING_RECEIVED } from '../utils/cash'
import type { CommandFailure } from '../utils/counter'
import { commandFailure, orderNumber, settlesEarlierTry } from '../utils/counter'
import { khqrAmountText, khqrReceivedText } from '../utils/khqr'
import type { useCounterActions } from './useCounterActions'
import type { CounterAttempt } from './useCounterAttempts'
import { useCounterAttempts } from './useCounterAttempts'

export interface OrderPaymentProps {
  actions: ReturnType<typeof useCounterActions>
  order: CounterOrder | null
  orderId: string | null
  branchId: string
  khrRate: ExchangeRate | null
  /** KHQR at the counter: the currencies offered, or `null` while it isn't set up (D130). */
  khqr: { currencies: KhqrCurrency[], automaticCheck: boolean } | null
  /** The server's clock minus this tablet's. */
  serverOffset: number
  /** The order is on screen. */
  open: boolean
  reloadOrder: (orderId: string) => Promise<OrderStatus | undefined>
}

/** What to hand back, shown after a cash payment with change (D344). */
export interface PaidWithChange {
  order: CounterOrder
  /** "$3 + ៛1,100". */
  back: string
  inDollars?: string
  gave: string
  total: string
}

/**
 * Taking an order's payment, and its next step (D102, D342), the same on a tablet's side panel and a
 * phone's full screen. It stays alive while the order is closed or another thing is shown, so an
 * answer that comes meanwhile is still said.
 *
 * - **To pay:** Cash or KHQR (payment starts preparation). Cash: what the customer gave, in dollars,
 *   riel or both. Only riel is saved as a riel payment, the total at the rate in force rounded up to
 *   ៛100; anything else as the full total in dollars. The change is worked out, never saved: whole
 *   dollars plus riel, no US coins in Cambodia (D338), or riel for riel. Nothing typed = the exact
 *   dollars; less = still to pay, and Confirm waits. KHQR: once an admin set it up (step 10.15, D130),
 *   a QR made for this order (`CounterKhqr`); otherwise the customer scans the counter's printed KHQR.
 *   Either way the cashier checks the bank app, then confirms, with an optional reference. Nothing to
 *   pay (a free drink was all of it, D348): confirmed as cash, with no amount and no KHQR.
 * - **Preparing / ready:** Mark ready or Complete.
 *
 * A refused payment says why: changed meanwhile (Reload), the 30 minutes over, or no answer (Try
 * again with the same key while the order still awaits payment). A payment without an answer is kept
 * with its order (`useCounterAttempts`): opening another order or looking at Finished today loses
 * nothing, and a message names the order when its answer fails meanwhile.
 *
 * The queue refreshes underneath an open order. If the order moves on meanwhile (another cashier
 * paid it or marked it ready), it says so and offers the next action only after OK: otherwise a click
 * meant for "Confirm payment" lands on the "Mark ready" that replaced it (found in the release check
 * on staging, 10.5). For the same reason a tablet takes no press for a moment after
 * another order took the place of the one just finished (`CounterOrderPanel`).
 */
export function useOrderPayment(props: OrderPaymentProps, close: () => void) {
  const toast = useToast()

  // --- The payment form ---
  const tab = ref<'cash' | 'khqr'>('cash')
  const received = ref<CashReceived>(NOTHING_RECEIVED)
  /** Which box the keypad types into. */
  const cashBox = ref<CashBox>('usd')
  /** The box whose amount came from a quick button: the next key starts a new amount (D344). */
  const quickBox = ref<CashBox | null>(null)
  /** Cash was taken and there is change to hand over. Screen state only. */
  const done = shallowRef<PaidWithChange | null>(null)
  const method = computed<PaymentMethod>(() => (tab.value === 'khqr' ? 'khqr' : cashMethod(received.value)))
  const reference = ref('')
  /** The QR on screen (KHQR set up), which the payment names. */
  const khqrCharge = ref<KhqrCharge | null>(null)
  type PaymentAttempt = CounterAttempt<PayOrderInput>
  const attempts = useCounterAttempts<PayOrderInput>('payment', () => props.branchId)
  /** This order's payment that has no answer yet. */
  const attempt = computed(() => attempts.get(props.order?.id))
  const submitting = computed(() => attempt.value?.sending ?? false)
  /** Why the server refused the last press, for the order on screen. */
  const refusal = ref<{ kind: CommandFailure, message: string } | null>(null)
  const failure = computed(() => refusal.value ?? attempt.value?.lost ?? null)

  // A new order in the panel starts a new form, or the one its unanswered payment was sent with.
  watch([() => props.branchId, () => props.orderId], () => {
    const sent = attempts.get(props.orderId ?? undefined)?.input
    tab.value = sent?.method === 'khqr' ? 'khqr' : 'cash'
    // Sent as riel: the same payment again is riel too. What the customer gave isn't kept, only worked out.
    // With the rate gone meanwhile the riel stays, as sent: an empty form would offer exact dollars.
    const riel = sent?.method === 'cash_khr' ? totalKhr.value ?? toRiel(totalMinor.value, sent.khrPerUsd) : null
    received.value = riel === null ? NOTHING_RECEIVED : { usd: null, riel }
    cashBox.value = riel === null ? 'usd' : 'riel'
    reference.value = sent?.method === 'khqr' ? sent.reference ?? '' : ''
    khqrCharge.value = null
    refusal.value = null
    quickBox.value = null
  })
  // The queue shows the order paid or cancelled: nothing is left to find out.
  watch(() => props.order?.status !== 'awaiting_payment' && !submitting.value && attempt.value, (settled) => {
    if (settled) attempts.remove(settled.order.id)
  })

  watch([() => props.open, method], ([visible, paymentMethod]) => {
    if (!visible || paymentMethod !== 'khqr') khqrCharge.value = null
  })

  // --- A change by someone else while the panel is open ---
  /** The status the cashier has seen on opening, after an action or reload, or after OK. */
  const seenStatus = ref<OrderStatus | null>(null)
  let panelRevision = 0
  let disposed = false
  watch([() => props.open, () => props.branchId, () => props.orderId], () => {
    panelRevision++
    done.value = null
    seenStatus.value = props.order?.status ?? null
  }, { immediate: true })
  onScopeDispose(() => {
    disposed = true
  })
  const isCurrentPanel = (revision: number) => !disposed && props.open && revision === panelRevision
  /** Also after the panel was closed and opened again on the same order. */
  const isShown = (order: CounterOrder) => !disposed && props.open && props.order?.id === order.id
  const changedMeanwhile = computed(() => {
    const order = props.order
    if (!order || seenStatus.value === null || order.status === seenStatus.value) return null
    if (order.status === 'preparing') return order.payment ? `Paid meanwhile by ${order.payment.collectedBy.name}: it's being prepared.` : 'Paid meanwhile: it\'s being prepared.'
    if (order.status === 'ready') return 'Marked ready meanwhile.'
    if (order.status === 'completed') return 'Completed meanwhile.'
    if (order.status === 'cancelled') return 'Cancelled meanwhile.'
    return 'This order changed meanwhile.'
  })
  function acknowledgeChange() {
    seenStatus.value = props.order?.status ?? null
  }

  const totalMinor = computed(() => props.order?.totalMinor ?? 0)
  const totalKhr = computed(() => (props.khrRate ? toRiel(totalMinor.value, props.khrRate.khrPerUsd) : null))

  // The queue may still show the order after pay-by. Use its server clock to stop new manual payments.
  const paymentDeadline = computed(() => props.order?.status === 'awaiting_payment' ? Date.parse(props.order.paymentDueAt) : null)
  const deadlinePassed = ref(false)
  watch([() => props.open, paymentDeadline, () => props.serverOffset, () => props.order?.id], ([visible, deadline, offset, id], previous, onCleanup) => {
    // A stale queue can move the estimated server clock back. Never reopen the same deadline.
    if (id !== previous[3] || deadline !== previous[1]) deadlinePassed.value = false
    if (!visible || deadline === null || deadlinePassed.value) return
    if (deadline <= Date.now() + offset) {
      deadlinePassed.value = true
      return
    }
    const timer = setTimeout(() => {
      deadlinePassed.value = true
    }, deadline - Date.now() - offset)
    onCleanup(() => clearTimeout(timer))
  }, { immediate: true })
  const paymentExpired = computed(() => deadlinePassed.value || failure.value?.kind === 'expired')

  const deadlineMessage = computed(() => {
    if (attempt.value) {
      return attempt.value.input.method === 'khqr'
        ? 'Check the original KHQR payment before asking the customer to pay again.'
        : 'Check the original cash payment before taking more money or placing another order.'
    }
    if (method.value === 'khqr') return 'Do not take another payment. Check the bank app for money already sent.'
    return 'Do not take cash for this order. The customer can place a new one.'
  })

  /** A free drink left nothing to pay (D348). */
  const nothingToPay = computed(() => props.order !== null && totalMinor.value === 0)

  const change = computed(() => (tab.value === 'cash' && !nothingToPay.value ? cashChange(totalMinor.value, received.value, props.khrRate) : null))
  /** Said once the typing pauses, not at every key. Nothing while nothing is typed. */
  const changeSpoken = refDebounced(computed(() => {
    if (!change.value || (received.value.usd === null && received.value.riel === null)) return ''
    if (change.value.kind === 'exact') return 'Exact amount, no change'
    return `${change.value.kind === 'short' ? 'Still to pay' : 'Give back'} ${change.value.text}`
  }), 700)

  const body = computed<PayOrderInput | null>(() => {
    const order = props.order
    if (order?.status !== 'awaiting_payment') return null
    if (nothingToPay.value) return { version: order.version, method: 'cash_usd' }
    if (tab.value === 'cash') return cashPayment(order.version, received.value, props.khrRate)
    if (props.khqr && !khqrCharge.value) return null
    return { version: order.version, method: 'khqr', chargeId: khqrCharge.value?.id ?? null, reference: reference.value.trim() || null }
  })
  const confirmLabel = computed(() => {
    if (method.value === 'cash_khr') return totalKhr.value === null ? 'Confirm payment' : `Confirm payment · ${formatRiel(totalKhr.value)}`
    if (method.value === 'khqr' && props.khqr) {
      return khqrCharge.value ? `Confirm KHQR payment · ${khqrAmountText(khqrCharge.value)}` : 'Confirm KHQR payment'
    }
    return `Confirm payment · ${formatMinor(totalMinor.value)}`
  })
  const canConfirm = computed(() => Boolean(body.value) && change.value?.kind !== 'short' && !submitting.value && !paymentExpired.value)

  async function confirmPayment() {
    const order = props.order
    const input = body.value
    if (!props.open || !order || !input || !canConfirm.value) return
    if (Date.parse(order.paymentDueAt) <= Date.now() + props.serverOffset) {
      deadlinePassed.value = true
      return
    }
    // One key per payment as sent: the same payment again keeps it, a changed one gets its own. If
    // the earlier one was saved after all, the server refuses the changed one (the order moved on).
    const previous = attempt.value
    const same = previous && isSameFormValue(previous.input, input)
    await submitPayment({ branchId: props.branchId, order, input, key: same ? previous.key : crypto.randomUUID(), sending: true, lost: null })
  }

  // Only replay an uncertain request. Never build a new payment from the form after pay-by.
  async function checkPayment() {
    const order = props.order
    if (!props.open || order?.status !== 'awaiting_payment' || !attempt.value || submitting.value) return
    await submitPayment({ ...attempt.value, sending: true, lost: null })
  }

  async function submitPayment(sent: PaymentAttempt) {
    const { order } = sent
    const revision = panelRevision
    const previous = attempts.get(order.id)
    /** The branch or the session changed meanwhile: the answer is nobody's here anymore. */
    const isKept = () => attempts.get(order.id)?.key === sent.key
    attempts.save(sent)
    refusal.value = null
    try {
      const paid = await props.actions.pay(order, sent.input, sent.key)
      if (!isKept()) return
      attempts.remove(order.id)
      if (disposed) return
      // A same-key retry reads the current order, which may already have been refunded.
      const returned = paid.payment?.returnMethod
      if (paid.status === 'cancelled' || returned) {
        toast.add({
          title: `Order ${orderNumber(paid)} ${paid.status === 'cancelled' ? 'cancelled' : 'refunded'}`,
          description: returned
            ? `Payment already returned ${returned === 'cash' ? 'in cash' : 'by KHQR'}. Do not return it again.`
            : 'Check the payment in Finished today before returning any money.',
          color: 'warning',
          icon: 'i-lucide-triangle-alert',
          duration: Number.POSITIVE_INFINITY,
          progress: false,
        })
      }
      else if (isCurrentPanel(revision) && showChange(paid, sent.input)) {
        // The change stays on screen until it's given: no message and no other order over it.
        seenStatus.value = paid.status
        return
      }
      else {
        const description = paid.status === 'completed'
          ? 'Already picked up.'
          : paid.status === 'ready' ? 'Ready for pickup.' : 'It\'s now being prepared.'
        toast.add({ title: `Order ${orderNumber(paid)} paid`, description, color: 'success', icon: 'i-lucide-circle-check' })
      }
      if (isCurrentPanel(revision)) {
        seenStatus.value = paid.status
        close()
      }
    }
    catch (error) {
      if (!isKept()) return
      const problem = commandFailure(error, 'payment')
      if (problem.kind === 'retry') attempts.save({ ...sent, sending: false, lost: problem })
      else if (previous?.lost && !settlesEarlierTry(error)) attempts.save(previous)
      else attempts.remove(order.id)
      if (isShown(order)) {
        if (problem.kind !== 'retry') refusal.value = problem
      }
      else if (!isSilentError(ApiError.from(error))) {
        attempts.notify(order, problem)
      }
    }
  }

  /**
   * The change as it stands in the form, when that is the payment that was sent. Not for an order that
   * went further meanwhile, nor when nothing goes back.
   */
  function showChange(paid: CounterOrder, input: PayOrderInput) {
    const due = change.value
    if (paid.status !== 'preparing' || input.method !== method.value || due?.kind !== 'change') return false
    const { usd, riel } = received.value
    done.value = {
      order: paid,
      back: due.text,
      inDollars: due.inDollars,
      gave: [usd !== null && boxText(usd, 'usd'), riel !== null && boxText(riel, 'riel')].filter(Boolean).join(' + '),
      total: input.method === 'cash_khr' && totalKhr.value !== null ? formatRiel(totalKhr.value) : formatMinor(paid.totalMinor),
    }
    return true
  }

  /** Bakong confirmed the QR and the server recorded the payment as this cashier (10.15b, D131). */
  function onKhqrPaid(paid: CounterOrder) {
    attempts.remove(paid.id)
    seenStatus.value = 'preparing'
    toast.add({ title: `Order ${orderNumber(paid)} paid`, description: 'Bakong confirmed the KHQR payment. It\'s now being prepared.', color: 'success', icon: 'i-lucide-circle-check' })
    close()
    void invalidate('counter')
  }

  /** A response may arrive after the owner recorded a return. Never direct a payout from a snapshot. */
  function onKhqrRefund(check: Extract<KhqrCheck, { status: 'refund_needed' | 'refund_recorded' }>) {
    toast.add({
      title: `Order ${orderNumber(check.order)}: a KHQR payment arrived after it was ${check.order.status === 'cancelled' ? 'cancelled' : 'paid'}`,
      description: check.status === 'refund_recorded'
        ? `Bakong says ${khqrReceivedText(check.received)}. Return already recorded. Do not pay again.`
        : `Bakong says ${khqrReceivedText(check.received)}. Ask the owner to check Payments before returning any money.`,
      color: 'warning',
      icon: 'i-lucide-triangle-alert',
      duration: Number.POSITIVE_INFINITY,
      progress: false,
    })
    void invalidate('counter')
  }

  async function reload() {
    if (!props.open || !props.order) return
    const revision = panelRevision
    refusal.value = null
    // Acknowledge the status from this reload. Later queue changes still need OK.
    const status = await props.reloadOrder(props.order.id)
    if (status && isCurrentPanel(revision)) seenStatus.value = status
  }

  const nextAction = computed(() => {
    if (props.order?.status === 'preparing') return 'Mark ready'
    if (props.order?.status === 'ready') return 'Complete'
    return null
  })
  async function runNext() {
    if (!props.order || changedMeanwhile.value) return
    const revision = panelRevision
    const advanced = await props.actions.advance(props.order)
    if (advanced && isCurrentPanel(revision)) {
      seenStatus.value = props.order?.status ?? null
      close()
    }
  }
  const busy = computed(() => (props.order ? props.actions.isBusy(props.order) : false))

  const canCancel = computed(() => !changedMeanwhile.value && (props.order?.status === 'awaiting_payment' || props.order?.status === 'preparing'))

  return reactive({
    tab, received, cashBox, quickBox, reference, khqrCharge,
    done, attempt, submitting, failure, changedMeanwhile, acknowledgeChange,
    totalKhr, paymentExpired, deadlineMessage, change, changeSpoken, nothingToPay, confirmLabel, canConfirm,
    confirmPayment, checkPayment, onKhqrPaid, onKhqrRefund, reload,
    nextAction, runNext, busy, canCancel, close,
  })
}

export type OrderPayment = ReturnType<typeof useOrderPayment>
