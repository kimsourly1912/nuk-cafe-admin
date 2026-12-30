/** Pure plan rules (no I/O, D328). The clock is always the server's. */
import type { PlanId, PlanState, PlanValues } from '#shared/contracts/plans'
import { ENDING_SOON_DAYS, EXTRA_DAYS } from '#shared/contracts/plans'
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

/** The last paid days (first to last) a plan has while the Cafes list's filter shows it. */
export function paidUntilRange(filter: 'ending' | 'ended', now: Date): { from?: string, to: string } {
  const lastEnded = addDays(today(now), -EXTRA_DAYS - 1)
  if (filter === 'ended') return { to: lastEnded }
  return { from: addDays(lastEnded, 1), to: addDays(today(now), ENDING_SOON_DAYS - 1) }
}

/** The same day next month, or that month's last day (31 January → 28 February). */
export function addMonth(date: string): string {
  const [year, month, day] = date.split('-').map(Number) as [number, number, number]
  // Day 0 of the month after next month is next month's last day.
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate()
  return new Date(Date.UTC(year, month, Math.min(day, lastDay))).toISOString().slice(0, 10)
}

/** The end to suggest when renewing: the days already paid are kept, a plan that ended starts today. */
export function renewUntil(saved: Pick<PlanValues, 'plan' | 'paidUntil'>, now: Date): string {
  const continues = saved.paidUntil !== null && planNow(saved, now).state !== 'ended'
  return addMonth(continues ? saved.paidUntil! : today(now))
}

/** When this month's orders start counting: the 1st at midnight in Phnom Penh. */
export function planMonthStart(now: Date): Date {
  return zonedInstant(`${today(now).slice(0, 7)}-01`, 0, PLAN_TIME_ZONE)
}
