<script setup lang="ts">
/**
 * The top of a customer's page that isn't the menu: checkout, Your orders, an order, the account
 * (D343). One header at every width: back, the page's title, and from `sm` the cafe (back to its menu;
 * to Your orders while it's paused, D323) and the page's own buttons (the default slot: the account).
 * A phone has the menu and the account in its bottom bar instead. Color mode from `lg`; below it's in
 * the account menu (D124).
 *
 * `action`: a button a phone needs in the header too (Sign in on Your order, D345).
 *
 * The title is the page's heading, unless the page has a better one (`:heading="false"`, an order's
 * number).
 *
 * @example
 * <CustomerHeader title="Your orders"><AccountButton /></CustomerHeader>
 */
import type { RouteLocationRaw } from 'vue-router'

withDefaults(defineProps<{ title: string, heading?: boolean, back?: { label: string, to: RouteLocationRaw } }>(), { heading: true })

const tenantPath = useTenantPath()
const { paused } = useCafePause()
const { name, logoUrl } = useCafe()
</script>

<template>
  <header class="sticky top-0 z-20 border-b border-default bg-default">
    <div class="mx-auto flex h-14 max-w-5xl items-center gap-2 px-4">
      <UButton
        v-if="back"
        :to="back.to"
        :aria-label="back.label"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        class="-ms-1.5"
      />
      <component
        :is="heading ? 'h1' : 'p'"
        class="min-w-0 flex-1 truncate text-lg font-semibold text-highlighted"
      >
        {{ title }}
      </component>
      <div class="flex shrink-0 items-center gap-2 max-sm:hidden">
        <NuxtLink
          :to="tenantPath(paused ? '/orders' : '/')"
          class="me-2 flex items-center gap-2 font-semibold text-highlighted"
        >
          <CafeLogo
            :url="logoUrl"
            class="size-5"
          />
          {{ name }}
        </NuxtLink>
        <UColorModeButton class="max-lg:hidden" />
        <slot />
      </div>
      <slot name="action" />
    </div>
  </header>
</template>
