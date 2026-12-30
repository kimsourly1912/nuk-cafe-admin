import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { nullableString, optionalEnumParam, optionalParam, pageQuerySchema, pageSchema } from './common'
import { planValuesSchema } from './plans'
import { cafeRefSchema, tenantCountsSchema } from './tenants'

/**
 * The platform console's Overview and Activity (step P3, D191). The Overview is counts only (D186:
 * never a cafe's contents). Activity is what the platform team did: the audit rows the console
 * writes, never a cafe's own staff's rows, even under the `tenant.*` names (an owner's
 * `tenant.profile.update`).
 */

/** Every action the console writes (D142, D187, D189), and the seed task's grant. Nothing else is Activity. */
export const PLATFORM_ACTIONS = [
  'tenant.create',
  'tenant.suspend',
  'tenant.resume',
  'tenant.slug.change',
  'tenant.owner.add',
  'tenant.owner.remove',
  'tenant.owner.transfer',
  'tenant.notes.update',
  'tenant.support.open',
  'tenant.support.close',
  'platform.account.ban',
  'platform.account.unban',
  'platform.account.sign-out',
  'platform.account.password.temporary',
  'platform.account.two-factor.off',
  'platform.superadmin.grant',
  // Cafe requests (D288): the platform team's decisions and corrections.
  'platform.cafe_request.update',
  'platform.cafe_request.approve',
  'platform.cafe_request.reject',
  // Cafe plans (D328).
  'tenant.plan.change',
] as const
export type PlatformAction = typeof PLATFORM_ACTIONS[number]

const isoDate = v.pipe(v.string(), v.isoDate('A date like 2026-10-19'))

/**
 * `GET /api/platform/activity`: newest first. `from` and `to` are dates in the platform's time
 * zone, both included.
 */
export const activityQuerySchema = v.pipe(v.object({
  ...pageQuerySchema,
  actorId: optionalParam(v.pipe(v.string(), v.uuid())),
  tenantId: optionalParam(v.pipe(v.string(), v.maxLength(64))),
  action: optionalEnumParam(PLATFORM_ACTIONS),
  from: optionalParam(isoDate),
  to: optionalParam(isoDate),
}), v.check(query => !query.from || !query.to || query.from <= query.to, 'The start must not be after the end'))
export type ActivityQuery = v.InferOutput<typeof activityQuerySchema>

export const activityPersonSchema = v.object({
  id: v.string(),
  /** `null` when the account can't be found any more. */
  name: nullableString,
  email: nullableString,
})
export type ActivityPerson = v.InferOutput<typeof activityPersonSchema>

/** The facts of an entry the console shows; only these keys of the audit row's metadata. */
export const activityDetailsSchema = v.object({
  reason: v.optional(nullableString),
  /** An address change. */
  from: v.optional(v.string()),
  to: v.optional(v.string()),
  /** A ban's end; `null`: until unbanned. */
  until: v.optional(nullableString),
  /** Notes fields changed (never their values). */
  fields: v.optional(v.array(v.string())),
  /** The owner added was a new account. */
  newAccount: v.optional(v.boolean()),
  /** The owner removed kept their branch roles. */
  staysStaff: v.optional(v.boolean()),
  /** A plan before and after the change, and what the super admin wrote about it (D328). */
  plan: v.optional(v.object({ from: planValuesSchema, to: planValuesSchema })),
  note: v.optional(v.string()),
})
export type ActivityDetails = v.InferOutput<typeof activityDetailsSchema>

export const activityEntrySchema = v.object({
  id: v.string(),
  at: v.string(),
  action: v.picklist(PLATFORM_ACTIONS),
  /** `null`: the system (the seed task). */
  actor: v.nullable(activityPersonSchema),
  /** The cafe acted on, for `tenant.*`. */
  cafe: v.nullable(cafeRefSchema),
  /** The account acted on: the banned account, the owner added or removed, the new owner of a transfer. */
  account: v.nullable(activityPersonSchema),
  /** A transfer's previous owner. */
  previousOwner: v.nullable(activityPersonSchema),
  details: activityDetailsSchema,
})
export type ActivityEntry = v.InferOutput<typeof activityEntrySchema>

/** `GET /api/platform/overview`: counts only. */
export const platformOverviewSchema = v.object({
  cafes: tenantCountsSchema,
  /** Created since the first of this month, in the platform's time zone. */
  newCafesThisMonth: v.number(),
  /** Active cafes with no order placed in the last 7 days. */
  quietCafes: v.number(),
  /** Cafes with no owner who can sign in (D189). */
  noActiveOwner: v.number(),
  /** Registered accounts banned now. */
  bannedAccounts: v.number(),
  /** The platform's time zone the month starts in. */
  timeZone: v.string(),
})
export type PlatformOverview = v.InferOutput<typeof platformOverviewSchema>

/** The console's Overview (counts only) and Activity (D191). */
export const platformOverviewContract = {
  get: oc
    .route({ method: 'GET', path: '/platform/overview', tags: ['Platform: overview'], summary: 'Counts across the platform' })
    .output(platformOverviewSchema),
}

export const platformActivityContract = {
  list: oc
    .route({ method: 'GET', path: '/platform/activity', tags: ['Platform: activity'], summary: 'What the platform team did, newest first' })
    .input(activityQuerySchema)
    .output(pageSchema(activityEntrySchema)),
}
