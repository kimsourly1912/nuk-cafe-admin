<script setup lang="ts">
/**
 * The customer's order as a paper voucher (D343, D345): the number to show, one sentence for now and the
 * time left to pay; under a tear line, where and when, the lines, the note and what was paid. Its shape
 * (the notches, the scalloped end) is cut out with CSS masks, so it works on any page color; the thin
 * outline follows the cut.
 *
 * It rises when the order was just placed, and the number pops then and when the order is ready.
 */
import type { Order } from '#shared/contracts/orders'
import { PAYMENT_WINDOW_MINUTES } from '#shared/contracts/order-values'
import { cancellationText, countdown, formatPickupNumber, orderSentence, placedText, tableName } from '../utils/order'

const props = defineProps<{
  order: Order
  /** The server's time now. */
  now: number
}>()

const number = computed(() => formatPickupNumber(props.order.pickupNumber))
const timeLeft = computed(() => (props.order.status === 'awaiting_payment' ? countdown(props.order.paymentDueAt, props.now) : null))
const sentence = computed(() => orderSentence(props.order, Boolean(timeLeft.value?.over)))
const atTable = computed(() => (props.order.orderType === 'dine_in' ? props.order.table : null))
/** Only the time on the day itself: "2:33 PM". */
const placed = computed(() => placedText(props.order.placedAt, props.now).replace(/^Today /, ''))
/** What was paid, else what it came to once paying is over; while it waits, the sentence says it. */
const total = computed(() => {
  const { payment, status, totalMinor } = props.order
  if (payment) return { label: 'Paid', amount: formatRecordedPayment(payment) }
  return status === 'awaiting_payment' && !timeLeft.value?.over ? null : { label: 'Total', amount: formatMinor(totalMinor) }
})

const voucher = useTemplateRef<HTMLElement>('voucher')
const numberText = useTemplateRef<HTMLElement>('numberText')
const justPlaced = useJustPlaced()
onMounted(() => {
  if (justPlaced.value !== props.order.id) return
  justPlaced.value = null
  glide(voucher.value, [{ opacity: 0, transform: 'translateY(28px) scale(0.97)' }, { opacity: 1, transform: 'none' }], 380)
  glide(numberText.value, popFrames({ from: 0.7, over: 1.06, at: 0.6 }), 460)
})
watch(() => props.order.status, (status) => {
  if (status === 'ready') glide(numberText.value, popFrames({ from: 1, over: 1.1, at: 0.5 }), 460)
}, { flush: 'post' })
</script>

<template>
  <div
    ref="voucher"
    class="voucher"
  >
    <section
      class="voucher-top space-y-3 rounded-t-2xl bg-default px-5 py-6 text-center"
      aria-label="Order status"
    >
      <div>
        <p class="text-sm text-muted">
          Your number
        </p>
        <h1
          ref="numberText"
          class="text-7xl font-bold tabular-nums"
          :class="order.status === 'ready' ? 'text-success' : order.status === 'cancelled' ? 'text-muted' : 'text-highlighted'"
          :aria-label="`Your number ${number}`"
        >
          {{ number }}
        </h1>
      </div>
      <div aria-live="polite">
        <p
          class="text-lg font-semibold text-balance"
          :class="order.status === 'ready' ? 'text-success' : 'text-highlighted'"
        >
          {{ sentence }}
        </p>
        <p
          v-if="order.status === 'cancelled' && cancellationText(order).detail"
          class="text-sm text-muted"
        >
          {{ cancellationText(order).detail }}
        </p>
      </div>
      <div
        v-if="timeLeft && !timeLeft.over"
        class="space-y-1.5"
      >
        <UProgress
          :model-value="Math.min(timeLeft.minutes, PAYMENT_WINDOW_MINUTES)"
          :max="PAYMENT_WINDOW_MINUTES"
          :color="timeLeft.urgent ? 'error' : 'primary'"
          :get-value-label="() => 'Time left to pay'"
          :get-value-text="minutes => `${minutes} min`"
        />
        <p
          class="text-sm"
          :class="timeLeft.urgent ? 'font-medium text-error' : 'text-muted'"
        >
          Pay by {{ formatTime(order.paymentDueAt) }}
        </p>
      </div>
    </section>

    <section
      class="voucher-bottom relative space-y-3 bg-default px-5 pt-6 pb-8"
      aria-label="Order details"
    >
      <div class="absolute inset-x-4.5 -top-px border-t-2 border-dashed border-default" />
      <p class="flex items-center gap-2 font-semibold text-highlighted">
        <UIcon
          :name="atTable ? 'i-lucide-armchair' : 'i-lucide-shopping-bag'"
          class="size-4.5 shrink-0"
        />
        <span class="min-w-0 flex-1 wrap-break-word">{{ atTable ? tableName(atTable.label) : `Pickup at ${order.branch.name}` }}</span>
        <time
          :datetime="order.placedAt"
          class="shrink-0 text-sm font-normal text-muted"
        >{{ placed }}</time>
      </p>
      <ul
        class="space-y-1.5"
        aria-label="Items"
      >
        <li
          v-for="(line, index) in order.lines"
          :key="index"
          class="flex gap-2.5"
        >
          <span class="font-semibold text-highlighted tabular-nums">{{ line.quantity }}<span class="sr-only"> ×</span></span>
          <div class="min-w-0 flex-1 wrap-break-word">
            <p class="text-highlighted">
              {{ line.itemName }}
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
              class="text-sm text-muted italic"
            >
              “{{ line.note }}”
            </p>
          </div>
          <span class="shrink-0 text-highlighted tabular-nums">{{ formatMinor(line.totalMinor) }}</span>
        </li>
      </ul>
      <p
        v-if="order.freeDrinkMinor != null"
        class="flex justify-between gap-3 font-medium text-success"
      >
        <span>Free drink</span>
        <span class="tabular-nums">−{{ formatMinor(order.freeDrinkMinor) }}</span>
      </p>
      <OrderNote
        v-if="order.note"
        :note="order.note"
      />
      <p
        v-if="total"
        class="flex items-baseline justify-between border-t border-default pt-2.5 text-highlighted"
      >
        <span class="font-semibold">{{ total.label }}</span>
        <span class="text-2xl/7 font-bold tabular-nums">{{ total.amount }}</span>
      </p>
    </section>
  </div>
</template>

<style scoped>
/* What utilities can't say: the paper's shape. A hairline around it, notches included. */
.voucher {
  --notch: 0.6875rem;
  --scallop: 0.375rem;
  filter: drop-shadow(0 0 1px var(--ui-border-accented)) drop-shadow(0 2px 5px rgb(0 0 0 / 10%));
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
