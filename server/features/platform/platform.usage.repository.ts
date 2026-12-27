import { and, asc, eq, lt, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Db, Statement } from '#server/utils/batch'
import { requireAtMost } from '#server/utils/batch'
import { firstRow, inTenant } from '#server/utils/query'
import { usageDaily } from './platform.schema'
import type { UsageKind } from './platform.schema'

export interface UsageKey {
  tenantId: string
  /** The account or guest; SQL when the batch itself finds out who that is. */
  customerId: string | SQL<string>
  kind: UsageKind
  /** `YYYY-MM-DD`. */
  day: string
}

// --- Columns and conditions ---

const customerRows = (customerId: string | SQL<string>) => and(eq(usageDaily.scope, 'customer'), eq(usageDaily.scopeId, customerId))

const atKey = (key: UsageKey) =>
  inTenant(usageDaily, key.tenantId, customerRows(key.customerId), eq(usageDaily.day, key.day), eq(usageDaily.kind, key.kind))

const primaryKeyColumns = [usageDaily.scope, usageDaily.scopeId, usageDaily.tenantId, usageDaily.day, usageDaily.kind]

// --- Reads ---

export async function usageCount(db: Db, key: UsageKey): Promise<number> {
  const row = await firstRow(db.select({ count: usageDaily.count }).from(usageDaily).where(atKey(key)))
  return row?.count ?? 0
}

// --- Write statements ---

/**
 * Adds one, then stops the batch when that makes more than `limit`. SQLite runs one batch at a
 * time, so of two requests for the last place the second sees the first one's count.
 */
export function countUsageStatements(db: Db, key: UsageKey, limit: number): Statement[] {
  const { tenantId, customerId, kind, day } = key
  return [
    db.insert(usageDaily)
      .values({ scope: 'customer', scopeId: customerId, tenantId, day, kind, count: 1 })
      .onConflictDoUpdate({ target: primaryKeyColumns, set: { count: sql`${usageDaily.count} + 1` } }),
    requireAtMost(db, sql`${db.select({ count: usageDaily.count }).from(usageDaily).where(atKey(key))}`, limit),
  ]
}

/** Across cafes: adds a guest's counts to the account their orders joined, then removes the guest's. */
export function joinUsageStatements(db: Db, guestId: string, accountId: string): Statement[] {
  return [
    db.insert(usageDaily)
      .select(db.select({
        scope: usageDaily.scope,
        scopeId: sql<string>`${accountId}`.as('scope_id'),
        tenantId: usageDaily.tenantId,
        day: usageDaily.day,
        kind: usageDaily.kind,
        count: usageDaily.count,
      }).from(usageDaily).where(customerRows(guestId)))
      .onConflictDoUpdate({ target: primaryKeyColumns, set: { count: sql`${usageDaily.count} + excluded.count` } }),
    deleteUsageStatement(db, guestId),
  ]
}

/** Across cafes: everything counted for this account or guest. */
export function deleteUsageStatement(db: Db, customerId: string): Statement {
  return db.delete(usageDaily).where(customerRows(customerId))
}

// --- Background-task writes ---

/** Across cafes: at most `limit` counts of days before `day`, using usage_daily_day_idx. */
export async function deleteUsageBefore(db: Db, day: string, limit: number): Promise<number> {
  // The key has five columns, so the bounded set is chosen by SQLite's own row id.
  const chosen = db.select({ row: sql`rowid` }).from(usageDaily).where(lt(usageDaily.day, day)).orderBy(asc(usageDaily.day)).limit(limit)
  const removed = await db.delete(usageDaily).where(sql`rowid in ${chosen}`).returning({ day: usageDaily.day })
  return removed.length
}
