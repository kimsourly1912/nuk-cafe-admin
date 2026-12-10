<script setup lang="ts">
/**
 * A diagram opened large (D303): the same drawing in a large modal with no header, moved and zoomed with
 * `usePanZoom` (drag, wheel, pinch, the buttons, + − 0 and the arrow keys). Opens fitted to the
 * screen. The drawing is Mermaid's own sanitized SVG, the same string the page shows, or the default
 * slot's content (the flow map, D304), whose buttons stay clickable: a drag starts only on a move.
 */
const props = defineProps<{ svg?: string, title: string }>()
const open = defineModel<boolean>('open', { default: false })
const slots = useSlots()

const viewport = ref<HTMLElement | null>(null)
const content = ref<HTMLElement | null>(null)

/** The drawing's own size, shown at 1:1 before zooming: the SVG's viewBox, or the slot's layout box. */
function contentSize() {
  if (slots.default) {
    const el = content.value
    return el?.offsetWidth ? { width: el.offsetWidth, height: el.offsetHeight } : null
  }
  const svg = content.value?.querySelector('svg')
  const box = svg?.viewBox?.baseVal
  if (!svg || !box?.width) return null
  svg.style.width = `${box.width}px`
  svg.style.height = `${box.height}px`
  svg.style.maxWidth = 'none'
  return { width: box.width, height: box.height }
}

const panZoom = usePanZoom({ viewport, contentSize })
const percent = computed(() => `${Math.round(panZoom.scale.value * 100)}%`)

watch(open, async (isOpen) => {
  if (!isOpen) return
  await nextTick()
  // The modal animates in: fit once its box has its size.
  requestAnimationFrame(() => {
    panZoom.fit()
    viewport.value?.focus()
  })
})
</script>

<template>
  <UModal
    v-model:open="open"
    :title="props.title"
    description="Drag to move · scroll or pinch to zoom · 0 fits it to the screen"
    :ui="{ content: 'w-screen max-w-none h-dvh max-h-none rounded-none ring-0 shadow-none sm:w-[calc(100vw-8rem)] sm:h-[calc(100dvh-8rem)] sm:rounded-lg sm:ring sm:shadow-lg' }"
  >
    <!-- The #content slot drops the header: Nuxt UI keeps title and description for screen readers. -->
    <template #content="{ close }">
      <div
        ref="viewport"
        class="relative size-full cursor-grab touch-none overflow-hidden bg-default outline-none select-none active:cursor-grabbing"
        tabindex="0"
        :role="slots.default ? 'group' : 'img'"
        :aria-label="props.title"
        @wheel="panZoom.onWheel"
        @pointerdown="panZoom.onPointerDown"
        @pointermove="panZoom.onPointerMove"
        @pointerup="panZoom.onPointerUp"
        @pointercancel="panZoom.onPointerUp"
        @keydown="panZoom.onKeydown"
      >
        <div
          v-if="slots.default"
          ref="content"
          class="absolute top-0 left-0 w-max origin-top-left"
          :style="{ transform: panZoom.transform.value }"
        >
          <slot />
        </div>
        <!-- Mermaid's own output, sanitized by it under securityLevel 'strict'. -->
        <!-- eslint-disable vue/no-v-html -->
        <div
          v-else
          ref="content"
          class="absolute top-0 left-0 origin-top-left"
          :style="{ transform: panZoom.transform.value }"
          v-html="props.svg"
        />
        <!-- eslint-enable vue/no-v-html -->
      </div>
      <!-- Outside the viewport, so pressing a control never starts a drag. -->
      <div class="absolute top-3 right-3 flex items-center gap-2 rounded-md bg-default/80 p-1 backdrop-blur">
        <UButton
          icon="i-lucide-zoom-out"
          color="neutral"
          variant="outline"
          aria-label="Zoom out"
          @click="panZoom.zoomBy(1 / 1.25)"
        />
        <span
          class="w-14 text-center text-sm tabular-nums text-muted"
          aria-live="polite"
        >{{ percent }}</span>
        <UButton
          icon="i-lucide-zoom-in"
          color="neutral"
          variant="outline"
          aria-label="Zoom in"
          @click="panZoom.zoomBy(1.25)"
        />
        <UButton
          icon="i-lucide-maximize"
          label="Fit"
          color="neutral"
          variant="outline"
          @click="panZoom.fit()"
        />
        <UButton
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          aria-label="Close"
          @click="close"
        />
      </div>
    </template>
  </UModal>
</template>
