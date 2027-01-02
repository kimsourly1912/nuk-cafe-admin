<script setup lang="ts">
/**
 * One item on the customer menu (D93, revised in D124). From `sm`: a white card on the page's gray,
 * the photo on the left and the text on the right; under a line, "N in order" (an item with
 * choices) and the price on the left, the add slot on the right. On phones (D341): a flat row, the
 * text with its price on the left, the photo on the right with a round button on its corner
 * (`MenuRoundButton`), none while the item can't be ordered; without a photo, a small quiet
 * placeholder. The name opens the detail; so does the whole card (a stretched button), except the
 * add slot above it. At the counter (D340) a phone keeps the small add slot under the price: whose page
 * it is comes from the address, which the server knows too.
 *
 * Row or card is decided by CSS alone, so the server's page and the browser's agree at every width
 * (D95): the price and the add slot are rendered once per layout, the other hidden (`display: none`,
 * so it's out of the accessibility tree too).
 */
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { hasChoices, highlightParts, priceOf } from '../utils/menu'
import MenuAddControl from './MenuAddControl.vue'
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

const customer = isCustomerPath(useRoute().path)
const price = computed(() => priceOf(props.item))
const nameParts = computed(() => highlightParts(props.item.name, props.highlight ?? ''))
/** A promotion lowers the price shown (M1, D163): the price before it is struck through. */
const discounted = computed(() => price.value.regularMinor !== null && !props.item.soldOut)
const priceText = computed(() => (price.value.from ? `from ${formatMinor(price.value.minor)}` : formatMinor(price.value.minor)))
/** Lines of an item with choices aren't shown on the card, only how many are in the order. */
const inOrder = computed(() => (hasChoices(props.item) && props.quantity > 0 ? `${props.quantity} in order` : undefined))
</script>

<template>
  <article
    class="relative flex gap-3 sm:flex-col sm:rounded-lg sm:border sm:border-default sm:bg-default sm:p-4"
    :class="customer ? 'py-3' : 'py-4'"
    :aria-label="item.name"
  >
    <div class="flex min-w-0 flex-1 gap-3 max-sm:flex-row-reverse sm:gap-4">
      <div class="relative flex shrink-0 justify-end self-start phone:w-21 phone:pb-1.5">
        <MenuItemImage
          :image="item.image"
          :src="item.imageUrl"
          usage="card"
          :muted="item.soldOut"
          :later="below"
          class="sm:size-24 sm:rounded-md"
          :class="!customer ? 'size-22 rounded-md' : item.image || item.imageUrl ? 'size-21 rounded-xl' : 'max-sm:size-16 max-sm:rounded-xl max-sm:bg-muted'"
        />
        <UBadge
          v-if="price.promotion && !item.soldOut"
          :label="price.promotion.label"
          color="error"
          variant="solid"
          size="sm"
          class="absolute top-1.5 left-1.5 shadow-sm"
        />
        <MenuRoundButton
          v-if="customer && !closed && !item.soldOut"
          :item="item"
          :quantity="quantity"
          class="absolute -end-2 -bottom-1 sm:hidden"
          @add="emit('add', item)"
          @choose="emit('open', item)"
          @set-quantity="value => emit('set-quantity', item, value)"
        />
      </div>
      <div class="flex min-w-0 flex-1 flex-col gap-1">
        <h3 class="font-medium text-highlighted">
          <button
            type="button"
            class="text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-primary"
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
        <p
          v-if="item.description"
          class="line-clamp-2 text-sm text-muted"
        >
          {{ item.description }}
        </p>
        <!-- Phones: the price under the text -->
        <p
          class="flex flex-wrap items-baseline gap-x-2 sm:hidden"
          :class="!customer && 'mt-auto gap-y-1 pt-1'"
        >
          <span
            class="text-sm font-semibold"
            :class="item.soldOut ? 'text-muted' : discounted ? 'text-error' : 'text-highlighted'"
          >{{ priceText }}</span>
          <s
            v-if="discounted"
            class="text-sm text-muted"
          ><span class="sr-only">was </span>{{ formatMinor(price.regularMinor) }}</s>
          <span
            v-if="customer && item.soldOut"
            class="text-sm text-muted"
          >Sold out</span>
          <span
            v-if="!customer && inOrder"
            class="text-sm text-muted"
          >· {{ inOrder }}</span>
        </p>
        <MenuAddControl
          v-if="!customer"
          :item="item"
          :quantity="quantity"
          :closed="closed"
          compact
          class="mt-2 self-start sm:hidden"
          @add="emit('add', item)"
          @choose="emit('open', item)"
          @set-quantity="value => emit('set-quantity', item, value)"
        />
      </div>
    </div>
    <!-- From sm: under a line, how many are in the order and the price, then the add slot -->
    <div class="mt-auto flex items-end justify-between gap-3 border-t border-default pt-3 max-sm:hidden">
      <div class="min-w-0">
        <p
          v-if="inOrder"
          class="text-sm text-muted"
        >
          {{ inOrder }}
        </p>
        <p class="flex flex-wrap items-baseline gap-x-2">
          <span
            class="font-semibold"
            :class="item.soldOut ? 'text-muted' : discounted ? 'text-error' : 'text-highlighted'"
          >{{ priceText }}</span>
          <s
            v-if="discounted"
            class="text-sm text-muted"
          ><span class="sr-only">was </span>{{ formatMinor(price.regularMinor) }}</s>
        </p>
      </div>
      <MenuAddControl
        :item="item"
        :quantity="quantity"
        :closed="closed"
        @add="emit('add', item)"
        @choose="emit('open', item)"
        @set-quantity="value => emit('set-quantity', item, value)"
      />
    </div>
  </article>
</template>
