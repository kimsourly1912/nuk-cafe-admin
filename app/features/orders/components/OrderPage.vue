<script setup lang="ts">
/**
 * `/orders/<id>`, the customer's order (step 6.2b, D100), tracked (step 6.5b, D114, the owner's
 * frames styled by Nuxt UI, D74): the pickup number as the hero with its status, the four steps,
 * what to do next, the time left to pay, the payment, and the order's lines. Ready stands out (a
 * success panel and "Ready: 042" as the tab title). While unpaid: Cancel order (a confirm sheet).
 * Completed: Order again, and the owner's refund if there was one (D234). Cancelled: why.
 *
 * On phones (D341) flat sections under a back arrow: the number, what to do now with the minutes left,
 * the four steps, then Telegram, the items and the total; Cancel order is a quiet line at the end. The
 * bottom bar has the menu and Your orders.
 *
 * Two columns from `lg` (the status, then the details), one on phones. Read again every 10 seconds
 * while it's in progress and the tab is visible (D114). Browser-only (`routeRules`): only its
 * customer may read it (`GET /api/shop/orders/{id}`: anyone else's is "not found", like an unknown id).
 * While the platform has paused the cafe a note says so and the order goes on; only what leads to a new
 * order is left out (D323).
 */
import { useIntervalFn } from '@vueuse/core'
import type { Order } from '#shared/contracts/orders'
import { savingsOf } from '#shared/contracts/order-values'
import { accountLink, ACCOUNT_PATHS } from '~/features/account'
import { useOrderTracking } from '../composables/useOrders'
import { useReorder } from '../composables/useReorder'
import { cancellationText, countdown, formatPickupNumber, isInProgress, nextStep, orderTypeText, paymentText, refundText, statusBadge } from '../utils/order'
import CancelOrderSheet from './CancelOrderSheet.vue'
import OrderReadyTelegram from './OrderReadyTelegram.vue'
import OrdersHeader from './OrdersHeader.vue'
import OrdersPausedNote from './OrdersPausedNote.vue'
import OrderTracker from './OrderTracker.vue'

/** Browser only, so the phone's order of things can be the template's. */
const phone = useCustomerPhone()
const tenantPath = useTenantPath()
const { paused: cafePaused } = useCafePause()

const route = useRoute()
const id = computed(() => String(route.params.id ?? ''))
const query = useOrderTracking(id)
const order = computed(() => query.data.value ?? null)
const errorKind = computed(() => query.error.value?.kind)
const badge = computed(() => (order.value ? statusBadge(order.value.status) : null))
const number = computed(() => (order.value ? formatPickupNumber(order.value.pickupNumber) : ''))

// Keep refresh age on local time. Align the countdown with each server response.
const serverOffset = ref(0)
const now = ref(Date.now())
useIntervalFn(() => {
  now.value = Date.now()
}, 15_000)
watch(order, (current) => {
  const received = Date.now()
  now.value = received
  serverOffset.value = current?.serverTime ? Date.parse(current.serverTime) - received : 0
}, { immediate: true })
const timeLeft = computed(() => (order.value?.status === 'awaiting_payment' ? countdown(order.value.paymentDueAt, now.value + serverOffset.value) : null))
/** The time left to pay: under what to do now on a phone, after the steps from `sm`. */
const payAlert = computed(() => {
  if (!timeLeft.value || !order.value) return null
  const { over, urgent, minutes } = timeLeft.value
  const by = `Pay at the counter by ${formatTime(order.value.paymentDueAt)}`
  return {
    color: urgent ? 'error' as const : 'warning' as const,
    variant: 'subtle' as const,
    icon: 'i-lucide-clock',
    title: over ? 'Time\'s up: this order will be cancelled' : phone.value ? `${minutes} min left to pay` : by,
    description: over
      ? (cafePaused.value ? 'Unpaid orders are cancelled after 30 minutes.' : 'Place a new order if you still want it.')
      : phone.value ? `${by}, or the order is cancelled.` : `${minutes} min left. Unpaid orders are cancelled after 30 minutes.`,
  }
})
const updatedText = computed(() => {
  const at = query.updatedAt.value
  if (!at) return ''
  const minutes = Math.floor((now.value - at) / 60_000)
  const updated = minutes < 1 ? 'Updated just now' : `Updated ${minutes} min ago`
  // A refresh that failed keeps the order on screen (D150); say why it may be old.
  return query.error.value ? `Can't reach the cafe right now, trying again · ${updated}` : updated
})
const cancelled = computed(() => (order.value?.status === 'cancelled' ? cancellationText(order.value) : null))
const paid = computed(() => (order.value ? paymentText(order.value) : null))
const refunded = computed(() => (order.value ? refundText(order.value) : null))

