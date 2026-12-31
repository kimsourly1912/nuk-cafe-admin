import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, isUniqueViolation, requireCount } from '#server/utils/batch'
import { drainMaintenance, maintenanceLimit } from '#server/utils/maintenance'
import { localDate, zonedInstant } from '#server/utils/weekly-windows'
import { idempotencyMismatch } from './platform.errors'
import * as repo from './platform.repository'
import * as auditRepo from './platform.audit.repository'
import * as outboxRepo from './platform.outbox.repository'
import * as jobsRepo from './platform.jobs.repository'
import * as usageRepo from './platform.usage.repository'
import { DAILY_LIMITS, describeError, hashRequest, IDEMPOTENCY_TTL_MS, OUTBOX_CLAIM_MS, OUTBOX_MAX_ATTEMPTS, retryDelayMs, USAGE_RETENTION_DAYS, USAGE_TIME_ZONE } from './platform.rules'
import type { AuditActor, AuditedRows, AuditEntry, CreationKey, CreationMark, DeliveryReport, IdempotencyScope, IdempotentWork, OutboxHandler, OutboxTarget, UsageCount } from './platform.types'

/**
 * Cross-cutting write helpers every feature uses (docs/server/architecture.md → Writing data,
 * D50): audit rows and outbox messages as statements for the caller's batch, idempotent actions,
 * and delivery of the outbox.
 */

/** An audit row, to put **in the same batch** as the change it records. */
export function auditStatement(db: Db, actor: AuditActor, entry: AuditEntry): Statement {
  return auditRepo.insertAuditStatement(db, actor, entry)
}

/** One audit row per row a set-based change is about to touch, in that row's cafe: put it before the change, in the same batch. */
export function auditRowsStatement(db: Db, by: Pick<AuditActor, 'userId' | 'requestId'>, entry: Pick<AuditEntry, 'action' | 'targetType'>, rows: AuditedRows): Statement {
  return auditRepo.insertAuditForRowsStatement(db, by, entry, rows)
}

/**
 * A must-not-lose side effect (an email, a notification), to put **in the same batch** as the
 * change that causes it. Delivered after the commit, at least once, by `platform:deliver-outbox`.
 * The payload holds ids and what the handler needs, never secrets it could look up instead.
 * `tenantId`: the tenant whose change it is (its handler acts there), `null` for the platform's own
 * (account emails). D138.
 */
export function outboxStatement(db: Db, tenantId: string | null, kind: string, payload: Record<string, unknown>): Statement {
  return outboxRepo.insertOutboxStatement(db, tenantId, kind, payload)
}

/** A deleted account's unsent mail of these kinds (payloads that name it as `accountId`) loses its address and content; for the erasure's batch. */
export function redactAccountMailStatement(db: Db, accountId: string, kinds: string[]): Statement {
  return outboxRepo.redactAccountMailStatement(db, accountId, kinds)
}

/**
 * Runs an action at most once per `Idempotency-Key` (architecture.md → Idempotency):
 * - a key seen before with the same request returns the stored response (`replayed: true`) and
 *   runs nothing;
 * - a key seen before with a different request is 422 `IDEMPOTENCY_MISMATCH`;
 * - otherwise `work()` builds the action's statements and response, and the key is stored **in the
 *   same batch**: the action and its key commit together or not at all. Two identical requests at
 *   once: the second batch fails on the key's unique index, changes nothing, and replays the first.
 *
 * `request` is what makes two calls "the same" (usually the validated body plus path ids).
 * `work().response` must be JSON: it's stored and returned as is on a replay.
 */
export async function withIdempotency<T>(
  db: Db,
  scope: IdempotencyScope,
  request: unknown,
  work: () => Promise<IdempotentWork<T>>,
  options: { onStale?: () => Error, now?: Date, replayOnly?: () => Error } = {},
): Promise<{ response: T, replayed: boolean }> {
  const requestHash = await hashRequest(request)
  const replay = async () => {
    const stored = await repo.findIdempotencyKey(db, scope)
    if (!stored) return undefined
    if (stored.requestHash !== requestHash) throw idempotencyMismatch()
    return { response: stored.response as T, replayed: true }
  }

  const earlier = await replay()
  if (earlier) return earlier
  if (options.replayOnly) throw options.replayOnly()

  const { statements, response } = await work()
  const expiresAt = new Date((options.now ?? new Date()).getTime() + IDEMPOTENCY_TTL_MS)
  try {
    // One atomic batch: the key and the action commit together or not at all.
    await db.batch([repo.insertIdempotencyKeyStatement(db, scope, requestHash, response, expiresAt), ...statements])
  }
  catch (error) {
    if (isUniqueViolation(error)) {
      const concurrent = await replay()
      if (concurrent) return concurrent
    }
    if (options.onStale && isStaleWrite(error)) throw options.onStale()
    throw error
  }
  return { response, replayed: false }
}

