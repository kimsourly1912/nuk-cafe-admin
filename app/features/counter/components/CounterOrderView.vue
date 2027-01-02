<script setup lang="ts">
/**
 * An open order (D102, D342, D344), the same parts on a tablet's side panel and a phone's full screen:
 * what was ordered and what it needs next, between a top and a bottom that never scroll away. Taking
 * a payment on a phone, the lines are behind "See order", so the keypad fits. The rules are
 * `useOrderPayment`'s.
 */
import type { CounterOrder, ExchangeRate, KhqrCurrency } from '#shared/contracts/orders'
import type { OrderPayment } from '../composables/useOrderPayment'
import { itemCount, noteCount, orderNumber, paymentText } from '../utils/counter'
import type { ItemPhotos } from '../utils/photos'
import CounterCashPad from './CounterCashPad.vue'
import CounterKhqr from './CounterKhqr.vue'
import CounterOrderHead from './CounterOrderHead.vue'
import CounterOrderLines from './CounterOrderLines.vue'

const props = defineProps<{
  order: CounterOrder | null
  payment: OrderPayment
  photos: ItemPhotos
  showBusinessDate: boolean
  branchId: string
  khrRate: ExchangeRate | null
  /** The branch's zone and the time by the server's clock: whether the rate was set today. */
  timeZone: string | undefined
  now: number
  khqr: { currencies: KhqrCurrency[], automaticCheck: boolean } | null
  serverOffset: number
  /** Beside the menu, or full screen on a phone. */
  beside: boolean
  /** Another order just took this place: nothing can be pressed yet. */
  settling: boolean
}>()
const emit = defineEmits<{ cancel: [order: CounterOrder] }>()

// The models below write to the payment's own state.
const pay = computed(() => props.payment)
const paying = computed(() => props.order?.status === 'awaiting_payment')
const notes = computed(() => (props.order ? noteCount(props.order) : 0))
const faces = computed(() => [...new Set(props.order?.lines.map(line => line.itemId))].map(id => props.photos.get(id)).filter(photo => photo !== undefined).slice(0, 3))

const linesOpen = ref(false)
watch(() => props.order?.id, () => {
  linesOpen.value = false
})

const methodItems = [{ label: 'Cash', value: 'cash' as const }, { label: 'KHQR', value: 'khqr' as const }]
const CHANGE = {
  change: { label: 'Give back', color: 'text-success' },
  short: { label: 'Still to pay', color: 'text-error' },
} as const
</script>

