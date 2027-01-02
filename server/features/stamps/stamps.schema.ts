import { sql } from 'drizzle-orm'
import { check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import { schema as authSchema } from '#auth/schema'
import { STAMP_ENTRY_KINDS, STAMP_REWARD_STATES } from '#shared/contracts/stamp-values'
import { newId } from '#server/utils/ids'
import { tenantId } from '#server/features/branches/branches.schema'
import { menuCategories } from '#server/features/menu/menu.schema'
import { orders } from '#server/features/orders/orders.schema'

/**
 * The stamp card (docs/server/data-model.md → Stamp card, D348). Every row carries its cafe, and
 * links are composite foreign keys `(tenant_id, …)`. `orders` is named for those keys only: nothing
 * else here knows the orders feature, which asks this one for statements (D348).
 */

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`
const instant = () => integer({ mode: 'timestamp_ms' })
const customerId = () => text().notNull().references(() => authSchema!.user.id, { onDelete: 'restrict' })

/** The cafe's card: one row per cafe, absent until the owner first saves it (then it's off). `version` covers its categories too. */
export const stampSettings = sqliteTable('stamp_settings', {
  tenantId: tenantId().primaryKey(),
  enabled: integer({ mode: 'boolean' }).notNull(),
  /** Stamps for one free drink. */
  goal: integer().notNull(),
  /** The most a free drink takes off, in cents. */
  maxValueMinor: integer().notNull(),
  version: integer().notNull().default(1),
  updatedBy: text().notNull().references(() => authSchema!.user.id, { onDelete: 'restrict' }),
  updatedAt: instant().notNull(),
}, t => [
  check('stamp_settings_check', sql`${t.goal} in (8, 10, 12) and ${t.maxValueMinor} > 0`),
])

/** The categories whose drinks give a stamp; a main category covers its sub-categories. */
export const stampCategories = sqliteTable('stamp_categories', {
  tenantId: tenantId(),
  categoryId: text().notNull(),
}, t => [
  primaryKey({ columns: [t.tenantId, t.categoryId] }),
  foreignKey({ name: 'stamp_categories_settings_fk', columns: [t.tenantId], foreignColumns: [stampSettings.tenantId] }).onDelete('cascade'),
  foreignKey({ name: 'stamp_categories_category_fk', columns: [t.tenantId, t.categoryId], foreignColumns: [menuCategories.tenantId, menuCategories.id] }).onDelete('cascade'),
  index('stamp_categories_category_idx').on(t.categoryId),
])

/** A customer's stamps at a cafe, always below the cafe's number once a write is done: a full card is a reward. */
export const stampCards = sqliteTable('stamp_cards', {
  tenantId: tenantId(),
  customerId: customerId(),
  stamps: integer().notNull(),
  createdAt: instant().notNull().default(nowMs),
  updatedAt: instant().notNull(),
}, t => [
  primaryKey({ columns: [t.tenantId, t.customerId] }),
  check('stamp_cards_stamps_check', sql`${t.stamps} >= 0`),
  // Erasing an account empties its cards in every cafe.
  index('stamp_cards_customer_idx').on(t.customerId),
])

/**
 * One row per free drink earned. `available` → `reserved` by an order placed with it → `used` when
 * that order is completed; back to `available` when it's cancelled or refunded. `taken_back`: a
 * refund turned it back into its stamps, or its account was deleted.
 */
export const stampRewards = sqliteTable('stamp_rewards', {
  id: text().primaryKey().$defaultFn(() => newId()),
  tenantId: tenantId(),
  customerId: customerId(),
  /** The stamps it cost: the cafe's number when it was earned. */
  cost: integer().notNull(),
  state: text({ enum: STAMP_REWARD_STATES }).notNull().default('available'),
  /** The order that holds it: only while reserved or used. */
  orderId: text(),
  createdAt: instant().notNull(),
  updatedAt: instant().notNull(),
}, t => [
  foreignKey({ name: 'stamp_rewards_order_fk', columns: [t.tenantId, t.orderId], foreignColumns: [orders.tenantId, orders.id] }).onDelete('restrict'),
  check('stamp_rewards_check', sql`${t.cost} > 0 and ((${t.state} in ('reserved', 'used') and ${t.orderId} is not null) or (${t.state} in ('available', 'taken_back') and ${t.orderId} is null))`),
  // At most one free drink per order.
  uniqueIndex('stamp_rewards_order_idx').on(t.orderId).where(sql`${t.orderId} is not null`),
  index('stamp_rewards_customer_idx').on(t.customerId, t.tenantId, t.state),
  index('stamp_rewards_tenant_state_idx').on(t.tenantId, t.state),
])

/**
 * Append-only: every change to a card (`stamps`, signed, so a card is always the sum of its
 * entries) and to a reward (0), with the order it came from. Never a name.
 */
export const stampEntries = sqliteTable('stamp_entries', {
  id: text().primaryKey().$defaultFn(() => newId()),
  tenantId: tenantId(),
  customerId: customerId(),
  kind: text({ enum: STAMP_ENTRY_KINDS }).notNull(),
  stamps: integer().notNull(),
  /** Null when no order caused it: the cafe's number changed, or the account was deleted. */
  orderId: text(),
  at: instant().notNull(),
}, t => [
  foreignKey({ name: 'stamp_entries_order_fk', columns: [t.tenantId, t.orderId], foreignColumns: [orders.tenantId, orders.id] }).onDelete('restrict'),
  check('stamp_entries_kind_check', sql`${t.kind} in ('earn', 'take_back', 'reward', 'return', 'reserve', 'use', 'release', 'erase')`),
  // One of each per order: a retry or two cashiers never count twice.
  uniqueIndex('stamp_entries_order_once_idx').on(t.orderId, t.kind).where(sql`${t.kind} in ('earn', 'take_back', 'return')`),
  index('stamp_entries_customer_idx').on(t.customerId, t.tenantId, t.at),
])
