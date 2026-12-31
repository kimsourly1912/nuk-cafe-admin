import type { CafePlanOverview, PlanState } from '#shared/contracts/plans'
import { EXTRA_DAYS, ORDERS_REMINDER_FROM, PLANS } from '#shared/contracts/plan-values'
import { formatDay } from '~/utils/date-format'
import { pluralize, previewList } from '~/utils/text'

/** The cafe's plan in words, for its owner (D328). The server says what applies and which days count. */

const NEVER_STOP = 'Orders never stop.'
/** Said instead while a branch may be locked: orders do stop there. */
const OPEN_ORDERS = 'Orders never stop at an open branch.'
const free = PLANS.free.name

/** "2 branches and 6 staff": how much of the cafe is over its plan; `null` when nothing is. */
export function lockedCount({ locked }: Pick<CafePlanOverview, 'locked'>): string | null {
  const parts = [
    ...(locked.branches.length ? [pluralize(locked.branches.length, ['branch', 'branches'])] : []),
    ...(locked.staff.length ? [`${locked.staff.length} staff`] : []),
  ]
  return parts.join(' and ') || null
}

/** The plan page's lines about what is locked: who or which, why, and what opens it again. */
export function lockedLines(plan: Pick<CafePlanOverview, 'locked' | 'limits'>): string[] {
  const names = (list: { name: string }[]) => previewList(list.map(item => item.name))
  const { branches, staff } = plan.locked
  return [
    ...(branches.length ? [`Branches: ${names(branches)}. They take no new orders, and their counters only finish the orders they have. The plan has ${pluralize(plan.limits.branches, ['branch', 'branches'])}; the ones added first stay open.`] : []),
    ...(staff.length ? [`Staff: ${names(staff)}. They can't use the counter. The plan has ${plan.limits.staff} staff; the people added first stay. Disable someone on the Staff page and the next person opens.`] : []),
  ]
}

/** "Business with 2 extra branches" */
export function planTitle(plan: Pick<CafePlanOverview, 'plan' | 'extraBranches'>): string {
  const extra = plan.extraBranches ? ` with ${pluralize(plan.extraBranches, ['extra branch', 'extra branches'])}` : ''
  return `${PLANS[plan.plan].name}${extra}`
}

export const STATE_BADGES: Record<PlanState, { label: string, color: 'success' | 'warning' | 'error' }> = {
  active: { label: 'Active', color: 'success' },
  extra_days: { label: 'Extra days', color: 'warning' },
  ended: { label: 'Ended', color: 'error' },
}

/** "212 of 300", or "212" without a limit. */
export const usageText = (used: number, limit: number | null) => (limit === null ? String(used) : `${used} of ${limit}`)

function ordersText(plan: CafePlanOverview): string | null {
  const limit = plan.limits.ordersPerMonth
  const orders = plan.usage.paidOrdersThisMonth
  if (limit === null || orders < ORDERS_REMINDER_FROM) return null
  return orders > limit
    ? `${orders} paid orders this month: more than the ${limit} of the ${free} plan.`
    : `${orders} of ${limit} paid orders this month on the ${free} plan.`
}

/**
 * The strip above the owner's admin: in the last paid days, in the extra days, after the end, and near
 * or over Free's monthly orders. Nothing the rest of the time.
 */
export function planReminder(plan: CafePlanOverview): string | null {
  const { name } = PLANS[plan.plan]
  const parts: (string | null)[] = []
  if (plan.state === 'ended' && plan.extraDaysUntil) parts.push(`${name} ended on ${formatDay(plan.extraDaysUntil)}. The cafe is on the ${free} plan now.`)
  else if (plan.state === 'extra_days' && plan.paidUntil && plan.extraDaysUntil) parts.push(`${name} was paid until ${formatDay(plan.paidUntil)}. It still works for ${EXTRA_DAYS} extra days: the last is ${formatDay(plan.extraDaysUntil)}.`)
  else if (plan.endingSoon && plan.paidUntil && plan.extraDaysUntil) parts.push(`${name} is paid until ${formatDay(plan.paidUntil)}. Then it works for ${EXTRA_DAYS} extra days, until ${formatDay(plan.extraDaysUntil)}.`)
  parts.push(ordersText(plan))
  const said = parts.filter(part => part !== null)
  if (!said.length) return null
  const locked = lockedCount(plan)
  return [...said, locked ? `Locked now: ${locked}. ${OPEN_ORDERS}` : NEVER_STOP].join(' ')
}

/** What the plan's state means, on its page; nothing while it is active and not near its end. */
export function planStateDetail(plan: CafePlanOverview): string | null {
  const { name } = PLANS[plan.plan]
  if (plan.state === 'ended') return `Paid features have stopped, and the branches and staff over the ${free} plan's limits are locked. Nothing is deleted: a renewal opens everything at once. ${OPEN_ORDERS}`
  if (plan.state === 'extra_days') return `The paid days are over. Everything in ${name} still works through the last extra day. Then the ${free} plan applies, and the branches and staff over its limits are locked until you renew. ${OPEN_ORDERS}`
  return plan.endingSoon ? `After the last paid day, ${name} still works for ${EXTRA_DAYS} extra days. Then the ${free} plan applies, and the branches and staff over its limits are locked until you renew. ${OPEN_ORDERS}` : null
}
