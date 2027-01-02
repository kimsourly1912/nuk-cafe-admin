<script setup lang="ts">
/**
 * `/checkout`, Your order (step 6.2b, D100, D343): the order kept in this browser, priced by the
 * server, then placed. One page for changing the order and placing it, in one column at every width.
 *
 * - **Order type:** pickup at the branch, as soon as possible; or dine-in at the table a QR code
 *   named, with "Switch to pickup". Four hours after the scan it asks "Are you still at Table 5?"
 *   before an order (D338).
 * - **Lines:** Edit (the choices sheet; the menu is read only then), quantity, a note each; "−" at 1
 *   removes, with Undo. A line that can't be ordered says why and offers Edit and Remove. Prices come
 *   from the server's quote, never from the page. "Clear order" asks first.
 * - **The end:** the total, then "Place order $x" (at the bottom of the screen below `lg`).
 *   Pay at the counter; unpaid orders are cancelled after 30 minutes.
 * - **No account needed** (D156): signed out (or a guest), a name is offered, not asked for (D343;
 *   the order says "Guest" without one), with "Have an account? Sign in"; Place order makes this
 *   browser a guest. An account orders under its own name, verified email or not.
 * - **Changes:** prices that changed since the customer saw them are struck through with a warning;
 *   the new total is on the button, so pressing it accepts them. A refused order says why, on the
 *   page; a lost answer offers Try again with the same key (never a second order).
 *
 * Browser-only (`routeRules`, D100): everything on it is this visitor's own.
 */
import { BRANCH_LOCKED } from '#shared/contracts/plan-values'
import { useMounted } from '@vueuse/core'
import { GUEST_NAME_MAX, UNNAMED_GUEST } from '#shared/contracts/order-values'
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { ACCOUNT_PATHS, AccountButton, accountLink, useClearDevice, useCustomerAccount } from '~/features/account'
import { tableName } from '~/features/orders'
import { useCheckout } from '../composables/useCheckout'
import type { CartLine } from '../utils/cart'
import { priceKey } from '../utils/cart'
import { menuItems, menuSections } from '../utils/menu'
import { checkoutWaitMessage, previousTotalMinor } from '../utils/checkout'
import { openingText } from '../utils/opening'
import CheckoutLine from './CheckoutLine.vue'
import LineRemoved from './LineRemoved.vue'
import type MenuItemDetail from './MenuItemDetail.vue'
import bagPicture from '~/assets/illustrations/cafe-shopping-bag.svg?no-inline'

const tenantPath = useTenantPath()

const mounted = useMounted()
const guestName = ref('')
const checkout = useCheckout(guestName)
const { cart, quote, quoteSettling, change, placing, placed, failure, waitSeconds, quoteWaitSeconds } = checkout
const { account, guest, known } = useCustomerAccount()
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
  if (!change.value || !quoted.value) return undefined
  const total = previousTotalMinor(change.value, quoted.value)
  return total === quoted.value.totalMinor ? undefined : total
})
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
 * that then goes away): who orders (an account asks no name), the branches (the order and its
 * table are kept per branch) and the order's first prices.
 */
const loading = computed(() => !mounted.value || !known.value || checkout.shop.loading.value
  || (lines.value.length > 0 && !quoted.value && !quote.error.value && !retryWithoutQuote.value))
/** Without the branches the order can't be read: not "Your order is empty". */
const shopError = computed(() => (checkout.shop.branches.value.length ? undefined : checkout.shop.error.value))

// --- Without an account: a name for the counter to call, if they give one (D156, D343) ---
// The name this browser gave before, once known; never the word a guest without one has.
watch(guest, (next) => {
  if (next && next.name !== UNNAMED_GUEST && !guestName.value) guestName.value = next.name
}, { immediate: true })
const clearDevice = useClearDevice()
// "Not you?" here or in another tab (D317): the next person types their own.
watch(useSessionIdentity().generation, () => (guestName.value = ''))

// The cafe's address changed (D319): stay while a name is typed or an order is on its way or unanswered.
useCafeMoved().hold(() => placing.value || placed.value || recovery.value !== 'none'
  || (!account.value && Boolean(guestName.value.trim()) && guestName.value !== guest.value?.name))

