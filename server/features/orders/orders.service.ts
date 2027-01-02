import type { OrderSource } from '#shared/contracts/marketing'
import type { CancelledBy, CancelMyOrderInput, CancelReason, OrderCancellation, CustomerOrders, CreateCounterOrderInput, CustomerOrdersQuery, Order, OrderSummary, PlaceOrderInput } from '#shared/contracts/orders'
import type { PublicMenuCategory } from '#shared/contracts/public-menu'
import { UNNAMED_GUEST } from '#shared/contracts/order-values'
import { totalPages } from '#shared/contracts/common'
import { MAX_UNPAID_ORDERS, MAX_WAITING_UNCONFIRMED_ORDERS, PAYMENT_WINDOW_MINUTES } from '#shared/contracts/orders'
import { ORDER_EVENTS } from './orders.events'
import type { Db, Statement } from '#server/utils/batch'
import { requireCount } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import { captureCheckoutBranchGuard } from '#server/features/branches'
import { checkoutBuyerGuard, guestNameStatement, requireCheckoutEligibility, walkInAccount } from '#server/features/identity'
import type { Actor, BranchActor } from '#server/features/identity'
import { captureCheckoutMenuGuard } from '#server/features/menu'
import { auditStatement, countDailyUsageStatements, dailyLimitReached, outboxStatement, withIdempotency } from '#server/features/platform'
import { requirePlanVersion } from '#server/features/plans'
import { freeDrinkGone, hasFreeDrink, reserveStatements } from '#server/features/stamps'
import { runOrderCommand } from './commands'
import { cannotCancelNow, dailyCancelsReached, dailyOrdersReached, emailNotConfirmed, guestOrdersFull, orderNotFound, orderNotOrderable, tooManyUnpaidOrders } from './orders.errors'
import * as repo from './orders.repository'
import { orderDetailRows } from './reports.repository'
import { CheckoutChanged, validateCheckout } from './checkout.service'
import type { CheckoutRequest } from './checkout.service'
import { checkoutCafeGuard, checkoutClock } from './checkout.repository'
import { businessDateAt } from './reports.rules'
import { toOrderLine } from './order-lines'
import { orderCancelled } from './order-stamps'

/**
 * Placing and reading orders (docs/server/data-model.md → Orders, step 6.2, D99). The lines are
 * priced again from the menu as it is now (the quote's rules, D98); the page's total must match,
 * so nothing is charged unseen. Placing is idempotent per `Idempotency-Key`: a retry, however many,
 * gives the same order. Payment happens at the counter (6.3, 6.4); unpaid orders expire (6.6).
 */

const MINUTE = 60_000
/** How often an order is tried while the minute, the menu, the branch or the plan keeps changing under it. */
const PLACE_TRIES = 3

/** What a try that couldn't be saved leaves for the next one. */
interface NextTry {
  triesLeft: number
  /** The first try's unit prices: a later one never saves others, also for a caller that didn't send any. */
  unitPrices?: number[]
}

/** The branch's business day at an instant: the local date, the day starting at 4:00 (Q39). */
export { businessDateAt }

/** Each item's category on the menu (its sub-category when it has one), kept on the line as sold (D110). */
function categoriesOfItems(categories: PublicMenuCategory[]): Map<string, { id: string, name: string }> {
  const byItem = new Map<string, { id: string, name: string }>()
  for (const category of categories) {
    for (const item of category.items) byItem.set(item.id, { id: category.id, name: category.name })
    for (const [id, found] of categoriesOfItems(category.categories)) byItem.set(id, found)
  }
  return byItem
}

/** What a try's batch needs to know about whose order it is, and the statements only that kind has. */
interface Buyer {
  customerId: repo.NewOrder['customerId']
  guestName: repo.NewOrder['guestName']
  placedBy: string | null
  /** Before the order is inserted. */
  before: Statement[]
  /** After it: the free drink it uses, the limits that count it, its audit entry. */
  after: Statement[]
}

/** What differs between an order its customer places and one made at the counter (D340). Everything else is `place`. */
interface Placement {
  operation: string
  /** The caller's validated request, for the idempotency fingerprint. */
  input: object
  checkout: CheckoutRequest
  /** The order's note for the cafe (D345). */
  note: string | null
  source: OrderSource | null
  /** Called for each try, which has its own order id and time. Refuses what only this kind of order needs. */
  buyer: (order: { id: string, at: Date }) => Buyer
  /** The refusals beyond the checkout's, when a batch was stopped: it only reads. */
  requireStillAllowed: (at: Date) => Promise<void>
}

