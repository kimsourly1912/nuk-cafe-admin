<script setup lang="ts">
/**
 * An item's choices (D93, D343): a dialog from `sm`, a bottom sheet on phones, the same inside. The
 * photo on top, then the name, the price and the description; each option set and add-on group as
 * plain rows, the whole row tappable; the quantity and the button ("Add $5.50") stay at the bottom.
 * While a required group isn't complete the button says what's missing ("Choose Milk") and takes the
 * customer there. Values that only lead to sold-out versions are disabled. Adding is refused while
 * the branch is closed.
 *
 * With `editing` (Your order) it opens with that line's choices and quantity, and the button says
 * Save. The line itself doesn't count against the limits.
 */
import { AppDrawer, AppModal } from '#components'
import type { PublicMenuItem, PublicMenuModifierGroup } from '#shared/contracts/public-menu'
import type { CartLine } from '../utils/cart'
import { canAddLine, MAX_LINE_QUANTITY, remainingQuantity } from '../utils/cart'
import type { Selection } from '../utils/selection'
import { chooseValue, chosenModifierIds, defaultSelection, groupRule, isValueOrderable, refreshSelection, selectionOf, selectionProblems, toggleModifier, unitPriceOf, variationOf } from '../utils/selection'
import MenuItemPrice from './MenuItemPrice.vue'

const props = defineProps<{
  item: PublicMenuItem
  lines: CartLine[]
  closed: boolean
  /** The branch takes no online orders at all (D328): the button says so instead of "Closed now". */
  ordersOff?: boolean
  /** Why the branch is closed ("Opens today at 7:00 AM"), shown under the button. */
  closedNote?: string
  /** A line of the order to change, in place of adding one. */
  editing?: CartLine
}>()
type Choices = { variationId: string, modifierIds: string[], quantity: number }
const emit = defineEmits<{ add: [line: Choices], save: [line: Choices] }>()
const open = defineModel<boolean>('open', { default: false })

const { isCompact } = useLayoutContext()
const Shell = computed(() => (isCompact.value ? AppDrawer : AppModal))
/** No title bar: the name is under the photo, and only the X stays at the top. */
const shellUi = computed(() => ({
  content: isCompact.value ? 'max-h-[92dvh]' : 'sm:max-w-lg',
  header: 'absolute end-3 top-3 z-10 min-h-0 border-0 p-0 sm:px-0',
  title: 'sr-only',
  body: 'overflow-y-auto',
  close: 'static rounded-full bg-default',
}))

const selection = ref<Selection>(defaultSelection(props.item))
const quantity = ref(1)
/** Set once the customer tried to add an incomplete choice: the missing groups say so. */
const revealed = ref(false)
const lostExtras = ref(false)

// Every opening starts fresh (the same item again too: "Add another" is a new choice).
// Menu refreshes replace the object. Keep this customer's choices, including an
// unavailable selection, so a refresh can never silently substitute another size.
watch([open, () => props.item.id, () => props.editing?.key], ([isOpen]) => {
  if (!isOpen) return
  const line = props.editing
  selection.value = line ? selectionOf(props.item, line) : defaultSelection(props.item)
  quantity.value = line?.quantity ?? 1
  // An add-on the line had is gone: say so, and show what to choose again.
  lostExtras.value = Boolean(line && chosenModifierIds(props.item, selection.value).length < line.modifierIds.length)
  revealed.value = lostExtras.value
}, { immediate: true })

watch(() => props.item, (item, previous) => {
  if (!open.value || item.id !== previous.id) return
  const current = selection.value
  const next = refreshSelection(item, current)
  if (Object.values(next.modifiers).flat().length < Object.values(current.modifiers).flat().length) {
    lostExtras.value = true
    revealed.value = true
  }
  selection.value = next
})

const problems = computed(() => selectionProblems(props.item, selection.value))
const problemOf = (target: string) => (revealed.value ? problems.value.find(p => p.target === target)?.message : undefined)
const total = computed(() => unitPriceOf(props.item, selection.value) * quantity.value)
/** The chosen version's promotion (M1, D163), and the unit price before it. */
const shownVersion = computed(() => variationOf(props.item, selection.value) ?? props.item.variations[0])
const regularUnit = computed(() => {
  const version = shownVersion.value
  if (!version || version.regularPriceMinor === null) return null
  return unitPriceOf(props.item, selection.value) + version.regularPriceMinor - version.priceMinor
})

const shownPrice = computed(() => ({
  minor: unitPriceOf(props.item, selection.value),
  regularMinor: regularUnit.value,
  promotion: shownVersion.value?.promotion ?? null,
}))

