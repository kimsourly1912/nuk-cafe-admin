<script setup lang="ts">
/**
 * New order (`/counter/<branchId>/new`, D340): staff make an order for a customer without a phone,
 * battery or internet. The customer menu's own categories, cards, item dialog and order rules, at the
 * same prices; nobody types a price. Beside the menu from `sm` (a tablet at the counter), or behind a
 * bottom bar on phones: the lines, pickup or a table, an optional name, and "Create order".
 *
 * Once made, it goes back to the queue with the payment open on it. The order lives with this page
 * only (`useNewOrder`): leaving with something in it asks first. Without an answer it stays on screen,
 * can't be edited, and "Try again" sends the same request.
 *
 * Browser-only (`routeRules`), so the width can choose what renders (`useLayoutContext`).
 */
import { useElementSize } from '@vueuse/core'
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { hasChoices, MenuCategoryBar, MenuItemDetail, MenuItemList, openingText, quantityOfItem, searchMenu, simpleLine, useScrollSpy } from '~/features/menu'
import { useBranchOpening } from '../composables/useBranchOpening'
import { useCounterSession } from '../composables/useCounterSession'
import { useNewOrder } from '../composables/useNewOrder'
import { newOrderBlocked } from '../utils/new-order'
import CounterHeader from './CounterHeader.vue'
import CounterNewOrderDetails from './CounterNewOrderDetails.vue'
import CounterNewOrderSubmit from './CounterNewOrderSubmit.vue'

const tenantPath = useTenantPath()
const route = useRoute()
// Fixed: another branch's address is another page (and another order).
const branchId = String(route.params.branchId ?? '')
const queuePath = tenantPath(`/counter/${branchId}`)
const { isBranchLocked } = useCounterSession()
const { paused: cafePaused } = useCafePause()
const { isCompact } = useLayoutContext()

// --- Whether an order can be made now ---
const opening = useBranchOpening(branchId)
const blocked = computed(() => newOrderBlocked({
  cafePaused: cafePaused.value,
  locked: isBranchLocked(branchId),
  openNow: opening.value?.openNow ?? null,
  opensText: opening.value ? openingText(opening.value) : undefined,
}))

const order = useNewOrder(branchId)
const { menu, tables, sections, items, lines, cart, tableId, customerName } = order
/** Nothing can be added: no order now, or this one is being sent or waits for its answer. */
const closed = computed(() => Boolean(blocked.value) || order.frozen.value)

// --- Leaving with something in the order asks first ---
const unsaved = useUnsavedChanges(computed(() => ({
  lines: lines.value.map(({ variationId, modifierIds, quantity, note }) => ({ variationId, modifierIds, quantity, note: note ?? null })),
  tableId: tableId.value,
  customerName: customerName.value.trim(),
})), { onDiscard: order.clear })

let left = false
onBeforeUnmount(() => {
  left = true
})
async function create() {
  const made = await order.submit()
  // Left meanwhile: the order is in the queue, and nothing moves under the cashier.
  if (!made || left) return
  order.clear()
  unsaved.markClean()
  await navigateTo({ path: queuePath, query: { order: made.id } }, { replace: true })
}

// --- Search and categories, as on the customer menu ---
const search = ref('')
const results = computed(() => searchMenu(sections.value, search.value))
const bar = useTemplateRef<HTMLElement>('bar')
const { height: barHeight } = useElementSize(bar, undefined, { box: 'border-box' })
const sectionIds = computed(() => (search.value ? [] : sections.value.flatMap(section => [section.id, ...section.subSections.map(sub => sub.id)])))
const { active, scrollTo } = useScrollSpy(() => sectionIds.value.map(id => `section-${id}`), () => barHeight.value + 8)
const activeId = computed(() => active.value?.replace(/^section-/, ''))
const activeMainId = computed(() => sections.value.find(section => section.id === activeId.value || section.subSections.some(sub => sub.id === activeId.value))?.id ?? sections.value[0]?.id)
const activeSubId = computed(() => (activeId.value !== activeMainId.value ? activeId.value : undefined))
/** The menu in parts with a heading each: its categories, or where the matches are. */
const groups = computed(() => search.value
  ? results.value.map(group => ({ key: group.path, id: undefined, name: group.path, items: group.items, subSections: [] }))
  : sections.value.map(section => ({ key: section.id, id: `section-${section.id}`, name: section.name, items: section.items, subSections: section.subSections })))

