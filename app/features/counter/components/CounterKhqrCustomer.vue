<script setup lang="ts">
/**
 * The order's KHQR over the whole screen, for the customer to scan (D342): the cafe, the order's
 * number, the code and the amount, on white in dark mode too. Nothing of the counter's: no other
 * order, no menu, and messages (which can name another order) wait until it closes (`facing:` in
 * tailwind.css). One tap closes it; `CounterKhqr` closes it when the payment arrives or the code ends.
 */
import type { CounterOrder, KhqrCharge } from '#shared/contracts/orders'
import { orderNumber } from '../utils/counter'
import { khqrAmountText } from '../utils/khqr'

defineProps<{
  charge: KhqrCharge
  order: CounterOrder
  /** "4:32". */
  timeLeft: string
}>()
const open = defineModel<boolean>('open', { required: true })
const { name } = useCafe()
useHead({ htmlAttrs: { 'data-facing-customer': () => (open.value ? '' : undefined) } })
</script>

<template>
  <AppModal
    v-model:open="open"
    fullscreen
    title="Scan to pay"
    :description="`Order ${orderNumber(order)}, ${khqrAmountText(charge)}`"
    :ui="{ content: 'light bg-default' }"
  >
    <template #content>
      <div class="flex min-h-0 flex-1 flex-col items-center justify-center gap-4 overflow-y-auto p-4 text-center text-highlighted">
        <p class="max-w-full text-xl font-semibold wrap-break-word">
          {{ name }}
        </p>
        <p class="text-lg text-muted">
          Order <span class="font-semibold tabular-nums text-highlighted">{{ orderNumber(order) }}</span>
        </p>
        <!-- As big as the screen allows, and never so tall that the amount leaves it. -->
        <QrCode
          :value="charge.qr"
          :label="`KHQR for order ${orderNumber(order)}, ${khqrAmountText(charge)}`"
          class="aspect-square min-h-48 w-full max-w-md shrink"
        />
        <p class="text-4xl font-bold tabular-nums">
          {{ khqrAmountText(charge) }}
        </p>
        <p class="text-muted tabular-nums">
          Scan with your banking app · {{ timeLeft }}
        </p>
      </div>
      <div class="flex justify-center p-4 pb-[max(--spacing(4),env(safe-area-inset-bottom))]">
        <UButton
          label="Close"
          color="neutral"
          variant="outline"
          size="xl"
          block
          class="max-w-md"
          @click="open = false"
        />
      </div>
    </template>
  </AppModal>
</template>
