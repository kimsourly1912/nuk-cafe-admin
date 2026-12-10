<script setup lang="ts">
import type { DocsCollectionItem } from '@nuxt/content'
import { useResizeObserver } from '@vueuse/core'
import { flowArt } from '../flow-art'
import { escapeXml } from '../flow-art/shapes'

/**
 * A flow page's map (D304), written `:docs-flow-map` where the page wants it. It reads the page's
 * `flowMap` front matter: a scene with numbered pins (when the flow has pictures), then one column
 * per part and one box per step, joined by lines, with each failure as a red branch. A box, pin or
 * failure opens the step in `DocsFlowStep`. The phase buttons show one part of the flow alone.
 */
type FlowMap = NonNullable<DocsCollectionItem['flowMap']>
type LaneKind = FlowMap['lanes'][number]['kind']

const KINDS: Record<LaneKind, { icon: string, color: string, lane: string }> = {
  person: { icon: 'i-lucide-user', color: 'text-success', lane: '' },
  phone: { icon: 'i-lucide-smartphone', color: 'text-muted', lane: '' },
  server: { icon: 'i-lucide-server', color: 'text-info', lane: 'bg-info/5' },
  database: { icon: 'i-lucide-database', color: 'text-warning', lane: '' },
  service: { icon: 'i-lucide-cloud', color: 'text-primary', lane: '' },
}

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

interface Cell { key: string, column: number, kind: 'note' | 'fail', noteKind?: 'call' | 'reply' | 'data', text: string }
interface Row { index: number, row: number, column: number, title: string, cells: Cell[], failInside?: string }

/** The shown steps, each on its own grid row, with its notes and its failure placed beside it. */
const rows = computed<Row[]>(() => steps.value
  .map((step, index) => ({ step, index }))
  .filter(({ step }) => phase.value === 'all' || step.phase === phase.value)
  .map(({ step, index }, r) => {
    const column = laneColumn(step.lane)
    const cells: Cell[] = (step.notes ?? []).map((note, k) => ({ key: `${index}-${k}`, column: laneColumn(note.lane), kind: 'note', noteKind: note.kind, text: note.text }))
    // A failure branches to the right, into the nearest free column with nothing between it and
    // the step; with no such column it shows inside the box, so it never crosses another line.
    const noteColumns = cells.map(cell => cell.column)
    const failColumn = step.fails ? lanes.value.map((_, k) => k + 1).find(c => c > column && !noteColumns.some(n => n > column && n <= c)) : undefined
    if (step.fails && failColumn) cells.push({ key: `${index}-fail`, column: failColumn, kind: 'fail', text: step.fails })
    return { index, row: r + 2, column, title: step.title, cells, failInside: step.fails && !failColumn ? step.fails : undefined }
  }))

const selected = ref<number | null>(null)

/* ---------- the lines between boxes ---------- */
const grid = ref<HTMLElement | null>(null)
type WireKind = 'flow' | 'call' | 'data' | 'fail'
/** One path per line: an SVG marker only draws at the end of a path's last piece. */
const wires = ref<{ width: number, height: number, lines: { kind: WireKind, d: string }[] }>({ width: 0, height: 0, lines: [] })
const WIRE_STYLE: Record<WireKind, { color: string, dash?: string, head?: 'flow' | 'call' }> = {
  flow: { color: 'text-dimmed', head: 'flow' },
  call: { color: 'text-success', head: 'call' },
  data: { color: 'text-warning', dash: '4 4' },
  fail: { color: 'text-error' },
}
const arrowId = useId()
const ARROWHEADS = [{ name: 'flow', fill: 'var(--ui-text-dimmed)' }, { name: 'call', fill: 'var(--ui-success)' }]

function drawWires() {
  const el = grid.value
  if (!el) return
  const origin = el.getBoundingClientRect()
  const box = (selector: string) => {
    const found = el.querySelector(selector)?.getBoundingClientRect()
    if (!found) return undefined
    const left = found.left - origin.left
    const top = found.top - origin.top
    return { left, right: left + found.width, top, bottom: top + found.height, x: left + found.width / 2, y: top + found.height / 2 }
  }
  // Toward a box beside `from`: from the near edge of one to the near edge of the other.
  const across = (from: NonNullable<ReturnType<typeof box>>, to: NonNullable<ReturnType<typeof box>>) =>
    (from.right <= to.left ? `M${from.right} ${from.y}H${to.left}` : `M${from.left} ${from.y}H${to.right}`)
  const lines: { kind: WireKind, d: string }[] = []
  rows.value.forEach((row, k) => {
    const a = box(`[data-step="${row.index}"]`)
    if (!a) return
    const next = rows.value[k + 1] && box(`[data-step="${rows.value[k + 1]!.index}"]`)
    if (next) {
      const middle = (a.bottom + next.top) / 2
      lines.push({ kind: 'flow', d: Math.abs(a.x - next.x) < 4 ? `M${a.x} ${a.bottom}V${next.top}` : `M${a.x} ${a.bottom}V${middle}H${next.x}V${next.top}` })
    }
    for (const cell of row.cells) {
      const b = box(`[data-cell="${cell.key}"]`)
      if (!b) continue
      if (cell.kind === 'fail') lines.push({ kind: 'fail', d: across(a, b) })
      else if (cell.noteKind === 'data') lines.push({ kind: 'data', d: across(a, b) })
      else lines.push({ kind: 'call', d: cell.noteKind === 'reply' ? across(a, b) : across(b, a) })
    }
  })
  wires.value = { width: el.scrollWidth, height: el.scrollHeight, lines }
}