/*
 * The platform's own actions once per `Idempotency-Key`: making a cafe or a cafe request, giving a
 * cafe an owner. `idempotency_keys` needs a cafe and stores the whole answer (a new owner's password
 * would be in it), so the action's own audit entry carries the key instead: put
 * `creation: await creationMark(…)` in its metadata, `requireFirstCreation` after it in the same
 * batch, and ask `findCreation` before the write and after a refused one.
 */

/** The key and the request as hashes. The key itself isn't kept, so the request's hash can't be guessed at. */
export async function creationMark(key: string, request: unknown): Promise<CreationMark> {
  return { key: await hashRequest({ key }), request: await hashRequest({ key, request }) }
}

/** What this account already made with the key, or `undefined`; the key of a different request is 422 `IDEMPOTENCY_MISMATCH`. */
export async function findCreation(db: Db, creation: CreationKey) {
  const row = await auditRepo.findCreation(db, creation)
  if (!row?.targetId) return undefined
  const made = row.metadata?.creation as CreationMark | undefined
  if (made?.request !== creation.mark.request) throw idempotencyMismatch()
  return { id: row.targetId, metadata: row.metadata ?? {} }
}

/** A guard after the audit entry: another request with this key committed first, so nothing is saved. */
export function requireFirstCreation(db: Db, creation: CreationKey): Statement {
  return requireCount(db, auditRepo.creationCount(db, creation), 1)
}

/**
 * Counts one online action of a customer (D325), to put **in the same batch** as the action: the
 * guard stops the batch past the day's limit, so two requests at once can't both take the last
 * place, and a refused or failed action counts nothing.
 */
export function countDailyUsageStatements(db: Db, usage: UsageCount): Statement[] {
  return usageRepo.countUsageStatements(db, usageKey(usage), DAILY_LIMITS[usage.kind])
}

/** Whether the customer has used up the day's limit: to explain a refused batch, never to allow one. */
export async function dailyLimitReached(db: Db, usage: UsageCount): Promise<boolean> {
  return await usageRepo.usageCount(db, usageKey(usage)) >= DAILY_LIMITS[usage.kind]
}

/** When the day of a daily limit that `at` falls in began: midnight in Phnom Penh (`USAGE_TIME_ZONE`). */
export const usageDayStart = (at: Date): Date => zonedInstant(localDate(at, USAGE_TIME_ZONE), 0, USAGE_TIME_ZONE)

const usageKey = ({ at, ...usage }: UsageCount) => ({ ...usage, day: localDate(at, USAGE_TIME_ZONE) })

/** A guest's counts join the account's, in every cafe: joining never starts the day again (D317). */
export const joinUsageStatements = usageRepo.joinUsageStatements
/** The account's counts, in every cafe, for its deletion. */
export const deleteUsageStatement = usageRepo.deleteUsageStatement

/** Daily: removes counts older than 35 days, at most `limit` rows. Returns how many. */
export async function purgeDailyUsage(db: Db, now = new Date(), limit = 500): Promise<number> {
  const oldestKept = localDate(new Date(now.getTime() - USAGE_RETENTION_DAYS * 86400_000), USAGE_TIME_ZONE)
  return usageRepo.deleteUsageBefore(db, oldestKept, maintenanceLimit(limit))
}

/** Removes keys past their 24 hours. Returns how many. */
export async function expireIdempotencyKeys(db: Db, now = new Date(), limit = 500): Promise<number> {
  return repo.deleteIdempotencyKeysBefore(db, now, limit)
}

/**
 * Delivers due outbox messages. Each is claimed first (a conditional update), so overlapping runs
 * never send it at once. Success marks it `sent`; a failure (or no handler for its kind) retries
 * with backoff (1, 2, 4 … minutes, at most 6 h) and, after `OUTBOX_MAX_ATTEMPTS`, marks it
 * `failed`. A run that dies mid-send leaves the claim to expire, and the message is sent again:
 * delivery is **at least once**, so handlers must tolerate a repeat (e.g. pass the message id as
 * the mail provider's idempotency key). `kinds` limits a run to those kinds: a request that just
 * wrote an order event delivers it at once (D150), leaving the rest to the scheduled run.
 */
