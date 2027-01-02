<script setup lang="ts">
/**
 * The order's four steps with their icons (Pay, then Paid → Preparing → Ready → Picked up; D114,
 * D343): the line fills as it goes, a finished step has a check, and each says when it happened. Not
 * shown for a cancelled order.
 */
import type { Order } from '#shared/contracts/orders'
import { trackerSteps } from '../utils/order'

const props = defineProps<{ order: Pick<Order, 'status' | 'paidAt' | 'readyAt' | 'completedAt'> }>()
const steps = computed(() => trackerSteps(props.order))
const stateText = { done: 'done', current: 'now', upcoming: 'not yet' } as const
</script>

<template>
  <ol
    class="grid grid-cols-4"
    aria-label="Progress"
  >
    <li
      v-for="(step, index) in steps"
      :key="index"
      class="relative flex flex-col items-center gap-1 text-center"
      :aria-current="step.state === 'current' ? 'step' : undefined"
    >
      <!-- The line to the previous step, behind the circles: it fills when this step is reached. -->
      <span
        v-if="index > 0"
        class="absolute top-4.5 right-1/2 h-0.5 w-full -translate-y-1/2 overflow-hidden bg-accented"
        aria-hidden="true"
      >
        <span
          class="absolute inset-0 origin-left bg-primary transition-transform duration-700 ease-move motion-reduce:transition-none"
          :class="step.state === 'upcoming' && 'scale-x-0'"
        />
        <!-- Light running along the line into the current step (off for reduced motion). -->
        <span
          v-if="step.state === 'current'"
          class="absolute inset-y-0 start-0 w-1/2 bg-linear-to-r from-transparent via-primary-200 to-transparent motion-safe:animate-line-flow"
        />
      </span>
      <span
        class="relative z-10 flex size-9 items-center justify-center rounded-full"
        :class="{
          'bg-primary text-inverted': step.state === 'done',
          'bg-primary text-inverted ring-4 ring-primary/25': step.state === 'current',
          'border border-accented bg-default text-dimmed': step.state === 'upcoming',
        }"
        aria-hidden="true"
      >
        <!-- A soft ping out of the current step (off for reduced motion). -->
        <span
          v-if="step.state === 'current'"
          class="absolute inset-0 rounded-full bg-primary/50 motion-safe:animate-soft-ping"
        />
        <UIcon
          :name="step.state === 'done' ? 'i-lucide-check' : step.icon"
          class="relative size-5"
        />
      </span>
      <span
        class="text-xs"
        :class="step.state === 'upcoming' ? 'text-muted' : 'font-medium text-highlighted'"
      >
        {{ step.label }}<span class="sr-only">: {{ stateText[step.state] }}</span>
      </span>
      <time
        v-if="step.at && step.state !== 'upcoming'"
        :datetime="step.at"
        class="text-xs text-muted tabular-nums"
      >{{ formatTime(step.at) }}</time>
    </li>
  </ol>
</template>
