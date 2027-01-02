<script setup lang="ts">
/**
 * The design on paper, by the browser's own Print (D111): real text, sharper than the files. It is
 * outside the app's page, hidden until `print()`, and then the only thing printed, on the design's
 * own paper size.
 */
import { useEventListener } from '@vueuse/core'
import type { MenuDesignContent } from '#shared/contracts/menu-designs'
import type { QrImage } from '~/utils/qr-code'
import { SIZES } from '../utils/design'
import type { PaperIndex } from '../utils/menu-view'
import ScaledPage from './ScaledPage.vue'

const props = defineProps<{ design: MenuDesignContent, index: PaperIndex, qr: QrImage | null }>()

const sheet = useTemplateRef('sheet')
/** CSS counts 96 pixels to the inch on paper. A hair under, or rounding adds an empty second sheet. */
const width = computed(() => SIZES[props.design.size].widthMm / 25.4 * 96 * 0.9995)

let paper: HTMLStyleElement | undefined
function clear() {
  paper?.remove()
  paper = undefined
  delete document.documentElement.dataset.printingDesign
}

async function print() {
  await document.fonts.ready
  await Promise.allSettled([...sheet.value?.querySelectorAll('img') ?? []].map(image => image.decode()))
  clear()
  const { widthMm, heightMm } = SIZES[props.design.size]
  paper = document.createElement('style')
  paper.textContent = `@page { size: ${widthMm}mm ${heightMm.toFixed(2)}mm; margin: 0; }`
  document.head.append(paper)
  document.documentElement.dataset.printingDesign = ''
  window.print()
}
// Not after `print()` returns: a phone's Print is still reading the page then.
useEventListener(() => window, 'afterprint', clear)
onBeforeUnmount(clear)

defineExpose({ print })
</script>

<template>
  <Teleport to="body">
    <div
      ref="sheet"
      class="design-sheet"
      aria-hidden="true"
    >
      <ScaledPage
        :design="design"
        :index="index"
        :qr="qr"
        :width="width"
      />
    </div>
  </Teleport>
</template>

<style>
.design-sheet {
  display: none;
}

@media print {
  [data-printing-design] body > :not(.design-sheet) {
    display: none !important;
  }
  [data-printing-design] .design-sheet {
    display: block;
  }
}
</style>
