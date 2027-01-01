<script setup lang="ts">
/**
 * One order at the counter (D102, the owner's frames): a side panel on tablets, the full screen on
 * phones. The lines and the total, then what the order needs next:
 *
 * - **To pay:** the method (Cash USD · Cash riel · KHQR, "Payment starts preparation"). Cash: the
 *   amount received with quick amounts and the change to give (nothing typed = exact; less = short,
 *   and Confirm waits). With a riel rate, dollars can be paid partly in riel ("And riel") and the
 *   change is whole dollars plus riel: no US coins in Cambodia (D338). Both only work the change out;
 *   what is saved is the full total in dollars. Riel: the total at the rate in force, rounded up to
 *   ៛100, and when the rate was set. KHQR: once an admin set it up (step 10.15, D130), a QR made for this order with its
 *   total and number (`CounterKhqr`), in dollars or riel; otherwise the customer scans the counter's
 *   printed KHQR. Either way the cashier checks the bank app, then confirms, with an optional
 *   reference. "Confirm payment · $7.25".
 * - **Preparing / ready:** who took the payment and how; Mark ready or Complete.
 * - **Cancel order** (not once ready): the cancel dialog.
 *
 * A refused payment says why here: changed meanwhile (Reload), the 30 minutes over, or no answer
 * (Try again with the same key while the order still awaits payment). A payment without an answer is
 * kept with its order (`useCounterAttempts`): opening another order, closing the panel or looking at
 * Finished today loses nothing, and a message names the order when its answer fails meanwhile.
 *
 * The queue refreshes underneath an open panel. If the order moves on meanwhile (another cashier
 * paid it or marked it ready), the panel says so and offers the next action only after OK:
 * otherwise a click meant for "Confirm payment" lands on the "Mark ready" that replaced it (found
 * in the release check on staging, 10.5).
 */
import type { CounterOrder, ExchangeRate, KhqrCharge, KhqrCheck, KhqrCurrency, OrderStatus, PaymentMethod, PayOrderInput } from '#shared/contracts/orders'
import { savingsOf, toRiel } from '#shared/contracts/order-values'
import type { useCounterActions } from '../composables/useCounterActions'
import type { CounterAttempt } from '../composables/useCounterAttempts'
import { useCounterAttempts } from '../composables/useCounterAttempts'
import type { CommandFailure } from '../utils/counter'
import { khqrAmountText, khqrReceivedText } from '../utils/khqr'
import CounterKhqr from './CounterKhqr.vue'
import { changeDue, commandFailure, customerName, dollarChangeText, dollarsReceived, orderKindText, orderNumber, orderTypeText, PAYMENT_METHOD_LABELS, paymentText, rateSetText, rielQuickAmounts, settlesEarlierTry, usdQuickAmounts } from '../utils/counter'

const props = defineProps<{
  actions: ReturnType<typeof useCounterActions>
  order: CounterOrder | null
  showBusinessDate: boolean
  orderId: string | null
  branchId: string
  khrRate: ExchangeRate | null
  /** The branch's zone and the time by the server's clock: whether the rate was set today. */
  timeZone: string | undefined
  now: number
  reloadOrder: (orderId: string) => Promise<OrderStatus | undefined>
  /** KHQR at the counter: the currencies offered, or `null` while it isn't set up (D130). */
  khqr: { currencies: KhqrCurrency[], automaticCheck: boolean } | null
  /** The server's clock minus this tablet's. */
  serverOffset: number
}>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ cancel: [order: CounterOrder] }>()

const { isCompact } = useLayoutContext()
const Slideover = resolveComponent('AppSlideover')
const Modal = resolveComponent('AppModal')
const overlayProps = computed(() => (isCompact.value ? { fullscreen: true } : { side: 'right' as const }))

const toast = useToast()

// --- The payment form ---
const method = ref<PaymentMethod>('cash_usd')
const receivedUsd = ref<number | null>(null)
/** Riel given with the dollars (Cash USD, "And riel"). */
const receivedRiel = ref<number | null>(null)
const receivedKhr = ref<number | null>(null)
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
  method.value = sent?.method ?? 'cash_usd'
  receivedUsd.value = null
  receivedRiel.value = null
  receivedKhr.value = null
  reference.value = sent?.method === 'khqr' ? sent.reference ?? '' : ''
  khqrCharge.value = null
  refusal.value = null
})
// The queue shows the order paid or cancelled: nothing is left to find out.
watch(() => props.order?.status !== 'awaiting_payment' && !submitting.value && attempt.value, (settled) => {
  if (settled) attempts.remove(settled.order.id)
})

watch([open, method], ([visible, paymentMethod]) => {
  if (!visible || paymentMethod !== 'khqr') khqrCharge.value = null
})

