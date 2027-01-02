<script setup lang="ts">
/**
 * The main categories as underlined tabs (D93, D345), the same at every width, scrolling sideways in the
 * menu's sticky bar. The active tab follows the section being read and scrolls itself into view;
 * choosing one scrolls the menu there.
 */
import { usePreferredReducedMotion, useResizeObserver } from '@vueuse/core'
import type { MenuSection } from '../utils/menu'

const props = defineProps<{
  sections: MenuSection[]
  activeMainId?: string
}>()
const emit = defineEmits<{ go: [id: string] }>()

const motion = usePreferredReducedMotion()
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
  <nav
    ref="strip"
    aria-label="Categories"
    class="relative flex h-full min-w-0 flex-1 gap-1 overflow-x-auto scrollbar-none"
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
      :label="section.name"
      :color="section.id === activeMainId ? 'primary' : 'neutral'"
      variant="link"
      :aria-current="section.id === activeMainId ? 'true' : undefined"
      class="relative shrink-0"
      :class="!marker && section.id === activeMainId && 'after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-primary'"
      @click="emit('go', section.id)"
    />
  </nav>
</template>