/**
 * Places an order: the one path for customers and the counter. Refuses, in this order: a closed branch
 * (online also a paused one or last orders passed); a line that can't be ordered; a total other than
 * the one shown; a table that doesn't work; then what the `placement` adds. Returns the new order's id:
 * its pickup number is computed in the insert, so the order is read back.
 *
 * When the cafe's plan could lock the branch or decided about a promotion (D328), the batch requires the
 * version of the plan read here: a smaller plan saved meanwhile lets no order through, and none at the
 * old plan's price.
 *
 * A guard also stops the batch for a change that leaves this order as it was: the minute turned, or
 * something else on the menu was edited. Fresh reads then look for a refusal; when there is none, the
 * order is placed again from the start, at most `PLACE_TRIES` times (D335). `now` is a test's clock.
 */
async function place(db: Db, actor: Actor, placement: Placement, idempotencyKey: string, now?: Date, next: NextTry = { triesLeft: PLACE_TRIES }): Promise<{ orderId: string, replayed: boolean }> {
  const { input, checkout } = placement
  const scope = { tenantId: actor.tenantId, actorId: actor.userId, operation: placement.operation, key: idempotencyKey }
  let { unitPrices } = next
  let clock: Awaited<ReturnType<typeof checkoutClock>> | undefined
  const work = async () => {
    const orderId = newId()
    clock = await checkoutClock(db, now)
    const at = clock.at
    const { before, after, ...buyer } = placement.buyer({ id: orderId, at })
    // Capture before ANY validation reads, including branch, catalog and dynamic state.
    const { guard: menuGuard } = await captureCheckoutMenuGuard(db, actor.tenantId, checkout.branchId, checkout.lines.map(line => line.itemId))
    const { guard: branchGuard } = await captureCheckoutBranchGuard(db, actor.tenantId, checkout.branchId)
    const { menu, plan, quote, table, stamps, cardGuard } = await validateCheckout(db, actor.tenantId, checkout, at)
    const prices = quote.lines.map(line => line.unitPriceMinor!)
    if (unitPrices?.some((price, index) => price !== prices[index])) throw orderNotOrderable()
    unitPrices = prices

    const order: repo.NewOrder = {
      id: orderId,
      tenantId: actor.tenantId,
      branchId: menu.branch.id,
      ...buyer,
      businessDate: businessDateAt(at, menu.branch.timezone),
      orderType: table ? 'dine_in' : 'pickup',
      tableId: table?.id ?? null,
      tableLabel: table?.label ?? null,
      note: placement.note,
      subtotalMinor: quote.subtotalMinor,
      freeDrinkMinor: quote.freeDrink?.amountMinor ?? null,
      totalMinor: quote.totalMinor,
      stamps,
      placedAt: at,
      paymentDueAt: new Date(at.getTime() + PAYMENT_WINDOW_MINUTES * MINUTE),
      source: placement.source,
    }
    const categories = categoriesOfItems(menu.categories)
    const lines = quote.lines.map((line, position): repo.NewOrderLine => ({
      position,
      itemId: line.itemId,
      variationId: line.variationId,
      itemName: line.name!,
      categoryId: categories.get(line.itemId)?.id ?? null,
      categoryName: categories.get(line.itemId)?.name ?? null,
      detail: line.detail,
      modifiers: line.modifiers,
      unitPriceMinor: line.unitPriceMinor!,
      quantity: line.quantity,
      totalMinor: line.totalMinor!,
      note: line.note,
      // The promotion as it was (M1, D163): its results, and the receipt's "was" price.
      regularUnitPriceMinor: line.regularUnitPriceMinor,
      promotionId: line.promotion?.id ?? null,
      promotionName: line.promotion?.name ?? null,
      promotionLabel: line.promotion?.label ?? null,
    }))
    return {
      statements: [
        checkoutCafeGuard(db, actor.tenantId), checkoutBuyerGuard(db, actor.userId), menuGuard, branchGuard,
        ...(plan ? [requirePlanVersion(db, actor.tenantId, plan.version)] : []),
        ...(cardGuard ? [cardGuard] : []),
        ...before,
        repo.insertOrderStatement(db, order),
        ...repo.insertLinesStatements(db, actor.tenantId, orderId, lines),
        repo.eventStatement(db, { tenantId: actor.tenantId, orderId, toVersion: 1, actorId: actor.userId, fromStatus: null, toStatus: 'awaiting_payment', at }),
        ...after,
        // A neutral event for whoever listens (the Telegram alerts, D113): orders don't know them.
        outboxStatement(db, actor.tenantId, ORDER_EVENTS.placed, { orderId }),
        clock.guard,
      ],
      response: { orderId },
    }
  }
  try {
    const placed = await withIdempotency(db, scope, input, work, { onStale: () => new CheckoutChanged(), now })
    return { orderId: placed.response.orderId, replayed: placed.replayed }
  }
  catch (error) {
    if (!(error instanceof CheckoutChanged)) throw error
  }

  // The failed batch left nothing. Fresh reads, on the database's clock, look for the refusal that applies now.
  const at = await clock!.readNow()
  const triesLeft = next.triesLeft - 1
  try {
    await requireCheckoutEligibility(db, actor)
    await validateCheckout(db, actor.tenantId, checkout, at)
    await placement.requireStillAllowed(at)
    if (!triesLeft) throw orderNotOrderable()
  }
  catch (refusal) {
    // The same request, sent twice, may have placed the order meanwhile: then that order is the answer.
    const placed = await withIdempotency(db, scope, input, work, { replayOnly: () => refusal as Error })
    return { orderId: placed.response.orderId, replayed: true }
  }
  return place(db, actor, placement, idempotencyKey, now && at, { triesLeft, unitPrices })
}

