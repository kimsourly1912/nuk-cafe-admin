<script setup lang="ts">
/**
 * One past order (D341, D343): what was in it, its number, when, the total and the branch; "Order
 * again" beside a completed one. The rest of the row opens the order.
 */
import type { OrderSummary } from '#shared/contracts/orders'
import { formatPickupNumber, itemNamesText, placedText, statusBadge } from '../utils/order'

const props = defineProps<{
  order: OrderSummary
  to: string
  now: number
  canReorder: boolean
  /** This order is being added to the cart. */
  reordering: boolean
  /** Another one is. */
  disabled: boolean
}>()
const emit = defineEmits<{ reorder: [] }>()

const facts = computed(() => [
  ...(props.order.status === 'cancelled' ? [statusBadge(props.order.status).label] : []),
  formatPickupNumber(props.order.pickupNumber),
  placedText(props.order.placedAt, props.now),
  formatMinor(props.order.totalMinor),
  props.order.branch.name,
].join(' · '))
</script>

<template>
  <li class="flex items-center gap-3 pe-4">
    <NuxtLink
      :to="to"
      class="min-w-0 flex-1 py-3 ps-4 transition-colors hover:bg-elevated/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      :aria-label="`Order ${formatPickupNumber(order.pickupNumber)}, ${statusBadge(order.status).label}: ${itemNamesText(order)}, ${formatMinor(order.totalMinor)}, ${placedText(order.placedAt, now)}`"
    >
      <p class="line-clamp-2 font-medium wrap-break-word text-highlighted">
        {{ itemNamesText(order) }}
      </p>
      <p class="text-sm text-muted">
        {{ facts }}
      </p>
    </NuxtLink>
    <UButton
      v-if="canReorder"
      label="Order again"
      color="neutral"
      variant="outline"
      class="shrink-0"
      :aria-label="`Order again: ${itemNamesText(order)}`"
      :loading="reordering"
      :disabled="disabled"
      @click="emit('reorder')"
    />
  </li>
</template>
