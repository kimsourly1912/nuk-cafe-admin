<script setup lang="ts">
/** The stamp card's one button (D346): the card's own light color, since the card is dark in both modes. */
import type { RouteLocationRaw } from 'vue-router'

defineProps<{ label: string, to: RouteLocationRaw }>()
</script>

<template>
  <UButton
    :label="label"
    :to="to"
    block
    class="card-button mt-3 font-semibold"
  />
</template>

<style scoped>
.card-button {
  background: var(--card-stamp);
  color: var(--card);
}

.card-button:hover,
.card-button:active {
  background: white;
}

.card-button:focus-visible {
  outline-color: var(--card-text);
}
</style>
