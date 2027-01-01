<script setup lang="ts">
/**
 * Items of one section (or one search group): flat rows with a thin line between them on phones
 * (D339); cards from `sm` in a grid laid out by the column's own width (one, two or three per
 * row; D93). CSS only, so the server's page and the browser's agree (D95). On the server's page a
 * card comes to life when it's near the screen (`LazyMenuItemCard`).
 */
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { LazyMenuItemCard } from '../utils/lazy-card'

defineProps<{
  items: PublicMenuItem[]
  closed: boolean
  quantityOf: (item: PublicMenuItem) => number
  highlight?: string
  /** The items a phone's first screen can show; the photos of the others wait for theirs. Without it, none waits. */
  firstItems?: ReadonlySet<string>
}>()
const emit = defineEmits<{
  'open': [item: PublicMenuItem]
  'add': [item: PublicMenuItem]
  'set-quantity': [item: PublicMenuItem, quantity: number]
}>()
</script>

<template>
  <div class="@container">
    <div class="grid grid-cols-1 max-sm:divide-y max-sm:divide-default sm:gap-3 @xl:grid-cols-2 @4xl:grid-cols-3">
      <LazyMenuItemCard
        v-for="item in items"
        :key="item.id"
        :item="item"
        :quantity="quantityOf(item)"
        :closed="closed"
        :highlight="highlight"
        :below="firstItems && !firstItems.has(item.id)"
        @open="value => emit('open', value)"
        @add="value => emit('add', value)"
        @set-quantity="(value, quantity) => emit('set-quantity', value, quantity)"
      />
    </div>
  </div>
</template>
