<script setup lang="ts">
/**
 * The order on a phone or tablet while choosing (D345): one wide button floating over the menu with the
 * last three photos, how many, and the total. It opens Your order. It rises the first time something is
 * added; from `lg` the card beside the menu is there instead (`OrderPanel`).
 */
import type { ResolvedCart } from '../utils/cart'

const props = defineProps<{ cart: ResolvedCart }>()

const tenantPath = useTenantPath()
const shown = computed(() => props.cart.lines.slice(-3))
/** Only once the customer added something here, not for an order that was already there. */
const rises = ref(false)
const addedKey = ref<string>()
watch(() => props.cart.lines.map(line => line.key), (keys, before) => {
  if (!personActed()) return
  if (!before.length && keys.length) rises.value = true
  addedKey.value = keys.find(key => !before.includes(key))
}, { flush: 'pre' })
</script>

<template>
  <BottomActionBar
    label="Your order"
    :open="cart.lines.length > 0"
    expanded="hidden"
    floating
  >
    <UButton
      :to="tenantPath('/checkout')"
      size="lg"
      :aria-label="`View order, ${pluralize(cart.count, ['item', 'items'])}, ${formatMinor(cart.subtotalMinor)}`"
      class="mx-auto w-full max-w-110 gap-3 rounded-2xl py-2 ps-2 pe-3.5 text-base shadow-xl"
      :class="rises && 'motion-safe:animate-rise'"
    >
      <span
        class="flex shrink-0 -space-x-3.5"
        aria-hidden="true"
      >
        <MenuItemImage
          v-for="line in shown"
          :key="line.key"
          :image="line.image"
          :src="line.imageUrl"
          usage="card"
          class="size-9.5 rounded-xl ring-2 ring-primary"
          :class="[line.key === addedKey && 'motion-safe:animate-pop', !line.imageUrl && !line.image && 'bg-default!']"
        />
      </span>
      <span class="min-w-0 flex-1 text-start">
        <span class="block font-semibold">View order</span>
        <span class="flex gap-1 text-sm/5"><RollingNumber :value="cart.count" />{{ cart.count === 1 ? 'item' : 'items' }}</span>
      </span>
      <span class="text-lg font-semibold tabular-nums">{{ formatMinor(cart.subtotalMinor) }}</span>
      <UIcon
        name="i-lucide-chevron-right"
        class="size-5 shrink-0"
      />
    </UButton>
  </BottomActionBar>
</template>