export async function deliverOutbox(
  db: Db,
  handlers: Record<string, OutboxHandler>,
  options: OutboxTarget & { now?: Date, limit?: number, budgetMs?: number } = {},
): Promise<DeliveryReport & { failures: { id: string, kind: string, attempt: number, error: string, final: boolean }[] }> {
  const now = options.now ?? new Date()
  const report = { sent: 0, retried: 0, failed: 0, skipped: 0, failures: [] as { id: string, kind: string, attempt: number, error: string, final: boolean }[] }

  if (options.ids && !options.ids.length) return report
  const started = Date.now()
  for (const message of await outboxRepo.dueMessages(db, now, options.limit ?? 25, options)) {
    if (Date.now() - started >= (options.budgetMs ?? 20_000)) break
    const current = options.now ?? new Date()
    const claim = await outboxRepo.claimMessage(db, message.id, new Date(current.getTime() + OUTBOX_CLAIM_MS), current)
    if (!claim) {
      report.skipped++
      continue
    }
    const { attempts: attempt, claimToken: token } = claim
    try {
      const handler = handlers[message.kind]
      if (!handler) throw new Error(`No handler for outbox messages of kind "${message.kind}"`)
      await handler({ id: message.id, tenantId: message.tenantId, kind: message.kind, payload: message.payload, attempt })
      if (await outboxRepo.markSent(db, message.id, token, new Date())) report.sent++
      else report.skipped++
    }
    catch (error) {
      const text = describeError(error)
      const final = attempt >= OUTBOX_MAX_ATTEMPTS
      if (final) {
        if (await outboxRepo.markFailed(db, message.id, token, text)) report.failed++
        else {
          report.skipped++
          continue
        }
      }
      else {
        if (await outboxRepo.markRetry(db, message.id, token, new Date((options.now ?? new Date()).getTime() + retryDelayMs(attempt)), text)) report.retried++
        else {
          report.skipped++
          continue
        }
      }
      report.failures.push({ id: message.id, kind: message.kind, attempt, error: text, final })
    }
  }
  return report
}

/** Audit rows by action, newest first (the console's Activity, D191). */
export const listAuditEvents = auditRepo.listAuditEvents
export const auditEntriesOf = auditRepo.auditEntriesOf
export const actorAuditCountSince = auditRepo.actorAuditCountSince

/** Which accounts were made for a cafe, by its own history (D316): a list for reads, a count for a batch's guard. */
export const accountsCreatedFor = auditRepo.accountsCreatedFor
export const accountCreationCount = auditRepo.accountCreationCount
export const confirmationUnknown = auditRepo.confirmationUnknown
export const confirmationRecorded = auditRepo.confirmationRecorded
export const EMAIL_CONFIRMED_ACTION = auditRepo.EMAIL_CONFIRMED_ACTION
export const accountLinkedTo = auditRepo.accountLinkedTo
/** The other way round, for the account's deletion. */
export const guestsLinkedTo = auditRepo.guestsLinkedTo
export const GUEST_LINK_ACTION = auditRepo.GUEST_LINK_ACTION

/** System health (P4, D192): each job's latest outcome, and unsent outbox messages per kind and cafe. */
export async function recordJobRun(db: Db, job: string, outcome: 'success' | 'failure', now: Date): Promise<void> {
  await db.batch([jobsRepo.upsertJobRunStatement(db, job, outcome, now)])
}
export const jobRunRows = jobsRepo.listJobRuns
export const outboxHealth = outboxRepo.outboxHealth
export const recentOutboxMessages = outboxRepo.recentMessages

export const readJobCursor = jobsRepo.currentJobCursor
export async function saveJobCursor(db: Db, job: string, cursor: string | null, result: { processed?: number, failures?: number, now?: Date } = {}): Promise<void> {
  await db.batch([jobsRepo.upsertJobCursorStatement(db, job, cursor, result, result.now ?? new Date())])
}
export const jobProgress = jobsRepo.findJobProgress
export const oldestDueOutbox = outboxRepo.oldestDueOutbox

/**
 * Hourly maintenance: scrubs up to `limit` expired links, then deletes what was sent more than
 * `sentRetentionDays` ago, `limit` rows a batch, until none is left or its time is up (the next run
 * goes on). Zero days keeps sent metadata. Unsent and failed messages are never deleted.
 */
export async function maintainOutbox(db: Db, options: { now?: Date, limit?: number, sentRetentionDays?: number } = {}) {
  const now = options.now ?? new Date()
  const limit = options.limit ?? 500
  const redacted = await outboxRepo.redactExpiredMail(db, now, limit)
  const days = options.sentRetentionDays ?? 0
  const removed = Number.isInteger(days) && days > 0
    ? await drainMaintenance(batch => outboxRepo.deleteSentOutboxBefore(db, new Date(now.getTime() - days * 86400_000), batch), { batchSize: limit, budgetMs: 2500 })
    : 0
  return { redacted, removed }
}

/** Optional production readiness signal; the deployment decides which jobs must be running. */
export async function isJobCurrent(db: Db, job: string, maxAgeSeconds: number, now = new Date()): Promise<boolean> {
  const progress = await jobsRepo.findJobProgress(db, job)
  const at = progress?.succeededAt
  // A concurrent run may finish after this request captured `now`; that is fresh success.
  return Boolean(at && now.getTime() - at.getTime() <= maxAgeSeconds * 1000)
}
