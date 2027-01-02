<script setup lang="ts">
/**
 * One order as a row (D344), the same in the waiting orders and in Finished today: the first item's
 * photo with the number of items, the number, the name (without one, the place) and the total, then
 * the items on one line and the customer's note, whole: it must be read before "Mark ready" (D345). The page adds the last line (`default`: status, time) and its button (`action`). The whole
 * row opens the order; only names are ever cut off.
 */
import type { CounterOrder } from '#shared/contracts/orders'
import type { ItemPhotos } from '../utils/photos'
import { itemNames, noteCount, orderNumber, orderTypeText } from '../utils/counter'
import CounterPhoto from './CounterPhoto.vue'

const props = defineProps<{
  order: CounterOrder
  photos: ItemPhotos
  /** What opening it is called: "Open order 042". */
  label: string
  /** The row's own name. */
  name: string
  showBusinessDate?: boolean
  selected?: boolean
  busy?: boolean
  /** Cancelled: the total is struck through. */
  struck?: boolean
}>()
const emit = defineEmits<{ open: [] }>()

const count = computed(() => props.order.lines.reduce((sum, line) => sum + line.quantity, 0))
const photo = computed(() => props.photos.get(props.order.lines[0]?.itemId ?? ''))
const notes = computed(() => noteCount(props.order))
const place = computed(() => orderTypeText(props.order))
const details = computed(() => [
  props.order.madeAtCounter && 'Counter order',
  props.order.customer.name && place.value,
  itemNames(props.order),
].filter(Boolean).join(' · '))
</script>

<template>
  <article
    class="relative flex items-center gap-3 px-4 py-3 transition-opacity"
    :class="[selected ? 'bg-primary/10' : 'hover:bg-elevated/50', busy && 'opacity-60']"
    :aria-label="name"
    :aria-busy="busy"
  >
    <CounterPhoto
      :photo="photo"
      :count="count"
      :muted="struck"
    />
    <div class="min-w-0 flex-1">
      <div class="flex items-baseline gap-2">
        <!-- Stretched over the row (D152); the action sits above it. -->
        <button
          type="button"
          class="text-lg font-bold text-highlighted tabular-nums after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary"
          :aria-label="label"
          :aria-current="selected || undefined"
          @click="emit('open')"
        >
          {{ orderNumber(order) }}
        </button>
        <span class="min-w-0 flex-1 truncate text-sm/6 font-medium text-highlighted">{{ order.customer.name || place }}</span>
        <component
          :is="struck ? 's' : 'span'"
          class="shrink-0 font-semibold tabular-nums"
          :class="!struck ? 'text-highlighted' : selected ? 'text-toned' : 'text-muted'"
        >
          {{ formatMinor(order.totalMinor) }}
        </component>
      </div>
      <!-- text-toned on the tint: muted text is too faint there. -->
      <p
        class="truncate text-sm/6"
        :class="selected ? 'text-toned' : 'text-muted'"
      >
        {{ details }}
      </p>
      <OrderNote
        :note="order.note"
        class="my-1"
      />
      <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <p
          class="flex flex-wrap items-center gap-x-2 text-sm/6"
          :class="selected ? 'text-toned' : 'text-muted'"
        >
          <slot />
          <span
            v-if="notes"
            class="flex items-center gap-1 font-medium text-warning"
          >
            <UIcon
              name="i-lucide-message-square-text"
              class="size-4 shrink-0"
            />{{ pluralize(notes, ['note', 'notes']) }}
          </span>
          <span
            v-if="showBusinessDate"
            class="font-medium text-warning"
          >Business day · {{ order.businessDate }}</span>
        </p>
        <slot name="action" />
      </div>
    </div>
  </article>
</template>
