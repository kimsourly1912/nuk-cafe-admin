import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam } from './common'
import { sessionPlanSchema } from './plans'

/**
 * `GET /c/<slug>/admin/me`: the signed-in admin, for the admin app (D52). The cafe's owners use the
 * admin app; branch managers and staff get 403 (their screens are the counter's).
 */
export type AdminSession = v.InferOutput<typeof adminSessionSchema>

/** Better Auth's limits (`minPasswordLength` / `maxPasswordLength` defaults). */
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 128

export const newPasswordSchema = v.pipe(
  v.string(),
  v.minLength(PASSWORD_MIN, `At least ${PASSWORD_MIN} characters`),
  v.maxLength(PASSWORD_MAX, `At most ${PASSWORD_MAX} characters`),
)

/**
 * `GET /api/password-ranges/{prefix}` (D210): the leaked-password list's entries whose SHA-1 starts
 * with these 5 hex characters, so a new-password field can say "Not easy to guess" while typing.
 * Only the hash's first 5 characters leave the browser (Have I Been Pwned's k-anonymity); the
 * browser compares the rest itself. Advisory: Better Auth checks again when the password is saved.
 */
export const passwordRangePrefixSchema = v.pipe(
  v.string(),
  v.regex(/^[0-9a-f]{5}$/i, 'Five hexadecimal characters'),
  v.toUpperCase(),
)

export const passwordRangeSchema = v.object({
  /** The other 35 characters of each leaked password's SHA-1, upper case. */
  suffixes: v.array(v.string()),
})
export type PasswordRange = v.InferOutput<typeof passwordRangeSchema>

/**
 * `GET /api/counter/me`: the signed-in staff member, for the counter app (step 6.3b, D102): the
 * branches they work at (every active branch for a platform admin). Answers while a temporary
 * password is in place, like `/admin/me`, so the app can ask for a new one. A customer with no
 * branch is 403 `NOT_STAFF`.
 */
export type CounterSession = v.InferOutput<typeof counterSessionSchema>

export const counterSessionSchema = v.object({
  userId: v.string(),
  email: v.string(),
  name: v.string(),
  mustChangePassword: v.boolean(),
  /** Two-step sign-in is on for this account (D242): the account security page's state. */
  twoFactorEnabled: v.boolean(),
  /**
   * `permissions`: what the session may do at that branch, as `resource:action` (`table:manage`); an
   * owner's are all of them (D240). For the app to show only what opens: the server checks every
   * request itself. `locked`: over the cafe's plan (D328), so its counter only finishes the orders it
   * already has.
   */
  branches: v.array(v.object({ id: v.string(), name: v.string(), role: v.picklist(['admin', 'manager', 'staff']), permissions: v.array(v.string()), locked: v.boolean() })),
  /** Which paid features the cafe's plan includes now (D328), nothing else about it. */
  plan: v.pick(sessionPlanSchema, ['features']),
})

/** The counter's session check (`GET /c/{slug}/counter/me`, D102): answers on a temporary password too. */
export const counterSessionContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/counter/me', tags: ['Counter: session'], summary: 'The signed-in staff member and their branches' })
    .input(v.object({ slug: cafeSlugParam }))
    .output(counterSessionSchema),
}

export const adminSessionSchema = v.object({
  userId: v.string(),
  email: v.string(),
  name: v.string(),
  /** `support`: a super admin's read-only visit, allowed by the cafe's owner (P5, D193). */
  role: v.picklist(['admin', 'support']),
  /**
   * The actions this account may take, as `resource:action` (`menu:write`, `staff:create`). For
   * hiding UI only: the server checks every request itself.
   */
  permissions: v.array(v.string()),
  /**
   * Still on a temporary password: every other admin route answers 403
   * `PASSWORD_CHANGE_REQUIRED` until it's changed, and the app shows the change-password page.
   */
  mustChangePassword: v.boolean(),
  /** Two-step sign-in is on for this account (D188, D242): the account security page's state. */
  twoFactorEnabled: v.boolean(),
  /** During a support visit: when the visit and the owner's permission end. */
  support: v.optional(v.object({ tenantId: v.string(), visitExpiresAt: v.string(), grantExpiresAt: v.string() })),
  /** Platform support is allowed until then (the owners' banner); `null` when it isn't. */
  supportAllowedUntil: v.nullable(v.string()),
  /** What the cafe's plan includes now (D328). */
  plan: sessionPlanSchema,
})

/**
 * The admin's session check (`GET /c/{slug}/admin/me`, D52): answers on a temporary password too,
 * a day from sign-in at most (D243), and a support visit's read-only session (D193).
 */
export const adminSessionContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/me', tags: ['Admin: session'], summary: 'The signed-in owner, or a support visit' })
    .input(v.object({ slug: cafeSlugParam }))
    .output(adminSessionSchema),
}
