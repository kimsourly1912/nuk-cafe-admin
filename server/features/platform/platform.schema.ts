import { sql } from 'drizzle-orm'
import { check, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { AnySQLiteColumn } from 'drizzle-orm/sqlite-core'
import { schema as authSchema } from '#auth/schema'
import { newId } from '#server/utils/ids'
import { PLATFORM_ACTIONS } from '#shared/contracts/platform-activity'

/**
 * Platform tables (docs/server/data-model.md → Platform, D50): the audit trail, idempotency keys
 * and the outbox. Registered with NuxtHub through the `hub:db:schema:extend` hook (nuxt.config.ts).
 * Column names are snake_case in SQL (NuxtHub's `casing`).
 */

const nowMs = sql`(cast(unixepoch('subsecond') * 1000 as integer))`
const instant = () => integer({ mode: 'timestamp_ms' })
const id = () => text().primaryKey().$defaultFn(() => newId())

/** The audit entries that made an account for a cafe (D316). */
const ACCOUNT_MAKING_ACTIONS = ['staff.create', 'tenant.owner.add', 'tenant.owner.transfer'] as const

/** SQLite uses a partial index only when the query repeats its condition with the values written out, not bound. */
const oneOf = (column: AnySQLiteColumn, values: readonly string[]) => sql`${column} in (${sql.raw(values.map(value => `'${value}'`).join(', '))})`

/**
 * Append-only record of privileged changes, written in the same batch as the change. The actor
 * is plain text, not a foreign key, so history survives if an account is removed. `metadata` is
 * JSON and never holds secrets or full personal data.
 */
export const auditEvents = sqliteTable('audit_events', {
  id: id(),
  /** The tenant it happened in; `null`: the platform's (no cafe's). D139. */
  tenantId: text().references(() => authSchema!.organization.id, { onDelete: 'restrict' }),
  /** `null`: the system (seed task, scheduled jobs). */
  actorId: text(),
  action: text().notNull(),
  targetType: text().notNull(),
  targetId: text(),
  branchId: text(),
  metadata: text({ mode: 'json' }).$type<Record<string, unknown>>(),
  requestId: text(),
  at: instant().notNull().default(nowMs),
}, t => [
  index('audit_events_target_idx').on(t.targetType, t.targetId),
  index('audit_events_at_idx').on(t.at),
  index('audit_events_actor_idx').on(t.actorId, t.at),
  index('audit_events_tenant_idx').on(t.tenantId, t.at),
  // The console's Activity: only the platform team's entries, whatever the cafes write (D322). A new
  // action in `PLATFORM_ACTIONS` changes this condition, so it needs a migration that remakes the index.
  index('audit_events_platform_idx').on(t.at, t.id).where(oneOf(t.action, PLATFORM_ACTIONS)),
  // Which accounts were made for a cafe, on its staff list (D322).
  index('audit_events_account_made_idx').on(t.tenantId, t.targetType, t.targetId).where(oneOf(t.action, ACCOUNT_MAKING_ACTIONS)),
])

/** The conditions of the two partial indexes above, for the queries they serve. */
export const isPlatformEntry = oneOf(auditEvents.action, PLATFORM_ACTIONS)
export const isAccountMaking = oneOf(auditEvents.action, ACCOUNT_MAKING_ACTIONS)

/**
 * One row per (tenant, actor, operation, key): the stored result a retry gets back. Written in the
 * same batch as the action, so the action and its key commit together or not at all. The tenant is
 * part of the scope (D139): one account acting in two cafes never replays one cafe's answer in the
 * other.
 */
export const idempotencyKeys = sqliteTable('idempotency_keys', {
  id: id(),
  tenantId: text().notNull().references(() => authSchema!.organization.id, { onDelete: 'restrict' }),
  actorId: text().notNull(),
  operation: text().notNull(),
  key: text().notNull(),
  requestHash: text().notNull(),
  response: text({ mode: 'json' }).$type<unknown>(),
  createdAt: instant().notNull().default(nowMs),
  expiresAt: instant().notNull(),
}, t => [
  uniqueIndex('idempotency_keys_scope_idx').on(t.tenantId, t.actorId, t.operation, t.key),
  index('idempotency_keys_expires_at_idx').on(t.expiresAt),
])

export const USAGE_SCOPES = ['customer'] as const
export const USAGE_KINDS = ['orders', 'order_cancels'] as const
export type UsageKind = typeof USAGE_KINDS[number]

/**
 * How often one customer did something in one cafe on one day (D325), counted in the same batch as
 * the action. `scopeId` is the account or guest: plain text like `idempotency_keys.actorId`, and the
 * account's deletion removes its rows. The key starts with the scope, so one lookup finds a cafe's
 * count and the same index finds everything of an account that is joined or deleted.
 */
export const usageDaily = sqliteTable('usage_daily', {
  scope: text({ enum: USAGE_SCOPES }).notNull(),
  scopeId: text().notNull(),
  tenantId: text().notNull().references(() => authSchema!.organization.id, { onDelete: 'restrict' }),
  /** `YYYY-MM-DD` in `USAGE_TIME_ZONE`. */
  day: text().notNull(),
  kind: text({ enum: USAGE_KINDS }).notNull(),
  count: integer().notNull(),
}, t => [
  primaryKey({ columns: [t.scope, t.scopeId, t.tenantId, t.day, t.kind] }),
  index('usage_daily_day_idx').on(t.day),
  check('usage_daily_scope_check', sql`${t.scope} in ('customer')`),
  check('usage_daily_kind_check', sql`${t.kind} in ('orders', 'order_cancels')`),
  check('usage_daily_count_check', sql`${t.count} > 0`),
])

export const OUTBOX_STATUSES = ['pending', 'sent', 'failed'] as const
export type OutboxStatus = typeof OUTBOX_STATUSES[number]

/**
 * Must-not-lose side effects (emails, notifications), written in the same batch as the change that
 * causes them and delivered after the commit by `platform:deliver-outbox`, at least once.
 * `lockedUntil` is a delivery claim: two overlapping runs never send the same message at once.
 */
export const outboxMessages = sqliteTable('outbox_messages', {
  id: id(),
  /** The tenant whose change caused it (an order's alert); `null`: the platform's (account emails). D138. */
  tenantId: text().references(() => authSchema!.organization.id, { onDelete: 'restrict' }),
  kind: text().notNull(),
  payload: text({ mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  status: text({ enum: OUTBOX_STATUSES }).notNull().default('pending'),
  attempts: integer().notNull().default(0),
  nextAttemptAt: instant().notNull().default(nowMs),
  lockedUntil: instant(),
  /** Unique owner of this delivery lease; stale workers cannot finalize a new claim. */
  claimToken: text(),
  lastError: text(),
  createdAt: instant().notNull().default(nowMs),
  sentAt: instant(),
}, t => [
  index('outbox_messages_due_idx').on(t.status, t.nextAttemptAt),
  index('outbox_messages_order_idx').on(t.tenantId, t.kind, sql`json_extract(${t.payload}, '$.orderId')`),
  index('outbox_messages_expiry_idx').on(t.kind, t.createdAt),
  index('outbox_messages_sent_idx').on(t.status, t.sentAt),
  // System health: what hasn't been sent, however many were (D322).
  index('outbox_messages_unsent_idx').on(t.kind, t.tenantId).where(sql`${t.status} in ('pending', 'failed')`),
  check('outbox_messages_status_check', sql`${t.status} in ('pending', 'sent', 'failed')`),
])

/** Operational progress, independent of a tenant's business data. Tasks may safely repeat work. */
export const jobCursors = sqliteTable('job_cursors', {
  job: text().primaryKey(),
  cursor: text(),
  updatedAt: instant().notNull().default(nowMs),
  /** Last page with useful progress (or a successful empty page), distinct from activity. */
  succeededAt: instant(),
  processed: integer().notNull().default(0),
  failures: integer().notNull().default(0),
})

/**
 * Each scheduled job's latest outcome (P4, D192), written by `runJob`: System health shows when a
 * job last ran, last succeeded, last failed and how many runs in a row failed. Never an error's
 * text (it can name an address or a token). A success is written at most every
 * `JOB_RUN_SUCCESS_EVERY_MS` while nothing failed, so a job running every minute costs one write
 * every 5 minutes, not 1,440 a day.
 */
export const jobRuns = sqliteTable('job_runs', {
  job: text().primaryKey(),
  lastRunAt: instant().notNull(),
  lastSuccessAt: instant(),
  lastFailureAt: instant(),
  failuresInARow: integer().notNull().default(0),
})
