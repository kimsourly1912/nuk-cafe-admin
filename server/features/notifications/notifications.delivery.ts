import type { Api } from 'grammy'
import { GrammyError } from 'grammy'
import type { DeliverySnapshot, NotificationDelivery, NotificationKind, NotificationRule, SetNotificationRuleInput } from '#shared/contracts/notifications'
import { BUSINESS_DAY_START_MINUTE } from '#shared/contracts/orders'
import { DELIVERY_MAX_ATTEMPTS, SERVER_ERROR_ALERT_WINDOW_MINUTES } from '#shared/contracts/notifications'
import { getBranchSettings } from '#server/features/branches'
import { DELETED_ACCOUNT_NAME } from '#server/features/identity'
import type { Actor } from '#server/features/identity'
import { khqrReviewAlert, orderAlert, reportBranches, reportMessage } from '#server/features/orders'
import { planIncludes, requirePlanFeature } from '#server/features/plans'
import { auditStatement, retryDelayMs } from '#server/features/platform'
import { pastPauses } from '#server/features/tenants'
import type { Db, Statement } from '#server/utils/batch'
import { requireOneChange, runBatch, tryGuardedBatch } from '#server/utils/batch'
import { apiError, ErrorCodes } from '#server/utils/errors'
import { newId } from '#server/utils/ids'
import { log } from '#server/utils/log'
import { maintenanceLimit } from '#server/utils/maintenance'
import { toIso } from '#server/utils/time'
import { addDays, localDate, zonedInstant } from '#server/utils/weekly-windows'
import * as deliveryRepo from './notifications.deliveries.repository'
import { destinationBlocked, destinationNotFound, reportDeliveryUncertain } from './notifications.errors'
import { alertSubject, bakongReminderStage, bakongTokenMessage, CLOSING_SUMMARY_DELAY_MINUTES, CLOSING_SUMMARY_WINDOW_HOURS, closingInstant, khqrReviewMessage, newOrderMessage, orderNumber, paymentMessage, routeOf, serverErrorMessage, supportOpenedMessage } from './notifications.messages'
import type { ServerErrorInfo, SupportOpenedInfo } from './notifications.messages'
import * as repo from './notifications.repository'
import { isBlockedError, plainText } from './notifications.rules'
import { reportClaimStatus, sendReservedReport } from './notifications.reports'
import { sendStored } from './notifications.send'

/**
 * Notifications (step 8.1d, D113): new-order and payment alerts, the closing summary, and their
 * delivery. Every message is saved as a delivery before it's sent (one per chat and subject), then
 * sent by `deliverDue` with retries: Telegram's wait respected, a blocked chat marked, 8 tries at
 * most. At least once: a lost answer after Telegram accepted a message can repeat it.
 */

const MINUTE = 60_000
/** The delivery history is kept this long. */
const HISTORY_DAYS = 90
/** How long a run holds a delivery while sending it. */
const CLAIM_MS = 2 * MINUTE

// --- Sending ---

export interface DeliveryReport {
  sent: number
  retried: number
  failed: number
}

/**
 * Sends the deliveries that are due (`ids`: only those, e.g. right after they were queued). Each is
 * claimed first, so overlapping runs never send one twice at once. Never throws for Telegram's
 * answers: they become the delivery's state.
 */