useHead({
  title: () => (order.value?.status === 'ready' ? `Ready: ${number.value}` : String(route.meta.title ?? 'Your order')),
})
useSeoMeta({ robots: 'noindex' })

// --- Cancel ---
const cancelOpen = ref(false)
const toast = useToast()
function onCancelled(result: Order) {
  query.data.value = result
  toast.add({ title: `Order ${formatPickupNumber(result.pickupNumber)} cancelled`, color: 'success', icon: 'i-lucide-circle-check' })
}

const { reorder, reordering } = useReorder()
</script>

<template>
  <div class="min-h-dvh bg-muted max-sm:bg-default">
    <PhoneTopBar :back="{ label: 'Your orders', to: tenantPath('/orders') }">
      <p class="text-lg font-semibold text-highlighted">
        Your order
      </p>
    </PhoneTopBar>
    <OrdersHeader class="max-sm:hidden" />

    <main class="mx-auto max-w-5xl px-4 py-6 max-sm:px-0 max-sm:py-0">
      <OrdersPausedNote
        :in-progress="Boolean(order && isInProgress(order.status))"
        class="mb-4 max-sm:mb-0 max-sm:rounded-none"
      />

      <div
        v-if="query.loading.value"
        class="mx-auto max-w-lg space-y-3 p-4"
        role="status"
        aria-busy="true"
        aria-label="Loading your order"
      >
        <USkeleton class="mx-auto h-16 w-40" />
        <USkeleton class="h-24 w-full" />
      </div>

      <UCard
        v-else-if="errorKind === 'unauthorized'"
        class="mx-auto max-w-lg max-sm:rounded-none max-sm:ring-0"
      >
        <div class="space-y-3 text-center">
          <p class="font-medium text-highlighted">
            Sign in to see this order
          </p>
          <UButton
            label="Sign in"
            :to="accountLink(ACCOUNT_PATHS.signIn, route.fullPath)"
          />
        </div>
      </UCard>

      <UCard
        v-else-if="!order"
        class="mx-auto max-w-lg max-sm:rounded-none max-sm:ring-0"
      >
        <div class="space-y-3 text-center">
          <p class="font-medium text-highlighted">
            {{ errorKind === 'not_found' ? 'This order wasn\'t found' : 'Couldn\'t load this order' }}
          </p>
          <p class="text-sm text-muted">
            {{ errorKind === 'not_found' ? 'It may belong to another account.' : 'Check your connection and try again.' }}
          </p>
          <div class="flex justify-center gap-2">
            <UButton
              v-if="errorKind !== 'not_found'"
              label="Try again"
              color="neutral"
              variant="outline"
              @click="query.refresh()"
            />
            <UButton
              v-if="!cafePaused"
              label="Back to the menu"
              :to="tenantPath('/')"
            />
          </div>
        </div>
      </UCard>

      <div
        v-else
        class="grid gap-4 divide-default max-sm:gap-0 max-sm:divide-y lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:items-start lg:gap-6"
      >
        <!-- The status -->
        <section
          class="space-y-4 divide-default max-sm:space-y-0 max-sm:divide-y"
          aria-label="Order status"
        >
          <UCard
            class="max-sm:rounded-none max-sm:ring-0"
            :class="order.status === 'ready' && 'bg-success/10 ring-success/40'"
            :ui="{ body: 'space-y-3 text-center' }"
          >
            <p
              v-if="order.status === 'ready'"
              class="text-xl font-semibold text-success"
            >
              Ready for pickup
            </p>
            <p
              v-else
              class="text-sm text-muted"
            >
              {{ order.orderType === 'dine_in' && order.table ? `${orderTypeText(order)} order` : 'Your number' }}
            </p>
            <h1
              class="font-bold tracking-tight tabular-nums"
              :class="order.status === 'ready' ? 'text-7xl text-success' : 'text-6xl text-highlighted'"
              :aria-label="`Your number ${number}`"
            >
              {{ number }}
            </h1>
            <UBadge
              v-if="badge"
              :label="badge.label"
              :color="badge.color"
              :icon="badge.icon"
              variant="subtle"
            />
            <template v-if="phone && order.status === 'awaiting_payment'">
              <p class="text-xl font-semibold text-highlighted">
                Pay {{ formatMinor(order.totalMinor) }} at the counter
              </p>
              <p class="text-sm text-muted">
                Show this number to the cashier to start your order.
              </p>
            </template>
            <p
              v-else-if="nextStep(order)"
              class="font-medium text-highlighted"
            >
              {{ nextStep(order) }}
            </p>
            <UAlert
              v-if="payAlert && phone"
              v-bind="payAlert"
              class="text-start"
            />
            <p
              v-if="order.status === 'ready' && order.orderType === 'dine_in'"
              class="text-sm text-muted"
            >
              Collect it at the counter.
            </p>
          </UCard>

          <UCard
            v-if="order.status !== 'cancelled'"
            class="max-sm:rounded-none max-sm:ring-0"
            :ui="{ body: 'space-y-4' }"
          >
            <OrderTracker :status="order.status" />

            <UAlert
              v-if="payAlert && !phone"
              v-bind="payAlert"
            />
            <p
              v-if="paid"
              class="flex items-center gap-2 text-sm text-highlighted"
            >
              <UIcon
                name="i-lucide-receipt"
                class="size-4 shrink-0 text-muted"
              />
              {{ paid }}
            </p>
            <OrderReadyTelegram :order="order" />
            <UAlert
              v-if="order.status === 'completed' && order.completedAt"
              color="success"
              variant="subtle"
              icon="i-lucide-circle-check"
              :title="`Picked up at ${formatTime(order.completedAt)}`"
              :description="refunded ? undefined : 'Thanks for ordering. Enjoy!'"
            />
            <UAlert
              v-if="refunded"
              color="neutral"
              variant="subtle"
              icon="i-lucide-undo-2"
              :title="refunded.title"
              :description="refunded.detail"
            />
            <p
              v-if="isInProgress(order.status) && updatedText"
              class="text-xs text-muted"
              aria-live="polite"
            >
              {{ updatedText }}
            </p>
          </UCard>

          <UCard
            v-else-if="cancelled"
            class="max-sm:rounded-none max-sm:ring-0"
          >
            <div class="flex gap-3">
              <UIcon
                name="i-lucide-circle-x"
                class="mt-0.5 size-5 shrink-0 text-muted"
              />
              <div class="space-y-1">
                <p class="font-medium text-highlighted">
                  {{ cancelled.title }}
                </p>
                <p
                  v-if="cancelled.detail"
                  class="text-sm text-muted"
                >
                  {{ cancelled.detail }}
                </p>
                <p
                  v-if="order.cancelledAt"
                  class="text-sm text-muted"
                >
                  Cancelled at {{ formatTime(order.cancelledAt) }}
                </p>
              </div>
            </div>
          </UCard>
        </section>

        <!-- The details -->
        <section
          class="space-y-4"
          aria-label="Order details"
        >
          <UCard
            class="max-sm:rounded-none max-sm:ring-0"
            :ui="{ footer: phone && order.status === 'awaiting_payment' ? 'py-1' : '' }"
          >
            <p class="mb-3 text-sm text-muted">
              {{ order.branch.name }} · {{ orderTypeText(order) }} · Placed {{ formatTime(order.placedAt) }}
            </p>
            <ul
              class="space-y-2 text-sm"
              aria-label="Order summary"
            >
              <li
                v-for="(line, index) in order.lines"
                :key="index"
                class="flex justify-between gap-3"
              >
                <div class="min-w-0">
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
                <span class="shrink-0 text-highlighted">{{ formatMinor(line.totalMinor) }}</span>
              </li>
            </ul>
            <div class="mt-4 flex items-baseline justify-between border-t border-default pt-3">
              <span class="font-semibold text-highlighted">Total</span>
              <span class="text-lg font-semibold text-highlighted">{{ formatMinor(order.totalMinor) }}</span>
            </div>
            <p
              v-if="savingsOf(order.lines)"
              class="mt-1 text-end text-sm text-error"
            >
              You saved {{ formatMinor(savingsOf(order.lines)) }}
            </p>

            <template
              v-if="!phone || order.status === 'completed' || order.status === 'awaiting_payment'"
              #footer
            >
              <div class="flex flex-col gap-2">
                <UButton
                  v-if="order.status === 'completed' && !cafePaused"
                  label="Order again"
                  icon="i-lucide-rotate-ccw"
                  block
                  :loading="Boolean(reordering)"
                  @click="reorder(order)"
                />
                <UButton
                  v-if="!cafePaused"
                  label="Back to the menu"
                  :to="tenantPath('/')"
                  block
                  class="max-sm:hidden"
                  :color="order.status === 'completed' ? 'neutral' : 'primary'"
                  :variant="order.status === 'completed' ? 'outline' : 'solid'"
                />
                <UButton
                  label="Your orders"
                  :to="tenantPath('/orders')"
                  block
                  class="max-sm:hidden"
                  color="neutral"
                  variant="subtle"
                />
                <UButton
                  v-if="order.status === 'awaiting_payment'"
                  label="Cancel order"
                  :color="phone ? 'neutral' : 'error'"
                  variant="ghost"
                  block
                  @click="cancelOpen = true"
                />
              </div>
            </template>
          </UCard>
        </section>

        <!-- Stays mounted after a refusal, so its words stay while the page shows the new status. -->
        <CancelOrderSheet
          v-model:open="cancelOpen"
          :order="order"
          @cancelled="onCancelled"
          @changed="query.refresh()"
        />
      </div>
    </main>
  </div>
</template>