/**
 * Places the order for a signed-in, verified customer (`requireCustomer`). Beyond `place`, it refuses
 * more orders than the day allows (D325), a third unpaid order, and one more unpaid order of someone
 * without a confirmed email than the branch takes (D327, D333). They are guards in the batch, so two
 * orders placed at once can't both pass.
 */
export async function placeOrder(db: Db, actor: Actor, input: PlaceOrderInput, idempotencyKey: string, now?: Date): Promise<{ orderId: string, replayed: boolean }> {
  const { tenantId } = actor
  const useFreeDrink = input.useFreeDrink ?? false
  // A guest has no card: only an account collects (D346).
  if (useFreeDrink && actor.guest) throw freeDrinkGone()
  function buyer({ id, at }: { id: string, at: Date }): Buyer {
    // Only a page opened before D345 sends a guest's name (D338); an account has its own.
    const given = actor.guest ? input.guestName?.trim() : undefined
    // A guest's order always carries a name of its own, never null: the waiting limit counts guests by
    // it (D327, D333), and it must not change when a later order renames the guest.
    // Adding a guest's orders to an account at the same moment: this one follows them, whichever commits first.
    const owner = actor.guest ? repo.guestBuyer(db, actor.userId, given || UNNAMED_GUEST) : { customerId: actor.userId, guestName: null }
    return {
      ...owner,
      placedBy: null,
      before: actor.guest
        ? [
            checkoutBuyerGuard(db, owner.customerId),
            // Prefill the guest's next checkout, only with a name they gave. The order keeps its own.
            ...(given ? [guestNameStatement(db, actor.userId, given, at)] : []),
          ]
        : [],
      after: [
        ...(useFreeDrink ? reserveStatements(db, { tenantId, orderId: id, at }, actor.userId) : []),
        repo.requireUnpaidAtMost(db, tenantId, owner.customerId, at, MAX_UNPAID_ORDERS),
        // A buyer with a confirmed email is never held up by other people's orders (D327, D333).
        repo.requireWaitingForBuyerAtMost(db, tenantId, input.branchId, owner.customerId, at, MAX_WAITING_UNCONFIRMED_ORDERS),
        ...countDailyUsageStatements(db, { tenantId, customerId: owner.customerId, kind: 'orders', at }),
      ],
    }
  }
  async function requireStillAllowed(at: Date) {
    if (useFreeDrink && !await hasFreeDrink(db, tenantId, actor.userId)) throw freeDrinkGone()
    const customerId = actor.guest ? repo.guestBuyer(db, actor.userId, '').customerId : actor.userId
    if (await dailyLimitReached(db, { tenantId, customerId, kind: 'orders', at })) throw dailyOrdersReached()
    if (await repo.countUnpaid(db, tenantId, customerId, at) >= MAX_UNPAID_ORDERS) throw tooManyUnpaidOrders()
    if (await repo.countWaitingForBuyer(db, tenantId, input.branchId, customerId, at) >= MAX_WAITING_UNCONFIRMED_ORDERS) throw actor.guest ? guestOrdersFull() : emailNotConfirmed()
  }
  const { branchId, tableToken, lines, expectedTotalMinor, expectedUnitPricesMinor } = input
  return place(db, actor, {
    operation: 'orders.place',
    input,
    checkout: { channel: 'online', branchId, tableToken, useFreeDrink, lines, expectedTotalMinor, expectedUnitPricesMinor },
    note: input.note ?? null,
    source: input.source ?? null,
    buyer,
    requireStillAllowed,
  }, idempotencyKey, now)
}

