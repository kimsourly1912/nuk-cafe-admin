<script setup lang="ts">
import type { FlowArt } from '../flow-art'

/**
 * One step of a flow map, opened in a side panel (D304): its drawing, then the step's own Markdown
 * from the page's source (`flowStepBodies`); the page itself doesn't show the journey, so this panel
 * is where a step is read. Previous and next (or the arrow keys) walk the flow.
 */
interface PanelStep { id: string, title: string, lane: string }

const props = defineProps<{ steps: PanelStep[], bodies: FlowStepBody[], laneLabels: Record<string, string>, art?: FlowArt }>()
const index = defineModel<number | null>('index', { default: null })

const open = computed({
  get: () => index.value !== null,
  set: (isOpen) => {
    if (!isOpen) index.value = null
  },
})

const step = computed(() => (index.value === null ? undefined : props.steps[index.value]))
const body = computed(() => (index.value === null ? undefined : props.bodies[index.value]))
const content = computed(() => ({ body: { type: 'minimark', value: body.value?.nodes ?? [] } }))
const drawing = computed(() => (step.value ? props.art?.steps[step.value.id]?.() : undefined))
const description = computed(() => (index.value === null || !step.value
  ? ''
  : `Step ${index.value + 1} of ${props.steps.length} · ${props.laneLabels[step.value.lane] ?? step.value.lane}`))

function go(delta: number) {
  if (index.value === null) return
  const next = index.value + delta
  if (next >= 0 && next < props.steps.length) index.value = next
}

defineShortcuts({
  arrowleft: () => go(-1),
  arrowright: () => go(1),
})
</script>

<template>
  <USlideover
    v-model:open="open"
    :title="step?.title ?? ''"
    :description="description"
    :ui="{ content: 'sm:max-w-xl', body: 'flex flex-col gap-4' }"
  >
    <template #body>
      <!-- eslint-disable vue/no-v-html -->
      <svg
        v-if="drawing"
        viewBox="0 0 360 150"
        class="w-full shrink-0 rounded-md border border-default bg-elevated"
        role="img"
        :aria-label="`Drawing of step ${(index ?? 0) + 1}`"
        v-html="drawing"
      />
      <!-- eslint-enable vue/no-v-html -->
      <ContentRenderer
        v-if="body"
        :value="content"
        :components="docsProseComponents"
      />
    </template>

    <template #footer>
      <div class="flex w-full flex-wrap items-center gap-2">
        <UButton
          icon="i-lucide-arrow-left"
          label="Previous"
          color="neutral"
          variant="outline"
          :disabled="!index"
          @click="go(-1)"
        />
        <UButton
          trailing-icon="i-lucide-arrow-right"
          label="Next"
          color="neutral"
          variant="outline"
          :disabled="index === null || index >= steps.length - 1"
          @click="go(1)"
        />
      </div>
    </template>
  </USlideover>
</template>
