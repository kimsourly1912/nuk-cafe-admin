import { formatDateTime } from '~/utils/date-format'
import type { BakongTokenState, DatabaseLevel, JobState } from '#shared/contracts/platform-health'

/** System health in words (step P4, D192). */

export const JOB_LABELS: Record<string, string> = {
  'platform:deliver-outbox': 'Deliver messages and emails',
  'orders:expire-unpaid': 'Expire unpaid orders',
  'orders:recover-khqr': 'Check KHQR payments with Bakong',
  'notifications:deliver': 'Send Telegram notifications',
  'marketing:deliver-posts': 'Publish marketing posts',
  'platform:expire-idempotency-keys': 'Clean up retry keys',
  'platform:purge-usage': 'Clean up daily order counts',
  'assistant:purge-usage': 'Clean up assistant usage',
  'notifications:purge-deliveries': 'Clean up old notifications',
  'marketing:purge-links': 'Clean up expired channel codes',
  'identity:clear-idle-guests': 'Clear guests unused for 90 days',
  'media:purge-temporary': 'Clean up unused uploads',
  'platform:maintain-outbox': 'Tidy the outbox',
}

const SCHEDULES: Record<string, string> = {
  '* * * * *': 'Every minute',
  '5 * * * *': 'Hourly, at :05 UTC',
  '15 3 * * *': 'Daily, 03:15 UTC',
}
export const scheduleLabel = (cron: string) => SCHEDULES[cron] ?? cron

export const JOB_STATES: Record<JobState, { label: string, color: 'success' | 'error' | 'neutral' }> = {
  ok: { label: 'OK', color: 'success' },
  failing: { label: 'Failing', color: 'error' },
  never: { label: 'No run recorded', color: 'neutral' },
}

export const DATABASE_STATES: Record<DatabaseLevel, { label: string, color: 'success' | 'warning' | 'error' }> = {
  'ok': { label: 'OK', color: 'success' },
  'over-6-gb': { label: 'Over 6 GB', color: 'warning' },
  'over-8-gb': { label: 'Over 8 GB', color: 'error' },
}
/** "0.05 GB", "6.2 GB", "10 GB": rounded down, so it never shows a size it hasn't reached. */
export function gigabytes(bytes: number): string {
  const digits = bytes < 1e8 ? 100 : 10
  return `${Math.floor(bytes / 1e9 * digits) / digits} GB`
}

export const BAKONG_STATES: Record<BakongTokenState, { label: string, color: 'success' | 'warning' | 'error' | 'neutral' }> = {
  expired: { label: 'Expired', color: 'error' },
  soon: { label: 'Expires soon', color: 'warning' },
  ok: { label: 'OK', color: 'success' },
  unknown: { label: 'No expiry date', color: 'neutral' },
}

export const OUTBOX_KINDS: Record<string, string> = {
  'orders.event': 'Order alerts',
  'orders.placed': 'Order placed',
  'orders.paid': 'Order paid',
  'identity.reset-password': 'Password reset emails',
  'identity.verify-email': 'Verification emails',
  'mail.test': 'Test emails',
}
export const outboxKindLabel = (kind: string) => OUTBOX_KINDS[kind] ?? kind

/** "21 Oct 2026, 9:05 AM", or "Never". */
export const lastAt = (at: string | null) => (at ? formatDateTime(at) : 'Never')
