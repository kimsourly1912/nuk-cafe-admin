<script setup lang="ts">
/**
 * What an order has, with its notes and total (D102). `closable` (taking a payment on a phone, D342):
 * one line, "3 items", that opens; it says when an item has a note.
 */
import type { CounterOrder } from '#shared/contracts/orders'
import { savingsOf } from '#shared/contracts/order-values'
import { itemCount, noteCount } from '../utils/counter'

const props = defineProps<{ order: CounterOrder, closable: boolean }>()

const opened = ref(false)
watch(() => props.order.id, () => {
  opened.value = false
})
const notes = computed(() => noteCount(props.order))
</script>

<template>
  <section aria-label="Order lines">
    <UButton
      v-if="closable"
      color="neutral"
      variant="soft"
      block
      :aria-expanded="opened"
      :trailing-icon="opened ? 'i-lucide-chevron-up' : 'i-lucide-chevron-down'"
      @click="opened = !opened"
    >
      {{ itemCount(order) }}
      <UBadge
        v-if="notes"
        :label="pluralize(notes, ['note', 'notes'])"
        icon="i-lucide-message-square-text"
        color="warning"
        variant="subtle"
      />
    </UButton>
    <template v-if="!closable || opened">
      <ul class="divide-y divide-default">
        <li
          v-for="(line, index) in order.lines"
          :key="index"
          class="flex justify-between gap-3 py-2"
        >
          <div class="min-w-0">
            <p class="font-medium text-highlighted">
              {{ line.quantity }} × {{ line.itemName }}
            </p>
            <p
              v-if="line.detail"
              class="text-sm text-muted"
            >
              {{ line.detail }}
            </p>
            <OrderLinePromotion :line="line" />
            <p
              v-if="line.note"
              class="text-sm text-warning"
            >
              {{ line.note }}
            </p>
          </div>
          <span class="shrink-0 text-highlighted">{{ formatMinor(line.totalMinor) }}</span>
        </li>
      </ul>
      <div class="flex items-baseline justify-between border-t border-default pt-3">
        <span class="font-semibold text-highlighted">Total</span>
        <span class="text-xl font-semibold text-highlighted">{{ formatMinor(order.totalMinor) }}</span>
      </div>
      <p
        v-if="savingsOf(order.lines)"
        class="text-end text-sm text-muted"
      >
        Includes {{ formatMinor(savingsOf(order.lines)) }} off from promotions
      </p>
    </template>
  </section>
</template>
