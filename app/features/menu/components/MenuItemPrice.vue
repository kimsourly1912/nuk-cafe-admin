<script setup lang="ts">
/**
 * One unit's price in an item's detail, with its promotion (M1, D163): the price before it, the
 * offer's badge and name. Inline parts, for the line its parent lays out.
 */
import type { PublicMenuVariation } from '#shared/contracts/public-menu'

defineProps<{ minor: number, regularMinor: number | null, promotion: PublicMenuVariation['promotion'] }>()
</script>

<template>
  <span
    class="text-base font-semibold"
    :class="regularMinor === null ? 'text-highlighted' : 'text-error'"
  >{{ formatMinor(minor) }}</span>
  <template v-if="regularMinor !== null && promotion">
    <s class="text-sm text-muted"><span class="sr-only">was </span>{{ formatMinor(regularMinor) }}</s>
    <UBadge
      :label="promotion.label"
      color="error"
      variant="subtle"
      size="sm"
    />
    <span class="text-sm text-muted">{{ promotion.name }}</span>
  </template>
</template>
