<script setup lang="ts">
/** One version with its switch (D105): it reads "Available" or "Sold out" as it is, and since when and by whom. */
import { rowName } from '../utils/sold-out'
import type { SoldOutRow } from '../utils/sold-out'

defineProps<{
  row: SoldOutRow
  /** Under its item's own line: only the version's name shows. */
  nested?: boolean
  pending: boolean
  disabled: boolean
}>()
const emit = defineEmits<{ toggle: [available: boolean] }>()
</script>

<template>
  <li
    class="flex items-center gap-3 px-4 py-3"
    :class="nested && 'ps-8'"
    :aria-label="rowName(row)"
  >
    <div class="min-w-0 flex-1">
      <p
        class="font-medium wrap-break-word"
        :class="row.soldOut ? 'text-muted' : 'text-highlighted'"
      >
        <template v-if="nested">
          <span class="sr-only">{{ row.itemName }} · </span>{{ row.label }}
        </template>
        <template v-else>
          {{ rowName(row) }}
        </template>
      </p>
      <p
        v-if="row.soldOut && row.since"
        class="text-sm text-muted"
      >
        Since {{ formatTime(row.since) }}{{ row.by ? ` by ${row.by}` : '' }}
      </p>
    </div>
    <USwitch
      :model-value="!row.soldOut"
      :label="row.soldOut ? 'Sold out' : 'Available'"
      :loading="pending"
      :disabled="disabled || pending"
      :aria-label="`${rowName(row)}: available`"
      :ui="{ label: ['w-20', row.soldOut && 'text-error'] }"
      class="shrink-0"
      @update:model-value="value => emit('toggle', value)"
    />
  </li>
</template>
