<script setup lang="ts">
/** The card every error page sits in, with the theme toggle in its corner. */
defineProps<{ wide?: boolean }>()
</script>

<template>
  <UCard
    class="relative w-full phone:bg-transparent phone:ring-0"
    :class="wide ? 'max-w-5xl' : 'max-w-lg'"
    :ui="{ body: 'py-10 sm:py-12 phone:px-0' }"
  >
    <UColorModeButton class="absolute top-3 right-3" />
    <slot />
  </UCard>
</template>
