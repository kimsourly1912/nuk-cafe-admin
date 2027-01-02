<script setup lang="ts">
/** The top of an open order (D344): number, name (if there is one) and place on the left, its state and time on the right. */
import type { CounterOrder } from '#shared/contracts/orders'
import { orderNumber, orderTypeText } from '../utils/counter'
import { columnOf, STATUS_TEXT, waitText } from '../utils/waiting'

const props = defineProps<{ order: CounterOrder, now: number, showBusinessDate: boolean, tag: 'h2' | 'p' }>()
const column = computed(() => columnOf(props.order))
const wait = computed(() => waitText(props.order, props.now))
</script>

<template>
  <div class="flex min-w-0 flex-1 items-start justify-between gap-3">
    <div class="min-w-0">
      <component
        :is="tag"
        class="text-lg font-bold text-highlighted tabular-nums"
      >
        Order {{ orderNumber(order) }}
      </component>
      <p class="text-sm wrap-break-word text-muted">
        <template v-if="order.customer.name">
          <span class="font-medium text-default">{{ order.customer.name }}</span> ·
        </template>
        {{ orderTypeText(order) }}<template v-if="order.madeAtCounter">
          · Counter order
        </template>
        <template v-if="showBusinessDate">
          · <span class="font-medium text-warning">Business day · {{ order.businessDate }}</span>
        </template>
      </p>
    </div>
    <p
      v-if="column"
      class="shrink-0 text-end text-sm"
    >
      <span
        class="block font-semibold"
        :class="STATUS_TEXT[column.color]"
      >{{ column.label }}</span>
      <span :class="wait.soon ? 'font-medium text-error' : 'text-muted'">{{ wait.text }}</span>
    </p>
  </div>
</template>
