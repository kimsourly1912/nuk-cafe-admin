<script setup lang="ts">
/**
 * The bar on a staff page of a cafe the platform has paused (D323, `useCafePause`): what the pause
 * means here (the default slot) and, at the end, links to what still works (`actions`). The counter of
 * a branch over the cafe's plan (D328) shows it too, with its own icon.
 */
const { icon = 'i-lucide-circle-pause' } = defineProps<{ icon?: string }>()
</script>

<template>
  <div
    role="status"
    class="flex flex-col items-start gap-2 bg-warning px-4 py-2 text-sm font-medium text-inverted sm:flex-row sm:items-center sm:justify-center sm:gap-3 print:hidden"
    data-testid="cafe-paused-bar"
  >
    <span class="flex items-start gap-2">
      <UIcon
        :name="icon"
        class="mt-0.5 size-4 shrink-0"
      />
      <span><slot /></span>
    </span>
    <span
      v-if="$slots.actions"
      class="flex flex-wrap gap-2"
    >
      <slot name="actions" />
    </span>
  </div>
</template>
