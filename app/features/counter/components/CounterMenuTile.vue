<script setup lang="ts">
/** A menu item as a tile (D344), the whole tile one button: photo if it has one, name, price, and how many are in the order. */
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { hasChoices, priceOf } from '~/features/menu'

const props = defineProps<{ item: PublicMenuItem, count: number, closed: boolean }>()
const emit = defineEmits<{ choose: [] }>()

const price = computed(() => priceOf(props.item))
const label = computed(() => `${hasChoices(props.item) ? `Customize ${props.item.name}` : `Add ${props.item.name} to order`}${props.count ? `, ${props.count} in order` : ''}`)
</script>

<template>
  <article
    :aria-label="item.name"
    class="relative flex flex-col rounded-md p-1.5"
    :class="count ? 'bg-primary/10' : !item.soldOut && !closed && 'hover:bg-elevated/50'"
  >
    <MenuItemImage
      v-if="item.image || item.imageUrl"
      :image="item.image"
      :src="item.imageUrl"
      usage="card"
      :muted="item.soldOut"
      class="mb-1.5 aspect-4/3 w-full rounded-md"
    />
    <button
      type="button"
      class="text-start text-sm/5 font-medium wrap-break-word after:absolute after:inset-0 after:rounded-md focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-primary disabled:cursor-not-allowed"
      :class="item.soldOut ? (count ? 'text-toned' : 'text-muted') : 'text-highlighted'"
      :aria-label="label"
      :disabled="item.soldOut || closed"
      @click="emit('choose')"
    >
      {{ item.name }}
    </button>
    <p
      class="text-sm/5 tabular-nums"
      :class="count ? 'text-toned' : 'text-muted'"
    >
      <span
        v-if="item.soldOut"
        class="font-medium text-error"
      >Sold out</span>
      <template v-else>
        <template v-if="price.from">
          from
        </template>
        <span :class="price.regularMinor !== null && 'font-medium text-error'">{{ formatMinor(price.minor) }}</span>
        <s
          v-if="price.regularMinor !== null"
          class="ms-1"
        ><span class="sr-only">was </span>{{ formatMinor(price.regularMinor) }}</s>
      </template>
    </p>
    <span
      v-if="count"
      aria-hidden="true"
      class="absolute end-0 top-0 flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-semibold text-inverted tabular-nums"
    >{{ count }}</span>
  </article>
</template>
