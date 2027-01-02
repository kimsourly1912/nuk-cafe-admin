<script setup lang="ts">
/**
 * The order below `lg` (D93, D124): the parts of `OrderPanel` in a drawer, from the right on tablets,
 * a bottom sheet on phones; the title and the totals stay in view, only the lines scroll. Browser
 * only, and loaded apart from the menu (`MenuPage`, D313).
 */
import type { ResolvedCart } from '../utils/cart'
import LineRemoved from './LineRemoved.vue'
import OrderActions from './OrderActions.vue'
import OrderLines from './OrderLines.vue'
import OrderTotals from './OrderTotals.vue'

defineProps<{
  cart: ResolvedCart
  /** "Pickup" or "Table 12". */
  orderType: string
  closed: boolean
  closedNote?: string
  /** The line just removed, offered back (`LineRemoved`). */
  removedName?: string
}>()
const emit = defineEmits<{ 'set-quantity': [key: string, quantity: number], 'set-note': [key: string, note: string], 'clear': [], 'undo': [] }>()
const open = defineModel<boolean>('open', { required: true })

// The drawer's side: the one width choice made in script; the server's page never has it (D95, D124).
const { isCompact } = useLayoutContext()
</script>

<template>
  <AppDrawer
    v-model:open="open"
    :direction="isCompact ? 'bottom' : 'right'"
    :handle="isCompact"
    title="Your order"
    :description="pluralize(cart.count, ['item', 'items'])"
    close
    :ui="{
      content: isCompact ? 'max-h-[85dvh]' : 'w-full max-w-md',
      // Spacing and scrolling are every drawer's (app.config.ts, D166); the order adds its borders.
      header: 'border-b border-default pb-4',
      title: 'text-lg',
      footer: 'border-t border-default pt-4',
    }"
  >
    <template #actions>
      <OrderActions
        :order-type="orderType"
        :count="cart.lines.length"
        @clear="emit('clear')"
      />
    </template>
    <template #body>
      <OrderLines
        :cart="cart"
        @set-quantity="(key, quantity) => emit('set-quantity', key, quantity)"
        @set-note="(key, note) => emit('set-note', key, note)"
      />
    </template>
    <template #footer>
      <LineRemoved
        :name="removedName"
        @undo="emit('undo')"
      />
      <OrderTotals
        :subtotal-minor="cart.subtotalMinor"
        :savings-minor="cart.savingsMinor"
        :count="cart.count"
        :invalid-add-ons="cart.lines.some(line => !!line.addOnProblem)"
        :closed="closed"
        :closed-note="closedNote"
      />
    </template>
  </AppDrawer>
</template>
