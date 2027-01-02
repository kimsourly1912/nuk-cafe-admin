import { refDebounced, useIntervalFn } from '@vueuse/core'
import type { CheckoutQuote, Order, PlaceOrderInput } from '#shared/contracts/orders'
import { FREE_DRINK_GONE } from '#shared/contracts/stamp-values'
import { UNNAMED_GUEST } from '#shared/contracts/order-values'
import { trimInvisible } from '#shared/utils/text'
import { useAccountActions, useCustomerAccount } from '~/features/account'
import { useStampCard } from '~/features/stamps'
import type { CheckoutFailure, PriceChange } from '../utils/checkout'
import { checkoutRetrySeconds, orderLines, placeFailure, priceChange } from '../utils/checkout'
import { shouldAskTable } from '../utils/table'
import { checkoutFingerprint, useCheckoutAttempt } from './useCheckoutAttempt'
import { useOrderSource } from './useOrderSource'
import { useCart, useOrderingStatus, useShopBranch, useTableContext } from './useShopMenu'

/** As the server says it (`FREE_DRINK_GONE`), when the page finds out first. */
const FREE_DRINK_GONE_TEXT = 'Your free drink can\'t be used in this order now. Your cart is still here.'

/** How long the order must stay unchanged before it is priced again. */
const QUOTE_SETTLE_MS = 400

/**
 * Your order (step 6.2b, D100, D343): the order kept in this browser, priced by the server
 * (`POST /api/public/checkout/quote`, D98) and placed (`POST /api/shop/orders`, D99).
 *
 * - **The branch** is the menu's: the one the customer picked or a table's, else the server's default.
 *   Once the order shows, the page stays at its branch (D315): a new default never empties it, and an
 *   archived branch is refused instead of swapped for another.
 * - **The quote** is asked again when a line or quantity changes (not a note: it never changes a
 *   price), once the changes stop for a moment (`QUOTE_SETTLE_MS`), so tapping + five times asks
 *   once; and when it's more than 10 minutes old at "Place order". Until then `quoteSettling` is on
 *   and the order can't be placed.
 * - **Price changes** the customer didn't cause (a new quote with other unit prices) are kept
 *   until the order is placed, so the page can show the old prices struck through.
 * - **Placing** keeps a pending key and the accepted prices across reloads. A retry of the same
 *   input in the same cafe and session sends the original request. Changed details need the
 *   customer's confirmation before they can replace that attempt. So does a guest who signs in or
 *   up before the answer is known: the order may already be at the counter.
 * - **Without an account** (D156): placing signs this browser in as a guest first. No name is sent
 *   (D345), except to retry an order a page from before sent with one (`placementInputs`).
 *
 * - **The free drink** (D346): offered only when the customer has one and the quote found a drink for it.
 *   Off until they turn it on; the request says only "use it". When it is gone, it says so, turns off and
 *   keeps the order.
 *
 * Placing keeps its own `placing` state, like the account forms (D97): its failures are shown on
 * the page, next to the order, never as a toast.
 */
type Placement = Omit<PlaceOrderInput, 'expectedTotalMinor' | 'expectedUnitPricesMinor'>

