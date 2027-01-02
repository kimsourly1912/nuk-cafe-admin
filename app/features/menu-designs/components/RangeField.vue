<script setup lang="ts">
/** A number in the panel (D346): a slider to try it, and the number to type it. One undo step, when let go. */
const { min, max, step = 1 } = defineProps<{ label: string, min: number, max: number, step?: number }>()
const value = defineModel<number>({ required: true })
const emit = defineEmits<{ commit: [] }>()

const set = (next: number | null | undefined) => {
  if (typeof next === 'number' && Number.isFinite(next)) value.value = Math.min(max, Math.max(min, next))
}
/** The slider's nearest stop, where a dragged thing is between two. */
const shown = computed(() => Math.min(max, Math.max(min, value.value)))
</script>

<template>
  <div class="space-y-1.5">
    <div class="flex items-center justify-between gap-2">
      <span class="text-sm font-medium text-default">{{ label }}</span>
      <UInputNumber
        :model-value="Math.round(value * 100) / 100"
        :min="min"
        :max="max"
        :step="step"
        :step-snapping="false"
        :aria-label="label"
        :increment="false"
        :decrement="false"
        size="sm"
        class="w-16"
        @update:model-value="next => { set(next); emit('commit') }"
      />
    </div>
    <USlider
      :model-value="shown"
      :min="min"
      :max="max"
      :step="step"
      :aria-label="`${label} slider`"
      class="py-2"
      @update:model-value="next => set(Array.isArray(next) ? next[0] : next)"
      @change="emit('commit')"
    />
  </div>
</template>
