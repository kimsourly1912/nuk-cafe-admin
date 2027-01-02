<script setup lang="ts">
/**
 * The counter's links on a phone (D342, D344): a bar at the bottom with words, until 768px. The
 * customer's bar (`CustomerNav`, D341) is the same kind: `BottomActionBar` with `nav`, its room made
 * by CSS.
 */
import type { CounterLink } from '../utils/links'
import CounterNavItem from './CounterNavItem.vue'

defineProps<{ links: CounterLink[], moreName: string, moreOpen: boolean }>()
const emit = defineEmits<{ more: [] }>()

useHead({ htmlAttrs: { 'data-bottom-nav': 'counter' } })
const route = useRoute()
</script>

<template>
  <BottomActionBar
    nav="md"
    label="Counter"
  >
    <CounterNavItem
      v-for="link in links"
      :key="link.label"
      :link="link"
      :active="route.path === link.to"
      class="flex-1"
    />
    <CounterNavItem
      :link="{ label: 'More', icon: 'i-lucide-ellipsis', name: moreName }"
      :active="moreOpen"
      class="flex-1"
      aria-haspopup="dialog"
      :aria-expanded="moreOpen"
      @click="emit('more')"
    />
  </BottomActionBar>
</template>
