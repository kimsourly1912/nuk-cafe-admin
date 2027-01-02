<script setup lang="ts">
/**
 * A quantity: − the number + in a pill (owner, 2026-10-02, D128), Nuxt UI buttons and input. The
 * number never leaves `min`–`max`; − is disabled at `min`, + at `max`.
 *
 * Touch screens get no keyboard and no cursor: the field has `inputmode="none"` and, where the main
 * pointer is coarse (`pointer-coarse:`), ignores taps, so nothing pops up and no caret shows (− and +
 * are the way there); with a keyboard (a computer) a number can still
 * be typed, applied on Enter or on leaving the field, and ↑ / ↓ step it. The attribute is the same
 * for every visitor, so the server-rendered menu needs no width check.
 *
 * The number is a strip of digits that glides to the new one (`RollingNumber`, D345) over the field
 * (`aria-hidden`, no pointer), whose own text is transparent. Focusing the field (a computer) hides the
 * strip and shows the text to type in.
 *
 * On a customer's screens (D345) it's a soft pill with round 34px buttons: a light −, a solid +, and a
 * red bin at 1 where − removes (`min` 0). The workspaces keep the thin outlined one.
 *
 * @example
 * <QuantityStepper v-model="quantity" :max="LINE_MAX_QUANTITY" label="Iced Latte" />
 */
const props = withDefaults(defineProps<{
  /** What is being counted, for the buttons' and the field's names: "Iced Latte". */
  label: string
  min?: number
  max?: number
  disabled?: boolean
  size?: 'sm' | 'md'
}>(), { min: 1, max: 99, size: 'md' })

const quantity = defineModel<number>({ required: true })

/** What the field shows while typing; the model changes on Enter or blur. */
const draft = ref(String(quantity.value))
watch(quantity, (value) => {
  draft.value = String(value)
})

function set(value: number) {
  const next = Math.min(Math.max(Math.round(value), props.min), props.max)
  draft.value = String(next)
  if (next !== quantity.value) quantity.value = next
}

/** − takes the last one away. */
const removes = computed(() => props.min === 0 && quantity.value === 1)
/** A customer's round buttons: light −, solid +. */
const ROUND = 'rounded-full in-data-customer:size-8.5 in-data-customer:justify-center in-data-customer:motion-safe:not-disabled:active:scale-90'

/** A typed number, kept within the limits; anything else goes back to the current quantity. */
function commit() {
  const typed = draft.value.trim()
  if (/^\d+$/.test(typed)) set(Number(typed))
  else draft.value = String(quantity.value)
}
</script>

<template>
  <div
    class="inline-flex items-center gap-0.5 rounded-full border border-default bg-default p-0.5 in-data-customer:border-0 in-data-customer:bg-accented in-data-customer:p-[3px]"
    :class="{ 'opacity-75': disabled }"
  >
    <UButton
      :icon="removes ? 'i-lucide-trash-2' : 'i-lucide-minus'"
      color="neutral"
      variant="ghost"
      :size="size"
      square
      :class="[ROUND, removes
        ? 'in-data-customer:bg-error/15 in-data-customer:text-error in-data-customer:hover:bg-error/25'
        : 'in-data-customer:bg-default in-data-customer:hover:bg-default/75']"
      :disabled="disabled || quantity <= min"
      :aria-label="removes ? `Remove ${label}` : `Decrease quantity of ${label}`"
      @click="set(quantity - 1)"
    />
    <div class="group relative">
      <UInput
        v-model="draft"
        type="text"
        inputmode="none"
        enterkeyhint="done"
        autocomplete="off"
        variant="none"
        :size="size"
        :disabled="disabled"
        :aria-label="`Quantity of ${label}`"
        class="w-9"
        :ui="{ base: 'px-0 text-center tabular-nums font-medium text-transparent focus:text-highlighted pointer-coarse:pointer-events-none pointer-coarse:select-none pointer-coarse:caret-transparent' }"
        @keydown.enter.prevent="commit"
        @keydown.up.prevent="set(quantity + 1)"
        @keydown.down.prevent="set(quantity - 1)"
        @blur="commit"
      />
      <!-- The number shown: the field's text is transparent until focused (typing on a computer) -->
      <span
        aria-hidden="true"
        class="pointer-events-none absolute inset-0 grid place-items-center font-medium text-highlighted group-has-[input:focus]:invisible in-data-customer:text-base/6 in-data-customer:font-bold"
        :class="size === 'sm' ? 'text-sm/4' : 'text-base/5'"
      >
        <RollingNumber
          :value="quantity"
          class="text-center"
        />
      </span>
    </div>
    <UButton
      icon="i-lucide-plus"
      color="neutral"
      variant="ghost"
      :size="size"
      square
      :class="[ROUND, 'in-data-customer:not-disabled:bg-primary in-data-customer:not-disabled:text-inverted in-data-customer:not-disabled:hover:bg-(--ui-text-primary)']"
      :disabled="disabled || quantity >= max"
      :aria-label="`Increase quantity of ${label}`"
      @click="set(quantity + 1)"
    />
  </div>
</template>
