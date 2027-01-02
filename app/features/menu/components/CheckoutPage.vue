<script setup lang="ts">
/**
 * `/checkout`, Your order (step 6.2b, D100, D343, D345): the order kept in this browser, priced by the
 * server, then placed. One page for changing the order and placing it: one column with a fixed bar for
 * the total and the button, and from `lg` a second column for them, so the total is always in sight.
 *
 * - **Where:** the table a QR code named, else pickup at the branch. A table comes only from its code.
 *   Four hours after the scan it asks "Are you still at Table 5?" before an order (D338).
 * - **Items:** Edit (the choices sheet; the menu is read only then) and the quantity; "−" at 1 removes,
 *   with Undo. One that can't be ordered says why and offers Edit and Remove. Prices come from the
 *   server's quote, never from the page. "Clear all" asks first.
 * - **A free drink** (D346), for a customer who has one and a drink in the order it can be: a switch, off at
 *   first, then "Free drink −$3.00" above the total.
 * - **One note** for the cafe, for the whole order.
 * - **No account needed** (D156), and no name asked: Place order makes this browser a guest. "Sign in" is
 *   in the header. An account orders under its own name, verified email or not.
 * - **Changes:** prices that changed since the customer saw them are struck through with a warning and
 *   the new total. A refused order says why, on the page; a lost answer offers Try again with the same
 *   key (never a second order).
 *
 * Browser-only (`routeRules`, D100): everything on it is this visitor's own.
 */
import { BRANCH_LOCKED } from '#shared/contracts/plan-values'
import { useMounted } from '@vueuse/core'
import { ORDER_NOTE_MAX } from '#shared/contracts/order-values'
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { ACCOUNT_PATHS, AccountButton, accountLink, useCustomerAccount } from '~/features/account'
import { tableName } from '~/features/orders'
import { useCheckout } from '../composables/useCheckout'
import type { CartLine } from '../utils/cart'
import { clearText, priceKey } from '../utils/cart'
import { menuItems, menuSections } from '../utils/menu'
import { quotedLineView } from '../utils/order-line'
import { checkoutWaitMessage, previousTotalMinor } from '../utils/checkout'
import { openingText } from '../utils/opening'
import CheckoutTotal from './CheckoutTotal.vue'
import LineRemoved from './LineRemoved.vue'
import type MenuItemDetail from './MenuItemDetail.vue'
import OrderLine from './OrderLine.vue'

const tenantPath = useTenantPath()

const mounted = useMounted()
const checkout = useCheckout()
const { cart, quote, quoteSettling, change, placing, placed, failure, waitSeconds, quoteWaitSeconds } = checkout
const { account, known } = useCustomerAccount()
const route = useRoute()

const lines = computed(() => cart.lines.value)
/** The line just removed: offered back beside the button. */
const removedName = computed(() => cart.removed.value?.line.name)
const quoted = computed(() => quote.data.value ?? null)
const recovery = checkout.placementRecovery
const retryWithoutQuote = computed(() => recovery.value === 'retry' && (!quoted.value?.orderable || Boolean(quote.error.value)))
const reviewEarlierOrder = computed(() => !placing.value && recovery.value === 'review' && failure.value?.kind !== 'keyConflict')
const needsPricesForEditedOrder = computed(() => recovery.value === 'approved' && Boolean(quote.error.value))
// By key, not position: removing a line keeps the others' prices while the new quote comes.
const quotedLine = (cartLine: CartLine) =>
  quoted.value?.lines.find(line => priceKey(line) === priceKey(cartLine))
/** The old prices' total for the order as it is now, when it differs. */
const oldTotal = computed(() => {
  // A free drink changes what the old prices would come to.
  if (!change.value || !quoted.value || quoted.value.freeDrink?.used) return undefined
  const total = previousTotalMinor(change.value, quoted.value)
  return total === quoted.value.totalMinor ? undefined : total
})
const freeDrinkOff = computed(() => (quoted.value?.freeDrink?.used ? quoted.value.freeDrink.amountMinor : 0))
/** What a promotion and the free drink take off: the total is the items minus it. */
const takenOff = computed(() => (quoted.value?.savingsMinor ?? 0) + freeDrinkOff.value)
// No price for a line yet means its quote is on its way, unless the quote failed (said above).
const lineLoading = (cartLine: CartLine) => !quotedLine(cartLine) && !quote.error.value
const linesLoading = computed(() => lines.value.some(lineLoading))
const branch = computed(() => quoted.value?.branch)
const orderProblem = computed(() => quoted.value?.problems[0])
const closedNote = computed(() => {
  // Not a matter of hours (D328): opening doesn't help there.
  if (orderProblem.value?.code === BRANCH_LOCKED) return 'Your items are kept here. To order online, choose another branch on the menu.'
  return branch.value ? openingText(branch.value) : undefined
})
const hasLineProblem = computed(() => quoted.value?.lines.some(line => line.problem) ?? false)
/**
 * First load: one skeleton until the page knows what to show (never the empty state or a field
 * that then goes away): who orders, the branches (the order and its
 * table are kept per branch) and the order's first prices.
 */
