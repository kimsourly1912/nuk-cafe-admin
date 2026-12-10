<script setup lang="ts">
/**
 * A diagram opened large (D303): the same drawing in a full-screen modal, moved and zoomed with
 * `usePanZoom` (drag, wheel, pinch, the buttons, + − 0 and the arrow keys). Opens fitted to the
 * screen. The drawing is Mermaid's own sanitized SVG, the same string the page shows.
 */
const props = defineProps<{ svg: string, title: string }>()
const open = defineModel<boolean>('open', { default: false })

const viewport = ref<HTMLElement | null>(null)
const content = ref<HTMLElement | null>(null)

/** The SVG's own size (its viewBox), shown at 1:1 before zooming. */
function contentSize() {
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
    fullscreen
    :title="props.title"
    description="Drag to move · scroll or pinch to zoom · 0 fits it to the screen"
    :ui="{ body: 'p-0 sm:p-0 flex flex-col' }"
  >
    <template #body>
      <div class="flex flex-wrap items-center gap-2 border-b border-default px-4 py-2">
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
      </div>
      <div
        ref="viewport"
        class="relative min-h-0 flex-1 cursor-grab touch-none overflow-hidden bg-default outline-none select-none focus-visible:ring-2 focus-visible:ring-primary active:cursor-grabbing"
        tabindex="0"
        role="img"
        :aria-label="props.title"
        @wheel="panZoom.onWheel"
        @pointerdown="panZoom.onPointerDown"
        @pointermove="panZoom.onPointerMove"
        @pointerup="panZoom.onPointerUp"
        @pointercancel="panZoom.onPointerUp"
        @keydown="panZoom.onKeydown"
      >
        <!-- Mermaid's own output, sanitized by it under securityLevel 'strict'. -->
        <!-- eslint-disable vue/no-v-html -->
        <div
          ref="content"
          class="absolute top-0 left-0 origin-top-left"
          :style="{ transform: panZoom.transform.value }"
          v-html="props.svg"
        />
        <!-- eslint-enable vue/no-v-html -->
      </div>
    </template>
  </UModal>
</template>
