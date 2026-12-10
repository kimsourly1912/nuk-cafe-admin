<script setup lang="ts">
import { flowArt } from '../flow-art'

/**
 * A flow's larger drawing in the page's text (D304), written `:docs-flow-figure{art="table-qr" name="code"}`:
 * the figure `name` of the flow pictures `art` (`tester-docs/app/flow-art/`). A click, or **Open**,
 * shows it in the zoom modal like a diagram. An unknown name shows a warning, never an empty space.
 */
const props = defineProps<{ art: string, name: string }>()

const figure = computed(() => flowArt[props.art]?.figures?.[props.name])
const svg = computed(() => {
  const found = figure.value
  return found ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${found.size[0]} ${found.size[1]}">${found.draw()}</svg>` : ''
})
const open = ref(false)
</script>

<template>
  <figure
    v-if="figure"
    class="not-prose my-5 rounded-md border border-default bg-default"
  >
    <figcaption class="flex items-center justify-between gap-2 border-b border-default px-4 py-2">
      <span class="text-sm text-default">{{ figure.title }}</span>
      <UButton
        icon="i-lucide-maximize"
        label="Open"
        color="neutral"
        variant="ghost"
        size="sm"
        aria-haspopup="dialog"
        :aria-label="`Open ${figure.title} large`"
        @click="open = true"
      />
    </figcaption>
    <!-- Our own drawing (flow-art), never text a visitor typed. -->
    <!-- eslint-disable vue/no-v-html -->
    <div
      class="cursor-zoom-in p-4 [&_svg]:block [&_svg]:h-auto [&_svg]:w-full"
      role="img"
      :aria-label="figure.label"
      @click="open = true"
      v-html="svg"
    />
    <!-- eslint-enable vue/no-v-html -->
    <DocsDiagramModal
      v-model:open="open"
      :svg="svg"
      :title="figure.title"
    />
  </figure>
  <UAlert
    v-else
    color="error"
    variant="subtle"
    icon="i-lucide-triangle-alert"
    :title="`No drawing named '${props.name}' in '${props.art}'.`"
    class="my-5"
  />
</template>
