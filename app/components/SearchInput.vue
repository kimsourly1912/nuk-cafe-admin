<script setup lang="ts">
import { watchDebounced } from '@vueuse/core'

/**
 * Search box for list toolbars. Applies as you type (after `delay` ms without typing), or at once
 * on Enter or Clear. The model receives the trimmed text. `/` focuses it (hint shown while empty).
 *
 * @example
 * <SearchInput v-model="filters.search" placeholder="Search categories…" />
 */
const model = defineModel<string>({ default: '' })
const props = withDefaults(defineProps<{
  placeholder?: string
  delay?: number
  /** A refresh is running: the spinner takes the search icon's place, so it never wraps onto its own line. */
  loading?: boolean
}>(), {
  placeholder: 'Search…',
  delay: 300,
})

const text = ref(model.value)

const input = useTemplateRef('input')
usePageShortcuts({ '/': () => input.value?.inputRef?.focus() })

function apply() {
  const value = text.value.trim()
  if (value !== model.value) model.value = value
}

// Actions that consume the filter immediately can commit pending input before reading it.
defineExpose({ apply, focus: () => input.value?.inputRef?.focus() })

watchDebounced(text, apply, { debounce: props.delay })

// Changed from outside (Clear filters, URL): show it, unless it's just the trimmed input.
watch(model, (value) => {
  if (value !== text.value.trim()) text.value = value
})

function clear() {
  text.value = ''
  apply()
}
</script>

<template>
  <UInput
    ref="input"
    v-model="text"
    type="search"
    icon="i-lucide-search"
    :loading="loading"
    :placeholder="placeholder"
    :aria-label="placeholder"
    :ui="{ trailing: 'pe-1' }"
    @keydown.enter="apply"
  >
    <template #trailing>
      <UKbd
        v-if="!text"
        value="/"
        class="in-data-customer:pointer-coarse:hidden"
      />
      <UButton
        v-else
        color="neutral"
        variant="link"
        size="sm"
        icon="i-lucide-x"
        aria-label="Clear search"
        @click="clear"
      />
    </template>
  </UInput>
</template>
