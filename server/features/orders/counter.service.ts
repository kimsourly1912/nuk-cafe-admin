import type { CancelOrderInput, CounterCommandInput, CounterFinishedOrders, CounterOrder, CounterOrderHistory, CounterQueue, ExchangeRate, ExchangeRates, KhqrCurrency, OrderStatus, PayOrderInput, SetExchangeRateInput } from '#shared/contracts/orders'
import { toRiel } from '#shared/contracts/orders'
import type { Db } from '#server/utils/batch'
import { requireOneChange, runBatch } from '#server/utils/batch'
import { toIso } from '#server/utils/time'
import { findBranchClock, getBranchOpening, getBranchPause } from '#server/features/branches'
import type { Actor, BranchActor } from '#server/features/identity'
import { auditStatement, outboxStatement } from '#server/features/platform'
import type { OrderCommand, OrderStep } from './commands'
import { paymentClock } from './checkout.repository'
import { runOrderCommand } from './commands'
import { exchangeRateChanged, exchangeRateStale, noExchangeRate, nothingToPay, orderChanged, orderNotCancellable, orderNotFound, ownOrderPayment, paymentExpired, returnMethodInvalid } from './orders.errors'
import { finishRecoveryStatement } from './khqr-recovery.repository'
import { requireOrderCharge } from './khqr.service'
import { ORDER_EVENTS } from './orders.events'
import * as repo from './orders.repository'
import * as reportsRepo from './reports.repository'
import { businessDateAt, shownName } from './reports.rules'
import { toOrderLine } from './order-lines'
import { orderCancelled, orderCompleted } from './order-stamps'

/**
 * The counter (docs/server/data-model.md → Orders & payment, step 6.3, D101): the branch's queue
 * and the commands that move an order along:
 *
 * ```
 * awaiting_payment ──pay──► preparing ──ready──► ready ──complete──► completed
 *        └──────────────cancel───────┘ (a paid one records how the money went back, Q36)
 * ```
 *
 * Recording the payment starts preparation (D45: no accept step). Every command names the order's
 * `version`, and the change applies only if the order still has the status and version the screen
 * read (a guard in the batch), so two cashiers can't both pay, or pay and cancel, the same order:
 * the second gets 409 `ORDER_CHANGED` with the order's state now. Every command also takes an
 * `Idempotency-Key`: a retry changes nothing and reads the current order.
 * The change, its event, the payment and the audit entry are one atomic batch.
 */

const toCounterOrder = (row: repo.OrderRow, lines: Awaited<ReturnType<typeof repo.linesOfOrders>>, payment: repo.PaymentRow | undefined): CounterOrder => ({
  id: row.id,
  version: row.version,
  pickupNumber: row.pickupNumber,
  businessDate: row.businessDate,
  status: row.status,
  orderType: row.orderType,
  table: row.tableLabel ? { label: row.tableLabel } : null,
  customer: { name: shownName(row.customerName) },
  madeAtCounter: row.placedBy !== null,
  note: row.note,
  lines: lines.map(toOrderLine),
  freeDrinkMinor: row.freeDrinkMinor,
  totalMinor: row.totalMinor,
  placedAt: toIso(row.placedAt),
  paymentDueAt: toIso(row.paymentDueAt),
  paidAt: row.paidAt ? toIso(row.paidAt) : null,
  readyAt: row.readyAt ? toIso(row.readyAt) : null,
  completedAt: row.completedAt ? toIso(row.completedAt) : null,
  cancelledAt: row.cancelledAt ? toIso(row.cancelledAt) : null,
  payment: payment
    ? {
        method: payment.method,
        amountMinor: payment.amountMinor,
        amountKhr: payment.amountKhr,
        khqrPaid: payment.khqrPaid,
        khrPerUsd: payment.khrPerUsd,
        reference: payment.reference,
        khqrChargeId: payment.khqrChargeId,
        collectedAt: toIso(payment.collectedAt),
        collectedBy: { name: payment.collectedByName },
        returnMethod: payment.returnMethod,
        returnedAt: payment.returnedAt ? toIso(payment.returnedAt) : null,
      }
    : null,
})

