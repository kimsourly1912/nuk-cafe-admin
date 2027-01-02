import { and, asc, count, desc, eq, exists, gt, inArray, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { StampGoal } from '#shared/contracts/stamp-values'
import { user } from '#server/db/tables'
import { registeredAccount } from '#server/features/identity'
import type { Db, Statement } from '#server/utils/batch'
import { replaceAll, requireCount, requireOneChange } from '#server/utils/batch'
import { firstRow, inTenant } from '#server/utils/query'
import { stampCards, stampCategories, stampEntries, stampRewards, stampSettings } from './stamps.schema'

/**
 * The stamp card's reads, and the statements other features put in their own batch (D346). Every
 * amount is worked out by the statement itself, never read first: two cashiers, a retry or a refund at
 * the same moment see each other's changes.
 */

// --- Reads ---

export interface SettingsRow {
  enabled: boolean
  goal: StampGoal
  maxValueMinor: number
  version: number
  categoryIds: string[]
}

const settingsColumns = (tenantId: string) => ({
  enabled: stampSettings.enabled,
  goal: sql<StampGoal>`${stampSettings.goal}`.as('goal'),
  maxValueMinor: stampSettings.maxValueMinor,
  version: stampSettings.version,
  categoryIds: sql`(select json_group_array(${stampCategories.categoryId}) from ${stampCategories} where ${inTenant(stampCategories, tenantId)})`
    .mapWith((value: string) => JSON.parse(value) as string[]).as('category_ids'),
})

/** The cafe's card with its categories, in one read; `undefined` when it was never saved. */
export function findSettings(db: Db, tenantId: string): Promise<SettingsRow | undefined> {
  return firstRow(db.select(settingsColumns(tenantId)).from(stampSettings).where(inTenant(stampSettings, tenantId)))
}

const ofCustomer = (tenantId: string, customerId: string) => inTenant(stampCards, tenantId, eq(stampCards.customerId, customerId))

const availableOf = (tenantId: string, customerId: string | SQL) =>
  inTenant(stampRewards, tenantId, eq(stampRewards.customerId, customerId), eq(stampRewards.state, 'available'))

const entryOf = (tenantId: string, orderId: string, kind: 'earn' | 'take_back' | 'return') =>
  inTenant(stampEntries, tenantId, eq(stampEntries.orderId, orderId), eq(stampEntries.kind, kind))

/** The stamps of an order's one entry of a kind; null without it. */
const entryStamps = (db: Db, tenantId: string, orderId: string, kind: 'earn' | 'take_back' | 'return') =>
  sql<number | null>`(${db.select({ stamps: stampEntries.stamps }).from(stampEntries).where(entryOf(tenantId, orderId, kind))})`

/** The cafe's card and the customer's own, in one read. `orderId`: also what that order of theirs gave, 0 once taken back. */
export function findCustomerCard(db: Db, tenantId: string, customerId: string, orderId: string | undefined) {
  const stamps = db.select({ stamps: stampCards.stamps }).from(stampCards).where(ofCustomer(tenantId, customerId))
  const earned = orderId
    ? sql`case when ${entryStamps(db, tenantId, orderId, 'take_back')} is null then (${db.select({ stamps: stampEntries.stamps }).from(stampEntries)
      .where(and(entryOf(tenantId, orderId, 'earn'), eq(stampEntries.customerId, customerId)))}) end`
    : sql`null`
  return firstRow(db.select({
    ...settingsColumns(tenantId),
    stamps: sql<number>`coalesce((${stamps}), 0)`.as('card_stamps'),
    freeDrinks: sql<number>`${db.$count(stampRewards, availableOf(tenantId, customerId))}`.as('free_drinks'),
    orderStamps: sql<number>`coalesce(${earned}, 0)`.as('order_stamps'),
  }).from(stampSettings).where(inTenant(stampSettings, tenantId)))
}

/** Whether the customer has a free drink to use now: the refusal after a batch was stopped. */
export async function hasFreeDrink(db: Db, tenantId: string, customerId: string): Promise<boolean> {
  return await db.$count(stampRewards, availableOf(tenantId, customerId)) > 0
}

/** The owner's three numbers, from indexes. */
export async function findTotals(db: Db, tenantId: string) {
  const [customers, rewards] = await db.batch([
    db.select({ n: count() }).from(stampCards).where(inTenant(stampCards, tenantId)),
    db.select({ state: stampRewards.state, n: count() }).from(stampRewards).where(inTenant(stampRewards, tenantId)).groupBy(stampRewards.state),
  ])
  const inState = new Map(rewards.map(row => [row.state, row.n]))
  return {
    customers: customers[0]?.n ?? 0,
    freeDrinksWaiting: (inState.get('available') ?? 0) + (inState.get('reserved') ?? 0),
    freeDrinksUsed: inState.get('used') ?? 0,
  }
}

// --- Settings ---

/** Aborts the batch unless the card's settings are still the ones read (0: never saved). Their categories move with them. */
export function requireSettingsVersion(db: Db, tenantId: string, version: number): Statement {
  return requireCount(db, sql`coalesce((${db.select({ version: stampSettings.version }).from(stampSettings).where(inTenant(stampSettings, tenantId))}), 0)`, version)
}

export interface NewSettings {
  enabled: boolean
  goal: number
  maxValueMinor: number
  updatedBy: string
  updatedAt: Date
}

/** Saves the card only at the version read (0: its first save). Includes its guard. */
export function saveSettingsStatements(db: Db, tenantId: string, version: number, values: NewSettings, categoryIds: string[]): Statement[] {
  return [
    version === 0
      ? db.insert(stampSettings).values({ tenantId, ...values }).onConflictDoNothing()
      : db.update(stampSettings).set({ ...values, version: version + 1 }).where(inTenant(stampSettings, tenantId, eq(stampSettings.version, version))),
    requireOneChange(db),
    ...replaceAll(db, stampCategories, inTenant(stampCategories, tenantId), categoryIds.map(categoryId => ({ tenantId, categoryId }))),
  ]
}

// --- History ---

/** Every column in the table's order, as Drizzle's insert from a select asks. */
const newEntry = (tenantId: string, entry: { customerId: SQL, kind: typeof stampEntries.$inferInsert['kind'], stamps: SQL, orderId: string | null, at: Date }) => ({
  id: sql<string>`lower(hex(randomblob(16)))`.as('id'),
  tenantId: sql<string>`${tenantId}`.as('tenant_id'),
  customerId: sql<string>`${entry.customerId}`.as('customer_id'),
  kind: sql<typeof entry.kind>`${entry.kind}`.as('kind'),
  stamps: sql<number>`${entry.stamps}`.as('stamps'),
  orderId: sql<string | null>`${entry.orderId}`.as('order_id'),
  at: sql<Date>`${sql.param(entry.at, stampEntries.at)}`.as('at'),
})

/** What happened to the reward an order holds: no stamps move. */
function rewardEntry(db: Db, tenantId: string, orderId: string, kind: 'reserve' | 'use' | 'release', at: Date): Statement {
  return db.insert(stampEntries).select(db.select(newEntry(tenantId, { customerId: sql`${stampRewards.customerId}`, kind, stamps: sql`0`, orderId, at }))
    .from(stampRewards).where(inTenant(stampRewards, tenantId, eq(stampRewards.orderId, orderId))))
}

// --- Full cards ---

/** More free drinks than one order's stamps can make: 30 lines of 20 at 8 stamps each. */
const MOST_REWARDS = JSON.stringify(Array.from({ length: 80 }, (_, index) => index + 1))

/**
 * Turns every full card among `cards` into free drinks and leaves the rest of its stamps (9 + 3 is
 * one free drink and 2 stamps), at the cafe's number as the batch finds it. No card is loaded.
 */
function fullCardsStatements(db: Db, tenantId: string, cards: SQL | undefined, orderId: string | null, at: Date): Statement[] {
  const goal = sql`(${db.select({ goal: stampSettings.goal }).from(stampSettings).where(inTenant(stampSettings, tenantId))})`
  const full = inTenant(stampCards, tenantId, cards, sql`${stampCards.stamps} >= ${goal}`)
  const time = sql<Date>`${sql.param(at, stampRewards.createdAt)}`
  return [
    db.insert(stampRewards).select(db.select({
      id: sql<string>`lower(hex(randomblob(16)))`.as('id'),
      tenantId: stampCards.tenantId,
      customerId: stampCards.customerId,
      cost: sql<number>`${goal}`.as('cost'),
      state: sql<'available'>`'available'`.as('state'),
      orderId: sql<string | null>`null`.as('order_id'),
      createdAt: time.as('created_at'),
      updatedAt: time.as('updated_at'),
    }).from(stampCards).innerJoin(sql`json_each(${MOST_REWARDS}) as each_reward`, sql`each_reward.value <= ${stampCards.stamps} / ${goal}`).where(full)),
    db.insert(stampEntries).select(db.select(newEntry(tenantId, {
      customerId: sql`${stampCards.customerId}`,
      kind: 'reward',
      stamps: sql`${stampCards.stamps} % ${goal} - ${stampCards.stamps}`,
      orderId,
      at,
    })).from(stampCards).where(full)),
    db.update(stampCards).set({ stamps: sql`${stampCards.stamps} % ${goal}`, updatedAt: at }).where(full),
  ]
}

/** After the cafe's number went down: every card that is full now. */
export function allFullCardsStatements(db: Db, tenantId: string, at: Date): Statement[] {
  return fullCardsStatements(db, tenantId, undefined, null, at)
}

// --- An order's stamps and free drink ---

/** One order of the cafe, in the batch that changes it. */
export interface StampOrder {
  tenantId: string
  orderId: string
  at: Date
}

/**
 * Holds the customer's oldest free drink for the order, after the order is inserted. Includes its
 * guard: with none left the whole batch stops, so two phones or two orders never use one.
 */
export function reserveStatements(db: Db, order: StampOrder, customerId: string): Statement[] {
  const { tenantId, orderId, at } = order
  const oldest = db.select({ id: stampRewards.id }).from(stampRewards).where(availableOf(tenantId, customerId))
    .orderBy(asc(stampRewards.createdAt), asc(stampRewards.id)).limit(1)
  return [
    db.update(stampRewards).set({ state: 'reserved', orderId, updatedAt: at })
      .where(and(availableOf(tenantId, customerId), inArray(stampRewards.id, oldest))),
    requireOneChange(db),
    rewardEntry(db, tenantId, orderId, 'reserve', at),
  ]
}

/** The order is handed over: the free drink it holds is used. */
export function useStatements(db: Db, order: StampOrder): Statement[] {
  const { tenantId, orderId, at } = order
  return [
    db.update(stampRewards).set({ state: 'used', updatedAt: at }).where(inTenant(stampRewards, tenantId, eq(stampRewards.orderId, orderId))),
    rewardEntry(db, tenantId, orderId, 'use', at),
  ]
}

/** The order was cancelled or refunded: its free drink can be used again, unless the account was deleted meanwhile. */
export function releaseStatements(db: Db, order: StampOrder): Statement[] {
  const { tenantId, orderId, at } = order
  const hasCard = exists(db.select({ one: sql`1` }).from(stampCards).where(and(eq(stampCards.tenantId, stampRewards.tenantId), eq(stampCards.customerId, stampRewards.customerId))))
  return [
    rewardEntry(db, tenantId, orderId, 'release', at),
    db.update(stampRewards).set({ state: sql`case when ${hasCard} then 'available' else 'taken_back' end`, orderId: null, updatedAt: at })
      .where(inTenant(stampRewards, tenantId, eq(stampRewards.orderId, orderId))),
  ]
}

/**
 * Adds the order's stamps to its customer's card and turns a full one into free drinks. `customer` is
 * a query for who the order belongs to as the batch runs (a guest's order can join an account at the
 * same moment): only a registered account collects, so for anyone else nothing is written.
 */
export function earnStatements(db: Db, order: StampOrder, customer: SQL<string>, stamps: number): Statement[] {
  const { tenantId, orderId, at } = order
  const time = sql<Date>`${sql.param(at, stampCards.updatedAt)}`
  return [
    // First, so its unique order refuses a second one before anything else counts.
    db.insert(stampEntries).select(db.select(newEntry(tenantId, { customerId: sql`${user.id}`, kind: 'earn', stamps: sql`${stamps}`, orderId, at }))
      .from(user).where(and(eq(user.id, customer), registeredAccount))),
    db.insert(stampCards).select(db.select({
      tenantId: stampEntries.tenantId,
      customerId: stampEntries.customerId,
      stamps: stampEntries.stamps,
      createdAt: time.as('created_at'),
      updatedAt: time.as('updated_at'),
    }).from(stampEntries).where(entryOf(tenantId, orderId, 'earn')))
      .onConflictDoUpdate({ target: [stampCards.tenantId, stampCards.customerId], set: { stamps: sql`${stampCards.stamps} + excluded.stamps`, updatedAt: at } }),
    ...fullCardsStatements(db, tenantId, cardOfOrder(db, tenantId, orderId), orderId, at),
  ]
}

/** The card the order's stamps went to; no card when it gave none. */
const cardOfOrder = (db: Db, tenantId: string, orderId: string) =>
  inArray(stampCards.customerId, db.select({ id: stampEntries.customerId }).from(stampEntries).where(entryOf(tenantId, orderId, 'earn')))

/**
 * Takes the order's stamps back from the card they went to (its refund), never below zero. When the
 * card has too few, its newest free drinks not in use turn back into their stamps first, only as many
 * as are needed. Put it after `releaseStatements`: a free drink this order gives back counts.
 */
export function takeBackStatements(db: Db, order: StampOrder): Statement[] {
  const { tenantId, orderId, at } = order
  const card = cardOfOrder(db, tenantId, orderId)
  const earned = entryStamps(db, tenantId, orderId, 'earn')
  const customer = db.select({ id: stampEntries.customerId }).from(stampEntries).where(entryOf(tenantId, orderId, 'earn'))
  const onCard = sql`(${db.select({ stamps: stampCards.stamps }).from(stampCards).where(inTenant(stampCards, tenantId, card))})`
  // Newest first, with the stamps the ones before each would already give back.
  const newest = db.select({
    id: stampRewards.id,
    customerId: stampRewards.customerId,
    cost: stampRewards.cost,
    before: sql<number>`coalesce(sum(${stampRewards.cost}) over (order by ${desc(stampRewards.createdAt)}, ${desc(stampRewards.id)} rows between unbounded preceding and 1 preceding), 0)`.as('before'),
  }).from(stampRewards).where(inTenant(stampRewards, tenantId, inArray(stampRewards.customerId, customer), eq(stampRewards.state, 'available'))).as('newest')
  const needed = sql`${onCard} + ${newest.before} < ${earned}`
  const addEntry = (kind: 'return' | 'take_back') => db.update(stampCards)
    .set({ stamps: sql`${stampCards.stamps} + coalesce(${entryStamps(db, tenantId, orderId, kind)}, 0)`, updatedAt: at })
    .where(inTenant(stampCards, tenantId, card))
  return [
    db.insert(stampEntries).select(db.select(newEntry(tenantId, { customerId: sql`${newest.customerId}`, kind: 'return', stamps: sql`sum(${newest.cost})`, orderId, at }))
      .from(newest).where(needed).groupBy(newest.customerId)),
    db.update(stampRewards).set({ state: 'taken_back', updatedAt: at })
      .where(inTenant(stampRewards, tenantId, inArray(stampRewards.id, db.select({ id: newest.id }).from(newest).where(needed)))),
    addEntry('return'),
    db.insert(stampEntries).select(db.select(newEntry(tenantId, { customerId: sql`${stampCards.customerId}`, kind: 'take_back', stamps: sql`-min(${stampCards.stamps}, ${earned})`, orderId, at }))
      .from(stampCards).where(inTenant(stampCards, tenantId, card))),
    addEntry('take_back'),
    // A free drink that cost 12 can leave more stamps than today's number.
    ...fullCardsStatements(db, tenantId, card, orderId, at),
  ]
}

// --- Erasure ---

/** Across cafes: the account's cards are emptied and removed, and its unused free drinks end (D229). The history keeps counts only. */
export function eraseStatements(db: Db, customerId: string, at: Date): Statement[] {
  return [
    db.insert(stampEntries).select(db.select({
      ...newEntry('', { customerId: sql`${stampCards.customerId}`, kind: 'erase', stamps: sql`-${stampCards.stamps}`, orderId: null, at }),
      tenantId: sql<string>`${stampCards.tenantId}`.as('tenant_id'),
    }).from(stampCards).where(and(eq(stampCards.customerId, customerId), gt(stampCards.stamps, 0)))),
    db.update(stampRewards).set({ state: 'taken_back', updatedAt: at }).where(and(eq(stampRewards.customerId, customerId), eq(stampRewards.state, 'available'))),
    db.delete(stampCards).where(eq(stampCards.customerId, customerId)),
  ]
}
