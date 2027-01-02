<script setup lang="ts">
/**
 * The sticky category bar (D93, D343), the same at every width: "All categories" (the tree, in a
 * popover), then the main categories as underlined tabs with how many items each has, scrolling
 * sideways. The active tab follows the section being read and scrolls itself into view; choosing a
 * tab or a tree entry scrolls the menu there.
 */
import { usePreferredReducedMotion, useResizeObserver } from '@vueuse/core'
import type { MenuSection } from '../utils/menu'
import MenuCategoryTree from './MenuCategoryTree.vue'

const props = defineProps<{
  sections: MenuSection[]
  activeMainId?: string
  activeSubId?: string
}>()
const emit = defineEmits<{ go: [id: string] }>()

const popoverOpen = ref(false)
const motion = usePreferredReducedMotion()
/**
 * Closing the tree would return focus to its button, and a focus change can stop the smooth scroll
 * that just started. Focus goes to the chosen section instead (`useScrollSpy`).
 */
const keepFocus = (event: Event) => event.preventDefault()

function go(id: string) {
  popoverOpen.value = false
  emit('go', id)
}

const strip = useTemplateRef<HTMLElement>('strip')
const findTab = (id?: string) => strip.value?.querySelector<HTMLElement>(`[data-section="${id}"]`) ?? null

// The underline is one line that slides to the active tab (position and width in the strip's own
// scroll coordinates, so it follows the tabs when the strip scrolls). Until the browser has placed
// it, the active tab draws its own underline (server render), and the first placement is not
// animated.
const marker = ref<{ left: number, width: number } | null>(null)
const animated = ref(false)

function placeMarker() {
  const tab = findTab(props.activeMainId)
  marker.value = tab ? { left: tab.offsetLeft, width: tab.offsetWidth } : null
}

// Keep the active tab in view: scroll the tab strip only (never the page).
function centreTab() {
  const tab = findTab(props.activeMainId)
  if (!strip.value || !tab) return
  const left = tab.offsetLeft - (strip.value.clientWidth - tab.offsetWidth) / 2
  strip.value.scrollTo({ left: Math.max(0, left), behavior: motion.value === 'reduce' ? 'auto' : 'smooth' })
}

watch(() => props.activeMainId, async () => {
  await nextTick()
  placeMarker()
  centreTab()
})
onMounted(() => {
  placeMarker()
  requestAnimationFrame(() => {
    animated.value = true
  })
})
// Tabs change width with the sections, the font loading or the window.
useResizeObserver(strip, placeMarker)
watch(() => props.sections, async () => {
  await nextTick()
  placeMarker()
})
</script>

<template>
  <div class="flex items-center gap-2">
    <UPopover
      v-model:open="popoverOpen"
      :content="{ align: 'start', onCloseAutoFocus: keepFocus }"
    >
      <UButton
        icon="i-lucide-list"
        color="neutral"
        variant="ghost"
        aria-label="All categories"
        class="-ms-1.5 shrink-0"
      />
      <template #content>
        <div class="max-h-[min(26rem,70dvh)] w-72 overflow-y-auto p-2">
          <MenuCategoryTree
            :sections="sections"
            :active-main-id="activeMainId"
            :active-sub-id="activeSubId"
            @go="go"
          />
        </div>
      </template>
    </UPopover>

    <nav
      ref="strip"
      aria-label="Categories"
      class="relative flex min-w-0 flex-1 gap-1 overflow-x-auto [scrollbar-width:none]"
    >
      <span
        v-if="marker"
        aria-hidden="true"
        class="pointer-events-none absolute bottom-0 left-0 h-0.5 bg-primary"
        :class="animated && 'transition-[transform,width] duration-300 ease-out motion-reduce:transition-none'"
        :style="{ width: `${marker.width}px`, transform: `translateX(${marker.left}px)` }"
      />
      <UButton
        v-for="section in sections"
        :key="section.id"
        :data-section="section.id"
        :color="section.id === activeMainId ? 'primary' : 'neutral'"
        variant="link"
        :aria-current="section.id === activeMainId ? 'true' : undefined"
        class="relative mb-1 shrink-0"
        :class="!marker && section.id === activeMainId && 'after:absolute after:inset-x-0 after:-bottom-1 after:h-0.5 after:bg-primary'"
        @click="go(section.id)"
      >
        {{ section.name }}
        <span class="text-xs font-normal text-muted">{{ section.count }}<span class="sr-only"> {{ section.count === 1 ? 'item' : 'items' }}</span></span>
      </UButton>
    </nav>
  </div>
</template>
