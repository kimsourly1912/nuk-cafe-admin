<script setup lang="ts">
/** Everything on the page, front first (D346): the way to a thing for a keyboard, and to a locked one. */
import type { DesignThing } from '#shared/contracts/menu-designs'
import { thingName } from '../utils/menu-view'
import { useStudio } from '../composables/useStudioContext'

const { editor, index } = useStudio()
const ICONS: Record<DesignThing['type'], string> = {
  text: 'i-lucide-type', menu: 'i-lucide-list', photo: 'i-lucide-image', sticker: 'i-lucide-sticker', qr: 'i-lucide-qr-code', shape: 'i-lucide-square',
}
const layers = computed(() => editor.design.value.things.toReversed())
</script>

<template>
  <p
    v-if="!layers.length"
    class="text-sm text-default"
  >
    The page is empty. Start with a template, or add something.
  </p>
  <ul v-else>
    <li
      v-for="thing in layers"
      :key="thing.id"
    >
      <UButton
        :icon="ICONS[thing.type]"
        :trailing-icon="thing.locked ? 'i-lucide-lock' : undefined"
        color="neutral"
        variant="ghost"
        block
        class="justify-start"
        :ui="{ label: 'flex-1 truncate text-start' }"
        @click="editor.selectedId.value = thing.id"
      >
        {{ thingName(thing, index) }}<span
          v-if="thing.locked"
          class="sr-only"
        >, locked</span>
      </UButton>
    </li>
  </ul>
</template>
