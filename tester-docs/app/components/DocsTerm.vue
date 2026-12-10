<script setup lang="ts">
/**
 * A technical word inside a step (D303), written `:docs-term{id="hash-sha-256"}`. A tap or click
 * shows what it means in a small popover, without leaving the step; the link inside opens its full
 * entry on Terms. An unknown id still shows the word (the content test refuses unknown ids).
 */
const props = defineProps<{ id: string, label?: string }>()
const { byId } = useDocsTerms()
const term = computed(() => byId.value.get(props.id))
const label = computed(() => props.label ?? term.value?.title ?? props.id)
</script>

<template>
  <UPopover :content="{ side: 'top', align: 'start' }">
    <UButton
      :label="label"
      color="neutral"
      variant="subtle"
      size="xs"
      trailing-icon="i-lucide-book-open-text"
      class="align-baseline"
    />
    <template #content>
      <div class="max-w-xs space-y-2 p-3 text-sm">
        <p class="font-semibold text-highlighted">
          {{ label }}
        </p>
        <p
          v-if="term"
          class="text-default"
        >
          <DocsInline :text="term.what" />
        </p>
        <ULink
          :to="termPath(props.id)"
          class="inline-block font-medium text-primary"
        >
          More on Terms
        </ULink>
      </div>
    </template>
  </UPopover>
</template>
