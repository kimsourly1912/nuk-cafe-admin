<script setup lang="ts">
import type { DocsCollectionItem } from '@nuxt/content'
import { useResizeObserver } from '@vueuse/core'

/**
 * On wide surfaces the map (D304) has one lane per part and lines between steps. On narrow surfaces
 * each step carries its lane label, notes and failures. The page and zoom modal share this grid.
 * Lines use layout offsets so the modal's transform leaves their endpoints in place.
 */
type LaneKind = NonNullable<DocsCollectionItem['flowMap']>['lanes'][number]['kind']
export interface FlowLane { id: string, label: string, kind: LaneKind }
export interface FlowCell { key: string, column: number, kind: 'note' | 'fail', noteKind?: 'call' | 'reply' | 'data', text: string, detail?: string }
export interface FlowRow { index: number, row: number, column: number, title: string, cells: FlowCell[], failInside?: string }

const props = defineProps<{ lanes: FlowLane[], rows: FlowRow[], selected: number | null }>()
const emit = defineEmits<{ select: [index: number] }>()

const KINDS: Record<LaneKind, { icon: string, color: string, header: string, lane: string }> = {
  person: { icon: 'i-lucide-user', color: 'text-success', header: 'bg-success/15', lane: 'bg-success/5' },
  phone: { icon: 'i-lucide-smartphone', color: 'text-muted', header: 'bg-accented', lane: 'bg-elevated/60' },
  server: { icon: 'i-lucide-server', color: 'text-info', header: 'bg-info/15', lane: 'bg-info/5' },
  database: { icon: 'i-lucide-database', color: 'text-warning', header: 'bg-warning/15', lane: 'bg-warning/5' },
  service: { icon: 'i-lucide-cloud', color: 'text-primary', header: 'bg-primary/15', lane: 'bg-primary/5' },
}

const grid = ref<HTMLElement | null>(null)
const wireLayer = ref<SVGSVGElement | null>(null)
type WireKind = 'flow' | 'call' | 'data' | 'fail'
/** One path per line: an SVG marker only draws at the end of a path's last piece. */
const wires = ref<{ kind: WireKind, d: string }[]>([])
const WIRE_STYLE: Record<WireKind, { color: string, dash?: string, head?: 'flow' | 'call' }> = {
  flow: { color: 'text-dimmed', head: 'flow' },
  call: { color: 'text-success', head: 'call' },
  data: { color: 'text-warning', dash: '4 4' },
  fail: { color: 'text-error' },
}
const arrowId = useId()
const ARROWHEADS = [{ name: 'flow', fill: 'var(--ui-text-dimmed)' }, { name: 'call', fill: 'var(--ui-success)' }]

/** An element's box in the grid's own coordinates (its offsets up to the grid). */
function boxOf(el: HTMLElement) {
  let left = 0
  let top = 0
  let node: HTMLElement | null = el
  while (node && node !== grid.value) {
    left += node.offsetLeft
    top += node.offsetTop
    node = node.offsetParent as HTMLElement | null
  }
  const width = el.offsetWidth
  const height = el.offsetHeight
  return { left, right: left + width, top, bottom: top + height, x: left + width / 2, y: top + height / 2 }
}

