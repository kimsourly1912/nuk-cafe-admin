<script setup lang="ts">
/**
 * The waiting orders as rows (D344): a phone's first page, and Orders on a tablet. Its tabs (All, To
 * pay, Preparing, Ready) are the page's own, above it. An order arriving, moving on or leaving slides
 * in and out (D263); a search or another tab shows its rows at once.
 */
import type { CounterOrder } from '#shared/contracts/orders'
import type { ItemPhotos } from '../utils/photos'
import type { WaitingTab } from '../composables/useWaitingTabs'
import CounterWaitingRow from './CounterWaitingRow.vue'

const props = defineProps<{
  orders: CounterOrder[]
  photos: ItemPhotos
  duplicates: ReadonlySet<number>
  now: number
  isNew: (order: CounterOrder) => boolean
  isBusy: (order: CounterOrder) => boolean
  selectedId: string | null
  tab: WaitingTab
  search: string
  /** Nothing waits at all, whatever the tab and the search. */
  empty: boolean
  /** No new order can arrive (the cafe is paused, or the branch is over its plan). */
  finishing: boolean
}>()
const emit = defineEmits<{ open: [order: CounterOrder], action: [order: CounterOrder] }>()

const listTransition = useListTransition({ instantWhen: [() => props.search, () => props.tab] })
</script>

<template>
  <TransitionGroup
    tag="div"
    class="relative divide-y divide-default"
    v-bind="listTransition"
  >
    <CounterWaitingRow
      v-for="order in orders"
      :key="order.id"
      :order="order"
      :photos="photos"
      :show-business-date="duplicates.has(order.pickupNumber)"
      :now="now"
      :is-new="isNew(order)"
      :busy="isBusy(order)"
      :selected="order.id === selectedId"
      @open="emit('open', order)"
      @action="emit('action', order)"
    />
    <div
      v-if="!orders.length"
      key="empty"
      class="flex flex-col items-center gap-2 px-4 py-16 text-center"
    >
      <UIcon
        name="i-lucide-receipt"
        class="size-10 text-dimmed"
      />
      <p class="font-semibold text-highlighted">
        {{ empty ? 'No orders yet' : search.trim() ? 'No matching orders' : 'None right now' }}
      </p>
      <p
        v-if="empty && !finishing"
        class="text-sm text-muted"
      >
        New orders appear here automatically.
      </p>
    </div>
  </TransitionGroup>
</template>
