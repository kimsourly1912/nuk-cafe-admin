<script setup lang="ts">
/**
 * Every term, for the Terms page (D303): a card each with what it is, why the app needs it and an
 * example. Each card's id is the term's id, so `/docs/concepts/terms#hmac` scrolls to it.
 */
const { terms, status } = useDocsTerms()
const route = useRoute()

// The cards arrive after the page: scroll to `#id` once they are there.
watch(() => terms.value.length, async (count) => {
  if (!count || !route.hash) return
  await nextTick()
  document.getElementById(decodeURIComponent(route.hash.slice(1)))?.scrollIntoView()
}, { immediate: true })
</script>

<template>
  <p
    v-if="status === 'pending' && !terms.length"
    class="my-6 text-sm text-muted"
    role="status"
  >
    Loading the terms…
  </p>
  <div class="my-6 grid gap-4 sm:grid-cols-2">
    <UCard
      v-for="term in terms"
      :id="term.id"
      :key="term.id"
      variant="subtle"
      class="scroll-mt-[calc(var(--ui-header-height)+1rem)]"
      :ui="{ body: 'space-y-2 p-4 sm:p-4 text-sm' }"
    >
      <h2 class="text-base font-semibold text-highlighted">
        <a
          :href="`#${term.id}`"
          class="hover:underline"
        >{{ term.title }}</a>
      </h2>
      <p><span class="font-semibold">What it is: </span><DocsInline :text="term.what" /></p>
      <p><span class="font-semibold">Why the app needs it: </span><DocsInline :text="term.why" /></p>
      <p class="text-muted">
        <span class="font-semibold text-default">Example: </span><DocsInline :text="term.example" />
      </p>
    </UCard>
  </div>
</template>
