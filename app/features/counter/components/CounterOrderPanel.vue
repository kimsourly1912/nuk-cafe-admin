<script setup lang="ts">
/**
 * One order at the counter (D102, the owner's frames): a side panel on tablets, the full screen on
 * phones. The lines and the total, then what the order needs next:
 *
 * - **To pay:** the method (Cash USD · Cash riel · KHQR, "Payment starts preparation"). Cash: the
 *   amount received with quick amounts and the change to give (nothing typed = exact; less = short,
 *   and Confirm waits). Riel: the total at the rate in force, rounded up to ៛100, and when the rate
 *   was set. KHQR: once an admin set it up (step 10.15, D130), a QR made for this order with its
 *   total and number (`CounterKhqr`), in dollars or riel; otherwise the customer scans the counter's
 *   printed KHQR. Either way the cashier checks the bank app, then confirms, with an optional
 *   reference. "Confirm payment · $7.25".
 * - **Preparing / ready:** who took the payment and how; Mark ready or Complete.
 * - **Cancel order** (not once ready): the cancel dialog.
 *
 * A refused payment says why here: changed meanwhile (Reload), the 30 minutes over, or no answer
 * (Try again with the same key while the order still awaits payment).
 *
 * The queue refreshes underneath an open panel. If the order moves on meanwhile (another cashier
 * paid it or marked it ready), the panel says so and offers the next action only after OK:
 * otherwise a click meant for "Confirm payment" lands on the "Mark ready" that replaced it (found
 * in the release check on staging, 10.5).
 */
import type { CounterOrder, ExchangeRate, KhqrCharge, KhqrCheck, KhqrCurrency, OrderStatus, PaymentMethod, PayOrderInput } from '#shared/contracts/orders'
import { savingsOf, toRiel } from '#shared/contracts/orders'
import { useCounterActions } from '../composables/useCounterActions'
import type { Change, CommandFailure } from '../utils/counter'
import { khqrAmountText, khqrReceivedText } from '../utils/khqr'
import CounterKhqr from './CounterKhqr.vue'
import { changeDue, commandFailure, firstName, orderNumber, orderTypeText, PAYMENT_METHOD_LABELS, paymentText, rielQuickAmounts, usdQuickAmounts } from '../utils/counter'

