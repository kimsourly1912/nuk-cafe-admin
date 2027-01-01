/**
 * The names of the backup's files in the bucket (D225). The backup writes them and the watchdog looks
 * for them (D329), so both import this file. It imports nothing: the watchdog must not carry the
 * backup's code.
 */

/** Cambodia's clock (UTC+7, no daylight saving): the date and its parts. */
export function cambodiaDate(ms: number) {
  const local = new Date(ms + 7 * 3_600_000)
  return {
    date: local.toISOString().slice(0, 10),
    month: local.toISOString().slice(0, 7),
    day: local.getUTCDate(),
    weekday: local.getUTCDay() === 0 ? 7 : local.getUTCDay(),
    label: `${local.toISOString().slice(0, 16).replace('T', ' ')} Cambodia time`,
  }
}

/** The nightly copy of a moment's date in Cambodia. */
export function dailyKey(ms: number): string {
  return `daily/angder-${cambodiaDate(ms).date}.sql.age`
}

/**
 * Where a run's copy goes: `daily/` every night, and `monthly/` too on the 1st (Cambodia's date),
 * so the bucket's rules can keep 30 nights and 12 months apart. From the run's scheduled time (its
 * start time when started by hand), so a late start or a retry after midnight still writes the night
 * it belongs to.
 */
export function backupKeys(startedAt: number): string[] {
  const { month, day } = cambodiaDate(startedAt)
  const keys = [dailyKey(startedAt)]
  if (day === 1) keys.push(`monthly/angder-${month}.sql.age`)
  return keys
}