export async function deliverDue(db: Db, api: Api, now: Date | undefined = undefined, options: { limit?: number, ids?: string[], budgetMs?: number } = {}): Promise<DeliveryReport> {
  const report = { sent: 0, retried: 0, failed: 0 }
  if (options.ids && !options.ids.length) return report
  const started = Date.now()
  for (const pending of await deliveryRepo.dueDeliveries(db, now ?? new Date(), options.limit ?? 25, options.ids)) {
    if (Date.now() - started >= (options.budgetMs ?? 20_000)) break
    const current = now ?? new Date()
    const row = await deliveryRepo.claimDelivery(db, pending.tenantId, pending.id, new Date(current.getTime() + CLAIM_MS), current)
    if (!row) continue
    const token = row.claimToken
    const attempt = row.attempts
    const destination = await deliveryRepo.claimedDeliveryTarget(db, row.tenantId, row.id, token)
    if (!destination) continue
    if (destination.status !== 'connected' || destination.chatId === null) {
      if (await deliveryRepo.markFailed(db, row.tenantId, row.id, token, destination.status === 'blocked' ? 'The bot was removed or blocked in this chat.' : 'This chat was disconnected.')) report.failed++
      continue
    }
    try {
      await sendStored(api, destination.chatId, destination.message)
      if (await markDelivered(db, row.tenantId, row.id, token, row.destinationId, new Date())) report.sent++
    }
    catch (error) {
      log('warn', 'Telegram: a notification was not delivered', { deliveryId: row.id, attempt, error })
      if (isBlockedError(error)) {
        if (await deliveryRepo.markFailed(db, row.tenantId, row.id, token, 'The bot was removed or blocked in this chat.')) {
          await repo.markBlocked(db, destination.chatId, current)
          report.failed++
        }
      }
      else if (error instanceof GrammyError && error.error_code === 429) {
        // Telegram's flood control says when: that wait doesn't count against the tries.
        const seconds = error.parameters.retry_after ?? 30
        if (await deliveryRepo.markRetry(db, row.tenantId, row.id, token, new Date((now ?? new Date()).getTime() + seconds * 1000), `Telegram asked to wait ${seconds} seconds.`)) report.retried++
      }
      else if (attempt >= DELIVERY_MAX_ATTEMPTS) {
        if (await deliveryRepo.markFailed(db, row.tenantId, row.id, token, `Telegram didn't accept it after ${attempt} tries.`)) report.failed++
      }
      else {
        if (await deliveryRepo.markRetry(db, row.tenantId, row.id, token, new Date((now ?? new Date()).getTime() + retryDelayMs(attempt)), 'Telegram didn\'t accept it. Trying again.')) report.retried++
      }
    }
  }
  return report
}

// --- Alerts (the orders' outbox events) ---

/**
 * An order's alert to every chat of its tenant that gets `kind`, saved as deliveries (a repeated
 * event adds nothing: one per chat and order), or nothing when the cafe's plan has no alerts (D328). The tenant is the outbox message's (D138). Returns the new deliveries' ids, to send at once.
 */
export async function queueOrderAlert(db: Db, tenantId: string, kind: Extract<NotificationKind, 'new_order' | 'payment'>, orderId: string, cafeUrl?: string, now = new Date()): Promise<string[]> {
  const targets = await repo.targetsOf(db, tenantId, kind)
  if (!targets.length || !await planIncludes(db, tenantId, 'telegramAlerts', now)) return []
  const alert = await orderAlert(db, tenantId, orderId)
  if (!alert) return []
  const dedupeKey = `${kind}:${orderId}`
  const done = await deliveryRepo.deliveredTo(db, tenantId, dedupeKey, targets.map(t => t.destinationId))
  const render = kind === 'new_order' ? newOrderMessage : paymentMessage
  const message = render(alert, cafeUrl)
  const anonymized = render({ ...alert, customerFirstName: alert.customerFirstName && DELETED_ACCOUNT_NAME }, cafeUrl)
  const deliveries = targets.filter(t => !done.has(t.destinationId)).map((target): deliveryRepo.NewDelivery => ({
    id: newId(),
    tenantId,
    kind,
    destinationId: target.destinationId,
    dedupeKey,
    subject: alertSubject(kind, alert),
    message,
    createdAt: now,
    nextAttemptAt: now,
  }))
  if (deliveries.length) await db.batch(deliveries.map(d => deliveryRepo.insertOrderDeliveryStatement(db, d, orderId, anonymized)) as [Statement, ...Statement[]])
  return deliveries.map(d => d.id)
}

// --- Server errors (step 10.4, D119) ---

/**
 * Queues a "server error" alert for every chat of the request's tenant that wants them (D138): at most one per route and chat in
 * each `SERVER_ERROR_ALERT_WINDOW_MINUTES` window (the dedupe key names the window, and the unique
 * index drops a second one at once). Sent by `notifications:deliver` within a minute, with its
 * retries. Called by the error handler; never throws there (it catches).
 */
