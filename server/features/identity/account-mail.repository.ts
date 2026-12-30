import { and, eq, gt } from 'drizzle-orm'
import { verification } from '#server/db/tables'
import { outboxStatement } from '#server/features/platform'
import type { Db, Statement } from '#server/utils/batch'
import { requireAtMost } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

/** Account emails of one kind to one address in an hour (owner, D327). A reset link works for an hour too, so its owner always has one that works. */
export const MAX_ACCOUNT_MAILS_PER_HOUR = 3
const HOUR = 60 * 60 * 1000

/**
 * The receiver as the count names it: a keyed hash, so no readable address is stored a second time
 * and none can be found by guessing. Upper and lower case are one address.
 */
async function receiverKey(secret: string, kind: string, to: string): Promise<string> {
  const encoder = new TextEncoder()
  // Only the dev server runs without a secret (Better Auth refuses to elsewhere), and HMAC takes no empty key.
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret || 'development'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const signature = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(to.trim().toLowerCase())))
  return `account-mail:${kind}:${Array.from(signature, byte => byte.toString(16).padStart(2, '0')).join('')}`
}

export interface AccountMail {
  kind: string
  to: string
  url: string
}

/**
 * Across cafes: an account's emails are the platform's. Queues one and counts it for its receiver,
 * in one batch that applies nothing past the limit, two at once included. The counts are rows of Better Auth's `verification` table, each valid
 * for an hour; Better Auth looks up only identifiers of its own and deletes the expired rows. Not its
 * `rate_limit` table: it clears that by its own, shorter windows.
 */
export async function accountMailStatements(db: Db, secret: string, mail: AccountMail, now: Date): Promise<[Statement, ...Statement[]]> {
  const { kind, to, url } = mail
  const identifier = await receiverKey(secret, kind, to)
  return [
    db.insert(verification).values({ id: newId(), identifier, value: 'sent', expiresAt: new Date(now.getTime() + HOUR), createdAt: now, updatedAt: now }),
    requireAtMost(db, db.$count(verification, and(eq(verification.identifier, identifier), gt(verification.expiresAt, now))), MAX_ACCOUNT_MAILS_PER_HOUR),
    // Account emails are the platform's, not a cafe's (D138).
    outboxStatement(db, null, kind, { to, url }),
  ]
}
