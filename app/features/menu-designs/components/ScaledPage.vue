<script setup lang="ts">
/** A design's page shown `width` pixels wide. */
import type { MenuDesignContent } from '#shared/contracts/menu-designs'
import type { QrImage } from '~/utils/qr-code'
import { pageHeight } from '../utils/design'
import type { PaperIndex } from '../utils/menu-view'
import DesignPage from './DesignPage.vue'

defineProps<{ design: MenuDesignContent, index: PaperIndex, qr: QrImage | null, width: number }>()
</script>

<template>
  <div
    class="overflow-hidden"
    :style="{ width: `${width}px`, height: `${width * pageHeight(design.size) / 100}px` }"
  >
    <DesignPage
      :design="design"
      :index="index"
      :qr="qr"
      :style="{ transform: `scale(${width / 1000})`, transformOrigin: '0 0' }"
    />
  </div>
</template>