function drawWires() {
  const el = grid.value
  if (!el || !wireLayer.value?.clientWidth) return
  const box = (selector: string) => {
    const found = el.querySelector<HTMLElement>(selector)
    return found ? boxOf(found) : undefined
  }
  type Box = ReturnType<typeof boxOf>
  // The insets on the two columns may put the boxes at different vertical centers.
  const across = (from: Box, to: Box) => from.right <= to.left
    ? `M${from.right} ${from.y}L${to.left} ${to.y}`
    : `M${from.left} ${from.y}L${to.right} ${to.y}`
  const lines: { kind: WireKind, d: string }[] = []
  props.rows.forEach((row, k) => {
    const a = box(`[data-step="${row.index}"]`)
    if (!a) return
    const next = props.rows[k + 1] && box(`[data-step="${props.rows[k + 1]!.index}"]`)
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
  wires.value = lines
}

const redraw = () => nextTick(() => requestAnimationFrame(drawWires))
watch(() => props.rows, redraw)
useResizeObserver(grid, redraw)
onMounted(redraw)
</script>

<template>
  <div class="@container">
    <div
      ref="grid"
      data-slot="docs-flow-grid"
      class="relative isolate grid gap-3 p-3 @2xl:grid-cols-(--flow-columns) @2xl:gap-x-3 @2xl:gap-y-4 @2xl:p-4"
      :style="{ '--flow-columns': `repeat(${props.lanes.length}, minmax(0, 1fr))` }"
    >
      <svg
        ref="wireLayer"
        class="pointer-events-none absolute inset-0 z-10 hidden size-full @2xl:block"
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
          v-for="(line, k) in wires"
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
        v-for="(lane, k) in props.lanes"
        :key="`bg-${lane.id}`"
        class="hidden rounded-lg border border-default @2xl:block"
        :class="KINDS[lane.kind].lane"
        :style="{ gridColumn: k + 1, gridRow: `1 / ${props.rows.length + 2}` }"
      />
      <div
        v-for="(lane, k) in props.lanes"
        :key="lane.id"
        class="z-20 hidden min-w-0 items-center gap-2 rounded-md px-3 py-2.5 text-sm font-semibold text-highlighted @2xl:mx-2 @2xl:mt-2 @2xl:flex"
        :class="KINDS[lane.kind].header"
        :style="{ gridColumn: k + 1, gridRow: 1 }"
      >
        <UIcon
          :name="KINDS[lane.kind].icon"
          class="size-4 shrink-0"
          :class="KINDS[lane.kind].color"
        />
        <span class="wrap-break-word">{{ lane.label }}</span>
      </div>

      <div
        v-for="row in props.rows"
        :key="row.index"
        class="grid min-w-0 gap-2 rounded-lg border border-default bg-default p-2 @2xl:contents @2xl:last:*:mb-2"
        :style="{ '--flow-row': row.row }"
      >
        <button
          type="button"
          class="relative z-20 flex min-w-0 cursor-pointer items-start gap-2 rounded-md border border-transparent bg-default px-3 py-2.5 text-start text-sm font-medium text-highlighted transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-primary @2xl:col-(--flow-column) @2xl:row-(--flow-row) @2xl:mx-2 @2xl:border-default"
          :class="{ 'border-primary ring-1 ring-primary': props.selected === row.index }"
          :style="{ '--flow-column': row.column }"
          :data-step="row.index"
          @click="emit('select', row.index)"
        >
          <span class="flex size-5 shrink-0 items-center justify-center rounded-full bg-elevated text-xs tabular-nums text-muted">{{ row.index + 1 }}</span>
          <span class="flex min-w-0 flex-1 flex-col items-start gap-1.5">
            <span
              v-if="props.lanes[row.column - 1]"
              class="rounded px-2 py-0.5 text-xs font-medium @2xl:hidden"
              :class="KINDS[props.lanes[row.column - 1]!.kind].header"
            >{{ props.lanes[row.column - 1]!.label }}</span>
            <span class="wrap-break-word">{{ row.title }}</span>
            <span
              v-if="row.failInside"
              class="rounded-full border border-error/40 bg-error/10 px-2 py-0.5 text-xs font-semibold text-error"
              :aria-label="`can fail: ${row.failInside}`"
            >✗ {{ row.failInside }}</span>
          </span>
        </button>
        <div
          v-for="cell in row.cells"
          :key="cell.key"
          class="z-20 mx-3 mb-1 flex min-w-0 items-center @2xl:col-(--flow-column) @2xl:row-(--flow-row) @2xl:mx-2 @2xl:mb-0"
          :class="cell.column < row.column ? '@2xl:justify-end' : 'justify-start'"
          :style="{ '--flow-column': cell.column }"
        >
          <button
            v-if="cell.kind === 'fail'"
            type="button"
            class="cursor-pointer rounded-full border border-error/40 bg-error/10 px-2 py-1 text-xs font-semibold text-error hover:bg-error/20 focus-visible:outline-2 focus-visible:outline-error"
            :data-cell="cell.key"
            :aria-label="`Step ${row.index + 1} can fail: ${cell.text}`"
            @click="emit('select', row.index)"
          >
            ✗ {{ cell.text }}
          </button>
          <span
            v-else
            class="min-w-0 rounded-md border px-2.5 py-1.5 text-xs wrap-break-word"
            :class="cell.noteKind === 'data' ? 'border-dashed border-warning/50 bg-default text-muted' : 'border-success/40 bg-success/10 font-medium text-success'"
            :data-cell="cell.key"
          >
            <span class="mb-0.5 block font-medium text-muted @2xl:hidden">{{ props.lanes[cell.column - 1]?.label }}</span>
            <span class="block">{{ cell.text }}</span>
            <!-- The exact request or rows, under the words: long paths break anywhere rather than overflow. -->
            <code
              v-if="cell.detail"
              class="mt-1 block font-mono text-[11px] leading-4 font-normal wrap-anywhere text-muted"
            >{{ cell.detail }}</code>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
