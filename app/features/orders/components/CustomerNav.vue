<script setup lang="ts">
/**
 * A phone's bottom bar on a cafe's pages (D341): Menu, Orders, Account. Plain links, the same for
 * every visitor, so the server's cached menu carries it. Orders has a dot while an order is in
 * progress, green and a check when one is ready, from what the pages already read (`useOrdersSignal`):
 * the bar asks the server nothing. A paused cafe has no menu to go to (D323).
 */
import { useOrdersSignal } from '../composables/useOrders'

// The page's end makes room for it, in the server's HTML too (tailwind.css).
useHead({ htmlAttrs: { 'data-bottom-nav': '' } })

const tenantPath = useTenantPath()
const route = useRoute()
const { paused } = useCafePause()
const { signal, clear } = useOrdersSignal()
// The next person's bar says nothing about this one's orders.
watch(useSessionIdentity().generation, clear)

const links = computed(() => [
  { label: 'Menu', icon: 'i-lucide-coffee', to: tenantPath('/') },
  { label: 'Orders', icon: 'i-lucide-receipt-text', to: tenantPath('/orders') },
  { label: 'Account', icon: 'i-lucide-circle-user-round', to: tenantPath('/account') },
].filter(link => !(paused.value && link.label === 'Menu')))

/** The page itself is `page`; a page under it (one order) still marks where the customer is. */
function current(to: string) {
  if (route.path === to) return 'page'
  return to !== tenantPath('/') && route.path.startsWith(`${to}/`) ? 'true' : undefined
}
</script>

<template>
  <BottomActionBar
    nav
    label="Cafe"
  >
    <NuxtLink
      v-for="link in links"
      :key="link.label"
      :to="link.to"
      :aria-current="current(link.to)"
      class="flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      :class="current(link.to) ? 'text-primary' : 'text-muted'"
    >
      <span
        class="relative flex h-7 w-14 items-center justify-center rounded-full"
        :class="current(link.to) && 'bg-primary/10'"
      >
        <UIcon
          :name="link.icon"
          class="size-5.5"
        />
        <span
          v-if="link.label === 'Orders' && signal"
          aria-hidden="true"
          class="absolute end-2 top-0 flex items-center justify-center rounded-full ring-2 ring-default motion-safe:animate-pop-in"
          :class="signal === 'ready' ? 'size-3.5 bg-success text-inverted' : 'size-2.5 bg-info'"
        >
          <UIcon
            v-if="signal === 'ready'"
            name="i-lucide-check"
            class="size-2.5"
          />
        </span>
      </span>
      {{ link.label }}
      <span
        v-if="link.label === 'Orders' && signal"
        class="sr-only"
      >, {{ signal === 'ready' ? 'an order is ready' : 'an order is in progress' }}</span>
    </NuxtLink>
  </BottomActionBar>
</template>
