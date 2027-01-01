<script setup lang="ts">
/** The total of the order being made and "Create order", with why it was refused (D340). */
import type { CreateFailure } from '../utils/new-order'

const props = defineProps<{
  totalMinor: number
  /** What promotions take off, already out of the total. */
  savingsMinor: number
  /** Why no order can be made now. */
  blocked?: string
  /** Everything in it can be ordered. */
  ready: boolean
  failure: { readonly kind: CreateFailure, readonly message: string } | null
  sending: boolean
}>()
const emit = defineEmits<{ create: [] }>()

// Without an answer the order may be made already: trying again stays possible whatever changed since.
const lost = computed(() => props.failure?.kind === 'lost')
</script>

<template>
  <div class="w-full space-y-3">
    <!-- Stays while trying again (ui.md §17), and is replaced by the next answer. -->
    <div
      v-if="failure"
      role="alert"
    >
      <UAlert
        :color="lost ? 'error' : 'warning'"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="failure.message"
      />
    </div>
    <p
      v-if="savingsMinor"
      class="flex items-center justify-between text-sm text-muted"
    >
      <span>Promotions take off</span>
      <span class="tabular-nums">{{ formatMinor(savingsMinor) }}</span>
    </p>
    <div class="flex items-baseline justify-between">
      <span class="font-semibold text-highlighted">Total</span>
      <span class="text-lg font-semibold tabular-nums text-highlighted">{{ formatMinor(totalMinor) }}</span>
    </div>
    <UButton
      :label="lost ? 'Try again' : `Create order · ${formatMinor(totalMinor)}`"
      size="lg"
      block
      :loading="sending"
      :disabled="sending || (!lost && (!ready || !!blocked))"
      @click="emit('create')"
    />
    <p
      v-if="blocked"
      class="text-center text-sm text-muted"
    >
      {{ blocked }}
    </p>
  </div>
</template>
