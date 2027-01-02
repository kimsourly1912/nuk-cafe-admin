<script setup lang="ts">
/** The order being made, on the tablet's right side (D344): its lines, where it goes, and "Create order" fixed below. */
import type { DraftOrder } from '../composables/useDraftOrder'
import CounterNewOrderDetails from './CounterNewOrderDetails.vue'
import CounterNewOrderSubmit from './CounterNewOrderSubmit.vue'

const props = defineProps<{ draft: DraftOrder, blocked?: string }>()
const emit = defineEmits<{ create: [] }>()
const { order, clear } = props.draft
const { cart, tables, tableId, customerName, menu, frozen, sending, failure, ready } = order

const confirm = useConfirm()
async function askClear() {
  if (await confirm({ title: 'Clear this order?', description: 'Everything in it is removed.', confirmLabel: 'Clear order', danger: true })) clear()
}
</script>

<template>
  <section
    aria-label="This order"
    class="flex min-h-0 flex-1 flex-col"
  >
    <header class="flex shrink-0 items-start justify-between gap-3 border-b border-default px-4 py-3">
      <div>
        <h2 class="text-lg font-bold text-highlighted">
          New order
        </h2>
        <p class="text-sm text-muted">
          Not sent yet
        </p>
      </div>
      <!-- Without an answer it may be made already: only trying again settles that. -->
      <UButton
        label="Clear"
        aria-label="Clear order"
        color="neutral"
        variant="ghost"
        :disabled="frozen"
        @click="askClear"
      />
    </header>
    <div class="min-h-0 flex-1 overflow-y-auto px-4 py-3 scrollbar-thin">
      <CounterNewOrderDetails
        v-model:table-id="tableId"
        v-model:customer-name="customerName"
        :cart="cart"
        :tables="tables.data.value ?? null"
        :tables-error="Boolean(tables.error.value)"
        :table-gone="order.tableGone.value"
        :price-changes="order.priceChanges.value"
        :frozen="frozen"
        @set-quantity="order.setQuantity"
        @set-note="order.setNote"
        @reload-tables="tables.refresh()"
      />
    </div>
    <div class="shrink-0 border-t border-default p-4">
      <CounterNewOrderSubmit
        :total-minor="cart.subtotalMinor"
        :savings-minor="cart.savingsMinor"
        :blocked="blocked"
        :ready="ready && !menu.pending.value"
        :failure="failure"
        :sending="sending"
        @create="emit('create')"
      />
    </div>
  </section>
</template>
