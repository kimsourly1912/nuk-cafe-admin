<script setup lang="ts">
/** One thing on a design's page (D345). Text goes in as text; nothing here reads HTML. */
import type { CSSProperties } from 'vue'
import type { DesignPalette, DesignThing } from '#shared/contracts/menu-designs'
import type { QrImage } from '~/utils/qr-code'
import { cssColor, fontFamily, FONTS, hasKhmer } from '../utils/design'
import type { PaperIndex } from '../utils/menu-view'
import MenuBlock from './MenuBlock.vue'
import StickerArt from './StickerArt.vue'

const props = defineProps<{ thing: DesignThing, palette: DesignPalette, index: PaperIndex, qr: QrImage | null }>()

/** A percent of the page's width, on the 1000px page. */
const px = (value: number) => `${value * 10}px`

const style = computed<CSSProperties>(() => {
  const { thing, palette } = props
  const common: CSSProperties = {
    left: px(thing.x),
    top: px(thing.y),
    width: px(thing.w),
    opacity: thing.opacity,
    transform: thing.turn ? `rotate(${thing.turn}deg)` : undefined,
  }
  switch (thing.type) {
    case 'text': return {
      ...common,
      fontFamily: fontFamily(thing.font),
      fontSize: px(thing.fontSize),
      fontWeight: thing.bold || FONTS[thing.font].alwaysBold ? 700 : thing.font === 'tall' ? 500 : 400,
      color: cssColor(thing.color, palette),
      textAlign: thing.align,
    }
    case 'menu': return { ...common, fontFamily: fontFamily(thing.itemFont), fontSize: px(thing.fontSize), fontWeight: thing.itemFont === 'tall' ? 500 : 400, color: cssColor(thing.nameColor, palette) }
    case 'shape': return {
      ...common,
      height: px(thing.h),
      background: cssColor(thing.fill, palette),
      border: thing.border === 'none' || !thing.borderWidth ? undefined : `${px(thing.borderWidth)} solid ${cssColor(thing.border, palette)}`,
      borderRadius: thing.shape === 'circle' ? '50%' : px(thing.radius),
    }
    default: return common
  }
})
const photo = computed(() => (props.thing.type === 'photo' ? props.index.items.get(props.thing.itemId) : undefined))
</script>

<template>
  <div
    class="thing"
    :class="[`thing-${thing.type}`, { khmer: thing.type === 'text' && hasKhmer(thing.text) }]"
    :style="style"
    :data-thing="thing.id"
    :data-locked="thing.locked ? '' : undefined"
  >
    <!-- One line: the page keeps a text's spaces and line breaks. -->
    <template v-if="thing.type === 'text'">
      {{ thing.text }}
    </template>
    <MenuBlock
      v-else-if="thing.type === 'menu'"
      :block="thing"
      :palette="palette"
      :index="index"
    />
    <svg
      v-else-if="thing.type === 'qr' && qr"
      :viewBox="`0 0 ${qr.size} ${qr.size}`"
      shape-rendering="crispEdges"
      role="img"
      aria-label="QR code of your menu"
    >
      <rect
        :width="qr.size"
        :height="qr.size"
        fill="#fff"
      />
      <path
        :d="qr.path"
        fill="#000"
      />
    </svg>
    <StickerArt
      v-else-if="thing.type === 'sticker'"
      :sticker="thing.sticker"
    />
    <img
      v-else-if="photo?.image"
      :src="photo.image.detail"
      :alt="photo.name"
      :style="{ borderRadius: `${thing.type === 'photo' ? thing.radius : 0}%` }"
      draggable="false"
    >
  </div>
</template>
