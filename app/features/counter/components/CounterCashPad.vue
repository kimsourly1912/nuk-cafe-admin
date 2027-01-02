<script setup lang="ts">
/**
 * Cash received (D342, D344): dollars and riel side by side with a thin line between, one row of quick
 * amounts, and a keypad that types into the chosen amount. Dollars fill from the cents (5, 5, 0 is
 * $5.50), riel is whole riel. Nothing typed means the exact dollars; Exact with riel chosen puts in the
 * exact riel. The first key after a quick amount starts a new one. Without a riel rate there is no
 * riel, and it says why. Beside the menu (`folded`) the keypad waits behind "Type an amount".
 *
 * The amounts are real fields with `inputmode="none"`: the device's keyboard never opens, and a real
 * keyboard types, deletes and tabs as in any field. The keys leave the focus where it is, so the
 * chosen field draws its own cursor.
 */
import { refAutoReset } from '@vueuse/core'
import { toRiel } from '#shared/contracts/order-values'
import type { ExchangeRate } from '#shared/contracts/orders'
import type { CashBox, CashReceived, KeypadKey } from '../utils/cash'
import { boxText, KEYPAD_KEYS, NOTHING_RECEIVED } from '../utils/cash'
import { rateSetText, rielQuickAmounts, usdQuickAmounts } from '../utils/counter'
import { pressKeyAfter, typeAfter } from '../utils/keypad'

const props = defineProps<{
  totalMinor: number
  khrRate: ExchangeRate | null
  timeZone: string | undefined
  now: number
  disabled: boolean
  folded: boolean
}>()
const received = defineModel<CashReceived>({ required: true })
const box = defineModel<CashBox>('box', { required: true })
/** The box whose amount came from a quick button. */
const quick = defineModel<CashBox | null>('quick', { required: true })

const totalKhr = computed(() => (props.khrRate ? toRiel(props.totalMinor, props.khrRate.khrPerUsd) : null))
/** The rate can go while riel is chosen: the keypad then types dollars. */
const chosen = computed<CashBox>(() => (props.khrRate ? box.value : 'usd'))
const boxes = computed(() => [
  { id: 'usd' as const, label: 'Gives dollars' },
  ...(props.khrRate ? [{ id: 'riel' as const, label: 'Gives riel' }] : []),
])
/** What an empty box stands for: the exact dollars, or nothing beside the other box's amount. */
const placeholderOf = (id: CashBox) => (id === 'usd' && received.value.riel === null ? 'Exact' : boxZero[id])
const boxZero: Record<CashBox, string> = { usd: '$0.00', riel: '៛0' }

function setAmount(id: CashBox, amount: number | null, fromQuick = false) {
  quick.value = fromQuick ? id : null
  received.value = { ...received.value, [id]: amount }
}

// The pressed key lights up, also when a real keyboard typed it.
const lit = refAutoReset<string | null>(null, 300)

/** The field shows the amount as money after every key, the cursor at its end. */
function onType(event: Event, id: CashBox) {
  const field = event.target as HTMLInputElement
  const { inputType, data } = event as InputEvent
  const amount = typeAfter(quick.value === id, { inputType, data, text: field.value }, id, received.value[id])
  setAmount(id, amount)
  lit.value = inputType?.startsWith('delete') ? 'delete' : data ?? null
  field.value = boxText(amount, id)
  toEnd(field)
}
/** Beside the menu `/` still goes to the search: no amount has one, and page shortcuts skip a field in use. */
function onKey(event: KeyboardEvent) {
  if (props.folded && event.key === '/') (event.target as HTMLInputElement).blur()
}
const toEnd = (field: HTMLInputElement) => field.setSelectionRange(field.value.length, field.value.length)

function press(key: KeypadKey) {
  setAmount(chosen.value, pressKeyAfter(quick.value === chosen.value, received.value[chosen.value], key, chosen.value))
  lit.value = key
}

const quickAmounts = computed(() => (chosen.value === 'riel'
  ? rielQuickAmounts(totalKhr.value!).map(amount => ({ amount, label: formatRiel(amount) }))
  : usdQuickAmounts(props.totalMinor).map(amount => ({ amount, label: formatMinor(amount) }))))
const isExact = computed(() => (chosen.value === 'riel'
  ? received.value.usd === null && received.value.riel === totalKhr.value
  : received.value.usd === null && received.value.riel === null))
