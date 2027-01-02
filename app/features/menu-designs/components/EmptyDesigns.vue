<script setup lang="ts">
/** No design yet (D345): the templates, already filled with the cafe's menu, to start from. */
import type { DesignTemplate } from '#shared/contracts/menu-designs'
import { DESIGN_TEMPLATES } from '#shared/contracts/menu-designs'
import { useNewDesign } from '../composables/useNewDesign'
import TemplatePreviews from './TemplatePreviews.vue'

const emit = defineEmits<{ choose: [template: DesignTemplate] }>()
const { index, qr, fill, refill, error, retry } = useNewDesign()
</script>

<template>
  <div class="mx-auto w-full max-w-3xl space-y-6 py-6">
    <div class="space-y-1 text-center">
      <p class="font-medium text-highlighted">
        Make your first menu
      </p>
      <p class="text-sm text-default">
        Choose a template. It is already filled with your menu, and you can change everything on it.
      </p>
    </div>
    <ApiErrorAlert
      v-if="error"
      :error="error"
      title="Could not load your menu"
      @retry="retry()"
    />
    <TemplatePreviews
      v-else
      :templates="DESIGN_TEMPLATES"
      :fill="fill"
      :refill="refill"
      :index="index"
      :qr="qr"
      class="max-sm:grid-cols-2 lg:grid-cols-3"
      @choose="emit('choose', $event)"
    />
  </div>
</template>
