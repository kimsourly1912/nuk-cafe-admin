<script setup lang="ts">
/**
 * The canvas (D346): the page, scaled to fit or zoomed in, and the selected thing's frame.
 *
 * A mouse selects as it presses and drags at once. A finger selects with a tap; then one finger on
 * the selected thing moves it, and a drag anywhere else scrolls. The frame's handles resize and
 * turn. Every one of these is also in the thing's panel, so nothing here is the only way.
 */
import { useElementSize, useEventListener } from '@vueuse/core'
import type { DesignThing } from '#shared/contracts/menu-designs'
import { LIMITS, pageHeight, round, SIZES } from '../utils/design'
import type { Guides } from '../utils/gestures'
import { moved, scaled, turned } from '../utils/gestures'
import { thingName } from '../utils/menu-view'
import { useStudio } from '../composables/useStudioContext'
import ScaledPage from './ScaledPage.vue'

/** Only to look at: nothing can be selected, so nothing changes. */
const { readOnly = false } = defineProps<{ readOnly?: boolean }>()
const emit = defineEmits<{ editWords: [] }>()

const { editor, index, qr, lookingAt } = useStudio()
const { design, selected, selectedId, addedId } = editor

const scroller = useTemplateRef('scroller')
const sheet = useTemplateRef('sheet')
const { width: roomWidth, height: roomHeight } = useElementSize(scroller)

// --- Zoom ---

const MAX_ZOOM = 5
const zoom = ref(1)
const height = computed(() => pageHeight(design.value.size))
/** The page's width on screen. */
const width = computed(() => Math.max(40, Math.floor(Math.min(roomWidth.value, roomHeight.value * 100 / height.value) * zoom.value)))
/** Pixels on screen for one percent of the page's width. */
const unit = computed(() => width.value / 100)

async function zoomTo(next: number) {
  const view = scroller.value
  const clamped = Math.min(MAX_ZOOM, Math.max(1, next))
  if (!view || clamped === zoom.value) return
  const across = (view.scrollLeft + view.clientWidth / 2) / view.scrollWidth
  const down = (view.scrollTop + view.clientHeight / 2) / view.scrollHeight
  zoom.value = clamped
  await nextTick()
  view.scrollLeft = across * view.scrollWidth - view.clientWidth / 2
  view.scrollTop = down * view.scrollHeight - view.clientHeight / 2
  look()
}
watch(() => design.value.size, () => zoom.value = 1)

useEventListener(scroller, 'wheel', (event: WheelEvent) => {
  if (!event.ctrlKey && !event.metaKey) return
  event.preventDefault()
  void zoomTo(zoom.value * (event.deltaY < 0 ? 1.15 : 1 / 1.15))
}, { passive: false })

function look() {
  const view = scroller.value
  const page = sheet.value
  lookingAt.value = view && page && zoom.value > 1
    ? (view.getBoundingClientRect().top + view.clientHeight / 2 - page.getBoundingClientRect().top) / unit.value
    : undefined
}

// --- The selected thing's frame ---

interface Box { left: number, top: number, width: number, height: number }
const frame = ref<Box | null>(null)

/** Its place on the 1000px page, before any turn. */
function measureFrame() {
  const thing = selectedId.value && sheet.value?.querySelector<HTMLElement>(`[data-thing="${selectedId.value}"]`)
  // Only the selected thing stops a finger from scrolling (the style below).
  sheet.value?.querySelector('[data-picked]')?.removeAttribute('data-picked')
  if (thing && !selected.value?.locked) thing.dataset.picked = ''
  frame.value = thing ? { left: thing.offsetLeft / 10, top: thing.offsetTop / 10, width: thing.offsetWidth / 10, height: thing.offsetHeight / 10 } : null
}
watch([design, selectedId, width, index], measureFrame, { flush: 'post' })
onMounted(measureFrame)

const small = computed(() => Boolean(frame.value && frame.value.height * unit.value < 48))
type Handle = 'scale' | 'width' | 'size' | 'turn'
const handles = computed(() => {
  const thing = selected.value
  const box = frame.value
  if (!thing || !box || thing.locked) return []
  const shape = thing.type === 'shape'
  const list: { key: string, handle: Handle, left: string, top: string, look: string }[] = []
  const corner = 'size-3.5 rounded-full border-2 bg-white'
  if (!shape && !small.value) for (const [left, top] of [['0%', '0%'], ['100%', '0%'], ['0%', '100%']] as const) list.push({ key: left + top, handle: 'scale', left, top, look: `${corner} cursor-nwse-resize` })
  list.push({ key: 'corner', handle: shape ? 'size' : 'scale', left: '100%', top: '100%', look: `${corner} cursor-nwse-resize` })
  if (shape || (!small.value && (thing.type === 'text' || thing.type === 'menu'))) list.push({ key: 'side', handle: 'width', left: '100%', top: '50%', look: 'h-5.5 w-2 rounded-full border-2 bg-white cursor-ew-resize' })
  list.push({ key: 'turn', handle: 'turn', left: '50%', top: box.top * unit.value < 40 ? 'calc(100% + 1.5rem)' : '-1.5rem', look: 'size-5 rounded-full border-2 bg-(--frame) cursor-grab' })
  return list
})

