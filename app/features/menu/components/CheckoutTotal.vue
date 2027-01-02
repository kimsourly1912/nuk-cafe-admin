<script setup lang="ts">
/** The total and Place order (D345): at the bottom of a phone, in the second column from `lg`. Only one shows. */
defineProps<{
  /** In cents; absent until the server priced the order. */
  totalMinor?: number
  /** What it was before a price changed. */
  oldTotalMinor?: number
  action: { label: string, disabled: boolean, loading: boolean }
  /** Why the button is off. */
  note?: string
}>()
const emit = defineEmits<{ place: [] }>()
</script>

<template>
  <div class="space-y-2.5">
    <p class="flex items-baseline justify-between gap-3 text-highlighted">
      <span class="font-semibold">Total</span>
      <USkeleton
        v-if="totalMinor === undefined"
        class="h-7 w-20"
      />
      <span v-else>
        <s
          v-if="oldTotalMinor !== undefined"
          class="me-1.5 text-sm text-muted"
        ><span class="sr-only">was </span>{{ formatMinor(oldTotalMinor) }}</s>
        <span class="text-2xl/7 font-bold tabular-nums">{{ formatMinor(totalMinor) }}</span>
      </span>
    </p>
    <UButton
      :label="action.label"
      size="lg"
      block
      :disabled="action.disabled"
      :loading="action.loading"
      @click="emit('place')"
    />
    <p
      v-if="note"
      class="text-center text-sm text-balance text-muted"
    >
      {{ note }}
    </p>
  </div>
</template>
