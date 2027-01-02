<script setup lang="ts">
/** A row of tabs with a search button that opens the search under it (D344). `/` opens it too. The rows are loaded: each key filters at once. */
const props = defineProps<{ placeholder: string }>()
const search = defineModel<string>({ required: true })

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
      <UButton
        :icon="open ? 'i-lucide-x' : 'i-lucide-search'"
        :aria-label="open ? 'Close search' : props.placeholder"
        :aria-expanded="open"
        color="neutral"
        variant="ghost"
        class="mx-2 shrink-0"
        @click="toggle"
      />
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
