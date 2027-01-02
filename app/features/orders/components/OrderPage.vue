<script setup lang="ts">
/**
 * `/orders/<id>`, the customer's order (step 6.2b, D100), tracked (step 6.5b, D114), as a voucher in
 * one centered column at every width (D343): the steps on top, the ticket (`OrderVoucher`: the number,
 * one sentence for now, the time left to pay, the order), the stamp card once it's picked up (D346), then
 * Telegram, the owner's refund if there was
 * one (D234), Order again once it's over, and a quiet Cancel order while unpaid (a confirm sheet). Ready
 * also says "Ready: 042" as the tab title and plays one sound (D345).
 *
 * Read again every 10 seconds while it's in progress and the tab is visible (D114). Browser-only
 * (`routeRules`): only its customer may read it (`GET /api/shop/orders/{id}`: anyone else's is "not
 * found", like an unknown id). While the platform has paused the cafe a note says so and the order goes
 * on; only what leads to a new order is left out (D323).
 */
import { useIntervalFn } from '@vueuse/core'
import type { Order } from '#shared/contracts/orders'
import { AccountButton, accountLink, ACCOUNT_PATHS } from '~/features/account'
import { useOrderTracking } from '../composables/useOrders'
import { useReadySound } from '../composables/useReadySound'
import { useReorder } from '../composables/useReorder'
import { formatPickupNumber, isInProgress, refundText } from '../utils/order'
import CancelOrderSheet from './CancelOrderSheet.vue'
import OrderReadyTelegram from './OrderReadyTelegram.vue'
import OrdersPausedNote from './OrdersPausedNote.vue'
import OrderStampCard from './OrderStampCard.vue'
import OrderTracker from './OrderTracker.vue'
import OrderVoucher from './OrderVoucher.vue'

const tenantPath = useTenantPath()
const { paused: cafePaused } = useCafePause()

const route = useRoute()
const id = computed(() => String(route.params.id ?? ''))
const query = useOrderTracking(id)
const order = computed(() => query.data.value ?? null)
const errorKind = computed(() => query.error.value?.kind)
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
/** Only while it can't be read again (D150, D345): why what is shown may be old. */
const staleText = computed(() => {
  const at = query.updatedAt.value
  if (!at || !query.error.value) return ''
  const minutes = Math.floor((now.value - at) / 60_000)
  const updated = minutes < 1 ? 'Updated just now' : `Updated ${minutes} min ago`
  return `Can't reach the cafe right now, trying again · ${updated}`
})
useReadySound(() => order.value?.status)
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
  <div class="min-h-dvh bg-muted">
    <CustomerHeader
      title="Your order"
      :heading="false"
      :back="{ label: 'Orders', to: tenantPath('/orders') }"
    >
      <AccountButton />
    </CustomerHeader>

    <main class="mx-auto max-w-105 space-y-4 px-4 py-5">
      <div
        v-if="query.loading.value"
        class="space-y-4"
        role="status"
        aria-busy="true"
        aria-label="Loading your order"
      >
        <USkeleton class="h-16 w-full" />
        <USkeleton class="h-96 w-full rounded-xl" />
      </div>

      <UCard v-else-if="errorKind === 'unauthorized'">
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

      <EmptyScreen
        v-else-if="!order && errorKind === 'not_found'"
        picture="ticket"
        title="We can’t find this order"
        text="It may be from another phone or account."
      >
        <UButton
          v-if="!cafePaused"
          label="See the menu"
          size="lg"
          :to="tenantPath('/')"
        />
      </EmptyScreen>

      <EmptyScreen
        v-else-if="!order && errorKind === 'network'"
        picture="off"
        title="No internet"
        text="Check your connection, then try again."
      >
        <UButton
          label="Try again"
          size="lg"
          :loading="query.pending.value"
          @click="query.refresh()"
        />
      </EmptyScreen>

      <ApiErrorAlert
        v-else-if="!order"
        :error="query.error.value"
        title="Couldn't load this order"
        retry-label="Try again"
        @retry="query.refresh()"
      />

      <template v-else>
        <OrderTracker
          v-if="order.status !== 'cancelled'"
          :order="order"
        />
        <OrderVoucher
          :order="order"
          :now="now + serverOffset"
        />
        <OrderStampCard
          v-if="order.status === 'completed'"
          :key="order.id"
          :order="order"
        />
        <OrderReadyTelegram
          v-if="order.status !== 'cancelled'"
          :order="order"
        />
        <UAlert
          v-if="refunded"
          color="neutral"
          variant="subtle"
          icon="i-lucide-undo-2"
          :title="refunded.title"
          :description="refunded.detail"
        />
        <UButton
          v-if="!isInProgress(order.status) && !cafePaused"
          label="Order again"
          icon="i-lucide-rotate-ccw"
          block
          :loading="Boolean(reordering)"
          @click="reorder(order)"
        />
        <UButton
          v-if="order.status === 'awaiting_payment'"
          label="Cancel order"
          color="neutral"
          variant="ghost"
          block
          @click="cancelOpen = true"
        />
        <!-- Stays mounted after a refusal, so its words stay while the page shows the new status. -->
        <CancelOrderSheet
          v-model:open="cancelOpen"
          :order="order"
          @cancelled="onCancelled"
          @changed="query.refresh()"
        />
      </template>

      <OrdersPausedNote :in-progress="Boolean(order && isInProgress(order.status))" />
      <p
        v-if="order && isInProgress(order.status) && staleText"
        class="text-center text-xs text-muted"
        aria-live="polite"
      >
        {{ staleText }}
      </p>
    </main>
  </div>
</template>
