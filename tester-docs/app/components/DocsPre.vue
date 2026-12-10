<script setup lang="ts">
/**
 * A code block in a tester docs page (D295). A `mermaid` block is drawn as a diagram; every other
 * block is Nuxt UI's own ProsePre. The docs page passes this to ContentRenderer as `pre`, so the
 * swap is scoped to `/docs` instead of overriding the global prose component.
 *
 * Mermaid loads on demand (only pages with a diagram download it) and renders in the browser, like
 * the rest of `/docs` (`ssr: false`). `securityLevel: 'strict'` keeps the diagram text from adding
 * scripts or click handlers. The diagram draws again when the colour mode changes. A click on it,
 * or **Open**, shows it large in a modal that zooms and moves (D303).
 *
 * Code keeps its lines as written and scrolls sideways (D303). The button beside Copy formats it line
 * by line to the block's width (`formatDocsCode`); the header shows the file type's icon.
 * Shiki colours it at build time; a `[file.ts]` after the language gives the block its header.
 */
import { ProsePre } from '#components'

// Two possible roots (a diagram, or code): the block's own attributes go to the code explicitly.
// Its `class` carries Shiki's `shiki` class, which the colour rules need.
defineOptions({ inheritAttrs: false })
const attrs = useAttrs()

const props = defineProps<{
  code?: string
  language?: string
  filename?: string
  highlights?: number[]
  meta?: string
}>()

/**
 * The header's file icon. ProsePre reads the extension from the end of the name, but a docs block
 * names `path/file.ts → functionName()`, so the extension is read before the arrow. Names written
 * out in full, so the icon scan bundles them (`provider: 'none'`).
 */
const FILE_ICONS: Record<string, string> = {
  ts: 'i-vscode-icons-file-type-typescript',
  vue: 'i-vscode-icons-file-type-vue',
  js: 'i-vscode-icons-file-type-js',
  json: 'i-vscode-icons-file-type-json',
  sql: 'i-vscode-icons-file-type-sql',
}
const fileIcon = computed(() => {
  const path = props.filename?.split('→')[0]?.trim() ?? ''
  const extension = path.includes('.') ? path.split('.').pop()?.toLowerCase() : undefined
  return (extension && FILE_ICONS[extension]) || 'i-lucide-file-code'
})

/**
 * Lines stay as written by default (D303). The format button shows the code formatted line by line
 * to the block's width (`formatDocsCode`) and formats again when that width changes. Code it can't
 * format (another language, or a fragment no context parses) wraps at the edge instead.
 */
const block = ref<HTMLElement | null>(null)
const formatted = ref(false)
const formatting = ref(false)
const formattedHtml = ref<string | null>(null)
const canFormat = computed(() => FORMATTABLE_LANGUAGES.includes(props.language ?? ''))
let formatRun = 0
let printWidth = 0
let resizeObserver: ResizeObserver | null = null

/** How many characters of the code's font fit across the block, inside its padding. */
function charactersAcross() {
  const pre = block.value?.querySelector('pre')
  if (!pre) return 80
  const style = getComputedStyle(pre)
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return 80
  context.font = `${style.fontSize} ${style.fontFamily}`
  const characterWidth = context.measureText('0'.repeat(100)).width / 100
  const width = pre.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)
  return Math.max(40, Math.floor(width / characterWidth))
}

async function format() {
  const width = charactersAcross()
  if (width === printWidth && formattedHtml.value) return
  printWidth = width
  // A newer run (a resize, or the button pressed again) wins over a slower earlier one.
  const current = ++formatRun
  formatting.value = true
  try {
    const code = canFormat.value && props.code ? await formatDocsCode(props.code, width) : null
    const html = code === null ? null : await highlightDocsCode(code, props.language ?? 'ts')
    if (current !== formatRun) return
    formattedHtml.value = html
  }
  catch (error) {
    if (current !== formatRun) return
    console.error('Tester docs: a code block could not be formatted.', error)
    formattedHtml.value = null
  }
  finally {
    if (current === formatRun) formatting.value = false
  }
}

