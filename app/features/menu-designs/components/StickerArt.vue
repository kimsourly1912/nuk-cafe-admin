<script setup lang="ts">
/** A sticker's drawing (D345): a star with words, or a small picture of a drink or a pastry. Our own drawings, in the page's fonts. */
import type { DesignSticker } from '#shared/contracts/menu-designs'

const props = defineProps<{ sticker: DesignSticker }>()

const STARS: Partial<Record<DesignSticker, { fill: string, color: string, lines: string[] }>> = {
  'new': { fill: '#b91c1c', color: '#ffffff', lines: ['New'] },
  'best-seller': { fill: '#14532d', color: '#ffffff', lines: ['Best', 'seller'] },
  'try-me': { fill: '#fbbf24', color: '#1c1917', lines: ['Try', 'me'] },
  'percent-off': { fill: '#1e3a8a', color: '#ffffff', lines: ['20%', 'off'] },
}
/** `plate`: the circle behind it. */
const DRAWINGS: Partial<Record<DesignSticker, { kind: 'cup' | 'glass' | 'frappe' | 'croissant', color: string, plate?: string }>> = {
  'latte': { kind: 'cup', color: '#c99a6b', plate: '#f6e4d2' },
  'iced-coffee': { kind: 'glass', color: '#8a5630', plate: '#f6e4d2' },
  'matcha': { kind: 'glass', color: '#8fae57', plate: '#eadff6' },
  'frappe': { kind: 'frappe', color: '#8a5a3c', plate: '#d8ebf7' },
  'croissant': { kind: 'croissant', color: '#d9963f', plate: '#fbe5c0' },
  'cup': { kind: 'cup', color: '#c99a6b' },
  'iced': { kind: 'glass', color: '#8a5630' },
}
/** A seal with 16 soft points. */
const STAR = `${Array.from({ length: 32 }, (_, i) => {
  const radius = i % 2 ? 43 : 50
  const angle = i * Math.PI / 16
  return `${i ? 'L' : 'M'}${(50 + radius * Math.cos(angle)).toFixed(1)} ${(50 + radius * Math.sin(angle)).toFixed(1)}`
}).join('')}z`

const star = computed(() => STARS[props.sticker])
const drawing = computed(() => DRAWINGS[props.sticker])
</script>

<template>
  <svg
    v-if="star"
    viewBox="0 0 100 100"
    aria-hidden="true"
  >
    <path
      :d="STAR"
      :fill="star.fill"
    />
    <g
      :fill="star.color"
      text-anchor="middle"
      style="font-family: 'Menu Friendly', sans-serif; font-weight: 700"
    >
      <text
        v-for="(line, i) in star.lines"
        :key="line"
        x="50"
        :y="star.lines.length > 1 ? 47 + i * 20 : 60"
        :font-size="star.lines.length > 1 ? 21 : 29"
      >{{ line }}</text>
    </g>
  </svg>
  <svg
    v-else-if="drawing"
    :viewBox="drawing.plate ? '-12 -12 104 104' : '0 0 80 80'"
    aria-hidden="true"
  >
    <circle
      v-if="drawing.plate"
      cx="40"
      cy="40"
      r="50"
      :fill="drawing.plate"
    />
    <template v-if="drawing.kind === 'cup'">
      <ellipse
        cx="38"
        cy="71"
        rx="30"
        ry="5"
        fill="#fff"
      />
      <path
        d="M14 36h48c0 20-8 32-24 32S14 56 14 36z"
        fill="#fff"
      />
      <path
        d="M61 42c12-3 13 15-4 15"
        fill="none"
        stroke="#fff"
        stroke-width="5"
      />
      <ellipse
        cx="38"
        cy="36"
        rx="24"
        ry="7"
        fill="#fff"
      />
      <ellipse
        cx="38"
        cy="36.5"
        rx="20"
        ry="5"
        :fill="drawing.color"
      />
      <path
        d="M30 24c-4-5 4-7 0-13M44 24c-4-5 4-7 0-13"
        fill="none"
        stroke="#fff"
        stroke-width="3"
        stroke-linecap="round"
        opacity=".8"
      />
    </template>
    <template v-else-if="drawing.kind === 'glass'">
      <path
        d="M46 4l-7 24"
        stroke="#fff"
        stroke-width="4"
        stroke-linecap="round"
      />
      <path
        d="M20 18h40l-5 58H25z"
        fill="#fff"
        opacity=".75"
      />
      <path
        d="M22.5 30h35L54 73H26z"
        :fill="drawing.color"
      />
      <path
        d="M28 34l10-2 2 10-10 2zM43 36l9 3-3 9-9-3z"
        fill="#fff"
        opacity=".45"
      />
    </template>
    <template v-else-if="drawing.kind === 'frappe'">
      <path
        d="M50 2l-8 22"
        stroke="#fff"
        stroke-width="4"
        stroke-linecap="round"
      />
      <path
        d="M18 32c0-24 44-24 44 0z"
        fill="#fff"
      />
      <path
        d="M26 24c8 5 18-5 28 1"
        :stroke="drawing.color"
        stroke-width="3"
        fill="none"
      />
      <path
        d="M18 32h44l-6 44H24z"
        :fill="drawing.color"
      />
      <path
        d="M16 30h48v5H16z"
        fill="#fff"
      />
    </template>
    <template v-else>
      <ellipse
        cx="40"
        cy="70"
        rx="34"
        ry="6"
        fill="#fff"
      />
      <path
        d="M8 62c2-44 62-44 64 0-8 4-14 0-16-6-6-8-26-8-32 0-2 6-8 10-16 6z"
        :fill="drawing.color"
      />
      <path
        d="M28 32l4 20M52 32l-4 20M17 44l10 12M63 44L53 56"
        stroke="#a9671f"
        stroke-width="3"
        stroke-linecap="round"
      />
    </template>
  </svg>
</template>
