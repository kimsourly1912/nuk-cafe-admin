import * as v from 'valibot'
import { MAX_BRANCHES } from './branches'
import { nullableString, optionalTextSchema } from './common'

/**
 * The plans a cafe can be on (D328, docs/plans/cafe-plans.md): the one place their limits, features
 * and prices are written. Prices are for people to read: no server rule may depend on one.
 */

export const PLAN_IDS = ['free', 'regular', 'business'] as const
export type PlanId = typeof PLAN_IDS[number]

export const PLAN_FEATURES = ['promotions', 'telegramAlerts', 'fullReports'] as const
export type PlanFeature = typeof PLAN_FEATURES[number]

export interface Plan {
  name: string
  /** US cents a month. Shown, never checked. */
  priceMinor: number
  branches: number
  /** Without the cafe's one owner; a second owner counts. The limit is this times the branches allowed. */
  staffPerBranch: number
  /** `null`: no limit. */
  ordersPerMonth: number | null
  features: readonly PlanFeature[]
}

export const PLANS = {
  free: { name: 'Free', priceMinor: 0, branches: 1, staffPerBranch: 2, ordersPerMonth: 300, features: [] },
  regular: { name: 'Regular', priceMinor: 299, branches: 1, staffPerBranch: 10, ordersPerMonth: null, features: PLAN_FEATURES },
  business: { name: 'Business', priceMinor: 499, branches: 3, staffPerBranch: 10, ordersPerMonth: null, features: PLAN_FEATURES },
} as const satisfies Record<PlanId, Plan>

/** US cents a month for each branch beyond Business's own. Shown, never checked. */
export const EXTRA_BRANCH_PRICE_MINOR = 199
/** Business only: `MAX_BRANCHES` stays the most any cafe can have. The database checks it too. */
export const MAX_EXTRA_BRANCHES = MAX_BRANCHES - PLANS.business.branches
/** Days after the last paid day in which the plan still applies. */
export const EXTRA_DAYS = 7

export interface PlanLimits {
  branches: number
  staff: number
  ordersPerMonth: number | null
}

/** What a plan allows. Extra branches bring their own staff places. */
export function planLimits(plan: PlanId, extraBranches: number): PlanLimits {
  const { branches, staffPerBranch, ordersPerMonth } = PLANS[plan]
  const allowed = branches + extraBranches
  return { branches: allowed, staff: staffPerBranch * allowed, ordersPerMonth }
}

/**
 * A cafe's plan doesn't include what was asked: 403 with this code, and `data.plan` says which
 * feature or limit, so the app can show the plans. The role is checked first (D328).
 */
export const PLAN_REQUIRED = 'PLAN_REQUIRED'
export type PlanNeed = { feature: PlanFeature } | { limit: 'branches' | 'staff', max: number }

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

/** `extra_days`: past the last paid day, the same plan still applies. `ended`: Free's rules apply. */
export const PLAN_STATES = ['active', 'extra_days', 'ended'] as const
export type PlanState = typeof PLAN_STATES[number]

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

/**
 * The Cafes list's plan filter. `ending`: the last 7 paid days and the 7 extra days. `ended`: after
 * them. `over_orders`: more paid orders this month than Free allows, whatever the plan.
 */
export const PLAN_FILTERS = ['ending', 'ended', 'over_orders'] as const
export type PlanFilter = typeof PLAN_FILTERS[number]
/** "Ending soon" starts this many days before the end, the last paid day included. */
export const ENDING_SOON_DAYS = 7