function toggleFormat() {
  formatted.value = !formatted.value
  if (!formatted.value) {
    formatRun++
    formatting.value = false
    resizeObserver?.disconnect()
    return
  }
  void format()
  if (block.value) {
    resizeObserver ??= new ResizeObserver(() => void format())
    resizeObserver.observe(block.value)
  }
}

onBeforeUnmount(() => resizeObserver?.disconnect())

const colorMode = useColorMode()
const diagramId = `docs-diagram-${useId()}`
const svg = ref('')
const failed = ref(false)
const zoomed = ref(false)
/** ```` ```mermaid [The scan] ```` names the diagram: the modal's title and the Open button's label. */
const diagramTitle = computed(() => props.filename || 'Diagram')
let renders = 0

/**
 * The docs' colours on Mermaid's `neo` look, through Nuxt UI's tokens, so a diagram matches the
 * page in light and dark (Mermaid scopes this to the diagram). Sequence diagrams: actors on the
 * panel colour, muted lines, and a `break` block (a failure: the flow stops there, flow docs Part 4)
 * in red; an `alt` (a choice) stays neutral.
 */
const DIAGRAM_CSS = `
  .actor { fill: var(--ui-bg-elevated); stroke: var(--ui-border-accented); }
  text.actor, text.actor > tspan { fill: var(--ui-text-highlighted); font-weight: 600; }
  .actor-line { stroke: var(--ui-border-accented); }
  .messageLine0, .messageLine1 { stroke: var(--ui-text-muted); }
  .messageText { fill: var(--ui-text); }
  #arrowhead path, .arrowheadPath { fill: var(--ui-text-muted); stroke: var(--ui-text-muted); }
  .loopLine { stroke: var(--ui-border-accented); }
  .labelBox { fill: var(--ui-bg-accented); stroke: var(--ui-border-accented); }
  .labelText, .labelText > tspan, .loopText, .loopText > tspan { fill: var(--ui-text-toned); }
  .docs-break .loopLine { stroke: var(--ui-error); stroke-opacity: 0.6; }
  .docs-break .labelBox { fill: color-mix(in oklab, var(--ui-error) 18%, var(--ui-bg)); stroke: var(--ui-error); }
  .docs-break .labelText, .docs-break .labelText > tspan,
  .docs-break .loopText, .docs-break .loopText > tspan { fill: var(--ui-error); font-weight: 600; }
  .note { fill: var(--ui-bg-elevated); stroke: var(--ui-border-accented); }
  .noteText, .noteText > tspan { fill: var(--ui-text); }
`

/**
 * Mermaid draws `break` and `alt` blocks alike; only the label's text tells them apart. Marks each
 * `break` group with `docs-break` for DIAGRAM_CSS. Only a class is added to Mermaid's sanitized SVG.
 */
function markBreaks(svgText: string) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml')
  let found = false
  for (const label of doc.querySelectorAll('.labelText')) {
    if (label.textContent?.trim() !== 'break') continue
    // The block's own group: the nearest one holding its lines (the label may sit in a group of its own).
    let group = label.parentElement
    while (group && !group.querySelector('.loopLine')) group = group.parentElement
    if (!group) continue
    group.classList.add('docs-break')
    found = true
  }
  return found ? new XMLSerializer().serializeToString(doc.documentElement) : svgText
}

