<script setup lang="ts">
/**
 * The order beside the menu, from `lg` (D93, D345): the lines as on Your order, the total and "Go to
 * checkout". Its height leaves room for the category bar and the cafe's row above it, so the total is on
 * screen before the page scrolls too; only the lines scroll (D124). Empty,
 * it shows the empty order's drawing. Below `lg` the floating bar opens Your order (`MenuPage`).
 */
import type { ResolvedCart } from '../utils/cart'
import { menuLineView } from '../utils/order-line'
import LineRemoved from './LineRemoved.vue'
import OrderLine from './OrderLine.vue'

const props = defineProps<{
  cart: ResolvedCart
  removedName?: string
  closed: boolean
  closedNote?: string
}>()
const emit = defineEmits<{ 'set-quantity': [key: string, quantity: number], 'edit': [key: string], 'undo': [], 'clear': [] }>()

const tenantPath = useTenantPath()
const fold = useFoldTransition()
const blocked = computed(() => props.closed || !props.cart.count || props.cart.lines.some(line => line.addOnProblem))

/** A line added below the scroll is seen arriving (D268). */
function bringIntoView(row: Element) {
  if (personActed()) row.scrollIntoView({ block: 'nearest', behavior: lessMotion() ? 'auto' : 'smooth' })
}
</script>

<template>
  <section
    aria-labelledby="order-heading"
    class="flex max-h-[calc(100dvh-var(--shop-header,3rem)-5rem)] flex-col overflow-hidden rounded-2xl bg-default shadow-sm ring ring-default"
  >
    <template v-if="cart.lines.length">
      <div class="flex items-center justify-between gap-3 px-4 pt-3.5 pb-1">
        <h2
          id="order-heading"
          class="text-lg font-semibold text-highlighted"
        >
          Your order
        </h2>
        <UButton
          label="Clear"
          color="neutral"
          variant="ghost"
          aria-label="Clear order"
          @click="emit('clear')"
        />
      </div>
      <TransitionGroup
        tag="ul"
        aria-label="Items in your order"
        class="scrollbar-hover min-h-0 flex-1 overflow-y-auto px-4"
        v-bind="fold"
        @after-enter="bringIntoView"
      >
        <OrderLine
          v-for="line in cart.lines"
          :key="line.key"
          :line="menuLineView(line)"
          small
          @set-quantity="quantity => emit('set-quantity', line.key, quantity)"
          @edit="emit('edit', line.key)"
        />
      </TransitionGroup>
      <div class="space-y-3 border-t border-default px-4 pt-3.5 pb-4">
        <LineRemoved
          :name="removedName"
          @undo="emit('undo')"
        />
        <p class="flex items-baseline justify-between text-highlighted">
          <span class="font-semibold">Total</span>
          <span class="text-2xl font-bold tabular-nums">{{ formatMinor(cart.subtotalMinor) }}</span>
        </p>
        <UButton
          label="Go to checkout"
          size="lg"
          :to="blocked ? undefined : tenantPath('/checkout')"
          block
          :disabled="blocked"
        />
        <p
          v-if="closed"
          class="text-center text-sm text-muted"
        >
          {{ closedNote ?? 'Closed now.' }}
        </p>
      </div>
    </template>
    <template v-else>
      <h2
        id="order-heading"
        class="sr-only"
      >
        Your order
      </h2>
      <EmptyScreen
        picture="bag"
        title="Your order is empty"
        text="Your next coffee is waiting."
        small
      />
      <LineRemoved
        :name="removedName"
        class="px-4 pb-4 empty:hidden"
        @undo="emit('undo')"
      />
    </template>
  </section>
</template>
