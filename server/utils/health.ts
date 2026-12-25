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

/** What `/api/health` answers while the database is reachable and scheduled work is on time. Throws otherwise. */
export async function healthAnswer(db: Db, settings: { notificationMaxAgeSeconds: number, deliveryMaxAgeSeconds: number }): Promise<HealthAnswer> {
  const size = await databaseSize(db)
  if (!await operationalHealth(db, settings)) throw new Error('Scheduled work has no recent success or delivery work is overdue')
  const level = databaseLevel(size ?? 0)
  return level === 'ok' ? { status: 'ok' } : { status: 'ok', database: level }
}
