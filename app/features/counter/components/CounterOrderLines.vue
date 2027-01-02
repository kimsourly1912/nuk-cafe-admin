<script setup lang="ts">
/** What an order has (D102, D344): each line with its photo, choices, promotion, note and price, then the total. */
import type { CounterOrder } from '#shared/contracts/orders'
import { savingsOf } from '#shared/contracts/order-values'
import type { ItemPhotos } from '../utils/photos'

defineProps<{
  order: CounterOrder
  photos: ItemPhotos
  /** The total in riel, when a rate is set. */
  totalKhr?: number | null
  /** Taking a payment beside the menu: a long order scrolls here, so the payment stays in place. */
  scrolls?: boolean
}>()
</script>

<template>
  <section aria-label="Order lines">
    <ul
      class="divide-y divide-default"
      :class="scrolls && 'max-h-72 overflow-y-auto'"
      :tabindex="scrolls ? 0 : undefined"
      :aria-label="scrolls ? 'Items' : undefined"
    >
      <li
        v-for="(line, index) in order.lines"
        :key="index"
        class="flex gap-3 py-2.5"
      >
        <MenuItemImage
          v-if="photos.get(line.itemId)"
          :image="photos.get(line.itemId)!.image"
          :src="photos.get(line.itemId)!.imageUrl"
          usage="card"
          class="size-11 rounded-md"
        />
        <div class="min-w-0 flex-1">
          <p class="font-medium wrap-break-word text-highlighted">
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
            class="mt-1 flex items-start gap-1.5 rounded-md bg-warning/10 px-2 py-1 text-sm font-medium wrap-break-word text-warning"
          >
            <UIcon
              name="i-lucide-message-square-text"
              class="mt-0.5 size-4 shrink-0"
            />
            <span class="min-w-0"><span class="sr-only">Note: </span>{{ line.note }}</span>
          </p>
        </div>
        <span class="shrink-0 tabular-nums text-highlighted">{{ formatMinor(line.totalMinor) }}</span>
      </li>
    </ul>
    <div class="flex items-baseline justify-between gap-3 border-t border-default pt-3">
      <span class="font-semibold text-highlighted">Total</span>
      <span class="text-end tabular-nums">
        <span
          v-if="totalKhr != null"
          class="me-2 text-sm text-muted"
        >{{ formatRiel(totalKhr) }}</span>
        <span class="text-xl font-semibold text-highlighted">{{ formatMinor(order.totalMinor) }}</span>
      </span>
    </div>
    <p
      v-if="savingsOf(order.lines)"
      class="text-end text-sm text-muted"
    >
      Includes {{ formatMinor(savingsOf(order.lines)) }} off from promotions
    </p>
  </section>
</template>