// --- Adding ---
const quantityOf = (item: PublicMenuItem) => hasChoices(item)
  ? quantityOfItem(lines.value, item.id)
  : simpleLine(lines.value, item.variations[0]?.id)?.quantity ?? 0
/** An item with nothing to choose: its only version, no add-ons. */
function quickAdd(item: PublicMenuItem) {
  order.add({ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity: 1, name: item.name })
}
function setSimpleQuantity(item: PublicMenuItem, quantity: number) {
  const line = simpleLine(lines.value, item.variations[0]?.id)
  if (line) order.setQuantity(line.key, quantity)
}
const detailId = ref<string>()
const detailItem = computed(() => items.value.find(item => item.id === detailId.value))
const detailOpen = ref(false)
watch(detailItem, (item) => {
  if (!item) detailOpen.value = false
})
function openItem(item: PublicMenuItem) {
  detailId.value = item.id
  detailOpen.value = true
}
function addFromDetail(line: { variationId: string, modifierIds: string[], quantity: number }) {
  if (detailItem.value) order.add({ ...line, itemId: detailItem.value.id, name: detailItem.value.name })
}

const sheetOpen = ref(false)
const hasLines = computed(() => lines.value.length > 0)
watch([isCompact, hasLines], () => {
  if (!isCompact.value || !hasLines.value) sheetOpen.value = false
})