// --- Pointer ---

interface Drag { handle: Handle | 'move', id: string, startX: number, startY: number, middleX: number, middleY: number, box: Box, moved: boolean }
let drag: Drag | null = null
/** The click that ends a drag selects nothing else. */
let dragged = false
let dragFrom: DesignThing | null = null
const guides = ref<Guides>({ x: null, y: null })

/** A locked thing lets the press through to what is under it (the style below). */
const thingAt = (target: EventTarget | null) => (target instanceof Element ? target.closest<HTMLElement>('[data-thing]')?.dataset.thing ?? null : null)

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 || readOnly) return
  const handle = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>('[data-handle]')?.dataset.handle as Handle | undefined : undefined
  if (!handle) {
    const id = thingAt(event.target)
    if (event.pointerType === 'mouse') {
      // The scrollbars belong to the scroller too.
      if (!id && event.target === scroller.value && event.offsetX > scroller.value!.clientWidth) return
      selectedId.value = id
      if (!id) return
      measureFrame()
    }
    else if (!id || id !== selectedId.value) return
  }
  const thing = selected.value
  const element = thing && sheet.value?.querySelector(`[data-thing="${thing.id}"]`)
  if (!thing || !element || thing.locked || !frame.value) return
  event.preventDefault()
  scroller.value?.focus({ preventScroll: true })
  const rect = element.getBoundingClientRect()
  drag = { handle: handle ?? 'move', id: thing.id, startX: event.clientX, startY: event.clientY, middleX: rect.left + rect.width / 2, middleY: rect.top + rect.height / 2, box: { ...frame.value }, moved: false }
  dragFrom = thing
  dragged = false
  scroller.value?.setPointerCapture(event.pointerId)
}
function onPointerMove(event: PointerEvent) {
  const from = dragFrom
  if (!drag || !from) return
  const { handle, startX, startY, middleX, middleY, box } = drag
  // A press that trembles is a click.
  if (!drag.moved && Math.hypot(event.clientX - startX, event.clientY - startY) < 3) return
  drag.moved = true
  const dx = (event.clientX - startX) / unit.value
  const dy = (event.clientY - startY) / unit.value
  if (handle === 'move') {
    const others = design.value.things.filter(thing => thing.id !== from.id && !thing.locked)
    const next = moved({ thing: { x: from.x, y: from.y, w: from.w, height: box.height }, dx, dy, others, height: height.value, reach: 7 / unit.value })
    guides.value = next.guides
    editor.previewThing(from.id, thing => ({ ...thing, x: next.x, y: next.y }))
  }
  else if (handle === 'turn') {
    const angle = (x: number, y: number) => Math.atan2(y - middleY, x - middleX) * 180 / Math.PI
    editor.previewThing(from.id, thing => ({ ...thing, turn: turned(from.turn + angle(event.clientX, event.clientY) - angle(startX, startY)) }))
  }
  else if (handle === 'scale') {
    const before = Math.max(1, Math.hypot(startX - middleX, startY - middleY))
    const by = Math.hypot(event.clientX - middleX, event.clientY - middleY) / before
    editor.previewThing(from.id, () => scaled(from, box.height, by))
  }
  else {
    const w = round(Math.min(LIMITS.w[1], Math.max(LIMITS.w[0], from.w + dx)))
    editor.previewThing(from.id, thing => (thing.type === 'shape' && from.type === 'shape' && handle === 'size'
      ? { ...thing, w, h: round(Math.min(LIMITS.h[1], Math.max(LIMITS.h[0], from.h + dy))) }
      : { ...thing, w }))
  }
}

function endDrag(keep: boolean) {
  if (!drag) return
  if (keep) editor.commit()
  else editor.cancel()
  dragged = drag.moved
  drag = null
  guides.value = { x: null, y: null }
}

function onClick(event: PointerEvent) {
  if (readOnly || event.pointerType === 'mouse' || (event.target instanceof Element && event.target.closest('[data-handle]'))) return
  if (dragged) dragged = false
  else selectedId.value = thingAt(event.target)
}

