<script setup lang="ts">
/**
 * The counter (`/counter/<branchId>`, D102, D344). From 768px one screen (`CounterTablet`): the waiting
 * orders, the menu and the open order with its payment; `/orders` (`orders`) has every waiting order as
 * rows in the menu's place. Below that a phone's page: the rows, as tabs with counts, and an order
 * opens over the whole screen. The queue refreshes every 10 seconds, with a chime for a new order.
 *
 * A phone never downloads the tablet's screen, and its own order panel, cancel dialog and More come
 * once the orders are on screen.
 *
 * Browser-only (`routeRules`), so the width can choose what renders (`useLayoutContext`).
 */
import type { CounterOrder } from '#shared/contracts/orders'
import { useCounterBoard } from '../composables/useCounterBoard'
import { useWaitingTabs } from '../composables/useWaitingTabs'
import CounterNotices from './CounterNotices.vue'
import CounterSearch from './CounterSearch.vue'
import CounterShell from './CounterShell.vue'
import CounterTabs from './CounterTabs.vue'
import CounterWaitingList from './CounterWaitingList.vue'

const props = defineProps<{ orders?: boolean }>()

const tenantPath = useTenantPath()
const route = useRoute()
const router = useRouter()
const branchId = computed(() => String(route.params.branchId ?? ''))
const { isTablet } = useLayoutContext()
/** The tablet holds an order that isn't sent: turning the device mustn't lose it. */
const unsent = ref(false)
const beside = computed(() => isTablet.value || unsent.value)
const board = useCounterBoard(branchId, { beside })
const { queue, waiting, duplicates, now, isNew, actions, photos, finishing, selectedId, opened, openOrder, closeOrder, act, reload } = board
const { tab, search, items: tabItems, shown } = useWaitingTabs(() => queue.value?.orders ?? [])

// Orders is a tablet's page. While nothing new can be sold, Counter shows the same rows.
watch([beside, finishing], () => {
  if (props.orders && (!beside.value || finishing.value)) void navigateTo({ path: tenantPath(`/counter/${branchId.value}`), query: route.query }, { replace: true })
}, { immediate: true })

// --- What a phone doesn't need at first ---
type TabletScreen = typeof import('./CounterTablet.vue')['default']
const tablet = shallowRef<TabletScreen>()
const tabletFailed = ref(false)
async function loadTablet() {
  tabletFailed.value = false
  try {
    tablet.value = (await import('./CounterTablet.vue')).default
  }
  catch {
    tabletFailed.value = true
  }
}
watch(beside, wide => wide && !tablet.value && void loadTablet(), { immediate: true })

const panel = shallowRef<typeof import('./CounterOrderPanel.vue')['default']>()
const withPanel = useDialogFile(() => import('./CounterOrderPanel.vue'), 'Could not open the order', { warm: () => !beside.value && queue.value !== null })
watch([opened, beside], () => {
  if (opened.value && !beside.value && !panel.value) void withPanel(file => panel.value = file, closeOrder)
}, { immediate: true })

const cancelOpen = ref(false)
const cancelTarget = ref<CounterOrder | null>(null)
const currentCancelTarget = computed(() => queue.value?.orders.find(order => order.id === cancelTarget.value?.id) ?? null)
const cancelModal = shallowRef<typeof import('./CounterCancelModal.vue')['default']>()
const withCancel = useDialogFile(() => import('./CounterCancelModal.vue'), 'Could not open Cancel order')
const askCancel = (order: CounterOrder) => void withCancel(async (file) => {
  cancelTarget.value = order
  cancelModal.value = file
  // Mounted closed first, then opened: the dialog starts its form when it opens.
  await nextTick()
  cancelOpen.value = true
})
function afterCancel() {
  if (selectedId.value === cancelTarget.value?.id) closeOrder()
}

