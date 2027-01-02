import type { OrderStatus, OrderType, PaymentMethod } from '#shared/contracts/orders'
import type { Db } from '#server/utils/batch'
import { firstName } from './reports.rules'
import * as repo from './orders.repository'

/**
 * What orders tell the rest of the server (D113): neutral outbox events written in the same batch as
 * the change, delivered at least once. Orders don't know who listens (the Telegram alerts do).
 */
export const ORDER_EVENTS = {
  /** An order was placed, by its customer or at the counter: `{ orderId }`. */
  placed: 'orders.placed',
  /** The counter took its payment: `{ orderId }`. */
  paid: 'orders.paid',
  /** The counter marked it ready: `{ orderId }` (the customer's Telegram message, D157). */
  ready: 'orders.ready',
  /** A KHQR payment the order couldn't take became a review case: `{ reviewId }` (the owners' alert, D298). */
  khqrReview: 'orders.khqr_review',
} as const

/**
 * An order as an alert shows it: the customer's **first name only**, never an email or member code
 * (R3), empty without one; the order's note and the lines as sold (with their notes from before D345); the payment when there is one.
 */
export interface OrderAlert {
  orderId: string
  branch: { id: string, name: string }
  pickupNumber: number
  orderType: OrderType
  tableLabel: string | null
  customerFirstName: string
  /** Staff made it at the counter (D340). */
  madeAtCounter: boolean
  status: OrderStatus
  note: string | null
  /** `detail` holds the version and the add-ons: "Large · Oat milk". */
  lines: { quantity: number, itemName: string, detail: string, note: string | null }[]
  /** What the customer's free drink took off (D346). */
  freeDrinkMinor: number | null
  totalMinor: number
  payment: { method: PaymentMethod, amountMinor: number, amountKhr: number | null } | null
}

/** The tenant's order, as an alert; `null` when it doesn't exist (an event for a deleted test order). */
export async function orderAlert(db: Db, tenantId: string, orderId: string): Promise<OrderAlert | null> {
  const row = await repo.findOrder(db, tenantId, orderId)
  if (!row) return null
  const [lines, [payment]] = await Promise.all([repo.linesOf(db, tenantId, orderId), repo.paymentsOf(db, tenantId, [orderId])])
  return {
    orderId,
    branch: { id: row.branchId, name: row.branchName },
    pickupNumber: row.pickupNumber,
    orderType: row.orderType,
    tableLabel: row.tableLabel,
    customerFirstName: firstName(row.customerName),
    madeAtCounter: row.placedBy !== null,
    status: row.status,
    note: row.note,
    lines: lines.map(line => ({ quantity: line.quantity, itemName: line.itemName, detail: line.detail, note: line.note })),
    freeDrinkMinor: row.freeDrinkMinor,
    totalMinor: row.totalMinor,
    payment: payment ? { method: payment.method, amountMinor: payment.amountMinor, amountKhr: payment.amountKhr } : null,
  }
}
