<script setup lang="ts">
/**
 * One order at the counter (D102, D342): what was ordered, then what it needs next. Full screen on
 * phones, a side panel on tablets; taking a payment from `lg` it is wide, in two parts: the order on
 * the left, the payment on the right, each scrolling by itself. On phones the items are one closed
 * line that opens, so the keypad fits.
 *
 * - **To pay:** Cash or KHQR (payment starts preparation). Cash: what the customer gave, in dollars,
 *   riel or both, on the keypad (`CounterCashPad`). Only riel is saved as a riel payment, the total at
 *   the rate in force rounded up to ៛100; anything else as the full total in dollars. The change is
 *   worked out, never saved: whole dollars plus riel, no US coins in Cambodia (D338), or riel for
 *   riel. Nothing typed = the exact dollars; less = still to pay, and Confirm waits. The total and the
 *   change stand above "Confirm payment · $7.25" and never scroll away. KHQR: once an admin set it up
 *   (step 10.15, D130), a QR made for this order with its total and number (`CounterKhqr`), in
 *   dollars or riel; otherwise the customer scans the counter's printed KHQR. Either way the cashier
 *   checks the bank app, then confirms, with an optional reference.
 * - **Preparing / ready:** who took the payment and how; Mark ready or Complete.
 * - **Cancel order** (not once ready): the cancel dialog, apart from Confirm and quieter.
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
import { refDebounced } from '@vueuse/core'
import type { CounterOrder, ExchangeRate, KhqrCharge, KhqrCheck, KhqrCurrency, OrderStatus, PaymentMethod, PayOrderInput } from '#shared/contracts/orders'
import { toRiel } from '#shared/contracts/order-values'
import type { useCounterActions } from '../composables/useCounterActions'
import type { CounterAttempt } from '../composables/useCounterAttempts'
import { useCounterAttempts } from '../composables/useCounterAttempts'
import type { CashBox, CashReceived } from '../utils/cash'
import { cashChange, cashMethod, cashPayment, NOTHING_RECEIVED } from '../utils/cash'
import type { CommandFailure } from '../utils/counter'
import { khqrAmountText, khqrReceivedText } from '../utils/khqr'
import { commandFailure, customerName, orderKindText, orderNumber, orderTypeText, paymentText, settlesEarlierTry } from '../utils/counter'
import CounterCashPad from './CounterCashPad.vue'
import CounterKhqr from './CounterKhqr.vue'
import CounterOrderLines from './CounterOrderLines.vue'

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

const { isCompact, isExpanded } = useLayoutContext()
const Slideover = resolveComponent('AppSlideover')
const Modal = resolveComponent('AppModal')
const overlayProps = computed(() => (isCompact.value ? { fullscreen: true } : { side: 'right' as const }))

const toast = useToast()

// --- The payment form ---
const tab = ref<'cash' | 'khqr'>('cash')
const received = ref<CashReceived>(NOTHING_RECEIVED)
/** Which box the keypad types into. */
const cashBox = ref<CashBox>('usd')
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

const methodItems = [{ label: 'Cash', value: 'cash' }, { label: 'KHQR', value: 'khqr' }]

const change = computed(() => (tab.value === 'cash' ? cashChange(totalMinor.value, received.value, props.khrRate) : null))
/** Said once the typing pauses, not at every key. Nothing while nothing is typed. */
const changeSpoken = refDebounced(computed(() => {
  if (!change.value || (received.value.usd === null && received.value.riel === null)) return ''
  if (change.value.kind === 'exact') return 'Exact amount, no change'
  return `${change.value.kind === 'short' ? 'Still to pay' : 'Change'} ${change.value.text}`
}), 700)

