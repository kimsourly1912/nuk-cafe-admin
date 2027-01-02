<script setup lang="ts">
/** The tables to print as buttons, by area (D347): in the page's column, and in its sheet on a phone. */
import type { DiningTable } from '#shared/contracts/branches'
import { groupByArea } from '../utils/print-tables'

const props = defineProps<{ tables: DiningTable[], leftOut: ReadonlySet<string> }>()
const emit = defineEmits<{ choose: [ids: string[], on: boolean] }>()

const areas = computed(() => groupByArea(props.tables).map(area => ({
  ...area,
  allChosen: area.tables.every(table => !props.leftOut.has(table.id)),
  // Long names get wider buttons; what still doesn't fit wraps.
  hasLongNames: area.tables.some(table => [...table.label].length > 8),
})))
</script>

<template>
  <div class="space-y-4">
    <div
      v-for="area in areas"
      :key="area.key"
      role="group"
      :aria-label="area.title ?? 'Tables'"
      class="space-y-2"
    >
      <div
        v-if="area.title"
        class="flex items-baseline justify-between gap-3"
      >
        <h3 class="min-w-0 text-sm font-semibold text-highlighted wrap-break-word">
          {{ area.title }}
        </h3>
        <UButton
          :label="area.allChosen ? 'Clear' : 'Select all'"
          :aria-label="area.allChosen ? `Clear ${area.title}` : `Select all in ${area.title}`"
          variant="link"
          class="shrink-0 p-0"
          @click="emit('choose', area.tables.map(table => table.id), !area.allChosen)"
        />
      </div>
      <div
        class="grid gap-2"
        :class="area.hasLongNames ? 'grid-cols-2' : 'grid-cols-4'"
      >
        <UButton
          v-for="table in area.tables"
          :key="table.id"
          :label="table.label"
          :color="leftOut.has(table.id) ? 'neutral' : 'primary'"
          :variant="leftOut.has(table.id) ? 'outline' : 'subtle'"
          :aria-pressed="!leftOut.has(table.id)"
          class="justify-center px-1.5"
          :ui="{ label: 'whitespace-normal wrap-anywhere' }"
          @click="emit('choose', [table.id], leftOut.has(table.id))"
        />
      </div>
    </div>
  </div>
</template>
