<script setup lang="ts">
/**
 * What is in the order being made (D340): prices that changed meanwhile, the lines (the customer
 * order's own), pickup or a table, and the customer's name if they give one. Beside the menu on a
 * tablet, in the sheet's body on a phone. Disabled as a whole while the order is being sent or
 * waits for its answer.
 */
import type { OrderTable } from '#shared/contracts/branches'
import { GUEST_NAME_MAX } from '#shared/contracts/order-values'
import type { ResolvedCart } from '~/features/menu'
import { OrderLines } from '~/features/menu'
import type { PriceChange } from '../utils/new-order'

const props = defineProps<{
  cart: ResolvedCart
  /** The branch's active tables; `null` until loaded. */
  tables: OrderTable[] | null
  tablesError: boolean
  /** The chosen table isn't active any more. */
  tableGone: boolean
  priceChanges: PriceChange[]
  frozen: boolean
}>()
const emit = defineEmits<{
  'set-quantity': [key: string, quantity: number]
  'set-note': [key: string, note: string]
  'reload-tables': []
}>()
const tableId = defineModel<string | null>('tableId', { required: true })
const customerName = defineModel<string>('customerName', { required: true })

const PICKUP = 'pickup'
const tableItems = computed(() => [
  { label: 'Pickup', value: PICKUP },
  ...(props.tables ?? []).map(table => ({ label: table.area ? `${table.label} · ${table.area}` : table.label, value: table.id })),
])
const where = computed({
  get: () => tableId.value ?? PICKUP,
  set: (value) => {
    tableId.value = value === PICKUP ? null : value
  },
})
</script>

<template>
  <!-- A fieldset turns every control in it off together. -->
  <fieldset
    :disabled="frozen"
    class="min-w-0 space-y-4"
  >
    <legend class="sr-only">
      This order
    </legend>
    <div
      v-if="priceChanges.length"
      role="status"
    >
      <UAlert
        color="warning"
        variant="subtle"
        icon="i-lucide-circle-alert"
        title="Prices changed"
      >
        <template #description>
          <ul>
            <li
              v-for="change in priceChanges"
              :key="change.key"
            >
              {{ change.name }}:
              <s><span class="sr-only">was </span>{{ formatMinor(change.beforeMinor) }}</s>
              <span class="ms-1 font-medium">{{ formatMinor(change.nowMinor) }}</span>
            </li>
          </ul>
        </template>
      </UAlert>
    </div>

    <OrderLines
      :cart="cart"
      plain
      empty-title="Nothing in this order yet"
      @set-quantity="(key, quantity) => emit('set-quantity', key, quantity)"
      @set-note="(key, note) => emit('set-note', key, note)"
    />

    <UFormField
      label="Pickup or table"
      name="table"
      :error="tableGone ? 'This table can\'t be used any more. Choose another table or pickup.' : undefined"
    >
      <RecordSelect
        v-model="where"
        :items="tableItems"
        noun="tables"
        :pinned="[PICKUP]"
        :loading="!tables && !tablesError"
        placeholder="Choose a table or pickup"
        aria-label="Pickup or table"
        class="w-full"
      />
      <template
        v-if="tablesError && !tables"
        #help
      >
        Couldn't load the tables.
        <UButton
          label="Try again"
          variant="link"
          size="sm"
          class="p-0"
          @click="emit('reload-tables')"
        />
      </template>
    </UFormField>

    <UFormField
      label="Customer's name"
      name="customerName"
      hint="Optional"
    >
      <UInput
        v-model="customerName"
        :maxlength="GUEST_NAME_MAX"
        autocomplete="off"
        class="w-full"
      />
    </UFormField>
  </fieldset>
</template>
