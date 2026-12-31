import { daysBetween, REPORT_MAX_DAYS } from '#shared/contracts/report-values'
import { REFUND_DAYS } from '#shared/contracts/order-values'
import type { ReportSummary } from '#shared/contracts/reports'

/**
 * A report's period: business dates `from` to `to` inclusive (`YYYY-MM-DD`, 04:00 to 04:00 in the
 * branch's zone, D110). "Today" is the branch's business date, which the server sends
 * (`GET /api/admin/reports/branches`), so no date here depends on the browser's time zone.
 */
export interface Period { from: string, to: string }

export type PresetId = 'today' | 'yesterday' | 'last7' | 'thisMonth'

export const PRESETS: { id: PresetId, label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'yesterday', label: 'Yesterday' },
  { id: 'last7', label: 'Last 7 days' },
  { id: 'thisMonth', label: 'This month' },
]

const DATE = /^\d{4}-\d{2}-\d{2}$/

/** A business date moved by whole days: `addDays('2026-10-01', -1)` → `'2026-09-30'`. */
export function addDays(date: string, days: number): string {
  const at = new Date(`${date}T00:00:00Z`)
  at.setUTCDate(at.getUTCDate() + days)
  return at.toISOString().slice(0, 10)
}

export function presetPeriod(id: PresetId, today: string): Period {
  switch (id) {
    case 'today': return { from: today, to: today }
    case 'yesterday': return { from: addDays(today, -1), to: addDays(today, -1) }
    case 'last7': return { from: addDays(today, -6), to: today }
    case 'thisMonth': return { from: `${today.slice(0, 8)}01`, to: today }
  }
}

/** The preset a period matches, if any (the date button then shows its name). */
export function presetOf(period: Period, today: string): PresetId | undefined {
  return PRESETS.find(({ id }) => {
    const preset = presetPeriod(id, today)
    return preset.from === period.from && preset.to === period.to
  })?.id
}

/**
 * The period in the URL, if it's one a report can show: real dates, in order, at most
 * `REPORT_MAX_DAYS` days, not after today. Anything else falls back to today.
 */
export function validPeriod(from: unknown, to: unknown, today: string): Period {
  if (typeof from !== 'string' || typeof to !== 'string' || !DATE.test(from) || !DATE.test(to)) return { from: today, to: today }
  if (Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return { from: today, to: today }
  if (from > to || to > today || daysBetween(from, to) >= REPORT_MAX_DAYS) return { from: today, to: today }
  return { from, to }
}

/** How far back a report goes without full reports (D328): today, and the order list its refund days. */
export const freeDaysBack = (report: 'summary' | 'items' | 'orders') => (report === 'orders' ? REFUND_DAYS : 0)

/** Whether a period stays within `daysBack` days before today, as the server checks it. */
export const withinDaysBack = (period: Period, today: string, daysBack: number) => period.from >= addDays(today, -daysBack) && period.to <= today

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

function parts(date: string) {
  const at = new Date(`${date}T00:00:00Z`)
  return { weekday: WEEKDAYS[at.getUTCDay()]!, day: at.getUTCDate(), month: MONTHS[at.getUTCMonth()]!, year: at.getUTCFullYear() }
}

/** `'2026-09-30'` → "Tue 30 Sep 2026". */
export function dateLabel(date: string): string {
  const { weekday, day, month, year } = parts(date)
  return `${weekday} ${day} ${month} ${year}`
}

/** "Tue 30 Sep 2026", "24 – 30 Sep 2026", "28 Aug – 3 Sep 2026", "29 Dec 2025 – 4 Jan 2026". */
export function periodLabel(period: Period): string {
  if (period.from === period.to) return dateLabel(period.from)
  const a = parts(period.from)
  const b = parts(period.to)
  if (a.year !== b.year) return `${a.day} ${a.month} ${a.year} – ${b.day} ${b.month} ${b.year}`
  if (a.month !== b.month) return `${a.day} ${a.month} – ${b.day} ${b.month} ${b.year}`
  return `${a.day} – ${b.day} ${b.month} ${b.year}`
}

/** The date button's text: the preset's name ("Today"), or the dates. */
export function periodButtonLabel(period: Period, today: string): string {
  const preset = presetOf(period, today)
  return preset ? PRESETS.find(p => p.id === preset)!.label : periodLabel(period)
}

/**
 * What the Summary's change compares with: "vs yesterday up to the same time" and "vs the 7 days
 * before, up to the same time" while today isn't over, else "vs the day before" and "vs the 7 days
 * before". From the report itself (`current` is there only
 * when the server's period includes today), so a page left open past 4:00 AM isn't labelled wrongly.
 */
export function previousLabel(report: Pick<ReportSummary, 'period' | 'current'>): string {
  const days = daysBetween(report.period.from, report.period.to) + 1
  if (days === 1) return report.current ? 'vs yesterday up to the same time' : 'vs the day before'
  return `vs the ${days} days before${report.current ? ', up to the same time' : ''}`
}

/**
 * While a range is being chosen from `anchor` (the first day picked): days that would make it
 * longer than `REPORT_MAX_DAYS`, before or after. The calendar disables them, so the hover
 * highlight can follow the pointer from the first day instead of lighting the whole allowed window.
 */
export function beyondRangeLimit(anchor: string, day: string): boolean {
  return Math.abs(daysBetween(anchor, day)) >= REPORT_MAX_DAYS
}
