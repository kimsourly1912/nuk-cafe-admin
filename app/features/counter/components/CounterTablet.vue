<script setup lang="ts">
/**
 * The counter from 768px, one screen (D344): a strip of the waiting orders, the menu as tiles, and on
 * the right the open order with its payment or the order being made. Tapping a tile starts an order at
 * once; until it's sent it is a card in the strip, so the cashier can take a payment and come back.
 * Where no order can be made (no `order:create`, closed, paused by the platform, locked by the plan)
 * and on Orders, the middle has the waiting orders as rows instead.
 *
 * The order being made lives with this screen only and asks before it's left (`useNewOrder`, D340). On
 * a device turned narrower than 768px meanwhile, only that order shows until it's sent or cleared.
 */
import type { TabsItem } from '@nuxt/ui'
import type { CounterOrder } from '#shared/contracts/orders'
import type { CounterBoard } from '../composables/useCounterBoard'
import type { OrderPaymentProps } from '../composables/useOrderPayment'
import type { WaitingTab } from '../composables/useWaitingTabs'
import { useDraftOrder } from '../composables/useDraftOrder'
import type { ItemPhotos } from '../utils/photos'
import CounterDraft from './CounterDraft.vue'
import CounterMenu from './CounterMenu.vue'
import CounterNotices from './CounterNotices.vue'
import CounterOrderPanel from './CounterOrderPanel.vue'
import CounterSearch from './CounterSearch.vue'
import CounterShell from './CounterShell.vue'
import CounterStrip from './CounterStrip.vue'
import CounterTabs from './CounterTabs.vue'
import CounterWaitingList from './CounterWaitingList.vue'

const props = defineProps<{
  branchId: string
  board: CounterBoard
  /** The Orders page: rows in the menu's place. */
  ordersOnly: boolean
  tabItems: (TabsItem & { value: WaitingTab })[]
  panelProps: OrderPaymentProps & { photos: ItemPhotos, showBusinessDate: boolean, timeZone: string | undefined, now: number, chosen: number }
  listProps: InstanceType<typeof CounterWaitingList>['$props']
}>()
const tab = defineModel<WaitingTab>('tab', { required: true })
const search = defineModel<string>('search', { required: true })
const unsent = defineModel<boolean>('unsent', { required: true })
const emit = defineEmits<{ cancel: [order: CounterOrder] }>()

const { queue, waiting, duplicates, now, isNew, sells, blocked, openOrder, openMade, closeOrder, act } = props.board
const { isTablet } = useLayoutContext()

// --- The order being made ---
const draft = useDraftOrder(props.branchId)
const { order, started } = draft
watch(started, (value) => {
  unsent.value = value
})
onBeforeUnmount(() => {
  unsent.value = false
})
/** The order being made is on the right, instead of a waiting one. */
const making = ref(false)
watch(() => order.cart.value.count, (count, before) => {
  if (count > before) making.value = true
})
watch(started, (value) => {
  if (!value) making.value = false
})
// The cashier chose a waiting order: the one being made stays in the strip.
watch(props.board.chosen, () => {
  making.value = false
})
async function create() {
  const made = await draft.create()
  if (made) void openMade(made)
}

const showsMenu = computed(() => !props.ordersOnly && (sells.value || started.value))
const showsDraft = computed(() => making.value || !isTablet.value)
</script>

<template>
  <CounterShell
    :branch-id="branchId"
    from-queue
    :finished-count="queue?.finishedToday"
  >
    <template
      v-if="isTablet && queue && !showsMenu"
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

    <template v-if="isTablet">
      <CounterNotices
        :branch-id="branchId"
        :board="board"
      />
      <ListSkeleton
        v-if="!queue && !board.query.error.value"
        label="Loading the queue"
        class="p-4"
      />
      <template v-else-if="queue && showsMenu">
        <h1 class="sr-only">
          Counter
        </h1>
        <CounterStrip
          :orders="waiting"
          :duplicates="duplicates"
          :now="now"
          :is-new="isNew"
          :selected-id="making ? null : panelProps.orderId"
          :draft="started ? order.cart.value : null"
          :making="making"
          @open="openOrder"
          @open-draft="making = true"
        />
        <CounterMenu
          :order="order"
          :blocked="blocked"
        />
      </template>
      <CounterWaitingList
        v-else-if="queue"
        v-bind="listProps"
        @open="openOrder"
        @action="act"
      />
    </template>
    <CounterDraft
      v-else
      :draft="draft"
      :blocked="blocked"
      @create="create"
    />

    <template #aside>
      <aside
        aria-label="Order"
        class="flex w-86 shrink-0 flex-col border-s border-default bg-default"
      >
        <CounterDraft
          v-if="showsDraft"
          :draft="draft"
          :blocked="blocked"
          @create="create"
        />
        <CounterOrderPanel
          v-bind="panelProps"
          :open="panelProps.open && !showsDraft"
          beside
          @close="closeOrder"
          @cancel="order => emit('cancel', order)"
        />
        <div
          v-if="queue && !showsDraft && !panelProps.open"
          class="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center"
        >
          <UIcon
            name="i-lucide-receipt"
            class="size-10 text-dimmed"
          />
          <p class="font-semibold text-highlighted">
            No order chosen
          </p>
          <p
            v-if="showsMenu"
            class="text-sm text-muted"
          >
            Tap an item on the menu to start an order.
          </p>
        </div>
      </aside>
    </template>
  </CounterShell>
</template>
