<script setup lang="ts">
/** Text to add (D346). */
import type { TextThing } from '#shared/contracts/menu-designs'
import { fontFamily, inkOn } from '../utils/design'
import { useStudio } from '../composables/useStudioContext'

const { editor, lookingAt } = useStudio()

const KINDS: { label: string, look: string, text: Pick<TextThing, 'text' | 'fontSize' | 'font' | 'bold'> }[] = [
  { label: 'Add a title', look: 'text-2xl', text: { text: 'Your title', fontSize: 8, font: 'serif', bold: false } },
  { label: 'Add a heading', look: 'text-lg', text: { text: 'Your heading', fontSize: 4, font: 'plain', bold: true } },
  { label: 'Add small text', look: 'text-sm', text: { text: 'Your text', fontSize: 2, font: 'plain', bold: false } },
]
function add(text: typeof KINDS[number]['text']) {
  editor.add({ type: 'text', x: 0, y: 0, w: 60, turn: 0, opacity: 1, locked: false, color: inkOn(editor.design.value), align: 'center', ...text }, { height: text.fontSize * 1.15, middle: lookingAt.value })
}
</script>

<template>
  <div class="grid gap-2">
    <UButton
      v-for="kind in KINDS"
      :key="kind.label"
      color="neutral"
      variant="outline"
      block
      @click="add(kind.text)"
    >
      <span
        :class="kind.look"
        :style="{ fontFamily: fontFamily(kind.text.font), fontWeight: kind.text.bold ? 700 : 400 }"
      >{{ kind.label }}</span>
    </UButton>
  </div>
</template>
