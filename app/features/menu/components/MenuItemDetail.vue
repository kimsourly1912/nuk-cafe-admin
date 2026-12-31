<script setup lang="ts">
/**
 * An item's detail (D93): a dialog from `sm`, a bottom sheet on phones. The customer picks one
 * value per option set (the version, D44) and the add-ons each group allows, then a quantity; the
 * footer's button adds it with its total ("Add to order · $5.50"). While a required group isn't
 * complete the button says what's missing ("Choose Milk") and takes the customer there. Values
 * that only lead to sold-out versions are disabled. Adding is refused while the branch is closed.
 */
import { AppDrawer, AppModal } from '#components'
import type { PublicMenuItem, PublicMenuModifierGroup } from '#shared/contracts/public-menu'
import type { CartLine } from '../utils/cart'
import { canAddLine, MAX_LINE_QUANTITY, remainingQuantity } from '../utils/cart'
import type { Selection } from '../utils/selection'
import { chooseValue, chosenModifierIds, defaultSelection, groupRule, isValueOrderable, refreshSelection, selectionProblems, toggleModifier, unitPriceOf, variationOf } from '../utils/selection'

const props = defineProps<{
  item: PublicMenuItem
  lines: CartLine[]
  closed: boolean
  /** The branch takes no online orders at all (D328): the button says so instead of "Closed now". */
  ordersOff?: boolean
  /** Why the branch is closed ("Opens today at 7:00 AM"), shown under the button. */
  closedNote?: string
}>()
const emit = defineEmits<{ add: [line: { variationId: string, modifierIds: string[], quantity: number }] }>()
const open = defineModel<boolean>('open', { default: false })

const { isCompact } = useLayoutContext()
const Shell = computed(() => (isCompact.value ? AppDrawer : AppModal))

const selection = ref<Selection>(defaultSelection(props.item))
const quantity = ref(1)
/** Set once the customer tried to add an incomplete choice: the missing groups say so. */
const revealed = ref(false)
const lostExtras = ref(false)

// Every opening starts fresh (the same item again too: "Add another" is a new choice).
// Menu refreshes replace the object. Keep this customer's choices, including an
// unavailable selection, so a refresh can never silently substitute another size.
watch([open, () => props.item.id], ([isOpen]) => {
  if (!isOpen) return
  selection.value = defaultSelection(props.item)
  quantity.value = 1
  revealed.value = false
  lostExtras.value = false
})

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

const choice = computed(() => {
  const version = variationOf(props.item, selection.value)
  if (!version || problems.value.length) return null
  return { variationId: version.id, modifierIds: chosenModifierIds(props.item, selection.value) }
})
const remaining = computed(() => choice.value ? remainingQuantity(props.lines, choice.value) : MAX_LINE_QUANTITY)
const exceedsLimit = computed(() => quantity.value > remaining.value)
const limitMessage = computed(() => {
  if (!choice.value || props.closed || remaining.value === MAX_LINE_QUANTITY) return
  if (!canAddLine(props.lines, choice.value)) return 'Your order is full. Remove a line to add another choice.'
  if (!remaining.value) return `You already have ${MAX_LINE_QUANTITY} of this choice in your order.`
  return `You can add up to ${remaining.value} more of this choice.`
})

const buttonLabel = computed(() => {
  if (props.item.soldOut) return 'Sold out'
  if (props.closed) return props.ordersOff ? 'No online orders' : 'Closed now'
  if (exceedsLimit.value) return remaining.value ? 'Reduce quantity' : 'Limit reached'
  return problems.value[0]?.action ?? `Add to order · ${formatMinor(total.value)}`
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
/** Options are card rows (the whole row is the target): `p-3` inside, `gap-2` between neighbours. */
const radioUi = { fieldset: 'gap-y-2', item: 'p-3' }
const checkboxUi = { root: 'p-3' }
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
  emit('add', { ...choice.value, quantity: quantity.value })
  open.value = false
}
</script>

<template>
  <component
    :is="Shell"
    v-model:open="open"
    :title="item.name"
    :description="item.description || undefined"
    :ui="isCompact ? { content: 'max-h-[92dvh]', body: 'overflow-y-auto' } : { content: 'sm:max-w-lg' }"
  >
    <template #body>
      <div class="space-y-6">
        <!-- 4:3, the photo's own shape (D158): the whole dish, not a strip of it. -->
        <MenuItemImage
          v-if="item.image || item.imageUrl"
          :image="item.image"
          :src="item.imageUrl"
          usage="detail"
          eager
          class="aspect-4/3 w-full rounded-lg"
        />
        <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p
            class="font-semibold"
            :class="regularUnit === null ? 'text-highlighted' : 'text-error'"
          >
            {{ formatMinor(unitPriceOf(item, selection)) }}
          </p>
          <template v-if="regularUnit !== null && shownVersion?.promotion">
            <s class="text-sm text-muted"><span class="sr-only">was </span>{{ formatMinor(regularUnit) }}</s>
            <UBadge
              :label="shownVersion.promotion.label"
              color="error"
              variant="subtle"
              size="sm"
            />
            <span class="text-sm text-muted">{{ shownVersion.promotion.name }}</span>
          </template>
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
            class="py-5 first:pt-0 last:pb-0"
          >
            <fieldset class="space-y-2">
              <legend class="flex w-full items-center justify-between gap-2">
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
                    <span>{{ option.label }}</span>
                    <span v-if="option.price">{{ option.price }}</span>
                  </span>
                </template>
              </URadioGroup>
            </fieldset>
          </div>

          <div
            v-for="group in item.modifierGroups"
            :key="group.id"
            class="py-5 first:pt-0 last:pb-0"
          >
            <fieldset
              :id="`choice-${item.id}-${group.id}`"
              tabindex="-1"
              class="space-y-2 rounded-md outline-none"
              :aria-describedby="problemOf(group.id) ? `problem-${item.id}-${group.id}` : undefined"
            >
              <legend class="flex w-full items-center justify-between gap-2">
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
                    <span>{{ option.label }}</span>
                    <span v-if="option.price">{{ option.price }}</span>
                  </span>
                </template>
              </URadioGroup>
              <div
                v-else
                class="space-y-2"
              >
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
                      <span>{{ modifier.name }}</span>
                      <span v-if="priceDelta(modifier.priceDeltaMinor)">{{ priceDelta(modifier.priceDeltaMinor) }}</span>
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
        <div class="flex w-full items-center gap-3">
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
            class="flex-1"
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
