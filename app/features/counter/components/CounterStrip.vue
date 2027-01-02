<script setup lang="ts">
/**
 * The waiting orders above the menu (D344), scrolling sideways: to pay first (least time left), then
 * preparing, then ready. The order being made is the first card, "New, not sent yet", and stays in
 * sight while the others scroll.
 */
import type { CounterOrder } from '#shared/contracts/orders'
import type { ResolvedCart } from '~/features/menu'
import { customerName, orderNumber, orderTypeText } from '../utils/counter'
import { columnOf, STATUS_TEXT, waitText } from '../utils/waiting'

const props = defineProps<{
  orders: CounterOrder[]
  duplicates: ReadonlySet<number>
  now: number
  isNew: (order: CounterOrder) => boolean
  selectedId: string | null
  /** The order being made, when there is one. */
  draft: ResolvedCart | null
  /** It's the one on the right. */
  making: boolean
}>()
const emit = defineEmits<{ 'open': [order: CounterOrder], 'open-draft': [] }>()

const listTransition = useListTransition()
const cards = computed(() => props.orders.map(order => ({
  order,
  column: columnOf(order)!,
  wait: waitText(order, props.now),
  selected: order.id === props.selectedId,
})))
const CARD = 'flex h-full w-36 flex-col rounded-md px-2.5 py-2 text-start text-sm/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary'
</script>

<template>
  <section
    aria-label="Waiting orders"
    class="shrink-0 border-b border-default"
  >
    <p
      v-if="!orders.length && !draft"
      class="px-4 py-3 text-sm text-muted"
    >
      <span class="font-medium text-highlighted">No orders yet.</span> New orders appear here automatically.
    </p>
    <TransitionGroup
      v-else
      tag="ul"
      class="relative flex gap-1 overflow-x-auto px-2 py-2 scrollbar-thin"
      :class="draft && 'scroll-ps-38'"
      v-bind="listTransition"
    >
      <li
        v-if="draft"
        key="draft"
        class="sticky start-0 z-1 shrink-0 bg-default"
      >
        <button
          type="button"
          :class="[CARD, making ? 'bg-primary/10' : 'hover:bg-elevated/50']"
          :aria-current="making || undefined"
          @click="emit('open-draft')"
        >
          <span class="text-base/6 font-bold text-highlighted">New</span>
          <span
            class="truncate"
            :class="making ? 'text-toned' : 'text-muted'"
          >{{ pluralize(draft.count, ['item', 'items']) }} · {{ formatMinor(draft.subtotalMinor) }}</span>
          <span class="font-medium text-primary">Not sent yet</span>
        </button>
      </li>
      <li
        v-for="{ order, column, wait, selected } in cards"
        :key="order.id"
        class="shrink-0"
      >
        <button
          type="button"
          :class="[CARD, selected ? 'bg-primary/10' : 'hover:bg-elevated/50']"
          :aria-current="selected || undefined"
          @click="emit('open', order)"
        >
          <span class="flex items-baseline justify-between gap-2">
            <span class="sr-only">Open order </span>
            <span class="text-base/6 font-bold text-highlighted tabular-nums">{{ orderNumber(order) }}</span>
            <span
              class="truncate text-xs tabular-nums"
              :class="wait.soon ? 'font-medium text-error' : selected ? 'text-toned' : 'text-muted'"
            >{{ wait.text }}</span>
          </span>
          <span
            class="truncate"
            :class="selected ? 'text-toned' : 'text-muted'"
          >{{ customerName(order.customer.name) }} · {{ orderTypeText(order) }}</span>
          <span
            v-if="duplicates.has(order.pickupNumber)"
            class="truncate text-xs font-medium text-warning"
          >Business day · {{ order.businessDate }}</span>
          <span class="flex items-center gap-1.5">
            <span
              class="font-medium"
              :class="STATUS_TEXT[column.color]"
            >{{ column.label }}</span>
            <UBadge
              v-if="isNew(order)"
              label="New"
              variant="subtle"
              size="sm"
            />
          </span>
        </button>
      </li>
    </TransitionGroup>
  </section>
</template>
