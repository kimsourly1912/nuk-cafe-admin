<script setup lang="ts">
/**
 * `/orders`, "Your orders" (step 6.5b, D114, the owner's frame): orders in progress as cards, then
 * past ones as rows (number, when, status, total), 20 more with Load more. On phones (D341): flat
 * rows, past ones by what was in them, with Order again (`PastOrderRow`). Opened from the account
 * menu and the menu's order bar. Browser-only, like the order page; signed out, it asks to sign in.
 * A guest (D156) is told their orders are kept on this device, with Create account to keep them and
 * "Not you?" to clear the device (D317).
 */
import type { CustomerOrders, OrderSummary } from '#shared/contracts/orders'
import { accountLink, ACCOUNT_PATHS, useClearDevice, useCustomerAccount } from '~/features/account'
import { useCustomerOrders } from '../composables/useOrders'
import { useReorder } from '../composables/useReorder'
import { formatPickupNumber, itemsText, orderTypeText, placedText, statusBadge } from '../utils/order'
import OrdersHeader from './OrdersHeader.vue'
import OrdersPausedNote from './OrdersPausedNote.vue'
import PastOrderRow from './PastOrderRow.vue'
import bagPicture from '~/assets/illustrations/cafe-shopping-bag.svg?no-inline'

const phone = useCustomerPhone()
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
const empty = computed(() => Boolean(list.value && !list.value.inProgress.length && !list.value.past.items.length))