const choice = computed(() => {
  const version = variationOf(props.item, selection.value)
  if (!version || problems.value.length) return null
  return { variationId: version.id, modifierIds: chosenModifierIds(props.item, selection.value), note: props.editing?.note }
})
const otherLines = computed(() => props.lines.filter(line => line.key !== props.editing?.key))
const remaining = computed(() => choice.value ? remainingQuantity(otherLines.value, choice.value) : MAX_LINE_QUANTITY)
const exceedsLimit = computed(() => quantity.value > remaining.value)
const limitMessage = computed(() => {
  if (!choice.value || props.closed || remaining.value === MAX_LINE_QUANTITY) return
  if (!canAddLine(otherLines.value, choice.value)) return 'Your order is full. Remove a line to add another choice.'
  if (!remaining.value) return `You already have ${MAX_LINE_QUANTITY} of this choice in your order.`
  return `You can add up to ${remaining.value} more of this choice.`
})

const buttonLabel = computed(() => {
  if (props.item.soldOut) return 'Sold out'
  if (props.closed) return props.ordersOff ? 'No online orders' : 'Closed now'
  if (exceedsLimit.value) return remaining.value ? 'Reduce quantity' : 'Limit reached'
  return problems.value[0]?.action ?? (props.editing ? 'Save' : `Add ${formatMinor(total.value)}`)
})

/** One option set as radio items: its values, disabled when they'd only lead to sold-out versions. */
function valueItems(setIndex: number) {
  const set = props.item.optionSets[setIndex]!
  const single = props.item.optionSets.length === 1
  return set.values.map((value) => {
    const orderable = isValueOrderable(props.item, setIndex, value.id)
    // With one option set a value is a version: its price is known. With two it depends on both,
    // so the version is the one this value gives with the other set's current choice.
    const version = single ? props.item.variations.find(v => v.valueIds[0] === value.id) : variationOf(props.item, chooseValue(props.item, selection.value, setIndex, value.id))
    return {
      label: value.name,
      value: value.id,
      disabled: !orderable,
      description: !orderable && single ? 'Sold out' : version?.regularPriceMinor != null ? `was ${formatMinor(version.regularPriceMinor)}` : undefined,
      price: version ? (version.priceMinor > 0 ? formatMinor(version.priceMinor) : 'Free') : undefined,
    }
  })
}

const priceDelta = (minor: number) => (minor > 0 ? `+${formatMinor(minor)}` : 'Free')
/** A plain row, without the card's box; the card variant makes the whole row tappable. */
const ROW = 'rounded-none border-0 px-0 py-2.5 hover:bg-transparent has-data-[state=checked]:bg-transparent'
const radioUi = { fieldset: 'gap-0', item: ROW, wrapper: 'min-w-0' }
const checkboxUi = { root: ROW, wrapper: 'min-w-0' }
const chosenIn = (group: PublicMenuModifierGroup) => selection.value.modifiers[group.id] ?? []
const isRadioGroup = (group: PublicMenuModifierGroup) => group.minSelect === 1 && group.maxSelect === 1 && chosenIn(group).length <= 1

function toggle(group: PublicMenuModifierGroup, modifierId: string) {
  selection.value = { ...selection.value, modifiers: { ...selection.value.modifiers, [group.id]: toggleModifier(group, chosenIn(group), modifierId) } }
}
function pickOne(group: PublicMenuModifierGroup, modifierId: string) {
  selection.value = { ...selection.value, modifiers: { ...selection.value.modifiers, [group.id]: [modifierId] } }
}

function submit() {
  if (props.item.soldOut || props.closed) return
  const problem = problems.value[0]
  if (problem) {
    revealed.value = true
    const section = document.getElementById(`choice-${props.item.id}-${problem.target}`)
    section?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    section?.focus({ preventScroll: true })
    return
  }
  if (!choice.value || exceedsLimit.value) return
  const { variationId, modifierIds } = choice.value
  const line = { variationId, modifierIds, quantity: quantity.value }
  if (props.editing) emit('save', line)
  else emit('add', line)
  open.value = false
}
</script>

