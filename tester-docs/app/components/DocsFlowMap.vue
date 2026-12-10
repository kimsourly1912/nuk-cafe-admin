<script setup lang="ts">
import type { DocsCollectionItem } from '@nuxt/content'
import { flowArt } from '../flow-art'
import { escapeXml } from '../flow-art/shapes'
import type { FlowCell, FlowRow } from './DocsFlowGrid.vue'

/**
 * A flow page's map (D304), written `:docs-flow-map` where the page wants it. It reads the page's
 * `flowMap` front matter: a scene with numbered pins (when the flow has pictures), then one column
 * per part and one box per step, joined by lines, with each failure as a red branch. A box, pin or
 * failure opens the step in `DocsFlowStep`, and so does a link to the step's heading: the page
 * doesn't show the journey itself. The phase buttons show one part of the flow alone. The grid
 * (`DocsFlowGrid`) fits the page with no scrolling; **Open** shows it in the zoom modal.
 */

// The page has already loaded itself under this key; the map reads the same copy.
const path = useRoute().path
const { data: page } = useNuxtData<DocsCollectionItem>(`tester-docs:page:${path}`)

const map = computed(() => page.value?.flowMap)
const steps = computed(() => map.value?.steps ?? [])
const lanes = computed(() => map.value?.lanes ?? [])
const art = computed(() => (map.value?.art ? flowArt[map.value.art] : undefined))
const bodies = computed(() => flowStepBodies((page.value?.body as { value?: MinimarkNode[] } | undefined)?.value ?? []))
const laneLabels = computed(() => Object.fromEntries(lanes.value.map(lane => [lane.id, lane.label])))
const laneColumn = (laneId: string) => lanes.value.findIndex(lane => lane.id === laneId) + 1

const phase = ref('all')
const phases = computed(() => [
  { id: 'all', label: 'Whole flow' },
  ...(map.value?.phases ?? []).map((part) => {
    const numbers = steps.value.flatMap((step, i) => (step.phase === part.id ? [i + 1] : []))
    const range = numbers.length > 1 ? `steps ${numbers[0]}–${numbers.at(-1)}` : `step ${numbers[0]}`
    return { id: part.id, label: `${part.label} (${range})` }
  }),
])

/** The shown steps, each on its own grid row, with its notes and its failure placed beside it. */
const rows = computed<FlowRow[]>(() => steps.value
  .map((step, index) => ({ step, index }))
  .filter(({ step }) => phase.value === 'all' || step.phase === phase.value)
  .map(({ step, index }, r) => {
    const column = laneColumn(step.lane)
    const cells: FlowCell[] = (step.notes ?? []).map((note, k) => ({ key: `${index}-${k}`, column: laneColumn(note.lane), kind: 'note', noteKind: note.kind, text: note.text, detail: note.detail }))
    // A failure branches to the right, into the nearest free column with nothing between it and
    // the step; with no such column it shows inside the box, so it never crosses another line.
    const noteColumns = cells.map(cell => cell.column)
    const failColumn = step.fails ? lanes.value.map((_, k) => k + 1).find(c => c > column && !noteColumns.some(n => n > column && n <= c)) : undefined
    if (step.fails && failColumn) cells.push({ key: `${index}-fail`, column: failColumn, kind: 'fail', text: step.fails })
    return { index, row: r + 2, column, title: step.title, cells, failInside: step.fails && !failColumn ? step.fails : undefined }
  }))

const selected = ref<number | null>(null)

// The journey isn't on the page (`withoutFlowSteps`), so an address or a link that points at a
// step's heading (Every outcome, a search result) opens that step here instead.
function stepAt(hash: string) {
  const index = bodies.value.findIndex(body => body.anchor !== '' && `#${body.anchor}` === hash)
  return index < 0 ? null : index
}
const route = useRoute()
watch(() => route.hash, (hash) => {
  const index = stepAt(hash)
  if (index !== null) selected.value = index
}, { immediate: true })
// A link clicked a second time leaves the address as it is, so links are caught on the click.
function onLinkClick(event: MouseEvent) {
  const link = (event.target as Element | null)?.closest?.('a[href^="#"]')
  const index = link ? stepAt(link.getAttribute('href') ?? '') : null
  if (index === null) return
  event.preventDefault()
  selected.value = index
}
onMounted(() => document.addEventListener('click', onLinkClick))
onBeforeUnmount(() => document.removeEventListener('click', onLinkClick))

const mapOpen = ref(false)