// `?order=<id>`: Telegram's "Open order" (D113, R2). Opens it once the queue has loaded, then leaves
// the URL, so a reload doesn't open it again. An order no longer in the queue opens on Finished
// today (step 10.2), whose panel reads any of the branch's orders.
watch(() => [route.query.order, queue.value] as const, ([orderId, loaded]) => {
  if (typeof orderId !== 'string' || !orderId || !loaded) return
  const order = loaded.orders.find(o => o.id === orderId)
  if (order) {
    openOrder(order)
    const { order: _, ...rest } = route.query
    router.replace({ query: rest })
  }
  else {
    router.replace({ path: tenantPath(`/counter/${branchId.value}/finished`), query: { order: orderId } })
  }
}, { immediate: true })

const panelProps = computed(() => ({
  actions,
  order: board.selected.value,
  orderId: selectedId.value,
  open: opened.value,
  branchId: branchId.value,
  photos: photos.value,
  showBusinessDate: !!board.selected.value && duplicates.value.has(board.selected.value.pickupNumber),
  khrRate: queue.value?.khrRate ?? null,
  timeZone: queue.value?.timeZone,
  now: now.value,
  khqr: queue.value?.khqr ?? null,
  serverOffset: board.serverOffset.value,
  reloadOrder: board.reloadOrder,
  chosen: board.chosen.value,
}))
const listProps = computed(() => ({
  orders: shown.value,
  photos: photos.value,
  duplicates: duplicates.value,
  now: now.value,
  isNew,
  isBusy: actions.isBusy,
  selectedId: beside.value ? selectedId.value : null,
  tab: tab.value,
  search: search.value,
  empty: waiting.value.length === 0,
  finishing: finishing.value,
}))

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <div>
    <component
      :is="tablet"
      v-if="beside && tablet"
      v-model:tab="tab"
      v-model:search="search"
      v-model:unsent="unsent"
      :branch-id="branchId"
      :board="board"
      :orders-only="orders ?? false"
      :tab-items="tabItems"
      :panel-props="panelProps"
      :list-props="listProps"
      @cancel="askCancel"
    />
    <!-- Without the rail: it would be replaced with the screen, and close More under the finger. -->
    <ListSkeleton
      v-else-if="beside && !tabletFailed"
      label="Loading the counter"
      class="p-4"
    />
    <CounterShell
      v-else
      :branch-id="branchId"
      from-queue
      :finished-count="queue?.finishedToday"
    >
      <template
        v-if="!beside"
        #bar
      >
        <h1 class="sr-only">
          Orders
        </h1>
        <CounterSearch
          v-model="search"
          placeholder="Search orders by number or name"
        >
          <CounterTabs
            v-model="tab"
            :items="tabItems"
            label="Waiting orders"
          />
        </CounterSearch>
      </template>
      <CounterNotices
        :branch-id="branchId"
        :board="board"
      />
      <div
        v-if="beside"
        class="p-4"
      >
        <UAlert
          role="alert"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Couldn't load the counter"
          description="Check your connection and try again. If it still fails, reload the page."
          :actions="[{ label: 'Try again', color: 'neutral', variant: 'outline', onClick: loadTablet }]"
        />
      </div>
      <ListSkeleton
        v-else-if="!queue && !board.query.error.value"
        label="Loading the queue"
        class="p-4"
      />
      <CounterWaitingList
        v-else-if="queue"
        v-bind="listProps"
        @open="openOrder"
        @action="act"
      />
    </CounterShell>

    <component
      :is="panel"
      v-if="panel && !beside"
      v-bind="panelProps"
      :beside="false"
      @close="closeOrder"
      @cancel="askCancel"
    />
    <component
      :is="cancelModal"
      v-if="cancelModal"
      v-model:open="cancelOpen"
      :order="cancelTarget"
      :current-order="currentCancelTarget"
      :branch-id="branchId"
      @cancelled="afterCancel"
      @reload="reload()"
    />
  </div>
</template>
