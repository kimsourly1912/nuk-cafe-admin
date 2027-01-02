<script setup lang="ts">
/**
 * The customer's order as a paper voucher (D343): the cafe, the number to show, what to do now and the
 * time left to pay; under a tear line, where and when, the payment, the lines and the total. Its
 * shape (the notches, the scalloped end) is cut out with CSS masks, so it works on any page color; the
 * thin outline follows the cut.
 */
import type { Order } from '#shared/contracts/orders'
import { PAYMENT_WINDOW_MINUTES, savingsOf } from '#shared/contracts/order-values'
import { cancellationText, countdown, formatPickupNumber, nextStep, paymentText, placedText, refundText, tableName } from '../utils/order'

const props = defineProps<{
  order: Order
  /** The server's time now. */
  now: number
}>()

const { name: cafeName, logoUrl } = useCafe()
const { paused } = useCafePause()
const number = computed(() => formatPickupNumber(props.order.pickupNumber))

/** What the customer does or reads now. */
const status = computed((): { title: string, detail?: string | null } => {
  const order = props.order
  if (order.status === 'cancelled') return cancellationText(order)
  if (order.status === 'completed') {
    return {
      title: order.completedAt ? `Picked up at ${formatTime(order.completedAt)}` : 'Picked up',
      detail: refundText(order) ? null : 'Thanks for ordering. Enjoy!',
    }
  }
  return nextStep(order) ?? { title: '' }
})

const timeLeft = computed(() => (props.order.status === 'awaiting_payment' ? countdown(props.order.paymentDueAt, props.now) : null))

const payNote = computed(() => {
  if (!timeLeft.value?.over) return `Pay at the counter by ${formatTime(props.order.paymentDueAt)}, or the order is cancelled.`
  return paused.value ? 'Unpaid orders are cancelled after 30 minutes.' : 'Place a new order if you still want it.'
})

const details = computed(() => {
  const { order } = props
  return [
    order.orderType === 'dine_in' && order.table ? { label: 'Dine-in', value: tableName(order.table.label) } : { label: 'Order type', value: 'Pickup' },
    { label: 'Branch', value: order.branch.name },
    { label: 'Placed', value: placedText(order.placedAt, props.now) },
    { label: 'Payment', value: paymentText(order) ?? (order.status === 'cancelled' ? 'Not paid' : 'At the counter') },
  ]
})
</script>

