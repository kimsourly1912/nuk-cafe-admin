import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, sqliteTable, text, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { schema as authSchema } from '#auth/schema'
import { ORDER_SOURCES } from '#shared/contracts/marketing'
import { CANCEL_REASONS, KHQR_CURRENCIES, KHQR_REVIEW_REASONS, KHQR_REVIEW_STATUSES, ORDER_STATUSES, ORDER_TYPES, PAYMENT_METHODS, RETURN_METHODS } from '#shared/contracts/orders'
import { newId } from '#server/utils/ids'
import { branches, tenantId } from '#server/features/branches/branches.schema'

/**
 * Orders (docs/server/data-model.md → Orders, step 6.2, D99). An order is a **snapshot**: its
 * lines keep the names, choices and prices as they were when it was placed, so a later menu edit,
 * archive or sample-data reset never changes it. Menu ids are kept for reports, without foreign
 * keys (menu records can be reset in test environments, D94). Registered with NuxtHub through the
 * `hub:db:schema:extend` hook. Every row carries its tenant (D134); links between orders, payments,
 * QRs and branches are composite foreign keys `(tenant_id, …)`, so none crosses tenants.
 */

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`
const instant = () => integer({ mode: 'timestamp_ms' })

export const orders = sqliteTable('orders', {
  id: text().primaryKey().$defaultFn(() => newId()),
  tenantId: tenantId(),
  // Branches and accounts are archived or disabled, never deleted while orders point at them.
  branchId: text().notNull(),
  customerId: text().notNull().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  /**
   * A guest order's name: "Guest" since D345, never null, because the waiting limit counts by it. Cleared
   * on account linking or anonymization.
   */
  guestName: text(),
  /**
   * The staff member who made this order at the counter (D340); `null` for a customer's own. Its
   * customer is then the cafe's walk-in account (`walkInAccount`), never this person.
   */
  placedBy: text().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  /** The branch's business day (`YYYY-MM-DD`, starting at 4:00 local time, D99). */
  businessDate: text().notNull(),
  /** 1, 2, 3 … per branch and business day; shown as "042". */
  pickupNumber: integer().notNull(),
  status: text({ enum: ORDER_STATUSES }).notNull().default('awaiting_payment'),
  orderType: text({ enum: ORDER_TYPES }).notNull(),
  /**
   * Dine-in only: a `dining_tables` id (the branches feature owns that table, and archives tables,
   * never deletes them; like the menu's image ids, no cross-feature foreign key). Its label is kept
   * too, as it was.
   */
  tableId: text(),
  tableLabel: text(),
  /** The customer's note for the whole order (≤ 200, D345); `null` without one. Lines from before have their own. */
  note: text(),
  subtotalMinor: integer().notNull(),
  /**
   * What a free drink from the stamp card took off (D346); `null` without one. Always above 0, and
   * total = subtotal - this, which a column constraint in migration 0078 checks (a table CHECK would rebuild the
   * table); the lines keep their own prices.
   */
  freeDrinkMinor: integer(),
  totalMinor: integer().notNull(),
  /** The stamps its customer gets when it's completed, worked out when it was placed (D346); `null` when the card was off, or made at the counter. */
  stamps: integer(),
  currency: text().notNull().default('USD'),
  placedAt: instant().notNull(),
  /** Unpaid after this: cancelled (the expiry task, step 6.6). */
  paymentDueAt: instant().notNull(),
  /** When the counter recorded the payment, which started preparation (6.3, D101). */
  paidAt: instant(),
  readyAt: instant(),
  completedAt: instant(),
  cancelledAt: instant(),
  /** Where the customer came from: a post's link (`?src=telegram`, M2a, D164); `null` otherwise. */
  source: text({ enum: ORDER_SOURCES }),
  version: integer().notNull().default(1),
  createdAt: instant().notNull().default(nowMs),
  updatedAt: instant().notNull().default(nowMs),
}, t => [
  foreignKey({ name: 'orders_branch_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete('restrict'),
  // The target of every `(tenant_id, order_id)` foreign key.
  unique('orders_tenant_id_unique').on(t.tenantId, t.id),
  check('orders_status_check', sql`${t.status} in ('awaiting_payment', 'preparing', 'ready', 'completed', 'cancelled')`),
  check('orders_type_check', sql`(${t.orderType} = 'pickup' and ${t.tableId} is null) or (${t.orderType} = 'dine_in' and ${t.tableId} is not null)`),
  check('orders_amounts_check', sql`${t.subtotalMinor} >= 0 and ${t.totalMinor} >= 0 and ${t.pickupNumber} >= 1`),
  // The final guard against two orders sharing a number on a busy day.
  uniqueIndex('orders_pickup_number_idx').on(t.branchId, t.businessDate, t.pickupNumber),
  index('orders_customer_idx').on(t.customerId, t.placedAt),
  // Customer active reads and the atomic unpaid guard skip other cafes and finished history (D265).
  index('orders_tenant_customer_status_due_idx').on(t.tenantId, t.customerId, t.status, t.paymentDueAt),
  index('orders_branch_status_idx').on(t.branchId, t.status),
  // Queue polls skip finished history and return active orders in their display order (D219).
  index('orders_active_queue_idx').on(t.tenantId, t.branchId, t.placedAt, t.id)
    .where(sql`${t.status} in ('awaiting_payment', 'preparing', 'ready')`),
  // Finished today, its count on every queue poll, and a customer's past orders (D322).
  index('orders_finished_day_idx').on(t.tenantId, t.branchId, t.businessDate)
    .where(sql`${t.status} in ('completed', 'cancelled')`),
  index('orders_finished_customer_idx').on(t.tenantId, t.customerId, t.placedAt, t.id)
    .where(sql`${t.status} in ('completed', 'cancelled')`),
  // The counter's finished orders of a business day (step 10.2).
  index('orders_branch_date_idx').on(t.branchId, t.businessDate),
  // A dining table's history (D200): whether an order was placed at it.
  index('orders_table_idx').on(t.tableId).where(sql`${t.tableId} is not null`),
  // The expiry task's question every minute: unpaid orders past their time (6.6, D104).
  index('orders_status_due_idx').on(t.status, t.paymentDueAt),
  // The platform console's usage numbers per cafe: orders in the last 30 days, the last one (D142).
  index('orders_tenant_placed_idx').on(t.tenantId, t.placedAt),
  // Orders paid this month per cafe, for its plan's monthly limit (D328).
  index('orders_tenant_paid_idx').on(t.tenantId, t.paidAt).where(sql`${t.paidAt} is not null`),
])

/** One line of an order, as it was priced when placed. */
export const orderLines = sqliteTable('order_lines', {
  id: text().primaryKey().$defaultFn(() => newId()),
  tenantId: tenantId(),
  orderId: text().notNull(),
  /** 0, 1, 2 … in the order the customer listed them. */
  position: integer().notNull(),
  itemId: text().notNull(),
  variationId: text().notNull(),
  itemName: text().notNull(),
  /**
   * The item's category when it was sold (reports, 8.1, D110): the sub-category if it has one. Kept
   * as sold, like the name; null only for lines whose item had left the menu when this was added.
   */
  categoryId: text(),
  categoryName: text(),
  /** "Large, Iced · Oat milk, Extra shot". */
  detail: text().notNull(),
  /** The add-ons as priced: `[{ id, name, priceDeltaMinor }]`. */
  modifiers: text({ mode: 'json' }).$type<{ id: string, name: string, priceDeltaMinor: number }[]>().notNull(),
  /** What the customer paid for one: after the promotion, if one applied. */
  unitPriceMinor: integer().notNull(),
  quantity: integer().notNull(),
  totalMinor: integer().notNull(),
  /** Written only by pages opened before the order's own note (D338, D345); old orders keep theirs. */
  note: text(),
  /**
   * The promotion that lowered the price (M1, D163), kept as it was: the unit price before it, and
   * the promotion's id (for its results; no foreign key, like the menu ids), name and badge.
   * All null without one.
   */
  regularUnitPriceMinor: integer(),
  promotionId: text(),
  promotionName: text(),
  promotionLabel: text(),
}, t => [
  foreignKey({ name: 'order_lines_order_fk', columns: [t.tenantId, t.orderId], foreignColumns: [orders.tenantId, orders.id] }).onDelete('cascade'),
  check('order_lines_amounts_check', sql`${t.quantity} between 1 and 20 and ${t.unitPriceMinor} >= 0 and ${t.totalMinor} = ${t.unitPriceMinor} * ${t.quantity}`),
  uniqueIndex('order_lines_position_idx').on(t.orderId, t.position),
  // Sales by item groups the lines of paid orders by item (8.1, D110).
  index('order_lines_item_idx').on(t.itemId),
  // A category's history (D200): whether a line was sold under it.
  index('order_lines_category_idx').on(t.categoryId).where(sql`${t.categoryId} is not null`),
  // A promotion's results (M1, D163).
  index('order_lines_promotion_idx').on(t.promotionId).where(sql`${t.promotionId} is not null`),
])

/**
 * What happened to an order, one row per version (6.3, D101): placed, paid, ready, completed,
 * cancelled; who did it and, for a cancellation, why. Written in the same batch as the change.
 */
export const orderEvents = sqliteTable('order_events', {
  id: text().primaryKey().$defaultFn(() => newId()),
  tenantId: tenantId(),
  orderId: text().notNull(),
  /** The order's version after this change: 1 when placed. */
  toVersion: integer().notNull(),
  /** `null`: the system (the unpaid-order expiry, 6.6). */
  actorId: text().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  fromStatus: text({ enum: ORDER_STATUSES }),
  toStatus: text({ enum: ORDER_STATUSES }).notNull(),
  reason: text({ enum: CANCEL_REASONS }),
  note: text(),
  at: instant().notNull(),
}, t => [
  foreignKey({ name: 'order_events_order_fk', columns: [t.tenantId, t.orderId], foreignColumns: [orders.tenantId, orders.id] }).onDelete('cascade'),
  check('order_events_status_check', sql`${t.toStatus} in ('awaiting_payment', 'preparing', 'ready', 'completed', 'cancelled') and (${t.fromStatus} is null or ${t.fromStatus} in ('awaiting_payment', 'preparing', 'ready', 'completed', 'cancelled'))`),
  check('order_events_reason_check', sql`${t.reason} is null or ${t.reason} in ('customer_changed_mind', 'item_unavailable', 'other')`),
  uniqueIndex('order_events_version_idx').on(t.orderId, t.toVersion),
])

/**
 * The payment taken at the counter (6.3, D101): **one per order** (unique), and recording it
 * starts preparation. The amount is the order's total; cash in riel keeps the riel asked for and
 * the rate used. A paid order cancelled before it was ready records how the money went back.
 */
export const counterPayments = sqliteTable('counter_payments', {
  id: text().primaryKey().$defaultFn(() => newId()),
  tenantId: tenantId(),
  orderId: text().notNull(),
  branchId: text().notNull(),
  method: text({ enum: PAYMENT_METHODS }).notNull(),
  amountMinor: integer().notNull(),
  amountKhr: integer(),
  khrPerUsd: integer(),
  reference: text(),
  /** The QR the counter showed, for a KHQR payment made with one (step 10.15, D130). */
  khqrChargeId: text(),
  collectedBy: text().notNull().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  collectedAt: instant().notNull(),
  returnMethod: text({ enum: RETURN_METHODS }),
  returnedBy: text().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  returnedAt: instant(),
}, t => [
  foreignKey({ name: 'counter_payments_order_fk', columns: [t.tenantId, t.orderId], foreignColumns: [orders.tenantId, orders.id] }).onDelete('restrict'),
  foreignKey({ name: 'counter_payments_branch_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete('restrict'),
  // Not enforced while `khqr_charge_id` is null (a cash payment), as SQL does for composite keys.
  foreignKey({ name: 'counter_payments_khqr_charge_fk', columns: [t.tenantId, t.khqrChargeId], foreignColumns: [khqrCharges.tenantId, khqrCharges.id] }).onDelete('restrict'),
  check('counter_payments_method_check', sql`${t.method} in ('cash_usd', 'cash_khr', 'khqr') and ${t.amountMinor} >= 0`),
  check('counter_payments_khr_check', sql`(${t.method} = 'cash_khr') = (${t.amountKhr} is not null and ${t.khrPerUsd} is not null)`),
  check('counter_payments_return_check', sql`(${t.returnMethod} is null and ${t.returnedAt} is null and ${t.returnedBy} is null) or (${t.returnMethod} in ('cash', 'khqr') and ${t.returnedAt} is not null and ${t.returnedBy} is not null)`),
  uniqueIndex('counter_payments_order_idx').on(t.orderId),
  index('counter_payments_branch_idx').on(t.branchId, t.collectedAt),
  // Refunds by the day the money went back (reports, 8.1, D110).
  index('counter_payments_returned_idx').on(t.branchId, t.returnedAt),
])

/**
 * KHQR at the counter (step 10.15, D130): the Bakong account that receives the money and what
 * customers see before paying. One row (id `default`), versioned; absent until an admin saves it.
 */
export const khqrSettings = sqliteTable('khqr_settings', {
  // One row per tenant (D137): its Bakong account and what its customers see.
  tenantId: tenantId().primaryKey(),
  enabled: integer({ mode: 'boolean' }).notNull(),
  accountId: text().notNull(),
  merchantName: text().notNull(),
  merchantCity: text().notNull(),
  /** `USD`, `KHR` or `USD,KHR`. */
  currencies: text().notNull(),
  version: integer().notNull().default(1),
  updatedBy: text().notNull().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  updatedAt: instant().notNull(),
}, t => [
  check('khqr_settings_check', sql`${t.currencies} in ('USD', 'KHR', 'USD,KHR')`),
])

/**
 * Each cafe's Bakong token (step T2d, D148): sealed with the server's key (`bakong-token.ts`), never
 * stored or answered in clear. Its expiry, read from the token when saved, is kept beside it so the
 * Payments page and the reminders don't need the key.
 */
export const bakongTokens = sqliteTable('bakong_tokens', {
  tenantId: tenantId().primaryKey(),
  /** `v1.<iv>.<ciphertext>`: AES-256-GCM under NUXT_BAKONG_ENCRYPTION_KEY, the tenant as additional data. */
  sealed: text().notNull(),
  /** From the token's `exp`; null when it carries none. */
  expiresAt: instant(),
  /** Shared by this cafe's counter, connection test and scheduled checks after a Bakong 429. */
  retryAt: instant(),
  version: integer().notNull().default(1),
  updatedBy: text().notNull().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  updatedAt: instant().notNull(),
})

/**
 * A KHQR made for one order (step 10.15, D130): its text (what the QR code draws) and that text's
 * MD5, which Bakong looks payments up by (10.15b). Kept after payment: the payment points at it.
 */
export const khqrCharges = sqliteTable('khqr_charges', {
  id: text().primaryKey().$defaultFn(() => newId()),
  tenantId: tenantId(),
  orderId: text().notNull(),
  branchId: text().notNull(),
  currency: text({ enum: KHQR_CURRENCIES }).notNull(),
  /** Cents for USD, riel for KHR. */
  amount: integer().notNull(),
  khrPerUsd: integer(),
  accountId: text().notNull(),
  merchantName: text().notNull(),
  qr: text().notNull(),
  md5: text().notNull(),
  billNumber: text().notNull(),
  createdBy: text().notNull().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  createdAt: instant().notNull(),
  expiresAt: instant().notNull(),
  /** Bakong isn't asked about this QR again before this moment, however many counters ask (audit S5). */
  bakongCheckUntil: instant(),
  /**
   * The server's own checks (D266): `open` until a payment names this QR, a review case holds its
   * money, or the checks end (`stopped`, KHQR_RECOVERY_HOURS after the QR expires). Written in the
   * charge's own insert, so a QR a customer saw always has its work. Its CHECK (and the attempts'
   * `>= 0`) is a column constraint in migration 0057: a table CHECK would make drizzle-kit rebuild
   * this table, which payments point at.
   */
  recoveryState: text({ enum: ['open', 'done', 'stopped'] }).notNull().default('open'),
  /** The next check; null: due now (a QR made before D266 rolled out). */
  recoveryNextAt: instant(),
  recoveryAttempts: integer().notNull().default(0),
  /** The claim of the run checking it now: only that run may settle it. */
  recoveryClaimToken: text(),
  /** Why the last check couldn't answer (`not_set_up`, `token`, `key`, `refused`, `error`, `account_mismatch`). */
  recoveryProblem: text(),
  recoveryCheckedAt: instant(),
}, t => [
  foreignKey({ name: 'khqr_charges_order_fk', columns: [t.tenantId, t.orderId], foreignColumns: [orders.tenantId, orders.id] }).onDelete('restrict'),
  foreignKey({ name: 'khqr_charges_branch_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete('restrict'),
  // The target of the payment's `(tenant_id, khqr_charge_id)`.
  unique('khqr_charges_tenant_id_unique').on(t.tenantId, t.id),
  check('khqr_charges_check', sql`${t.currency} in ('USD', 'KHR') and ${t.amount} > 0 and (${t.currency} = 'KHR') = (${t.khrPerUsd} is not null) and ${t.expiresAt} > ${t.createdAt}`),
  uniqueIndex('khqr_charges_md5_idx').on(t.md5),
  index('khqr_charges_order_idx').on(t.orderId, t.currency, t.expiresAt),
  // The recovery task's due list: only open QRs, a day's worth at most (D266).
  index('khqr_charges_recovery_idx').on(t.recoveryNextAt).where(sql`${t.recoveryState} = 'open'`),
  // Unchecked QRs for Payments' count (D266).
  index('khqr_charges_tenant_recovery_idx').on(t.tenantId, t.recoveryState, t.expiresAt),
])

/**
 * A bank payment the order couldn't take (D266): Bakong confirmed money on one of the order's QRs
 * after it was paid another way or cancelled, or in another amount or currency. Found by the
 * counter's check or the server's own; one per QR. Only the cafe's owners see it (`payment:
 * ['review']`) and close it by recording how the money went back. Nothing here moves money. Never
 * deleted: it is financial history (D266).
 */
export const khqrReviewCases = sqliteTable('khqr_review_cases', {
  id: text().primaryKey().$defaultFn(() => newId()),
  tenantId: tenantId(),
  branchId: text().notNull(),
  orderId: text().notNull(),
  chargeId: text().notNull(),
  reason: text({ enum: KHQR_REVIEW_REASONS }).notNull(),
  /** What Bakong says arrived, in minor units (cents for USD, riel for KHR). */
  receivedCurrency: text({ enum: KHQR_CURRENCIES }).notNull(),
  receivedAmount: integer().notNull(),
  /** Bakong's transaction hash and the bank's reference, when given. */
  bankHash: text(),
  bankReference: text(),
  /** Null: the server's own check (no person). */
  foundBy: text().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  foundAt: instant().notNull(),
  status: text({ enum: KHQR_REVIEW_STATUSES }).notNull().default('open'),
  version: integer().notNull().default(1),
  returnMethod: text({ enum: RETURN_METHODS }),
  returnCurrency: text({ enum: KHQR_CURRENCIES }),
  returnAmount: integer(),
  /** When the money went back, as the owner says. */
  returnedAt: instant(),
  returnReference: text(),
  returnNote: text(),
  returnedBy: text().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  /** When the owner recorded it. */
  returnRecordedAt: instant(),
}, t => [
  foreignKey({ name: 'khqr_review_cases_charge_fk', columns: [t.tenantId, t.chargeId], foreignColumns: [khqrCharges.tenantId, khqrCharges.id] }).onDelete('restrict'),
  foreignKey({ name: 'khqr_review_cases_order_fk', columns: [t.tenantId, t.orderId], foreignColumns: [orders.tenantId, orders.id] }).onDelete('restrict'),
  foreignKey({ name: 'khqr_review_cases_branch_fk', columns: [t.tenantId, t.branchId], foreignColumns: [branches.tenantId, branches.id] }).onDelete('restrict'),
  check('khqr_review_cases_check', sql`${t.reason} in ('paid_otherwise', 'order_cancelled', 'amount_mismatch') and ${t.receivedCurrency} in ('USD', 'KHR') and ${t.receivedAmount} > 0 and ${t.version} >= 1`),
  check('khqr_review_cases_return_check', sql`(${t.status} = 'open' and ${t.returnMethod} is null and ${t.returnCurrency} is null and ${t.returnAmount} is null and ${t.returnedAt} is null and ${t.returnNote} is null and ${t.returnedBy} is null and ${t.returnRecordedAt} is null and ${t.returnReference} is null) or (${t.status} = 'returned' and ${t.returnMethod} in ('cash', 'khqr') and ${t.returnCurrency} in ('USD', 'KHR') and ${t.returnAmount} > 0 and ${t.returnedAt} is not null and length(${t.returnNote}) > 0 and ${t.returnedBy} is not null and ${t.returnRecordedAt} is not null)`),
  // One case per QR: the counter's check and the server's can't both open one.
  uniqueIndex('khqr_review_cases_charge_idx').on(t.tenantId, t.chargeId),
  index('khqr_review_cases_status_idx').on(t.tenantId, t.status, t.foundAt),
])

/** The riel rate an admin set, from `effectiveFrom` on (append-only; 6.3, D101). */
export const exchangeRates = sqliteTable('exchange_rates', {
  id: text().primaryKey().$defaultFn(() => newId()),
  // Each tenant sets its own riel rate (D137).
  tenantId: tenantId(),
  currency: text().notNull().default('KHR'),
  perUsd: integer().notNull(),
  effectiveFrom: instant().notNull(),
  setBy: text().notNull().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
}, t => [
  check('exchange_rates_check', sql`${t.currency} = 'KHR' and ${t.perUsd} between 1000 and 10000`),
  index('exchange_rates_effective_idx').on(t.tenantId, t.currency, t.effectiveFrom),
])
