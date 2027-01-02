<script setup lang="ts">
/**
 * A row of tabs and a search button that opens the search under them (D344). `/` opens it too. The rows
 * are loaded: each key filters at once. The button is beside the tabs from 768px; on a phone the tabs
 * need the whole width, so it's at the end of the branch's row (`COUNTER_TOOLS_ID` in `CounterShell`, D348).
 */
import { COUNTER_TOOLS_ID } from '../utils/links'

const props = defineProps<{ placeholder: string }>()
const search = defineModel<string>({ required: true })

const { isTablet } = useLayoutContext()
const open = ref(false)
const input = useTemplateRef('input')
function show() {
  open.value = true
  void nextTick(() => input.value?.inputRef?.focus())
}
function toggle() {
  if (!open.value) return show()
  open.value = false
  search.value = ''
}
usePageShortcuts({ '/': () => open.value || show() })
</script>

<template>
  <div>
    <div class="flex items-center">
      <div class="min-w-0 flex-1">
        <slot />
      </div>
      <Teleport
        defer
        :to="`#${COUNTER_TOOLS_ID}`"
        :disabled="isTablet"
      >
        <UButton
          :icon="open ? 'i-lucide-x' : 'i-lucide-search'"
          :aria-label="open ? 'Close search' : props.placeholder"
          :aria-expanded="open"
          color="neutral"
          variant="ghost"
          class="shrink-0 md:mx-2"
          @click="toggle"
        />
      </Teleport>
    </div>
    <div
      v-if="open"
      class="px-4 py-2"
    >
      <UInput
        ref="input"
        v-model="search"
        type="search"
        icon="i-lucide-search"
        :placeholder="placeholder"
        :aria-label="placeholder"
        class="w-full"
      />
    </div>
  </div>
</template>
