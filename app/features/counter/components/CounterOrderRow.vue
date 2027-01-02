<script setup lang="ts">
/**
 * One order in a phone's queue (D342): short, so at least four fit. The number, the total and
 * whether an item has a note, who and where, the items on one line, then how long ago and the time to
 * pay by; only the names are ever cut off. One big button, Pay, Ready or Done; the rest of the row opens the order.
 * `CounterOrderCard` is the same order on the board from `sm`.
 */
import type { CounterOrder } from '#shared/contracts/orders'
import { customerName, itemCount, itemNames, noteCount, orderNumber, orderTypeText, payBySoon, timeAgo } from '../utils/counter'

const props = defineProps<{
  order: CounterOrder
  showBusinessDate: boolean
  now: number
  isNew: boolean
  busy: boolean
}>()
const emit = defineEmits<{ open: [], action: [] }>()

const numberLabel = computed(() => orderNumber(props.order) + (props.showBusinessDate ? `, business day ${props.order.businessDate}` : ''))
const unpaid = computed(() => props.order.status === 'awaiting_payment')
/** An order staff made without a name has the walk-in account's, "Customer". */
const who = computed(() => {
  const name = customerName(props.order.customer.name)
  if (!props.order.madeAtCounter) return name
  return name === 'Customer' ? 'Counter order' : `${name} · Counter order`
})
const notes = computed(() => noteCount(props.order))
const action = computed(() => {
  switch (props.order.status) {
    case 'awaiting_payment': return { label: 'Pay', name: 'Pay, take payment', color: 'primary' as const, variant: 'solid' as const }
    case 'preparing': return { label: 'Ready', name: 'Mark ready', color: 'neutral' as const, variant: 'outline' as const }
    default: return { label: 'Done', name: 'Done, complete', color: 'success' as const, variant: 'subtle' as const }
  }
})
</script>

<template>
  <article
    class="relative flex items-center gap-3 rounded-lg bg-default p-3 ring transition-opacity dark:bg-elevated"
    :class="[isNew ? 'ring-2 ring-primary' : 'ring-default dark:ring-accented', busy && 'opacity-60']"
    :aria-label="`Order ${numberLabel}`"
    :aria-busy="busy"
  >
    <div class="min-w-0 flex-1">
      <div class="flex items-center gap-2">
        <!-- Stretched over the row (D152); the action sits above it. -->
        <button
          type="button"
          class="text-2xl/8 font-bold tabular-nums text-highlighted after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-primary"
          :aria-label="`Open order ${numberLabel}`"
          @click="emit('open')"
        >
          <span class="sr-only">Open order </span>{{ orderNumber(order) }}
        </button>
        <span class="text-base font-semibold tabular-nums text-highlighted">{{ formatMinor(order.totalMinor) }}</span>
        <UBadge
          v-if="isNew"
          label="New"
          color="primary"
          variant="subtle"
        />
        <span
          v-if="notes"
          class="ms-auto flex shrink-0 items-center gap-1 text-sm font-medium text-warning"
        >
          <UIcon
            name="i-lucide-message-square-text"
            class="size-4 shrink-0"
          />{{ pluralize(notes, ['note', 'notes']) }}
        </span>
      </div>
      <p class="flex gap-1 text-sm/6">
        <span class="truncate font-medium text-highlighted">{{ who }}</span>
        <span class="max-w-1/2 shrink-0 truncate text-muted">· {{ orderTypeText(order) }}</span>
      </p>
      <p class="truncate text-sm/6 text-default">
        <span class="font-medium text-highlighted">{{ itemCount(order) }}</span> · {{ itemNames(order) }}
      </p>
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
        <span>{{ timeAgo(order.placedAt, now) }}</span>
        <UBadge
          v-if="unpaid && payBySoon(order, now)"
          :label="`Pay by ${formatTime(order.paymentDueAt)}`"
          color="warning"
          variant="subtle"
          icon="i-lucide-clock"
        />
        <span v-else-if="unpaid">Pay by {{ formatTime(order.paymentDueAt) }}</span>
        <UBadge
          v-if="showBusinessDate"
          :label="`Business day · ${order.businessDate}`"
          color="warning"
          variant="subtle"
        />
      </div>
    </div>
    <UButton
      :label="action.label"
      :color="action.color"
      :variant="action.variant"
      :loading="busy"
      :disabled="busy"
      size="xl"
      class="relative w-22 shrink-0 justify-center serving:min-h-16"
      :aria-label="`${action.name}: order ${numberLabel}`"
      @click="emit('action')"
    />
  </article>
</template>
