<script setup lang="ts">
/**
 * The chosen order (D344): beside the menu from 768px, over the whole screen on a phone, sliding up
 * from the bottom. Same parts (`CounterOrderView`) and same payment (`useOrderPayment`), which stays
 * alive while the order is closed.
 */
import type { CounterOrder } from '#shared/contracts/orders'
import type { OrderPaymentProps } from '../composables/useOrderPayment'
import { useOrderPayment } from '../composables/useOrderPayment'
import { orderKindText, orderNumber } from '../utils/counter'
import type { ItemPhotos } from '../utils/photos'
import CounterOrderView from './CounterOrderView.vue'

const props = defineProps<OrderPaymentProps & {
  photos: ItemPhotos
  showBusinessDate: boolean
  timeZone: string | undefined
  now: number
  beside: boolean
  /** Changes when the cashier chose the order: the focus then goes to it. */
  chosen: number
}>()
const emit = defineEmits<{ close: [], cancel: [order: CounterOrder] }>()

const payment = useOrderPayment(props, () => emit('close'))
const viewProps = computed(() => ({
  order: props.order,
  payment,
  photos: props.photos,
  showBusinessDate: props.showBusinessDate,
  branchId: props.branchId,
  khrRate: props.khrRate,
  timeZone: props.timeZone,
  now: props.now,
  khqr: props.khqr,
  serverOffset: props.serverOffset,
  beside: props.beside,
  settling: settling.value,
}))

// Chosen again while it's open: the cashier has read how it stands now.
watch(() => props.chosen, payment.acknowledgeChange)

// --- Where the focus and the next press go ---
const root = useTemplateRef<HTMLElement>('root')
/** The amount, so a real keyboard types at once. It opens no keyboard on a tablet or phone. */
const amountIn = (parent: ParentNode | null | undefined) => parent?.querySelector<HTMLElement>('input[inputmode="none"]:not(:disabled)')
function focusAmount(event: Event) {
  const field = amountIn(event.target as HTMLElement)
  if (!field) return
  event.preventDefault()
  field.focus({ preventScroll: true })
}
// Not for an order that opened by itself: that would close an open menu, and take `/` from the search.
watch(() => props.chosen, async (chosen) => {
  await nextTick()
  if (props.beside && chosen) (amountIn(root.value) ?? root.value)?.focus({ preventScroll: true })
}, { immediate: true })

// Beside the menu the next order takes the finished one's place, under a finger that may still be
// tapping: nothing can be pressed for a moment, unless the cashier chose it.
const settling = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
watch([() => props.orderId, () => props.chosen], ([, chosen], [previous, before]) => {
  clearTimeout(timer)
  settling.value = props.beside && previous !== null && chosen === before
  if (!settling.value) return
  timer = setTimeout(() => {
    settling.value = false
  }, 700)
  // The pressed button is gone with its order: the keyboard carries on in this one.
  void nextTick(() => {
    if (props.open && document.activeElement === document.body) root.value?.focus({ preventScroll: true })
  })
})
onScopeDispose(() => clearTimeout(timer))
</script>

<template>
  <section
    v-if="beside"
    v-show="open"
    ref="root"
    tabindex="-1"
    :aria-label="order ? `Order ${orderNumber(order)}` : 'Order'"
    class="flex min-h-0 flex-1 flex-col outline-none"
  >
    <CounterOrderView
      v-if="open"
      v-bind="viewProps"
      @cancel="order => emit('cancel', order)"
    />
  </section>
  <AppSlideover
    v-else
    :open="open"
    side="bottom"
    :title="order ? `Order ${orderNumber(order)}` : 'Order'"
    :description="order ? `${orderKindText(order)} · ${order.customer.name}` : undefined"
    :content="{ onOpenAutoFocus: focusAmount }"
    :ui="{ content: 'h-dvh max-h-dvh' }"
    @update:open="value => value || emit('close')"
  >
    <template #content>
      <CounterOrderView
        v-bind="viewProps"
        @cancel="order => emit('cancel', order)"
      />
      <UButton
        v-if="!payment.done"
        icon="i-lucide-x"
        color="neutral"
        variant="ghost"
        aria-label="Close"
        class="absolute end-3 top-3"
        @click="emit('close')"
      />
    </template>
  </AppSlideover>
</template>
