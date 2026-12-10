<script setup lang="ts">
/**
 * A term in a page's "Words used on this page" (D303), written
 * `::docs-term-card{id="hmac"}` with the page's own "in this flow" sentence inside. The title and
 * what it is come from the term's file; the card links to its full entry on Terms.
 */
const props = defineProps<{ id: string }>()
const { byId } = useDocsTerms()
const term = computed(() => byId.value.get(props.id))
</script>

<template>
  <UPageCard
    :title="term?.title ?? props.id"
    :to="termPath(props.id)"
    variant="subtle"
    :ui="{ container: 'gap-y-1.5 p-4 sm:p-4', title: 'text-base', description: 'text-sm' }"
  >
    <template #description>
      <span
        v-if="term"
        class="block text-muted"
      ><DocsInline :text="term.what" /></span>
      <span class="mt-2 block text-default">
        <span class="font-semibold">In this flow: </span>
        <MDCSlot
          :use="$slots.default"
          unwrap="p"
        />
      </span>
    </template>
  </UPageCard>
</template>
