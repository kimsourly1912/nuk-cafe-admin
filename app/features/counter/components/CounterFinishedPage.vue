<script setup lang="ts">
/**
 * "Finished today" (`/counter/<branchId>/finished`, step 10.2, D117, D344): today's orders that left
 * the queue, completed or cancelled, the most recently finished first, so a cashier can look one up.
 * Tabs with counts, search by number or name, and the counter's own rows with how each was paid and
 * when it finished. The order opens on the right from 768px, in a sheet from the bottom below that.
 * Read only.
 *
 * Browser-only (`routeRules`), so the width can choose what renders (`useLayoutContext`).
 */
import type { CounterOrder } from '#shared/contracts/orders'
import { useFinishedToday, useOrderHistory } from '../composables/useFinishedToday'
import { useOrderMenu } from '../composables/useOrderMenu'
import { matchesSearch, orderNumber, orderTypeText } from '../utils/counter'
import type { FinishedFilter } from '../utils/finished'
import { filterFinished, finishedAt, historyBadge, paymentNote } from '../utils/finished'
import { itemPhotos } from '../utils/photos'
import CounterHistoryPanel from './CounterHistoryPanel.vue'
import CounterOrderRow from './CounterOrderRow.vue'
import CounterSearch from './CounterSearch.vue'
import CounterShell from './CounterShell.vue'
import CounterTabs from './CounterTabs.vue'

const tenantPath = useTenantPath()
const route = useRoute()
const branchId = computed(() => String(route.params.branchId ?? ''))
const queuePath = computed(() => tenantPath(`/counter/${branchId.value}`))
const { isTablet } = useLayoutContext()

const query = useFinishedToday(branchId)
const { data: menu } = useOrderMenu(branchId)
const photos = computed(() => itemPhotos(menu.value))
const all = computed(() => query.data.value?.orders ?? [])
const search = ref('')
const filter = ref<FinishedFilter>('all')
const searched = computed(() => all.value.filter(order => matchesSearch(order, search.value)))
const shown = computed(() => filterFinished(searched.value, filter.value))
const TABS: { value: FinishedFilter, label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
]
const tabs = computed(() => TABS.map(tab => ({ ...tab, badge: { label: String(filterFinished(searched.value, tab.value).length), color: 'neutral' as const, variant: 'subtle' as const } })))
const stateColor = (order: CounterOrder) => (order.status === 'cancelled' ? 'text-muted' : 'text-success')

// --- The open order ---
const openId = ref<string | null>(null)
const history = useOrderHistory(branchId, openId)
const sheetOpen = computed({
  get: () => openId.value !== null,
  set: (value: boolean) => {
    if (!value) openId.value = null
  },
})
const historyProps = computed(() => ({
  queuePath: queuePath.value,
  photos: photos.value,
  history: history.data.value ?? null,
  loading: history.pending.value,
  error: history.error.value ?? null,
}))

// `?order=<id>`: from the queue's Open order link (Telegram, D113) when the order is absent from its snapshot.
// Opens it, then leaves the URL.
const router = useRouter()
watch(() => route.query.order, (orderId) => {
  if (typeof orderId !== 'string' || !orderId) return
  openId.value = orderId
  const { order: _, ...rest } = route.query
  router.replace({ query: rest })
}, { immediate: true })

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <CounterShell
    :branch-id="branchId"
    :finished-count="query.data.value ? all.length : undefined"
  >
    <template #bar>
      <div class="px-4 pb-1">
        <h1
          id="finished-title"
          class="text-lg font-semibold text-highlighted"
        >
          Finished today
        </h1>
        <p class="text-sm text-muted">
          The business day starts at 4:00 AM
        </p>
      </div>
      <CounterSearch
        v-model="search"
        placeholder="Search number or name"
      >
        <CounterTabs
          v-model="filter"
          :items="tabs"
          label="Show"
        />
      </CounterSearch>
    </template>

    <section aria-labelledby="finished-title">
      <div
        v-if="query.error.value"
        class="p-4"
      >
        <UAlert
          v-if="query.data.value"
          role="status"
          color="warning"
          variant="subtle"
          icon="i-lucide-wifi-off"
          title="Finished orders may be out of date"
          description="Showing the last list that loaded."
          :actions="[{ label: 'Retry', color: 'neutral', variant: 'outline', loading: query.pending.value, onClick: () => query.refresh() }]"
        />
        <ApiErrorAlert
          v-else
          :error="query.error.value"
          title="Couldn't load today's finished orders"
          @retry="query.refresh()"
        />
      </div>
      <ListSkeleton
        v-if="!query.data.value && !query.error.value"
        label="Loading finished orders…"
        class="p-4"
      />
      <div
        v-else-if="query.data.value && !shown.length"
        class="flex flex-col items-center gap-2 px-4 py-16 text-center"
      >
        <UIcon
          name="i-lucide-receipt"
          class="size-10 text-dimmed"
        />
        <p class="font-semibold text-highlighted">
          {{ all.length ? 'No matching orders' : 'No finished orders yet today' }}
        </p>
        <p
          v-if="!all.length"
          class="text-sm text-muted"
        >
          Orders appear here once they're picked up or cancelled.
        </p>
      </div>
      <ul
        v-else
        class="divide-y divide-default"
        aria-label="Finished orders"
      >
        <li
          v-for="order in shown"
          :key="order.id"
        >
          <CounterOrderRow
            :order="order"
            :photos="photos"
            :name="`Order ${orderNumber(order)}`"
            :label="`Order ${orderNumber(order)}, ${order.customer.name || orderTypeText(order)}, ${historyBadge(order).label}`"
            :selected="isTablet && order.id === openId"
            :struck="order.status === 'cancelled'"
            @open="openId = order.id"
          >
            <span
              class="font-medium"
              :class="stateColor(order)"
            >{{ historyBadge(order).label }}</span>
            <span>{{ paymentNote(order) }}</span>
            <span class="tabular-nums">{{ formatTime(finishedAt(order)) }}</span>
          </CounterOrderRow>
        </li>
      </ul>
    </section>

    <AppDrawer
      v-if="!isTablet"
      v-model:open="sheetOpen"
      title="Order"
      :ui="{ content: 'max-h-[85dvh]', header: 'sr-only', body: 'p-0' }"
    >
      <template #body>
        <CounterHistoryPanel
          v-bind="historyProps"
          @close="openId = null"
          @retry="history.refresh()"
        />
      </template>
    </AppDrawer>

    <template #aside>
      <aside
        aria-label="Order"
        class="flex w-86 shrink-0 flex-col border-s border-default bg-default"
      >
        <CounterHistoryPanel
          v-if="openId"
          v-bind="historyProps"
          @close="openId = null"
          @retry="history.refresh()"
        />
        <p
          v-else
          class="m-auto p-6 text-center text-sm text-muted"
        >
          Choose an order to see it here.
        </p>
      </aside>
    </template>
  </CounterShell>
</template>