const detailsProps = computed(() => ({
  cart: cart.value,
  tables: tables.data.value ?? null,
  tablesError: Boolean(tables.error.value),
  tableGone: order.tableGone.value,
  priceChanges: order.priceChanges.value,
  frozen: order.frozen.value,
}))
const submitProps = computed(() => ({
  totalMinor: cart.value.subtotalMinor,
  savingsMinor: cart.value.savingsMinor,
  blocked: blocked.value,
  ready: order.ready.value && !menu.pending.value,
  failure: order.failure.value,
  sending: order.sending.value,
}))

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <!-- In its own box, so it scrolls away: the page's own bar is the one that stays. -->
    <div>
      <CounterHeader :branch-id="branchId" />
    </div>

    <div
      ref="bar"
      class="sticky top-0 z-20 border-b border-default bg-default"
    >
      <div class="mx-auto w-full max-w-7xl space-y-2 px-4 py-2">
        <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
          <UButton
            :to="queuePath"
            label="Back to queue"
            icon="i-lucide-arrow-left"
            color="neutral"
            variant="link"
            class="-ms-2.5"
            :ui="{ label: 'max-sm:sr-only' }"
          />
          <h1 class="text-xl font-semibold text-highlighted">
            New order
          </h1>
          <SearchInput
            v-model="search"
            :delay="150"
            placeholder="Search the menu"
            class="w-full sm:ms-auto sm:w-72"
          />
        </div>
        <MenuCategoryBar
          v-if="sections.length && !search"
          :sections="sections"
          :active-main-id="activeMainId"
          :active-sub-id="activeSubId"
          @go="id => scrollTo(`section-${id}`)"
        />
      </div>
    </div>

    <main class="mx-auto w-full max-w-7xl flex-1 p-4 sm:grid sm:grid-cols-[minmax(0,1fr)_18rem] sm:gap-4 lg:grid-cols-[minmax(0,1fr)_24rem] lg:gap-6">
      <div class="min-w-0 space-y-6">
        <UAlert
          v-if="blocked"
          role="status"
          color="warning"
          variant="subtle"
          icon="i-lucide-clock"
          :title="blocked"
          description="New orders can't be made right now."
        />
        <ApiErrorAlert
          v-if="menu.error.value"
          :error="menu.error.value"
          :title="menu.data.value ? 'The menu may be out of date' : 'Could not load the menu'"
          @retry="menu.refresh()"
        />
        <div
          v-if="!menu.data.value && !menu.error.value"
          class="@container"
          role="status"
          aria-busy="true"
          aria-label="Loading the menu"
        >
          <div class="grid gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
            <USkeleton
              v-for="n in 6"
              :key="n"
              class="h-36"
            />
          </div>
        </div>
        <p
          v-else-if="menu.data.value && !groups.length"
          class="py-16 text-center text-muted"
          role="status"
        >
          {{ search ? `No items match "${search}".` : 'Nothing is on the menu right now.' }}
        </p>
        <section
          v-for="group in groups"
          :id="group.id"
          :key="group.key"
          :aria-label="group.name"
          tabindex="-1"
          class="space-y-3 outline-none"
        >
          <h2 class="text-lg font-semibold text-highlighted">
            {{ group.name }}
          </h2>
          <MenuItemList
            v-if="group.items.length"
            :items="group.items"
            :closed="closed"
            :quantity-of="quantityOf"
            :highlight="search || undefined"
            @open="openItem"
            @add="quickAdd"
            @set-quantity="setSimpleQuantity"
          />
          <div
            v-for="sub in group.subSections"
            :id="`section-${sub.id}`"
            :key="sub.id"
            tabindex="-1"
            class="space-y-3 outline-none"
          >
            <h3 class="font-semibold text-highlighted">
              {{ sub.name }}
            </h3>
            <MenuItemList
              :items="sub.items"
              :closed="closed"
              :quantity-of="quantityOf"
              @open="openItem"
              @add="quickAdd"
              @set-quantity="setSimpleQuantity"
            />
          </div>
        </section>
      </div>

      <aside
        v-if="!isCompact"
        aria-label="This order"
      >
        <!-- At most the screen below the page's bar: the total and the button stay, the lines scroll. -->
        <div
          class="sticky flex flex-col overflow-hidden rounded-lg border border-default bg-default"
          :style="{ top: `${barHeight + 16}px`, maxHeight: `calc(100dvh - ${barHeight + 32}px)` }"
        >
          <div class="scrollbar-hover min-h-0 flex-1 overflow-y-auto p-4">
            <CounterNewOrderDetails
              v-model:table-id="tableId"
              v-model:customer-name="customerName"
              v-bind="detailsProps"
              @set-quantity="order.setQuantity"
              @set-note="order.setNote"
              @reload-tables="tables.refresh()"
            />
          </div>
          <div class="border-t border-default p-4">
            <CounterNewOrderSubmit
              v-bind="submitProps"
              @create="create"
            />
          </div>
        </div>
      </aside>
    </main>

    <!-- Phones: what's in the order, then the whole order in a sheet -->
    <BottomActionBar
      label="This order"
      :open="isCompact && hasLines"
    >
      <p class="min-w-0 flex-1 text-sm">
        <span class="font-medium text-highlighted">{{ pluralize(cart.count, ['item', 'items']) }}</span>
        <span class="text-muted"> · {{ formatMinor(cart.subtotalMinor) }}</span>
      </p>
      <UButton
        label="View order"
        icon="i-lucide-shopping-bag"
        @click="sheetOpen = true"
      />
    </BottomActionBar>
    <AppDrawer
      v-if="isCompact"
      v-model:open="sheetOpen"
      title="This order"
      :description="pluralize(cart.count, ['item', 'items'])"
      close
      :ui="{ content: 'max-h-[85dvh]', header: 'border-b border-default pb-4', footer: 'border-t border-default pt-4' }"
    >
      <template #body>
        <CounterNewOrderDetails
          v-model:table-id="tableId"
          v-model:customer-name="customerName"
          v-bind="detailsProps"
          @set-quantity="order.setQuantity"
          @set-note="order.setNote"
          @reload-tables="tables.refresh()"
        />
      </template>
      <template #footer>
        <CounterNewOrderSubmit
          v-bind="submitProps"
          @create="create"
        />
      </template>
    </AppDrawer>

    <MenuItemDetail
      v-if="detailItem"
      v-model:open="detailOpen"
      :item="detailItem"
      :lines="lines"
      :closed="closed"
      :closed-note="blocked"
      @add="addFromDetail"
    />
  </div>
</template>
