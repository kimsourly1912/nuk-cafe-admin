import type { CafePlanOverview, PlanState } from '#shared/contracts/plans'
import { EXTRA_DAYS, ORDERS_REMINDER_FROM, PLANS } from '#shared/contracts/plan-values'
import { formatDay } from '~/utils/date-format'
import { pluralize } from '~/utils/text'

/** The cafe's plan in words, for its owner (D328). The server says what applies and which days count. */

const NEVER_STOP = 'Orders never stop.'
const free = PLANS.free.name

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
  return said.length ? [...said, NEVER_STOP].join(' ') : null
}

/** What the plan's state means, on its page; nothing while it is active and not near its end. */
export function planStateDetail(plan: CafePlanOverview): string | null {
  const { name } = PLANS[plan.plan]
  if (plan.state === 'ended') return `Paid features have stopped, and nothing can be added over the ${free} plan's limits. The branches and staff already there stay. ${NEVER_STOP}`
  if (plan.state === 'extra_days') return `The paid days are over. Everything in ${name} still works through the last extra day, then the ${free} plan applies. ${NEVER_STOP}`
  return plan.endingSoon ? `After the last paid day, ${name} still works for ${EXTRA_DAYS} extra days. Then the ${free} plan applies. ${NEVER_STOP}` : null
}
