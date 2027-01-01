<script setup lang="ts">
/**
 * "Removed Latte · Undo" on a phone, where "−" at 1 removes a line (D339). Beside the order's main
 * button instead of a toast: a toast is out of a screen reader's and the keyboard's reach while the
 * order's sheet is open, and would cover that button. The place stays, so the words are announced.
 */
defineProps<{ name?: string }>()
const emit = defineEmits<{ undo: [] }>()
</script>

<template>
  <div
    role="status"
    class="w-full sm:hidden"
  >
    <div
      v-if="name"
      class="mb-3 flex items-center justify-between gap-3 rounded-xl bg-elevated ps-4 motion-safe:animate-fade-in"
    >
      <span class="min-w-0 truncate text-sm text-default">Removed {{ name }}</span>
      <UButton
        label="Undo"
        variant="ghost"
        size="sm"
        class="shrink-0"
        @click="emit('undo')"
      />
    </div>
  </div>
</template>
