<script setup lang="ts">
/** One flat row of the account page (D341): an icon, its words and, for a link, an arrow. */
defineProps<{ label: string, icon: string, to?: string, external?: boolean, danger?: boolean }>()
</script>

<template>
  <ULink
    :to="to"
    :external="external"
    :as="to ? undefined : 'button'"
    :type="to ? undefined : 'button'"
    raw
    class="flex min-h-13 w-full items-center gap-3 py-3 text-start focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
    :class="danger ? 'text-error' : 'text-highlighted'"
  >
    <UIcon
      :name="icon"
      class="size-5 shrink-0"
      :class="!danger && 'text-muted'"
    />
    <span class="min-w-0 flex-1 wrap-break-word">{{ label }}</span>
    <slot />
    <UIcon
      v-if="to"
      name="i-lucide-chevron-right"
      class="size-5 shrink-0 text-dimmed"
    />
  </ULink>
</template>