// --- A change by someone else while the panel is open ---
/** The status the cashier has seen on opening, after an action or reload, or after OK. */
const seenStatus = ref<OrderStatus | null>(null)
let panelRevision = 0
let disposed = false
watch([open, () => props.branchId, () => props.orderId], () => {
  panelRevision++
  seenStatus.value = props.order?.status ?? null
}, { immediate: true })
onScopeDispose(() => {
  disposed = true
})
const isCurrentPanel = (revision: number) => !disposed && open.value && revision === panelRevision
/** Also after the panel was closed and opened again on the same order. */
const isShown = (order: CounterOrder) => !disposed && open.value && props.order?.id === order.id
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
watch([open, paymentDeadline, () => props.serverOffset, () => props.order?.id], ([visible, deadline, offset, id], previous, onCleanup) => {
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

const methodItems = (Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map(value => ({ label: PAYMENT_METHOD_LABELS[value], value }))

/** What the change box says; `inDollars`: the plain amount under whole dollars and riel. */
type ChangeShown = { kind: 'exact' } | { kind: 'change' | 'short', label: string, text: string, inDollars?: string }
const change = computed<ChangeShown>(() => {
  const usdMinor = receivedUsd.value === null ? null : toMinor(receivedUsd.value)
  if (method.value === 'cash_usd' && props.khrRate) {
    const due = dollarsReceived({ totalMinor: totalMinor.value, usdMinor, riel: receivedRiel.value, khrPerUsd: props.khrRate.khrPerUsd })
    if (due.kind === 'exact') return due
    if (due.kind === 'short') return { kind: 'short', label: 'Short by', text: due.currency === 'KHR' ? formatRiel(due.amount) : formatMinor(due.amount) }
    const { minor, dollars } = due.change
    return { kind: 'change', label: 'Change', text: dollarChangeText(due.change), inDollars: minor === dollars * 100 ? undefined : formatMinor(minor) }
  }
  const inRiel = method.value === 'cash_khr'
  if (method.value === 'khqr' || (inRiel && totalKhr.value === null)) return { kind: 'exact' }
  const due = inRiel ? changeDue(totalKhr.value!, receivedKhr.value) : changeDue(totalMinor.value, usdMinor)
  if (due.kind === 'exact') return due
  return { kind: due.kind, label: due.kind === 'short' ? 'Short by' : `Change (${inRiel ? 'riel' : 'USD'})`, text: inRiel ? formatRiel(due.amount) : formatMinor(due.amount) }
})
function takeExactDollars() {
  receivedUsd.value = null
  receivedRiel.value = null
}

const body = computed<PayOrderInput | null>(() => {
  const order = props.order
  if (order?.status !== 'awaiting_payment') return null
  if (method.value === 'cash_usd') return { version: order.version, method: 'cash_usd' }
  if (method.value === 'cash_khr') return props.khrRate ? { version: order.version, method: 'cash_khr', khrPerUsd: props.khrRate.khrPerUsd } : null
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
const canConfirm = computed(() => Boolean(body.value) && change.value.kind !== 'short' && !submitting.value && !paymentExpired.value)

async function confirmPayment() {
  const order = props.order
  const input = body.value
  if (!open.value || !order || !input || !canConfirm.value) return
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
  if (!open.value || order?.status !== 'awaiting_payment' || !attempt.value || submitting.value) return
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
    else {
      const description = paid.status === 'completed'
        ? 'Already picked up.'
        : paid.status === 'ready' ? 'Ready for pickup.' : 'It\'s now being prepared.'
      toast.add({ title: `Order ${orderNumber(paid)} paid`, description, color: 'success', icon: 'i-lucide-circle-check' })
    }
    if (isCurrentPanel(revision)) {
      seenStatus.value = paid.status
      open.value = false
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

/** Bakong confirmed the QR and the server recorded the payment as this cashier (10.15b, D131). */
function onKhqrPaid(paid: CounterOrder) {
  attempts.remove(paid.id)
  seenStatus.value = 'preparing'
  toast.add({ title: `Order ${orderNumber(paid)} paid`, description: 'Bakong confirmed the KHQR payment. It\'s now being prepared.', color: 'success', icon: 'i-lucide-circle-check' })
  open.value = false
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
  if (!open.value || !props.order) return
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
    open.value = false
  }
}
const busy = computed(() => (props.order ? props.actions.isBusy(props.order) : false))
</script>

<template>
  <component
    :is="isCompact ? Modal : Slideover"
    v-model:open="open"
    v-bind="overlayProps"
    :title="order ? `Order ${orderNumber(order)}` : 'Order'"
    :description="order ? `${orderKindText(order)} · ${order.customer.name}` : undefined"
    :ui="{ body: 'space-y-5', footer: 'flex-col items-stretch gap-2' }"
  >
    <template #title>
      <span
        v-if="order"
        class="flex items-baseline gap-3"
      >
        <span class="text-3xl font-bold tabular-nums">{{ orderNumber(order) }}</span>
        <span class="text-base font-medium">{{ orderTypeText(order) }}</span>
      </span>
    </template>
    <template #description>
      <span
        v-if="order"
        class="flex flex-wrap gap-x-1"
      >
        <span class="max-w-full truncate">{{ customerName(order.customer.name) }}</span>
        <span v-if="order.madeAtCounter">· Counter order</span>
        <span>· placed {{ formatTime(order.placedAt) }}</span>
        <span v-if="showBusinessDate">· Business day · {{ order.businessDate }}</span>
      </span>
    </template>

    <template #body>
      <p
        v-if="!order"
        class="text-sm text-muted"
      >
        This order isn't in the queue anymore.
      </p>
      <template v-else>
        <div
          v-if="changedMeanwhile"
          role="alert"
        >
          <UAlert
            color="warning"
            variant="subtle"
            icon="i-lucide-info"
            :title="changedMeanwhile"
            description="Check the order before the next step."
            :actions="[{ label: 'OK', color: 'neutral', variant: 'outline', onClick: acknowledgeChange }]"
          />
        </div>
        <div
          v-if="order.status === 'awaiting_payment' && failure && !paymentExpired"
          role="alert"
        >
          <UAlert
            :color="failure.kind === 'retry' ? 'error' : 'warning'"
            variant="subtle"
            icon="i-lucide-circle-alert"
            :title="failure.message"
            :actions="failure.kind === 'changed'
              ? [{ label: 'Reload', color: 'neutral', variant: 'outline', onClick: reload }]
              : attempt ? [{ label: 'Try again', color: 'neutral', variant: 'outline', onClick: checkPayment }] : undefined"
          />
        </div>

        <section aria-label="Order lines">
          <ul class="divide-y divide-default">
            <li
              v-for="(line, index) in order.lines"
              :key="index"
              class="flex justify-between gap-3 py-2"
            >
              <div class="min-w-0">
                <p class="font-medium text-highlighted">
                  {{ line.quantity }} × {{ line.itemName }}
                </p>
                <p
                  v-if="line.detail"
                  class="text-sm text-muted"
                >
                  {{ line.detail }}
                </p>
                <OrderLinePromotion :line="line" />
                <p
                  v-if="line.note"
                  class="text-sm text-warning"
                >
                  {{ line.note }}
                </p>
              </div>
              <span class="shrink-0 text-highlighted">{{ formatMinor(line.totalMinor) }}</span>
            </li>
          </ul>
          <div class="flex items-baseline justify-between border-t border-default pt-3">
            <span class="font-semibold text-highlighted">Total</span>
            <span class="text-xl font-semibold text-highlighted">{{ formatMinor(order.totalMinor) }}</span>
          </div>
          <p
            v-if="savingsOf(order.lines)"
            class=" text-end text-sm text-muted"
          >
            Includes {{ formatMinor(savingsOf(order.lines)) }} off from promotions
          </p>
        </section>

        <section
          v-if="order.status === 'awaiting_payment'"
          aria-labelledby="payment-method"
          class="space-y-4"
        >
          <div>
            <h3
              id="payment-method"
              class="font-semibold text-highlighted"
            >
              Payment method
            </h3>
            <p class="text-sm text-muted">
              Payment starts preparation.
            </p>
          </div>
          <UTabs
            v-model="method"
            :items="methodItems"
            :content="false"
            class="w-full"
            aria-label="Payment method"
          />

          <template v-if="method === 'cash_usd'">
            <UFormField label="Amount received (USD)">
              <UInputNumber
                v-model="receivedUsd"
                :min="0"
                :step="0.25"
                :step-snapping="false"
                :format-options="{ style: 'currency', currency: 'USD' }"
                :placeholder="khrRate && receivedRiel ? '$0.00' : 'Exact'"
                :disabled="submitting || paymentExpired"
                class="w-full"
              />
            </UFormField>
            <div class="flex flex-wrap gap-2">
              <UButton
                v-for="amount in usdQuickAmounts(order.totalMinor)"
                :key="amount"
                :label="formatMinor(amount)"
                color="neutral"
                variant="outline"
                :disabled="submitting || paymentExpired"
                @click="receivedUsd = fromMinor(amount)"
              />
              <UButton
                label="Exact"
                color="neutral"
                variant="outline"
                :disabled="submitting || paymentExpired"
                @click="takeExactDollars"
              />
            </div>
            <UFormField
              v-if="khrRate"
              label="And riel (៛)"
              hint="Optional"
              :help="`At ${formatRiel(khrRate.khrPerUsd)} · ${rateSetText(khrRate, now, timeZone)}`"
            >
              <UInputNumber
                v-model="receivedRiel"
                :min="0"
                :step="100"
                :disabled="submitting || paymentExpired"
                class="w-full"
              />
            </UFormField>
          </template>

          <template v-else-if="method === 'cash_khr'">
            <UAlert
              v-if="!khrRate"
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              title="No riel rate is set"
              description="An admin sets it on the Payments page. Take dollars or KHQR meanwhile."
            />
            <template v-else>
              <div class="rounded-md bg-elevated p-3 text-sm">
                <p class="text-highlighted">
                  {{ formatMinor(order.totalMinor) }} × {{ formatRiel(khrRate.khrPerUsd) }} = <span class="font-semibold">{{ formatRiel(totalKhr!) }}</span>
                </p>
                <p class="text-muted">
                  Rounded up to ៛100 · {{ rateSetText(khrRate, now, timeZone) }}
                </p>
              </div>
              <UFormField label="Amount received (៛)">
                <UInputNumber
                  v-model="receivedKhr"
                  :min="0"
                  :step="100"
                  placeholder="Exact"
                  :disabled="submitting || paymentExpired"
                  class="w-full"
                />
              </UFormField>
              <div class="flex flex-wrap gap-2">
                <UButton
                  v-for="amount in rielQuickAmounts(totalKhr!)"
                  :key="amount"
                  :label="formatRiel(amount)"
                  color="neutral"
                  variant="outline"
                  :disabled="submitting || paymentExpired"
                  @click="receivedKhr = amount"
                />
                <UButton
                  label="Exact"
                  color="neutral"
                  variant="outline"
                  :disabled="submitting || paymentExpired"
                  @click="receivedKhr = null"
                />
              </div>
            </template>
          </template>

          <template v-else>
            <CounterKhqr
              v-if="khqr"
              v-model:charge="khqrCharge"
              :order="order"
              :branch-id="branchId"
              :currencies="khqr.currencies"
              :server-offset="serverOffset"
              :automatic-check="khqr.automaticCheck"
              :active="open"
              :payment-expired="paymentExpired"
              :disabled="submitting"
              @paid="onKhqrPaid"
              @refund="onKhqrRefund"
            />
            <UAlert
              v-else-if="!paymentExpired"
              color="neutral"
              variant="subtle"
              icon="i-lucide-qr-code"
              :title="`Ask the customer to scan the counter KHQR and pay ${formatMinor(order.totalMinor)}.`"
              description="Confirm only after the payment appears in your merchant app."
            />
            <UFormField
              label="Transaction reference"
              hint="Optional"
            >
              <UInput
                v-model="reference"
                maxlength="64"
                :disabled="submitting || paymentExpired"
                class="w-full"
              />
            </UFormField>
          </template>

          <div
            v-if="change.kind !== 'exact'"
            class="rounded-md p-3"
            :class="change.kind === 'short' ? 'bg-error/10' : 'bg-elevated'"
            role="status"
          >
            <p class="text-sm text-muted">
              {{ change.label }}
            </p>
            <p
              class="text-3xl font-semibold"
              :class="change.kind === 'short' ? 'text-error' : 'text-highlighted'"
            >
              {{ change.text }}
            </p>
            <p
              v-if="change.inDollars"
              class="text-sm text-muted"
            >
              {{ change.inDollars }}
            </p>
          </div>
        </section>

        <p
          v-else-if="order.payment"
          class="text-sm text-muted"
        >
          {{ paymentText(order.payment) }}
        </p>
      </template>
    </template>

    <template
      v-if="order && order.status !== 'completed' && order.status !== 'cancelled' && !changedMeanwhile"
      #footer
    >
      <UAlert
        v-if="order.status === 'awaiting_payment' && paymentExpired && !submitting"
        role="alert"
        color="warning"
        variant="subtle"
        icon="i-lucide-clock"
        title="The 30 minutes to pay are over"
        :description="deadlineMessage"
        :actions="attempt ? [{ label: 'Check payment', color: 'neutral', variant: 'outline', onClick: checkPayment }] : []"
      />
      <UButton
        v-if="order.status === 'awaiting_payment'"
        :label="confirmLabel"
        size="lg"
        block
        :loading="submitting"
        :disabled="!canConfirm"
        @click="confirmPayment"
      />
      <UButton
        v-else-if="nextAction"
        :label="nextAction"
        size="lg"
        block
        :loading="busy"
        :disabled="busy"
        @click="runNext"
      />
      <UButton
        v-if="order.status === 'awaiting_payment' || order.status === 'preparing'"
        label="Cancel order"
        color="neutral"
        variant="subtle"
        block
        :disabled="submitting || busy"
        @click="emit('cancel', order)"
      />
    </template>
  </component>
</template>