/**
 * Staff make an order for a customer at the counter (`order: ['create']` at the branch, D340). Its
 * customer is the cafe's walk-in account and `placed_by` the staff member, so it's in nobody's own
 * orders, and the same person may take its payment. The customer limits (unpaid, daily, waiting guests)
 * neither apply nor count it.
 */
export async function placeCounterOrder(db: Db, actor: BranchActor, input: CreateCounterOrderInput, idempotencyKey: string, now?: Date): Promise<{ orderId: string, replayed: boolean }> {
  const { tenantId, branchId } = actor
  function buyer({ id }: { id: string }): Buyer {
    const walkIn = walkInAccount(db, tenantId)
    return {
      customerId: walkIn.id,
      guestName: input.customerName,
      placedBy: actor.userId,
      before: [walkIn.statement],
      after: [auditStatement(db, actor, { action: 'orders.order.create', targetType: 'order', targetId: id, branchId, metadata: { to: 'awaiting_payment' } })],
    }
  }
  const { tableId, lines, expectedTotalMinor, expectedUnitPricesMinor } = input
  return place(db, actor, {
    operation: 'orders.create',
    input: { branchId, ...input },
    checkout: { channel: 'counter', branchId, tableId, lines, expectedTotalMinor, expectedUnitPricesMinor },
    note: input.note ?? null,
    source: null,
    buyer,
    requireStillAllowed: async () => {},
  }, idempotencyKey, now)
}

/**
 * Who cancelled, as the customer is told: the system (no actor), themselves, or the cafe (any
 * staff), with the cafe's reason. A staff member cancelling their own order counts as the customer.
 */
function cancellation(event: { actorId: string | null, isCustomer: boolean, reason: CancelReason | null }): OrderCancellation {
  const by: CancelledBy = event.actorId === null ? 'system' : event.isCustomer ? 'customer' : 'cafe'
  return { by, reason: by === 'cafe' ? event.reason : null }
}

/**
 * An order as its customer sees it, with what tracking needs (step 6.5, D106): the times of each
 * step, the payment, and who cancelled it and why. Someone else's is 404, like an unknown id.
 */
export async function getOrder(db: Db, actor: Actor, id: string): Promise<Order> {
  const { order: row, lines, payment, events } = await orderDetailRows(db, actor.tenantId, id, { customerId: actor.userId })
  if (!row) throw orderNotFound()
  const cancel = row.status === 'cancelled' ? events.findLast(event => event.toStatus === 'cancelled') : undefined
  return {
    id: row.id,
    version: row.version,
    branch: { id: row.branchId, name: row.branchName },
    pickupNumber: row.pickupNumber,
    businessDate: row.businessDate,
    status: row.status,
    orderType: row.orderType,
    table: row.tableLabel ? { label: row.tableLabel } : null,
    note: row.note,
    lines: lines.map(toOrderLine),
    subtotalMinor: row.subtotalMinor,
    freeDrinkMinor: row.freeDrinkMinor,
    totalMinor: row.totalMinor,
    currency: 'USD',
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
          collectedAt: toIso(payment.collectedAt),
          returnMethod: payment.returnMethod,
          returnedAt: payment.returnedAt ? toIso(payment.returnedAt) : null,
        }
      : null,
    cancellation: cancel ? cancellation(cancel) : null,
  }
}

/** Orders still in play shown at once: more than a customer can have in practice (two unpaid). */
const IN_PROGRESS_LIMIT = 50

/**
 * The signed-in customer's orders (step 6.5, D106): everything still in play, and a page of the
 * finished ones, both newest first.
 */