const loading = computed(() => !mounted.value || !known.value || checkout.shop.loading.value
  || (lines.value.length > 0 && !quoted.value && !quote.error.value && !retryWithoutQuote.value))
/** Without the branches the order can't be read: not "Your order is empty". */
const shopError = computed(() => (checkout.shop.branches.value.length ? undefined : checkout.shop.error.value))

// The cafe's address changed (D319): stay while an order is on its way or unanswered.
useCafeMoved().hold(() => placing.value || placed.value || recovery.value !== 'none')

/** The note's length, said only near its end. */
const noteLength = computed(() => (cart.note.value.length > ORDER_NOTE_MAX - 40 ? `${cart.note.value.length}/${ORDER_NOTE_MAX}` : undefined))
const fold = useFoldTransition()
const justPlaced = useJustPlaced()

async function submit() {
  const order = await checkout.place()
  if (!order) return
  justPlaced.value = order.id
  await navigateTo(tenantPath(`/orders/${order.id}`), { replace: true })
}

const action = computed(() => {
  if (loading.value) return { label: 'Place order', disabled: true, loading: true }
  // Pricing a changed order again: a spinner (which also blocks it), not greyed out as if refused.
  const repricing = !retryWithoutQuote.value && (quoteSettling.value || quote.pending.value)
  return {
    label: placing.value ? 'Placing order…' : retryWithoutQuote.value ? 'Retry order' : 'Place order',
    disabled: (!quoted.value?.orderable && !retryWithoutQuote.value) || needsPricesForEditedOrder.value
      || recovery.value === 'checking' || recovery.value === 'review' || placing.value
      || waitSeconds.value > 0 || failure.value?.kind === 'keyConflict' || checkout.askTable.value,
    loading: placing.value || repricing,
  }
})

/** Why the button is off, under it; nothing while it works. */
const blockedNote = computed(() => {
  if (placing.value || loading.value) return undefined
  if (checkout.askTable.value) return 'Answer the question about your table to continue.'
  if (!quoted.value) return undefined
  if (orderProblem.value?.code === 'BRANCH_CLOSED') return 'You can order when the cafe opens.'
  if (orderProblem.value) return orderProblem.value.message
  if (!hasLineProblem.value) return undefined
  const problems = quoted.value.lines.flatMap(line => (line.problem ? [line.problem.code] : []))
  return problems.every(code => code === 'SOLD_OUT')
    ? `Remove or edit the sold out ${problems.length === 1 ? 'item' : 'items'} to continue.`
    : 'Remove or edit the unavailable items to continue.'
})

const failureAction = computed(() => {
  const look = { color: 'neutral', variant: 'outline' } as const
  const signIn = (path: string) => ({ ...look, to: accountLink(path, route.fullPath) })
  switch (failure.value?.kind) {
    case 'keyConflict':
    case 'unpaid': return { ...look, label: 'Orders', to: tenantPath('/orders') }
    case 'account': return { ...signIn(ACCOUNT_PATHS.signIn), label: 'Sign in' }
    case 'confirmEmail': return { ...signIn(ACCOUNT_PATHS.verifyEmail), label: 'Confirm email' }
    case 'retry':
    case 'rateLimit':
    case 'check': return { ...look, label: 'Try again', disabled: action.value.disabled || action.value.loading, onClick: submit }
    default: return undefined
  }
})

const confirm = useConfirm()
async function clearOrder() {
  const ok = await confirm({
    title: 'Clear your order?',
    description: clearText(lines.value.reduce((sum, line) => sum + line.quantity, 0)),
    confirmLabel: 'Remove all',
    danger: true,
  })
  if (ok) cart.clear()
}

