import { and, asc, count, eq, exists, inArray, isNotNull, lt, lte, not, or, sql } from 'drizzle-orm'
import type { AnyColumn, SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { DiningTableStatus, TableDeleteBlocker } from '#shared/contracts/branches'
import type { WeeklyWindow } from '#shared/contracts/common'
import type { Db, Statement } from '#server/utils/batch'
import { readInChunks, replaceAll, requireAtMost, requireCount, updateAtVersion } from '#server/utils/batch'
import { atVersion, byId, firstRow, hasAny, inTenant, snapshotRows, withStatus } from '#server/utils/query'
import { organization, user } from '#server/db/tables'
import { branchOnAnOrder, tableOnAnOrder } from '#server/features/orders'
import { branches, branchHours, branchLayouts, diningTables } from './branches.schema'

// --- Row types ---

export interface BranchRow {
  id: string
  name: string
  timezone: string
  address: string | null
  phone: string | null
  latitude: number | null
  longitude: number | null
  status: string | null
  version: number | null
  /** Online orders paused until then (D199); past or `null`: not paused. */
  pausedUntil: Date | null
}

/** A branch, and its cafe's active branches up to it in the order they were added (for the plan's limit, D328). */
export interface AddedBranchRow extends BranchRow {
  addedUpTo: string[]
}

export interface PauseRow {
  pausedUntil: Date | null
  reason: string | null
  pausedByName: string | null
}

export interface BranchOptionRow {
  id: string
  name: string
  timezone: string
}

export interface TableRow {
  id: string
  branchId: string
  label: string
  area: string | null
  seats: number
  status: DiningTableStatus
  qrVersion: number
  qrRotatedAt: Date
  version: number
  createdAt: Date
  updatedAt: Date
  /** What keeps it from being deleted permanently (D200). */
  deleteBlocker: TableDeleteBlocker | null
}

type TableChanges = Partial<Pick<TableRow, 'label' | 'area' | 'seats' | 'status' | 'qrVersion' | 'qrRotatedAt'>> & { qrTokenHash?: string }

export interface ScannedTableRow {
  tableId: string
  label: string
  tableStatus: DiningTableStatus
  tenantId: string
  tenantSlug: string
  tenantName: string
  tenantStatus: string | null
  branchId: string
  branchName: string
  branchStatus: string | null
}

// --- Column lists and conditions ---

export const activeBranch = eq(branches.status, 'active')

export const activeTable = eq(diningTables.status, 'active')

const branchColumns = {
  id: branches.id,
  name: branches.name,
  timezone: branches.timezone,
  address: branches.address,
  phone: branches.phone,
  latitude: branches.latitude,
  longitude: branches.longitude,
  status: branches.status,
  version: branches.version,
  pausedUntil: branches.pausedUntil,
}

/** The order the plan's limit counts branches in (D328): added first, first; the id settles a tie. */
const addedOrder = (table: Record<'createdAt' | 'id', AnyColumn>) => [asc(table.createdAt), asc(table.id)]

/**
 * The ids of the cafe's active branches added up to the outer query's branch, in that order, itself
 * last. A cafe has at most `MAX_BRANCHES`. Uses branches_tenant_id_unique.
 */
export function branchesAddedUpTo(db: Db, tenantId: string): SQL<string[]> {
  const earlier = alias(branches, 'earlier_branch')
  const rows = db.select({ id: earlier.id }).from(earlier).where(and(
    eq(earlier.tenantId, tenantId),
    eq(earlier.status, 'active'),
    or(lt(earlier.createdAt, branches.createdAt), and(eq(earlier.createdAt, branches.createdAt), lte(earlier.id, branches.id))),
  )).orderBy(...addedOrder(earlier))
  return sql`(select json_group_array(id) from (${rows}))`.mapWith((ids: string) => JSON.parse(ids) as string[])
}

/** Every active branch, the ones added first in front. */
const activeInAddedOrder = (db: Db, tenantId: string) => db.select({ id: branches.id, name: branches.name }).from(branches)
  .where(inTenant(branches, tenantId, activeBranch))
  .orderBy(...addedOrder(branches))

/** `'ordered'` while an order (any status) was placed at the outer query's table, else `null`. Its own SQL name (D170). */
const tableBlocker = (db: Db) => sql<TableDeleteBlocker | null>`case when ${tableOnAnOrder(db, diningTables)} then 'ordered' end`.as('delete_blocker')

const tableColumns = (db: Db) => ({
  id: diningTables.id,
  branchId: diningTables.branchId,
  label: diningTables.label,
  area: diningTables.area,
  seats: diningTables.seats,
  status: diningTables.status,
  qrVersion: diningTables.qrVersion,
  qrRotatedAt: diningTables.qrRotatedAt,
  version: diningTables.version,
  createdAt: diningTables.createdAt,
  updatedAt: diningTables.updatedAt,
  deleteBlocker: tableBlocker(db),
})

// --- Reads ---

export async function hasAnyBranch(db: Db, tenantId: string): Promise<boolean> {
  return hasAny(db, branches, inTenant(branches, tenantId))
}

export async function findBranch(db: Db, tenantId: string, id: string): Promise<BranchRow | undefined> {
  return firstRow(db.select(branchColumns).from(branches).where(byId(branches, tenantId, id)))
}

/** The branch, for a request the plan's limit may stop (D328). */
export async function findAddedBranch(db: Db, tenantId: string, id: string): Promise<AddedBranchRow | undefined> {
  return firstRow(db.select({ ...branchColumns, addedUpTo: branchesAddedUpTo(db, tenantId).as('added_up_to') }).from(branches).where(byId(branches, tenantId, id)))
}

export async function branchesInAddedOrder(db: Db, tenantId: string): Promise<{ id: string, name: string }[]> {
  return activeInAddedOrder(db, tenantId)
}

/** Whether the branch has an order: its time zone is locked (D315). */
export async function branchHasOrders(db: Db, tenantId: string, id: string): Promise<boolean> {
  const row = await firstRow(db.select({ id: branches.id }).from(branches).where(and(byId(branches, tenantId, id), branchOnAnOrder(db, tenantId, id))))
  return row !== undefined
}

/** The guard of a time zone change: aborts the batch once the branch has an order (D315). */
export function requireNoBranchOrders(db: Db, tenantId: string, id: string): Statement {
  return requireCount(db, sql`select ${branchOnAnOrder(db, tenantId, id)}`, 0)
}

/** The branch's pause with who set it (`user.name`, readable by every feature). */
export async function findPause(db: Db, tenantId: string, id: string): Promise<PauseRow | undefined> {
  return firstRow(db.select({ pausedUntil: branches.pausedUntil, reason: branches.pauseReason, pausedByName: user.name })
    .from(branches).leftJoin(user, eq(user.id, branches.pausedBy))
    .where(byId(branches, tenantId, id)))
}

/** Active branches by name, with their clocks. Uses branches_tenant_id_unique. */
export async function listActiveBranches(db: Db, tenantId: string): Promise<BranchOptionRow[]> {
  return db.select({ id: branches.id, name: branches.name, timezone: branches.timezone }).from(branches)
    .where(inTenant(branches, tenantId, activeBranch))
    .orderBy(asc(branches.name), asc(branches.id))
}

/** Whether the outer query's branch has a window of opening hours. Uses branch_hours' primary key. */
const branchHasHours = (db: Db, tenantId: string) => exists(db.select({ one: sql`1` }).from(branchHours)
  .where(inTenant(branchHours, tenantId, eq(branchHours.branchId, branches.id))))

/** The active branches by name, for choosing the customers' default one, and all of them in the order they were added. */
export async function defaultBranchRows(db: Db, tenantId: string): Promise<{ options: (BranchRow & { hasHours: boolean })[], added: string[] }> {
  const [options, added] = await db.batch([
    db.select({ ...branchColumns, hasHours: sql<boolean>`${branchHasHours(db, tenantId)}`.mapWith(Boolean).as('has_hours') }).from(branches)
      .where(inTenant(branches, tenantId, activeBranch)).orderBy(asc(branches.name), asc(branches.id)),
    activeInAddedOrder(db, tenantId),
  ])
  return { options, added: added.map(row => row.id) }
}

/** Active branches, and how many of them have a window of opening hours. Uses branches_tenant_id_unique and branch_hours' primary key. */
export async function activeBranchHoursCounts(db: Db, tenantId: string): Promise<{ active: number, withHours: number }> {
  const [row] = await db.select({ active: count(), withHours: sql<number>`coalesce(sum(${branchHasHours(db, tenantId)}), 0)`.mapWith(Number) })
    .from(branches).where(inTenant(branches, tenantId, activeBranch))
  return { active: row?.active ?? 0, withHours: row?.withHours ?? 0 }
}

export const branchHasPin = and(isNotNull(branches.latitude), isNotNull(branches.longitude))
export const exploreIsOn = sql`json_extract(${branchLayouts.scene}, '$.explore') = 1`

/** Active customer branches, their opening hours and the order they were added in, from the same snapshot. */
export async function publicBranchRows(db: Db, tenantId: string): Promise<{
  options: (BranchRow & { hasExplore: boolean })[]
  hours: (WeeklyWindow & { branchId: string })[]
  added: string[]
}> {
  const optedIn = exists(db.select({ id: branchLayouts.branchId }).from(branchLayouts)
    .where(inTenant(branchLayouts, tenantId, eq(branchLayouts.branchId, branches.id), exploreIsOn)))
  const [options, hours, added] = await db.batch([
    db.select({
      ...branchColumns,
      hasExplore: sql<boolean>`(${branchHasPin} and ${optedIn})`.mapWith(Boolean),
    }).from(branches)
      .where(inTenant(branches, tenantId, activeBranch)).orderBy(asc(branches.name), asc(branches.id)),
    db.select({ branchId: branchHours.branchId, weekday: branchHours.weekday, startMinute: branchHours.startMinute, endMinute: branchHours.endMinute })
      .from(branchHours).innerJoin(branches, and(eq(branches.tenantId, branchHours.tenantId), eq(branches.id, branchHours.branchId), activeBranch))
      .where(inTenant(branchHours, tenantId)).orderBy(asc(branchHours.weekday), asc(branchHours.startMinute)),
    activeInAddedOrder(db, tenantId),
  ])
  return { options, hours, added: added.map(row => row.id) }
}

/** The branch's opening windows, by weekday, then start. Uses branch_hours' primary key. */
export async function hoursOf(db: Db, tenantId: string, branchId: string): Promise<WeeklyWindow[]> {
  return db.select({ weekday: branchHours.weekday, startMinute: branchHours.startMinute, endMinute: branchHours.endMinute })
    .from(branchHours).where(inTenant(branchHours, tenantId, eq(branchHours.branchId, branchId)))
    .orderBy(asc(branchHours.weekday), asc(branchHours.startMinute))
}

/** A branch's tables; the service sorts labels in natural order. Uses dining_tables_branch_idx. */
export async function listTables(db: Db, tenantId: string, branchId: string, status: DiningTableStatus | 'all'): Promise<TableRow[]> {
  return db.select(tableColumns(db)).from(diningTables)
    .where(inTenant(diningTables, tenantId, eq(diningTables.branchId, branchId), withStatus(diningTables.status, status)))
}

export async function findTable(db: Db, tenantId: string, branchId: string, tableId: string): Promise<TableRow | undefined> {
  return firstRow(db.select(tableColumns(db)).from(diningTables)
    .where(inTenant(diningTables, tenantId, eq(diningTables.id, tableId), eq(diningTables.branchId, branchId))))
}

export async function countTables(db: Db, tenantId: string, branchId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(diningTables).where(inTenant(diningTables, tenantId, eq(diningTables.branchId, branchId)))
  return row?.n ?? 0
}

/** Active tables at the cafe's active branches. Uses dining_tables_branch_id_idx and branches_tenant_id_unique. */
export async function countActiveTables(db: Db, tenantId: string): Promise<number> {
  const [row] = await db.select({ n: count() }).from(diningTables)
    .innerJoin(branches, and(eq(branches.tenantId, diningTables.tenantId), eq(branches.id, diningTables.branchId), activeBranch))
    .where(inTenant(diningTables, tenantId, eq(diningTables.status, 'active')))
  return row?.n ?? 0
}

/** Across cafes: the table whose QR token hashes to `hash`, with its branch and tenant (a QR names both, D134). */
export async function findTableByTokenHash(db: Db, hash: string): Promise<ScannedTableRow | undefined> {
  return firstRow(db.select({
    tableId: diningTables.id,
    label: diningTables.label,
    tableStatus: diningTables.status,
    tenantId: branches.tenantId,
    tenantSlug: organization.slug,
    tenantName: organization.name,
    tenantStatus: organization.status,
    branchId: branches.id,
    branchName: branches.name,
    branchStatus: branches.status,
  }).from(diningTables)
    .innerJoin(branches, and(eq(branches.tenantId, diningTables.tenantId), eq(branches.id, diningTables.branchId)))
    .innerJoin(organization, eq(organization.id, branches.tenantId))
    .where(eq(diningTables.qrTokenHash, hash)),
  )
}

/** Across cafes: active branches per tenant, for the platform console's usage numbers (D142). */
export async function activeBranchCounts(db: Db, tenantIds: string[]): Promise<{ tenantId: string, total: number }[]> {
  return readInChunks(tenantIds, ids => db.select({ tenantId: branches.tenantId, total: count() }).from(branches)
    .where(and(inArray(branches.tenantId, ids), activeBranch))
    .groupBy(branches.tenantId))
}

// --- Write statements ---

export function insertBranchStatement(db: Db, row: { id: string, tenantId: string, name: string, timezone: string, now: Date }): Statement {
  return db.insert(branches).values({
    id: row.id,
    tenantId: row.tenantId,
    name: row.name,
    timezone: row.timezone,
    currency: 'USD',
    status: 'active',
    createdAt: row.now,
  })
}

/**
 * A pause replaces the previous pause. Resume only clears the deadline read by the service.
 * Neither changes the settings version. Follow each write with requireOneChange.
 */
export function setPauseStatement(db: Db, tenantId: string, id: string, pause: { until: Date, by: string, reason: string | null }): Statement {
  return db.update(branches)
    .set({ pausedUntil: pause.until, pausedBy: pause.by, pauseReason: pause.reason })
    .where(inTenant(branches, tenantId, eq(branches.id, id), activeBranch))
}

export function resumePauseStatement(db: Db, tenantId: string, id: string, expectedUntil: Date): Statement {
  return db.update(branches)
    .set({ pausedUntil: null, pausedBy: null, pauseReason: null })
    .where(inTenant(branches, tenantId, eq(branches.id, id), activeBranch, eq(branches.pausedUntil, expectedUntil)))
}

export function countActiveBranches(db: Db, tenantId: string): Promise<number> {
  return db.$count(branches, inTenant(branches, tenantId, activeBranch))
}

/** A guard for the batch that adds a branch: aborts it when the tenant would have more than `max` active branches. */
export function activeBranchesAtMost(db: Db, tenantId: string, max: number): Statement {
  return requireAtMost(db, db.$count(branches, inTenant(branches, tenantId, activeBranch)), max)
}

/**
 * Moves the branch to the next version if it's still at `version` and active, applying `changes`.
 * Follow it with `requireOneChange`.
 */
export function touchBranchStatement(db: Db, tenantId: string, id: string, version: number, changes: Partial<Pick<BranchRow, 'name' | 'timezone' | 'address' | 'phone' | 'latitude' | 'longitude'>>): Statement {
  return updateAtVersion(db, branches, { tenantId, id, version }, changes, activeBranch)
}

export function replaceHoursStatements(db: Db, tenantId: string, branchId: string, windows: WeeklyWindow[]): Statement[] {
  return replaceAll(db, branchHours, inTenant(branchHours, tenantId, eq(branchHours.branchId, branchId)), windows.map(window => ({ tenantId, branchId, ...window })))
}

export function insertTableStatement(db: Db, row: { id: string, tenantId: string, branchId: string, label: string, area: string | null, seats: number, qrTokenHash: string, now: Date }): Statement {
  return db.insert(diningTables).values({ ...row, qrVersion: 1, qrRotatedAt: row.now, createdAt: row.now, updatedAt: row.now })
}

/**
 * Moves the table to the next version if it's still at `version` (and still active, unless
 * `anyStatus`), applying `changes`. Follow it with `requireOneChange`.
 */
export function touchTableStatement(db: Db, tenantId: string, id: string, version: number, changes: TableChanges, now: Date, anyStatus = false): Statement {
  return updateAtVersion(db, diningTables, { tenantId, id, version }, { ...changes, updatedAt: now }, anyStatus ? undefined : activeTable)
}

/**
 * Deletes an archived table of this branch still at `version` at which no order was placed (D200),
 * checked in the statement itself: follow it with `requireOneChange`.
 */
export function deleteTableStatement(db: Db, tenantId: string, branchId: string, id: string, version: number): Statement {
  return db.delete(diningTables).where(and(
    atVersion(diningTables, tenantId, id, version),
    eq(diningTables.branchId, branchId),
    eq(diningTables.status, 'archived'),
    not(tableOnAnOrder(db, diningTables)),
  ))
}

/** Settings version covers hours; pause is deliberately outside it. Tables have their own versions. */
export function checkoutSnapshot(db: Db, tenantId: string, branchId: string): SQL<string> {
  const tables = snapshotRows(db, diningTables, [diningTables.id, diningTables.version], inTenant(diningTables, tenantId, eq(diningTables.branchId, branchId)), [diningTables.id])
  const branch = db.select({ state: sql`json_array(${branches.version}, ${branches.pausedUntil}, ${tables})` })
    .from(branches).where(byId(branches, tenantId, branchId))
  return sql<string>`(${branch})`
}
