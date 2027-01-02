<script setup lang="ts">
/** The counter's links from 768px (D344): a rail at the side, an icon over each word, and More as a menu beside it. */
import type { CounterLink, MoreGroup } from '../utils/links'
import CounterNavItem from './CounterNavItem.vue'

const props = defineProps<{ links: CounterLink[], more: MoreGroup[], moreName: string }>()

const route = useRoute()
const { logoUrl } = useCafe()
const open = ref(false)
const items = computed(() => props.more.map(group => [{ label: group.label, type: 'label' as const }, ...group.items]))
</script>

<template>
  <div class="flex w-20 shrink-0 flex-col overflow-y-auto border-e border-default bg-default py-3 scrollbar-none">
    <CafeLogo
      :url="logoUrl"
      class="mx-auto mb-3 size-8 shrink-0"
    />
    <nav
      aria-label="Counter"
      class="flex flex-1 flex-col gap-2 px-2"
    >
      <CounterNavItem
        v-for="link in links"
        :key="link.label"
        :link="link"
        :active="route.path === link.to"
        class="shrink-0 rounded-md"
        :class="route.path === link.to ? 'bg-primary/10' : 'hover:bg-elevated/50'"
      />
      <UDropdownMenu
        v-model:open="open"
        :items="items"
        :content="{ side: 'right', align: 'end' }"
      >
        <CounterNavItem
          :link="{ label: 'More', icon: 'i-lucide-ellipsis', name: moreName }"
          :active="open"
          class="mt-auto shrink-0 rounded-md hover:bg-elevated/50"
        />
      </UDropdownMenu>
    </nav>
  </div>
</template>
