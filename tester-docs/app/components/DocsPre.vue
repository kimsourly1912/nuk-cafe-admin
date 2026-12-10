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
 * Code keeps its lines whole and scrolls sideways (D303): wrapped code reads as different code.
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

const colorMode = useColorMode()
const diagramId = `docs-diagram-${useId()}`
const svg = ref('')
const failed = ref(false)
const zoomed = ref(false)
/** ```` ```mermaid [The scan] ```` names the diagram: the modal's title and the Open button's label. */
const diagramTitle = computed(() => props.filename || 'Diagram')
let renders = 0

async function draw() {
  if (props.language !== 'mermaid' || !props.code) return
  // A newer draw (another colour mode) wins over a slower earlier one.
  const current = ++renders
  try {
    const { default: mermaid } = await import('mermaid')
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      theme: colorMode.value === 'dark' ? 'dark' : 'neutral',
      fontFamily: 'inherit',
      // Readable at the page's width: Mermaid's defaults (14px, labels wrapped at 200px) drew
      // small boxes with three-line names.
      themeVariables: { fontSize: '16px' },
      flowchart: { wrappingWidth: 280 },
      // Sequence diagrams size their own text; no second row of actors at the bottom.
      sequence: { actorFontSize: 16, messageFontSize: 16, noteFontSize: 15, mirrorActors: false },
    })
    const result = await mermaid.render(`${diagramId}-${current}`, props.code)
    if (current !== renders) return
    svg.value = result.svg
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
    <ProsePre
      :code="props.code"
      :language="props.language"
      :filename="props.filename"
      :highlights="props.highlights"
      :meta="props.meta"
      :class="attrs.class"
      :ui="{ base: 'whitespace-pre wrap-normal' }"
    >
      <slot />
    </ProsePre>
  </template>
</template>
