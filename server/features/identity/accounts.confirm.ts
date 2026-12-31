import type { Db } from '#server/utils/batch'
import { isStaleWrite } from '#server/utils/batch'
import * as repo from './accounts.repository'
import { emailConfirmed } from './staff.repository'

/** Confirming an account's email (D316), from Better Auth's hooks in `identity.auth.ts`. */

/**
 * After a password reset by email. Changes nothing for an account confirmed already. Better Auth
 * saved the new password a moment before; `hashedPassword` hashes it again for this batch, so the person's
 * own password is the account's when the email becomes confirmed, whatever happened in between.
 */
export async function confirmByReset(db: Db, userId: string, hashedPassword: () => Promise<string>): Promise<void> {
  if (await emailConfirmed(db, userId)) return
  await db.batch(repo.confirmByResetStatements(db, userId, await hashedPassword(), new Date()))
}

/** With the emailed link, as the session's own account; false while its password is temporary, or the session ended. */
export async function confirmByLink(db: Db, userId: string, sessionId: string): Promise<boolean> {
  try {
    await db.batch(repo.confirmByLinkStatements(db, userId, sessionId, new Date()))
    return true
  }
  catch (error) {
    if (isStaleWrite(error)) return false
    throw error
  }
}
