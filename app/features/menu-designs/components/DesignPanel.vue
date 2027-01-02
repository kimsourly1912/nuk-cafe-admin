<script setup lang="ts">
/** The page itself (D345): its colors, its size, and the branch its QR code opens. */
import type { DesignSize } from '#shared/contracts/menu-designs'
import { DESIGN_PALETTES, DESIGN_SIZES } from '#shared/contracts/menu-designs'
import { PALETTES, SIZES } from '../utils/design'
import { useStudio } from '../composables/useStudioContext'
import ColorField from './ColorField.vue'

defineProps<{ branches: { label: string, value: string }[] }>()
const branchId = defineModel<string>('branchId', { required: true })
const emit = defineEmits<{ size: [size: DesignSize] }>()

const { editor } = useStudio()
const { design } = editor
const background = computed({
  get: () => design.value.background,
  set: value => editor.preview({ ...design.value, background: value, untouched: false }),
})
</script>

<template>
  <div
    role="group"
    aria-label="Design colors"
  >
    <p
      class="mb-2 text-sm font-medium text-default"
      aria-hidden="true"
    >
      Design colors
    </p>
    <div class="flex flex-wrap gap-3">
      <button
        v-for="palette in DESIGN_PALETTES"
        :key="palette"
        type="button"
        class="grid size-10 place-items-center rounded-full border border-accented text-white aria-pressed:outline-2 aria-pressed:outline-offset-2 aria-pressed:outline-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-inverted"
        :style="{ background: `linear-gradient(135deg, ${PALETTES[palette].colors[1]} 60%, ${PALETTES[palette].colors[2]} 60%)` }"
        :aria-pressed="palette === design.palette"
        :aria-label="PALETTES[palette].label"
        @click="editor.change({ ...design, palette }, true)"
      >
        <UIcon
          v-if="palette === design.palette"
          name="i-lucide-check"
          class="size-4"
        />
      </button>
    </div>
  </div>

  <ColorField
    v-model="background"
    label="Background"
    :palette="design.palette"
    @commit="editor.commit()"
  />

  <div
    role="group"
    aria-label="Size"
  >
    <p
      class="mb-2 text-sm font-medium text-default"
      aria-hidden="true"
    >
      Size
    </p>
    <div class="grid grid-cols-2 gap-2">
      <button
        v-for="size in DESIGN_SIZES"
        :key="size"
        type="button"
        class="rounded-lg border border-default px-3 py-2 text-start text-sm font-medium text-highlighted transition-colors hover:bg-elevated aria-pressed:border-primary aria-pressed:bg-primary/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        :aria-pressed="size === design.size"
        @click="emit('size', size)"
      >
        {{ SIZES[size].label }}
        <span class="block font-normal text-default">{{ SIZES[size].hint }}</span>
      </button>
    </div>
  </div>

  <UFormField
    v-if="branches.length > 1"
    label="Branch"
    help="Whose address and hours the templates print, and whose menu the QR code is for."
    :ui="{ help: 'text-default' }"
  >
    <RecordSelect
      v-model="branchId"
      :items="branches"
      noun="branches"
      class="w-full"
    />
  </UFormField>
</template>