function counterOrders(rows: repo.OrderRow[], lines: Awaited<ReturnType<typeof repo.linesOfOrders>>, payments: repo.PaymentRow[]): CounterOrder[] {
  const linesOf = new Map<string, typeof lines>()
  for (const line of lines) {
    const own = linesOf.get(line.orderId)
    if (own) own.push(line)
    else linesOf.set(line.orderId, [line])
  }
  const paymentOf = new Map(payments.map(payment => [payment.orderId, payment]))
  return rows.map(row => toCounterOrder(row, linesOf.get(row.id) ?? [], paymentOf.get(row.id)))
}

const toRate = (row: repo.RateRow): ExchangeRate => ({ khrPerUsd: row.perUsd, effectiveFrom: toIso(row.effectiveFrom), setBy: { name: row.setByName } })

/** The branch's business day at `now` (it starts at 4:00 in the branch's time zone, D99). */
async function businessDateOf(db: Db, tenantId: string, branchId: string, now: Date): Promise<string> {
  const branch = await findBranchClock(db, tenantId, branchId)
  if (!branch) throw orderNotFound()
  return businessDateAt(now, branch.timeZone)
}

/**
 * The branch's orders still in play, the riel rate, KHQR (and whether this server checks it with
 * Bakong, `automaticCheck`, D131), the server's clock, how many finished today, whether online
 * orders are paused (D199, D310), and whether the branch is open.
 */
export async function listCounterQueue(db: Db, actor: BranchActor, now = new Date(), automaticCheck?: boolean): Promise<CounterQueue> {
  const context = await repo.counterContext(db, actor.tenantId, actor.branchId, now)
  if (!context) throw orderNotFound()
  const today = businessDateAt(now, context.timeZone)
  const [{ rows, lines, payments, finishedToday }, pause, opening] = await Promise.all([
    repo.counterQueueRows(db, actor.tenantId, actor.branchId, today, now),
    getBranchPause(db, actor.tenantId, actor.branchId, now),
    getBranchOpening(db, actor.tenantId, { id: actor.branchId, timeZone: context.timeZone }, now),
  ])
  const khqr = context.khqr?.enabled
    ? { currencies: context.khqr.currencies.split(',') as KhqrCurrency[], automaticCheck: automaticCheck ?? context.hasBakongToken }
    : null
  return { orders: counterOrders(rows, lines, payments), khrRate: context.rate ? toRate(context.rate) : null, timeZone: context.timeZone, khqr, serverTime: now.toISOString(), finishedToday, pause, opening, branchLocked: actor.branchLocked ?? false }
}

/**
 * Today's orders that left the queue (step 10.2, D117): completed or cancelled, of the business day
 * they were placed in, the most recently finished first. Read only: the counter looks an order up
 * ("I paid, why was it cancelled?"), it doesn't change it. Older days are in the admin's Reports.
 */
export async function listFinishedToday(db: Db, actor: BranchActor, now = new Date(), cursor?: string): Promise<CounterFinishedOrders> {
  const businessDate = await businessDateOf(db, actor.tenantId, actor.branchId, now)
  const before = cursor ? { time: Number(cursor.split(':')[0]), id: cursor.slice(cursor.indexOf(':') + 1) } : undefined
  const { rows, lines, payments, hasMore } = await repo.finishedOrderRows(db, actor.tenantId, actor.branchId, businessDate, before)
  const last = rows.at(-1)
  const nextCursor = hasMore && last ? `${(last.completedAt ?? last.cancelledAt ?? last.placedAt).getTime()}:${last.id}` : null
  return { businessDate, orders: counterOrders(rows, lines, payments), nextCursor }
}

/**
 * One of the branch's orders with every step and who took it (step 10.2): the system (the expiry),
 * the customer, or a staff member (their name). The staff's own cancel note is
 * shown here, never to the customer (D106).
 */
