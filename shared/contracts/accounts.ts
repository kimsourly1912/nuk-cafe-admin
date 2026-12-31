import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { nameSchema, nullableString, optionalEnumParam, optionalParam, pageQuerySchema, pageSchema, pathIdParam, versionSchema, withPath } from './common'

/**
 * The platform console's Accounts (step P1, D187): super admins see every registered account and
 * can ban it, sign it out everywhere or give it a temporary password. An account is identity only:
 * its name, email and sign-in facts, and the cafes it works in. Never the cafes a customer has
 * ordered from or has a profile in (D186): that is order data.
 */

export const ACCOUNT_KINDS = ['owner', 'staff', 'customer', 'superadmin', 'banned'] as const
export type AccountKind = typeof ACCOUNT_KINDS[number]

/** `GET /api/platform/accounts`: guests never appear. */
export const accountListQuerySchema = v.object({
  ...pageQuerySchema,
  search: optionalParam(v.pipe(v.string(), v.trim(), v.maxLength(100))),
  kind: optionalEnumParam(ACCOUNT_KINDS),
})
export type AccountListQuery = v.InferOutput<typeof accountListQuerySchema>

export const ACCOUNT_REASON_MAX = 500

/** Why a super admin acted: kept in the platform's audit log, never shown to the account. */
const reasonSchema = nameSchema(ACCOUNT_REASON_MAX, 'Reason')

/**
 * `POST …/accounts/{id}/ban`: `until` ends the ban by itself (Better Auth lifts it at the next
 * sign-in after it); without it the ban lasts until someone unbans the account.
 */
export const banAccountSchema = v.object({
  version: versionSchema,
  reason: reasonSchema,
  until: v.optional(v.nullable(v.pipe(v.string(), v.isoTimestamp('Must be a date and time')))),
})
export type BanAccountInput = v.InferOutput<typeof banAccountSchema>

export const unbanAccountSchema = v.object({ version: versionSchema })
export type UnbanAccountInput = v.InferOutput<typeof unbanAccountSchema>

export const accountPasswordSchema = v.object({ version: versionSchema, reason: reasonSchema })
export type AccountPasswordInput = v.InferOutput<typeof accountPasswordSchema>

/**
 * `POST …/accounts/{id}/two-factor-off` (QA1, D245, D247): someone who lost both the authenticator and
 * the backup codes. `reason`: how the platform team made sure it's really them (kept in Activity).
 */
export const turnOffTwoFactorSchema = v.object({ version: versionSchema, reason: reasonSchema })
export type TurnOffTwoFactorInput = v.InferOutput<typeof turnOffTwoFactorSchema>

export type AccountCafeRole = 'owner' | 'staff'

/** A cafe the account works in. */
export const accountCafeAccessSchema = v.object({
  id: v.string(),
  name: v.string(),
  slug: v.string(),
  role: v.picklist(['owner', 'staff']),
  /** An owner who is the cafe's only owner able to sign in: banning them leaves it without one. */
  onlyActiveOwner: v.boolean(),
})
export type AccountCafeAccess = v.InferOutput<typeof accountCafeAccessSchema>

export const accountBanSchema = v.object({
  reason: nullableString,
  /** `null`: until unbanned. */
  until: nullableString,
})
export type AccountBan = v.InferOutput<typeof accountBanSchema>

export const platformAccountSummarySchema = v.object({
  id: v.string(),
  name: v.string(),
  email: v.string(),
  emailVerified: v.boolean(),
  isSuperadmin: v.boolean(),
  /** How many cafes it owns, and works in as staff. */
  ownerOf: v.number(),
  staffOf: v.number(),
  /** The ban in force now. */
  ban: v.nullable(accountBanSchema),
  /** A timed ban that has ended, kept until the person signs in again or is banned again. */
  endedBan: v.nullable(accountBanSchema),
  createdAt: v.string(),
})
export type PlatformAccountSummary = v.InferOutput<typeof platformAccountSummarySchema>

export const platformAccountDetailSchema = v.object({
  ...platformAccountSummarySchema.entries,
  cafes: v.array(accountCafeAccessSchema),
  /** Must choose a new password at the next sign-in (a temporary one is set). */
  mustChangePassword: v.boolean(),
  /** Signs in with a code from an authenticator app too (D188, D242). */
  twoFactorEnabled: v.boolean(),
  /** Sessions still open, and the latest activity among them. */
  activeSessions: v.number(),
  lastActiveAt: nullableString,
  /** Send it back with every change (409 when someone changed the account meanwhile). */
  version: v.number(),
})
export type PlatformAccountDetail = v.InferOutput<typeof platformAccountDetailSchema>

export const accountTemporaryPasswordSchema = v.object({
  account: platformAccountDetailSchema,
  /** Shown once; only its hash is kept. */
  temporaryPassword: v.string(),
})
export type AccountTemporaryPassword = v.InferOutput<typeof accountTemporaryPasswordSchema>

const accountPath = { userId: pathIdParam }
const ACCOUNTS = ['Platform: accounts']

/** The platform console's Accounts (`/api/platform/accounts`, D187). */
export const platformAccountsContract = {
  list: oc
    .route({ method: 'GET', path: '/platform/accounts', tags: ACCOUNTS, summary: 'Registered accounts, newest first' })
    .input(accountListQuerySchema)
    .output(pageSchema(platformAccountSummarySchema)),
  get: oc
    .route({ method: 'GET', path: '/platform/accounts/{userId}', tags: ACCOUNTS, summary: 'One account' })
    .input(v.object(accountPath))
    .output(platformAccountDetailSchema),
  ban: oc
    .route({ method: 'POST', path: '/platform/accounts/{userId}/ban', tags: ACCOUNTS, summary: 'Ban an account' })
    .input(withPath(accountPath, banAccountSchema))
    .output(platformAccountDetailSchema),
  unban: oc
    .route({ method: 'POST', path: '/platform/accounts/{userId}/unban', tags: ACCOUNTS, summary: 'Lift a ban' })
    .input(withPath(accountPath, unbanAccountSchema))
    .output(platformAccountDetailSchema),
  signOut: oc
    .route({ method: 'POST', path: '/platform/accounts/{userId}/sign-out', tags: ACCOUNTS, summary: 'End every session the account has' })
    .input(v.object(accountPath))
    .output(platformAccountDetailSchema),
  temporaryPassword: oc
    .route({ method: 'POST', path: '/platform/accounts/{userId}/temporary-password', tags: ACCOUNTS, summary: 'Set a temporary password, returned once', description: 'Needs a fresh password confirmation (D246).' })
    .input(withPath(accountPath, accountPasswordSchema))
    .output(accountTemporaryPasswordSchema),
  turnOffTwoFactor: oc
    .route({ method: 'POST', path: '/platform/accounts/{userId}/two-factor-off', tags: ACCOUNTS, summary: 'Turn off two-step sign-in', description: 'Needs a fresh password confirmation (D246).' })
    .input(withPath(accountPath, turnOffTwoFactorSchema))
    .output(platformAccountDetailSchema),
}