const redraw = () => nextTick(() => requestAnimationFrame(drawWires))
watch(rows, redraw)
useResizeObserver(grid, redraw)
onMounted(redraw)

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

    <div class="flex flex-wrap gap-2">
      <UButton
        v-for="part in phases"
        :key="part.id"
        :label="part.label"
        size="sm"
        :color="phase === part.id ? 'primary' : 'neutral'"
        :variant="phase === part.id ? 'solid' : 'outline'"
        :aria-pressed="phase === part.id"
        @click="phase = part.id"
      />
    </div>
    <p class="text-sm text-muted">
      Each box is a step, in the column of the part that does it. Red branches are where it can fail. Open a step to read what happens, why, the code, and what the person sees if it fails.
    </p>

    <div class="overflow-x-auto rounded-lg border border-default">
      <div
        ref="grid"
        class="relative grid min-w-[720px] gap-x-4 gap-y-3 px-3 pb-4"
        :style="{ gridTemplateColumns: `repeat(${lanes.length}, minmax(0, 1fr))` }"
      >
        <svg
          class="pointer-events-none absolute inset-0"
          :width="wires.width"
          :height="wires.height"
          aria-hidden="true"
        >
          <!-- One arrowhead per colour: a marker can't take the colour of the line using it. -->
          <defs>
            <marker
              v-for="head in ARROWHEADS"
              :id="`${arrowId}-${head.name}`"
              :key="head.name"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path
                d="M0 0L10 5L0 10z"
                :fill="head.fill"
              />
            </marker>
          </defs>
          <path
            v-for="(line, k) in wires.lines"
            :key="k"
            :d="line.d"
            fill="none"
            :class="WIRE_STYLE[line.kind].color"
            stroke="currentColor"
            stroke-width="1.5"
            :stroke-dasharray="WIRE_STYLE[line.kind].dash"
            :marker-end="WIRE_STYLE[line.kind].head ? `url(#${arrowId}-${WIRE_STYLE[line.kind].head})` : undefined"
          />
        </svg>

        <div
          v-for="(lane, k) in lanes"
          :key="`bg-${lane.id}`"
          class="-mx-2 rounded-md"
          :class="KINDS[lane.kind].lane"
          :style="{ gridColumn: k + 1, gridRow: `1 / ${rows.length + 2}` }"
        />
        <div
          v-for="(lane, k) in lanes"
          :key="lane.id"
          class="z-10 flex items-center gap-2 border-b border-default py-3 text-sm font-semibold text-highlighted"
          :style="{ gridColumn: k + 1, gridRow: 1 }"
        >
          <UIcon
            :name="KINDS[lane.kind].icon"
            class="size-4 shrink-0"
            :class="KINDS[lane.kind].color"
          />
          {{ lane.label }}
        </div>

        <template
          v-for="row in rows"
          :key="row.index"
        >
          <button
            type="button"
            class="relative z-10 flex items-start gap-2 rounded-md border border-default bg-default p-2.5 text-start text-sm font-medium text-highlighted shadow-xs transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-primary"
            :class="{ 'border-primary ring-1 ring-primary': selected === row.index }"
            :style="{ gridColumn: row.column, gridRow: row.row }"
            :data-step="row.index"
            @click="selected = row.index"
          >
            <span class="flex size-5 shrink-0 items-center justify-center rounded-full bg-elevated text-xs tabular-nums text-muted">{{ row.index + 1 }}</span>
            <span>{{ row.title }}</span>
            <span
              v-if="row.failInside"
              class="absolute -top-2.5 -right-2 rounded-full border border-error/40 bg-default px-2 py-0.5 text-xs font-semibold text-error"
              :aria-label="`can fail: ${row.failInside}`"
            >✗ {{ row.failInside }}</span>
          </button>
          <div
            v-for="cell in row.cells"
            :key="cell.key"
            class="z-10 flex items-center"
            :class="cell.column < row.column ? 'justify-end' : 'justify-start'"
            :style="{ gridColumn: cell.column, gridRow: row.row }"
          >
            <button
              v-if="cell.kind === 'fail'"
              type="button"
              class="rounded-full border border-error/40 bg-error/10 px-2 py-0.5 text-xs font-semibold text-error hover:bg-error/20 focus-visible:outline-2 focus-visible:outline-error"
              :data-cell="cell.key"
              :aria-label="`Step ${row.index + 1} can fail: ${cell.text}`"
              @click="selected = row.index"
            >
              ✗ {{ cell.text }}
            </button>
            <span
              v-else
              class="rounded-md border px-2 py-1 text-xs"
              :class="cell.noteKind === 'data' ? 'border-dashed border-warning/50 bg-default text-muted' : 'border-success/40 bg-success/10 font-medium text-success'"
              :data-cell="cell.key"
            >{{ cell.text }}</span>
          </div>
        </template>
      </div>
    </div>

    <DocsFlowStep
      v-model:index="selected"
      :steps="steps"
      :bodies="bodies"
      :lane-labels="laneLabels"
      :art="art"
    />
  </div>
</template>
