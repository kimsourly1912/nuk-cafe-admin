<script setup lang="ts">
/**
 * One item on the menu (D93, D343): one bordered card at every width. On the left the name, the price
 * and two lines of the description; on the right a square photo with the round + on its corner
 * (`MenuRoundButton`), or only the + for an item without a photo. No + while the item can't be
 * ordered. The name opens the detail; so does the whole card (a stretched button), except the +.
 *
 * Nothing here depends on the width, so the server's page and the browser's agree (D95).
 */
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { highlightParts, priceOf } from '../utils/menu'
import MenuRoundButton from './MenuRoundButton.vue'

const props = defineProps<{
  item: PublicMenuItem
  quantity: number
  closed: boolean
  /** Below a phone's first screen: its photo waits for the first screen's. */
  below?: boolean
  /** Search text to highlight in the name. */
  highlight?: string
}>()
/** Each names its item, so a list's handlers are the same for every card and only a changed one renders again (D313). */
const emit = defineEmits<{ 'open': [item: PublicMenuItem], 'add': [item: PublicMenuItem], 'set-quantity': [item: PublicMenuItem, quantity: number] }>()

const price = computed(() => priceOf(props.item))
const nameParts = computed(() => highlightParts(props.item.name, props.highlight ?? ''))
/** A promotion lowers the price shown (M1, D163): the price before it is struck through. */
const discounted = computed(() => price.value.regularMinor !== null && !props.item.soldOut)
const priceText = computed(() => (price.value.from ? `from ${formatMinor(price.value.minor)}` : formatMinor(price.value.minor)))
const hasPhoto = computed(() => Boolean(props.item.image || props.item.imageUrl))
const orderable = computed(() => !props.closed && !props.item.soldOut)
</script>

<template>
  <article
    class="relative flex min-h-26 gap-3 rounded-xl bg-default p-3 shadow-sm ring ring-default transition-[box-shadow,scale] duration-150 hover:ring-2 motion-safe:has-[h3_button:active]:scale-[0.985]"
    :aria-label="item.name"
  >
    <div class="flex min-w-0 flex-1 flex-col gap-1">
      <h3 class="font-semibold wrap-break-word text-highlighted">
        <button
          type="button"
          class="text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-primary"
          @click="emit('open', item)"
        >
          <template
            v-for="(part, index) in nameParts"
            :key="index"
          >
            <mark
              v-if="part.match"
              class="rounded-sm bg-primary/15 text-inherit"
            >{{ part.text }}</mark>
            <template v-else>
              {{ part.text }}
            </template>
          </template>
        </button>
      </h3>
      <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span
          class="font-semibold"
          :class="item.soldOut ? 'text-muted' : discounted ? 'text-error' : 'text-highlighted'"
        >{{ priceText }}</span>
        <s
          v-if="discounted"
          class="text-muted"
        ><span class="sr-only">was </span>{{ formatMinor(price.regularMinor) }}</s>
        <span
          v-if="item.soldOut"
          class="text-muted"
        >Sold out</span>
        <UBadge
          v-else-if="price.promotion"
          :label="price.promotion.label"
          color="error"
          variant="solid"
          size="sm"
        />
      </p>
      <p
        v-if="item.description"
        class="line-clamp-2 text-sm text-muted"
      >
        {{ item.description }}
      </p>
    </div>
    <div
      v-if="hasPhoto || orderable"
      class="relative shrink-0"
      :class="hasPhoto ? 'size-20' : 'size-8.5 self-end'"
    >
      <MenuItemImage
        v-if="hasPhoto"
        :image="item.image"
        :src="item.imageUrl"
        usage="card"
        :muted="item.soldOut"
        :later="below"
        class="size-full rounded-xl"
      />
      <!-- At the corner, so its − n + opens over the photo and moves nothing. -->
      <MenuRoundButton
        v-if="orderable"
        :item="item"
        :quantity="quantity"
        class="absolute -end-1.5 -bottom-1.5"
        @add="emit('add', item)"
        @choose="emit('open', item)"
        @set-quantity="value => emit('set-quantity', item, value)"
      />
    </div>
  </article>
</template>