export function useCheckout() {
  const shop = useShopBranch()
  const heldBranchId = shallowRef<string>()
  const branchId = computed(() => shop.pickedBranchId.value ?? heldBranchId.value ?? shop.requestedBranchId.value ?? shop.defaultBranchId.value)
  const cart = useCart(branchId)
  watch(() => (cart.lines.value.length ? branchId.value : undefined), (id) => {
    if (id) heldBranchId.value = id
  }, { immediate: true, flush: 'sync' })
  const { table, keepTable } = useTableContext()
  /** The table only counts at its own branch. */
  const tableHere = computed(() => (table.value && table.value.branchId === branchId.value ? table.value : null))
  const tableClock = ref(Date.now())
  const readTableClock = () => {
    tableClock.value = Date.now()
  }
  useIntervalFn(readTableClock, 30_000)
  /** Scanned hours ago (D338): no order for it until the customer says they're still there. */
  const askTable = computed(() => Boolean(tableHere.value && shouldAskTable(tableHere.value, tableClock.value)))

  const { account, guest, userId, known, error: accountError, refresh: refreshAccount } = useCustomerAccount()
  const attempt = useCheckoutAttempt()
  const stampCard = useStampCard({ customer: () => (account.value ? userId.value : undefined), offer: false })
  // An order without an answer may hold the free drink itself: trying it again still asks for it.
  const hasFreeDrink = computed(() => Boolean(account.value && (stampCard.data.value?.freeDrinks || attempt.usedFreeDrink(branchId.value))))
  const wantsFreeDrink = ref(false)
  watch(branchId, (id) => {
    wantsFreeDrink.value = attempt.usedFreeDrink(id)
  }, { immediate: true, flush: 'sync' })
  const usesFreeDrink = computed(() => hasFreeDrink.value && wantsFreeDrink.value)

  const quoteBody = computed(() => (branchId.value && cart.lines.value.length
    ? {
        branchId: branchId.value,
        lines: orderLines(cart.lines.value, { withNotes: false }),
        // `false` asks what it would take off.
        ...(hasFreeDrink.value && { useFreeDrink: wantsFreeDrink.value }),
      }
    : null))
  const quoteKey = computed(() => JSON.stringify(quoteBody.value))
  // Tapping + or − several times asks once, after the last tap. The first quote (the cart just
  // loaded) and an emptied cart don't wait.
  const settledKey = ref(quoteKey.value)
  const debouncedKey = refDebounced(quoteKey, QUOTE_SETTLE_MS)
  watch(debouncedKey, (next) => {
    settledKey.value = next
  })
  watch(quoteKey, (next) => {
    if (next === 'null' || settledKey.value === 'null') settledKey.value = next
  })
  // The switch is one tap, not several: it asks at once.
  watch([hasFreeDrink, wantsFreeDrink], () => {
    settledKey.value = quoteKey.value
  }, { flush: 'sync' })
  /** The order changed and its new quote hasn't been asked for yet. */
  const quoteSettling = computed(() => quoteKey.value !== settledKey.value)
  const quoteQuery = useApiQuery(
    'menu:checkout-quote',
    async (request) => {
      const body = quoteBody.value
      if (!body) return null
      const key = quoteKey.value
      return { key, quote: await apiClient.public.checkout.quote(body, request) }
    },
    { server: false, watch: [settledKey] },
  )
  const quote = { ...quoteQuery, data: computed(() => quoteQuery.data.value?.quote ?? null) }

  /** The quote the customer has seen, and what changed since (not by them). */
  const seen = shallowRef<CheckoutQuote | null>(null)
  const change = shallowRef<PriceChange | null>(null)
  watch(() => quote.data.value, (next) => {
    if (!next) return
    const found = priceChange(seen.value, next)
    if (found) change.value = found
    seen.value = next
  })

  // --- Placing ---
  const placeBody = computed(() => (branchId.value && cart.lines.value.length
    ? {
        branchId: branchId.value,
        tableToken: tableHere.value?.token ?? null,
        lines: orderLines(cart.lines.value, { withNotes: true }),
        ...(trimInvisible(cart.note.value) && { note: trimInvisible(cart.note.value) }),
        ...(usesFreeDrink.value && { useFreeDrink: true as const }),
      }
    : null))
  const nuxtApp = useNuxtApp()
  const identity = useSessionIdentity()
  const assertMounted = useAuthCompletion()
  const placing = ref(false)
  /** The order was placed and the page is moving on to it. */
  const placed = ref(false)
  const failure = ref<CheckoutFailure | null>(null)
  // A later quote of this same order that can be ordered solves such a refusal (sold out, closed, paused).
  watch(quoteQuery.data, (result) => {
    if (failure.value?.untilOrderable && result?.quote.orderable && result.key === quoteKey.value) failure.value = null
  })
  /** What the free drink takes off this order; `null` without one to use, or a drink to use it on. */
  const freeDrink = computed(() => (hasFreeDrink.value ? quote.data.value?.freeDrink ?? null : null))
  // No chosen drink is left in the order, or the card is off: the switch went, so the wish does too.
  watch(quoteQuery.data, (result) => {
    if (result?.key === quoteKey.value && !result.quote.freeDrink && !attempt.usedFreeDrink(branchId.value)) wantsFreeDrink.value = false
  })
  // Used meanwhile on another phone, and read again before the order was sent.
  watch(hasFreeDrink, (has) => {
    if (has || !wantsFreeDrink.value || placing.value || placed.value || !account.value) return
    wantsFreeDrink.value = false
    failure.value = { kind: 'requote', message: FREE_DRINK_GONE_TEXT }
  })

  const waitUntil = ref(0)
  const quoteWaitUntil = ref(0)
  const now = ref(0)
  const waitSeconds = computed(() => Math.max(0, Math.ceil((waitUntil.value - now.value) / 1000)))
  const quoteWaitSeconds = computed(() => Math.max(0, Math.ceil((quoteWaitUntil.value - now.value) / 1000)))
  const { pause, resume } = useIntervalFn(() => {
    now.value = Date.now()
    if (!waitSeconds.value && !quoteWaitSeconds.value) pause()
  }, 1000, { immediate: false })

  useOrderingStatus(shop, () => quote.data.value?.branch, () => {
    if (!placing.value && !placed.value && !quote.pending.value && !quoteSettling.value && Date.now() >= quoteWaitUntil.value) {
      return quote.refresh()
    }
  })

  watch(quote.error, (error) => {
    if (error?.kind !== 'rate_limited') return
    now.value = Date.now()
    quoteWaitUntil.value = now.value + checkoutRetrySeconds(error, now.value) * 1000
    if (quoteWaitSeconds.value) resume()
  })

  const { signInAsGuest } = useAccountActions()
  const orderSource = useOrderSource()

  /**
   * The request for what is on the page. Second, for a guest who gave a name before D345, the same one
   * as a page from before sent it: only to recognise a placement still waiting for its answer, whose
   * retry sends the original body.
   */
  function placementInputs(body: NonNullable<typeof placeBody.value>): [Placement, ...Placement[]] {
    const chosen = orderSource.current()
    const source = chosen ? { source: chosen } : {}
    const name = guest.value && guest.value.name !== UNNAMED_GUEST ? trimInvisible(guest.value.name) : ''
    return [{ ...body, ...source }, ...(name ? [{ ...body, guestName: name, ...source }] : [])]
  }

  /** The request to send for this person, and the pending placement it retries, if it's the same order. */
  async function placementFor(inputs: [Placement, ...Placement[]], user: string) {
    for (const input of inputs) {
      const fingerprint = await checkoutFingerprint(input, user)
      const previous = attempt.match(fingerprint)
      if (previous) return { input, fingerprint, previous }
    }
    return { input: inputs[0], fingerprint: await checkoutFingerprint(inputs[0], user), previous: undefined }
  }

  const retryContext = computed(() => {
    const body = placeBody.value
    const user = userId.value
    if (!body || !user || !attempt.hasPending(body.branchId)) return null
    return { inputs: placementInputs(body), user }
  })
  const checkedRetry = shallowRef<{ context: NonNullable<typeof retryContext.value>, fingerprint: string }>()
  const approvedReplacement = shallowRef<typeof checkedRetry.value>()
  watch(retryContext, async (context, _, onCleanup) => {
    if (!context) return
    let current = true
    onCleanup(() => {
      current = false
    })
    const { fingerprint } = await placementFor(context.inputs, context.user)
    if (current) checkedRetry.value = { context, fingerprint }
  }, { immediate: true })
  const placementRecovery = computed(() => {
    const context = retryContext.value
    if (!context) return 'none'
    const checked = checkedRetry.value
    if (checked?.context !== context) return 'checking'
    if (attempt.match(checked.fingerprint)) return 'retry'
    return approvedReplacement.value === checked ? 'approved' : 'review'
  })

  function approveNewPlacement() {
    if (placing.value || placementRecovery.value !== 'review' || failure.value?.kind === 'keyConflict') return
    approvedReplacement.value = checkedRetry.value
    if (failure.value?.kind === 'retry') failure.value = null
  }

  watch([known, userId], ([ready, id]) => {
    if (ready && !id) attempt.clear()
  }, { immediate: true })
  watch(identity.generation, () => {
    failure.value = null
    waitUntil.value = 0
    quoteWaitUntil.value = 0
    pause()
    placed.value = false
    approvedReplacement.value = undefined
    wantsFreeDrink.value = false
    // A quote on its way was dropped with the old session, and signed out nothing else asks again.
    void quoteQuery.refresh()
  })

  // A failed refresh may retain data for display. Submission requires a successful,
  // unexpired answer for the exact pricing input still on the page.
  function freshQuote(key: string) {
    const result = quoteQuery.data.value
    if (quote.status.value === 'success' && result?.key === key && quoteKey.value === key
      && Date.parse(result.quote.expiresAt) > Date.now()) return result
  }

  /**
   * A failed account check says nothing about who is signed in: ask once more, and stop when that
   * fails too, rather than start another guest or say the session ended (D327).
   */
  async function requireAccountCheck() {
    if (accountError.value) await refreshAccount()
    if (accountError.value) throw accountError.value
  }

  /** Places the order. Resolves to it, or returns `null` if placement cannot continue. */
  async function place(): Promise<Order | null> {
    if (placing.value || placed.value || !known.value || Date.now() < waitUntil.value || failure.value?.kind === 'keyConflict') return null
    // A phone that slept may not have asked yet.
    readTableClock()
    if (askTable.value) return null
    // The last refusal stays on screen while placing again: clearing it here would collapse the
    // banner and shift the page, then bring it back when the server refuses again. It is replaced
    // by the next refusal, or dropped on success or when the page's state moves on.
    placing.value = true
    const startedIn = identity.generation.value
    const assertCurrent = () => {
      assertMounted()
      identity.assertCurrent(startedIn)
    }
    let sentKey: string | undefined
    try {
      const body = placeBody.value
      if (!body) return null
      const pricingKey = quoteKey.value
      const inputs = placementInputs(body)
      let user = userId.value
      const found = user ? await placementFor(inputs, user) : undefined
      assertCurrent()
      const { input, previous } = found ?? { input: inputs[0], previous: undefined }
      let fingerprint = found?.fingerprint
      let total = previous?.expectedTotalMinor
      let expectedUnitPricesMinor = previous?.expectedUnitPricesMinor
      let priced: typeof quoteQuery.data.value
      if (!previous) {
        if (!quote.data.value?.orderable || quote.pending.value || quoteSettling.value || Date.now() < quoteWaitUntil.value) return null
        if (!freshQuote(pricingKey)) {
          const before = change.value
          await quote.refresh()
          assertCurrent()
          if (change.value !== before) {
            failure.value = null
            return null
          }
        }
        priced = freshQuote(pricingKey)
        if (!priced?.quote.orderable) return null
        const unitPrices = priced.quote.lines.map(line => line.unitPriceMinor)
        if (!unitPrices.every(price => price !== null)) return null
        total = priced.quote.totalMinor
        expectedUnitPricesMinor = unitPrices

        // Start a guest session only after the new order has a usable quote.
        if (!account.value && !guest.value) {
          await requireAccountCheck()
          assertCurrent()
        }
        if (!account.value && !guest.value) {
          await signInAsGuest()
          await requireAccountCheck()
        }
        assertCurrent()
        if (!user) {
          user = userId.value
          if (user) fingerprint = await checkoutFingerprint(input, user)
        }
      }

      const assertBuyer = () => {
        assertCurrent()
        if (userId.value !== user) throw new ApiError('This checkout is no longer current.', { kind: 'aborted', status: 0 })
      }
      assertBuyer()
      if (!user || !fingerprint) throw new ApiError('Sign in to continue.', { kind: 'unauthorized', status: 401 })
      if (total === undefined || JSON.stringify(placeBody.value) !== JSON.stringify(body)) return null
      if (!previous) {
        if (!priced || freshQuote(pricingKey) !== priced) return null
        if (attempt.hasPending(body.branchId)
          && (placementRecovery.value !== 'approved' || approvedReplacement.value?.fingerprint !== fingerprint)) return null
      }
      const pendingBody = {
        ...input,
        expectedTotalMinor: total,
        // Older pending requests never sent the line prices. Replay their original body.
        ...(expectedUnitPricesMinor ? { expectedUnitPricesMinor } : {}),
      }
      sentKey = previous?.key ?? attempt.start({ body: pendingBody, fingerprint, guest: !account.value })
      const order = await apiClient.shop.orders.place(pendingBody, { idempotencyKey: sentKey })
      assertBuyer()
      failure.value = null
      // Before the cart empties, so the page shows the hand-off, not "Your order is empty".
      placed.value = true
      // Another tab may have edited the cart while the request was in flight.
      if (JSON.stringify(placeBody.value) === JSON.stringify(body)) cart.clear()
      // After the cart: once nothing is pending, an order kept from before D345 changes its form.
      attempt.clear(sentKey)
      orderSource.clear()
      if (pendingBody.useFreeDrink) void nuxtApp.runWithContext(() => invalidate('stamps'))
      return order
    }
    catch (error) {
      if (identity.generation.value !== startedIn || ApiError.from(error).kind === 'aborted') return null
      failure.value = placeFailure(error)
      if (failure.value.kind === 'rateLimit') {
        now.value = Date.now()
        waitUntil.value = now.value + checkoutRetrySeconds(error, now.value) * 1000
        if (waitSeconds.value) resume()
      }
      // A limit or conflict can happen when checking an earlier placement.
      if (sentKey && !['retry', 'rateLimit', 'keyConflict'].includes(failure.value.kind)) attempt.clear(sentKey)
      if (ApiError.from(error).code === FREE_DRINK_GONE) {
        wantsFreeDrink.value = false
        void stampCard.refresh()
      }
      if (failure.value.kind === 'requote') await quote.refresh()
      // The session ended: read it again, so placing again starts a new one.
      if (failure.value?.kind === 'signIn') await nuxtApp.runWithContext(() => invalidate('account'))
      return null
    }
    finally {
      placing.value = false
    }
  }

  return {
    /** The branches: until they're known, so isn't the order (kept per branch) nor its table. */
    shop,
    branchId,
    cart,
    table: tableHere,
    askTable,
    keepTable,
    quote,
    quoteSettling,
    waitSeconds,
    quoteWaitSeconds,
    retryQuote: () => {
      if (Date.now() >= quoteWaitUntil.value) return quote.refresh()
    },
    placementRecovery,
    approveNewPlacement,
    change,
    freeDrink,
    wantsFreeDrink,
    placing,
    placed,
    failure,
    place,
  }
}
