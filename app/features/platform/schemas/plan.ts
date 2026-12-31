import * as v from 'valibot'
import type { PlanFeature, PlanFilter, PlanId, PlanLocks, PlanState, PlanValues, TenantPlan, UpdateTenantPlanInput } from '#shared/contracts/plans'
import { EXTRA_BRANCH_PRICE_MINOR, EXTRA_DAYS, MAX_EXTRA_BRANCHES, PLAN_IDS, PLAN_NOTE_MAX, planLimits, PLANS } from '#shared/contracts/plans'
import type { TenantDetail, TenantUsage } from '#shared/contracts/tenants'
import { formatDate } from '~/utils/date-format'
import { formatMinor } from '~/utils/money'
import { pluralize, previewList } from '~/utils/text'

/** A cafe's plan in the console, in words, and its form (D328). What applies now comes from the server. */

/** A plan's day is the same in every time zone: "31 Dec 2027". */
const day = (date: string) => formatDate(`${date}T00:00:00Z`, { timeZone: 'UTC' })

export const planName = (plan: Pick<PlanValues, 'plan'>) => PLANS[plan.plan].name

/** "Free", "Business until 31 Dec 2027 with 2 extra branches". */
export function planText(plan: PlanValues): string {
  const until = plan.paidUntil ? ` until ${day(plan.paidUntil)}` : ''
  const extra = plan.extraBranches ? ` with ${pluralize(plan.extraBranches, ['extra branch', 'extra branches'])}` : ''
  return `${planName(plan)}${until}${extra}`
}

export const samePlan = (a: PlanValues, b: PlanValues) => a.plan === b.plan && a.paidUntil === b.paidUntil && a.extraBranches === b.extraBranches

/**
 * Whether `next` could allow less than `now`: fewer branches, staff, orders or features, or an earlier
 * last day. Such a plan can lock something, so it is saved only once the server said what.
 */
export function smallerPlan(next: PlanValues, now: PlanValues): boolean {
  const to = planLimits(next.plan, next.extraBranches)
  const from = planLimits(now.plan, now.extraBranches)
  const features: readonly PlanFeature[] = PLANS[next.plan].features
  return to.branches < from.branches
    || to.staff < from.staff
    || (to.ordersPerMonth ?? Infinity) < (from.ordersPerMonth ?? Infinity)
    || PLANS[now.plan].features.some(feature => !features.includes(feature))
    || (next.paidUntil !== null && now.paidUntil !== null && next.paidUntil < now.paidUntil)
}

export const PLAN_STATE_BADGES: Record<PlanState, { label: string, color: 'success' | 'warning' | 'error' }> = {
  active: { label: 'Active', color: 'success' },
  extra_days: { label: `In the ${EXTRA_DAYS} extra days`, color: 'warning' },
  ended: { label: 'Ended', color: 'error' },
}

/** Under a plan's name in the list: when it ends or ended; nothing on Free. */
export function planEndText(plan: TenantPlan): string | null {
  if (!plan.paidUntil || !plan.extraDaysUntil) return null
  if (plan.state === 'active') return `Until ${day(plan.paidUntil)}`
  return plan.state === 'extra_days' ? `Extra days until ${day(plan.extraDaysUntil)}` : `Ended ${day(plan.extraDaysUntil)}`
}

/** What a plan past its last paid day means; nothing while it is active. */
export function planStateText(plan: TenantPlan): string | null {
  if (plan.state === 'active' || !plan.extraDaysUntil) return null
  return plan.state === 'extra_days'
    ? `The paid days are over. ${planName(plan)} still applies until ${day(plan.extraDaysUntil)}.`
    : `${planName(plan)} applied until ${day(plan.extraDaysUntil)}. The cafe is on Free's rules now: paid features have stopped, and the branches and staff over its limits are locked until a renewal. Nothing is deleted.`
}

/** "212 of 300" where the plan that applies has a monthly limit, else the number. */
export function ordersThisMonthText(cafe: Pick<TenantDetail, 'plan' | 'usage'>): string {
  const limit = PLANS[cafe.plan.applies].ordersPerMonth
  return limit === null ? String(cafe.usage.paidOrdersThisMonth) : `${cafe.usage.paidOrdersThisMonth} of ${limit}`
}

/** "340 paid orders this month" in the list, once that is more than Free allows. */
export function ordersOverText(usage: TenantUsage): string | null {
  return usage.paidOrdersThisMonth > PLANS.free.ordersPerMonth ? `${usage.paidOrdersThisMonth} paid orders this month` : null
}

