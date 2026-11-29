<script setup lang="ts">
/**
 * What `useSlugAvailability` found for the address typed: available, taken, checking, or couldn't
 * check. Put it beside the field's own help or error, so an error on the field never hides it.
 */
import type { SlugCheck } from '~/composables/useSlugAvailability'

defineProps<{ check: SlugCheck }>()
</script>

<template>
  <div class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
    <span
      role="status"
      aria-live="polite"
      class="flex items-center gap-1"
    >
      <template v-if="check === 'available'">
        <UIcon
          name="i-lucide-circle-check"
          class="size-4 text-success"
        />
        <span class="text-success">Address available</span>
      </template>
      <template v-else-if="check === 'taken'">
        <UIcon
          name="i-lucide-circle-x"
          class="size-4 text-error"
        />
        <span class="text-error">Address taken</span>
      </template>
      <template v-else-if="check === 'checking'">
        <UIcon
          name="i-lucide-loader-circle"
          class="size-4 motion-safe:animate-spin"
        />
        <span>Checking address…</span>
      </template>
      <span v-else-if="check === 'unknown'">Could not check the address</span>
    </span>
  </div>
</template>
