import { and, asc, eq, exists, gt, gte, inArray, isNull, lt, not, or, sql } from 'drizzle-orm'
import type { SQL, SQLWrapper } from 'drizzle-orm'
import type { Db, Statement } from '#server/utils/batch'
import { account, session, user } from '#server/db/tables'
import { notWalkIn } from './walk-in'

/** The name an emptied guest keeps (Better Auth's own for a new guest, D156). */
export const EMPTIED_GUEST_NAME = 'Guest'

/**
 * A guest (D156) nobody has used since `cutoff`, not emptied yet: last changed before it (made, or
 * a name given at an order), and no session used since (Better Auth moves a session's
 * `updated_at` at most daily while it's used: `updateAge`). Orders are the orders feature's: the service
 * asks it. Also the write's guard, so a guest used between the read and the write stays.
 */
function idleGuest(db: Db, cutoff: Date): SQL {
  return and(
    // The condition of `user_guests_idx` (migration 0073), written out so SQLite can use it (D322).
    sql`${user.isAnonymous} = 1 and ${user.anonymizedAt} is null`,
    // A cafe's walk-in account is nobody's: emptying it would clear the names on its counter orders (D340).
    notWalkIn,
    lt(user.updatedAt, cutoff),
    not(exists(db.select({ id: session.id }).from(session).where(and(eq(session.userId, user.id), gte(session.updatedAt, cutoff))))),
  )!
}

/** A subquery of user ids, from the feature that knows them. */
export type UserIdsQuery = SQLWrapper

export interface GuestCursor {
  updatedAt: Date
  id: string
}

/**
 * Across cafes: a guest is a person's (D156). The next idle guests after `after`, oldest change
 * first. Uses `user_guests_idx`: guests not emptied yet, by their last change.
 */
export function idleGuests(db: Db, cutoff: Date, after: GuestCursor | null, limit: number): Promise<GuestCursor[]> {
  const next = after ? or(gt(user.updatedAt, after.updatedAt), and(eq(user.updatedAt, after.updatedAt), gt(user.id, after.id))) : undefined
  return db.select({ id: user.id, updatedAt: user.updatedAt }).from(user)
    .where(and(idleGuest(db, cutoff), next))
    .orderBy(asc(user.updatedAt), asc(user.id))
    .limit(limit)
}

/**
 * Empties the guests an account used before it, as part of its deletion (D237): the name (and with
 * `anonymized_at` the saved checkout names), sessions and sign-ins. `guests` are subqueries of user
 * ids, read when the batch commits. Never a registered account.
 */
export function emptyLinkedGuestsStatements(db: Db, guests: UserIdsQuery[], now: Date): Statement[] {
  const linked = and(eq(user.isAnonymous, true), or(...guests.map(ids => inArray(user.id, ids))))
  const ids = db.select({ id: user.id }).from(user).where(linked)
  return [
    db.update(user).set({ name: EMPTIED_GUEST_NAME, anonymizedAt: now, updatedAt: now }).where(and(linked, isNull(user.anonymizedAt))),
    db.delete(session).where(inArray(session.userId, ids)),
    db.delete(account).where(inArray(account.userId, ids)),
  ]
}

/**
 * Empties these guests (at most `IDS_PER_STATEMENT`), each only if still idle: the name becomes
 * "Guest", setting `anonymized_at` clears saved checkout names through the database trigger, and
 * its sessions (address, browser) and sign-ins are removed. The row stays because
 * orders reference it (`restrict`). The update returns the ids it emptied; the deletes follow it.
 */
export function emptyGuestsStatements(db: Db, ids: string[], cutoff: Date, now: Date): [Statement, ...Statement[]] {
  const emptiedNow = db.select({ id: user.id }).from(user).where(and(inArray(user.id, ids), eq(user.anonymizedAt, now)))
  return [
    db.update(user).set({ name: EMPTIED_GUEST_NAME, anonymizedAt: now, updatedAt: now })
      .where(and(inArray(user.id, ids), idleGuest(db, cutoff)))
      .returning({ id: user.id }),
    db.delete(session).where(inArray(session.userId, emptiedNow)),
    db.delete(account).where(inArray(account.userId, emptiedNow)),
  ]
}