export const PLAN_FILTER_ITEMS: { label: string, value: PlanFilter }[] = [
  { label: 'Ending soon', value: 'ending' },
  { label: 'Ended', value: 'ended' },
  { label: `Over ${PLANS.free.ordersPerMonth} orders`, value: 'over_orders' },
]

/** The cafe's staff as a plan counts them: everyone with access but one owner. */
const countedStaff = (cafe: Pick<TenantDetail, 'usage' | 'owners'>) => cafe.usage.staff - (cafe.owners.length ? 1 : 0)

/** What the cafe has more of than a plan allows: "2 branches (1 allowed)", "6 staff (2 allowed)". */
export function overLimits(cafe: Pick<TenantDetail, 'usage' | 'owners'>, plan: Pick<PlanValues, 'plan' | 'extraBranches'>): string[] {
  const limits = planLimits(plan.plan, plan.extraBranches)
  const staff = countedStaff(cafe)
  const { branches, paidOrdersThisMonth: orders } = cafe.usage
  return [
    ...(branches > limits.branches ? [`${pluralize(branches, ['branch', 'branches'])} (${limits.branches} allowed)`] : []),
    ...(staff > limits.staff ? [`${staff} staff (${limits.staff} allowed)`] : []),
    ...(limits.ordersPerMonth !== null && orders > limits.ordersPerMonth ? [`${orders} orders this month (${limits.ordersPerMonth} allowed)`] : []),
  ]
}

/** "2 branches, 6 staff": what saving a plan would lock; `null` when nothing. */
export function locksCount({ branches, staff }: PlanLocks): string | null {
  return [
    ...(branches.length ? [pluralize(branches.length, ['branch', 'branches'])] : []),
    ...(staff.length ? [`${staff.length} staff`] : []),
  ].join(', ') || null
}

/** Which ones: "Branches: Riverside. Staff: Dara, Sok and 4 more." */
export function locksNames({ branches, staff }: PlanLocks): string {
  const names = (list: { name: string }[]) => previewList(list.map(item => item.name))
  return [
    ...(branches.length ? [`Branches: ${names(branches)}.`] : []),
    ...(staff.length ? [`Staff: ${names(staff)}.`] : []),
  ].join(' ')
}

// --- The form ---

/** Every field stays while another plan is tried, so choosing the first one again loses nothing. */
export interface PlanForm {
  plan: PlanId
  /** `YYYY-MM-DD`; blank: none chosen. */
  paidUntil: string
  extraBranches: number
  note: string
}

export const toPlanForm = (plan: PlanValues): PlanForm => ({ plan: plan.plan, paidUntil: plan.paidUntil ?? '', extraBranches: plan.extraBranches, note: '' })

/** The form's plan as the API takes it: only what the chosen plan has. */
export function toPlanBody(form: PlanForm, version: number): UpdateTenantPlanInput {
  return {
    version,
    plan: form.plan,
    paidUntil: form.plan === 'free' ? null : form.paidUntil,
    extraBranches: form.plan === 'business' ? form.extraBranches : 0,
    note: form.note.trim() || null,
  }
}

export const planFormSchema = v.pipe(v.object({
  plan: v.picklist(PLAN_IDS),
  paidUntil: v.string(),
  extraBranches: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_EXTRA_BRANCHES)),
  note: v.pipe(v.string(), v.trim(), v.maxLength(PLAN_NOTE_MAX, `Max ${PLAN_NOTE_MAX} characters`)),
}), v.forward(v.partialCheck([['plan'], ['paidUntil']], form => form.plan === 'free' || !!form.paidUntil, 'Choose the last paid day'), ['paidUntil']))

/** The three plans to choose from: "Regular, $2.99 a month" over "1 branch, 10 staff, no order limit". */
export const planChoices = PLAN_IDS.map((id) => {
  const { name, priceMinor, branches, staffPerBranch, ordersPerMonth } = PLANS[id]
  return {
    value: id,
    label: priceMinor ? `${name}, ${formatMinor(priceMinor)} a month` : name,
    description: [
      pluralize(branches, ['branch', 'branches']),
      `${staffPerBranch} staff${branches > 1 ? ' per branch' : ''}`,
      ordersPerMonth === null ? 'no order limit' : `${ordersPerMonth} orders a month`,
    ].join(', '),
  }
})

/** "$8.97 a month": the plan with its extra branches, to compare with what the cafe paid. */
export const monthlyPrice = (plan: PlanId, extraBranches: number) => `${formatMinor(PLANS[plan].priceMinor + extraBranches * EXTRA_BRANCH_PRICE_MINOR)} a month`
export const extraBranchPrice = `${formatMinor(EXTRA_BRANCH_PRICE_MINOR)} a month each`