<template>
  <div class="flex min-h-0 flex-1 flex-col">
    <template v-if="payment.done">
      <div class="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 overflow-y-auto p-6 text-center">
        <div
          role="status"
          class="space-y-2"
        >
          <UIcon
            name="i-lucide-circle-check"
            class="size-12 text-success"
          />
          <h2 class="text-lg font-semibold text-highlighted">
            Order {{ orderNumber(payment.done.order) }} is paid.
          </h2>
          <p class="text-muted">
            Give back
          </p>
          <p class="text-4xl font-bold wrap-break-word text-success tabular-nums">
            {{ payment.done.back }}
          </p>
          <p
            v-if="payment.done.inDollars"
            class="text-sm text-muted tabular-nums"
          >
            {{ payment.done.inDollars }}
          </p>
        </div>
        <dl class="w-full max-w-xs divide-y divide-default text-sm tabular-nums">
          <div class="flex justify-between gap-3 py-2">
            <dt class="text-muted">
              Customer gave
            </dt>
            <dd class="font-medium text-highlighted">
              {{ payment.done.gave }}
            </dd>
          </div>
          <div class="flex justify-between gap-3 py-2">
            <dt class="text-muted">
              Total
            </dt>
            <dd class="font-medium text-highlighted">
              {{ payment.done.total }}
            </dd>
          </div>
        </dl>
      </div>
      <div class="shrink-0 border-t border-default p-4 pb-[max(--spacing(4),env(safe-area-inset-bottom))]">
        <UButton
          label="Change given"
          block
          @click="payment.close()"
        />
      </div>
    </template>

    <div
      v-else-if="!order"
      class="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-muted"
    >
      <p>This order isn't in the queue anymore.</p>
      <UButton
        label="Close"
        color="neutral"
        variant="outline"
        @click="payment.close()"
      />
    </div>

    <template v-else>
      <!-- pe-12 on a phone: the close button. -->
      <header
        class="shrink-0 border-b border-default px-4"
        :class="beside ? 'py-3' : 'py-2 pe-14'"
      >
        <!-- On a phone the sheet's own title is the heading. -->
        <CounterOrderHead
          :tag="beside ? 'h2' : 'p'"
          :order="order"
          :now="now"
          :show-business-date="showBusinessDate"
        />
      </header>

      <!-- Above what scrolls: in sight on the smallest phone too. -->
      <div
        v-if="paying && !beside"
        class="shrink-0 pt-2 text-center tabular-nums"
      >
        <p
          v-if="order.freeDrinkMinor != null"
          class="font-medium text-success"
        >
          Free drink −{{ formatMinor(order.freeDrinkMinor) }}
        </p>
        <p class="text-4xl/9 font-bold text-highlighted">
          {{ formatMinor(order.totalMinor) }}
        </p>
        <p
          v-if="payment.totalKhr !== null && !payment.nothingToPay"
          class="text-muted"
        >
          {{ formatRiel(payment.totalKhr) }}
        </p>
      </div>

      <div
        class="min-h-0 flex-1 overflow-y-auto px-4 scrollbar-thin"
        :class="beside ? 'space-y-3 py-3' : 'space-y-2 py-2'"
      >
        <div
          v-if="payment.changedMeanwhile"
          role="alert"
        >
          <UAlert
            color="warning"
            variant="subtle"
            icon="i-lucide-info"
            :title="payment.changedMeanwhile"
            description="Check the order before the next step."
            :actions="[{ label: 'OK', color: 'neutral', variant: 'outline', onClick: payment.acknowledgeChange }]"
          />
        </div>
        <div
          v-if="paying && payment.failure && !payment.paymentExpired"
          role="alert"
        >
          <UAlert
            :color="payment.failure.kind === 'retry' ? 'error' : 'warning'"
            variant="subtle"
            icon="i-lucide-circle-alert"
            :title="payment.failure.message"
            :actions="payment.failure.kind === 'changed'
              ? [{ label: 'Reload', color: 'neutral', variant: 'outline', onClick: payment.reload }]
              : payment.attempt ? [{ label: 'Try again', color: 'neutral', variant: 'outline', onClick: payment.checkPayment }] : undefined"
          />
        </div>

        <!-- Beside the menu, and once paid: the lines. A phone taking a payment: the lines behind a tap. -->
        <template v-if="paying && !beside">
          <button
            type="button"
            class="flex w-full items-center gap-3 border-y border-default py-2 text-start focus-visible:outline-2 focus-visible:outline-primary"
            aria-haspopup="dialog"
            @click="linesOpen = true"
          >
            <span
              v-if="faces.length"
              class="flex shrink-0 -space-x-3"
            >
              <MenuItemImage
                v-for="(photo, index) in faces"
                :key="index"
                :image="photo.image"
                :src="photo.imageUrl"
                usage="card"
                class="size-8 rounded-full ring-2 ring-bg"
              />
            </span>
            <span class="min-w-0 flex-1 text-sm font-medium text-highlighted">
              {{ itemCount(order) }}<span
                v-if="notes"
                class="text-warning"
              > · {{ pluralize(notes, ['note', 'notes']) }}</span>
            </span>
            <span class="flex shrink-0 items-center gap-1 text-sm font-medium text-primary">
              See order
              <UIcon
                name="i-lucide-chevron-right"
                class="size-4"
              />
            </span>
          </button>
          <OrderNote :note="order.note" />
          <AppDrawer
            v-model:open="linesOpen"
            :title="`Order ${orderNumber(order)}`"
            :description="itemCount(order)"
            :ui="{ content: 'max-h-[85dvh]' }"
          >
            <template #body>
              <CounterOrderLines
                :order="order"
                :photos="photos"
                :total-khr="payment.nothingToPay ? null : payment.totalKhr"
              />
            </template>
          </AppDrawer>
        </template>
        <CounterOrderLines
          v-else
          :order="order"
          :photos="photos"
          :total-khr="paying && !payment.nothingToPay ? payment.totalKhr : null"
          :scrolls="paying && order.lines.length > 4"
        />

        <p
          v-if="paying && payment.nothingToPay"
          class="text-muted"
        >
          Nothing to pay: the free drink covers this order.
        </p>
        <section
          v-else-if="paying"
          aria-label="Payment"
          :class="beside ? 'space-y-3' : 'space-y-2'"
        >
          <UTabs
            v-model="pay.tab"
            :items="methodItems"
            :content="false"
            variant="link"
            class="w-full"
            :ui="{ trigger: 'flex-1' }"
            aria-label="Payment method"
          />
          <CounterCashPad
            v-if="payment.tab === 'cash'"
            v-model="pay.received"
            v-model:box="pay.cashBox"
            v-model:quick="pay.quickBox"
            :total-minor="order.totalMinor"
            :khr-rate="khrRate"
            :time-zone="timeZone"
            :now="now"
            :folded="beside"
            :disabled="payment.submitting || payment.paymentExpired"
          />
          <template v-else>
            <CounterKhqr
              v-if="khqr"
              v-model:charge="pay.khqrCharge"
              :order="order"
              :branch-id="branchId"
              :currencies="khqr.currencies"
              :server-offset="serverOffset"
              :automatic-check="khqr.automaticCheck"
              active
              :payment-expired="payment.paymentExpired"
              :disabled="payment.submitting"
              @paid="payment.onKhqrPaid"
              @refund="payment.onKhqrRefund"
            />
            <UAlert
              v-else-if="!payment.paymentExpired"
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
                v-model="pay.reference"
                maxlength="64"
                :disabled="payment.submitting || payment.paymentExpired"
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

      <footer
        v-if="order.status !== 'completed' && order.status !== 'cancelled' && !payment.changedMeanwhile"
        class="shrink-0 space-y-2 border-t border-default px-4 pt-2 pb-[max(--spacing(3),env(safe-area-inset-bottom))]"
      >
        <template v-if="paying">
          <UAlert
            v-if="payment.paymentExpired && !payment.submitting"
            role="alert"
            color="warning"
            variant="subtle"
            icon="i-lucide-clock"
            title="The 30 minutes to pay are over"
            :description="payment.deadlineMessage"
            :actions="payment.attempt ? [{ label: 'Check payment', color: 'neutral', variant: 'outline', onClick: payment.checkPayment }] : []"
          />
          <div
            v-if="payment.change"
            data-testid="change"
            class="flex items-baseline justify-between gap-3 tabular-nums"
          >
            <p
              v-if="payment.change.kind === 'exact'"
              class="text-lg/7 text-muted"
            >
              No change to give
            </p>
            <template v-else>
              <p class="text-sm text-muted">
                {{ CHANGE[payment.change.kind].label }}<template v-if="payment.change.inDollars">
                  · {{ payment.change.inDollars }}
                </template>
              </p>
              <p
                class="text-lg/7 font-bold"
                :class="CHANGE[payment.change.kind].color"
              >
                {{ payment.change.text }}
              </p>
            </template>
          </div>
          <p
            class="sr-only"
            role="status"
          >
            {{ payment.changeSpoken }}
          </p>
        </template>
        <div class="flex flex-wrap gap-2">
          <UButton
            v-if="payment.canCancel"
            label="Cancel"
            aria-label="Cancel order"
            icon="i-lucide-trash-2"
            color="error"
            variant="subtle"
            class="max-w-full flex-initial justify-center"
            :disabled="payment.submitting || payment.busy || settling"
            @click="emit('cancel', order)"
          />
          <UButton
            v-if="paying"
            :label="payment.confirmLabel"
            class="flex-auto justify-center"
            :loading="payment.submitting"
            :disabled="!payment.canConfirm || settling"
            @click="payment.confirmPayment"
          />
          <UButton
            v-else-if="payment.nextAction"
            :label="payment.nextAction"
            class="flex-auto justify-center"
            :loading="payment.busy"
            :disabled="payment.busy || settling"
            @click="payment.runNext"
          />
        </div>
      </footer>
    </template>
  </div>
</template>