export async function queueServerErrorAlert(db: Db, tenantId: string, info: ServerErrorInfo, now = new Date()): Promise<string[]> {
  const targets = await repo.targetsOf(db, tenantId, 'server_error')
  if (!targets.length) return []
  const window = Math.floor(now.getTime() / (SERVER_ERROR_ALERT_WINDOW_MINUTES * MINUTE))
  const route = `${info.method} ${routeOf(info.path)}`
  const dedupeKey = `server_error:${route}:${window}`
  const message = serverErrorMessage(info, SERVER_ERROR_ALERT_WINDOW_MINUTES)
  const deliveries = targets.map((target): deliveryRepo.NewDelivery => ({
    id: newId(),
    tenantId,
    kind: 'server_error',
    destinationId: target.destinationId,
    dedupeKey,
    subject: `Server error · ${route}`,
    message,
    createdAt: now,
    nextAttemptAt: now,
  }))
  await db.batch(deliveries.map(d => deliveryRepo.insertDeliveryStatement(db, d)) as [Statement, ...Statement[]])
  // The ones this call saved (another request in the window may have been first).
  const saved = await deliveryRepo.findDeliveryIds(db, tenantId, deliveries.map(d => d.id))
  return deliveries.map(d => d.id).filter(id => saved.has(id))
}

/// --- The Bakong token's reminders (step 10.16, D132) ---

/**
 * Reminds the chats of the token's tenant that get server errors (operational alerts) that the
 * Bakong token is about to
 * stop working: 14, 7, 3 and 1 days before, and on the day. Checked every minute, but nothing is
 * read from the database while more than 14 days are left. Each reminder goes once per chat and
 * token: the dedupe key names the token's expiry and the stage, so a new token starts over.
 */
export async function queueBakongTokenReminder(db: Db, tenantId: string, expiresAt: Date | null, cafeUrl?: string, now = new Date()): Promise<string[]> {
  if (!expiresAt) return []
  const stage = bakongReminderStage(expiresAt, now)
  if (stage === null) return []
  const targets = await repo.targetsOf(db, tenantId, 'server_error')
  if (!targets.length) return []
  const dedupeKey = `bakong_token:${expiresAt.getTime()}:${stage}`
  const done = await deliveryRepo.deliveredTo(db, tenantId, dedupeKey, targets.map(t => t.destinationId))
  const message = bakongTokenMessage(expiresAt, now, cafeUrl)
  const deliveries = targets.filter(t => !done.has(t.destinationId)).map((target): deliveryRepo.NewDelivery => ({
    id: newId(),
    tenantId,
    kind: 'server_error',
    destinationId: target.destinationId,
    dedupeKey,
    subject: stage === 0 ? 'Bakong token expired' : `Bakong token expires in ${stage} ${stage === 1 ? 'day' : 'days'}`,
    message,
    createdAt: now,
    nextAttemptAt: now,
  }))
  if (!deliveries.length) return []
  await db.batch(deliveries.map(d => deliveryRepo.insertDeliveryStatement(db, d)) as [Statement, ...Statement[]])
  // The ones this call saved (an overlapping run may have been first: the unique index drops ours).
  const saved = await deliveryRepo.findDeliveryIds(db, tenantId, deliveries.map(d => d.id))
  return deliveries.map(d => d.id).filter(id => saved.has(id))
}

// --- A KHQR payment to review (D298) ---

/**
 * Tells the chats of the cafe that get operational alerts (`server_error`, "Server errors and
 * reminders": the owner chooses them) that a KHQR payment needs the owner's review. One per chat
 * and case: the dedupe key names the case, so the outbox repeating the event adds nothing. Returns
 * the saved deliveries' ids, to send at once.
 */
export async function queueKhqrReviewAlert(db: Db, tenantId: string, reviewId: string, cafeUrl?: string, now = new Date()): Promise<string[]> {
  const targets = await repo.targetsOf(db, tenantId, 'server_error')
  if (!targets.length) return []
  const alert = await khqrReviewAlert(db, tenantId, reviewId)
  if (!alert) return []
  const dedupeKey = `khqr_review:${reviewId}`
  const done = await deliveryRepo.deliveredTo(db, tenantId, dedupeKey, targets.map(t => t.destinationId))
  const message = khqrReviewMessage(alert, cafeUrl)
  const deliveries = targets.filter(t => !done.has(t.destinationId)).map((target): deliveryRepo.NewDelivery => ({
    id: newId(),
    tenantId,
    kind: 'server_error',
    destinationId: target.destinationId,
    dedupeKey,
    subject: `KHQR payment to review · Order ${orderNumber(alert.pickupNumber)}`,
    message,
    createdAt: now,
    nextAttemptAt: now,
  }))
  if (!deliveries.length) return []
  await db.batch(deliveries.map(d => deliveryRepo.insertDeliveryStatement(db, d)) as [Statement, ...Statement[]])
  // The ones this call saved (an overlapping delivery of the same event may have been first).
  const saved = await deliveryRepo.findDeliveryIds(db, tenantId, deliveries.map(d => d.id))
  return deliveries.map(d => d.id).filter(id => saved.has(id))
}

