<script setup lang="ts">
/**
 * One past order on a phone (D339): what was in it, when, and the total; "Order again" beside a
 * completed one. The rest of the row opens the order.
 */
import type { OrderSummary } from '#shared/contracts/orders'
import { formatPickupNumber, itemNamesText, placedText, statusBadge } from '../utils/order'

defineProps<{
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
</script>

<template>
  <li class="flex items-center gap-3">
    <NuxtLink
      :to="to"
      class="min-w-0 flex-1 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      :aria-label="`Order ${formatPickupNumber(order.pickupNumber)}, ${statusBadge(order.status).label}: ${itemNamesText(order)}, ${formatMinor(order.totalMinor)}, ${placedText(order.placedAt, now)}`"
    >
      <p class="line-clamp-2 font-medium wrap-break-word text-highlighted">
        {{ itemNamesText(order) }}
      </p>
      <p class="mt-0.5 text-sm text-muted">
        {{ placedText(order.placedAt, now) }} · {{ formatMinor(order.totalMinor) }}
        <template v-if="order.status === 'cancelled'">
          · {{ statusBadge(order.status).label }}
        </template>
      </p>
    </NuxtLink>
    <UButton
      v-if="canReorder"
      label="Order again"
      color="neutral"
      variant="outline"
      size="sm"
      class="shrink-0"
      :aria-label="`Order again: ${itemNamesText(order)}`"
      :loading="reordering"
      :disabled="disabled"
      @click="emit('reorder')"
    />
  </li>
</template>
