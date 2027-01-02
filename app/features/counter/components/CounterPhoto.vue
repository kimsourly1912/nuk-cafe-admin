<script setup lang="ts">
/**
 * An order's small photo (D344), from the branch's menu. With `count`, the number of items is on its
 * corner. Without a photo there is no grey box: the number stands there by itself, or nothing.
 */
import type { ItemPhoto } from '../utils/photos'

defineProps<{ photo?: ItemPhoto, count?: number, muted?: boolean }>()
</script>

<template>
  <div
    v-if="photo"
    class="relative size-14 shrink-0"
  >
    <MenuItemImage
      :image="photo.image"
      :src="photo.imageUrl"
      usage="card"
      :muted="muted"
      class="size-full rounded-md"
    />
    <span
      v-if="count"
      class="absolute -end-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-inverted px-1 text-xs font-semibold text-inverted tabular-nums"
    >{{ count }}<span class="sr-only"> {{ count === 1 ? 'item' : 'items' }}</span></span>
  </div>
  <p
    v-else-if="count"
    class="flex size-14 shrink-0 flex-col items-center justify-center text-xs text-toned"
  >
    <span class="text-lg font-semibold text-highlighted tabular-nums">{{ count }}</span>
    {{ count === 1 ? 'item' : 'items' }}
  </p>
</template>
