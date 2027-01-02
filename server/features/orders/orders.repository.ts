import { and, asc, count, desc, eq, exists, gt, gte, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm'
import type { AnyColumn, SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { OrderSource } from '#shared/contracts/marketing'
import type { CancelReason, KhqrCurrency, OrderStatus, OrderType, PaymentMethod, QuotedModifier, ReturnMethod } from '#shared/contracts/orders'
import { IN_PROGRESS_STATUSES } from '#shared/contracts/orders'
import { branches, organization, user } from '#server/db/tables'
import type { Db, Statement } from '#server/utils/batch'
import { insertAll, readInChunks, requireAtMost, requireCount } from '#server/utils/batch'
import type { PageQuery } from '#server/utils/query'
import { registeredAccount } from '#server/features/identity'
import { accountLinkedTo } from '#server/features/platform'
import { byId, captureSnapshotGuard, firstRow, inTenant, readPage } from '#server/utils/query'
import { bakongTokens, counterPayments, exchangeRates, khqrCharges, khqrSettings, orderEvents, orderLines, orders } from './orders.schema'

/**
 * Whether an order line of the cafe sold this menu item, correlated to the outer query's item
 * columns. Lines name items without a foreign key (they keep what was sold), so a permanent delete
 * must ask (D200). Uses `order_lines_item_idx`.
 */
export function itemOnAnOrder(db: Db, item: { tenantId: AnyColumn, id: AnyColumn }): SQL {
  return exists(db.select({ one: sql`1` }).from(orderLines).where(and(eq(orderLines.tenantId, item.tenantId), eq(orderLines.itemId, item.id))))
}

/**
 * Whether an order line of the cafe was sold under this menu category, correlated to the outer
 * query's category columns (D200). Lines keep the category as sold, without a foreign key. Uses
 * `order_lines_category_idx`.
 */
export function categoryOnAnOrder(db: Db, category: { tenantId: AnyColumn, id: AnyColumn }): SQL {
  return exists(db.select({ one: sql`1` }).from(orderLines).where(and(eq(orderLines.tenantId, category.tenantId), eq(orderLines.categoryId, category.id))))
}

/**
 * Whether an order of the cafe was placed at this dining table, correlated to the outer query's
 * table columns (D200). Orders keep the table's id and label, without a foreign key. Uses
 * `orders_table_idx`.
 */
export function tableOnAnOrder(db: Db, table: { tenantId: AnyColumn, id: AnyColumn }): SQL {
  return exists(db.select({ one: sql`1` }).from(orders).where(and(eq(orders.tenantId, table.tenantId), eq(orders.tableId, table.id))))
}

/** Whether an order (any status) was placed at this branch of the cafe (D315). Uses `orders_branch_date_idx`. */
export function branchOnAnOrder(db: Db, tenantId: string, branchId: string): SQL {
  return exists(db.select({ one: sql`1` }).from(orders).where(inTenant(orders, tenantId, eq(orders.branchId, branchId))))
}

export interface NewOrder {
  id: string
  tenantId: string
  branchId: string
  customerId: string | SQL<string>
  guestName?: string | SQL<string | null> | null
  /** The staff member who made it at the counter (D340). */
  placedBy: string | null
  businessDate: string
  orderType: OrderType
  tableId: string | null
  tableLabel: string | null
  note: string | null
  subtotalMinor: number
  /** What a free drink took off (D346). */
  freeDrinkMinor: number | null
  totalMinor: number
  /** What its customer gets when it's completed (D346). */
  stamps: number | null
  placedAt: Date
  paymentDueAt: Date
  source: OrderSource | null
}

export interface NewOrderLine {
  position: number
  itemId: string
  variationId: string
  itemName: string
  categoryId: string | null
  categoryName: string | null
  detail: string
  modifiers: QuotedModifier[]
  unitPriceMinor: number
  quantity: number
  totalMinor: number
  note: string | null
  regularUnitPriceMinor: number | null
  promotionId: string | null
  promotionName: string | null
  promotionLabel: string | null
}

/** An order line as stored. */
export type OrderLineRow = typeof orderLines.$inferSelect

/**
 * The order, with the next pickup number of its branch and business day computed **in the same
 * statement** (SQLite runs one write at a time, so two orders can't read the same maximum); the
 * unique index on the number is the final guard.
 */
export function insertOrderStatement(db: Db, order: NewOrder): Statement {
  const next = sql<number>`(select coalesce(max(${orders.pickupNumber}), 0) + 1 from ${orders} where ${inTenant(orders, order.tenantId, eq(orders.branchId, order.branchId), eq(orders.businessDate, order.businessDate))})`
  return db.insert(orders).values({ ...order, pickupNumber: next, status: 'awaiting_payment' })
}

/**
 * Across cafes: who a guest's new order belongs to, resolved by the statement that uses it: the
 * account their orders joined, if they did (D156), which has its own name; else the guest, under
 * the name given.
 */
export function guestBuyer(db: Db, guestId: string, guestName: string) {
  const account = accountLinkedTo(db, guestId)
  return {
    customerId: sql<string>`coalesce(${account}, ${guestId})`,
    guestName: sql<string | null>`case when ${account} is null then ${guestName} end`,
  }
}

/** The lines, in pieces small enough for D1's parameter limit (30 lines at most anyway). */
export function insertLinesStatements(db: Db, tenantId: string, orderId: string, lines: NewOrderLine[]): Statement[] {
  return insertAll(db, orderLines, lines.map(line => ({ ...line, tenantId, orderId })))
}

const dueUnpaid = (tenantId: string, customerId: string | SQL, now: Date) =>
  inTenant(orders, tenantId, eq(orders.customerId, customerId), eq(orders.status, 'awaiting_payment'), gt(orders.paymentDueAt, now))

/**
 * A guard for the batch: the customer has at most `max` unpaid orders still due, counting the one
 * this batch inserts (put it after the insert). Concurrent placements can't both slip under it.
 * Uses `orders_tenant_customer_status_due_idx`, including the strict payment deadline range (D265).
 */
export function requireUnpaidAtMost(db: Db, tenantId: string, customerId: string | SQL, now: Date, max: number): Statement {
  return requireAtMost(db, db.$count(orders, dueUnpaid(tenantId, customerId, now)), max)
}

/**
 * Unpaid orders still due at one branch whose buyer has no confirmed email (D327, D333): a guest's,
 * which carry the guest's name until they join an account (`guestBuyer`), and an unconfirmed account's.
 * Never one staff made at the counter (D340).
 * Read from the branch's orders in play (`orders_active_queue_idx`): the fixed literals match that
 * index's condition, and each `+` keeps SQLite off an index over the cafe's or every cafe's orders.
 * Only an order without a guest's name looks its account up, by its id.
 */
const waitingUnconfirmed = (db: Db, tenantId: string, branchId: string, now: Date) => inTenant(
  orders,
  tenantId,
  eq(orders.branchId, branchId),
  sql`${orders.status} in ('awaiting_payment', 'preparing', 'ready')`,
  sql`+${orders.status} = 'awaiting_payment'`,
  sql`+${orders.paymentDueAt} > ${sql.param(now, orders.paymentDueAt)}`,
  isNull(orders.placedBy),
  or(
    isNotNull(orders.guestName),
    exists(db.select({ one: sql`1` }).from(user).where(and(eq(user.id, orders.customerId), eq(user.emailVerified, false)))),
  ),
)

/** What the limit counts for this buyer: 0 with a confirmed email, without looking at anyone's orders. */
function waitingForBuyer(db: Db, tenantId: string, branchId: string, customerId: string | SQL, now: Date): SQL<number> {
  const confirmed = exists(db.select({ one: sql`1` }).from(user).where(and(eq(user.id, customerId), registeredAccount, eq(user.emailVerified, true))))
  return sql<number>`case when ${confirmed} then 0 else ${db.$count(orders, waitingUnconfirmed(db, tenantId, branchId, now))} end`
}

/** How many the limit counts before this buyer's next order. */
export async function countWaitingForBuyer(db: Db, tenantId: string, branchId: string, customerId: string | SQL, now: Date): Promise<number> {
  const [row] = await db.select({ waiting: waitingForBuyer(db, tenantId, branchId, customerId, now) }).from(sql`(select 1)`)
  return row!.waiting
}

/** A guard for an order's batch, after the insert: at most `max` of them wait at the branch, this one included. */
export function requireWaitingForBuyerAtMost(db: Db, tenantId: string, branchId: string, customerId: string | SQL, now: Date, max: number): Statement {
  return requireAtMost(db, waitingForBuyer(db, tenantId, branchId, customerId, now), max)
}

export interface OrderRow {
  id: string
  tenantId: string
  branchId: string
  branchName: string
  branchTimeZone: string
  customerId: string
  /** As saved, so "Guest" or "Customer" for an order without one: show `shownName` of it (D345). */
  customerName: string
  /** The staff member who made it at the counter (D340); `null` for a customer's own. */
  placedBy: string | null
  pickupNumber: number
  businessDate: string
  status: OrderStatus
  orderType: OrderType
  tableLabel: string | null
  note: string | null
  subtotalMinor: number
  freeDrinkMinor: number | null
  totalMinor: number
  stamps: number | null
  placedAt: Date
  paymentDueAt: Date
  paidAt: Date | null
  readyAt: Date | null
  completedAt: Date | null
  cancelledAt: Date | null
  version: number
}

const orderColumns = {
  id: orders.id,
  tenantId: orders.tenantId,
  branchId: orders.branchId,
  // D1 batch results are objects: repeated SQL names would collapse fields before Drizzle maps them.
  branchName: sql<string>`${branches.name}`.as('branch_name'),
  branchTimeZone: branches.timezone,
  customerId: orders.customerId,
  customerName: sql<string>`coalesce(${orders.guestName}, ${user.name})`.as('customer_name'),
  placedBy: orders.placedBy,
  pickupNumber: orders.pickupNumber,
  businessDate: orders.businessDate,
  status: orders.status,
  orderType: orders.orderType,
  tableLabel: orders.tableLabel,
  note: sql<string | null>`${orders.note}`.as('order_note'),
  subtotalMinor: orders.subtotalMinor,
  freeDrinkMinor: orders.freeDrinkMinor,
  totalMinor: orders.totalMinor,
  stamps: orders.stamps,
  placedAt: orders.placedAt,
  paymentDueAt: orders.paymentDueAt,
  paidAt: orders.paidAt,
  readyAt: orders.readyAt,
  completedAt: orders.completedAt,
  cancelledAt: orders.cancelledAt,
  version: orders.version,
}

/**
 * Orders with their branch's and customer's names: the branch by the composite key, inside the cafe.
 * The orders are always found first, by the query's own condition, and the names looked up for each:
 * `+` keeps SQLite from starting at every account or branch, which wider rows made it prefer (D345).
 */
const selectOrders = (db: Db) => db.select(orderColumns).from(orders)
  .innerJoin(branches, and(eq(branches.tenantId, orders.tenantId), eq(branches.id, sql`+${orders.branchId}`)))
  .innerJoin(user, eq(user.id, sql`+${orders.customerId}`))

/** The tenant's order; another tenant's is `undefined`, like an unknown id. */
export function findOrder(db: Db, tenantId: string, id: string): Promise<OrderRow | undefined> {
  return firstRow(selectOrders(db).where(byId(orders, tenantId, id)))
}

/** Across cafes: the account's orders and saved table labels for erasing generated alert names. */
export function ordersForAlertErasure(db: Db, customerId: string) {
  return db.select({ id: orders.id, tenantId: orders.tenantId, orderType: orders.orderType, tableLabel: orders.tableLabel })
    .from(orders).where(eq(orders.customerId, customerId)).as('alert_orders')
}

/** Across cafes: who placed the orders that are this customer's now, as a subquery for its deletion's batch. */
export function placersOf(db: Db, customerId: string) {
  return db.select({ id: orderEvents.actorId }).from(orderEvents)
    .innerJoin(orders, and(eq(orders.tenantId, orderEvents.tenantId), eq(orders.id, orderEvents.orderId)))
    .where(and(eq(orders.customerId, customerId), isNull(orderEvents.fromStatus), isNotNull(orderEvents.actorId)))
}

/** Recheck the order's current owner when an alert is written, in case erasure won the race. */
export function orderOwnerAnonymized(db: Db, tenantId: string, orderId: string): SQL {
  return exists(db.select({ id: orders.id }).from(orders)
    .innerJoin(user, eq(user.id, orders.customerId))
    .where(and(byId(orders, tenantId, orderId), isNotNull(user.anonymizedAt))))
}

/**
 * The branch's orders still in play, oldest first: waiting for payment and not past their time
 * (an expired one is the expiry task's, 6.6), preparing, ready.
 */
export const activeOrdersWhere = (tenantId: string, branchId: string, now: Date) => inTenant(
  orders,
  tenantId,
  eq(orders.branchId, branchId),
  // Fixed literals let SQLite prove this predicate matches the partial queue index.
  sql`${orders.status} in ('awaiting_payment', 'preparing', 'ready')`,
  or(ne(orders.status, 'awaiting_payment'), gt(orders.paymentDueAt, now)),
)

/**
 * Completed or cancelled: the condition of `orders_finished_day_idx` and `orders_finished_customer_idx`,
 * written out as above so SQLite uses them with or without statistics (D322).
 */
const finished = sql`${orders.status} in ('completed', 'cancelled')`

export interface CounterQueueRows {
  rows: OrderRow[]
  lines: OrderLineRow[]
  payments: PaymentRow[]
  finishedToday: number
}

/** One fresh snapshot of the queue and its details/count, without building an unbounded ID list. Uses `orders_active_queue_idx` for all three active reads. */
export async function counterQueueRows(db: Db, tenantId: string, branchId: string, businessDate: string, now: Date): Promise<CounterQueueRows> {
  const activeIds = db.select({ id: orders.id }).from(orders).where(activeOrdersWhere(tenantId, branchId, now))
  const [rows, lines, payments, [counted]] = await db.batch([
    selectOrders(db).where(activeOrdersWhere(tenantId, branchId, now)).orderBy(asc(orders.placedAt), asc(orders.id)),
    db.select().from(orderLines).where(inTenant(orderLines, tenantId, inArray(orderLines.orderId, activeIds)))
      .orderBy(asc(orderLines.orderId), asc(orderLines.position)),
    selectPayments(db).where(inTenant(counterPayments, tenantId, inArray(counterPayments.orderId, activeIds))),
    db.select({ n: count() }).from(orders)
      .where(inTenant(orders, tenantId, eq(orders.branchId, branchId), eq(orders.businessDate, businessDate), finished)),
  ])
  return { rows, lines, payments, finishedToday: counted?.n ?? 0 }
}

/** When an order left the queue: completed or cancelled. */
const finishedAt = sql`coalesce(${orders.completedAt}, ${orders.cancelledAt}, ${orders.placedAt})`

/** One page of finished orders. The extra row tells us whether another page exists. */
export const FINISHED_LIMIT = 500

/**
 * A business day's orders that left the queue (step 10.2), the most recently finished first; the
 * id breaks ties. Uses `orders_finished_day_idx`.
 */
export function findFinishedOrders(db: Db, tenantId: string, branchId: string, businessDate: string): Promise<OrderRow[]> {
  return selectOrders(db)
    .where(inTenant(orders, tenantId, eq(orders.branchId, branchId), eq(orders.businessDate, businessDate), finished))
    .orderBy(desc(finishedAt), desc(orders.id))
    .limit(FINISHED_LIMIT)
}

/** Finished rows and their immutable lines/payment state, in one bounded snapshot. Uses `orders_finished_day_idx`. */
export async function finishedOrderRows(db: Db, tenantId: string, branchId: string, businessDate: string, before?: { time: number, id: string }) {
  const where = inTenant(orders, tenantId,
    eq(orders.branchId, branchId),
    eq(orders.businessDate, businessDate),
    finished,
    before ? sql`(${finishedAt}, ${orders.id}) < (${before.time}, ${before.id})` : undefined,
  )
  const ids = db.select({ id: orders.id }).from(orders).where(where).orderBy(desc(finishedAt), desc(orders.id)).limit(FINISHED_LIMIT)
  const [rows, lines, payments] = await db.batch([
    selectOrders(db).where(where).orderBy(desc(finishedAt), desc(orders.id)).limit(FINISHED_LIMIT + 1),
    db.select().from(orderLines).where(inTenant(orderLines, tenantId, inArray(orderLines.orderId, ids))).orderBy(asc(orderLines.orderId), asc(orderLines.position)),
    selectPayments(db).where(inTenant(counterPayments, tenantId, inArray(counterPayments.orderId, ids))),
  ])
  return { rows: rows.slice(0, FINISHED_LIMIT), lines, payments, hasMore: rows.length > FINISHED_LIMIT }
}

// --- The customer's orders (6.5, D106) ---

const IN_PROGRESS: OrderStatus[] = ['awaiting_payment', 'preparing', 'ready']
/** Newest first; the id breaks ties so pages never overlap. */
const newestFirst = [desc(orders.placedAt), desc(orders.id)]
/**
 * The same order for the few orders in progress, sorted after they're found: `+` keeps SQLite from
 * walking the whole cafe by time to save that sort, which it does without statistics (D322).
 */
const fewNewestFirst = [desc(sql`+${orders.placedAt}`), desc(orders.id)]

/**
 * The customer's orders still in play, newest first (a few at most: two can be unpaid).
 * Uses `orders_tenant_customer_status_due_idx`; sorts only this cafe and customer's active rows (D265).
 */
export function findCustomerOrdersInProgress(db: Db, tenantId: string, customerId: string, limit: number): Promise<OrderRow[]> {
  return selectOrders(db)
    .where(inTenant(orders, tenantId, eq(orders.customerId, customerId), inArray(orders.status, IN_PROGRESS)))
    .orderBy(...fewNewestFirst)
    .limit(limit)
}

/** A page of the customer's completed and cancelled orders, newest first, and how many there are. Uses `orders_finished_customer_idx`. */
export function findCustomerOrdersPast(db: Db, tenantId: string, customerId: string, page: PageQuery): Promise<{ rows: OrderRow[], total: number }> {
  const where = inTenant(orders, tenantId, eq(orders.customerId, customerId), finished)
  return readPage(db, selectOrders(db).where(where).orderBy(...newestFirst).$dynamic(), db.select({ total: count() }).from(orders).where(where), page)
}

/** An order's lines as `[position, saved name]`, in no set order: `namesInOrder` sorts them. */
const lineNames = sql`json_group_array(json_array(${orderLines.position}, ${orderLines.itemName}))`
  .mapWith((value: string) => namesInOrder(JSON.parse(value) as [number, string][]))

/** Each name once, by its first line's position. */
function namesInOrder(lines: [position: number, name: string][]): string[] {
  return [...new Set(lines.sort(([a], [b]) => a - b).map(([, name]) => name))]
}

/** Current and past orders, page total and the displayed item counts and names from the same transaction. Past ones use `orders_finished_customer_idx`. */
export async function customerOrderRows(db: Db, tenantId: string, customerId: string, limit: number, page: PageQuery) {
  const active = inTenant(orders, tenantId, eq(orders.customerId, customerId), inArray(orders.status, IN_PROGRESS))
  const past = inTenant(orders, tenantId, eq(orders.customerId, customerId), finished)
  const activeIds = db.select({ id: orders.id }).from(orders).where(active).orderBy(...fewNewestFirst).limit(limit)
  const pastIds = db.select({ id: orders.id }).from(orders).where(past).orderBy(...newestFirst).limit(page.pageSize).offset((page.page - 1) * page.pageSize)
  const [inProgress, rows, [total], items] = await db.batch([
    selectOrders(db).where(active).orderBy(...fewNewestFirst).limit(limit),
    selectOrders(db).where(past).orderBy(...newestFirst).limit(page.pageSize).offset((page.page - 1) * page.pageSize),
    db.select({ n: count() }).from(orders).where(past),
    db.select({ orderId: orderLines.orderId, count: sql<number>`sum(${orderLines.quantity})`.mapWith(Number), names: lineNames }).from(orderLines)
      .where(inTenant(orderLines, tenantId, or(inArray(orderLines.orderId, activeIds), inArray(orderLines.orderId, pastIds))))
      .groupBy(orderLines.orderId),
  ])
  return { inProgress, past: { rows, total: total?.n ?? 0 }, items: new Map(items.map(row => [row.orderId, { count: row.count, names: row.names }])) }
}

/** Units per order (the sum of the lines' quantities). */
export async function itemCounts(db: Db, tenantId: string, orderIds: string[]): Promise<Map<string, number>> {
  const rows = await readInChunks(orderIds, ids => db
    .select({ orderId: orderLines.orderId, count: sql<number>`sum(${orderLines.quantity})`.mapWith(Number) })
    .from(orderLines)
    .where(inTenant(orderLines, tenantId, inArray(orderLines.orderId, ids)))
    .groupBy(orderLines.orderId))
  return new Map(rows.map(row => [row.orderId, row.count]))
}

/** The event that cancelled the order, if it was: who did it (`null`: the system) and why. */
export function cancelEventOf(db: Db, tenantId: string, orderId: string): Promise<{ actorId: string | null, reason: CancelReason | null } | undefined> {
  return firstRow(db.select({ actorId: orderEvents.actorId, reason: orderEvents.reason }).from(orderEvents)
    .where(inTenant(orderEvents, tenantId, eq(orderEvents.orderId, orderId), eq(orderEvents.toStatus, 'cancelled')))
    .orderBy(desc(orderEvents.toVersion)))
}

/** The order's lines, by position. */
export function linesOf(db: Db, tenantId: string, orderId: string): Promise<OrderLineRow[]> {
  return db.select().from(orderLines).where(inTenant(orderLines, tenantId, eq(orderLines.orderId, orderId))).orderBy(asc(orderLines.position))
}

/** The lines of many orders (in pieces for D1's parameter limit), by position. */
export async function linesOfOrders(db: Db, tenantId: string, orderIds: string[]): Promise<OrderLineRow[]> {
  const rows = await readInChunks(orderIds, ids => db.select().from(orderLines).where(inTenant(orderLines, tenantId, inArray(orderLines.orderId, ids))))
  return rows.sort((a, b) => a.position - b.position)
}

/** Queries shared by tracking, counter details and report details; execute together in one batch. */
export function orderDetailQueries(db: Db, tenantId: string, id: string, scope: { customerId?: string, branchId?: string } = {}) {
  const where = and(byId(orders, tenantId, id), scope.customerId ? eq(orders.customerId, scope.customerId) : undefined, scope.branchId ? eq(orders.branchId, scope.branchId) : undefined)
  const ownId = db.select({ id: orders.id }).from(orders).where(where)
  return [
    selectOrders(db).where(where).limit(1),
    db.select().from(orderLines).where(inTenant(orderLines, tenantId, inArray(orderLines.orderId, ownId))).orderBy(asc(orderLines.position)),
    selectPayments(db).where(inTenant(counterPayments, tenantId, inArray(counterPayments.orderId, ownId))),
  ] as const
}

// --- The counter (6.3, D101) ---

export interface OrderChange {
  tenantId: string
  orderId: string
  fromStatus: OrderStatus
  toStatus: OrderStatus
  /** The version the command read: the update applies only if it's still current. */
  version: number
  at: Date
}

const stamp: Partial<Record<OrderStatus, 'paidAt' | 'readyAt' | 'completedAt' | 'cancelledAt'>> = {
  preparing: 'paidAt',
  ready: 'readyAt',
  completed: 'completedAt',
  cancelled: 'cancelledAt',
}

/**
 * Moves the order to its next status **only if** it still has the status and version the command
 * read; follow it with `requireOneChange`, so a change made meanwhile stops the whole batch.
 */
export function transitionStatement(db: Db, change: OrderChange): Statement {
  // A status's time records entering it: a refund that keeps an order completed (D233) keeps its completion time.
  const at = change.fromStatus === change.toStatus ? undefined : stamp[change.toStatus]
  return db.update(orders)
    .set({ status: change.toStatus, version: change.version + 1, updatedAt: change.at, ...(at ? { [at]: change.at } : {}) })
    .where(inTenant(orders, change.tenantId, eq(orders.id, change.orderId), eq(orders.status, change.fromStatus), eq(orders.version, change.version)))
}

export function eventStatement(db: Db, event: { tenantId: string, orderId: string, toVersion: number, actorId: string | null, fromStatus: OrderStatus | null, toStatus: OrderStatus, reason?: CancelReason | null, note?: string | null, at: Date }): Statement {
  return db.insert(orderEvents).values(event)
}

/** Whose order it is as the statement runs, for the stamps it gives (D346). */
export function collectorOf(db: Db, tenantId: string, orderId: string): SQL<string> {
  return sql<string>`(${db.select({ id: orders.customerId }).from(orders).where(byId(orders, tenantId, orderId))})`
}

export interface NewPayment {
  tenantId: string
  orderId: string
  branchId: string
  method: PaymentMethod
  amountMinor: number
  amountKhr: number | null
  khrPerUsd: number | null
  reference: string | null
  khqrChargeId?: string | null
  collectedBy: string
  collectedAt: Date
}

/** The payment; its unique order index is the final guard against paying twice. */
export function insertPaymentStatement(db: Db, payment: NewPayment): Statement {
  return db.insert(counterPayments).values(payment)
}

/** Records an unreturned payment's return. Pair with requireOneChange in the order batch. */
export function returnPaymentStatement(db: Db, tenantId: string, orderId: string, returned: { returnMethod: ReturnMethod, returnedBy: string, returnedAt: Date }): Statement {
  return db.update(counterPayments).set(returned).where(inTenant(counterPayments, tenantId, eq(counterPayments.orderId, orderId), isNull(counterPayments.returnedAt)))
}

export interface PaymentRow {
  orderId: string
  method: PaymentMethod
  amountMinor: number
  amountKhr: number | null
  khrPerUsd: number | null
  reference: string | null
  khqrPaid: { currency: KhqrCurrency, amount: number } | null
  khqrChargeId: string | null
  collectedAt: Date
  collectedByName: string
  returnMethod: ReturnMethod | null
  returnedAt: Date | null
}

function selectPayments(db: Db) {
  return db.select({
    orderId: counterPayments.orderId,
    method: counterPayments.method,
    amountMinor: counterPayments.amountMinor,
    amountKhr: counterPayments.amountKhr,
    khrPerUsd: counterPayments.khrPerUsd,
    reference: counterPayments.reference,
    khqrChargeId: counterPayments.khqrChargeId,
    khqrPaid: { currency: khqrCharges.currency, amount: khqrCharges.amount },
    collectedAt: counterPayments.collectedAt,
    collectedByName: user.name,
    returnMethod: counterPayments.returnMethod,
    returnedAt: counterPayments.returnedAt,
  }).from(counterPayments).innerJoin(user, eq(user.id, counterPayments.collectedBy))
    .leftJoin(khqrCharges, and(
      eq(khqrCharges.tenantId, counterPayments.tenantId),
      eq(khqrCharges.id, counterPayments.khqrChargeId),
      eq(khqrCharges.orderId, counterPayments.orderId),
    ))
}

/** The payments of these orders of the cafe (one at most per order). */
export function paymentsOf(db: Db, tenantId: string, orderIds: string[]): Promise<PaymentRow[]> {
  return readInChunks(orderIds, ids => selectPayments(db).where(inTenant(counterPayments, tenantId, inArray(counterPayments.orderId, ids))))
}

// --- The riel rate (6.3, D101) ---

export interface RateRow {
  perUsd: number
  effectiveFrom: Date
  setByName: string
}

const rateColumns = { perUsd: exchangeRates.perUsd, effectiveFrom: exchangeRates.effectiveFrom, setByName: user.name }

/** The tenant's rate in force at `now`: the latest set before it. */
function currentRateQuery(db: Db, tenantId: string, now: Date) {
  return db.select(rateColumns).from(exchangeRates).innerJoin(user, eq(user.id, exchangeRates.setBy))
    .where(inTenant(exchangeRates, tenantId, eq(exchangeRates.currency, 'KHR'), lte(exchangeRates.effectiveFrom, now)))
    .orderBy(desc(exchangeRates.effectiveFrom), desc(exchangeRates.id))
    .limit(1)
}

export async function currentRate(db: Db, tenantId: string, now: Date): Promise<RateRow | undefined> {
  const [row] = await currentRateQuery(db, tenantId, now)
  return row
}

/**
 * The rate in force and its version: how many rates the tenant has set up to `now`. The table is
 * append-only, so the number names one rate; 0 is a cafe without one. One read, so they match.
 */
export function currentRateAtVersion(db: Db, tenantId: string, now: Date): Promise<(RateRow & { version: number }) | undefined> {
  const rate = currentRateQuery(db, tenantId, now).as('current_rate')
  const version = db.$count(exchangeRates, inTenant(exchangeRates, tenantId, eq(exchangeRates.currency, 'KHR'), lte(exchangeRates.effectiveFrom, now)))
  return firstRow(db.select({ perUsd: rate.perUsd, effectiveFrom: rate.effectiveFrom, setByName: rate.setByName, version }).from(rate))
}

/** A new rate's guard: aborts the batch when the tenant has set another one since `version`. */
export function requireRateVersion(db: Db, tenantId: string, version: number): Statement {
  return requireCount(db, db.$count(exchangeRates, inTenant(exchangeRates, tenantId, eq(exchangeRates.currency, 'KHR'))), version)
}

export interface CounterContextRow {
  timeZone: string
  rate: RateRow | null
  khqr: { enabled: boolean, currencies: string } | null
  hasBakongToken: boolean
}

/** Branch clock, current rate and public KHQR capability in one read; sealed token data is never selected. */
export function counterContext(db: Db, tenantId: string, branchId: string, now: Date): Promise<CounterContextRow | undefined> {
  const rate = currentRateQuery(db, tenantId, now).as('current_rate')
  return firstRow(db.select({
    timeZone: branches.timezone,
    rate: { perUsd: rate.perUsd, effectiveFrom: rate.effectiveFrom, setByName: rate.setByName },
    khqr: { enabled: khqrSettings.enabled, currencies: khqrSettings.currencies },
    hasBakongToken: sql<boolean>`exists (select 1 from ${bakongTokens} where ${bakongTokens.tenantId} = ${tenantId})`.mapWith(Boolean),
  }).from(branches)
    .leftJoin(rate, sql`true`)
    .leftJoin(khqrSettings, eq(khqrSettings.tenantId, branches.tenantId))
    .where(and(eq(branches.tenantId, tenantId), eq(branches.id, branchId))))
}

export function rateHistory(db: Db, tenantId: string, limit: number): Promise<RateRow[]> {
  return db.select(rateColumns).from(exchangeRates).innerJoin(user, eq(user.id, exchangeRates.setBy))
    .where(inTenant(exchangeRates, tenantId, eq(exchangeRates.currency, 'KHR')))
    .orderBy(desc(exchangeRates.effectiveFrom), desc(exchangeRates.id))
    .limit(limit)
}

export function insertRateStatement(db: Db, rate: { tenantId: string, perUsd: number, effectiveFrom: Date, setBy: string }): Statement {
  return db.insert(exchangeRates).values({ ...rate, currency: 'KHR' })
}

/** Across cafes: unpaid orders whose time to pay is over (the expiry task, 6.6), oldest first. */
export function findExpiredUnpaid(db: Db, now: Date, limit: number): Promise<{ id: string, tenantId: string, version: number, branchId: string, freeDrinkMinor: number | null }[]> {
  return db.select({ id: orders.id, tenantId: orders.tenantId, version: orders.version, branchId: orders.branchId, freeDrinkMinor: orders.freeDrinkMinor }).from(orders)
    .where(and(eq(orders.status, 'awaiting_payment'), lte(orders.paymentDueAt, now)))
    .orderBy(asc(orders.paymentDueAt))
    .limit(limit)
}

/**
 * Across cafes: per cafe, orders placed since `since`, and when the last one was placed (the
 * platform console's usage numbers, D142). Counts only: a super admin never sees the orders themselves.
 */
export function orderActivityQuery(db: Db, tenantIds: string[], since: Date) {
  // Drive from requested cafes rather than scanning every historical order. One JSON bind also
  // stays within D1's parameter limit when a platform list contains many cafes.
  const requested = sql`json_each(${JSON.stringify([...new Set(tenantIds)])}) as requested_tenants`
  const requestedId = sql<string>`requested_tenants.value`
  const recentOrders = alias(orders, 'recent_orders')
  const latestOrders = alias(orders, 'latest_orders')
  const latest = db.select({ placedAt: latestOrders.placedAt }).from(latestOrders)
    .where(eq(latestOrders.tenantId, requestedId))
    .orderBy(desc(latestOrders.placedAt))
    .limit(1)
  const recent = db.select({ total: count() }).from(recentOrders)
    .where(and(eq(recentOrders.tenantId, requestedId), gte(recentOrders.placedAt, since)))

  // Both subqueries use orders_tenant_placed_idx: range count and newest indexed row.
  // Cafes with no order still have no result row, matching the previous group-by query.
  return db.select({
    tenantId: requestedId,
    recent: sql<number>`(${recent})`.mapWith(Number),
    lastPlacedAt: sql<Date | null>`(${latest})`.mapWith(orders.placedAt),
  }).from(requested).where(exists(latest))
}

/** Across cafes: the platform console's usage numbers for these cafes (`orderActivityQuery`). */
export function orderActivity(db: Db, tenantIds: string[], since: Date): Promise<{ tenantId: string, recent: number, lastPlacedAt: Date | null }[]> {
  if (!tenantIds.length) return Promise.resolve([])
  return orderActivityQuery(db, tenantIds, since)
}

/**
 * Across cafes: per cafe, orders paid since `since`, whatever became of them (a refund keeps
 * `paid_at`). One range of `orders_tenant_paid_idx` per cafe, never the orders' rows.
 */
export function paidOrderCountsQuery(db: Db, tenantIds: string[], since: Date) {
  const requested = sql`json_each(${JSON.stringify([...new Set(tenantIds)])}) as requested_tenants`
  const requestedId = sql<string>`requested_tenants.value`
  const paid = db.select({ total: count() }).from(orders).where(and(eq(orders.tenantId, requestedId), gte(orders.paidAt, since)))
  return db.select({ tenantId: requestedId, total: sql<number>`(${paid})`.mapWith(Number) }).from(requested)
}

/**
 * Across cafes: whether the outer query's cafe has more than `max` orders paid since `since`. Stops
 * at the first one over, so a busy cafe costs `max` + 1 entries of `orders_tenant_paid_idx`.
 */
export function paidOrdersOver(db: Db, tenant: AnyColumn, since: Date, max: number): SQL {
  return exists(db.select({ one: sql`1` }).from(orders).where(and(eq(orders.tenantId, tenant), gte(orders.paidAt, since))).limit(1).offset(max))
}

/** Across cafes: of these cafes, those with an order placed at or after `since` (`orders_tenant_placed_idx`: a range per cafe). */
export async function tenantsWithOrdersSince(db: Db, tenantIds: string[], since: Date): Promise<string[]> {
  const rows = await readInChunks(tenantIds, ids => db.selectDistinct({ tenantId: orders.tenantId }).from(orders)
    .where(and(inArray(orders.tenantId, ids), gte(orders.placedAt, since))))
  return rows.map(row => row.tenantId)
}

/**
 * Across cafes: the customer's orders still waiting for payment, being made or ready (D237).
 * A paused cafe's count too: its staff finish them (D323).
 */
const inProgressOf = (customerId: string) => and(
  eq(orders.customerId, customerId),
  inArray(orders.status, [...IN_PROGRESS_STATUSES]),
)

/** Across cafes: how many those are, for the deletion's check and its guard. */
export function inProgressOrdersOf(db: Db, customerId: string) {
  return db.$count(orders, inProgressOf(customerId))
}

/** Across cafes: the names of the cafes those orders are at. */
export async function cafesWithOrderInProgress(db: Db, customerId: string): Promise<string[]> {
  const rows = await db.selectDistinct({ id: organization.id, name: organization.name }).from(orders)
    .innerJoin(organization, eq(organization.id, orders.tenantId))
    .where(inProgressOf(customerId))
    .orderBy(asc(organization.name), asc(organization.id))
  return rows.map(row => row.name)
}

/**
 * Across cafes: a guest is a person's, not a cafe's (D156). Of these customers, the ones with an order
 * placed since `since`. Ids only (`orders_customer_idx`). For the idle-guest cleanup (D236).
 */
export async function customersWithOrdersSince(db: Db, customerIds: readonly string[], since: Date): Promise<string[]> {
  const rows = await readInChunks(customerIds, ids => db.selectDistinct({ customerId: orders.customerId }).from(orders)
    .where(and(inArray(orders.customerId, ids), gte(orders.placedAt, since))))
  return rows.map(row => row.customerId)
}

/** Across cafes: every order of this customer. */
export function countOrdersOf(db: Db, customerId: string): Promise<number> {
  return db.$count(orders, eq(orders.customerId, customerId))
}

/** Across cafes: a guest's orders move to an account and use its name (D156). Returns the orders moved. */
export function moveOrdersStatement(db: Db, fromCustomerId: string, toCustomerId: string): Statement {
  return db.update(orders).set({ customerId: toCustomerId, guestName: null }).where(eq(orders.customerId, fromCustomerId)).returning({ id: orders.id })
}

/** Due unpaid orders, for the refusal after an atomic checkout guard rolls back. */
export async function countUnpaid(db: Db, tenantId: string, customerId: string | SQL, now: Date): Promise<number> {
  return db.$count(orders, dueUnpaid(tenantId, customerId, now))
}

/** Cash payment's strict deadline, checked last in its atomic batch (after the status moves). */
export function requirePaymentDeadline(db: Db, tenantId: string, orderId: string, now: SQL<number>): Statement {
  return requireCount(db, db.$count(orders, inTenant(orders, tenantId, eq(orders.id, orderId), gt(orders.paymentDueAt, now))), 1)
}

/** QR generation/reuse is only authorized by the same unpaid order version and a live deadline. */
export function requirePayableOrder(db: Db, tenantId: string, branchId: string, orderId: string, version: number, now: SQL<number>): Statement {
  return requireCount(db, db.$count(orders, inTenant(orders, tenantId, eq(orders.id, orderId), eq(orders.branchId, branchId), eq(orders.version, version), eq(orders.status, 'awaiting_payment'), gt(orders.paymentDueAt, now))), 1)
}

/** Capture the indexed current rate before validation, then recheck the rate in force at commit. */
export function captureExchangeRateGuard(db: Db, tenantId: string, now: SQL<number>) {
  const latest = db.select({ entry: sql<string>`json_array(${exchangeRates.id}, ${exchangeRates.perUsd}, ${exchangeRates.effectiveFrom})` })
    .from(exchangeRates)
    .where(inTenant(exchangeRates, tenantId, eq(exchangeRates.currency, 'KHR'), lte(exchangeRates.effectiveFrom, now)))
    .orderBy(desc(exchangeRates.effectiveFrom), desc(exchangeRates.id)).limit(1)
  return captureSnapshotGuard(db, sql<string>`coalesce((${latest}), 'null')`)
}