const now = Date.now()
const link = (order: OrderSummary) => tenantPath(`/orders/${encodeURIComponent(order.id)}`)

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <div class="min-h-dvh bg-muted max-sm:bg-default">
    <PhoneTopBar title="Your orders" />
    <OrdersHeader class="max-sm:hidden" />

    <main class="mx-auto max-w-2xl space-y-6 px-4 py-6 max-sm:py-4">
      <!-- Signed out, the sign-in card's title is the page's heading. -->
      <h1
        v-if="errorKind !== 'unauthorized'"
        class="text-2xl font-semibold text-highlighted max-sm:hidden"
      >
        Your orders
      </h1>
      <OrdersPausedNote :in-progress="Boolean(list?.inProgress.length)" />
      <UAlert
        v-if="guest"
        color="neutral"
        variant="subtle"
        icon="i-lucide-smartphone"
        title="Your orders are kept on this device"
        description="Create an account to see them anywhere: we ask before adding them to it."
        :actions="[
          { label: 'Create account', color: 'neutral', variant: 'outline', to: accountLink(ACCOUNT_PATHS.signUp, route.fullPath) },
          { label: 'Not you?', color: 'neutral', variant: 'link', onClick: clearDevice },
        ]"
      />

      <ApiErrorAlert
        v-if="list && query.error.value && errorKind !== 'unauthorized'"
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

      <UEmpty
        v-else-if="errorKind === 'unauthorized'"
        :as="{ title: phone ? 'h2' : 'h1' }"
        size="xl"
        icon="i-lucide-receipt"
        title="Sign in to view your orders"
        description="See your order history and track your current orders."
        :actions="[
          { label: 'Sign in', icon: 'i-lucide-log-in', size: 'md', block: true, to: accountLink(ACCOUNT_PATHS.signIn, route.fullPath) },
          ...(cafePaused || phone ? [] : [{ label: 'Back to menu', color: 'neutral' as const, variant: 'link' as const, size: 'md' as const, to: tenantPath('/') }]),
        ]"
        class="mt-6 py-10 max-sm:rounded-none max-sm:px-0 max-sm:ring-0 sm:mt-10 sm:py-12"
        :ui="{ avatar: 'size-16 text-3xl', title: 'text-xl font-semibold', body: 'w-full', actions: 'w-full flex-col items-center' }"
      />

      <ApiErrorAlert
        v-else-if="!list && query.error.value"
        :error="query.error.value"
        title="Couldn't load your orders"
        @retry="query.refresh()"
      />

      <UCard
        v-else-if="empty"
        class="max-sm:rounded-none max-sm:bg-transparent max-sm:ring-0"
        :ui="{ body: 'py-10 sm:py-12' }"
      >
        <div class="flex flex-col items-center gap-4 text-center">
          <img
            :src="bagPicture"
            class="size-35 sm:size-80"
            alt=""
          >
          <h2 class="text-3xl font-semibold text-highlighted max-sm:text-xl">
            No orders yet
          </h2>
          <p
            v-if="!cafePaused"
            class="max-w-sm text-muted"
          >
            Explore the menu and place your first order. You can track it here once it's placed.
          </p>
          <UButton
            v-if="!cafePaused"
            :to="tenantPath('/')"
            icon="i-lucide-arrow-left"
            label="Browse the menu"
          />
        </div>
      </UCard>

      <template v-else-if="list">
        <section
          v-if="list.inProgress.length"
          class="space-y-3 max-sm:space-y-0"
          aria-labelledby="in-progress"
        >
          <h2
            id="in-progress"
            class="text-sm font-semibold text-muted"
          >
            In progress
          </h2>
          <ul class="space-y-3 divide-default max-sm:space-y-0 max-sm:divide-y">
            <!-- The card's own surface is on the item, so the link's hover tints it like a Past row's. -->
            <li
              v-for="order in list.inProgress"
              :key="order.id"
              class="rounded-lg bg-default ring ring-default max-sm:rounded-none max-sm:ring-0"
            >
              <NuxtLink
                :to="link(order)"
                class="flex items-center gap-4 rounded-lg p-4 transition-colors max-sm:px-0 hover:bg-elevated/50 focus-visible:outline-2 focus-visible:outline-primary"
                :aria-label="`Order ${formatPickupNumber(order.pickupNumber)}, ${statusBadge(order.status).label}`"
              >
                <span
                  class="text-3xl font-bold tabular-nums"
                  :class="order.status === 'ready' ? 'text-success' : 'text-highlighted'"
                >{{ formatPickupNumber(order.pickupNumber) }}</span>
                <div class="min-w-0 flex-1 space-y-1">
                  <UBadge
                    v-bind="statusBadge(order.status)"
                    variant="subtle"
                  />
                  <p class="text-sm text-muted">
                    {{ itemsText(order.itemCount) }} · {{ formatMinor(order.totalMinor) }} · {{ orderTypeText(order) }}
                  </p>
                  <p class="text-sm text-muted">
                    Placed {{ placedText(order.placedAt, now) }}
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

        <section
          v-if="list.past.items.length"
          class="space-y-3 max-sm:space-y-0"
          aria-labelledby="past"
        >
          <h2
            id="past"
            class="text-sm font-semibold text-muted"
          >
            Past
          </h2>
          <ul
            v-if="phone"
            class="divide-y divide-default"
          >
            <PastOrderRow
              v-for="order in list.past.items"
              :key="order.id"
              :order="order"
              :to="link(order)"
              :now="now"
              :can-reorder="order.status === 'completed' && !cafePaused"
              :reordering="reordering === order.id"
              :disabled="Boolean(reordering)"
              @reorder="reorder(order)"
            />
          </ul>
          <UCard
            v-else
            :ui="{ body: 'p-0 sm:p-0' }"
          >
            <ul class="divide-y divide-default">
              <li
                v-for="order in list.past.items"
                :key="order.id"
              >
                <NuxtLink
                  :to="link(order)"
                  class="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-elevated/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
                  :aria-label="`Order ${formatPickupNumber(order.pickupNumber)}, ${statusBadge(order.status).label}`"
                >
                  <span class="w-12 font-semibold text-highlighted tabular-nums">{{ formatPickupNumber(order.pickupNumber) }}</span>
                  <div class="min-w-0 flex-1">
                    <p class="truncate text-sm text-highlighted">
                      {{ placedText(order.placedAt, now) }}
                    </p>
                    <p class="truncate text-sm text-muted">
                      {{ itemsText(order.itemCount) }} · {{ order.branch.name }}
                    </p>
                  </div>
                  <!-- Phones: the total above the badge; wider: side by side. -->
                  <div class="flex shrink-0 flex-col-reverse items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                    <UBadge
                      v-bind="statusBadge(order.status)"
                      variant="subtle"
                    />
                    <span class="text-sm font-medium text-highlighted sm:w-16 sm:text-right">{{ formatMinor(order.totalMinor) }}</span>
                  </div>
                </NuxtLink>
              </li>
            </ul>
          </UCard>
          <UButton
            v-if="hasMore && !query.error.value"
            label="Load more"
            color="neutral"
            variant="outline"
            block
            class="max-sm:mt-3"
            :loading="query.pending.value"
            :disabled="query.pending.value"
            @click="pages++"
          />
        </section>
      </template>
    </main>
  </div>
</template>
