import { and, desc, eq, getTableColumns, gt, gte, inArray, isNull, lt, notExists, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { Db, Statement } from '#server/utils/batch'
import { requireAtMost, requireCount } from '#server/utils/batch'
import { byId, firstRow, inTenant } from '#server/utils/query'
import { ownerCanSignIn } from '#server/features/identity'
import { auditRowsStatement } from '#server/features/platform'
import { activeCafe } from '#server/features/tenants'
import { member, organization } from '#server/db/tables'
import { supportCodeReservations, supportGrants, supportVisits } from './support.schema'

// --- Row types ---

export interface GrantRow {
  id: string
  tenantId: string
  grantedBy: string
  grantedAt: Date
  expiresAt: Date
  endedAt: Date | null
  endedBy: string | null
}

export interface VisitRow {
  id: string
  tenantId: string
  grantId: string
  userId: string
  sessionId: string
  openedAt: Date
  expiresAt: Date
  closedAt: Date | null
}

interface AuditBy { userId: string, requestId?: string }

// --- Columns and conditions ---

const grantColumns = getTableColumns(supportGrants)

const visitColumns = getTableColumns(supportVisits)

const visitOpen = (now: Date) => and(isNull(supportVisits.closedAt), gt(supportVisits.expiresAt, now))

const grantActive = (now: Date) => and(isNull(supportGrants.endedAt), gt(supportGrants.expiresAt, now))

// --- Reads ---

/** The grant in force for the cafe, if any; uses support_grants_tenant_idx. */
export async function findActiveGrant(db: Db, tenantId: string, now: Date): Promise<GrantRow | undefined> {
  return firstRow(db.select(grantColumns).from(supportGrants)
    .where(inTenant(supportGrants, tenantId, grantActive(now)))
    .orderBy(desc(supportGrants.grantedAt), desc(supportGrants.id)))
}

/** The latest grants and their visits in one snapshot. Uses support_grants_tenant_idx and support_visits_grant_idx. */
export async function historyRows(db: Db, tenantId: string, limit: number): Promise<{ grants: GrantRow[], visits: VisitRow[] }> {
  const recent = db.select({ id: supportGrants.id, tenantId: supportGrants.tenantId }).from(supportGrants)
    .where(inTenant(supportGrants, tenantId))
    .orderBy(desc(supportGrants.grantedAt), desc(supportGrants.id)).limit(limit).as('recent_grants')
  const [grants, visits] = await db.batch([
    db.select(grantColumns).from(supportGrants).where(inTenant(supportGrants, tenantId))
      .orderBy(desc(supportGrants.grantedAt), desc(supportGrants.id)).limit(limit),
    db.select(visitColumns).from(supportVisits)
      .innerJoin(recent, and(eq(recent.tenantId, supportVisits.tenantId), eq(recent.id, supportVisits.grantId)))
      .where(inTenant(supportVisits, tenantId))
      .orderBy(desc(supportVisits.openedAt), desc(supportVisits.id)),
  ])
  return { grants, visits }
}

/** This session's open visit under a grant still in force; uses support_visits_session_idx. */
export async function findOpenVisit(db: Db, tenantId: string, sessionId: string, now: Date): Promise<(VisitRow & { grantExpiresAt: Date }) | undefined> {
  const row = await firstRow(db.select({ visit: visitColumns, grantExpiresAt: supportGrants.expiresAt }).from(supportVisits)
    .innerJoin(supportGrants, and(eq(supportGrants.tenantId, supportVisits.tenantId), eq(supportGrants.id, supportVisits.grantId)))
    .where(inTenant(
      supportVisits,
      tenantId,
      eq(supportVisits.sessionId, sessionId),
      isNull(supportVisits.closedAt),
      gt(supportVisits.expiresAt, now),
      grantActive(now),
    ))
    .orderBy(desc(supportVisits.openedAt), desc(supportVisits.id)))
  return row ? { ...row.visit, grantExpiresAt: row.grantExpiresAt } : undefined
}

// --- Guards ---

/** Aborts if the cafe already has a grant in force. */
export function requireNoActiveGrant(db: Db, tenantId: string, now: Date): Statement {
  return requireCount(db, db.$count(supportGrants, inTenant(supportGrants, tenantId, grantActive(now))), 0)
}

/** Aborts unless the cafe's grant is still in force. */
export function requireGrantActive(db: Db, tenantId: string, grantId: string, now: Date): Statement {
  return requireCount(db, db.$count(supportGrants, and(byId(supportGrants, tenantId, grantId), grantActive(now))), 1)
}

/** Aborts if the cafe was paused meanwhile. */
export function requireActiveCafe(db: Db, tenantId: string): Statement {
  return requireCount(db, db.$count(organization, and(eq(organization.id, tenantId), activeCafe)), 1)
}

/** Aborts unless this session has a visit open in the cafe. */
export function requireSessionVisitOpen(db: Db, tenantId: string, sessionId: string, now: Date): Statement {
  return requireCount(db, sql`${db.$count(supportVisits, inTenant(supportVisits, tenantId, eq(supportVisits.sessionId, sessionId), visitOpen(now)))} > 0`, 1)
}

/** Pending checks and audit-recorded failures share the same rolling budget. */
export function requireCodeSlot(db: Db, userId: string, since: Date, failures: SQL, limit: number): Statement {
  const pending = db.$count(supportCodeReservations, and(eq(supportCodeReservations.userId, userId), gte(supportCodeReservations.reservedAt, since)))
  return requireAtMost(db, sql`${pending} + ${failures}`, limit - 1)
}

// --- Write statements ---

export function pruneCodeSlotsStatement(db: Db, userId: string, since: Date): Statement {
  return db.delete(supportCodeReservations).where(and(eq(supportCodeReservations.userId, userId), lt(supportCodeReservations.reservedAt, since)))
}

export function reserveCodeSlotStatement(db: Db, userId: string, id: string, now: Date): Statement {
  return db.insert(supportCodeReservations).values({ id, userId, reservedAt: now })
}

export function releaseCodeSlotStatement(db: Db, userId: string, id: string): Statement {
  return db.delete(supportCodeReservations).where(and(eq(supportCodeReservations.userId, userId), eq(supportCodeReservations.id, id)))
}

export function insertGrantStatement(db: Db, row: { id: string, tenantId: string, grantedBy: string, grantedAt: Date, expiresAt: Date }): Statement {
  return db.insert(supportGrants).values(row)
}

/** Ends the grant if it is still in force. Follow it with `requireOneChange`. */
export function endGrantStatement(db: Db, tenantId: string, grantId: string, endedBy: string, now: Date): Statement {
  return db.update(supportGrants).set({ endedAt: now, endedBy })
    .where(and(byId(supportGrants, tenantId, grantId), grantActive(now)))
}

/** Closes the grant's open, unexpired visits. */
export function closeGrantVisitsStatement(db: Db, tenantId: string, grantId: string, now: Date): Statement {
  return db.update(supportVisits).set({ closedAt: now })
    .where(inTenant(
      supportVisits,
      tenantId,
      eq(supportVisits.grantId, grantId),
      isNull(supportVisits.closedAt),
      gt(supportVisits.expiresAt, now),
    ))
}

/**
 * Across cafes: ends the grants in force that this person gave (in one cafe with `tenantId`, or
 * everywhere) where they are no longer an owner who can sign in, and closes the open visits under
 * them (D319). For the batch that takes the ownership away or bans the account: put it **after** the
 * statements that do, so a grant is judged by what the batch leaves.
 */
export function endFormerOwnerGrantsStatements(db: Db, by: AuditBy, lost: { userId: string, tenantId?: string }, now: Date): Statement[] {
  const grants = and(
    eq(supportGrants.grantedBy, lost.userId),
    lost.tenantId ? eq(supportGrants.tenantId, lost.tenantId) : undefined,
    grantActive(now),
    notExists(db.select({ id: member.id }).from(member).where(and(
      eq(member.organizationId, supportGrants.tenantId),
      eq(member.userId, supportGrants.grantedBy),
      ownerCanSignIn(db),
    ))),
  )!
  return [
    auditRowsStatement(db, by, { action: 'support.end', targetType: 'support_grant' }, {
      table: supportGrants,
      tenantId: supportGrants.tenantId,
      targetId: supportGrants.id,
      where: grants,
      metadata: sql`json_object('userId', ${supportGrants.grantedBy}, 'reason', 'owner-lost')`,
      at: now,
    }),
    db.update(supportVisits).set({ closedAt: now })
      .where(and(inArray(supportVisits.grantId, db.select({ id: supportGrants.id }).from(supportGrants).where(grants)), visitOpen(now))),
    db.update(supportGrants).set({ endedAt: now, endedBy: by.userId }).where(grants),
  ]
}

/** Aborts unless this visit of the cafe is still open. */
export function requireVisitOpen(db: Db, tenantId: string, visitId: string, now: Date): Statement {
  return requireCount(db, db.$count(supportVisits, and(byId(supportVisits, tenantId, visitId), visitOpen(now))), 1)
}

/**
 * Closes the open visits in the cafe of whoever opened `visitId`, in every session of theirs, each
 * with its own audit entry. Put it after `requireVisitOpen`.
 */
export function endPersonVisitsStatements(db: Db, by: AuditBy, tenantId: string, visitId: string, now: Date): Statement[] {
  const person = db.select({ userId: supportVisits.userId }).from(supportVisits).where(byId(supportVisits, tenantId, visitId))
  return endVisitsStatements(db, by, inTenant(supportVisits, tenantId, eq(supportVisits.userId, person), visitOpen(now)), 'ended-by-owner', now)
}

/** Closes this session's open visits in the cafe because it is opening a new one, each with its own audit entry. */
export function replaceSessionVisitsStatements(db: Db, by: AuditBy, tenantId: string, sessionId: string, now: Date): Statement[] {
  return endVisitsStatements(db, by, inTenant(supportVisits, tenantId, eq(supportVisits.sessionId, sessionId), visitOpen(now)), 'opened-again', now)
}

function endVisitsStatements(db: Db, by: AuditBy, visits: SQL, reason: 'ended-by-owner' | 'opened-again', now: Date): Statement[] {
  return [
    auditRowsStatement(db, by, { action: 'support.visit.end', targetType: 'support_visit' }, {
      table: supportVisits,
      tenantId: supportVisits.tenantId,
      targetId: supportVisits.id,
      where: visits,
      metadata: sql`json_object('userId', ${supportVisits.userId}, 'grantId', ${supportVisits.grantId}, 'reason', ${reason})`,
      at: now,
    }),
    db.update(supportVisits).set({ closedAt: now }).where(visits),
  ]
}

export function insertVisitStatement(db: Db, row: { id: string, tenantId: string, grantId: string, userId: string, sessionId: string, openedAt: Date, expiresAt: Date }): Statement {
  return db.insert(supportVisits).values(row)
}

/** Closes this session's open, unexpired visits in the cafe. */
export function closeSessionVisitsStatement(db: Db, tenantId: string, sessionId: string, now: Date): Statement {
  return db.update(supportVisits).set({ closedAt: now })
    .where(inTenant(
      supportVisits,
      tenantId,
      eq(supportVisits.sessionId, sessionId),
      isNull(supportVisits.closedAt),
      gt(supportVisits.expiresAt, now),
    ))
}
