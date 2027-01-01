import { TENANT_SUSPENDED } from '#shared/contracts/cafe'
import { BRANCH_LOCKED } from '#shared/contracts/plan-values'
import type { ResolvedCart } from '~/features/menu'
import { ApiError } from '~/utils/api-error'

/** New order's pure rules (D339): when it can be made, and what a refusal means for the page. */

interface NewOrderState {
  cafePaused: boolean
  locked: boolean
  /** `null` until known. */
  openNow: boolean | null
  /** "Opens today at 7:00 AM", while closed. */
  opensText?: string
}

/** Why the counter can't make an order now. A pause of online orders isn't a reason: it's for customers. */
export function newOrderBlocked(state: NewOrderState): string | undefined {
  if (state.cafePaused) return 'This cafe is paused'
  if (state.locked) return 'Locked by the cafe\'s plan'
  if (state.openNow === false) return state.opensText ? `Closed now · ${state.opensText}` : 'Closed now'
}

/**
 * - `lost`: no answer came, so the order may have been made: only the same request with the same key
 *   may be sent next;
 * - `menu`: prices or items changed: read the menu again and show it;
 * - `table`: the table can't be used any more: read the tables again;
 * - `other`: the server's message.
 */
export type CreateFailure = 'lost' | 'menu' | 'table' | 'other'

/** Answers about the order itself. The server looks the key up before these, so an earlier try made nothing. */
const SETTLING_CODES = ['PRICES_CHANGED', 'ORDER_NOT_ORDERABLE', 'ORDERING_CLOSED', 'TABLE_UNAVAILABLE', BRANCH_LOCKED]

/** `lostBefore`: an earlier try of this same order had no answer, which a refusal of another kind doesn't settle. */
export function createFailure(error: unknown, lostBefore: boolean): { kind: CreateFailure, message: string } {
  const apiError = ApiError.from(error)
  const settled = SETTLING_CODES.includes(apiError.code ?? '')
  if (apiError.kind === 'network') {
    return { kind: 'lost', message: 'No connection. The order is still here: try again when you\'re back online. It won\'t be made twice.' }
  }
  // `unknown`: an answer nobody could read, so it may have been saved too.
  if (apiError.retryable || apiError.kind === 'unknown') {
    return { kind: 'lost', message: 'We couldn\'t confirm the order. Try again: it won\'t be made twice.' }
  }
  if (lostBefore && !settled) {
    return { kind: 'lost', message: `${apiError.message} The earlier try may have made the order: try again, it won't be made twice.` }
  }
  switch (apiError.code) {
    case 'PRICES_CHANGED':
      return { kind: 'menu', message: 'Prices have changed. Tell the customer the new total, then create the order.' }
    case 'ORDER_NOT_ORDERABLE':
      return { kind: 'menu', message: 'Something in this order can\'t be ordered right now. Remove it and try again.' }
    case 'TABLE_UNAVAILABLE':
      return { kind: 'table', message: apiError.message }
    case TENANT_SUSPENDED:
      return { kind: 'other', message: 'This cafe is paused: no new orders.' }
  }
  return { kind: 'other', message: apiError.message }
}

/** The unit price of each line that can be ordered, by the line's key. */
export const unitPrices = (cart: ResolvedCart) => new Map(cart.lines.filter(line => line.available).map(line => [line.key, line.unitPriceMinor]))

export interface PriceChange {
  key: string
  name: string
  beforeMinor: number
  nowMinor: number
}

/** Lines whose unit price isn't the one the cashier saw. Lines added or removed since aren't a change. */
export function changedPrices(seen: ReadonlyMap<string, number>, cart: ResolvedCart): PriceChange[] {
  return cart.lines.flatMap((line) => {
    const before = seen.get(line.key)
    if (before === undefined || !line.available || before === line.unitPriceMinor) return []
    return [{ key: line.key, name: [line.name, line.detail].filter(Boolean).join(' · '), beforeMinor: before, nowMinor: line.unitPriceMinor }]
  })
}
