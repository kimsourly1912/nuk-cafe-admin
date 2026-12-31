import { and, eq, sql } from 'drizzle-orm'
import { organization } from '#server/db/tables'
import { activeCafe } from '#server/features/tenants'
import type { Db, Statement } from '#server/utils/batch'
import { requireCount } from '#server/utils/batch'

const databaseNow = sql<number>`cast(unixepoch('subsecond') * 1000 as integer)`

async function readDatabaseNow(db: Db): Promise<number> {
  const [row] = await db.select({ now: databaseNow }).from(sql`(select 1)`)
  return row!.now
}

export function checkoutCafeGuard(db: Db, tenantId: string): Statement {
  return requireCount(db, db.$count(organization, and(eq(organization.id, tenantId), activeCafe)), 1)
}

/** Database time avoids extending a deadline with Worker/D1 clock skew. */
export async function checkoutClock(db: Db, at?: Date): Promise<{ at: Date, guard: Statement, readNow: () => Promise<Date> }> {
  const started = await readDatabaseNow(db)
  const time = at ?? new Date(started)
  // Hours, last orders, availability windows and promotion dates change on minute boundaries.
  // An explicit test time uses the same elapsed database clock with a shifted logical origin.
  const remaining = 60_000 - (time.getTime() % 60_000)
  return {
    at: time,
    guard: requireCount(db, sql`select case when ${databaseNow} < ${started + remaining} then 1 else 0 end`, 1),
    readNow: async () => new Date(time.getTime() + await readDatabaseNow(db) - started),
  }
}

/** A database clock with an optional logical origin for deterministic service tests. */
export async function paymentClock(db: Db, at?: Date) {
  const started = await readDatabaseNow(db)
  const origin = at?.getTime() ?? started
  return {
    at: new Date(origin),
    now: sql<number>`${databaseNow} - ${started} + ${origin}`,
    readNow: async () => new Date(origin + await readDatabaseNow(db) - started),
  }
}