// --- Edit a line (D343): the choices sheet and the branch's menu, loaded when Edit is tapped ---
const withChoices = useDialogFile(() => import('./MenuItemDetail.vue'), 'Could not open the choices')
const Choices = shallowRef<typeof MenuItemDetail>()
const editing = shallowRef<{ line: CartLine, item: PublicMenuItem }>()
const editOpen = ref(false)
/** The line whose choices are on their way. */
const openingKey = ref<string>()
const notify = useNotify()
const toast = useToast()
const { generation } = useSessionIdentity()

async function editLine(line: CartLine) {
  const branchId = checkout.branchId.value
  if (!branchId || openingKey.value) return
  const startedIn = generation.value
  openingKey.value = line.key
  try {
    const menu = await apiClient.public.menu.get({ branchId })
    // Another person's session, another branch's order, or the line changed meanwhile.
    const current = lines.value.find(candidate => candidate.key === line.key)
    if (startedIn !== generation.value || branchId !== checkout.branchId.value || !current) return
    const item = menuItems(menuSections(menu)).find(candidate => candidate.id === line.itemId)
    if (!item) {
      toast.add({ title: `${line.name} isn't on the menu now`, color: 'warning', icon: 'i-lucide-circle-alert' })
      return
    }
    await withChoices((detail) => {
      Choices.value = detail
      editing.value = { line: current, item }
      editOpen.value = true
    })
  }
  catch (error) {
    notify.error('Couldn\'t load the choices', error)
  }
  finally {
    openingKey.value = undefined
  }
}

