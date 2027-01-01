<script setup lang="ts">
/**
 * `/checkout`, Review order (step 6.2b, D100; the owner's mockups, styled by Nuxt UI, D74): the
 * order kept in this browser, priced by the server, then placed.
 *
 * - **Order type:** pickup at the branch, as soon as possible; or dine-in at the table a QR code
 *   named, with "Switch to pickup". Four hours after the scan it asks "Are you still at Table 5?"
 *   before an order (D338).
 * - **Lines:** quantity, Remove, a note each; a line that can't be ordered says why and offers
 *   Remove. Prices come from the server's quote, never from the page.
 * - **Summary** (beside the lines from `lg`, a bottom bar below): the total and "Place order · $x".
 *   Pay at the counter; unpaid orders are cancelled after 30 minutes.
 * - **No account needed** (D156): signed out (or a guest), "Your name" is asked for the counter,
 *   with "Have an account? Sign in"; Place order makes this browser a guest. An account orders under
 *   its own name, verified email or not.
 * - **Changes:** prices that changed since the customer saw them are struck through with a warning;
 *   the new total is on the button, so pressing it accepts them. A refused order says why, on the
 *   page; a lost answer offers Try again with the same key (never a second order).
 *
 * **Phones** (D339): a back arrow for a header, flat sections with thin lines between them, the name
 * after the lines, and the total on the one button at the bottom.
 *
 * Browser-only (`routeRules`, D100): everything on it is this visitor's own.
 */
import { BRANCH_LOCKED } from '#shared/contracts/plan-values'
import { createReusableTemplate, useMounted } from '@vueuse/core'
import { GUEST_NAME_MAX } from '#shared/contracts/order-values'
import { trimInvisible } from '#shared/utils/text'
import { ACCOUNT_PATHS, AccountButton, accountLink, useClearDevice, useCustomerAccount } from '~/features/account'
import { tableName } from '~/features/orders'
import { useCheckout } from '../composables/useCheckout'
import type { CartLine } from '../utils/cart'
import { priceKey } from '../utils/cart'
import { checkoutWaitMessage, previousTotalMinor } from '../utils/checkout'
import { openingText } from '../utils/opening'
import CheckoutLine from './CheckoutLine.vue'
import LineRemoved from './LineRemoved.vue'
import bagPicture from '~/assets/illustrations/cafe-shopping-bag.svg?no-inline'

const tenantPath = useTenantPath()
const { name: cafeName, logoUrl } = useCafe()

/** The name field: before the lines, after them on a phone. */
const [DefineGuestName, GuestName] = createReusableTemplate()
const phone = useCustomerPhone()
/** On a phone a section, not a card: its box goes and a thin line separates it from the next. */
const FLAT_CARD = 'max-sm:rounded-none max-sm:bg-transparent max-sm:ring-0'
const mounted = useMounted()
const guestName = ref('')
const checkout = useCheckout(guestName)
const { cart, quote, quoteSettling, change, placing, placed, failure, waitSeconds, quoteWaitSeconds } = checkout
const { account, guest, known } = useCustomerAccount()
const route = useRoute()

const lines = computed(() => cart.lines.value)
/** On a phone, the line just removed: offered back beside the button. */
const removedName = computed(() => (phone.value ? cart.removed.value?.line.name : undefined))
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

// --- Without an account: the name the counter calls (D156) ---
// A guest's earlier name, once known ("Guest" is the placeholder before their first order).
watch(guest, (next) => {
  if (next && next.name !== 'Guest' && !guestName.value) guestName.value = next.name
}, { immediate: true })
const clearDevice = useClearDevice()
// "Not you?" here or in another tab (D317): the next person types their own.
watch(useSessionIdentity().generation, () => (guestName.value = ''))
const nameError = ref<string>()
const nameInput = useTemplateRef('nameInput')
watch(guestName, () => (nameError.value = undefined))

// The cafe's address changed (D319): stay while a name is typed or an order is on its way or unanswered.
useCafeMoved().hold(() => placing.value || placed.value || recovery.value !== 'none'
  || (!account.value && Boolean(guestName.value.trim()) && guestName.value !== guest.value?.name))

