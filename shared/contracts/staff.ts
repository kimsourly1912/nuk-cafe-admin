import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, idempotent, idSchema, nameSchema, optionalEnumParam, optionalParam, pageQuerySchema, pageSchema, pathIdParam, versionSchema, withPath, withPathPipe } from './common'

/**
 * Staff management (`/api/admin/staff`, D49). A staff member is an account with access: the
 * platform `admin` role and/or a role in one or more branches. Taking all access away ("disable")
 * leaves a plain customer account.
 */

export const BRANCH_ROLES = ['manager', 'staff'] as const
export type BranchRoleName = typeof BRANCH_ROLES[number]

/** List filter: `admin` matches platform admins; `manager` / `staff` match branch roles. */
export const STAFF_ROLE_FILTERS = ['admin', 'manager', 'staff'] as const

export const MAX_MEMBERSHIPS = 50

const membershipSchema = v.object({
  branchId: idSchema,
  role: v.picklist(BRANCH_ROLES, 'Must be manager or staff'),
})

const accessEntries = {
  admin: v.boolean(),
  memberships: v.pipe(
    v.array(membershipSchema),
    v.maxLength(MAX_MEMBERSHIPS, `At most ${MAX_MEMBERSHIPS} branches`),
    v.check(list => new Set(list.map(m => m.branchId)).size === list.length, 'Each branch can be listed only once'),
  ),
}

/** Reported on `memberships` when a person would have no access at all. */
const NO_ACCESS = 'Make them an admin or give them a role in at least one branch'

export const createStaffSchema = v.pipe(
  v.object({
    name: nameSchema(100),
    email: v.pipe(v.string(), v.trim(), v.toLowerCase(), v.email('Must be a valid email address'), v.maxLength(254)),
    ...accessEntries,
  }),
  v.forward(
    v.partialCheck([['admin'], ['memberships']], input => input.admin || input.memberships.length > 0, NO_ACCESS),
    ['memberships'],
  ),
)
export type CreateStaffInput = v.InferOutput<typeof createStaffSchema>

/** Replaces all of the person's access. `version` is the one read (409 when stale). */
export const updateStaffAccessSchema = v.pipe(
  v.object({ version: versionSchema, ...accessEntries }),
  v.forward(
    v.partialCheck([['admin'], ['memberships']], input => input.admin || input.memberships.length > 0, NO_ACCESS),
    ['memberships'],
  ),
)
export type UpdateStaffAccessInput = v.InferOutput<typeof updateStaffAccessSchema>

export const disableStaffSchema = v.object({ version: versionSchema })
export type DisableStaffInput = v.InferOutput<typeof disableStaffSchema>

/** `POST /api/admin/staff/{userId}/reset-password`: the version the admin saw. */
export const resetStaffPasswordSchema = v.object({ version: versionSchema })
export type ResetStaffPasswordInput = v.InferOutput<typeof resetStaffPasswordSchema>

export const staffListQuerySchema = v.object({
  ...pageQuerySchema,
  search: optionalParam(v.pipe(v.string(), v.trim(), v.maxLength(100))),
  branchId: optionalParam(idSchema),
  role: optionalEnumParam(STAFF_ROLE_FILTERS),
})
export type StaffListQuery = v.InferOutput<typeof staffListQuerySchema>

export type StaffMembership = v.InferOutput<typeof staffMembershipSchema>

export type StaffMember = v.InferOutput<typeof staffMemberSchema>

export type CreatedStaff = v.InferOutput<typeof createdStaffSchema>

/**
 * A staff member's new temporary password (step 10.1): shown to the admin **once**, like a new
 * account's. The person chooses their own at their next sign-in; every session they had ended.
 */
export type StaffPasswordReset = v.InferOutput<typeof staffPasswordResetSchema>

// --- Response schemas (D291) ---

export const staffMembershipSchema = v.object({
  branchId: v.string(),
  branchName: v.string(),
  role: v.picklist(BRANCH_ROLES),
})

