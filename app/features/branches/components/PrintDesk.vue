<script setup lang="ts">
/**
 * The desk the A4 pages lie on (D347). Narrow: one page at a time, swiped sideways or with the
 * arrows, the next one showing at the edge. With room (the page's `@4xl` container): all of them,
 * scrolled down. On paper only the pages are left. Without a page, the slot says why.
 */
import type { CardsPerPage, PrintLook } from '../utils/print-sheets'
import PrintSheet from './PrintSheet.vue'
import type { PrintCard } from './PrintSheet.vue'

const props = defineProps<{ sheets: PrintCard[][], perPage: CardsPerPage, look: PrintLook, khmer: boolean, logoUrl: string | null }>()

const pages = useTemplateRef('pages')
const scrolledTo = ref(0)
/** Fewer pages than before (a table left out): the browser scrolls back to the last one. */
const current = computed(() => Math.max(0, Math.min(scrolledTo.value, props.sheets.length - 1)))

/** From one page to the next, gap included. */
function pageStep() {
  const [first, second] = pages.value?.children ?? []
  return first instanceof HTMLElement && second instanceof HTMLElement ? second.offsetLeft - first.offsetLeft : 0
}
function onScroll() {
  const step = pageStep()
  if (step > 0) scrolledTo.value = Math.round(pages.value!.scrollLeft / step)
}
function goTo(page: number) {
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
  pages.value?.scrollTo({ left: page * pageStep(), behavior: calm ? 'auto' : 'smooth' })
}
</script>

<template>
  <div class="flex shrink-0 flex-col bg-accented @4xl:min-h-0 @4xl:min-w-0 @4xl:flex-1 print:block print:bg-transparent">
    <template v-if="sheets.length">
      <div
        ref="pages"
        role="region"
        aria-label="Pages to print"
        tabindex="0"
        class="pages relative flex snap-x snap-mandatory gap-3.5 overflow-x-auto pt-4.5 pb-3 scrollbar-none -outline-offset-2 outline-primary focus-visible:outline-2 @4xl:min-h-0 @4xl:flex-1 @4xl:snap-none @4xl:flex-wrap @4xl:content-start @4xl:justify-center @4xl:gap-7 @4xl:overflow-y-auto @4xl:py-7 print:block print:overflow-visible print:p-0"
        @scroll.passive="onScroll()"
      >
        <PrintSheet
          v-for="(cards, page) in sheets"
          :key="page"
          :cards="cards"
          :per-page="perPage"
          :look="look"
          :khmer="khmer"
          :logo-url="logoUrl"
          class="w-64 shrink-0 snap-center shadow-lg @4xl:w-100 print:shadow-none"
        />
      </div>
      <div class="flex h-10 items-center justify-center gap-2 pb-2 text-sm font-medium text-toned tabular-nums @4xl:hidden print:hidden">
        <template v-if="sheets.length > 1">
          <UButton
            icon="i-lucide-chevron-left"
            color="neutral"
            variant="ghost"
            aria-label="Previous page"
            :disabled="current === 0"
            @click="goTo(current - 1)"
          />
          <p aria-live="polite">
            Page {{ current + 1 }} of {{ sheets.length }}
          </p>
          <UButton
            icon="i-lucide-chevron-right"
            color="neutral"
            variant="ghost"
            aria-label="Next page"
            :disabled="current === sheets.length - 1"
            @click="goTo(current + 1)"
          />
        </template>
        <p v-else>
          1 page, A4
        </p>
      </div>
    </template>
    <div
      v-else
      class="my-auto px-4 print:hidden"
    >
      <slot />
    </div>
  </div>
</template>

<style scoped>
/* The first and the last page can come to the middle too: half the desk less half a page (`w-64`). */
@media screen {
  .pages {
    padding-inline: max(1rem, calc(50% - 8rem));
  }

  @container (width >= 56rem) {
    .pages {
      padding-inline: 1.75rem;
    }
  }
}
</style>
