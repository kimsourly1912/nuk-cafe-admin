<script setup lang="ts">
/** One main link of the counter (D344), an icon over its word; a button while it's off, or for More. */
import { NuxtLink } from '#components'
import type { CounterLink } from '../utils/links'

const { link, active } = defineProps<{ link: Omit<CounterLink, 'to'> & { to?: string }, active: boolean }>()
</script>

<template>
  <component
    :is="link.to && !link.disabled ? NuxtLink : 'button'"
    v-bind="link.to && !link.disabled ? { to: link.to } : { type: 'button', disabled: link.disabled }"
    :aria-label="link.name"
    :aria-current="link.to && active ? 'page' : undefined"
    :aria-describedby="link.reasonId"
    class="relative flex h-14 min-w-0 flex-col items-center justify-center gap-1 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50"
    :class="active ? 'text-primary' : 'text-muted'"
  >
    <UIcon
      :name="link.icon"
      class="size-5.5"
    />
    {{ link.label }}
    <UBadge
      v-if="link.badge"
      :label="String(link.badge)"
      color="warning"
      variant="solid"
      size="sm"
      class="absolute start-1/2 top-0.5 ms-1.5 rounded-full tabular-nums"
    />
    <span
      v-if="link.badge"
      class="sr-only"
    >to pay</span>
  </component>
</template>