/* ---------- the scene ---------- */
function pin(x: number, y: number, stepId: string) {
  const index = steps.value.findIndex(step => step.id === stepId)
  if (index < 0) return ''
  const label = escapeXml(`Step ${index + 1}: ${steps.value[index]!.title}`)
  return `<g class="flow-pin" data-pin="${index}" role="button" tabindex="0" aria-label="${label}" style="cursor:pointer"><circle cx="${x}" cy="${y}" r="14" fill="var(--ui-bg)" stroke="var(--ui-text-highlighted)" stroke-width="1.8"/><text x="${x}" y="${y + 5}" text-anchor="middle" style="font-size:13px;font-weight:700;fill:var(--ui-text-highlighted)">${index + 1}</text></g>`
}
const scene = computed(() => art.value?.scene(pin))
/** The scene alone, for the large view (its pins there only show the numbers). */
const sceneSvg = computed(() => (art.value && scene.value ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${art.value.size[0]} ${art.value.size[1]}">${scene.value}</svg>` : ''))
const sceneOpen = ref(false)

function pinTarget(event: Event) {
  const found = (event.target as Element).closest('[data-pin]')
  return found ? Number(found.getAttribute('data-pin')) : null
}
function onSceneClick(event: MouseEvent) {
  const index = pinTarget(event)
  if (index !== null) selected.value = index
}
function onSceneKeydown(event: KeyboardEvent) {
  if (event.key !== 'Enter' && event.key !== ' ') return
  const index = pinTarget(event)
  if (index === null) return
  event.preventDefault()
  selected.value = index
}
</script>

<template>
  <div
    v-if="map"
    class="not-prose my-6 flex flex-col gap-4"
  >
    <figure
      v-if="art && scene"
      class="overflow-hidden rounded-lg border border-default bg-elevated/50"
    >
      <!-- Our own drawing (flow-art), never text a visitor typed. -->
      <!-- eslint-disable vue/no-v-html -->
      <svg
        :viewBox="`0 0 ${art.size[0]} ${art.size[1]}`"
        class="block h-auto w-full [&_.flow-pin:focus-visible]:outline-none [&_.flow-pin:focus-visible_circle]:stroke-(--ui-primary) [&_.flow-pin:hover_circle]:fill-(--ui-warning) [&_.flow-pin:hover_text]:fill-(--ui-bg)"
        role="group"
        :aria-label="art.label"
        @click="onSceneClick"
        @keydown="onSceneKeydown"
        v-html="scene"
      />
      <!-- eslint-enable vue/no-v-html -->
      <figcaption class="flex items-center justify-between gap-2 border-t border-default px-4 py-1.5 text-sm text-muted">
        The flow, drawn. Tap a number to open that step.
        <UButton
          icon="i-lucide-maximize"
          label="Open"
          size="xs"
          color="neutral"
          variant="ghost"
          aria-label="Open the drawing large"
          @click="sceneOpen = true"
        />
      </figcaption>
    </figure>
    <DocsDiagramModal
      v-if="art"
      v-model:open="sceneOpen"
      :svg="sceneSvg"
      title="The flow, drawn"
    />

    <div
      data-slot="docs-flow-map"
      class="min-w-0 rounded-lg border border-default"
    >
      <div class="flex flex-col gap-3 rounded-t-lg border-b border-default bg-elevated/60 p-3 sm:p-4">
        <div
          role="group"
          aria-label="Flow phases"
          class="flex min-w-0 flex-wrap gap-2"
        >
          <UButton
            v-for="part in phases"
            :key="part.id"
            size="sm"
            class="min-w-0 max-w-full text-start"
            :color="phase === part.id ? 'primary' : 'neutral'"
            :variant="phase === part.id ? 'solid' : 'outline'"
            :aria-pressed="phase === part.id"
            @click="phase = part.id"
          >
            {{ part.label }}
          </UButton>
        </div>
        <div class="flex flex-wrap items-center justify-between gap-2">
          <p class="text-sm text-muted">
            Open a step for details. Red labels mark failures.
          </p>
          <UButton
            icon="i-lucide-maximize"
            label="Open map"
            size="sm"
            color="neutral"
            variant="ghost"
            class="ms-auto"
            aria-haspopup="dialog"
            aria-label="Open the flow map large"
            @click="mapOpen = true"
          />
        </div>
      </div>
      <DocsFlowGrid
        :lanes="lanes"
        :rows="rows"
        :selected="selected"
        @select="selected = $event"
      />
    </div>
    <!-- At a set width in the modal: wide enough for every column's text on one or two lines. -->
    <DocsDiagramModal
      v-model:open="mapOpen"
      title="The flow at a glance"
    >
      <DocsFlowGrid
        class="w-[1100px] rounded-lg border border-default bg-default"
        :lanes="lanes"
        :rows="rows"
        :selected="selected"
        @select="selected = $event"
      />
    </DocsDiagramModal>

    <DocsFlowStep
      v-model:index="selected"
      :steps="steps"
      :bodies="bodies"
      :lane-labels="laneLabels"
      :art="art"
    />
  </div>
</template>
