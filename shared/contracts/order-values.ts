import type { OrderStatus } from './orders'

/**
 * Order limits and sums the customer's pages use, apart from the schemas (D309). Import them from
 * here in the customer's pages: from `orders.ts` (which exports them too), one value brings every
 * order schema, and the phone library behind them, into what the browser downloads. Only types may
 * be imported here.
 */

/** Lines in one order (owner, 2026-09-29). */
export const ORDER_MAX_LINES = 30
/** Units of one line (owner, 2026-09-29). */
export const LINE_MAX_QUANTITY = 20
/** A line's note, e.g. "Less ice" (owner, 2026-09-29). */
export const LINE_NOTE_MAX = 140

/** Online orders stop this long before the branch closes (owner, 2026-09-29, Q40). */
export const LAST_ORDERS_MINUTES = 15

/** A guest's name, as the counter shows it (D156). */
export const GUEST_NAME_MAX = 40

/** What promotions took off these lines, in cents (M1, D163). */
export function savingsOf(lines: { regularUnitPriceMinor: number | null, unitPriceMinor: number | null, quantity: number }[]): number {
  return lines.reduce((sum, line) => sum + (line.regularUnitPriceMinor !== null && line.unitPriceMinor !== null ? (line.regularUnitPriceMinor - line.unitPriceMinor) * line.quantity : 0), 0)
}

/** Statuses still in play for the customer: shown under "In progress". */
export const IN_PROGRESS_STATUSES = ['awaiting_payment', 'preparing', 'ready'] as const satisfies readonly OrderStatus[]