const isQuick = (amount: number) => quick.value === chosen.value && received.value[chosen.value] === amount

function takeExact() {
  quick.value = chosen.value
  received.value = chosen.value === 'riel' ? { usd: null, riel: totalKhr.value } : NOTHING_RECEIVED
}

const typing = ref(false)
const showsKeys = computed(() => !props.folded || typing.value)
const keypad = useTemplateRef('keypad')
/** Unfolded below a long order, the keys come into view. */
function toggleKeys() {
  typing.value = !typing.value
  if (typing.value) void nextTick(() => keypad.value?.scrollIntoView({ block: 'nearest' }))
}
</script>

<template>
  <div :class="folded ? 'space-y-3' : 'space-y-2'">
    <div
      class="grid divide-x divide-default border-b border-default pb-1"
      :class="khrRate && 'grid-cols-2'"
    >
      <UFormField
        v-for="{ id, label } in boxes"
        :key="id"
        :label="label"
        class="min-w-0 not-first:ps-4"
        :ui="{ label: chosen === id ? 'text-primary' : 'text-muted', container: 'relative mt-0' }"
      >
        <UInput
          :model-value="boxText(received[id], id)"
          variant="none"
          inputmode="none"
          autocomplete="off"
          :placeholder="placeholderOf(id)"
          :disabled="disabled"
          class="w-full"
          :ui="{ base: 'px-0 text-xl sm:text-xl md:text-xl font-semibold tabular-nums caret-transparent' }"
          @focus="box = id"
          @click="(event: MouseEvent) => toEnd(event.currentTarget as HTMLInputElement)"
          @input="(event: Event) => onType(event, id)"
          @keydown="onKey"
        />
        <!-- The cursor, after the amount: the field's own would show only while it has the focus. -->
        <span
          v-if="chosen === id && !disabled"
          aria-hidden="true"
          class="pointer-events-none absolute inset-y-0 start-0 flex items-center text-xl font-semibold tabular-nums"
        >
          <span class="invisible">{{ boxText(received[id], id) }}</span>
          <span class="ms-px h-6 w-0.5 bg-primary motion-safe:animate-cursor" />
        </span>
      </UFormField>
    </div>

    <div
      role="group"
      aria-label="Quick amounts"
      class="-mx-1 flex gap-2 overflow-x-auto p-1 scrollbar-none"
      @mousedown.prevent
    >
      <UButton
        label="Exact"
        :color="isExact ? 'primary' : 'neutral'"
        :variant="isExact ? 'soft' : 'outline'"
        :aria-pressed="isExact"
        :disabled="disabled"
        class="flex-auto shrink-0 justify-center"
        @click="takeExact"
      />
      <UButton
        v-for="{ amount, label } in quickAmounts"
        :key="amount"
        :label="label"
        :color="isQuick(amount) ? 'primary' : 'neutral'"
        :variant="isQuick(amount) ? 'soft' : 'outline'"
        :aria-pressed="isQuick(amount)"
        :disabled="disabled"
        class="flex-auto shrink-0 justify-center tabular-nums"
        @click="setAmount(chosen, amount, true)"
      />
    </div>

    <UButton
      v-if="folded"
      :label="typing ? 'Hide the keypad' : 'Type an amount'"
      icon="i-lucide-calculator"
      color="neutral"
      variant="ghost"
      block
      :aria-expanded="typing"
      :disabled="disabled"
      @mousedown.prevent
      @click="toggleKeys"
    />
    <!-- No boxes: the keys fill their grid, and a pressed one lights up. A key never takes the focus from the amount: a real keyboard carries on there. -->
    <div
      v-if="showsKeys"
      ref="keypad"
      role="group"
      aria-label="Keypad"
      class="grid h-50 grid-cols-3 grid-rows-4 gap-2"
      @mousedown.prevent
    >
      <UButton
        v-for="key in KEYPAD_KEYS"
        :key="key"
        :label="key === 'delete' ? undefined : key"
        :icon="key === 'delete' ? 'i-lucide-delete' : undefined"
        :aria-label="key === 'delete' ? 'Delete the last digit' : undefined"
        color="neutral"
        variant="ghost"
        :disabled="disabled"
        class="justify-center text-xl font-semibold tabular-nums motion-safe:duration-200"
        :class="lit === key && 'bg-primary/15 text-primary hover:bg-primary/15'"
        @click="press(key)"
      />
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
  </div>
</template>
