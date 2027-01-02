/**
 * The plans a cafe can be on (D328, docs/plans/cafe-plans.md): the one place their limits, features
 * and prices are written. Prices are for people to read: no server rule may depend on one.
 *
 * Apart from the schemas, like `order-values.ts` (D309): the home page and every page's error handling
 * read these, and `plans.ts`, which exports them too, brings the validation library with it.
 */

/** The most branches any cafe can have, whatever its plan (D197). The database checks it too. */
export const MAX_BRANCHES = 10

export const PLAN_IDS = ['free', 'regular', 'business'] as const
export type PlanId = typeof PLAN_IDS[number]

export const PLAN_FEATURES = ['promotions', 'stampCard', 'telegramAlerts', 'fullReports'] as const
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

/**
 * Over the limits of the plan that applies now, so locked until a renewal or until there is room
 * (D328). Worked out at each request, never stored. The messages never name a price.
 */
export const BRANCH_LOCKED = 'BRANCH_LOCKED'
export const STAFF_LOCKED = 'STAFF_LOCKED'

/** `extra_days`: past the last paid day, the same plan still applies. `ended`: Free's rules apply. */
export const PLAN_STATES = ['active', 'extra_days', 'ended'] as const
export type PlanState = typeof PLAN_STATES[number]

/** "Ending soon" starts this many days before the end, the last paid day included. */
export const ENDING_SOON_DAYS = 7

/** From this many paid orders in a month, Free's owner is reminded of the limit. Orders never stop. */
export const ORDERS_REMINDER_FROM = 240
