<script setup lang="ts">
/**
 * The round button on a phone row's photo (D339). "+" adds an item with nothing to choose, or opens
 * the choices. Once the item is in the order it shows how many: tapped, an item with choices opens
 * them, a simple one shows − n + in its place until the customer taps elsewhere, leaves it with the
 * keyboard or presses Escape. 44px to tap, 36px to see, so the photo stays visible. Shown only for
 * what can be ordered now (`MenuItemCard`).
 */
import { onClickOutside } from '@vueuse/core'
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { MAX_LINE_QUANTITY } from '../utils/cart'
import { hasChoices } from '../utils/menu'

const props = defineProps<{ item: PublicMenuItem, quantity: number }>()
const emit = defineEmits<{ 'add': [], 'choose': [], 'set-quantity': [quantity: number] }>()

const choices = computed(() => hasChoices(props.item))
const label = computed(() => {
  const inOrder = props.quantity ? `, ${props.quantity} in order` : ''
  if (choices.value) return `Customize ${props.item.name}${inOrder}`
  return props.quantity ? `Change quantity of ${props.item.name}${inOrder}` : `Add ${props.item.name} to order`
})

const root = useTemplateRef<HTMLElement>('root')
const button = useTemplateRef<HTMLButtonElement>('button')
const stepping = ref(false)
onClickOutside(root, () => (stepping.value = false))

async function press() {
  if (choices.value) return emit('choose')
  if (!props.quantity) return emit('add')
  stepping.value = true
  await nextTick()
  root.value?.querySelector<HTMLElement>('button:last-of-type')?.focus()
}

/** Back to the round button, which takes the focus the stepper had. */
async function close() {
  stepping.value = false
  await nextTick()
  button.value?.focus()
}

function setQuantity(value: number) {
  emit('set-quantity', value)
  if (!value) void close()
}

function onFocusOut(event: FocusEvent) {
  // No new target: the tap landed on nothing focusable, maybe inside (`onClickOutside` decides that).
  if (event.relatedTarget instanceof Node && !root.value?.contains(event.relatedTarget)) stepping.value = false
}
</script>

<template>
  <div
    ref="root"
    class="z-10"
  >
    <QuantityStepper
      v-if="stepping && quantity"
      :model-value="quantity"
      :min="0"
      :max="MAX_LINE_QUANTITY"
      :label="item.name"
      class="shadow-md motion-safe:animate-fade-in"
      @update:model-value="setQuantity"
      @keydown.esc.stop="close"
      @focusout="onFocusOut"
    />
    <button
      v-else
      ref="button"
      type="button"
      class="group flex size-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-primary"
      :aria-label="label"
      @click="press"
    >
      <span
        class="flex size-9 items-center justify-center rounded-full border shadow-sm transition-transform duration-100 motion-safe:group-active:scale-90"
        :class="quantity ? 'border-transparent bg-primary text-inverted' : 'border-default bg-default text-primary'"
      >
        <!-- Re-keyed by the count, so it bumps when it changes (D263) -->
        <span
          v-if="quantity"
          :key="quantity"
          class="text-sm font-semibold tabular-nums motion-safe:animate-bump"
        >{{ quantity }}</span>
        <UIcon
          v-else
          name="i-lucide-plus"
          class="size-5"
        />
      </span>
    </button>
  </div>
</template>
