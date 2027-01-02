<script setup lang="ts">
/**
 * `/orders` (step 6.5b, D114, D345): orders in progress as cards, then the earlier ones by what was in
 * them, with Order again (`PastOrderRow`), 20 more with Load more. Opened from the bottom bar, the
 * account menu and the menu's order bar. Browser-only, like the order page. A guest (D156) reads that
 * these are this device's orders, with "Not you?" to clear it (D317); someone signed out without any
 * is offered Sign in under the empty screen. The cafe's stamp card is on top, under an order in progress
 * (`OrdersStampCard`, D346); it never holds up or hides the orders.
 */
import type { CustomerOrders, OrderSummary } from '#shared/contracts/orders'
import { AccountButton, accountLink, ACCOUNT_PATHS, useClearDevice, useCustomerAccount } from '~/features/account'
import { useCustomerOrders } from '../composables/useOrders'
import { useReorder } from '../composables/useReorder'
import { formatPickupNumber, itemNamesText, placedText, statusBadge } from '../utils/order'
import OrdersPausedNote from './OrdersPausedNote.vue'
import OrdersStampCard from './OrdersStampCard.vue'
import PastOrderRow from './PastOrderRow.vue'

const { reorder, reordering } = useReorder()
const tenantPath = useTenantPath()
// No way to the menu while the platform has paused the cafe (D323).
const { paused: cafePaused } = useCafePause()

const route = useRoute()
const { guest } = useCustomerAccount()
const clearDevice = useClearDevice()
const pages = ref(1)
const query = useCustomerOrders({ pages, poll: true })
// Keep the previous window while a larger one loads or needs a retry.
const list = ref<CustomerOrders | null>(null)
watch(useSessionIdentity().generation, () => {
  list.value = null
  pages.value = 1
}, { flush: 'sync' })
watch(() => query.data.value, (data) => {
  if (data) list.value = data
}, { immediate: true })
const errorKind = computed(() => query.error.value?.kind)
const hasMore = computed(() => Boolean(list.value && list.value.past.items.length < list.value.past.total))
const signedOut = computed(() => errorKind.value === 'unauthorized')
const empty = computed(() => signedOut.value || Boolean(list.value && !list.value.inProgress.length && !list.value.past.items.length))

const now = Date.now()
const link = (order: OrderSummary) => tenantPath(`/orders/${encodeURIComponent(order.id)}`)

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <div class="min-h-dvh bg-muted">
    <CustomerHeader
      title="Orders"
      :back="cafePaused ? undefined : { label: 'Back to the menu', to: tenantPath('/') }"
    >
      <AccountButton />
    </CustomerHeader>

    <main class="mx-auto max-w-140 space-y-3.5 px-4 py-4">
      <OrdersPausedNote :in-progress="Boolean(list?.inProgress.length)" />
      <ApiErrorAlert
        v-if="list && query.error.value && !signedOut"
        :error="query.error.value"
        title="Couldn't update your orders"
        @retry="query.refresh()"
      />

      <div
        v-if="!list && query.loading.value"
        class="space-y-3"
        role="status"
        aria-busy="true"
        aria-label="Loading your orders"
      >
        <USkeleton class="h-24 w-full" />
        <USkeleton class="h-14 w-full" />
        <USkeleton class="h-14 w-full" />
      </div>

      <template v-else-if="empty">
        <OrdersStampCard />
        <EmptyScreen
          picture="ticket"
          title="No orders yet"
          text="Your orders will show here."
        >
          <UButton
            v-if="!cafePaused"
            label="See the menu"
            size="lg"
            :to="tenantPath('/')"
          />
        </EmptyScreen>
      </template>

      <EmptyScreen
        v-else-if="!list && errorKind === 'network'"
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
        v-else-if="!list && query.error.value"
        :error="query.error.value"
        title="Couldn't load your orders"
        @retry="query.refresh()"
      />

      <template v-else-if="list">
        <section
          v-if="list.inProgress.length"
          class="space-y-3"
          aria-labelledby="in-progress"
        >
          <h2
            id="in-progress"
            class="sr-only"
          >
            In progress
          </h2>
          <ul class="space-y-3.5">
            <!-- The card's own surface is on the item, so the link's hover tints it like an earlier row's. -->
            <li
              v-for="order in list.inProgress"
              :key="order.id"
              class="rounded-2xl bg-default shadow-sm ring ring-default"
            >
              <NuxtLink
                :to="link(order)"
                class="flex items-center gap-3.5 rounded-2xl px-4 py-3.5 transition-colors hover:bg-elevated/50 focus-visible:outline-2 focus-visible:outline-primary"
                :aria-label="`Order ${formatPickupNumber(order.pickupNumber)}, ${statusBadge(order.status).label}`"
              >
                <span
                  class="text-3xl font-bold tabular-nums"
                  :class="order.status === 'ready' ? 'text-success' : 'text-highlighted'"
                >{{ formatPickupNumber(order.pickupNumber) }}</span>
                <div class="min-w-0 flex-1 space-y-0.5">
                  <UBadge
                    :label="statusBadge(order.status).label"
                    :color="statusBadge(order.status).color"
                    variant="soft"
                  />
                  <p class="line-clamp-2 font-semibold wrap-break-word text-highlighted">
                    {{ itemNamesText(order) }}
                  </p>
                  <p class="text-sm text-muted">
                    {{ placedText(order.placedAt, now).replace(/^Today /, '') }} · {{ formatMinor(order.totalMinor) }}
                  </p>
                </div>
                <UIcon
                  name="i-lucide-chevron-right"
                  class="size-5 shrink-0 text-muted"
                />
              </NuxtLink>
            </li>
          </ul>
        </section>

        <OrdersStampCard />

        <section
          v-if="list.past.items.length"
          class="space-y-3"
          aria-labelledby="past"
        >
          <h2
            id="past"
            class="pt-1 text-lg font-semibold text-highlighted"
          >
            Earlier
          </h2>
          <UCard :ui="{ body: 'p-0 sm:p-0' }">
            <ul class="divide-y divide-default">
              <PastOrderRow
                v-for="order in list.past.items"
                :key="order.id"
                :order="order"
                :to="link(order)"
                :now="now"
                :can-reorder="!cafePaused"
                :reordering="reordering === order.id"
                :disabled="Boolean(reordering)"
                @reorder="reorder(order)"
              />
            </ul>
          </UCard>
          <UButton
            v-if="hasMore && !query.error.value"
            label="Load more"
            color="neutral"
            variant="outline"
            block
            :loading="query.pending.value"
            :disabled="query.pending.value"
            @click="pages++"
          />
        </section>
      </template>

      <p
        v-if="guest"
        class="text-center text-sm text-muted"
      >
        Orders on this device.
        <ULink
          as="button"
          type="button"
          class="font-medium text-primary underline underline-offset-4"
          @click="clearDevice()"
        >
          Not you?
        </ULink>
      </p>
      <p
        v-else-if="signedOut"
        class="text-center text-sm text-muted"
      >
        Have an account?
        <ULink
          :to="accountLink(ACCOUNT_PATHS.signIn, route.fullPath)"
          class="font-medium text-primary underline underline-offset-4"
        >
          Sign in
        </ULink>
      </p>
    </main>
  </div>
</template>
