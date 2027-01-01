<script setup lang="ts">
/**
 * The top of a customer's page on a phone, in place of the site's header (D339): a back arrow, the
 * page's title, and room for one action. Hidden from `sm`, where the page keeps its own header.
 * The title is the page's heading: a page that also shows one from `sm` hides that one on phones.
 */
import type { RouteLocationRaw } from 'vue-router'

defineProps<{ title?: string, back?: { label: string, to: RouteLocationRaw } }>()
</script>

<template>
  <header class="sticky top-0 z-20 border-b border-default bg-default sm:hidden">
    <div class="flex h-14 items-center gap-1 px-4">
      <UButton
        v-if="back"
        :to="back.to"
        :aria-label="back.label"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        class="-ms-3"
      />
      <h1
        v-if="title"
        class="min-w-0 flex-1 truncate text-lg font-semibold text-highlighted"
      >
        {{ title }}
      </h1>
      <slot />
    </div>
  </header>
</template>
