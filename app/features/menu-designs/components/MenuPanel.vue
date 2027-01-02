<script setup lang="ts">
/** The cafe's menu, to add a category or one item (D346). Both hold ids: names and prices stay the menu's. */
import type { PaperCategory, PaperItem } from '#shared/contracts/menu-designs'
import { DESIGN_BLOCK_ITEMS_MAX } from '#shared/contracts/menu-designs'
import { inkOn, menuBlock } from '../utils/design'
import { notOnPage } from '../utils/menu-view'
import { useStudio } from '../composables/useStudioContext'

const { editor, menu, lookingAt } = useStudio()
const tenantPath = useTenantPath()
const categories = computed(() => menu.value.categories.filter(category => category.items.length))
const left = computed(() => notOnPage(editor.design.value, menu.value))

const search = ref('')
/** Rows shown at once: a long menu is found by searching. */
const SHOWN = 40
const found = computed(() => {
  const term = search.value.trim().toLocaleLowerCase()
  return categories.value.flatMap(category => category.items.filter(item => !term || item.name.toLocaleLowerCase().includes(term)).map(item => ({ item, category })))
})

/** On a dark page a block's own colors can't be read. */
function ink() {
  const color = inkOn(editor.design.value)
  return color === '1' ? {} : { titleColor: color, nameColor: color, priceColor: color }
}
function addCategory(category: PaperCategory) {
  const itemIds = category.items.slice(0, DESIGN_BLOCK_ITEMS_MAX).map(item => item.id)
  editor.add(menuBlock(category.id, itemIds, ink()), { height: Math.min(60, 6 + itemIds.length * 4), middle: lookingAt.value })
}
function addItem(item: PaperItem, category: PaperCategory) {
  editor.add(menuBlock(category.id, [item.id], { ...ink(), layout: 'pictures', showTitle: false, w: 24, fontSize: 2 }), { height: item.image ? 30 : 6, middle: lookingAt.value })
}
function addPhoto(item: PaperItem) {
  editor.add({ type: 'photo', itemId: item.id, radius: 50, x: 0, y: 0, w: 30, turn: 0, opacity: 1, locked: false }, { height: 30, middle: lookingAt.value })
}
</script>

<template>
  <div
    v-if="!categories.length"
    class="space-y-3 text-sm text-default"
  >
    <p>Your menu has no published items yet. Publish some, and they appear here.</p>
    <UButton
      label="Open Menu items"
      icon="i-lucide-arrow-right"
      color="neutral"
      variant="outline"
      :to="tenantPath('/admin/items')"
    />
  </div>
  <template v-else>
    <p class="text-sm text-default">
      Tap to add. Names and prices come from your menu and stay correct.
      <template v-if="left">
        {{ left === 1 ? '1 item isn\'t' : `${left} items aren't` }} on this page.
      </template>
    </p>
    <section class="space-y-2">
      <h3 class="text-sm font-medium text-highlighted">
        Categories
      </h3>
      <ul class="grid grid-cols-2 gap-2">
        <li
          v-for="category in categories"
          :key="category.id"
        >
          <UButton
            color="neutral"
            variant="outline"
            block
            class="h-full justify-start text-start"
            @click="addCategory(category)"
          >
            <span class="min-w-0 wrap-anywhere">{{ category.name }}</span>
          </UButton>
        </li>
      </ul>
    </section>
    <section class="space-y-2">
      <h3 class="text-sm font-medium text-highlighted">
        One item
      </h3>
      <SearchInput
        v-model="search"
        placeholder="Search items…"
        class="w-full"
      />
      <ul class="divide-y divide-default">
        <li
          v-for="{ item, category } in found.slice(0, SHOWN)"
          :key="item.id"
          class="flex items-center gap-2 py-1.5"
        >
          <img
            v-if="item.image"
            :src="item.image.card"
            alt=""
            loading="lazy"
            class="size-9 shrink-0 rounded-md object-cover"
          >
          <span class="min-w-0 flex-1 text-sm wrap-anywhere">{{ item.name }}</span>
          <UButton
            v-if="item.image"
            icon="i-lucide-image-plus"
            color="neutral"
            variant="ghost"
            :aria-label="`Add the photo of ${item.name}`"
            @click="addPhoto(item)"
          />
          <UButton
            icon="i-lucide-plus"
            color="neutral"
            variant="ghost"
            :aria-label="`Add ${item.name}`"
            @click="addItem(item, category)"
          />
        </li>
      </ul>
      <p
        v-if="!found.length"
        class="text-sm text-default"
      >
        No items match.
      </p>
      <p
        v-else-if="found.length > SHOWN"
        class="text-sm text-default"
      >
        {{ found.length - SHOWN }} more. Search to find them.
      </p>
    </section>
  </template>
</template>
