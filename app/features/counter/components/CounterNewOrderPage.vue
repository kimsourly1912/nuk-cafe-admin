<script setup lang="ts">
/**
 * New order on a phone (`/counter/<branchId>/new`, D340, D344): staff make an order for a customer
 * without a phone, battery or internet. The menu as tiles, and a bar that opens the order in a sheet
 * from the bottom. From 768px it's part of the counter's one screen, so this page goes there, unless
 * an order is already started in it (a phone turned on its side).
 *
 * Once made, it goes back to the orders with the payment open on it. Leaving with something in it asks
 * first. Without an answer it stays on screen, can't be edited, and "Try again" sends the same request.
 *
 * Browser-only (`routeRules`), so the width can choose what renders (`useLayoutContext`).
 */
import { openingText } from '~/features/menu'
import { useBranchOpening } from '../composables/useBranchOpening'
import { useCounterSession } from '../composables/useCounterSession'
import { useDraftOrder } from '../composables/useDraftOrder'
import { newOrderBlocked } from '../utils/new-order'
import CounterMenu from './CounterMenu.vue'
import CounterNewOrderDetails from './CounterNewOrderDetails.vue'
import CounterNewOrderSubmit from './CounterNewOrderSubmit.vue'
import CounterShell from './CounterShell.vue'

const tenantPath = useTenantPath()
const route = useRoute()
// Fixed: another branch's address is another page (and another order).
const branchId = String(route.params.branchId ?? '')
const queuePath = tenantPath(`/counter/${branchId}`)
const { isBranchLocked } = useCounterSession()
const { paused: cafePaused } = useCafePause()
const { isTablet } = useLayoutContext()

const opening = useBranchOpening(branchId)
const blocked = computed(() => newOrderBlocked({
  cafePaused: cafePaused.value,
  locked: isBranchLocked(branchId),
  openNow: opening.value?.openNow ?? null,
  opensText: opening.value ? openingText(opening.value) : undefined,
}))

const { order, started, create: send } = useDraftOrder(branchId)
const { menu, tables, cart, tableId, customerName } = order
const hasLines = computed(() => order.lines.value.length > 0)
watch([isTablet, started], () => {
  if (isTablet.value && !started.value) void navigateTo(queuePath, { replace: true })
}, { immediate: true })

async function create() {
  const made = await send()
  if (made) await navigateTo({ path: queuePath, query: { order: made.id } }, { replace: true })
}

const sheetOpen = ref(false)
watch(hasLines, (some) => {
  if (!some) sheetOpen.value = false
})

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <CounterShell :branch-id="branchId">
    <template #tools>
      <UButton
        :to="queuePath"
        label="Back to queue"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
      />
    </template>
    <h1 class="sr-only">
      New order
    </h1>
    <CounterMenu
      :order="order"
      :blocked="blocked"
    />

    <BottomActionBar
      label="This order"
      :open="hasLines"
    >
      <UButton
        block
        @click="sheetOpen = true"
      >
        <span class="flex-1 text-start">{{ pluralize(cart.count, ['item', 'items']) }}</span>
        <span>View order</span>
        <span class="flex-1 text-end tabular-nums">{{ formatMinor(cart.subtotalMinor) }}</span>
      </UButton>
    </BottomActionBar>
    <AppDrawer
      v-model:open="sheetOpen"
      title="This order"
      :description="pluralize(cart.count, ['item', 'items'])"
      :ui="{ content: 'max-h-[85dvh]', header: 'border-b border-default pb-4', footer: 'border-t border-default pt-4' }"
    >
      <template #body>
        <CounterNewOrderDetails
          v-model:table-id="tableId"
          v-model:customer-name="customerName"
          :cart="cart"
          :tables="tables.data.value ?? null"
          :tables-error="Boolean(tables.error.value)"
          :table-gone="order.tableGone.value"
          :price-changes="order.priceChanges.value"
          :frozen="order.frozen.value"
          @set-quantity="order.setQuantity"
          @set-note="order.setNote"
          @reload-tables="tables.refresh()"
        />
      </template>
      <template #footer>
        <CounterNewOrderSubmit
          :total-minor="cart.subtotalMinor"
          :savings-minor="cart.savingsMinor"
          :blocked="blocked"
          :ready="order.ready.value && !menu.pending.value"
          :failure="order.failure.value"
          :sending="order.sending.value"
          @create="create"
        />
      </template>
    </AppDrawer>
  </CounterShell>
</template>
