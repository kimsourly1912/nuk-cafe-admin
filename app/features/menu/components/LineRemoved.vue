<script setup lang="ts">
/**
 * "Latte removed · Undo" (D341, D343, D345): a dark bar under the order's items, where the bin removes a
 * line. Not a toast, which would cover the page's main button on a phone. The place stays, so the words
 * are announced.
 */
defineProps<{ name?: string }>()
const emit = defineEmits<{ undo: [] }>()
</script>

<template>
  <div role="status">
    <div
      v-if="name"
      class="flex items-center justify-between gap-3 rounded-xl bg-inverted py-1.5 ps-3.5 pe-2 text-inverted motion-safe:animate-undo"
    >
      <span class="min-w-0 truncate">{{ name }} removed</span>
      <UButton
        label="Undo"
        variant="link"
        class="shrink-0 text-inverted underline underline-offset-4 hover:text-inverted active:text-inverted"
        @click="emit('undo')"
      />
    </div>
  </div>
</template>
