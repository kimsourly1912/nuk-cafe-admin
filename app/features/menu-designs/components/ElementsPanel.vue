<script setup lang="ts">
/** Shapes, the menu's QR code and stickers to add (D346). */
import type { DesignSticker, ShapeThing } from '#shared/contracts/menu-designs'
import { DESIGN_STICKERS } from '#shared/contracts/menu-designs'
import { STICKER_LABELS } from '../utils/menu-view'
import { useStudio } from '../composables/useStudioContext'
import StickerArt from './StickerArt.vue'

const { editor, qr, lookingAt } = useStudio()

const placing = { x: 0, y: 0, turn: 0, opacity: 1, locked: false }
const SHAPES: { label: string, icon: string, shape: Pick<ShapeThing, 'shape' | 'w' | 'h'> & Partial<ShapeThing> }[] = [
  { label: 'Box', icon: 'i-lucide-square', shape: { shape: 'box', w: 30, h: 20, fill: '2' } },
  { label: 'Circle', icon: 'i-lucide-circle', shape: { shape: 'circle', w: 24, h: 24, fill: '2' } },
  { label: 'Frame', icon: 'i-lucide-frame', shape: { shape: 'box', w: 40, h: 28, border: '1' } },
  { label: 'Line', icon: 'i-lucide-minus', shape: { shape: 'box', w: 50, h: 0.4, fill: '1' } },
]
/** The bare drawings are for the templates. */
const STICKERS = DESIGN_STICKERS.filter(sticker => sticker !== 'cup' && sticker !== 'iced')

const addShape = (shape: typeof SHAPES[number]['shape']) => editor.add({ type: 'shape', ...placing, fill: 'none', border: 'none', borderWidth: 0.5, radius: 0, ...shape }, { height: shape.h, middle: lookingAt.value })
const addSticker = (sticker: DesignSticker) => editor.add({ type: 'sticker', ...placing, w: 20, turn: -8, sticker }, { height: 20, middle: lookingAt.value })
const addQr = () => editor.add({ type: 'qr', ...placing, w: 16 }, { height: 16, middle: lookingAt.value })
</script>

<template>
  <section class="space-y-2">
    <h3 class="text-sm font-medium text-highlighted">
      Shapes
    </h3>
    <div class="grid grid-cols-2 gap-2">
      <UButton
        v-for="{ label, icon, shape } in SHAPES"
        :key="label"
        :label="label"
        :icon="icon"
        color="neutral"
        variant="outline"
        @click="addShape(shape)"
      />
    </div>
  </section>
  <section class="space-y-2">
    <h3 class="text-sm font-medium text-highlighted">
      Your menu on a phone
    </h3>
    <UButton
      label="QR code"
      icon="i-lucide-qr-code"
      color="neutral"
      variant="outline"
      block
      :disabled="!qr"
      @click="addQr()"
    />
    <p
      v-if="!qr"
      class="text-sm text-default"
    >
      This site has no public address, so a QR code can't be made here.
    </p>
  </section>
  <section class="space-y-2">
    <h3 class="text-sm font-medium text-highlighted">
      Stickers
    </h3>
    <ul class="grid grid-cols-4 gap-2 lg:grid-cols-3">
      <li
        v-for="sticker in STICKERS"
        :key="sticker"
        class="relative rounded-lg border border-default bg-white p-2 transition-colors hover:border-accented"
      >
        <StickerArt
          :sticker="sticker"
          aria-hidden="true"
        />
        <button
          type="button"
          class="absolute inset-0 rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :aria-label="`Add the sticker ${STICKER_LABELS[sticker]}`"
          @click="addSticker(sticker)"
        />
      </li>
    </ul>
  </section>
</template>