const body = computed<PayOrderInput | null>(() => {
  const order = props.order
  if (order?.status !== 'awaiting_payment') return null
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

// --- Layout ---
const paying = computed(() => props.order?.status === 'awaiting_payment')
/** The wide panel in two parts. */
const split = computed(() => paying.value && isExpanded.value)
const canCancel = computed(() => !changedMeanwhile.value && (paying.value || props.order?.status === 'preparing'))

// A real keyboard types the amount at once. The box opens no keyboard on a tablet or phone.
const cashPad = useTemplateRef<HTMLElement>('cashPad')
function focusAmount(event: Event) {
  const field = cashPad.value?.querySelector<HTMLElement>('input:not(:disabled)')
  if (!field) return
  event.preventDefault()
  field.focus({ preventScroll: true })
}
</script>

<template>
  <component
    :is="isCompact ? Modal : Slideover"
    v-model:open="open"
    v-bind="overlayProps"
    :content="{ onOpenAutoFocus: focusAmount }"
    :title="order ? `Order ${orderNumber(order)}` : 'Order'"
    :description="order ? `${orderKindText(order)} · ${order.customer.name}` : undefined"
    :ui="{
      content: paying ? 'lg:max-w-4xl' : undefined,
      header: split ? 'py-2' : 'max-sm:py-2',
      body: ['flex flex-col gap-4', split && 'overflow-hidden p-0 sm:p-0 gap-0'],
      footer: split ? 'grid grid-cols-2 items-end gap-0 p-0 sm:px-0' : 'flex-col items-stretch gap-2 max-sm:py-3',
    }"
  >
    <template #title>
      <span
        v-if="order"
        class="flex items-baseline gap-3"
      >
        <span class="text-3xl font-bold tabular-nums max-sm:text-2xl">{{ orderNumber(order) }}</span>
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
          :class="split && 'p-4 pb-0'"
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

        <div :class="split ? 'grid min-h-0 flex-1 grid-cols-2 grid-rows-1 divide-x divide-default' : 'contents'">
          <!-- Long orders scroll here by themselves, so the payment stays in place. -->
          <CounterOrderLines
            :order="order"
            :closable="paying && isCompact"
            :class="split ? 'overflow-y-auto px-6 py-4' : paying && 'sm:max-h-72 sm:shrink-0 sm:overflow-y-auto'"
            :tabindex="paying && !isCompact ? 0 : undefined"
          />

          <section
            v-if="order.status === 'awaiting_payment'"
            aria-label="Payment"
            class="space-y-3"
            :class="split && 'overflow-y-auto px-6 py-4'"
          >
            <UTabs
              v-model="tab"
              :items="methodItems"
              :content="false"
              class="w-full"
              aria-label="Payment method"
            />

            <div
              v-if="tab === 'cash'"
              ref="cashPad"
            >
              <CounterCashPad
                v-model="received"
                v-model:box="cashBox"
                :total-minor="order.totalMinor"
                :khr-rate="khrRate"
                :time-zone="timeZone"
                :now="now"
                :disabled="submitting || paymentExpired"
              />
            </div>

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
          </section>

          <p
            v-else-if="order.payment"
            class="text-sm text-muted"
          >
            {{ paymentText(order.payment) }}
          </p>
        </div>

        <UButton
          v-if="canCancel && !split"
          label="Cancel order"
          color="neutral"
          variant="ghost"
          class="mt-2 self-center text-muted"
          :disabled="submitting || busy"
          @click="emit('cancel', order)"
        />
      </template>
    </template>

    <template
      v-if="order && order.status !== 'completed' && order.status !== 'cancelled' && !changedMeanwhile"
      #footer
    >
      <div
        v-if="split"
        class="px-6 py-3"
      >
        <UButton
          label="Cancel order"
          color="neutral"
          variant="ghost"
          class="-ms-4 text-muted"
          :disabled="submitting || busy"
          @click="emit('cancel', order)"
        />
      </div>
      <div
        v-if="paying"
        class="space-y-3"
        :class="split && 'border-s border-default px-6 py-3'"
      >
        <UAlert
          v-if="paymentExpired && !submitting"
          role="alert"
          color="warning"
          variant="subtle"
          icon="i-lucide-clock"
          title="The 30 minutes to pay are over"
          :description="deadlineMessage"
          :actions="attempt ? [{ label: 'Check payment', color: 'neutral', variant: 'outline', onClick: checkPayment }] : []"
        />
        <div class="flex flex-wrap items-start justify-between gap-x-4 tabular-nums">
          <div>
            <p class="text-sm text-muted">
              Total<template v-if="totalKhr !== null">
                · {{ formatRiel(totalKhr) }}
              </template>
            </p>
            <p class="text-2xl font-semibold text-highlighted">
              {{ formatMinor(order.totalMinor) }}
            </p>
          </div>
          <div
            v-if="change"
            data-testid="change"
            class="text-end"
          >
            <p class="text-sm text-muted">
              {{ change.kind === 'short' ? 'Still to pay' : 'Change' }}<template v-if="change.kind !== 'exact' && change.inDollars">
                · {{ change.inDollars }}
              </template>
            </p>
            <p
              class="text-2xl font-semibold"
              :class="change.kind === 'short' ? 'text-error' : change.kind === 'change' ? 'text-highlighted' : 'text-muted'"
            >
              {{ change.kind === 'exact' ? 'None' : change.text }}
            </p>
          </div>
        </div>
        <p
          class="sr-only"
          role="status"
        >
          {{ changeSpoken }}
        </p>
        <UButton
          :label="confirmLabel"
          size="lg"
          block
          :loading="submitting"
          :disabled="!canConfirm"
          @click="confirmPayment"
        />
      </div>
      <UButton
        v-else-if="nextAction"
        :label="nextAction"
        size="lg"
        block
        :loading="busy"
        :disabled="busy"
        @click="runNext"
      />
    </template>
  </component>
</template>