// --- Platform support opened (D193) ---

/**
 * Tells the chats of the cafe that get operational alerts (`server_error`) that someone from the
 * platform team opened a support visit. One per chat and visit: the dedupe key names the visit.
 * Returns the saved deliveries' ids, to send at once.
 */
export async function queueSupportOpenedAlert(db: Db, tenantId: string, visitId: string, info: SupportOpenedInfo, cafeUrl?: string, now = new Date()): Promise<string[]> {
  const targets = await repo.targetsOf(db, tenantId, 'server_error')
  if (!targets.length) return []
  const dedupeKey = `support_open:${visitId}`
  const message = supportOpenedMessage(info, cafeUrl)
  const deliveries = targets.map((target): deliveryRepo.NewDelivery => ({
    id: newId(),
    tenantId,
    kind: 'server_error',
    destinationId: target.destinationId,
    dedupeKey,
    subject: 'Platform support opened',
    message,
    createdAt: now,
    nextAttemptAt: now,
  }))
  await db.batch(deliveries.map(d => deliveryRepo.insertDeliveryStatement(db, d)) as [Statement, ...Statement[]])
  const saved = await deliveryRepo.findDeliveryIds(db, tenantId, deliveries.map(d => d.id))
  return deliveries.map(d => d.id).filter(id => saved.has(id))
}

// --- The closing summary ---

interface Pause { from: Date, to: Date }

/** The business dates whose summary can be due: today, yesterday, and those a pause began in. */
function summaryDates(branch: { today: string, timeZone: string }, pauses: Pause[]): string[] {
  const days = [branch.today, ...pauses.map(pause => localDate(pause.from, branch.timeZone))]
  return [...new Set(days.flatMap(day => [addDays(day, -1), day]))].sort()
}

/** Whether the summary of the business day from `opens` to `closing` goes now, the time paused left out. */
function isSummaryDue(closing: Date, opens: Date, pauses: Pause[], now: Date): boolean {
  const due = closing.getTime() + CLOSING_SUMMARY_DELAY_MINUTES * MINUTE
  // Past the history's own days, nothing would remember that it was sent.
  if (now.getTime() < due || now.getTime() - due >= (HISTORY_DAYS - 1) * 24 * 60 * MINUTE) return false
  if (pauses.some(({ from, to }) => from <= opens && to >= closing)) return false
  const paused = pauses.reduce((sum, { from, to }) => sum + Math.max(0, Math.min(to.getTime(), now.getTime()) - Math.max(from.getTime(), due)), 0)
  return now.getTime() - due - paused < CLOSING_SUMMARY_WINDOW_HOURS * 60 * MINUTE
}

/**
 * Queues each branch's closing summary once it's due: 30 minutes after the business day's last
 * opening window ends, for 12 hours (not sent late after downtime), never on a closed day (R4).
 * The hours a pause of the cafe takes don't count, so one whose time passed meanwhile goes once
 * after Resume (D319); a business day paused from start to close has nothing to report.
 * None while the cafe's plan has no alerts (D328): that time does count, so a renewal never sends
 * the summaries of the days before beyond those 12 hours.
 * The Summary is read once and saved: a retry resends the same figures. Checked every minute; the
 * dedupe key keeps it to one per branch, business date and chat. One tenant's branches to its own
 * chats; the task calls it for every active tenant (D138).
 */