export async function getCounterOrderHistory(db: Db, actor: BranchActor, orderId: string): Promise<CounterOrderHistory> {
  const { order: row, lines, payment, events, returnedBy } = await reportsRepo.orderDetailRows(db, actor.tenantId, orderId, { branchId: actor.branchId })
  if (!row) throw orderNotFound()
  const order = toCounterOrder(row, lines, payment)
  return {
    order,
    // A completed refund is already shown from the returned payment. Only map status changes.
    timeline: events.filter(event => event.fromStatus !== event.toStatus).map(event => ({
      at: toIso(event.at),
      toStatus: event.toStatus,
      by: event.actorId === null
        ? { kind: 'system' as const, name: null }
        : event.isCustomer
          ? { kind: 'customer' as const, name: shownName(row.customerName) || null }
          : { kind: 'staff' as const, name: event.actorName },
      reason: event.reason,
      note: event.note,
    })),
    returnedBy,
  }
}

/** One of the branch's orders, whatever its status. Another branch's is 404, like an unknown id. */
export async function getCounterOrder(db: Db, actor: BranchActor, orderId: string): Promise<CounterOrder> {
  const { order, lines, payment } = await reportsRepo.orderDetailRows(db, actor.tenantId, orderId, { branchId: actor.branchId })
  if (!order) throw orderNotFound()
  return toCounterOrder(order, lines, payment)
}

/**
 * Runs one counter command on one of the branch's orders (`runOrderCommand`: guarded by status
 * and version, one batch, idempotent), then reads it back as the counter sees it.
 */
async function runCommand(
  db: Db,
  actor: BranchActor,
  orderId: string,
  key: string,
  command: { operation: string, input: CounterCommandInput, request: object, now: Date },
  plan: (order: repo.OrderRow) => OrderStep | Promise<OrderStep>,
  changed?: OrderCommand['changed'],
): Promise<CounterOrder> {
  await runOrderCommand(db, {
    actor,
    orderId,
    key,
    operation: command.operation,
    version: command.input.version,
    request: { branchId: actor.branchId, ...command.request },
    now: command.now,
    owns: order => order.branchId === actor.branchId,
    changed: changed ?? (order => orderChanged(order.pickupNumber, order.status)),
  }, plan)
  return getCounterOrder(db, actor, orderId)
}

/** Refuses unless the order is in one of `allowed`. */
function requireStatus(order: repo.OrderRow, allowed: OrderStatus[]) {
  if (!allowed.includes(order.status)) throw orderChanged(order.pickupNumber, order.status)
}

/**
 * Records the payment (`payment: ['collect']`), which starts preparation. The amount is the order's
 * total; cash in riel uses the rate in force, which must be the one the screen showed. Refused
 * once the 30 minutes to pay are over.
 */
