<script setup lang="ts">
/**
 * "Your last order" above the menu (D343): what the customer's last finished order here held, and
 * Order again. Nothing while an order is in progress (`ActiveOrdersBar` is there instead) or while
 * the platform has paused the cafe; the menu leaves it out while the branch takes no orders.
 *
 * It reads the same list as `ActiveOrdersBar`, so it makes no request of its own. Mount it only for
 * a signed-in customer or a guest.
 */
import { useCustomerOrders } from '../composables/useOrders'
import { useReorder } from '../composables/useReorder'
import { itemNamesText } from '../utils/order'

const query = useCustomerOrders()
const { paused } = useCafePause()
const { reorder, reordering } = useReorder()
const last = computed(() => (paused.value || query.data.value?.inProgress.length
  ? undefined
  : query.data.value?.past.items.find(order => order.status === 'completed')))
</script>

<template>
  <section
    v-if="last"
    aria-labelledby="last-order"
    class="flex items-center gap-3 rounded-xl bg-default py-2.5 ps-3.5 pe-2.5 ring ring-default"
  >
    <div class="min-w-0 flex-1">
      <h2
        id="last-order"
        class="text-xs text-muted"
      >
        Your last order
      </h2>
      <p class="truncate text-sm font-medium text-highlighted">
        {{ itemNamesText(last) }}
      </p>
    </div>
    <UButton
      label="Order again"
      color="neutral"
      variant="soft"
      class="shrink-0"
      :loading="reordering === last.id"
      @click="reorder(last)"
    />
  </section>
</template>
