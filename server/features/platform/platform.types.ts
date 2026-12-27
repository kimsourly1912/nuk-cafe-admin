import type { SQL } from 'drizzle-orm'
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core'
import type { Statement } from '#server/utils/batch'
import type { UsageKind } from './platform.schema'

/** Who changed something, as the audit trail records it (usually the access helpers' actor). */
export interface AuditActor {
  /** `null`: the system (seed task, scheduled jobs). */
  userId: string | null
  /** The tenant it happened in (the actor's); `null`: the platform's. D139. */
  tenantId: string | null
  requestId?: string
}

export interface AuditEntry {
  /** `<feature>.<target>.<verb>`, e.g. `staff.access.update`, `menu.item.update`. */
  action: string
  targetType: string
  targetId?: string | null
  branchId?: string | null
  /** Field names changed, ids, counts: never secrets or full personal data. */
  metadata?: Record<string, unknown>
}

/** The rows a set-based change is about to touch, each with its own audit entry. */
export interface AuditedRows {
  table: SQLiteTable
  tenantId: SQLiteColumn
  targetId: SQLiteColumn
  where: SQL
  /** A JSON object, built from the row. */
  metadata: SQL
  at: Date
}

/** Which audit rows to read (the platform console's Activity, D191). */
export interface AuditFilter {
  /** Only these actions: required, so no caller reads every cafe's history by accident. */
  actions: readonly string[]
  actorId?: string
  tenantId?: string
  /** `at >= since` and `at < before`. */
  since?: Date
  before?: Date
  limit: number
  offset: number
}

export interface AuditRow {
  id: string
  at: Date
  tenantId: string | null
  actorId: string | null
  action: string
  targetType: string
  targetId: string | null
  metadata: Record<string, unknown> | null
}

/** An idempotent action's scope: one key per tenant, actor and operation (D139). */
export interface IdempotencyScope {
  /** The tenant the action runs in: the same key in another cafe is another action. */
  tenantId: string
  actorId: string
  /** e.g. `orders.place`, `loyalty.exchange`. */
  operation: string
  /** The client's `Idempotency-Key` (a UUID per user action). */
  key: string
}

/** What an idempotent action produces: the statements to commit and the result to return. */
export interface IdempotentWork<T> {
  statements: Statement[]
  response: T
}

/** Delivers one outbox message. Throwing schedules a retry. Must tolerate a repeat (at-least-once). */
/** `tenantId`: the tenant the message belongs to (`null`: the platform's, D138). */
export type OutboxHandler = (message: { id: string, tenantId: string | null, kind: string, payload: Record<string, unknown>, attempt: number }) => Promise<void>

export interface DeliveryReport {
  sent: number
  retried: number
  failed: number
  skipped: number
}

/** Optional targeting for immediate dispatch; a request never scans another order's backlog. */
export interface OutboxTarget {
  kinds?: string[]
  ids?: string[]
  order?: { tenantId: string, orderId: string }
}

/** What an audit entry keeps of the request that made its record (`creationMark`): hashes only. */
export interface CreationMark {
  key: string
  request: string
}

/** Whose creation, of what, with which key. */
export interface CreationKey {
  actorId: string
  action: string
  mark: CreationMark
}

/** One online action counted towards a customer's day in one cafe (D325). */
export interface UsageCount {
  tenantId: string
  /** The account or guest; SQL when the batch itself finds out who that is. */
  customerId: string | SQL<string>
  kind: UsageKind
  at: Date
}