export const staffMemberSchema = v.object({
  id: v.string(),
  name: v.string(),
  email: v.string(),
  admin: v.boolean(),
  memberships: v.array(staffMembershipSchema),
  /** Still on the temporary password. */
  mustChangePassword: v.boolean(),
  /** Signs in with a code from an authenticator app too (two-step sign-in, D242). Shown, never changed here. */
  twoFactorEnabled: v.boolean(),
  /**
   * The account was made for this cafe (D316). `false`: the person had it before, or there is no
   * record; they reset their password by email.
   */
  createdHere: v.boolean(),
  /**
   * Made for this cafe and the person hasn't confirmed the email yet: an admin can give it a new
   * temporary password. Once they confirm, they reset it by email (D331).
   */
  awaitingConfirmation: v.boolean(),
  /** Over the staff limit of the cafe's plan (D328): they can't use the counter until there is room. Never an owner. */
  locked: v.boolean(),
  /**
   * When they last opened **this cafe's** admin or counter, to the hour (D248); `null`: not since it
   * was recorded. Never their sign-in at another cafe or as a customer.
   */
  lastActiveAt: v.nullable(v.string()),
  /** Send back on update/disable; changes whenever the account changes. */
  version: v.number(),
  createdAt: v.string(),
})

export const createdStaffSchema = v.object({
  staff: staffMemberSchema,
  /**
   * Shown to the admin **once**, to hand over; never stored in plain text. `null` when the email
   * already had an account: that person keeps their own password.
   */
  temporaryPassword: v.nullable(v.string()),
  /**
   * A retry with the same `Idempotency-Key` found the new account already made: the answer with its
   * password never arrived, and it can't be read again. Reset password gives a new one.
   */
  passwordLost: v.boolean(),
})

/**
 * A staff member's new temporary password (step 10.1): shown to the admin **once**, like a new
 * account's. The person chooses their own at their next sign-in; every session they had ended.
 */
export const staffPasswordResetSchema = v.object({
  staff: staffMemberSchema,
  temporaryPassword: v.string(),
})

const STAFF = ['Admin: staff']
const cafePath = { slug: cafeSlugParam }
const memberPath = { ...cafePath, userId: pathIdParam }

/**
 * The cafe's staff (D49): `staff:read`, `staff:create`, `staff:update`, `staff:disable`,
 * `staff:reset-password`. Giving someone admin access, and resetting a password, ask for the
 * password again (D246, 403 `CONFIRMATION_REQUIRED`).
 */
export const adminStaffContract = {
  list: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/staff', tags: STAFF, summary: 'The cafe\'s staff, filtered, a page' })
    .input(withPath(cafePath, staffListQuerySchema))
    .output(pageSchema(staffMemberSchema)),
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/staff/{userId}', tags: STAFF, summary: 'One staff member' })
    .input(v.object(memberPath))
    .output(staffMemberSchema),
  create: idempotent({ method: 'POST', path: '/c/{slug}/admin/staff', tags: STAFF, summary: 'Give an account access (a new one gets a temporary password)', description: 'Admin access asks for the password again (403 `CONFIRMATION_REQUIRED`). A retry never repeats the password (`passwordLost`). At most the plan\'s staff, and one owner (403 `PLAN_REQUIRED`, D328).', successStatus: 201 })
    .input(withPathPipe(cafePath, createStaffSchema))
    .output(createdStaffSchema),
  update: oc
    .route({ method: 'PATCH', path: '/c/{slug}/admin/staff/{userId}', tags: STAFF, summary: 'Replace a person\'s access', description: 'Making someone an admin who isn\'t one asks for the password again (403 `CONFIRMATION_REQUIRED`).' })
    .input(withPathPipe(memberPath, updateStaffAccessSchema))
    .output(staffMemberSchema),
  disable: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/staff/{userId}/disable', tags: STAFF, summary: 'Take all of a person\'s access (a plain customer account is left)', successStatus: 204 })
    .input(withPath(memberPath, disableStaffSchema))
    .output(v.undefined()),
  resetPassword: oc
    .route({ method: 'POST', path: '/c/{slug}/admin/staff/{userId}/reset-password', tags: STAFF, summary: 'A new temporary password, shown once; their sessions end', description: 'Needs a fresh password confirmation (403 `CONFIRMATION_REQUIRED`, D246). Only for an account made for this cafe (else 409 `STAFF_OWN_PASSWORD`) whose person hasn\'t confirmed the email yet (else 409 `STAFF_EMAIL_CONFIRMED`).' })
    .input(withPath(memberPath, resetStaffPasswordSchema))
    .output(staffPasswordResetSchema),
}
