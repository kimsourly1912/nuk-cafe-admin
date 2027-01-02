import type { Db, Statement } from '#server/utils/batch'
import { earnStatements, releaseStatements, takeBackStatements, useStatements } from '#server/features/stamps'
import * as repo from './orders.repository'

/**
 * What an order's end does to its customer's stamp card (D348): the stamps feature's statements, for
 * the batch that changes the order. An order without a free drink or stamps adds none. What counts is
 * what the order kept when it was placed: the card may be off, or the plan over, since then.
 */

type StampedOrder = Pick<repo.OrderRow, 'id' | 'tenantId' | 'freeDrinkMinor'>

/** Handed over: the free drink is used, and the stamps go to whoever the order belongs to now. */
export function orderCompleted(db: Db, order: StampedOrder & Pick<repo.OrderRow, 'stamps'>, at: Date): Statement[] {
  const change = { tenantId: order.tenantId, orderId: order.id, at }
  return [
    ...(order.freeDrinkMinor === null ? [] : useStatements(db, change)),
    ...(order.stamps ? earnStatements(db, change, repo.collectorOf(db, order.tenantId, order.id), order.stamps) : []),
  ]
}

/** Cancelled before it was handed over, by anyone or anything: the free drink can be used again. */
export function orderCancelled(db: Db, order: StampedOrder, at: Date): Statement[] {
  return order.freeDrinkMinor === null ? [] : releaseStatements(db, { tenantId: order.tenantId, orderId: order.id, at })
}

/** Refunded after it was handed over: the free drink can be used again, and the stamps it gave are taken back. */
export function completedOrderRefunded(db: Db, order: StampedOrder & Pick<repo.OrderRow, 'stamps'>, at: Date): Statement[] {
  return [
    ...orderCancelled(db, order, at),
    ...(order.stamps ? takeBackStatements(db, { tenantId: order.tenantId, orderId: order.id, at }) : []),
  ]
}
