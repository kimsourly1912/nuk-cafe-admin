import type { CounterOrder } from '#shared/contracts/orders'
import type { Column } from './counter'
import { COLUMNS } from './counter'

/** The waiting orders as the counter lists them (D344): which comes first, and how long it has. */

type Waiting = Pick<CounterOrder, 'status' | 'placedAt' | 'paymentDueAt' | 'paidAt' | 'readyAt'>

/** Since when it waits for its next step: paid for the kitchen, ready for the customer. */
const waitingSince = (order: Waiting) => Date.parse((order.status === 'ready' ? order.readyAt : order.paidAt) ?? order.placedAt)

/**
 * To pay (the least time left first), then preparing, then ready (the longest wait first). Orders
 * that left the queue aren't waiting.
 */
export function waitingOrders<T extends Waiting>(orders: T[]): T[] {
  return COLUMNS.flatMap(({ status }) => orders
    .filter(order => order.status === status)
    .sort((a, b) => status === 'awaiting_payment'
      ? Date.parse(a.paymentDueAt) - Date.parse(b.paymentDueAt)
      : waitingSince(a) - waitingSince(b)))
}

const MINUTE = 60_000
/** From 5 minutes left to pay, the time is red. */
const SOON_MINUTES = 5

/** "12 min left" to pay, or "4 min" waited since the last step. */
export function waitText(order: Waiting, now: number): { text: string, soon: boolean } {
  if (order.status === 'awaiting_payment') {
    const left = Math.ceil((Date.parse(order.paymentDueAt) - now) / MINUTE)
    return { text: left > 0 ? `${left} min left` : 'Time is over', soon: left <= SOON_MINUTES }
  }
  const waited = Math.max(0, Math.floor((now - waitingSince(order)) / MINUTE))
  if (waited < 1) return { text: 'Just now', soon: false }
  if (waited < 60) return { text: `${waited} min`, soon: false }
  return { text: `${Math.floor(waited / 60)} h ${waited % 60} min`, soon: false }
}

/** The order's state as its column says it: "To pay", "Preparing", "Ready". */
export const columnOf = (order: Pick<CounterOrder, 'status'>): Column | undefined => COLUMNS.find(column => column.status === order.status)

/** A state's word, in its color. Never the color alone. */
export const STATUS_TEXT = { warning: 'text-warning', info: 'text-info', success: 'text-success' } as const