async function draw() {
  if (props.language !== 'mermaid' || !props.code) return
  // A newer draw (another colour mode) wins over a slower earlier one.
  const current = ++renders
  try {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      // Mermaid's own modern look: rounded boxes, soft shadows, more room.
      look: 'neo',
      theme: colorMode.value === 'dark' ? 'neo-dark' : 'neo',
      fontFamily: 'inherit',
      // Readable at the page's width: Mermaid's defaults (14px, labels wrapped at 200px) drew
      // small boxes with three-line names.
      themeVariables: { fontSize: '16px' },
      themeCSS: DIAGRAM_CSS,
      flowchart: { wrappingWidth: 280 },
      // Sequence diagrams size their own text; no second row of actors at the bottom.
      sequence: { actorFontSize: 16, messageFontSize: 16, noteFontSize: 15, mirrorActors: false },
    })
    const result = await mermaid.render(`${diagramId}-${current}`, props.code)
    if (current !== renders) return
    svg.value = markBreaks(result.svg)
    failed.value = false
  }
  catch (error) {
    if (current !== renders) return
    // Shown on the page (the source below a warning) and in the console: a broken diagram must not
    // pass as an empty space.
    console.error('Tester docs: a diagram could not be drawn.', error)
    failed.value = true
  }
}

onMounted(draw)
watch(() => colorMode.value, draw)
</script>

<template>
  <figure
    v-if="props.language === 'mermaid' && !failed"
    class="my-5 rounded-md border border-default bg-default"
    data-slot="docs-diagram"
  >
    <figcaption class="flex items-center justify-between gap-2 border-b border-default px-4 py-2">
      <span class="text-sm text-default">{{ diagramTitle }}</span>
      <UButton
        icon="i-lucide-maximize"
        label="Open"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-haspopup="dialog"
        :aria-label="`Open ${diagramTitle} large`"
        @click="zoomed = true"
      />
    </figcaption>
    <!-- Mermaid's own output, sanitized by it under securityLevel 'strict'. -->
    <!-- eslint-disable vue/no-v-html -->
    <div
      class="w-full cursor-zoom-in overflow-x-auto p-4 [&_svg]:mx-auto [&_svg]:block [&_svg]:h-auto [&_svg]:max-w-full"
      @click="zoomed = true"
      v-html="svg"
    />
    <!-- eslint-enable vue/no-v-html -->
    <DocsDiagramModal
      v-model:open="zoomed"
      :svg="svg"
      :title="diagramTitle"
    />
  </figure>

  <template v-else>
    <UAlert
      v-if="failed"
      color="error"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="This diagram has a mistake and can't be drawn. Its text is below."
      class="my-5"
    />
    <!-- The group covers the whole block, buttons included: hovering either button keeps both shown. -->
    <div
      ref="block"
      class="group/code relative"
    >
      <ProsePre
        :code="props.code"
        :language="props.language"
        :filename="props.filename"
        :icon="fileIcon"
        :highlights="props.highlights"
        :meta="props.meta"
        :class="attrs.class"
        :ui="{
          base: formatted && !formattedHtml && !formatting ? 'whitespace-pre-wrap wrap-break-word' : 'whitespace-pre wrap-normal',
          header: 'pe-24',
          filename: 'min-w-0 wrap-anywhere',
          copy: 'lg:group-hover/code:opacity-100',
        }"
      >
        <!-- Shiki's output for our own docs code: it escapes the code, so no markup comes from the text. -->
        <!-- eslint-disable vue/no-v-html -->
        <code
          v-if="formatted && formattedHtml"
          v-html="formattedHtml"
        />
        <!-- eslint-enable vue/no-v-html -->
        <slot v-else />
      </ProsePre>
      <!-- Beside ProsePre's copy button (top-[11px] end-[11px], 28px wide), shown the same way. -->
      <UButton
        :icon="formatted ? 'i-lucide-text' : 'i-lucide-wrap-text'"
        color="neutral"
        variant="outline"
        size="sm"
        :loading="formatting"
        :aria-label="formatted ? 'Show the code as written' : 'Format the code line by line'"
        :aria-pressed="formatted"
        class="absolute top-2.75 end-11.75 transition lg:opacity-0 lg:group-hover/code:opacity-100 lg:focus-visible:opacity-100"
        @click="toggleFormat"
      />
    </div>
  </template>
</template>
