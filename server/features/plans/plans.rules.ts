/** Pure plan rules (no I/O, D328). The clock is always the server's. */
import type { PlanId, PlanLimits, PlanState, PlanValues } from '#shared/contracts/plans'
import { ENDING_SOON_DAYS, EXTRA_DAYS, planLimits } from '#shared/contracts/plans'
import { addDays, localDate, zonedInstant } from '#server/utils/weekly-windows'

/** Plans start, end and count orders by this calendar, whatever a branch's time zone. */
export const PLAN_TIME_ZONE = 'Asia/Phnom_Penh'

export const FREE_PLAN: PlanValues = { plan: 'free', paidUntil: null, extraBranches: 0 }

export interface PlanNow {
  state: PlanState
  /** The plan whose rules apply. */
  applies: PlanId
  /** The last of the extra days; `null` on Free. */
  extraDaysUntil: string | null
}

const today = (now: Date) => localDate(now, PLAN_TIME_ZONE)

/**
 * Which plan applies now? The last paid day is included, then come `EXTRA_DAYS` days with the same
 * plan, then Free's rules. No job changes a row: this is asked each time.
 */
export function planNow(saved: Pick<PlanValues, 'plan' | 'paidUntil'>, now: Date): PlanNow {
  if (saved.paidUntil === null) return { state: 'active', applies: saved.plan, extraDaysUntil: null }
  const day = today(now)
  const extraDaysUntil = addDays(saved.paidUntil, EXTRA_DAYS)
  if (day <= saved.paidUntil) return { state: 'active', applies: saved.plan, extraDaysUntil }
  if (day <= extraDaysUntil) return { state: 'extra_days', applies: saved.plan, extraDaysUntil }
  return { state: 'ended', applies: 'free', extraDaysUntil }
}

/** What this plan allows now. Its extra branches count only while the plan that brought them applies. */
export function limitsNow(saved: PlanValues, now: Date): PlanLimits {
  const { applies } = planNow(saved, now)
  return planLimits(applies, applies === 'business' ? saved.extraBranches : 0)
}

/** A cafe's branches and people, the ones added first in front. */
export interface AddedInOrder {
  /** Active branches. */
  branches?: readonly string[]
  /** How many owners it has: they never lock, but all except one take a staff place. */
  owners?: number
  /** Everyone else with access, once each however many branches they work at. */
  staff?: readonly string[]
}

export interface Locked {
  branches: ReadonlySet<string>
  staff: ReadonlySet<string>
}

/**
 * The one rule for what is over a plan's limits (D328): the ones added first stay, the rest are locked.
 * People are counted as the staff limit does when adding one (`limits.staff + 1` with access in all).
 */
export function lockedBy(limits: PlanLimits, added: AddedInOrder): Locked {
  const { branches = [], owners = 0, staff = [] } = added
  return {
    branches: new Set(branches.slice(limits.branches)),
    staff: new Set(staff.slice(Math.max(0, limits.staff + 1 - owners))),
  }
}

/** Whether today is one of the last `ENDING_SOON_DAYS` paid days, the very last included. */
export function endingSoon(saved: Pick<PlanValues, 'plan' | 'paidUntil'>, now: Date): boolean {
  return saved.paidUntil !== null && planNow(saved, now).state === 'active' && saved.paidUntil <= addDays(today(now), ENDING_SOON_DAYS - 1)
}

/** The last paid days (first to last) a plan has while the Cafes list's filter shows it. */
export function paidUntilRange(filter: 'ending' | 'ended', now: Date): { from?: string, to: string } {
  const lastEnded = addDays(today(now), -EXTRA_DAYS - 1)
  if (filter === 'ended') return { to: lastEnded }
  return { from: addDays(lastEnded, 1), to: addDays(today(now), ENDING_SOON_DAYS - 1) }
}

/** Days in a month, counted from 1. Day 0 of the month after is its last day. */
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

/** The same day next month, or that month's last day (31 January → 28 February). */
export function addMonth(date: string): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  return new Date(Date.UTC(year, month, Math.min(day, daysIn(year, month + 1)))).toISOString().slice(0, 10)
}

/**
 * The end to suggest when renewing: the days already paid are kept, a plan that ended starts today.
 * A plan paid to a month's last day goes to the next month's last day, so 31 January, 28 February,
 * 31 March doesn't drift to the 28th. The day it began on isn't stored: one that began on the 29th or
 * 30th moves to the month's end after a shorter month (30 January, 28 February, 31 March). That gives
 * the cafe up to three days, never takes one, and the super admin can change the date.
 */
export function renewUntil(saved: Pick<PlanValues, 'plan' | 'paidUntil'>, now: Date): string {
  if (saved.paidUntil === null || planNow(saved, now).state === 'ended') return addMonth(today(now))
  const [year, month, day] = saved.paidUntil.split('-').map(Number) as [number, number, number]
  // The day before the first of the month after next.
  if (day === daysIn(year, month)) return new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10)
  return addMonth(saved.paidUntil)
}

/** When this month's orders start counting: the 1st at midnight in Phnom Penh. */
export function planMonthStart(now: Date): Date {
  return zonedInstant(`${today(now).slice(0, 7)}-01`, 0, PLAN_TIME_ZONE)
}
