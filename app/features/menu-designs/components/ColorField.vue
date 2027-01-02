<script setup lang="ts">
/** A color in a design (D345): the design's own three, a few plain ones, any other, or none. */
import type { DesignPalette } from '#shared/contracts/menu-designs'
import { cssColor, PALETTES, PLAIN_COLORS, wordsOn } from '../utils/design'

const { palette, label, none = false } = defineProps<{ label: string, palette: DesignPalette, none?: boolean }>()
/** `'1'`–`'3'`, `#rrggbb` or `none`. */
const color = defineModel<string>({ required: true })
const emit = defineEmits<{ commit: [] }>()

const choices = computed(() => [
  ...(['1', '2', '3'] as const).map((value, i) => ({ value, label: `${PALETTES[palette].label} ${i + 1}` })),
  ...PLAIN_COLORS,
])
const custom = computed(() => color.value !== 'none' && !choices.value.some(choice => choice.value === color.value))
const hex = computed(() => (color.value === 'none' ? '#ffffff' : cssColor(color.value, palette)))

function choose(value: string) {
  color.value = value
  emit('commit')
}
/** What is being typed; kept only once it is a whole color. */
const typed = ref(hex.value)
watch(hex, value => typed.value = value)
function pick(value: string | undefined) {
  const next = value?.trim().toLowerCase() ?? ''
  if (/^#[0-9a-f]{6}$/.test(next) && next !== hex.value) color.value = next
}
</script>

<template>
  <fieldset>
    <legend class="mb-2 text-sm font-medium text-default">
      {{ label }}
    </legend>
    <div class="flex flex-wrap gap-2">
      <button
        v-if="none"
        type="button"
        class="grid size-8 place-items-center rounded-full border border-accented bg-default text-muted aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inverted"
        :aria-pressed="color === 'none'"
        :aria-label="`${label}: none`"
        @click="choose('none')"
      >
        <UIcon
          name="i-lucide-ban"
          class="size-5"
        />
      </button>
      <button
        v-for="choice in choices"
        :key="choice.value"
        type="button"
        class="grid size-8 place-items-center rounded-full border border-accented aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inverted"
        :style="{ background: cssColor(choice.value, palette), color: wordsOn(cssColor(choice.value, palette)) }"
        :aria-pressed="color === choice.value"
        :aria-label="`${label}: ${choice.label}`"
        @click="choose(choice.value)"
      >
        <UIcon
          v-if="color === choice.value"
          name="i-lucide-check"
          class="size-4"
        />
      </button>
      <UPopover @update:open="open => !open && emit('commit')">
        <button
          type="button"
          class="any-color grid size-8 place-items-center rounded-full border border-accented aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inverted"
          :aria-pressed="custom"
          :aria-label="`${label}: any color`"
        >
          <span class="grid size-5 place-items-center rounded-full bg-default text-highlighted">
            <UIcon
              :name="custom ? 'i-lucide-check' : 'i-lucide-plus'"
              class="size-4"
            />
          </span>
        </button>
        <template #content>
          <div class="flex w-60 flex-col gap-3 p-3">
            <UColorPicker
              :model-value="hex"
              format="hex"
              class="self-center"
              @update:model-value="pick"
            />
            <UInput
              v-model="typed"
              :aria-label="`${label}: color code`"
              maxlength="7"
              autocomplete="off"
              spellcheck="false"
              @update:model-value="pick(String($event))"
              @blur="emit('commit')"
            />
          </div>
        </template>
      </UPopover>
    </div>
  </fieldset>
</template>

<style scoped>
.any-color {
  background: conic-gradient(#e5484d, #f5d90a, #46a758, #0090ff, #8e4ec6, #e5484d);
}
</style>