export async function payOrder(db: Db, actor: BranchActor, orderId: string, input: PayOrderInput, key: string, now?: Date): Promise<CounterOrder> {
  const clock = await paymentClock(db, now)
  now = clock.at
  return runCommand(db, actor, orderId, key, { operation: 'pay', input, request: input, now }, async (order) => {
    requireStatus(order, ['awaiting_payment'])
    // Staff never complete their own order's payment by hand (security.md → Identity). Bakong-confirmed
    // arrivals go through `recordCheckedKhqrPayment`, which the money itself verifies.
    if (order.customerId === actor.userId) throw ownOrderPayment()
    if (order.paymentDueAt.getTime() <= now.getTime()) throw paymentExpired()
    // A free drink can be the whole order (D348): the cashier confirms it as cash, and there is no QR for nothing.
    if (order.totalMinor === 0 && input.method === 'khqr') throw nothingToPay()
    const rateGuard = input.method === 'cash_khr' ? await repo.captureExchangeRateGuard(db, actor.tenantId, clock.now) : undefined
    const rate = input.method === 'cash_khr' ? await repo.currentRate(db, actor.tenantId, await clock.readNow()) : undefined
    if (input.method === 'cash_khr') {
      if (!rate) throw noExchangeRate()
      if (rate.perUsd !== input.khrPerUsd) throw exchangeRateChanged(rate.perUsd)
    }
    const amountKhr = rate ? toRiel(order.totalMinor, rate.perUsd) : null
    // A QR shown at the counter (10.15, D130) must be this order's.
    const charge = input.method === 'khqr' && input.chargeId ? await requireOrderCharge(db, actor, orderId, input.chargeId) : undefined
    return {
      to: 'preparing',
      guards: [...(rateGuard ? [rateGuard.guard] : []), repo.requirePaymentDeadline(db, actor.tenantId, orderId, clock.now)],
      statements: [repo.insertPaymentStatement(db, {
        tenantId: actor.tenantId,
        orderId,
        branchId: actor.branchId,
        method: input.method,
        amountMinor: order.totalMinor,
        amountKhr,
        khrPerUsd: rate?.perUsd ?? null,
        reference: input.method === 'khqr' ? input.reference : null,
        khqrChargeId: charge?.id ?? null,
        collectedBy: actor.userId,
        collectedAt: now,
      }), outboxStatement(db, actor.tenantId, ORDER_EVENTS.paid, { orderId }),
      // Paid with this QR: the server's own checks of it end (D266). Other QRs of the order keep
      // being checked: a second payment on one of them is the customer's money to give back.
      ...(charge ? [finishRecoveryStatement(db, actor.tenantId, charge.id, { state: 'done', checkedAt: now })] : [])],
      metadata: { method: input.method, amountMinor: order.totalMinor, amountKhr, ...(charge && { khqrChargeId: charge.id, khqrCurrency: charge.currency, khqrAmount: charge.amount }) },
    }
  }, async (order) => {
    if (order.status !== 'awaiting_payment' || order.version !== input.version) return orderChanged(order.pickupNumber, order.status)
    const at = await clock.readNow()
    if (order.paymentDueAt.getTime() <= at.getTime()) return paymentExpired()
    if (input.method === 'cash_khr') {
      const rate = await repo.currentRate(db, actor.tenantId, at)
      if (!rate) return noExchangeRate()
      if (rate.perUsd !== input.khrPerUsd) return exchangeRateChanged(rate.perUsd)
    }
    return orderChanged(order.pickupNumber, order.status)
  })
}

/**
 * Records a KHQR payment Bakong confirmed (step 10.15b, D131), as the cashier whose screen asked:
 * the same payment as `pay`, naming the QR and Bakong's reference, from the order's version now.
 * Not refused after the pay-by time: the money has arrived (if the expiry cancelled the order
 * first, this is refused and the caller says the money goes back). Keyed by the QR: asking again
 * records nothing new, and two cashiers asking at once record one payment (the version guard and
 * the payment's unique index).
 */
export async function recordCheckedKhqrPayment(db: Db, actor: BranchActor, order: repo.OrderRow, charge: { id: string, currency: string, amount: number }, reference: string | null, now = new Date()): Promise<CounterOrder> {
  return runCommand(db, actor, order.id, `khqr-check:${charge.id}`, { operation: 'pay', input: { version: order.version }, request: { method: 'khqr', chargeId: charge.id, checked: true }, now }, (current) => {
    requireStatus(current, ['awaiting_payment'])
    return {
      to: 'preparing',
      statements: [repo.insertPaymentStatement(db, {
        tenantId: actor.tenantId,
        orderId: current.id,
        branchId: actor.branchId,
        method: 'khqr',
        amountMinor: current.totalMinor,
        amountKhr: null,
        khrPerUsd: null,
        reference: reference?.slice(0, 64) ?? null,
        khqrChargeId: charge.id,
        collectedBy: actor.userId,
        collectedAt: now,
      }), outboxStatement(db, actor.tenantId, ORDER_EVENTS.paid, { orderId: current.id }), finishRecoveryStatement(db, actor.tenantId, charge.id, { state: 'done', checkedAt: now })],
      metadata: { method: 'khqr', amountMinor: current.totalMinor, amountKhr: null, khqrChargeId: charge.id, khqrCurrency: charge.currency, khqrAmount: charge.amount, checkedWithBakong: true },
    }
  })
}