<template>
  <div class="voucher">
    <section
      class="voucher-top space-y-4 rounded-t-xl bg-default px-5 pt-5 pb-6 text-center"
      aria-label="Order status"
    >
      <p class="flex items-center justify-center gap-2 text-sm font-medium text-highlighted">
        <CafeLogo
          :url="logoUrl"
          class="size-5"
        />
        <span class="min-w-0 wrap-break-word">{{ cafeName }}</span>
      </p>
      <div>
        <p class="text-sm text-muted">
          Your number
        </p>
        <h1
          class="text-7xl font-bold tracking-tight tabular-nums"
          :class="order.status === 'ready' ? 'text-success' : order.status === 'cancelled' ? 'text-muted' : 'text-highlighted'"
          :aria-label="`Your number ${number}`"
        >
          {{ number }}
        </h1>
      </div>
      <div
        class="space-y-1"
        aria-live="polite"
      >
        <p
          class="text-xl font-semibold"
          :class="order.status === 'ready' ? 'text-success' : 'text-highlighted'"
        >
          {{ status.title }}
        </p>
        <p
          v-if="status.detail"
          class="text-sm text-muted"
        >
          {{ status.detail }}
        </p>
        <p
          v-if="order.status === 'cancelled' && order.cancelledAt"
          class="text-sm text-muted"
        >
          Cancelled at {{ formatTime(order.cancelledAt) }}
        </p>
      </div>
      <div
        v-if="timeLeft"
        class="space-y-2"
      >
        <UProgress
          :model-value="Math.min(timeLeft.minutes, PAYMENT_WINDOW_MINUTES)"
          :max="PAYMENT_WINDOW_MINUTES"
          :color="timeLeft.urgent ? 'error' : 'warning'"
          :get-value-label="() => 'Time left to pay'"
          :get-value-text="minutes => `${minutes} min`"
        />
        <p
          class="text-sm font-medium"
          :class="timeLeft.urgent ? 'text-error' : 'text-highlighted'"
        >
          {{ timeLeft.over ? 'Time\'s up: this order will be cancelled' : `${timeLeft.minutes} min left to pay` }}
        </p>
        <p class="text-sm text-muted">
          {{ payNote }}
        </p>
      </div>
    </section>

    <section
      class="voucher-bottom space-y-4 bg-default px-5 pb-8 text-sm"
      aria-label="Order details"
    >
      <div class="border-t border-dashed border-accented" />
      <dl class="grid grid-cols-2 gap-x-4 gap-y-3">
        <div
          v-for="detail in details"
          :key="detail.label"
          class="min-w-0"
        >
          <dt class="text-xs text-muted">
            {{ detail.label }}
          </dt>
          <dd class="wrap-break-word text-highlighted">
            {{ detail.value }}
          </dd>
        </div>
      </dl>
      <ul
        class="space-y-3 border-t border-default pt-4"
        aria-label="Order summary"
      >
        <li
          v-for="(line, index) in order.lines"
          :key="index"
          class="flex justify-between gap-3"
        >
          <div class="min-w-0 wrap-break-word">
            <p class="text-highlighted">
              {{ line.quantity }} × {{ line.itemName }}
            </p>
            <p
              v-if="line.detail"
              class="text-muted"
            >
              {{ line.detail }}
            </p>
            <OrderLinePromotion :line="line" />
            <p
              v-if="line.note"
              class="text-muted italic"
            >
              “{{ line.note }}”
            </p>
          </div>
          <span class="shrink-0 text-highlighted tabular-nums">{{ formatMinor(line.totalMinor) }}</span>
        </li>
      </ul>
      <div class="border-t border-default pt-3">
        <p class="flex items-baseline justify-between text-highlighted">
          <span class="font-semibold">Total</span>
          <span class="text-lg font-semibold tabular-nums">{{ formatMinor(order.totalMinor) }}</span>
        </p>
        <p
          v-if="savingsOf(order.lines)"
          class="text-end text-error"
        >
          You saved {{ formatMinor(savingsOf(order.lines)) }}
        </p>
      </div>
    </section>
  </div>
</template>

<style scoped>
/* What utilities can't say: the paper's shape. A hairline around it, notches included. */
.voucher {
  --notch: 0.625rem;
  --scallop: 0.375rem;
  filter: drop-shadow(0 0 1px var(--ui-border-accented)) drop-shadow(0 0 1px var(--ui-border-accented));
}

/* A quarter circle out of each bottom corner; each half of the width has its own. */
.voucher-top {
  mask:
    radial-gradient(circle at 0 100%, transparent var(--notch), black calc(var(--notch) + 0.5px)) left / 51% 100%
      no-repeat,
    radial-gradient(circle at 100% 100%, transparent var(--notch), black calc(var(--notch) + 0.5px)) right / 51% 100%
      no-repeat;
}

/* The same out of the top corners, and a row of half circles along the end. */
.voucher-bottom {
  mask:
    radial-gradient(circle at 0 0, transparent var(--notch), black calc(var(--notch) + 0.5px)) top left / 51%
      calc(100% - var(--scallop)) no-repeat,
    radial-gradient(circle at 100% 0, transparent var(--notch), black calc(var(--notch) + 0.5px)) top right / 51%
      calc(100% - var(--scallop)) no-repeat,
    radial-gradient(circle at 50% 0, black calc(var(--scallop) - 0.5px), transparent var(--scallop)) bottom /
      calc(var(--scallop) * 2) var(--scallop) round no-repeat;
}
</style>
