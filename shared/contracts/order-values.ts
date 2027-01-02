import type { OrderStatus } from './orders'

/**
 * Order limits and sums the browser's pages use, apart from the schemas (D309). Import them from
 * here in the app: from `orders.ts` (which exports them too), one value brings every order schema,
 * and the phone library behind them, into what the browser downloads. Only types may be imported
 * here.
 */

/** Lines in one order (owner, 2026-09-29). */
export const ORDER_MAX_LINES = 30
/** Units of one line (owner, 2026-09-29). */
export const LINE_MAX_QUANTITY = 20
/** An order's one note for the cafe, e.g. "Less ice" (D345). */
export const ORDER_NOTE_MAX = 200
/** A line's note: the app stopped writing them (D345); orders and pages from before still have them. */
export const LINE_NOTE_MAX = 140

/** Online orders stop this long before the branch closes (owner, 2026-09-29, Q40). */
export const LAST_ORDERS_MINUTES = 15

/** A guest's name, as the counter shows it (D156). */
export const GUEST_NAME_MAX = 40
/** What is saved for a guest's order without a name: the waiting limit counts by it (D327, D333). Never shown (D345). */
export const UNNAMED_GUEST = 'Guest'
/** The name of a cafe's walk-in account, whose orders staff make at the counter (D340). Never shown (D345). */
export const WALK_IN_NAME = 'Customer'
/** An unpaid order is cancelled after this (D45; the expiry task is step 6.6). */
export const PAYMENT_WINDOW_MINUTES = 30

/** What promotions took off these lines, in cents (M1, D163). */
export function savingsOf(lines: { regularUnitPriceMinor: number | null, unitPriceMinor: number | null, quantity: number }[]): number {
  return lines.reduce((sum, line) => sum + (line.regularUnitPriceMinor !== null && line.unitPriceMinor !== null ? (line.regularUnitPriceMinor - line.unitPriceMinor) * line.quantity : 0), 0)
}

/** Statuses still in play for the customer: shown under "In progress". */
export const IN_PROGRESS_STATUSES = ['awaiting_payment', 'preparing', 'ready'] as const satisfies readonly OrderStatus[]

/** The business day starts at 4:00 local time: pickup numbers restart then (owner, 2026-09-29, Q39). */
export const BUSINESS_DAY_START_MINUTE = 4 * 60

/** The words after "Other" when cancelling. */
export const CANCEL_NOTE_MAX = 200

/** Why the counter paused online orders (D199). */
export const PAUSE_REASON_MAX = 140

/** How long after an order's payment its owner may still record a refund (owner, 2026-10-30, D233). */
export const REFUND_DAYS = 30

/**
 * The riel for a USD amount at a rate, **rounded up to 100 riel** (the smallest note in use; owner,
 * 2026-09-29). $8.75 at 4,100 = ៛35,875 → ៛35,900. Integer arithmetic only.
 */
export function toRiel(amountMinor: number, khrPerUsd: number): number {
  return roundUpRiel(amountMinor * khrPerUsd)
}

/** Hundredths of a riel (cents × rate) as riel, rounded up to 100. Whole numbers only. */
export const roundUpRiel = (hundredths: number) => Math.floor((hundredths + 9_999) / 10_000) * 100