// The thing just added pops in, once.
watch(addedId, async (id) => {
  if (!id) return
  await nextTick()
  const element = sheet.value?.querySelector<HTMLElement>(`[data-thing="${id}"]`)
  addedId.value = null
  if (!element || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  element.animate([{ scale: 0.5, opacity: 0 }, { scale: 1.08, offset: 0.6 }, { scale: 1 }], { duration: 300, easing: 'cubic-bezier(.22,1,.36,1)' })
})

defineExpose({ focus: () => scroller.value?.focus({ preventScroll: true }) })
</script>

<template>
  <div class="canvas relative min-h-0 min-w-0 flex-1 overflow-hidden bg-elevated">
    <div
      ref="scroller"
      role="application"
      tabindex="0"
      :aria-label="`Your page, ${SIZES[design.size].label}. ${selected ? `${thingName(selected, index)} is selected. The arrow keys move it.` : readOnly ? '' : 'Choose something in Layers to change it.'}`"
      class="absolute inset-0 grid touch-pan-x touch-pan-y overflow-auto p-4 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary lg:p-8"
      data-testid="design-canvas"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="endDrag(true)"
      @pointercancel="endDrag(false)"
      @click="onClick"
      @dblclick="emit('editWords')"
      @scroll.passive="look"
    >
      <div
        ref="sheet"
        class="sheet relative m-auto"
        :style="{ width: `${width}px` }"
        data-testid="design-sheet"
      >
        <ScaledPage
          :design="design"
          :index="index"
          :qr="qr"
          :width="width"
          class="shadow-lg ring ring-default"
        />
        <div
          v-if="selected && frame"
          class="pointer-events-none absolute border-2 border-(--frame)"
          :class="{ 'border-dashed': selected.locked }"
          :style="{
            left: `${frame.left * unit - 3}px`,
            top: `${frame.top * unit - 3}px`,
            width: `${frame.width * unit + 6}px`,
            height: `${frame.height * unit + 6}px`,
            transform: `rotate(${selected.turn}deg)`,
          }"
          data-testid="selection-frame"
        >
          <span
            v-for="handle in handles"
            :key="handle.key"
            :data-handle="handle.handle"
            class="pointer-events-auto absolute -m-4 grid size-8 touch-none place-items-center"
            :style="{ left: handle.left, top: handle.top }"
          >
            <span
              class="border-(--frame) shadow-sm"
              :class="handle.look"
            />
          </span>
        </div>
        <span
          v-if="guides.x !== null"
          class="pointer-events-none absolute inset-y-0 w-px bg-(--guide)"
          :style="{ left: `${guides.x}%` }"
          data-testid="guide-x"
        />
        <span
          v-if="guides.y !== null"
          class="pointer-events-none absolute inset-x-0 h-px bg-(--guide)"
          :style="{ top: `${guides.y * unit}px` }"
          data-testid="guide-y"
        />
      </div>
    </div>

    <UFieldGroup class="absolute right-3 bottom-3 rounded-md bg-default shadow-sm">
      <UButton
        icon="i-lucide-minus"
        color="neutral"
        variant="outline"
        aria-label="Zoom out"
        :disabled="zoom <= 1"
        @click="zoomTo(zoom / 1.35)"
      />
      <UButton
        :label="`${Math.round(zoom * 100)}%`"
        color="neutral"
        variant="outline"
        class="tabular-nums"
        :aria-label="`Zoom ${Math.round(zoom * 100)}%. Show the whole page`"
        @click="zoomTo(1)"
      />
      <UButton
        icon="i-lucide-plus"
        color="neutral"
        variant="outline"
        aria-label="Zoom in"
        :disabled="zoom >= MAX_ZOOM"
        @click="zoomTo(zoom * 1.35)"
      />
    </UFieldGroup>
  </div>
</template>

<style scoped>
/* On the page, which has its own colors in both modes: these stand out on any of them. */
.canvas {
  --frame: #2563eb;
  --guide: #db2777;
}

.sheet :deep([data-locked]) {
  pointer-events: none;
}
.sheet :deep([data-thing]) {
  cursor: pointer;
}
.sheet :deep([data-picked]) {
  cursor: move;
  touch-action: none;
}

/* A mouse sees what it would select. */
@media (hover: hover) {
  .sheet :deep([data-thing]:hover:not([data-picked])) {
    outline: 3px solid color-mix(in srgb, var(--frame) 60%, transparent);
    outline-offset: 2px;
  }
}
</style>
