<script setup lang="ts">
/**
 * "Removed Latte · Undo" on Your order, where "−" at 1 removes a line (D341, D343). Beside the page's
 * main button instead of a toast, which would cover that button on a phone. The place stays, so the
 * words are announced.
 */
defineProps<{ name?: string }>()
const emit = defineEmits<{ undo: [] }>()
</script>

<template>
  <div
    role="status"
    class="w-full"
  >
    <div
      v-if="name"
      class="flex items-center justify-between gap-3 rounded-lg bg-elevated ps-3 motion-safe:animate-fade-in"
    >
      <span class="min-w-0 truncate text-sm text-default">Removed {{ name }}</span>
      <UButton
        label="Undo"
        variant="ghost"
        class="shrink-0"
        @click="emit('undo')"
      />
    </div>
  </div>
</template>
