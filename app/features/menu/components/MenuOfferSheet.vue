<script setup lang="ts">
/**
 * An open offer (M1, D163): the poster large, its words, and the items at its price, each opening
 * the item to add it. A bottom sheet on phones, a dialog from there. Browser only, and loaded apart
 * from the menu (`MenuOffers`, D313).
 */
import { AppDrawer, AppModal } from '#components'
import type { PublicPromotion } from '#shared/contracts/menu-promotions'
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import type { MenuSection } from '../utils/menu'
import { groupItemsByCategory, priceOf } from '../utils/menu'

const props = defineProps<{
  promotion: PublicPromotion
  /** "Until 31 Oct", or null without a last day. */
  until: string | null
  /** The menu now: the offer's items are grouped by the category they sit in. */
  sections: MenuSection[]
}>()
const emit = defineEmits<{ 'open-item': [item: PublicMenuItem] }>()
const open = defineModel<boolean>('open', { required: true })

const { isCompact } = useLayoutContext()
const Shell = computed(() => (isCompact.value ? AppDrawer : AppModal))
const groups = computed(() => groupItemsByCategory(props.sections, props.promotion.itemIds))
</script>

<template>
  <component
    :is="Shell"
    v-model:open="open"
    :title="promotion.name"
    :description="promotion.description || promotion.label"
    :ui="isCompact ? { content: 'max-h-[92dvh]', body: 'overflow-y-auto' } : { content: 'sm:max-w-lg' }"
  >
    <template #body>
      <div class="space-y-4">
        <img
          v-if="promotion.posterUrl"
          :src="promotion.posterUrl"
          :alt="`Poster: ${promotion.name}`"
          class="mx-auto max-h-[60dvh] w-auto rounded-lg"
        >
        <div class="flex flex-wrap items-center gap-2">
          <UBadge
            :label="promotion.label"
            color="error"
            variant="solid"
          />
          <span
            v-if="until"
            class="text-sm text-muted"
          >{{ until }}</span>
        </div>
        <section
          v-for="group in groups"
          :key="group.id"
          :aria-labelledby="`offer-group-${group.id}`"
          class="space-y-2"
        >
          <h3
            :id="`offer-group-${group.id}`"
            class="text-sm font-semibold text-highlighted"
          >
            {{ group.name }}
          </h3>
          <ul
            class="grid grid-cols-2 gap-3"
            :aria-label="`${group.name} in ${promotion.name}`"
          >
            <li
              v-for="item in group.items"
              :key="item.id"
            >
              <button
                type="button"
                class="flex h-full w-full items-start gap-3 rounded-lg border border-default p-2 text-left focus-visible:outline-2 focus-visible:outline-primary"
                @click="emit('open-item', item)"
              >
                <MenuItemImage
                  :image="item.image"
                  :src="item.imageUrl"
                  usage="card"
                  class="size-10 shrink-0 rounded-md"
                />
                <span class="flex min-w-0 flex-1 flex-col">
                  <span class="line-clamp-2 text-sm font-medium text-highlighted">{{ item.name }}</span>
                  <span class="flex flex-wrap items-baseline gap-x-1.5 text-sm tabular-nums">
                    <span class="font-semibold text-error">{{ formatMinor(priceOf(item).minor) }}</span>
                    <s
                      v-if="priceOf(item).regularMinor !== null"
                      class="text-xs text-muted"
                    ><span class="sr-only">was </span>{{ formatMinor(priceOf(item).regularMinor) }}</s>
                  </span>
                </span>
              </button>
            </li>
          </ul>
        </section>
      </div>
    </template>
  </component>
</template>
