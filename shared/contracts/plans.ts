import { oc } from '@orpc/contract'
import * as v from 'valibot'
import { cafeSlugParam, nullableString, optionalTextSchema } from './common'
import { MAX_EXTRA_BRANCHES, PLAN_FEATURES, PLAN_IDS, PLAN_STATES } from './plan-values'

export * from './plan-values'

/** The plans' schemas and the owner's plan route (D328). The plans themselves are in `plan-values.ts`. */

/** A calendar date that exists: `v.isoDate` alone lets 2027-02-31 through. */
const paidUntilSchema = v.pipe(
  v.string(),
  v.isoDate('A date like 2027-01-31'),
  v.check((date) => {
    const time = Date.parse(`${date}T00:00:00Z`)
    return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === date
  }, 'Not a date in the calendar'),
)

export const PLAN_NOTE_MAX = 200

/**
 * `PUT /api/platform/tenants/{id}/plan`: replaces the cafe's plan. `version` is the plan's own, not
 * the cafe's; 0 when the cafe has no plan row (it should: that is repaired by saving one).
 */
export const updateTenantPlanSchema = v.pipe(
  v.strictObject({
    version: v.pipe(v.number(), v.integer(), v.minValue(0)),
    plan: v.picklist(PLAN_IDS, 'Choose a plan'),
    /** The last paid day, in Phnom Penh, itself included. */
    paidUntil: v.nullable(paidUntilSchema),
    extraBranches: v.pipe(v.number('Must be a whole number'), v.integer('Must be a whole number'), v.minValue(0, 'Must be 0 or more'), v.maxValue(MAX_EXTRA_BRANCHES, `At most ${MAX_EXTRA_BRANCHES}`)),
    /** Kept in the platform's history, never shown to the cafe. */
    note: optionalTextSchema(PLAN_NOTE_MAX),
  }),
  v.forward(v.check(input => input.plan === 'free' || input.paidUntil !== null, 'A paid plan needs a date'), ['paidUntil']),
  v.forward(v.check(input => input.plan !== 'free' || input.paidUntil === null, 'Free has no end date'), ['paidUntil']),
  v.forward(v.check(input => input.plan === 'business' || input.extraBranches === 0, 'Only Business can have extra branches'), ['extraBranches']),
)
export type UpdateTenantPlanInput = v.InferOutput<typeof updateTenantPlanSchema>

/** What is stored of a plan: also the old and the new one in the history. */
export const planValuesSchema = v.object({
  plan: v.picklist(PLAN_IDS),
  paidUntil: nullableString,
  extraBranches: v.number(),
})
export type PlanValues = v.InferOutput<typeof planValuesSchema>

/** A cafe's plan as it is now, by the server's clock. */
export const tenantPlanSchema = v.object({
  ...planValuesSchema.entries,
  state: v.picklist(PLAN_STATES),
  /** The plan whose rules apply now: `free` once a paid one ended. */
  applies: v.picklist(PLAN_IDS),
  /** The last of the extra days; `null` on Free. */
  extraDaysUntil: nullableString,
  /**
   * The date to suggest when renewing: a month after the last paid day, or after today when it
   * ended. A plan paid to a month's last day is suggested the next month's last day.
   */
  renewUntil: v.string(),
  /** Send it back with the next change; 0 when the cafe has no plan row. */
  version: v.number(),
})
export type TenantPlan = v.InferOutput<typeof tenantPlanSchema>

/** What a workspace's session says of the plan, to show what isn't in it. The server checks each request itself. */
export const sessionPlanSchema = v.object({
  /** The plan whose rules apply now. */
  applies: v.picklist(PLAN_IDS),
  state: v.picklist(PLAN_STATES),
  features: v.array(v.picklist(PLAN_FEATURES)),
})
export type SessionPlan = v.InferOutput<typeof sessionPlanSchema>

/** The branches and people a plan locks (D328), with their names; the ones added last. Never an owner. */
export const planLocksSchema = v.object({
  branches: v.array(v.object({ id: v.string(), name: v.string() })),
  staff: v.array(v.object({ id: v.string(), name: v.string() })),
})
export type PlanLocks = v.InferOutput<typeof planLocksSchema>

/** `GET /api/platform/tenants/{id}/plan/preview`: what saving this plan now would lock. Nothing is saved. */
export const planPreviewQuerySchema = v.object({
  plan: v.picklist(PLAN_IDS, 'Choose a plan'),
  paidUntil: v.optional(paidUntilSchema),
  extraBranches: v.optional(v.pipe(v.string(), v.regex(/^\d{1,3}$/, 'Must be a whole number'), v.transform(Number), v.maxValue(MAX_EXTRA_BRANCHES, `At most ${MAX_EXTRA_BRANCHES}`)), '0'),
})
export type PlanPreviewQuery = v.InferOutput<typeof planPreviewQuerySchema>

/** The cafe's own plan page (D328): for its owners only. The platform's note about the plan is never in it. */
export const cafePlanSchema = v.object({
  ...v.omit(tenantPlanSchema, ['renewUntil', 'version']).entries,
  /** One of the last `ENDING_SOON_DAYS` paid days, today included. */
  endingSoon: v.boolean(),
  limits: v.object({ branches: v.number(), staff: v.number(), ordersPerMonth: v.nullable(v.number()) }),
  usage: v.object({
    /** Active branches. */
    branches: v.number(),
    /** As the limit counts them: everyone with access but one owner. */
    staff: v.number(),
    /** Paid since the 1st, in Phnom Penh. */
    paidOrdersThisMonth: v.number(),
  }),
  /** What is over the limits now and doesn't work until there is room or a bigger plan. */
  locked: planLocksSchema,
})
export type CafePlanOverview = v.InferOutput<typeof cafePlanSchema>

export const adminPlanContract = {
  get: oc
    .route({ method: 'GET', path: '/c/{slug}/admin/plan', tags: ['Admin: plan'], summary: 'The cafe\'s plan and what it uses', description: 'Owners only, never a support visit (D328).' })
    .input(v.object({ slug: cafeSlugParam }))
    .output(cafePlanSchema),
}

/**
 * The Cafes list's plan filter. `ending`: the last 7 paid days and the 7 extra days. `ended`: after
 * them. `over_orders`: more paid orders this month than Free allows, whatever the plan.
 */
export const PLAN_FILTERS = ['ending', 'ended', 'over_orders'] as const
export type PlanFilter = typeof PLAN_FILTERS[number]