export async function queueClosingSummaries(db: Db, tenantId: string, cafeUrl?: string, now = new Date()): Promise<string[]> {
  const targets = await repo.targetsOf(db, tenantId, 'closing_summary')
  if (!targets.length || !await planIncludes(db, tenantId, 'telegramAlerts', now)) return []
  const queued: string[] = []
  const pauses = await pastPauses(db, tenantId)
  for (const branch of await reportBranches(db, tenantId, now)) {
    const settings = await getBranchSettings(db, tenantId, branch.id, now)
    for (const date of summaryDates(branch, pauses)) {
      const closing = closingInstant(settings.hours, date, branch.timeZone)
      if (!closing || !isSummaryDue(closing, zonedInstant(date, BUSINESS_DAY_START_MINUTE, branch.timeZone), pauses, now)) continue

      const dedupeKey = `closing_summary:${branch.id}:${date}`
      const done = await deliveryRepo.deliveredTo(db, tenantId, dedupeKey, targets.map(t => t.destinationId))
      const missing = targets.filter(t => !done.has(t.destinationId))
      if (!missing.length) continue

      const report = await reportMessage(db, tenantId, { kind: 'summary', query: { branchId: branch.id, from: date, to: date } }, { attachCsv: missing.some(t => t.attachCsv), title: 'Closing summary' }, now)
      const button = cafeUrl?.startsWith('https://')
        ? { text: 'View full report', url: `${cafeUrl}/admin/reports/summary?branch=${encodeURIComponent(branch.id)}&from=${date}&to=${date}` }
        : undefined
      const deliveries: deliveryRepo.NewDelivery[] = []
      for (const target of missing) {
        deliveries.push({ id: newId(), tenantId, kind: 'closing_summary', destinationId: target.destinationId, dedupeKey, subject: report.subject, message: { html: report.html, button }, createdAt: now, nextAttemptAt: now })
        // The CSV as its own delivery: a failed file never sends the text twice.
        if (target.attachCsv && report.csv) {
          deliveries.push({ id: newId(), tenantId, kind: 'closing_summary', destinationId: target.destinationId, dedupeKey: `${dedupeKey}:csv`, subject: `${report.subject} · CSV`, message: { html: '', document: { filename: report.csv.filename, content: report.csv.csv } }, createdAt: now, nextAttemptAt: new Date(now.getTime() + 1) })
        }
      }
      await db.batch(deliveries.map(d => deliveryRepo.insertDeliveryStatement(db, d)) as [Statement, ...Statement[]])
      queued.push(...deliveries.map(d => d.id))
    }
  }
  return queued
}

// --- Rules ---

export async function listRules(db: Db, tenantId: string): Promise<NotificationRule[]> {
  return notificationRulesOf(await repo.listRules(db, tenantId))
}

/** Whether a kind needs Telegram alerts in the cafe's plan (D328). The safety alerts don't: every plan has them. */
const isPaidAlert = (kind: NotificationKind) => kind !== 'server_error'

/**
 * Turns one notification on or off for one chat (and a closing summary's CSV). Turning one on needs
 * a plan that has it; turning one off never does.
 */
export async function setNotificationRule(db: Db, actor: Actor, input: SetNotificationRuleInput): Promise<NotificationRule[]> {
  if (input.enabled && isPaidAlert(input.kind)) await requirePlanFeature(db, actor.tenantId, 'telegramAlerts')
  const destination = await repo.findDestination(db, actor.tenantId, input.destinationId)
  if (!destination || destination.status === 'disconnected') throw destinationNotFound()
  const statement = input.enabled
    ? repo.upsertRuleStatement(db, { tenantId: actor.tenantId, kind: input.kind, destinationId: input.destinationId, attachCsv: input.kind === 'closing_summary' && input.attachCsv, createdBy: actor.userId })
    : repo.deleteRuleStatement(db, actor.tenantId, input.kind, input.destinationId)
  await db.batch([statement, auditStatement(db, actor, { action: 'notifications.rule.set', targetType: 'telegram_destination', targetId: input.destinationId, metadata: { kind: input.kind, enabled: input.enabled, attachCsv: input.attachCsv } })])
  return listRules(db, actor.tenantId)
}

// --- History ---

const HISTORY_LIMIT = 50

function deliveryOf(row: deliveryRepo.DeliveryRow, title: string): NotificationDelivery {
  const manual = row.kind === 'report' && row.status === 'pending'
  const status = manual ? reportClaimStatus(row, new Date()) : row.status
  return {
    id: row.id,
    kind: row.kind,
    subject: row.subject,
    destination: { id: row.destinationId, title },
    status,
    attempts: row.attempts,
    nextAttemptAt: !manual && status === 'pending' ? toIso(row.nextAttemptAt) : null,
    lastError: status === 'uncertain' ? reportDeliveryUncertain().message : row.lastError,
    createdAt: toIso(row.createdAt),
    sentAt: row.sentAt ? toIso(row.sentAt) : null,
  }
}

