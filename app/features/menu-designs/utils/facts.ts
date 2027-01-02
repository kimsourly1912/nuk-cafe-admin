import type { BranchSettings } from '#shared/contracts/branches'
import { formatClock } from '~/utils/clock'

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/**
 * A branch's week as a template prints it: "Every day, 7:00 AM to 8:00 PM", or the days that share
 * their hours together ("Mon to Fri, … Sat and Sun, …"). Blank when none are set.
 */
export function hoursText(hours: BranchSettings['hours']): string {
  const byDay = DAYS.map((_, i) => hours.filter(window => window.weekday === i + 1).sort((a, b) => a.startMinute - b.startMinute)
    .map(({ startMinute, endMinute }) => (startMinute === 0 && endMinute % 1440 === 0 ? 'all day' : `${formatClock(startMinute)} to ${formatClock(endMinute)}`)).join(' and '))
  const runs: { from: number, to: number, text: string }[] = []
  byDay.forEach((text, day) => {
    const last = runs.at(-1)
    if (last && last.text === text) last.to = day
    else runs.push({ from: day, to: day, text })
  })
  return runs.filter(run => run.text).map(({ from, to, text }) => {
    const days = to - from === 6 ? 'Every day' : from === to ? DAYS[from] : `${DAYS[from]} ${to - from === 1 ? 'and' : 'to'} ${DAYS[to]}`
    return `${days}, ${text}`
  }).join('; ')
}