const props = defineProps<{
  order: CounterOrder | null
  showBusinessDate: boolean
  orderId: string | null
  branchId: string
  khrRate: ExchangeRate | null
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

const actions = useCounterActions(() => props.branchId)
const toast = useToast()

// --- The payment form ---
const method = ref<PaymentMethod>('cash_usd')
const receivedUsd = ref<number | null>(null)
const receivedKhr = ref<number | null>(null)
const reference = ref('')
/** The QR on screen (KHQR set up), which the payment names. */
const khqrCharge = ref<KhqrCharge | null>(null)
const pendingPayments = reactive(new Set<string>())
const submitting = computed(() => props.order !== null && pendingPayments.has(props.order.id))
interface PaymentAttempt {
  orderId: string
  input: PayOrderInput
  key: string
}
const failure = ref<{ kind: CommandFailure, message: string, attempt?: PaymentAttempt } | null>(null)

// A new order in the panel starts a new form.
watch([() => props.branchId, () => props.orderId], () => {
  method.value = 'cash_usd'
  receivedUsd.value = null
  receivedKhr.value = null
  reference.value = ''
  khqrCharge.value = null
  failure.value = null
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
const changedMeanwhile = computed(() => {
  const order = props.order
  if (!order || seenStatus.value === null || order.status === seenStatus.value) return null
  if (order.status === 'preparing') return order.payment ? `Paid meanwhile by ${firstName(order.payment.collectedBy.name)}: it's being prepared.` : 'Paid meanwhile: it\'s being prepared.'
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
  if (failure.value?.attempt) {
    return failure.value.attempt.input.method === 'khqr'
      ? 'Check the original KHQR payment before asking the customer to pay again.'
      : 'Check the original cash payment before taking more money or placing another order.'
  }
  if (method.value === 'khqr') return 'Do not take another payment. Check the bank app for money already sent.'
  return 'Do not take cash for this order. The customer can place a new one.'
})

const methodItems = (Object.keys(PAYMENT_METHOD_LABELS) as PaymentMethod[]).map(value => ({ label: PAYMENT_METHOD_LABELS[value], value }))

const change = computed<Change>(() => {
  if (method.value === 'cash_usd') return changeDue(totalMinor.value, receivedUsd.value === null ? null : toMinor(receivedUsd.value))
  if (method.value === 'cash_khr' && totalKhr.value !== null) return changeDue(totalKhr.value, receivedKhr.value)
  return { kind: 'exact' }
})
const formatAmount = (amount: number) => (method.value === 'cash_khr' ? formatRiel(amount) : formatMinor(amount))

const body = computed<PayOrderInput | null>(() => {
  const order = props.order
  if (order?.status !== 'awaiting_payment') return null
  if (method.value === 'cash_usd') return { version: order.version, method: 'cash_usd' }
  if (method.value === 'cash_khr') return props.khrRate ? { version: order.version, method: 'cash_khr', khrPerUsd: props.khrRate.khrPerUsd } : null
  if (props.khqr && !khqrCharge.value) return null
  return { version: order.version, method: 'khqr', chargeId: khqrCharge.value?.id ?? null, reference: reference.value.trim() || null }
})
/** One key per payment as sent: Try again reuses it; any change makes a new one. */
const key = ref(crypto.randomUUID())
watch(() => JSON.stringify([props.order?.id, body.value]), () => {
  key.value = crypto.randomUUID()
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
  await submitPayment(order, { orderId: order.id, input, key: key.value })
}

// Only replay an uncertain request. Never build a new payment from the form after pay-by.
async function checkPayment() {
  const order = props.order
  const attempt = failure.value?.attempt
  if (!open.value || !order || order.status !== 'awaiting_payment' || !attempt || attempt.orderId !== order.id || submitting.value) return
  await submitPayment(order, attempt)
}

async function submitPayment(order: CounterOrder, attempt: PaymentAttempt) {
  const revision = panelRevision
  pendingPayments.add(order.id)
  failure.value = null
  try {
    const paid = await actions.pay(order, attempt.input, attempt.key)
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
    if (isCurrentPanel(revision)) {
      const problem = commandFailure(error, 'payment')
      failure.value = problem.kind === 'retry' ? { ...problem, attempt } : problem
    }
  }
  finally {
    pendingPayments.delete(order.id)
  }
}

/** Bakong confirmed the QR and the server recorded the payment as this cashier (10.15b, D131). */
function onKhqrPaid(paid: CounterOrder) {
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
  failure.value = null
  // Acknowledge the status from this reload. Later queue changes still need OK.
  const status = await props.reloadOrder(props.order.id)
  if (status && isCurrentPanel(revision)) seenStatus.value = status
}

const nextAction = computed(() => {
  if (props.order?.status === 'preparing') return { label: 'Mark ready', run: () => actions.markReady.execute(props.order!) }
  if (props.order?.status === 'ready') return { label: 'Complete', run: () => actions.complete.execute(props.order!) }
  return null
})
async function runNext() {
  const action = nextAction.value
  const revision = panelRevision
  const result = await action?.run()
  if (result?.ok && isCurrentPanel(revision)) {
    seenStatus.value = props.order?.status ?? null
    open.value = false
  }
}
const busy = computed(() => (props.order ? actions.isBusy(props.order) : false))
</script>

<template>
  <component
    :is="isCompact ? Modal : Slideover"
    v-model:open="open"
    v-bind="overlayProps"
    :title="order ? `Order ${orderNumber(order)}` : 'Order'"
    :description="order ? `${orderTypeText(order)} · ${order.customer.name}` : undefined"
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
      <span v-if="order">
        {{ firstName(order.customer.name) }} · placed {{ formatTime(order.placedAt) }}
        <span v-if="showBusinessDate"> · Business day · {{ order.businessDate }}</span>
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
            :actions="failure.kind === 'retry'
              ? [{ label: 'Try again', color: 'neutral', variant: 'outline', onClick: confirmPayment }]
              : failure.kind === 'changed' ? [{ label: 'Reload', color: 'neutral', variant: 'outline', onClick: reload }] : undefined"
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
                placeholder="Exact"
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
                @click="receivedUsd = null"
              />
            </div>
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
                  Rounded up to ៛100 · rate set {{ formatTime(khrRate.effectiveFrom) }} by {{ firstName(khrRate.setBy.name) }}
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
            v-if="method !== 'khqr' && change.kind !== 'exact'"
            class="rounded-md p-3"
            :class="change.kind === 'short' ? 'bg-error/10' : 'bg-elevated'"
            role="status"
          >
            <p class="text-sm text-muted">
              {{ change.kind === 'short' ? 'Short by' : `Change (${method === 'cash_khr' ? 'riel' : 'USD'})` }}
            </p>
            <p
              class="text-3xl font-semibold"
              :class="change.kind === 'short' ? 'text-error' : 'text-highlighted'"
            >
              {{ formatAmount(change.amount) }}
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
        :actions="failure?.attempt ? [{ label: 'Check payment', color: 'neutral', variant: 'outline', onClick: checkPayment }] : []"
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
        :label="nextAction.label"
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
