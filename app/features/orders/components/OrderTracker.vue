<script setup lang="ts">
/**
 * The order's four steps with their icons (Pay, then Paid → Preparing → Ready → Picked up; D114, D343,
 * D345): a finished step is green with a check, and the line from it. The step that just became current
 * pops. Not shown for a cancelled order.
 */
import type { Order } from '#shared/contracts/orders'
import { trackerSteps } from '../utils/order'

const props = defineProps<{ order: Pick<Order, 'status'> }>()
const steps = computed(() => trackerSteps(props.order))
const stateText = { done: 'done', current: 'now', upcoming: 'not yet' } as const

const list = useTemplateRef<HTMLElement>('list')
watch(() => props.order.status, () => {
  glide(list.value?.querySelector('[aria-current] [data-circle]'), popFrames({ from: 0.6, over: 1.15, at: 0.6 }), 420)
}, { flush: 'post' })
</script>

<template>
  <ol
    ref="list"
    class="grid grid-cols-4"
    aria-label="Progress"
  >
    <li
      v-for="(step, index) in steps"
      :key="index"
      class="relative flex flex-col items-center gap-1 text-center"
      :aria-current="step.state === 'current' ? 'step' : undefined"
    >
      <!-- The line from the step before, between the circles: green once that step is done. -->
      <span
        v-if="index > 0"
        class="absolute top-4.5 -left-[calc(50%-1.375rem)] h-0.5 w-[calc(100%-2.75rem)]"
        :class="steps[index - 1]?.state === 'done' ? 'bg-success' : 'bg-accented'"
        aria-hidden="true"
      />
      <span
        data-circle
        class="flex size-9.5 items-center justify-center rounded-full"
        :class="{
          'bg-success/15 text-success': step.state === 'done',
          'bg-primary text-inverted ring-4 ring-primary/20': step.state === 'current',
          'bg-default text-muted ring ring-inset ring-default': step.state === 'upcoming',
        }"
        aria-hidden="true"
      >
        <UIcon
          :name="step.state === 'done' ? 'i-lucide-check' : step.icon"
          class="size-5"
        />
      </span>
      <span
        class="text-sm"
        :class="step.state === 'current' ? 'font-semibold text-highlighted' : 'text-muted'"
      >
        {{ step.label }}<span class="sr-only">: {{ stateText[step.state] }}</span>
      </span>
    </li>
  </ol>
</template>
