import type { Db } from '#server/utils/batch'
import type { DatabaseLevel } from '#shared/contracts/platform-health'
import { databaseLevel } from '#shared/contracts/platform-health'
import { databaseSize } from '#server/utils/database-size'
import { isJobCurrent, oldestDueOutbox } from '#server/features/platform'
import { oldestDueNotification } from '#server/features/notifications'

/** Optional operational requirements; callers choose thresholds when enabling production checks. */
export async function operationalHealth(db: Db, settings: { notificationMaxAgeSeconds: number, deliveryMaxAgeSeconds: number }, now = new Date()): Promise<boolean> {
  if (Object.values(settings).some(age => !Number.isFinite(age) || age < 0)) return false
  if (settings.notificationMaxAgeSeconds > 0 && !await isJobCurrent(db, 'notifications:generate', settings.notificationMaxAgeSeconds, now)) return false
  if (settings.deliveryMaxAgeSeconds > 0) {
    const due = await Promise.all([oldestDueOutbox(db, now), oldestDueNotification(db, now)])
    if (due.some(at => at && now.getTime() - at.getTime() > settings.deliveryMaxAgeSeconds * 1000)) return false
  }
  return true
}

export interface HealthAnswer {
  status: 'ok'
  /** Only once the database is over 6 GB; the watchdog passes it on (D322). Never the size itself. */
  database?: Exclude<DatabaseLevel, 'ok'>
}

/**
 * What `/api/health` answers while the database is reachable and scheduled work is on time. Throws otherwise.
 * `until`: the last moment the answer is given. Work that is overdue by then fails now, so a reused
 * answer never hides a stuck job and the watchdog hears of it no later (D327).
 */
export async function healthAnswer(db: Db, settings: { notificationMaxAgeSeconds: number, deliveryMaxAgeSeconds: number }, until = new Date()): Promise<HealthAnswer> {
  const size = await databaseSize(db)
  if (!await operationalHealth(db, settings, until)) throw new Error('Scheduled work has no recent success or delivery work is overdue')
  const level = databaseLevel(size ?? 0)
  return level === 'ok' ? { status: 'ok' } : { status: 'ok', database: level }
}

/** How long one check answers everyone who asks this Worker instance (D327). */
export const HEALTH_REUSE_MS = 10_000
/** How long to wait for a check another request started: under the watchdog's 10-second limit. */
const JOIN_WAIT_MS = 4_000

interface SharedCheck<T> { startedAt: number, answer: Promise<T>, settled?: { value: T } }

/**
 * One check for all requests of the last `HEALTH_REUSE_MS`, those that arrive while it runs
 * included. `run` answers a failure as a value, never by throwing, so failures are reused as well;
 * it is given the last moment its answer is used. Cloudflare can end a request, and with it the
 * check it started, before it answers: `keepAlive` (`waitUntil`) prevents most of that, and whoever
 * waits too long starts another.
 */
export function shareCheck<T>() {
  let current: SharedCheck<T> | undefined

  return async function answer(run: (until: Date) => Promise<T>, keepAlive: (running: Promise<unknown>) => void): Promise<T> {
    while (current && Date.now() - current.startedAt < HEALTH_REUSE_MS) {
      if (current.settled) return current.settled.value
      const joined = current
      let timer: ReturnType<typeof setTimeout> | undefined
      const waited = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, JOIN_WAIT_MS)
      })
      await Promise.race([joined.answer, waited])
      clearTimeout(timer)
      if (joined.settled) return joined.settled.value
      if (current === joined) current = undefined
    }
    const startedAt = Date.now()
    const check: SharedCheck<T> = { startedAt, answer: run(new Date(startedAt + HEALTH_REUSE_MS)) }
    current = check
    keepAlive(check.answer)
    const value = await check.answer
    check.settled = { value }
    return value
  }
}