<template>
  <component
    :is="Shell"
    v-model:open="open"
    :title="item.name"
    :ui="shellUi"
  >
    <template #body>
      <div class="space-y-5">
        <div class="space-y-1">
          <!-- 4:3, the photo's own shape (D158), small enough that the first choice shows under it. -->
          <MenuItemImage
            v-if="item.image || item.imageUrl"
            :image="item.image"
            :src="item.imageUrl"
            usage="detail"
            sizes="16rem"
            eager
            class="mx-auto mb-3 aspect-4/3 w-64 max-w-full rounded-lg"
          />
          <!-- The dialog's title says the name already -->
          <p
            aria-hidden="true"
            class="pe-10 text-lg font-semibold wrap-break-word text-highlighted"
          >
            {{ item.name }}
          </p>
          <p class="flex flex-wrap items-center gap-x-2 gap-y-1">
            <MenuItemPrice v-bind="shownPrice" />
          </p>
          <p
            v-if="item.description"
            class="text-sm wrap-break-word text-muted"
          >
            {{ item.description }}
          </p>
        </div>

        <p
          v-if="problemOf('version')"
          class="text-sm text-error"
        >
          {{ problemOf('version') }}
        </p>

        <!-- Each group is its own block: a divider between groups and a stronger heading. -->
        <div class="divide-y divide-default">
          <!-- The padding is on a wrapper: a fieldset's own padding ignores its legend. -->
          <div
            v-for="(set, setIndex) in item.optionSets"
            :key="set.id"
            class="py-4 first:pt-0 last:pb-0"
          >
            <fieldset class="space-y-1">
              <!-- Room at the end for the X, which stays at the top while the groups scroll under it. -->
              <legend class="flex w-full items-center justify-between gap-2 pe-10">
                <span class="font-semibold text-highlighted">{{ set.name }}</span>
                <UBadge
                  label="Required · choose 1"
                  color="neutral"
                  variant="subtle"
                  size="sm"
                />
              </legend>
              <URadioGroup
                :model-value="selection.values[setIndex]"
                :items="valueItems(setIndex)"
                :aria-label="set.name"
                variant="card"
                :ui="radioUi"
                @update:model-value="value => selection = chooseValue(item, selection, setIndex, String(value))"
              >
                <template #label="{ item: option }">
                  <span class="flex w-full items-center justify-between gap-3">
                    <span class="min-w-0 wrap-break-word">{{ option.label }}</span>
                    <span
                      v-if="option.price"
                      class="shrink-0"
                    >{{ option.price }}</span>
                  </span>
                </template>
              </URadioGroup>
            </fieldset>
          </div>

          <div
            v-for="group in item.modifierGroups"
            :key="group.id"
            class="py-4 first:pt-0 last:pb-0"
          >
            <fieldset
              :id="`choice-${item.id}-${group.id}`"
              tabindex="-1"
              class="space-y-1 rounded-md outline-none"
              :aria-describedby="problemOf(group.id) ? `problem-${item.id}-${group.id}` : undefined"
            >
              <!-- Room at the end for the X, which stays at the top while the groups scroll under it. -->
              <legend class="flex w-full items-center justify-between gap-2 pe-10">
                <span class="font-semibold text-highlighted">{{ group.name }}</span>
                <UBadge
                  :label="groupRule(group)"
                  :color="problemOf(group.id) ? 'error' : 'neutral'"
                  variant="subtle"
                  size="sm"
                />
              </legend>
              <p
                v-if="problemOf(group.id)"
                :id="`problem-${item.id}-${group.id}`"
                class="text-sm text-error"
              >
                {{ problemOf(group.id) }}
              </p>
              <URadioGroup
                v-if="isRadioGroup(group)"
                :model-value="chosenIn(group)[0]"
                :items="group.modifiers.map(m => ({ label: m.name, value: m.id, price: priceDelta(m.priceDeltaMinor) }))"
                :aria-label="group.name"
                variant="card"
                :ui="radioUi"
                @update:model-value="value => pickOne(group, String(value))"
              >
                <template #label="{ item: option }">
                  <span class="flex w-full items-center justify-between gap-3">
                    <span class="min-w-0 wrap-break-word">{{ option.label }}</span>
                    <span
                      v-if="option.price"
                      class="shrink-0"
                    >{{ option.price }}</span>
                  </span>
                </template>
              </URadioGroup>
              <div v-else>
                <UCheckbox
                  v-for="modifier in group.modifiers"
                  :key="modifier.id"
                  :model-value="chosenIn(group).includes(modifier.id)"
                  variant="card"
                  :ui="checkboxUi"
                  :disabled="!chosenIn(group).includes(modifier.id) && group.maxSelect !== null && group.maxSelect !== 1 && chosenIn(group).length >= group.maxSelect"
                  @update:model-value="toggle(group, modifier.id)"
                >
                  <template #label>
                    <span class="flex w-full items-center justify-between gap-3">
                      <span class="min-w-0 wrap-break-word">{{ modifier.name }}</span>
                      <span class="shrink-0">{{ priceDelta(modifier.priceDeltaMinor) }}</span>
                    </span>
                  </template>
                </UCheckbox>
              </div>
            </fieldset>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <div class="w-full space-y-2">
        <p
          v-if="lostExtras"
          role="status"
          class="text-sm text-warning"
        >
          Some add-ons are no longer available and were removed. Check your choices.
        </p>
        <p
          v-if="limitMessage"
          role="status"
          class="text-sm"
          :class="exceedsLimit ? 'text-warning' : 'text-muted'"
        >
          {{ limitMessage }}
        </p>
        <div class="flex w-full items-center flex-wrap gap-3">
          <QuantityStepper
            v-model="quantity"
            :max="MAX_LINE_QUANTITY"
            :disabled="item.soldOut || closed || !remaining"
            :label="item.name"
            class="shrink-0"
          />
          <UButton
            :label="buttonLabel"
            :disabled="item.soldOut || closed || exceedsLimit"
            block
            class="min-w-fit flex-1"
            @click="submit"
          />
        </div>
        <p
          v-if="closed && closedNote"
          class="text-center text-sm text-muted"
        >
          {{ closedNote }}
        </p>
      </div>
    </template>
  </component>
</template>
