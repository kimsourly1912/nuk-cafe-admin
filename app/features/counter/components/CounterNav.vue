<script setup lang="ts">
/**
 * The counter's links on a phone (D342): a bar at the bottom with words. The customer's bar
 * (`CustomerNav`, D341) is the same kind: `BottomActionBar` with `nav`, its room made by CSS. Hidden
 * (`open`) while a payment or a cancellation is open; the page keeps its room, so nothing jumps.
 */
import { NuxtLink } from '#components'
import type { CounterLink } from '../utils/links'

defineProps<{ links: CounterLink[], moreName: string, moreOpen: boolean, open: boolean }>()
const emit = defineEmits<{ more: [] }>()

useHead({ htmlAttrs: { 'data-bottom-nav': '' } })
const route = useRoute()

const ITEM = 'relative flex h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:cursor-not-allowed disabled:opacity-50'
</script>

<template>
  <BottomActionBar
    nav
    label="Counter"
    :open="open"
  >
    <component
      :is="link.disabled ? 'button' : NuxtLink"
      v-for="link in links"
      :key="link.label"
      v-bind="link.disabled ? { type: 'button', disabled: true } : { to: link.to }"
      :aria-label="link.name"
      :aria-current="route.path === link.to ? 'page' : undefined"
      :aria-describedby="link.reasonId"
      :class="[ITEM, route.path === link.to ? 'text-primary' : 'text-muted']"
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
    <button
      type="button"
      :class="[ITEM, moreOpen ? 'text-primary' : 'text-muted']"
      :aria-label="moreName"
      aria-haspopup="dialog"
      :aria-expanded="moreOpen"
      @click="emit('more')"
    >
      <UIcon
        name="i-lucide-ellipsis"
        class="size-5.5"
      />
      More
    </button>
  </BottomActionBar>
</template>