/** Preparing → ready (`order: ['ready']`). */
export async function markOrderReady(db: Db, actor: BranchActor, orderId: string, input: CounterCommandInput, key: string, now = new Date()): Promise<CounterOrder> {
  return runCommand(db, actor, orderId, key, { operation: 'ready', input, request: input, now }, (order) => {
    requireStatus(order, ['preparing'])
    return { to: 'ready', statements: [outboxStatement(db, actor.tenantId, ORDER_EVENTS.ready, { orderId })] }
  })
}

/** Ready → completed, handed to the customer (`order: ['complete']`), who gets the order's stamps (D348). */
export async function completeOrder(db: Db, actor: BranchActor, orderId: string, input: CounterCommandInput, key: string, now = new Date()): Promise<CounterOrder> {
  return runCommand(db, actor, orderId, key, { operation: 'complete', input, request: input, now }, (order) => {
    requireStatus(order, ['ready'])
    return { to: 'completed', statements: orderCompleted(db, order, now) }
  })
}

/**
 * Cancels an order that isn't ready yet (`order: ['cancel']`), with a reason. A paid one (being
 * prepared) records how the money went back (owner, 2026-09-29, Q36); a ready or completed one
 * needs an admin refund.
 */
export async function cancelOrderAtCounter(db: Db, actor: BranchActor, orderId: string, input: CancelOrderInput, key: string, now = new Date()): Promise<CounterOrder> {
  return runCommand(db, actor, orderId, key, { operation: 'cancel', input, request: input, now }, (order) => {
    if (order.status === 'ready' || order.status === 'completed') throw orderNotCancellable()
    requireStatus(order, ['awaiting_payment', 'preparing'])
    const paid = order.status === 'preparing'
    if (paid !== Boolean(input.returnMethod)) throw returnMethodInvalid(paid)
    return {
      to: 'cancelled',
      reason: { reason: input.reason, note: input.note },
      statements: [
        ...(input.returnMethod
          ? [repo.returnPaymentStatement(db, actor.tenantId, orderId, { returnMethod: input.returnMethod, returnedBy: actor.userId, returnedAt: now }), requireOneChange(db)]
          : []),
        ...orderCancelled(db, order, now),
      ],
      metadata: { reason: input.reason, returnMethod: input.returnMethod },
    }
  })
}

// --- The riel rate (admin, `settings: ['manage']`) ---

const HISTORY = 20

export async function getExchangeRates(db: Db, tenantId: string, now = new Date()): Promise<ExchangeRates> {
  const [current, history] = await Promise.all([repo.currentRateAtVersion(db, tenantId, now), repo.rateHistory(db, tenantId, HISTORY)])
  return { version: current?.version ?? 0, current: current ? toRate(current) : null, history: history.map(toRate) }
}

/**
 * A new rate from now on, based on the one the page read (`version`): refused (409) when another was
 * set meanwhile, also one that lands during this save. The history keeps every earlier rate. Setting
 * the current rate again changes nothing, whatever it was based on: that is a retry's answer too.
 */
export async function setExchangeRate(db: Db, actor: Actor, input: SetExchangeRateInput, now = new Date()): Promise<ExchangeRates> {
  const current = await repo.currentRateAtVersion(db, actor.tenantId, now)
  if (current?.perUsd !== input.khrPerUsd) {
    if ((current?.version ?? 0) !== input.version) throw exchangeRateStale()
    await runBatch(db, [
      repo.requireRateVersion(db, actor.tenantId, input.version),
      repo.insertRateStatement(db, { tenantId: actor.tenantId, perUsd: input.khrPerUsd, effectiveFrom: now, setBy: actor.userId }),
      auditStatement(db, actor, { action: 'orders.exchange_rate.set', targetType: 'exchange_rate', metadata: { from: current?.perUsd ?? null, to: input.khrPerUsd } }),
    ], exchangeRateStale)
  }
  return getExchangeRates(db, actor.tenantId, now)
}