function saveLine(change: { variationId: string, modifierIds: string[], quantity: number }) {
  if (editing.value) cart.edit(editing.value.line.key, { ...change, name: editing.value.item.name })
}
// "Not you?" or a sign-in: the sheet is the last person's.
watch(generation, () => (editOpen.value = false))

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <div class="flex min-h-[calc(100dvh-var(--bottom-nav,0px))] flex-col bg-muted">
    <CustomerHeader
      title="Your order"
      :back="{ label: 'Back to the menu', to: tenantPath('/') }"
    >
      <AccountButton v-if="account" />
      <template
        v-if="known && !account"
        #action
      >
        <UButton
          :to="accountLink(ACCOUNT_PATHS.signIn, route.fullPath)"
          label="Sign in"
          color="neutral"
          variant="ghost"
          class="-me-2"
        />
      </template>
    </CustomerHeader>

    <main class="mx-auto flex w-full max-w-160 flex-1 flex-col px-4 pt-4 pb-6 lg:max-w-250 lg:pt-6">
      <!-- Shaped like the page below: the order type and the lines. Nothing under them: how many there are is only known a moment later, and it would jump. -->
      <div
        v-if="loading || placed"
        class="space-y-4"
        role="status"
        :aria-label="placed ? 'Opening your order' : 'Loading your order'"
      >
        <div class="flex items-center gap-3 rounded-2xl bg-default px-4 py-3 ring ring-default">
          <USkeleton class="size-9.5 shrink-0 rounded-xl" />
          <div class="flex-1 space-y-2">
            <USkeleton class="h-4 w-40" />
          </div>
        </div>
        <div class="divide-y divide-default rounded-2xl bg-default px-4 ring ring-default">
          <div
            v-for="i in Math.min(Math.max(lines.length, 1), 4)"
            :key="i"
            class="flex gap-3 py-4"
          >
            <USkeleton class="size-14 shrink-0 rounded-xl" />
            <div class="flex-1 space-y-2">
              <USkeleton class="h-4 w-1/2" />
              <USkeleton class="h-3 w-1/3" />
            </div>
            <USkeleton class="h-4 w-14" />
          </div>
        </div>
      </div>

      <EmptyScreen
        v-else-if="shopError?.kind === 'network'"
        picture="off"
        title="No internet"
        text="Check your connection, then try again."
        class="flex-1"
      >
        <UButton
          label="Try again"
          size="lg"
          :loading="checkout.shop.pending.value"
          @click="checkout.shop.refresh()"
        />
      </EmptyScreen>
      <ApiErrorAlert
        v-else-if="shopError"
        :error="shopError"
        title="Couldn't load your order"
        @retry="checkout.shop.refresh()"
      />

      <div
        v-else-if="!lines.length"
        class="flex flex-1 flex-col items-center justify-center"
      >
        <EmptyScreen
          v-if="cart.waitsForAccount.value"
          picture="bag"
          title="Your order is empty"
          text="Sign in again to see the items you added."
        >
          <UButton
            label="Sign in"
            size="lg"
            :to="accountLink(ACCOUNT_PATHS.signIn, route.fullPath)"
          />
        </EmptyScreen>
        <EmptyScreen
          v-else
          picture="bag"
          title="Your order is empty"
          text="Your next coffee is waiting."
        >
          <UButton
            label="See the menu"
            size="lg"
            :to="tenantPath('/')"
          />
        </EmptyScreen>
        <LineRemoved
          :name="removedName"
          class="-mt-6 w-full max-w-85"
          @undo="cart.undoRemove"
        />
      </div>

      <div
        v-else
        class="grid gap-3.5 lg:grid-cols-[minmax(0,1fr)_21.25rem] lg:items-start lg:gap-5"
      >
        <div class="min-w-0 space-y-3.5">
          <div class="space-y-3 empty:hidden">
            <UAlert
              v-if="checkout.askTable.value && checkout.table.value"
              role="alert"
              color="warning"
              variant="subtle"
              icon="i-lucide-armchair"
              :title="`Are you still at ${tableName(checkout.table.value.label)}?`"
              description="If you moved, scan the code on your new table. Your items stay here."
              :actions="[{ label: 'Yes', color: 'neutral', variant: 'outline', disabled: placing, onClick: checkout.keepTable }]"
            />
            <UAlert
              v-if="change"
              color="warning"
              variant="subtle"
              icon="i-lucide-triangle-alert"
              title="A price changed"
              :description="`The cafe updated it after you added the item.${quoted ? ` Your new total is ${formatMinor(quoted.totalMinor)}.` : ''}`"
            />
            <UAlert
              v-if="reviewEarlierOrder"
              role="alert"
              color="warning"
              variant="subtle"
              icon="i-lucide-circle-alert"
              title="Check your orders for your earlier order."
              :description="account?.guestOrders != null
                ? 'You sent it before signing in, and it may already be at the counter. Add it to your account above to see it in Orders, or continue with a new order.'
                : 'The earlier order may already be at the counter. If you still want to send this edited order, continue with a new order.'"
              :actions="[
                { label: 'Orders', color: 'neutral', variant: 'outline', to: tenantPath('/orders') },
                { label: 'Continue with a new order', color: 'neutral', variant: 'outline', onClick: checkout.approveNewPlacement },
              ]"
            />
            <!-- A refusal for new prices is the warning above; this says the rest -->
            <div
              v-if="failure && !(failure.kind === 'requote' && change) && !(failure.kind === 'retry' && reviewEarlierOrder)"
              role="alert"
            >
              <UAlert
                color="error"
                variant="subtle"
                icon="i-lucide-circle-alert"
                :title="failure.kind === 'rateLimit' ? checkoutWaitMessage(waitSeconds) : failure.message"
                :actions="failureAction && [failureAction]"
              />
            </div>
            <UAlert
              v-if="orderProblem"
              color="warning"
              variant="subtle"
              icon="i-lucide-clock"
              :title="orderProblem.message"
              :description="closedNote"
            />
            <UAlert
              v-if="quote.error.value?.kind === 'rate_limited'"
              color="warning"
              variant="subtle"
              :title="checkoutWaitMessage(quoteWaitSeconds)"
              :actions="[{ label: 'Retry prices', color: 'neutral', variant: 'outline', disabled: quoteWaitSeconds > 0, onClick: checkout.retryQuote }]"
            />
            <ApiErrorAlert
              v-else-if="quote.error.value"
              :error="quote.error.value"
              title="Couldn't check the prices"
              retry-label="Retry prices"
              @retry="quote.refresh()"
            />
          </div>

          <UCard :ui="{ body: 'flex items-center gap-3 px-4 py-3 sm:px-4 sm:py-3' }">
            <span class="grid size-9.5 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <UIcon
                :name="checkout.table.value ? 'i-lucide-armchair' : 'i-lucide-shopping-bag'"
                class="size-5"
              />
            </span>
            <p class="min-w-0 font-semibold wrap-break-word text-highlighted">
              {{ checkout.table.value ? tableName(checkout.table.value.label) : branch ? `Pickup at ${branch.name}` : 'Pickup' }}
            </p>
          </UCard>

          <UCard :ui="{ body: 'p-0 sm:p-0' }">
            <div class="flex items-center justify-between gap-3 px-4 pt-3.5">
              <h2
                id="order-items"
                class="text-lg font-semibold text-highlighted"
              >
                Items
              </h2>
              <UButton
                label="Clear all"
                color="neutral"
                variant="ghost"
                class="-me-2"
                :disabled="placing"
                @click="clearOrder"
              />
            </div>
            <TransitionGroup
              tag="ul"
              class="px-4"
              aria-labelledby="order-items"
              :aria-busy="linesLoading"
              v-bind="fold"
            >
              <OrderLine
                v-for="line in lines"
                :key="line.key"
                :line="quotedLineView(line, quotedLine(line), change?.previousUnitPrices.get(priceKey(line)))"
                :loading="lineLoading(line)"
                :disabled="placing"
                :opening="openingKey === line.key"
                @set-quantity="value => cart.setQuantity(line.key, value)"
                @edit="editLine(line)"
              />
            </TransitionGroup>
            <div class="px-4 py-1.5">
              <UButton
                :to="tenantPath('/')"
                label="Add more items"
                icon="i-lucide-plus"
                variant="link"
                class="w-full px-0"
              />
            </div>
          </UCard>

          <LineRemoved
            :name="removedName"
            class="empty:hidden"
            @undo="cart.undoRemove"
          />

          <UCard
            v-if="checkout.freeDrink.value"
            :ui="{ body: 'flex items-center gap-3 px-4 py-3 sm:px-4 sm:py-3' }"
          >
            <span class="grid size-9.5 shrink-0 place-items-center rounded-xl bg-success/10 text-success">
              <UIcon
                name="i-lucide-gift"
                class="size-5"
              />
            </span>
            <div class="min-w-0 flex-1">
              <p class="font-semibold text-highlighted">
                Your free drink
              </p>
              <p class="text-sm text-muted">
                {{ checkout.wantsFreeDrink.value ? 'One drink is free' : 'Use it now or keep it' }}
              </p>
            </div>
            <USwitch
              v-model="checkout.wantsFreeDrink.value"
              aria-label="Use my free drink"
              :disabled="placing"
            />
          </UCard>

          <UCard :ui="{ body: 'px-4 pt-3.5 pb-4 sm:px-4 sm:pt-3.5 sm:pb-4' }">
            <UFormField
              label="Note for the cafe"
              :hint="noteLength"
              :ui="{ label: 'font-semibold' }"
            >
              <UTextarea
                v-model="cart.note.value"
                :rows="3"
                autoresize
                :maxrows="6"
                :maxlength="ORDER_NOTE_MAX"
                placeholder="Optional, for example: less ice"
                :disabled="placing"
                class="w-full"
              />
            </UFormField>
          </UCard>
        </div>

        <!-- From lg the total and the button are here; below it only what a promotion and a free drink take off -->
        <UCard
          class="lg:sticky lg:top-18"
          :class="!takenOff && 'max-lg:hidden'"
          :ui="{ body: 'space-y-2.5 p-4 sm:p-4' }"
        >
          <template v-if="quoted && takenOff">
            <p class="flex justify-between gap-3">
              <span>Items</span>
              <span class="tabular-nums">{{ formatMinor(quoted.totalMinor + takenOff) }}</span>
            </p>
            <p
              v-if="quoted.savingsMinor"
              class="flex justify-between gap-3 font-medium text-success"
            >
              <span>You save</span>
              <span class="tabular-nums">−{{ formatMinor(quoted.savingsMinor) }}</span>
            </p>
            <p
              v-if="freeDrinkOff"
              class="flex justify-between gap-3 font-medium text-success"
            >
              <span>Free drink</span>
              <span class="tabular-nums">−{{ formatMinor(freeDrinkOff) }}</span>
            </p>
          </template>
          <CheckoutTotal
            class="max-lg:hidden"
            :total-minor="quoted?.totalMinor"
            :old-total-minor="oldTotal"
            :action="action"
            :note="blockedNote"
            @place="submit"
          />
        </UCard>
      </div>
    </main>

    <!-- Below lg, at the bottom of the screen; outside the content, which slides in on its own -->
    <BottomActionBar
      label="Place your order"
      :open="!loading && !placed && !shopError && lines.length > 0"
      expanded="hidden"
    >
      <CheckoutTotal
        class="mx-auto w-full max-w-152"
        :total-minor="quoted?.totalMinor"
        :old-total-minor="oldTotal"
        :action="action"
        :note="blockedNote"
        @place="submit"
      />
    </BottomActionBar>

    <component
      :is="Choices"
      v-if="Choices && editing"
      v-model:open="editOpen"
      :item="editing.item"
      :lines="lines"
      :closed="false"
      :editing="editing.line"
      @save="saveLine"
    />
  </div>
</template>
