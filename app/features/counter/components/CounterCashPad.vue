<script setup lang="ts">
/**
 * Cash received (D342): Dollars and Riel side by side, the quick amounts, and a keypad that types into
 * the chosen box. Dollars fill from the cents (5, 5, 0 is $5.50), riel is whole riel. Nothing typed
 * means the exact dollars; Exact with Riel chosen puts in the exact riel. Without a riel rate there is
 * no Riel box, and it says why.
 *
 * The boxes are real fields with `inputmode="none"`: the device's keyboard never opens, and a real
 * keyboard types, deletes and tabs as in any field. The keys leave the focus in the box.
 */
import { toRiel } from '#shared/contracts/order-values'
import type { ExchangeRate } from '#shared/contracts/orders'
import type { CashBox, CashReceived } from '../utils/cash'
import { boxText, KEYPAD_KEYS, NOTHING_RECEIVED, pressKey, typedAmount } from '../utils/cash'
import { rateSetText, rielQuickAmounts, usdQuickAmounts } from '../utils/counter'

const props = defineProps<{
  totalMinor: number
  khrRate: ExchangeRate | null
  timeZone: string | undefined
  now: number
  disabled: boolean
}>()
const received = defineModel<CashReceived>({ required: true })
const box = defineModel<CashBox>('box', { required: true })

const totalKhr = computed(() => (props.khrRate ? toRiel(props.totalMinor, props.khrRate.khrPerUsd) : null))
/** The rate can go while Riel is chosen: the keypad then types dollars. */
const chosen = computed<CashBox>(() => (props.khrRate ? box.value : 'usd'))
const boxes = computed(() => [
  { id: 'usd' as const, label: 'Dollars' },
  ...(props.khrRate ? [{ id: 'riel' as const, label: 'Riel' }] : []),
])
/** What an empty box stands for: the exact dollars, or nothing beside the other box's amount. */
const placeholderOf = (id: CashBox) => (id === 'usd' && received.value.riel === null ? 'Exact' : boxZero[id])
const boxZero: Record<CashBox, string> = { usd: '$0.00', riel: '៛0' }

function setAmount(id: CashBox, amount: number | null) {
  received.value = { ...received.value, [id]: amount }
}

/** The field shows the amount as money after every key, the cursor at its end. */
function onType(event: Event, id: CashBox) {
  const field = event.target as HTMLInputElement
  const amount = typedAmount(field.value, id, received.value[id])
  setAmount(id, amount)
  field.value = boxText(amount, id)
  toEnd(field)
}
const toEnd = (field: HTMLInputElement) => field.setSelectionRange(field.value.length, field.value.length)

const quickAmounts = computed(() => (chosen.value === 'riel'
  ? rielQuickAmounts(totalKhr.value!).map(amount => ({ amount, label: formatRiel(amount) }))
  : usdQuickAmounts(props.totalMinor).map(amount => ({ amount, label: formatMinor(amount) }))))

function takeExact() {
  received.value = chosen.value === 'riel' ? { usd: null, riel: totalKhr.value } : NOTHING_RECEIVED
}
</script>

<template>
  <div class="space-y-3">
    <div
      class="grid gap-2"
      :class="khrRate && 'grid-cols-2'"
    >
      <UFormField
        v-for="{ id, label } in boxes"
        :key="id"
        :label="label"
      >
        <UInput
          :model-value="boxText(received[id], id)"
          inputmode="none"
          autocomplete="off"
          :placeholder="placeholderOf(id)"
          :disabled="disabled"
          class="w-full"
          :ui="{ base: ['text-end font-semibold tabular-nums', chosen === id ? 'ring-2 ring-primary' : 'bg-elevated/50'] }"
          @focus="box = id"
          @click="(event: MouseEvent) => toEnd(event.currentTarget as HTMLInputElement)"
          @input="(event: Event) => onType(event, id)"
        />
      </UFormField>
    </div>
    <p
      v-if="khrRate"
      class="text-xs text-muted"
    >
      At {{ formatRiel(khrRate.khrPerUsd) }} · {{ rateSetText(khrRate, now, timeZone) }}
    </p>
    <p
      v-else
      class="flex items-start gap-1.5 text-sm text-warning"
    >
      <UIcon
        name="i-lucide-triangle-alert"
        class="mt-0.5 size-4 shrink-0"
      />
      No riel rate is set, so no riel now. An admin sets it on the Payments page.
    </p>

    <!-- The keys fill the grid (ui §6: large by the layout, not by a size). A key never takes the focus from the box: a real keyboard carries on there. -->
    <div
      role="group"
      aria-label="Quick amounts"
      class="flex flex-wrap gap-2"
      @mousedown.prevent
    >
      <UButton
        label="Exact"
        color="neutral"
        variant="outline"
        :disabled="disabled"
        class="flex-auto justify-center"
        @click="takeExact"
      />
      <UButton
        v-for="quick in quickAmounts"
        :key="quick.amount"
        :label="quick.label"
        color="neutral"
        variant="outline"
        :disabled="disabled"
        class="flex-auto justify-center tabular-nums"
        @click="setAmount(chosen, quick.amount)"
      />
    </div>
    <div
      role="group"
      aria-label="Keypad"
      class="grid h-54 grid-cols-3 grid-rows-4 gap-2"
      @mousedown.prevent
    >
      <UButton
        v-for="key in KEYPAD_KEYS"
        :key="key"
        :label="key === 'delete' ? undefined : key"
        :icon="key === 'delete' ? 'i-lucide-delete' : undefined"
        :aria-label="key === 'delete' ? 'Delete the last digit' : undefined"
        color="neutral"
        variant="soft"
        :disabled="disabled"
        class="justify-center text-xl font-semibold tabular-nums"
        @click="setAmount(chosen, pressKey(received[chosen], key, chosen))"
      />
    </div>
  </div>
</template>
