<script setup lang="ts">
/**
 * An item's detail (D93): a dialog from `sm`, a bottom sheet on phones. The customer picks one
 * value per option set (the version, D44) and the add-ons each group allows, then a quantity; the
 * footer's button adds it with its total ("Add to order · $5.50"). While a required group isn't
 * complete the button says what's missing ("Choose Milk") and takes the customer there. Values
 * that only lead to sold-out versions are disabled. Adding is refused while the branch is closed.
 *
 * On a customer's phone (D339, `useCustomerPhone`): the photo is small, beside the name and price in
 * the sheet's header; pick-one groups are tiles (full rows when they are many or long) that say what
 * they cost more than the cheapest; add-ons are flat rows; a group's rule shows only while it matters.
 */
import { AppDrawer, AppModal } from '#components'
import type { PublicMenuItem, PublicMenuModifierGroup } from '#shared/contracts/public-menu'
import type { CartLine } from '../utils/cart'
import { canAddLine, MAX_LINE_QUANTITY, remainingQuantity } from '../utils/cart'
import type { Selection } from '../utils/selection'
import { chooseValue, chosenModifierIds, defaultSelection, fitsTiles, groupRule, isValueOrderable, pendingRule, priceDifferences, refreshSelection, selectionProblems, toggleModifier, unitPriceOf, variationOf } from '../utils/selection'
import MenuItemPrice from './MenuItemPrice.vue'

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
const phone = useCustomerPhone()
const Shell = computed(() => (isCompact.value ? AppDrawer : AppModal))
const shellUi = computed(() => {
  if (!isCompact.value) return { content: 'sm:max-w-lg' }
  const sheet = { content: 'max-h-[92dvh]', body: 'overflow-y-auto' }
  // The photo sits in the header's actions, drawn first; the X keeps its corner.
  return phone.value
    ? { ...sheet, header: 'relative gap-3 pe-14', wrapper: 'self-center', title: 'text-lg', actions: 'order-first ms-0', close: 'absolute end-2 top-1' }
    : sheet
})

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

const shownPrice = computed(() => ({
  minor: unitPriceOf(props.item, selection.value),
  regularMinor: regularUnit.value,
  promotion: shownVersion.value?.promotion ?? null,
}))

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
  return problems.value[0]?.action ?? `${phone.value ? 'Add' : 'Add to order'} · ${formatMinor(total.value)}`
})

/** One option set as radio items: its values, disabled when they'd only lead to sold-out versions. */
function valueItems(setIndex: number) {
  const set = props.item.optionSets[setIndex]!
  const single = props.item.optionSets.length === 1
  const differences = phone.value ? priceDifferences(props.item, selection.value, setIndex) : {}
  return set.values.map((value) => {
    const orderable = isValueOrderable(props.item, setIndex, value.id)
    if (phone.value) return { label: value.name, value: value.id, disabled: !orderable, price: orderable ? moreText(differences[value.id]) : 'Sold out' }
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

const moreText = (minor = 0) => (minor > 0 ? `+${formatMinor(minor)}` : undefined)
const priceDelta = (minor: number) => moreText(minor) ?? (phone.value ? undefined : 'Free')
/**
 * Options are card rows (the whole row is the target): `p-3` inside, `gap-2` between neighbours.
 * On a customer's phone tiles in two columns or, when the names are many or long, flat rows.
 */
const FLAT_ROW = 'min-h-12 items-center rounded-none border-0 border-b border-default px-0 py-3 text-base last:border-b-0 hover:bg-transparent has-data-[state=checked]:border-default has-data-[state=checked]:bg-transparent'
const flatRowsUi = { fieldset: 'gap-0', item: FLAT_ROW, label: 'text-base' }
const tilesUi = { fieldset: 'grid grid-cols-2 gap-2', item: 'min-h-14 items-center rounded-xl p-3', wrapper: 'min-w-0', label: 'text-base/5 wrap-break-word' }
function radioUi(names: string[]) {
  if (!phone.value) return { fieldset: 'gap-y-2', item: 'p-3' }
  return fitsTiles(names) ? tilesUi : flatRowsUi
}
/** A tile's price goes under its name; a row's at its end. */
const optionClass = (names: string[]) => (phone.value && fitsTiles(names) ? 'flex flex-col' : 'flex w-full items-center justify-between gap-3')
const checkboxUi = computed(() => (phone.value ? { root: FLAT_ROW, label: 'text-base' } : { root: 'p-3' }))
/** The price beside an option: quiet on a phone, where it's only what it adds. */
const priceClass = computed(() => (phone.value ? 'shrink-0 text-sm font-normal text-toned' : ''))
const namesOf = (options: { name: string }[]) => options.map(option => option.name)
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
    :ui="shellUi"
    :handle="isCompact ? phone : undefined"
  >
    <template
      v-if="phone"
      #description
    >
      <!-- A long description scrolls here, so the choices keep the screen -->
      <span
        v-if="item.description"
        class="mb-1 block max-h-24 overflow-y-auto wrap-break-word scrollbar-thin"
      >{{ item.description }}</span>
      <span class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <MenuItemPrice v-bind="shownPrice" />
      </span>
    </template>
    <template
      v-if="phone && (item.image || item.imageUrl)"
      #actions
    >
      <MenuItemImage
        :image="item.image"
        :src="item.imageUrl"
        usage="card"
        eager
        class="size-18 self-start rounded-xl"
      />
    </template>
    <template #body>
      <div class="space-y-6">
        <!-- 4:3, the photo's own shape (D158): the whole dish, not a strip of it. -->
        <MenuItemImage
          v-if="!phone && (item.image || item.imageUrl)"
          :image="item.image"
          :src="item.imageUrl"
          usage="detail"
          eager
          class="aspect-4/3 w-full rounded-lg"
        />
        <p
          v-if="!phone"
          class="flex flex-wrap items-center gap-x-2 gap-y-1"
        >
          <MenuItemPrice v-bind="shownPrice" />
        </p>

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
                  v-if="!phone"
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
                :ui="radioUi(namesOf(set.values))"
                @update:model-value="value => selection = chooseValue(item, selection, setIndex, String(value))"
              >
                <template #label="{ item: option }">
                  <span :class="optionClass(namesOf(set.values))">
                    <span class="min-w-0 wrap-break-word">{{ option.label }}</span>
                    <span
                      v-if="option.price"
                      :class="priceClass"
                    >{{ option.price }}</span>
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
                <span
                  v-if="phone"
                  class="shrink-0 text-sm text-muted"
                >{{ problemOf(group.id) ? '' : pendingRule(group, chosenIn(group)) }}</span>
                <UBadge
                  v-else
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
                :ui="radioUi(namesOf(group.modifiers))"
                @update:model-value="value => pickOne(group, String(value))"
              >
                <template #label="{ item: option }">
                  <span :class="optionClass(namesOf(group.modifiers))">
                    <span class="min-w-0 wrap-break-word">{{ option.label }}</span>
                    <span
                      v-if="option.price"
                      :class="priceClass"
                    >{{ option.price }}</span>
                  </span>
                </template>
              </URadioGroup>
              <div
                v-else
                :class="phone ? '' : 'space-y-2'"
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
                      <span class="min-w-0 wrap-break-word">{{ modifier.name }}</span>
                      <span
                        v-if="priceDelta(modifier.priceDeltaMinor)"
                        :class="priceClass"
                      >{{ priceDelta(modifier.priceDeltaMinor) }}</span>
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
        <div class="flex w-full items-center gap-3 max-sm:flex-wrap">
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
            class="flex-1 max-sm:min-w-fit"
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
