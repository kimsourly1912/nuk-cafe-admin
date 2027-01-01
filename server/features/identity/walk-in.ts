import { like, not } from 'drizzle-orm'
import type { Db, Statement } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { user } from '#server/db/tables'

/** What the counter shows for an order without a typed name. */
export const WALK_IN_NAME = 'Customer'

/** No person's account can have it: their ids are random letters and digits, or a UUID. */
const WALK_IN_ID_PREFIX = 'walk-in-'

/**
 * The cafe's walk-in account (D340): the customer of every order its staff make at the counter, since
 * an order must name an account. Nobody's: it has no password or provider to sign in with, it's banned
 * without an end, and it isn't a member. Anonymous, so no list, count or staff choice shows it.
 *
 * `statement` makes it when it's missing, in the batch of the order that needs it. The id follows from
 * the cafe, so two first orders at once make one account. Its address is random and can't receive
 * mail: nobody can sign up with it first, or ask for a password reset.
 */
export function walkInAccount(db: Db, tenantId: string): { id: string, statement: Statement } {
  const id = `${WALK_IN_ID_PREFIX}${tenantId}`
  return {
    id,
    statement: db.insert(user).values({
      id,
      name: WALK_IN_NAME,
      email: `${id}-${newId()}@walk-in.invalid`.toLowerCase(),
      emailVerified: false,
      isAnonymous: true,
      banned: true,
      banReason: 'Walk-in orders',
    }).onConflictDoNothing({ target: user.id }),
  }
}

/** Leaves the walk-in accounts out of a job about people. */
export const notWalkIn = not(like(user.id, `${WALK_IN_ID_PREFIX}%`))
