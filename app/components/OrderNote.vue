<script setup lang="ts">
/**
 * What the customer wrote for the cafe (D345): the same box at the counter, in the reports and on the
 * customer's own order. Line breaks are kept. Nothing without a note.
 *
 * @example
 * <OrderNote :note="order.note" />
 */
defineProps<{ note?: string | null }>()
</script>

<template>
  <p
    v-if="note"
    class="flex items-start gap-1.5 rounded-md bg-warning/10 px-2 py-1 text-start text-sm font-medium text-warning"
  >
    <UIcon
      name="i-lucide-message-square-text"
      class="mt-0.5 size-4 shrink-0"
    />
    <span class="min-w-0 whitespace-pre-line wrap-anywhere"><span class="sr-only">Note: </span>{{ note }}</span>
  </p>
</template>
