import type { CheckoutQuote, OrderLineInput, QuoteLine } from '#shared/contracts/orders'
import { TENANT_SUSPENDED } from '#shared/contracts/cafe'
import { BRANCH_LOCKED } from '#shared/contracts/plan-values'
import { FREE_DRINK_GONE } from '#shared/contracts/stamp-values'
import { ApiError } from '~/utils/api-error'
import type { CartLine } from './cart'
import { lineKey } from './cart'

/**
 * Review order's pure rules (step 6.2b, D100): what the page sends, how a new quote differs from
 * the one the customer saw, and what a refused order means for the page.
 */

/**
 * The lines as the server takes them. Only an order kept from before D345 still has line notes, while
 * its placement waits for an answer: the retry sends them as before, a quote never.
 */
export function orderLines(lines: CartLine[], options: { withNotes: boolean }): OrderLineInput[] {
  return lines.map(line => ({
    itemId: line.itemId,
    variationId: line.variationId,
    modifierIds: line.modifierIds,
    quantity: line.quantity,
    note: options.withNotes ? line.note?.trim() || null : null,
  }))
}

const keyOf = (line: Pick<QuoteLine, 'variationId' | 'modifierIds'>) => lineKey(line.variationId, line.modifierIds)

export interface PriceChange {
  /** The unit price the customer saw, by line key, for the lines whose price changed. */
  previousUnitPrices: Map<string, number>
}

/**
 * How `next` differs from the quote the customer saw (`seen`): lines whose unit price changed.
 * A quantity the customer changed isn't a price change; neither is a line added or removed.
 */
export function priceChange(seen: CheckoutQuote | null | undefined, next: CheckoutQuote): PriceChange | null {
  if (!seen) return null
  const before = new Map(seen.lines.flatMap(line => (line.unitPriceMinor === null ? [] : [[keyOf(line), line.unitPriceMinor] as const])))
  const previousUnitPrices = new Map<string, number>()
  for (const line of next.lines) {
    const old = before.get(keyOf(line))
    if (old === undefined || line.unitPriceMinor === null || old === line.unitPriceMinor) continue
    previousUnitPrices.set(keyOf(line), old)
  }
  return previousUnitPrices.size ? { previousUnitPrices } : null
}

/** What the lines and quantities quoted now would cost at the old prices, to strike through beside the total. */
export function previousTotalMinor(change: PriceChange, quote: CheckoutQuote): number {
  return quote.lines.reduce((total, line) => {
    const old = change.previousUnitPrices.get(keyOf(line))
    return old === undefined || line.unitPriceMinor === null ? total : total - (line.unitPriceMinor - old) * line.quantity
  }, quote.totalMinor)
}

/** The API transport retains ofetch's response on the normalized error's cause. */
export function checkoutRetrySeconds(error: unknown, now = Date.now()): number {
  const cause = ApiError.from(error).cause as { response?: { headers?: Headers } } | undefined
  const value = cause?.response?.headers?.get('Retry-After')?.trim() ?? ''
  const seconds = /^\d+$/.test(value) ? Number(value) : /^[a-z]/i.test(value) ? (Date.parse(value) - now) / 1000 : Number.NaN
  return Number.isFinite(seconds) ? Math.max(0, Math.ceil(seconds)) : 60
}

export const checkoutWaitMessage = (seconds: number) => seconds > 0
  ? `Too many requests. Try again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`
  : 'You can try again now.'

/**
 * What a refused order means for the page:
 * - `requote`: prices, items or the branch changed; the page asks for a new quote and shows it;
 * - `table`: the table's code stopped working: scan it again (a table comes only from its code, D345);
 * - `signIn`: the session ended meanwhile; placing again starts a new one (a guest's, D156);
 * - `unpaid`: an order of theirs waits for its payment: open Your orders;
 * - `stop`: nothing to do here but read the message (the day's limit);
 * - `account`, `confirmEmail`: too many unpaid orders of people without a confirmed email wait there: a
 *   guest is offered to sign in (D327), an account to confirm its email (D333);
 * - `check`: the browser check for a new guest wasn't passed, so nothing was sent (D321);
 * - `rateLimit`: wait before a manual retry; `keyConflict`: check the previous order.
 * - `retry`: no answer, or the server failed: try again with the same key (never a second order).
 */
export type PlaceFailure = 'requote' | 'table' | 'signIn' | 'unpaid' | 'stop' | 'account' | 'confirmEmail' | 'check' | 'retry' | 'rateLimit' | 'keyConflict'

export interface CheckoutFailure {
  kind: PlaceFailure
  message: string
  /**
   * The refusal says the order couldn't be ordered then, so an orderable quote proves it solved.
   * A paused cafe's too: its key stays, so trying again never makes a second order. Never on the
   * others: a quote doesn't say what happened to an order already sent, nor that the
   * customer has seen the new prices.
   */
  untilOrderable?: true
}

export function placeFailure(error: unknown): CheckoutFailure {
  const apiError = ApiError.from(error)
  // Also a 429, but waiting a minute doesn't help: the day's limit (D325).
  if (apiError.code === 'DAILY_LIMIT_REACHED') return { kind: 'stop', message: apiError.message }
  if (apiError.kind === 'rate_limited') return { kind: 'rateLimit', message: checkoutWaitMessage(checkoutRetrySeconds(apiError)) }
  switch (apiError.code) {
    case 'IDEMPOTENCY_MISMATCH':
      return { kind: 'keyConflict', message: 'Check your orders for your earlier order before placing another.' }
    case 'PRICES_CHANGED':
    case FREE_DRINK_GONE:
      return { kind: 'requote', message: apiError.message }
    case 'ORDER_NOT_ORDERABLE':
    case 'ORDERING_CLOSED':
    case BRANCH_LOCKED:
      return { kind: 'requote', message: apiError.message, untilOrderable: true }
    case 'TABLE_UNAVAILABLE':
      return { kind: 'table', message: 'Scan the code on your table again, or ask the staff.' }
    // Refused before the server looked for an earlier try with this key, so the key stays (D323).
    case TENANT_SUSPENDED:
      return { kind: 'retry', message: 'This cafe is paused right now, so it takes no new orders. If you sent this order before, check your orders.', untilOrderable: true }
    case 'TOO_MANY_UNPAID_ORDERS':
      return { kind: 'unpaid', message: apiError.message }
    case 'GUEST_ORDERS_FULL':
      return { kind: 'account', message: apiError.message }
    case 'EMAIL_NOT_CONFIRMED':
      return { kind: 'confirmEmail', message: apiError.message }
    case 'HUMAN_CHECK_CANCELLED':
      return { kind: 'check', message: 'Your order wasn\'t placed: the browser check wasn\'t finished. Your items are still here.' }
    case 'HUMAN_CHECK_FAILED':
    case 'HUMAN_CHECK_UNAVAILABLE':
      return { kind: 'check', message: 'Your order wasn\'t placed: the browser check didn\'t work. Your items are still here. Try again, or order at the counter.' }
  }
  if (apiError.kind === 'unauthorized') return { kind: 'signIn', message: 'Your session ended. Place your order again.' }
  return { kind: 'retry', message: 'We couldn\'t confirm your order. Try again: you won\'t get a second order.' }
}
