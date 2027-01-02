<script setup lang="ts">
/**
 * The round button at a menu card's corner (D341, D343). "+" adds an item with nothing to choose, or opens
 * the choices. Once the item is in the order it shows how many: tapped, an item with choices opens
 * them, a simple one shows − n + in its place until the customer taps elsewhere, leaves it with the
 * keyboard or presses Escape. Shown only for what can be ordered now (`MenuItemCard`).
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
const stepping = ref(false)
onClickOutside(root, () => (stepping.value = false))

// What was just added pops (D345); the stepper's own number glides.
watch(() => props.quantity, (quantity) => {
  if (quantity && !stepping.value && personActed()) glide(root.value, popFrames({ from: 0.6, over: 1.18, at: 0.55 }), 320)
}, { flush: 'post' })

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
  root.value?.querySelector<HTMLElement>('button')?.focus()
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
    <UButton
      v-else
      :icon="quantity ? undefined : 'i-lucide-plus'"
      :color="quantity ? 'primary' : 'neutral'"
      :variant="quantity ? 'solid' : 'outline'"
      square
      class="size-8.5 justify-center rounded-full font-bold shadow-sm in-data-customer:dark:bg-accented"
      :class="quantity && 'in-data-customer:dark:bg-primary'"
      :aria-label="label"
      @click="press"
    >
      <span
        v-if="quantity"
        class="tabular-nums"
      >{{ quantity }}</span>
    </UButton>
  </div>
</template>
