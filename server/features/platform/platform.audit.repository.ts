import { and, asc, count, desc, eq, exists, gte, inArray, isNotNull, lt, not, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { SQLiteColumn } from 'drizzle-orm/sqlite-core'
import type { Db, Statement } from '#server/utils/batch'
import { readInChunks } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { inJsonArray } from '#server/utils/query'
import { PLATFORM_ACTIONS } from '#shared/contracts/platform-activity'
import { auditEvents, isAccountMaking, isPlatformEntry } from './platform.schema'
import type { AuditActor, AuditedRows, AuditEntry, AuditFilter, AuditRow, CreationKey } from './platform.types'

// --- Columns and conditions ---

const auditColumns = { id: auditEvents.id, at: auditEvents.at, tenantId: auditEvents.tenantId, actorId: auditEvents.actorId, action: auditEvents.action, targetType: auditEvents.targetType, targetId: auditEvents.targetId, metadata: auditEvents.metadata }

/** A `staff.create` entry of the cafe that made a new account (its target), not one that existed. */
const newStaffAccount = (tenantId: string) => and(
  eq(auditEvents.targetType, 'user'),
  eq(auditEvents.tenantId, tenantId),
  eq(auditEvents.action, 'staff.create'),
  isAccountMaking,
  sql`json_extract(${auditEvents.metadata}, '$.existingAccount') = 0`,
)

/** A platform entry that made a new account as the cafe's owner. The cafe is the target; `newOwnerId` is the person. */
const newOwnerAccount = (tenantId: string) => and(
  eq(auditEvents.targetType, 'tenant'),
  eq(auditEvents.targetId, tenantId),
  eq(auditEvents.tenantId, tenantId),
  inArray(auditEvents.action, ['tenant.owner.add', 'tenant.owner.transfer']),
  isAccountMaking,
  sql`json_extract(${auditEvents.metadata}, '$.newAccount') = 1`,
)
const newOwnerId = sql<string>`coalesce(json_extract(${auditEvents.metadata}, '$.ownerId'), json_extract(${auditEvents.metadata}, '$.toId'))`

/** The person's email was proven: the link opened as the signed-in account, or a password reset by email (D316). */
export const EMAIL_CONFIRMED_ACTION = 'identity.email.confirm'

/** A guest's orders joined an account (D156): the actor is the account, the target the guest. */
export const GUEST_LINK_ACTION = 'identity.guest.link'

// --- Reads ---

/**
 * Across cafes: platform audit rows with one of `actions`, newest first, a page at a time (the platform console's Activity,
 * D191). The action list is the boundary: a cafe's own rows never match it. The platform's actions
 * are served by `audit_events_platform_idx`, which holds nothing else: `+` keeps a filter on a cafe
 * or an actor from choosing the index of that cafe's or actor's whole history instead (D322).
 */
export async function listAuditEvents(db: Db, filter: AuditFilter): Promise<{ rows: AuditRow[], total: number }> {
  const platformOnly = filter.actions.every(action => (PLATFORM_ACTIONS as readonly string[]).includes(action))
  const where = and(
    platformOnly ? isPlatformEntry : undefined,
    inJsonArray(auditEvents.action, filter.actions),
    filter.actorId ? sql`+${auditEvents.actorId} = ${filter.actorId}` : undefined,
    filter.tenantId ? sql`+${auditEvents.tenantId} = ${filter.tenantId}` : undefined,
    filter.since ? gte(auditEvents.at, filter.since) : undefined,
    filter.before ? lt(auditEvents.at, filter.before) : undefined,
  )
  const [rows, [total]] = await db.batch([
    db.select(auditColumns)
      .from(auditEvents).where(where).orderBy(desc(auditEvents.at), desc(auditEvents.id)).limit(filter.limit).offset(filter.offset),
    db.select({ total: count() }).from(auditEvents).where(where),
  ])
  return { rows, total: total?.total ?? 0 }
}

/** Across cafes: what one platform actor did since `since`, as a scalar subquery for a guard in the caller's batch. */
export function actorAuditCountSince(db: Db, actorId: string, action: string, since: Date): SQL {
  return db.$count(auditEvents, and(eq(auditEvents.actorId, actorId), eq(auditEvents.action, action), gte(auditEvents.at, since)))
}

/** Of these accounts, the ones the cafe's own history says were made for it. No entry: not in the set. Uses `audit_events_account_made_idx`. */
export async function accountsCreatedFor(db: Db, tenantId: string, userIds: string[]): Promise<Set<string>> {
  const [staff, owners] = await Promise.all([
    readInChunks(userIds, ids => db.select({ userId: auditEvents.targetId }).from(auditEvents)
      .where(and(newStaffAccount(tenantId), inArray(auditEvents.targetId, ids)))),
    readInChunks(userIds, ids => db.select({ userId: newOwnerId }).from(auditEvents)
      .where(and(newOwnerAccount(tenantId), inArray(newOwnerId, ids)))),
  ])
  return new Set([...staff, ...owners].flatMap(row => row.userId ?? []))
}

/** The entries that say the account was made for the cafe, as a scalar for a guard in the caller's batch. */
export function accountCreationCount(db: Db, tenantId: string, userId: string): SQL {
  const staff = db.$count(auditEvents, and(newStaffAccount(tenantId), eq(auditEvents.targetId, userId)))
  const owners = db.$count(auditEvents, and(newOwnerAccount(tenantId), eq(newOwnerId, userId)))
  return sql`${staff} + ${owners}`
}

/** Across cafes: the person confirmed the account's email at some time, whatever changed on the account since. Uses `audit_events_target_idx`. */
export function confirmationRecorded(db: Db, userId: SQL | SQLiteColumn): SQL {
  return exists(db.select({ one: sql`1` }).from(auditEvents).where(and(eq(auditEvents.targetType, 'user'), eq(auditEvents.targetId, userId), eq(auditEvents.action, EMAIL_CONFIRMED_ACTION))))
}

/**
 * Across cafes: an account is the platform's. Accounts made for someone else were once marked confirmed from the start. Their creation entry has
 * no `startsUnconfirmed`, so whether the person proved the email is known only from a later
 * confirmation entry (D316). True for such an account without one.
 */
export function confirmationUnknown(db: Db, userId: SQL | SQLiteColumn): SQL {
  const old = sql`json_extract(${auditEvents.metadata}, '$.startsUnconfirmed') is null`
  const made = (condition: SQL | undefined) => exists(db.select({ one: sql`1` }).from(auditEvents).where(and(condition, old)))
  return and(
    or(
      made(and(eq(auditEvents.targetType, 'user'), eq(auditEvents.targetId, userId), eq(auditEvents.action, 'staff.create'), sql`json_extract(${auditEvents.metadata}, '$.existingAccount') = 0`)),
      made(and(eq(auditEvents.targetType, 'tenant'), inArray(auditEvents.action, ['tenant.owner.add', 'tenant.owner.transfer']), sql`json_extract(${auditEvents.metadata}, '$.newAccount') = 1`, eq(newOwnerId, userId))),
    ),
    not(confirmationRecorded(db, userId)),
  )!
}

/**
 * Across cafes: the account a guest's orders joined, or null. The link and the move are one batch, so
 * a statement reading this at commit sends a later order the same way. Uses `audit_events_target_idx`.
 */
export function accountLinkedTo(db: Db, guestId: string): SQL<string | null> {
  const link = db.select({ accountId: auditEvents.actorId }).from(auditEvents)
    .where(and(eq(auditEvents.targetType, 'user'), eq(auditEvents.targetId, guestId), eq(auditEvents.action, GUEST_LINK_ACTION)))
    .orderBy(asc(auditEvents.at), asc(auditEvents.id)).limit(1)
  return sql<string | null>`(${link})`
}

/** Across cafes: the guests whose orders joined this account, as a subquery. Uses `audit_events_actor_idx`. */
export function guestsLinkedTo(db: Db, accountId: string) {
  return db.select({ id: auditEvents.targetId }).from(auditEvents)
    .where(and(eq(auditEvents.actorId, accountId), eq(auditEvents.action, GUEST_LINK_ACTION), isNotNull(auditEvents.targetId)))
}

/** One account's entries that made something with this key (`creationMark`). Uses `audit_events_actor_idx`. */
const createdWith = (creation: CreationKey) => and(
  eq(auditEvents.actorId, creation.actorId),
  eq(auditEvents.action, creation.action),
  sql`json_extract(${auditEvents.metadata}, '$.creation.key') = ${creation.mark.key}`,
)

/** Across cafes: what this account already made with the key. Its own entries only. */
export async function findCreation(db: Db, creation: CreationKey): Promise<Pick<AuditRow, 'targetId' | 'metadata'> | undefined> {
  const [row] = await db.select({ targetId: auditEvents.targetId, metadata: auditEvents.metadata }).from(auditEvents).where(createdWith(creation)).limit(1)
  return row
}

/** Across cafes: how often this account used the key, as a scalar for a guard in the caller's batch. */
export function creationCount(db: Db, creation: CreationKey): SQL {
  return db.$count(auditEvents, createdWith(creation))
}

/** One cafe's entries of an action on these targets, for a screen that says why something ended. Uses `audit_events_target_idx`. */
export function auditEntriesOf(db: Db, tenantId: string, action: string, targetType: string, targetIds: string[]): Promise<Pick<AuditRow, 'targetId' | 'at' | 'metadata'>[]> {
  return readInChunks(targetIds, ids => db.select({ targetId: auditEvents.targetId, at: auditEvents.at, metadata: auditEvents.metadata }).from(auditEvents)
    .where(and(
      eq(auditEvents.targetType, targetType),
      inArray(auditEvents.targetId, ids),
      eq(auditEvents.tenantId, tenantId),
      eq(auditEvents.action, action),
    )))
}

// --- Write statements ---

export function insertAuditStatement(db: Db, actor: AuditActor, entry: AuditEntry): Statement {
  return db.insert(auditEvents).values({
    id: newId(),
    tenantId: actor.tenantId,
    actorId: actor.userId,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId ?? null,
    branchId: entry.branchId ?? null,
    metadata: entry.metadata ?? null,
    requestId: actor.requestId ?? null,
  })
}

/**
 * Across cafes: one entry per row of `rows.table` that matches `rows.where` when the statement runs, in that
 * row's own cafe. For a change to rows the caller can't list beforehand: put it before the statement that changes them.
 */
export function insertAuditForRowsStatement(db: Db, by: Pick<AuditActor, 'userId' | 'requestId'>, entry: Pick<AuditEntry, 'action' | 'targetType'>, rows: AuditedRows): Statement {
  // Every column in the table's order, as Drizzle's insert from a select asks.
  return db.insert(auditEvents).select(db.select({
    id: sql<string>`lower(hex(randomblob(16)))`.as('id'),
    tenantId: sql<string>`${rows.tenantId}`.as('tenant_id'),
    actorId: sql<string | null>`${by.userId}`.as('actor_id'),
    action: sql<string>`${entry.action}`.as('action'),
    targetType: sql<string>`${entry.targetType}`.as('target_type'),
    targetId: sql<string>`${rows.targetId}`.as('target_id'),
    branchId: sql<string | null>`null`.as('branch_id'),
    metadata: sql<Record<string, unknown>>`${rows.metadata}`.as('metadata'),
    requestId: sql<string | null>`${by.requestId ?? null}`.as('request_id'),
    at: sql<Date>`${sql.param(rows.at, auditEvents.at)}`.as('at'),
  }).from(rows.table).where(rows.where))
}