async function submit() {
  const order = await checkout.place()
  if (order) await navigateTo(tenantPath(`/orders/${order.id}`), { replace: true })
}

const action = computed(() => {
  if (loading.value) return { label: 'Place order', disabled: true, loading: true }
  const total = quoted.value ? ` ${formatMinor(quoted.value.totalMinor)}` : ''
  // Pricing a changed order again: a spinner (which also blocks it), not greyed out as if refused.
  const repricing = !retryWithoutQuote.value && (quoteSettling.value || quote.pending.value)
  return {
    label: placing.value ? 'Placing order…' : retryWithoutQuote.value ? 'Retry order' : `Place order${total}`,
    disabled: (!quoted.value?.orderable && !retryWithoutQuote.value) || needsPricesForEditedOrder.value
      || recovery.value === 'checking' || recovery.value === 'review' || placing.value
      || waitSeconds.value > 0 || failure.value?.kind === 'keyConflict' || checkout.askTable.value,
    loading: placing.value || repricing,
  }
})

/** Why the button is off, under it. */
const blockedNote = computed(() => {
  if (placing.value) return undefined
  if (checkout.askTable.value) return 'Answer the question about your table to continue.'
  if (!quoted.value) return undefined
  if (orderProblem.value?.code === 'BRANCH_CLOSED') return 'Available when the cafe is open.'
  if (orderProblem.value) return orderProblem.value.message
  if (hasLineProblem.value) return 'Edit or remove the unavailable items to continue.'
  return undefined
})

function switchToPickup() {
  checkout.clearTable()
  checkout.dismissFailure()
}