export async function listMyOrders(db: Db, actor: Actor, query: CustomerOrdersQuery): Promise<CustomerOrders> {
  const { inProgress, past, items } = await repo.customerOrderRows(db, actor.tenantId, actor.userId, IN_PROGRESS_LIMIT, query)
  const summary = (row: repo.OrderRow): OrderSummary => ({
    id: row.id,
    branch: { id: row.branchId, name: row.branchName },
    pickupNumber: row.pickupNumber,
    businessDate: row.businessDate,
    status: row.status,
    orderType: row.orderType,
    table: row.tableLabel ? { label: row.tableLabel } : null,
    itemCount: items.get(row.id)?.count ?? 0,
    itemNames: items.get(row.id)?.names ?? [],
    totalMinor: row.totalMinor,
    placedAt: toIso(row.placedAt),
    paymentDueAt: toIso(row.paymentDueAt),
  })
  return {
    inProgress: inProgress.map(summary),
    past: { items: past.rows.map(summary), page: query.page, pageSize: query.pageSize, total: past.total, totalPages: totalPages(past.total, query.pageSize) },
  }
}

/**
 * The customer cancels their own order while it's unpaid (D45, step 6.5, D106): guarded by status
 * and version like the counter's commands, so a payment recorded at the same moment wins (the
 * customer is told to ask at the counter), and idempotent per `Idempotency-Key`. The event
 * records the customer as the actor and "changed their mind" as the reason. The day's limit (D325)
 * is a guard in the same batch; the counter's own cancellations don't come through here.
 */
export async function cancelMyOrder(db: Db, actor: Actor, orderId: string, input: CancelMyOrderInput, key: string, now = new Date()): Promise<Order> {
  // A guest whose orders join an account at this moment: the count follows them (as `placeOrder`).
  const customerId = actor.guest ? repo.guestBuyer(db, actor.userId, '').customerId : actor.userId
  await runOrderCommand(db, {
    actor,
    orderId,
    key,
    operation: 'customer_cancel',
    version: input.version,
    request: { ...input },
    now,
    owns: order => order.customerId === actor.userId,
    // Still unpaid at the version sent: the order didn't stop the batch, so the day's limit did.
    changed: order => order.status === 'awaiting_payment' && order.version === input.version
      ? dailyCancelsReached()
      : cannotCancelNow(order.pickupNumber, order.status),
  }, (order) => {
    if (order.status !== 'awaiting_payment') throw cannotCancelNow(order.pickupNumber, order.status)
    return {
      to: 'cancelled',
      reason: { reason: 'customer_changed_mind', note: null },
      metadata: { by: 'customer' },
      statements: [
        ...orderCancelled(db, order, now),
        ...countDailyUsageStatements(db, { tenantId: actor.tenantId, customerId, kind: 'order_cancels', at: now }),
      ],
    }
  })
  return getOrder(db, actor, orderId)
}

/**
 * The platform console's usage numbers (D142): per cafe, orders placed in the last 30 days and when
 * the last one was. Cafes without orders are absent from the map.
 */
export async function orderActivity(db: Db, tenantIds: string[], now = new Date()): Promise<Map<string, { recent: number, lastPlacedAt: Date | null }>> {
  const since = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
  const rows = await repo.orderActivity(db, tenantIds, since)
  return new Map(rows.map(({ tenantId, ...activity }) => [tenantId, activity]))
}

/** Per cafe, how many orders were paid since `since`, refunded ones too (the console's plan card, D328). */
export async function paidOrderCounts(db: Db, tenantIds: string[], since: Date): Promise<Map<string, number>> {
  if (!tenantIds.length) return new Map()
  return new Map((await repo.paidOrderCountsQuery(db, tenantIds, since)).map(row => [row.tenantId, row.total]))
}

/** Of these cafes, the ones with an order placed in the last `days` days (the console's Overview, D191): counts, never the orders. */
export async function tenantsOrderingRecently(db: Db, tenantIds: string[], days: number, now = new Date()): Promise<Set<string>> {
  return new Set(await repo.tenantsWithOrdersSince(db, tenantIds, new Date(now.getTime() - days * 24 * 60 * 60 * 1000)))
}

/**
 * The cafes, by name, where the customer has an order in progress: deleting an account waits for
 * them (D237), at a paused cafe too (D323).
 */
export function cafesWithOrderInProgress(db: Db, customerId: string): Promise<string[]> {
  return repo.cafesWithOrderInProgress(db, customerId)
}

/** A guard statement for that batch: aborts it if an order in progress appeared meanwhile. */
export function requireNoOrderInProgress(db: Db, customerId: string): Statement {
  return requireCount(db, repo.inProgressOrdersOf(db, customerId), 0)
}

/** Of these customers, the ones who placed an order since `since`, in any cafe (the idle-guest cleanup, D236). */
export async function customersOrderingSince(db: Db, customerIds: readonly string[], since: Date): Promise<Set<string>> {
  return new Set(await repo.customersWithOrdersSince(db, customerIds, since))
}
