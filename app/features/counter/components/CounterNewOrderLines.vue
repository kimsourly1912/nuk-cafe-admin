<script setup lang="ts">
/**
 * The lines of the order being made (D340, D344): each with its photo, the name, the choices and the
 * line's total, then the trash and `<QuantityStepper>` (from 1: removing is the trash's job). A line
 * whose item left the menu or sold out says so, doesn't count, and can only be removed. The order's
 * one note is below them (`CounterNewOrderDetails`, D345).
 *
 * Motion (D263, D268): a line added fades in and is brought into view; a line removed fades out while
 * the ones below slide up (`useListTransition`) and the height travels with them (`AnimatedHeight`).
 * "Clear order" takes the lines out one after another (D264): the list and its height stay until the
 * last one has gone.
 */
import { usePreferredReducedMotion } from '@vueuse/core'
import { LINE_MAX_QUANTITY } from '#shared/contracts/order-values'
import type { ResolvedCart } from '~/features/menu'

const props = defineProps<{ cart: ResolvedCart }>()
const emit = defineEmits<{ 'set-quantity': [key: string, quantity: number] }>()

const listTransition = useListTransition()
// The order emptied ("Clear order", the last trash): the list stays until its lines have gone.
// Decided from the data before the render that removes them (`pre`): the leave hooks run during
// that render, too late. Only the end changes reactive state: a change during the leave re-renders
// the group, and TransitionGroup cancels its rows' slide on the next update.
const holding = ref(false)
// The height stays a little longer than the list: until the empty state replaces it, so the panel
// goes straight to the empty state's height instead of closing and opening again.
const heightFrozen = ref(false)
let leaving = 0
watch(() => props.cart.lines.length, (count, previous) => {
  if (count > 0) heightFrozen.value = false
  if (count > 0 || previous === 0) return
  holding.value = true
  heightFrozen.value = true
  // Nothing left to leave (reduced motion removes rows at once): let the empty state show.
  nextTick(() => {
    if (leaving === 0) holding.value = false
  })
}, { flush: 'pre' })

function onLineLeaving() {
  leaving++
}

function onLineLeft() {
  leaving = Math.max(0, leaving - 1)
  if (leaving === 0) holding.value = false
}

const showList = computed(() => props.cart.lines.length > 0 || holding.value)

const reducedMotion = usePreferredReducedMotion()

/** A new line may land below the scroll: bring it into view, without moving anything if it shows. */
function revealLine(el: Element) {
  el.scrollIntoView({ block: 'nearest', behavior: reducedMotion.value === 'reduce' ? 'auto' : 'smooth' })
}
</script>

<template>
  <AnimatedHeight :frozen="heightFrozen">
    <Transition
      name="fade"
      mode="out-in"
      @after-leave="heightFrozen = false"
    >
      <div
        v-if="!showList"
        class="flex flex-col items-center gap-2 rounded-lg border border-dashed border-default px-4 py-8 text-center"
      >
        <UIcon
          name="i-lucide-shopping-bag"
          class="size-8 text-dimmed"
        />
        <p class="font-medium text-highlighted">
          Nothing in this order yet
        </p>
        <p class="text-sm text-muted">
          Add items from the menu.
        </p>
      </div>

      <TransitionGroup
        v-else
        tag="ul"
        class="relative flex flex-col divide-y divide-default"
        aria-label="Items in this order"
        v-bind="listTransition"
        @before-leave="onLineLeaving"
        @after-leave="onLineLeft"
        @after-enter="revealLine"
      >
        <li
          v-for="line in cart.lines"
          :key="line.key"
          :aria-label="line.name"
          class="scroll-my-4"
        >
          <UCard
            variant="subtle"
            :ui="{ root: 'rounded-none bg-transparent ring-0', body: 'px-0 py-3 sm:px-0 sm:py-3' }"
          >
            <div class="flex gap-3">
              <MenuItemImage
                v-if="line.image || line.imageUrl"
                :image="line.image"
                :src="line.imageUrl"
                usage="card"
                class="size-14 rounded-md"
              />
              <div class="min-w-0 flex-1">
                <div class="flex items-start justify-between gap-3">
                  <p
                    class="min-w-0 font-medium"
                    :class="line.available ? 'text-highlighted' : 'text-muted line-through'"
                  >
                    {{ line.name }}
                  </p>
                  <span
                    v-if="line.available"
                    class="flex shrink-0 flex-col items-end tabular-nums"
                  >
                    <span class="font-semibold text-highlighted">{{ formatMinor(line.unitPriceMinor * line.quantity) }}</span>
                    <s
                      v-if="line.regularUnitPriceMinor !== null"
                      class="text-xs text-muted"
                    ><span class="sr-only">was </span>{{ formatMinor(line.regularUnitPriceMinor * line.quantity) }}</s>
                  </span>
                </div>
                <p
                  v-if="line.detail"
                  class="text-sm text-muted"
                >
                  {{ line.detail }}
                </p>
                <UBadge
                  v-if="!line.available"
                  label="No longer available"
                  color="warning"
                  variant="subtle"
                  size="sm"
                  class="mt-1"
                />
                <p
                  v-if="line.addOnProblem"
                  class="mt-1 text-sm text-muted"
                >
                  {{ line.addOnProblem }} Remove this item and add it again.
                </p>
              </div>
            </div>

            <USeparator class="my-3" />

            <div class="flex items-center justify-end gap-1">
              <UButton
                icon="i-lucide-trash-2"
                color="neutral"
                variant="ghost"
                size="sm"
                :aria-label="`Remove ${line.name}`"
                @click="emit('set-quantity', line.key, 0)"
              />
              <QuantityStepper
                v-if="line.available"
                :model-value="line.quantity"
                :min="1"
                :max="LINE_MAX_QUANTITY"
                :label="line.name"
                size="sm"
                @update:model-value="value => emit('set-quantity', line.key, value)"
              />
            </div>
          </UCard>
        </li>
      </TransitionGroup>
    </Transition>
  </AnimatedHeight>
</template>