const confirm = useConfirm()
async function clearOrder() {
  const ok = await confirm({
    title: 'Clear your order?',
    description: `All ${pluralize(lines.value.reduce((sum, line) => sum + line.quantity, 0), ['item', 'items'])} will be removed from your order.`,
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
  <div class="min-h-dvh bg-muted">
    <CustomerHeader
      title="Your order"
      :back="{ label: 'Back to the menu', to: tenantPath('/') }"
    >
      <AccountButton />
    </CustomerHeader>

    <main class="mx-auto max-w-xl px-4 pt-4 pb-6">
      <!-- Shaped like the page below: the order type, the lines, the total -->
      <div
        v-if="loading || placed"
        class="space-y-4"
        role="status"
        :aria-label="placed ? 'Opening your order' : 'Loading your order'"
      >
        <div class="flex items-center gap-3 rounded-lg border border-default bg-default p-4 sm:px-6">
          <USkeleton class="size-5 shrink-0 rounded" />
          <div class="flex-1 space-y-2">
            <USkeleton class="h-4 w-40" />
            <USkeleton class="h-3 w-28" />
          </div>
        </div>
        <div class="divide-y divide-default rounded-lg border border-default bg-default px-4 sm:px-6">
          <div
            v-for="i in Math.min(Math.max(lines.length, 1), 4)"
            :key="i"
            class="flex gap-3 py-4"
          >
            <USkeleton class="size-14 shrink-0 rounded-md" />
            <div class="flex-1 space-y-2">
              <USkeleton class="h-4 w-1/2" />
              <USkeleton class="h-3 w-1/3" />
            </div>
            <USkeleton class="h-4 w-14" />
          </div>
        </div>
        <div class="flex justify-between rounded-lg border border-default bg-default p-4 sm:px-6">
          <USkeleton class="h-5 w-16" />
          <USkeleton class="h-5 w-20" />
        </div>
      </div>

      <ApiErrorAlert
        v-else-if="shopError"
        :error="shopError"
        title="Couldn't load your order"
        @retry="checkout.shop.refresh()"
      />

      <UCard
        v-else-if="!lines.length"
        variant="soft"
        :ui="{ body: 'py-10' }"
      >
        <div class="flex flex-col items-center gap-4 text-center">
          <img
            :src="bagPicture"
            class="size-40"
            alt=""
          >
          <h2 class="text-xl font-semibold text-highlighted">
            Your order is empty
          </h2>
          <p class="max-w-sm text-muted">
            {{ cart.waitsForAccount.value
              ? 'Items added while signed in are kept for that account. Sign in again to see them.'
              : 'Add some delicious items from our menu to get started.' }}
          </p>
          <div class="flex flex-wrap justify-center gap-2">
            <UButton
              :to="tenantPath('/')"
              icon="i-lucide-arrow-left"
              label="Back to the menu"
            />
            <UButton
              v-if="cart.waitsForAccount.value"
              :to="accountLink(ACCOUNT_PATHS.signIn, route.fullPath)"
              color="neutral"
              variant="outline"
              label="Sign in"
            />
          </div>
        </div>
      </UCard>

      <div
        v-else
        class="space-y-4"
      >
        <div class="space-y-3 empty:hidden">
          <UAlert
            v-if="checkout.askTable.value && checkout.table.value"
            role="alert"
            color="warning"
            variant="subtle"
            icon="i-lucide-utensils"
            :title="`Are you still at ${tableName(checkout.table.value.label)}?`"
            description="You scanned its code a while ago. Your items are kept either way."
            :actions="[
              { label: 'Yes', color: 'neutral', variant: 'outline', disabled: placing, onClick: checkout.keepTable },
              { label: 'Switch to pickup', color: 'neutral', variant: 'outline', disabled: placing, onClick: switchToPickup },
            ]"
          />
          <UAlert
            v-if="change"
            color="warning"
            variant="subtle"
            icon="i-lucide-triangle-alert"
            title="Prices have changed"
            description="The cafe updated some prices since you added these items. Review the updated item prices before placing your order."
          />
          <UAlert
            v-if="reviewEarlierOrder"
            role="alert"
            color="warning"
            variant="subtle"
            icon="i-lucide-circle-alert"
            title="Check Your orders for your earlier order."
            :description="account?.guestOrders != null
              ? 'You sent it before signing in, and it may already be at the counter. Add it to your account above to see it in Your orders, or continue with a new order.'
              : 'The earlier order may already be at the counter. If you still want to send this edited order, continue with a new order.'"
            :actions="[
              { label: 'Your orders', color: 'neutral', variant: 'outline', to: tenantPath('/orders') },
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
              :actions="failure.kind === 'table'
                ? [{ label: 'Switch to pickup', color: 'neutral', variant: 'outline', disabled: placing, onClick: switchToPickup }]
                : failure.kind === 'keyConflict'
                  ? [{ label: 'Your orders', color: 'neutral', variant: 'outline', to: tenantPath('/orders') }]
                  : failure.kind === 'account'
                    ? [{ label: 'Sign in', color: 'neutral', variant: 'outline', to: accountLink(ACCOUNT_PATHS.signIn, route.fullPath) }]
                    : failure.kind === 'confirmEmail'
                      ? [{ label: 'Confirm email', color: 'neutral', variant: 'outline', to: accountLink(ACCOUNT_PATHS.verifyEmail, route.fullPath) }]
                      : failure.kind === 'retry' || failure.kind === 'rateLimit' || failure.kind === 'check'
                        ? [{ label: 'Try again', color: 'neutral', variant: 'outline', disabled: action.disabled || action.loading, onClick: submit }]
                        : undefined"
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

        <UCard :ui="{ body: 'flex items-center gap-3 p-4' }">
          <UIcon
            :name="checkout.table.value ? 'i-lucide-utensils' : 'i-lucide-shopping-bag'"
            class="size-5 shrink-0 text-muted"
          />
          <div class="min-w-0 flex-1">
            <p class="font-medium text-highlighted">
              <template v-if="checkout.table.value">
                Dine-in · {{ tableName(checkout.table.value.label) }}
              </template>
              <template v-else>
                Pickup{{ branch ? ` at ${branch.name}` : '' }}
              </template>
            </p>
            <p class="text-sm text-muted">
              {{ checkout.table.value ? 'Collect your order at the counter when ready.' : 'As soon as possible' }}
            </p>
          </div>
          <UButton
            v-if="checkout.table.value && !checkout.askTable.value"
            label="Switch to pickup"
            color="neutral"
            variant="outline"
            :disabled="placing"
            @click="switchToPickup"
          />
        </UCard>

        <UCard :ui="{ body: 'py-0 sm:py-0' }">
          <ul
            class="divide-y divide-default"
            aria-label="Your order"
            :aria-busy="linesLoading"
          >
            <CheckoutLine
              v-for="line in lines"
              :key="line.key"
              :line="line"
              :quoted="quotedLine(line)"
              :loading="lineLoading(line)"
              :previous-unit-price-minor="change?.previousUnitPrices.get(priceKey(line))"
              :disabled="placing"
              :opening="openingKey === line.key"
              @set-quantity="value => cart.setQuantity(line.key, value)"
              @set-note="value => cart.setNote(line.key, value)"
              @edit="editLine(line)"
            />
          </ul>
          <div class="flex flex-wrap items-center justify-between gap-2 border-t border-default py-3">
            <UButton
              :to="tenantPath('/')"
              label="Add more items"
              icon="i-lucide-plus"
              color="neutral"
              variant="outline"
            />
            <UButton
              label="Clear order"
              color="neutral"
              variant="link"
              class="px-0"
              :disabled="placing"
              @click="clearOrder"
            />
          </div>
        </UCard>

        <UCard
          v-if="!account"
          :ui="{ body: 'space-y-3 p-4' }"
        >
          <UFormField
            label="Name (optional)"
            description="The counter calls it when your order is ready."
          >
            <UInput
              v-model="guestName"
              autocomplete="given-name"
              :maxlength="GUEST_NAME_MAX"
              :disabled="placing"
              class="w-full"
            />
          </UFormField>
          <p class="text-sm text-muted">
            No account needed.
            <ULink
              :to="accountLink(ACCOUNT_PATHS.signIn, route.fullPath)"
              class="font-medium text-primary"
            >
              Have an account? Sign in
            </ULink>
            <template v-if="guest">
              ·
              <ULink
                as="button"
                type="button"
                class="font-medium text-primary"
                :disabled="placing"
                @click="clearDevice"
              >
                Not you?
              </ULink>
            </template>
          </p>
        </UCard>

        <UCard :ui="{ body: 'space-y-2 p-4' }">
          <template v-if="quoted?.savingsMinor">
            <p class="flex justify-between text-sm">
              <span class="text-muted">Before promotions</span>
              <span class="tabular-nums">{{ formatMinor(quoted.totalMinor + quoted.savingsMinor) }}</span>
            </p>
            <p class="flex justify-between text-sm text-error">
              <span>Promotions saved you</span>
              <span class="font-medium tabular-nums">{{ formatMinor(quoted.savingsMinor) }}</span>
            </p>
          </template>
          <p class="flex items-baseline justify-between">
            <span class="font-semibold text-highlighted">Total</span>
            <USkeleton
              v-if="!quoted"
              class="h-6 w-20"
            />
            <span
              v-else
              class="text-lg font-semibold tabular-nums text-highlighted"
            >
              <s
                v-if="oldTotal !== undefined"
                class="me-1 text-sm font-normal text-muted"
              ><span class="sr-only">was </span>{{ formatMinor(oldTotal) }}</s>
              {{ formatMinor(quoted.totalMinor) }}
            </span>
          </p>
          <p class="text-sm text-muted">
            Pay at the counter, cash or KHQR. We start preparing once you've paid.
          </p>
        </UCard>
      </div>

      <!-- At the bottom of the screen below lg, here from lg; Undo stays when the last line went -->
      <BottomActionBar
        label="Place your order"
        :open="!loading && !placed && (lines.length > 0 || removedName !== undefined)"
        class="lg:mt-4"
      >
        <LineRemoved
          :name="removedName"
          @undo="cart.undoRemove"
        />
        <div
          v-if="lines.length"
          class="mx-auto w-full max-w-xl space-y-2"
        >
          <UButton
            :label="action.label"
            block
            :disabled="action.disabled"
            :loading="action.loading"
            @click="submit"
          />
          <p class="text-center text-xs text-balance text-muted">
            {{ blockedNote ?? 'Pay at the counter. Unpaid orders are cancelled after 30 minutes.' }}
          </p>
        </div>
      </BottomActionBar>
    </main>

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
