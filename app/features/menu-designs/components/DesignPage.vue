<script setup lang="ts">
/**
 * A design's page, 1000px wide (D346): the one drawing behind the editor, the small previews, Print
 * and the downloaded files. Whoever shows it scales it (`ScaledPage`).
 */
import type { MenuDesignContent } from '#shared/contracts/menu-designs'
import type { QrImage } from '~/utils/qr-code'
import { cssColor, fontFamily, pageHeight } from '../utils/design'
import type { PaperIndex } from '../utils/menu-view'
import PageThing from './PageThing.vue'
import './design-page.css'

defineProps<{ design: MenuDesignContent, index: PaperIndex, qr: QrImage | null }>()
</script>

<template>
  <div
    class="menu-page"
    :style="{ 'height': `${pageHeight(design.size) * 10}px`, 'background': cssColor(design.background, design.palette), '--page-font': fontFamily('plain') }"
  >
    <PageThing
      v-for="thing in design.things"
      :key="thing.id"
      :thing="thing"
      :palette="design.palette"
      :index="index"
      :qr="qr"
    />
  </div>
</template>
