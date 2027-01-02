<script setup lang="ts">
/** A waiting order's row (D344): its state in words, the time, "New", and its one next step. */
import type { CounterOrder } from '#shared/contracts/orders'
import type { ItemPhotos } from '../utils/photos'
import { orderNumber } from '../utils/counter'
import { columnOf, STATUS_TEXT, waitText } from '../utils/waiting'
import CounterOrderRow from './CounterOrderRow.vue'

const props = defineProps<{
  order: CounterOrder
  photos: ItemPhotos
  showBusinessDate: boolean
  now: number
  isNew: boolean
  busy: boolean
  selected: boolean
}>()
const emit = defineEmits<{ open: [], action: [] }>()

const numberLabel = computed(() => orderNumber(props.order) + (props.showBusinessDate ? `, business day ${props.order.businessDate}` : ''))
const column = computed(() => columnOf(props.order))
const wait = computed(() => waitText(props.order, props.now))
const action = computed(() => {
  switch (props.order.status) {
    case 'awaiting_payment': return { label: 'Take payment', color: 'primary' as const, variant: 'subtle' as const }
    case 'preparing': return { label: 'Mark ready', color: 'neutral' as const, variant: 'outline' as const }
    default: return { label: 'Complete', color: 'success' as const, variant: 'subtle' as const }
  }
})
</script>

<template>
  <CounterOrderRow
    :order="order"
    :photos="photos"
    :name="`Order ${numberLabel}`"
    :label="`Open order ${numberLabel}`"
    :show-business-date="showBusinessDate"
    :selected="selected"
    :busy="busy"
    @open="emit('open')"
  >
    <span
      v-if="column"
      class="font-medium"
      :class="STATUS_TEXT[column.color]"
    >{{ column.label }}</span>
    <span :class="wait.soon && 'font-medium text-error'">{{ wait.text }}</span>
    <UBadge
      v-if="isNew"
      label="New"
      color="primary"
      variant="subtle"
    />
    <template #action>
      <UButton
        :label="action.label"
        :color="action.color"
        :variant="action.variant"
        :loading="busy"
        :disabled="busy"
        class="relative ms-auto"
        :aria-label="`${action.label}: order ${numberLabel}`"
        @click="emit('action')"
      />
    </template>
  </CounterOrderRow>
</template>
