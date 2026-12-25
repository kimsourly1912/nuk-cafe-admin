import { sql } from 'drizzle-orm'
import type { Db } from '#server/utils/batch'

/**
 * How many bytes the database holds, or `null` where it doesn't say (local SQLite). D1 adds its size
 * to every answer (`meta.size_after`), so the smallest query is enough: no other service or secret.
 */
export async function databaseSize(db: Db): Promise<number | null> {
  const answer = await db.run(sql`select 1`) as { meta?: { size_after?: unknown } }
  const size = answer.meta?.size_after
  return typeof size === 'number' ? size : null
}