/** The tenant's latest 50 deliveries, newest first. */
export async function listDeliveries(db: Db, tenantId: string): Promise<NotificationDelivery[]> {
  return (await deliveryRepo.listRecentDeliveries(db, tenantId, HISTORY_LIMIT)).map(row => deliveryOf(row.delivery, row.title))
}

/** A delivery's saved message as text (View snapshot). */
export async function deliverySnapshot(db: Db, tenantId: string, id: string): Promise<DeliverySnapshot> {
  const row = await deliveryRepo.findDelivery(db, tenantId, id)
  if (!row) throw apiError(404, ErrorCodes.NOT_FOUND, 'This message was not found.')
  const { message } = row.delivery
  return { id, subject: row.delivery.subject, text: plainText(message.html), attachment: message.document?.filename ?? null }
}

/** Retry: a failed delivery is sent again (its saved message, not a new one), when the cafe's plan still has its kind. */
export async function retryDelivery(db: Db, api: Api, actor: Actor, id: string, now = new Date(), authorizeReport?: () => Promise<unknown>): Promise<NotificationDelivery> {
  const row = await deliveryRepo.findDelivery(db, actor.tenantId, id)
  if (!row) throw apiError(404, ErrorCodes.NOT_FOUND, 'This message was not found.')
  if (row.delivery.kind === 'report') {
    if (!authorizeReport) throw apiError(403, ErrorCodes.FORBIDDEN, 'You don\'t have permission to send reports.')
    await authorizeReport()
    await requirePlanFeature(db, actor.tenantId, 'fullReports', now)
    if (row.delivery.status === 'sent') throw apiError(409, ErrorCodes.INVALID_STATE, 'This report was already sent.')
    await sendReservedReport(db, api, actor, id)
    const after = await deliveryRepo.findDelivery(db, actor.tenantId, id)
    if (!after) throw apiError(404, ErrorCodes.NOT_FOUND, 'This message was not found.')
    return deliveryOf(after.delivery, after.title)
  }
  if (isPaidAlert(row.delivery.kind)) await requirePlanFeature(db, actor.tenantId, 'telegramAlerts', now)
  if (row.destinationStatus !== 'connected') throw destinationBlocked(row.title)
  await runBatch(db, [deliveryRepo.requeueFailedStatement(db, actor.tenantId, id, now), requireOneChange(db), auditStatement(db, actor, { action: 'notifications.delivery.retry', targetType: 'notification_delivery', targetId: id })], () => apiError(409, ErrorCodes.INVALID_STATE, 'This message isn\'t waiting for a retry: it was sent or is being tried already.'))
  await deliverDue(db, api, now, { ids: [id] })
  const after = (await deliveryRepo.findDelivery(db, actor.tenantId, id))!
  return deliveryOf(after.delivery, after.title)
}

export async function purgeDeliveries(db: Db, now = new Date(), limit = 500): Promise<number> {
  return deliveryRepo.deleteDeliveriesBefore(db, new Date(now.getTime() - HISTORY_DAYS * 24 * 60 * MINUTE), maintenanceLimit(limit))
}

export const oldestDueNotification = deliveryRepo.oldestDueNotification

/** Telegram deliveries failing per cafe since `since` (the console's System health, P4, D192): counts and dates only. */
export async function telegramDeliveryHealth(db: Db, since: Date) {
  return deliveryRepo.deliveryHealth(db, since)
}

/** The service owns the delivery settlement, guard and destination timestamp in one atomic batch. */
export function markDelivered(db: Db, tenantId: string, id: string, token: string, destinationId: string, at: Date): Promise<boolean> {
  return tryGuardedBatch(db, [deliveryRepo.markDeliveredStatement(db, tenantId, id, token, at), requireOneChange(db), repo.sentStatement(db, tenantId, destinationId, at)])
}

/** The one mapping for notification rules, including the overview's batched rows. */
export function notificationRulesOf(rows: repo.RuleRow[]): NotificationRule[] {
  return rows.map(rule => ({ kind: rule.kind, destinationId: rule.destinationId, attachCsv: rule.kind === 'closing_summary' && rule.attachCsv }))
}
