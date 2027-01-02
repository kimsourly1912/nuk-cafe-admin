<script setup lang="ts">
/** The letters, each shown in its own (D345). */
import type { DesignFont } from '#shared/contracts/menu-designs'
import { DESIGN_FONTS } from '#shared/contracts/menu-designs'
import { fontFamily, FONTS } from '../utils/design'

const { label = 'Letters' } = defineProps<{ label?: string }>()
const font = defineModel<DesignFont>({ required: true })
</script>

<template>
  <div
    role="group"
    :aria-label="label"
  >
    <p
      class="mb-2 text-sm font-medium text-default"
      aria-hidden="true"
    >
      {{ label }}
    </p>
    <div class="grid grid-cols-3 gap-2">
      <UButton
        v-for="value in DESIGN_FONTS"
        :key="value"
        color="neutral"
        :variant="value === font ? 'solid' : 'outline'"
        class="justify-center"
        :aria-pressed="value === font"
        :aria-label="value === 'khmer' ? 'Khmer' : undefined"
        @click="font = value"
      >
        <span :style="{ fontFamily: fontFamily(value) }">{{ FONTS[value].label }}</span>
      </UButton>
    </div>
  </div>
</template>
