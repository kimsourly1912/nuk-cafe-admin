/**
 * Whether `date` is a day in the calendar, written `YYYY-MM-DD`. `Date` alone doesn't say: it reads
 * 2027-02-31 as 3 March.
 */
export function isCalendarDate(date: string): boolean {
  const time = Date.parse(`${date}T00:00:00Z`)
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === date
}