async function submit() {
  if (!account.value && !trimInvisible(guestName.value)) {
    nameError.value = 'Enter your name'
    nameInput.value?.inputRef?.focus()
    return
  }
  const order = await checkout.place()
  if (order) await navigateTo(tenantPath(`/orders/${order.id}`), { replace: true })
}

const action = computed(() => {
  if (loading.value) return { label: 'Place order', disabled: true, loading: true }
  const total = quoted.value ? ` · ${formatMinor(quoted.value.totalMinor)}` : ''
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
  if (hasLineProblem.value) return 'Remove the unavailable items to continue.'
  return undefined
})

function switchToPickup() {
  checkout.clearTable()
  checkout.dismissFailure()
}

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <div class="min-h-dvh">
    <DefineGuestName>
      <UCard
        :class="FLAT_CARD"
        :ui="{ body: 'space-y-3 max-sm:px-0' }"
      >
        <UFormField
          label="Your name"
          description="The counter calls it when your order is ready."
          :error="nameError"
          required
        >
          <UInput
            ref="nameInput"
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
    </DefineGuestName>

    <PhoneTopBar
      title="Review order"
      :back="{ label: 'Back to the menu', to: tenantPath('/') }"
    />
    <header class="border-b border-default bg-default max-sm:hidden">
      <div class="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
        <NuxtLink
          :to="tenantPath('/')"
          class="flex items-center gap-2 font-semibold text-highlighted"
        >
          <CafeLogo
            :url="logoUrl"
            class="size-5"
          />
          {{ cafeName }}
        </NuxtLink>
        <div class="ms-auto flex items-center gap-2">
          <UColorModeButton class="max-lg:hidden" />
          <AccountButton />
        </div>
      </div>
    </header>

    <main class="mx-auto max-w-5xl px-4 pt-4 pb-40 max-sm:pt-0 max-sm:pb-6 lg:pb-10">
      <UButton
        :to="tenantPath('/')"
        label="Back to the menu"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="link"
        class="-ms-2.5 max-sm:hidden"
      />
      <h1 class="mt-1 max-sm:hidden text-2xl font-semibold text-highlighted">
        Review order
      </h1>

      <!-- Shaped like the page below: the order type, the lines and, from lg, the summary -->
      <div
        v-if="loading || placed"
        class="mt-4 max-sm:mt-0 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-6"
        role="status"
        :aria-label="placed ? 'Opening your order' : 'Loading your order'"
      >
        <div class="space-y-4">
          <div class="flex items-center gap-3 rounded-lg border border-default p-4 max-sm:rounded-none max-sm:border-0 max-sm:px-0 max-sm:pb-0 sm:p-6">
            <USkeleton class="size-5 shrink-0 rounded" />
            <div class="flex-1 space-y-2">
              <USkeleton class="h-4 w-40" />
              <USkeleton class="h-3 w-28" />
            </div>
          </div>
          <div class="divide-y divide-default rounded-lg border border-default px-4 max-sm:rounded-none max-sm:border-x-0 max-sm:px-0 sm:px-6">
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
        </div>
        <div class="hidden space-y-4 rounded-lg border border-default p-6 lg:block">
          <USkeleton class="h-5 w-32" />
          <USkeleton class="h-4 w-full" />
          <USkeleton class="h-6 w-full" />
          <USkeleton class="h-16 w-full" />
          <USkeleton class="h-11 w-full" />
        </div>
      </div>

      <div
        v-else-if="shopError"
        class="mt-4"
      >
        <ApiErrorAlert
          :error="shopError"
          title="Couldn't load your order"
          @retry="checkout.shop.refresh()"
        />
      </div>

      <UCard
        v-else-if="!lines.length"
        class="mx-auto mt-4 w-full max-w-lg max-sm:rounded-none max-sm:bg-transparent"
        variant="soft"
        :ui="{ body: 'py-10 sm:py-12' }"
      >
        <div class="flex flex-col items-center gap-4 text-center">
          <img
            :src="bagPicture"
            class="size-35 sm:size-80"
            alt=""
          >
          <h2 class="text-3xl font-semibold text-highlighted max-sm:text-xl">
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

      <template v-else>
        <div class="mt-4 space-y-3 empty:hidden">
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

        <div class="mt-4 max-sm:mt-0 lg:grid lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start lg:gap-6">
          <div class="space-y-4 divide-default max-sm:space-y-0 max-sm:divide-y">
            <UCard
              :class="FLAT_CARD"
              :ui="{ body: 'flex items-center gap-3 max-sm:px-0' }"
            >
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
                size="sm"
                :disabled="placing"
                @click="switchToPickup"
              />
            </UCard>

            <GuestName v-if="!account && !phone" />

            <UCard
              :class="FLAT_CARD"
              :ui="{ body: 'py-0 max-sm:px-0 sm:py-0' }"
            >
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
                  @set-quantity="value => cart.setQuantity(line.key, value)"
                  @set-note="value => cart.setNote(line.key, value)"
                />
              </ul>
            </UCard>

            <GuestName v-if="!account && phone" />
          </div>

          <aside
            class="hidden lg:block"
            aria-label="Order summary"
          >
            <UCard
              class="sticky top-4"
              :ui="{ body: 'space-y-4' }"
            >
              <h2 class="font-semibold text-highlighted">
                Order summary
              </h2>
              <div class="space-y-2 text-sm">
                <div class="flex justify-between">
                  <span class="text-muted">Subtotal</span>
                  <USkeleton
                    v-if="!quoted"
                    class="h-4 w-14"
                  />
                  <span v-else>{{ formatMinor(quoted.subtotalMinor) }}</span>
                </div>
                <div
                  v-if="quoted?.savingsMinor"
                  class="flex justify-between text-error"
                >
                  <span>Promotions saved you</span>
                  <span class="font-medium">{{ formatMinor(quoted.savingsMinor) }}</span>
                </div>
                <div class="flex items-baseline justify-between border-t border-default pt-2">
                  <span class="font-semibold text-highlighted">Total</span>
                  <USkeleton
                    v-if="!quoted"
                    class="h-6 w-20"
                  />
                  <span
                    v-else
                    class="text-lg font-semibold text-highlighted"
                  >
                    <span
                      v-if="oldTotal !== undefined"
                      class="me-1 text-sm font-normal text-muted line-through"
                    >{{ formatMinor(oldTotal) }}</span>
                    {{ formatMinor(quoted.totalMinor) }}
                  </span>
                </div>
              </div>
              <UAlert
                color="neutral"
                variant="subtle"
                icon="i-lucide-store"
                description="Pay at the counter (cash or KHQR). We start preparing once you've paid."
              />
              <UButton
                :label="action.label"
                block
                size="lg"
                :disabled="action.disabled"
                :loading="action.loading"
                @click="submit"
              />
              <p class="text-center text-xs text-muted">
                {{ blockedNote ?? 'Unpaid orders are cancelled after 30 minutes.' }}
              </p>
            </UCard>
          </aside>
        </div>
      </template>
    </main>

    <!-- Below lg: the total and the button in thumb reach -->
    <BottomActionBar
      label="Place your order"
      :open="!loading && !placed && (lines.length > 0 || removedName !== undefined)"
      expanded="hidden"
    >
      <LineRemoved
        v-if="phone && !lines.length"
        :name="removedName"
        @undo="cart.undoRemove"
      />
      <div
        v-else
        class="w-full space-y-2"
      >
        <LineRemoved
          :name="removedName"
          @undo="cart.undoRemove"
        />
        <div class="flex items-baseline justify-between max-sm:hidden">
          <span class="text-sm text-muted">Total</span>
          <USkeleton
            v-if="!quoted"
            class="h-5 w-16"
          />
          <span
            v-else
            class="font-semibold text-highlighted"
          >{{ formatMinor(quoted.totalMinor) }}</span>
        </div>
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
  </div>
</template>
