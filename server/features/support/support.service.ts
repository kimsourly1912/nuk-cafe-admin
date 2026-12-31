import type { CafeSupport, SupportGrant, SupportOpened, SupportPerson, TenantSupport } from '#shared/contracts/support'
import { SUPPORT_GRANT_HOURS, SUPPORT_VISIT_MINUTES } from '#shared/contracts/support'
import type { AdminSession } from '#shared/contracts/identity'
import type { Db } from '#server/utils/batch'
import { isStaleWrite, requireOneChange, tryGuardedBatch } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import { accountIdentities, activeTenantById, forbidden, isSuperadmin, requireActiveCafeOwner, tenantById, tenantSuspended } from '#server/features/identity'
import type { Actor, SessionUser, TenantPermission } from '#server/features/identity'
import { actorAuditCountSince, auditStatement } from '#server/features/platform'
import { grantNotFound, invalidCode, supportAlreadyAllowed, supportNotAllowed, supportNotPermitted, supportReadOnly, tooManyCodes, visitNotFound } from './support.errors'
import * as repo from './support.repository'
import type { GrantRow } from './support.repository'
import { CODE_WINDOW_MS, isReadRequest, isSupportReadable, MAX_CODE_FAILURES, supportPermissionList } from './support.rules'

/**
 * Support access (step P5, D193). The cafe's owner allows it for 24 hours from the admin; any super
 * admin opens a visit with a fresh two-step code; the visit reads the cafe's admin, read-only, until
 * it, or the grant, ends. Every step and every request is in the cafe's audit history. Not Better
 * Auth's `impersonateUser`: the super admin stays themselves, in one cafe, with its owner's consent.
 */

const HOUR_MS = 60 * 60_000
const OPEN_ACTION = 'tenant.support.open'
const CODE_FAILED_ACTION = 'tenant.support.code-failed'

// --- The owner's side (`/api/c/<slug>/admin/support`) ---

async function toGrants(db: Db, rows: GrantRow[], visits: repo.VisitRow[], now: Date): Promise<SupportGrant[]> {
  const people = await accountIdentities(db, [...rows.flatMap(row => [row.grantedBy, row.endedBy ?? '']), ...visits.map(visit => visit.userId)].filter(Boolean))
  const person = (id: string): SupportPerson => ({ id, name: people.get(id)?.name ?? null })
  return rows.map(row => ({
    id: row.id,
    grantedBy: person(row.grantedBy),
    grantedAt: toIso(row.grantedAt),
    expiresAt: toIso(row.expiresAt),
    endedAt: row.endedAt ? toIso(row.endedAt) : null,
    endedBy: row.endedBy ? person(row.endedBy) : null,
    active: !row.endedAt && row.expiresAt.getTime() > now.getTime(),
    visits: visits.filter(visit => visit.grantId === row.id).map(visit => ({
      id: visit.id,
      by: person(visit.userId),
      openedAt: toIso(visit.openedAt),
      expiresAt: toIso(visit.expiresAt),
      closedAt: visit.closedAt ? toIso(visit.closedAt) : null,
      active: !visit.closedAt && visit.expiresAt.getTime() > now.getTime() && !row.endedAt && row.expiresAt.getTime() > now.getTime(),
    })),
  }))
}

/** The grant in force and the latest ten, with who looked and when. */
export async function getCafeSupport(db: Db, tenantId: string, now = new Date()): Promise<CafeSupport> {
  const rows = await repo.historyRows(db, tenantId, 10)
  const history = await toGrants(db, rows.grants, rows.visits, now)
  return { active: history.find(grant => grant.active) ?? null, history }
}

/** Allows platform support for 24 hours. One grant at a time: a second one while it's in force is 409. */
export async function allowSupport(db: Db, actor: Actor, now = new Date()): Promise<CafeSupport> {
  const { tenantId } = actor
  if (await repo.findActiveGrant(db, tenantId, now)) throw supportAlreadyAllowed()
  const id = newId()
  const expiresAt = new Date(now.getTime() + SUPPORT_GRANT_HOURS * HOUR_MS)
  try {
    await db.batch([
      repo.requireNoActiveGrant(db, tenantId, now),
      // Their ownership can end while this is on its way: the grant would outlive it (D319).
      requireActiveCafeOwner(db, tenantId, actor.userId),
      repo.insertGrantStatement(db, { id, tenantId, grantedBy: actor.userId, grantedAt: now, expiresAt }),
      auditStatement(db, { userId: actor.userId, tenantId, requestId: actor.requestId }, { action: 'support.grant', targetType: 'support_grant', targetId: id, metadata: { expiresAt: toIso(expiresAt) } }),
    ])
  }
  catch (error) {
    if (!isStaleWrite(error)) throw error
    // Another owner allowed it meanwhile, or this one isn't an owner any more.
    throw await repo.findActiveGrant(db, tenantId, now) ? supportAlreadyAllowed() : forbidden()
  }
  return getCafeSupport(db, tenantId, now)
}

/** Ends the grant now, and with it every visit under it. */
export async function endSupport(db: Db, actor: Actor, grantId: string, now = new Date()): Promise<CafeSupport> {
  const { tenantId } = actor
  try {
    await db.batch([
      repo.endGrantStatement(db, tenantId, grantId, actor.userId, now),
      requireOneChange(db),
      repo.closeGrantVisitsStatement(db, tenantId, grantId, now),
      auditStatement(db, { userId: actor.userId, tenantId, requestId: actor.requestId }, { action: 'support.end', targetType: 'support_grant', targetId: grantId, metadata: {} }),
    ])
  }
  catch (error) {
    // Unknown, another cafe's, already ended or expired.
    if (isStaleWrite(error)) throw grantNotFound()
    throw error
  }
  return getCafeSupport(db, tenantId, now)
}

/**
 * Shuts out the person behind one visit now: every visit of theirs that is open in this cafe closes,
 * whichever session it is in, and their next request is refused. The grant stays, so the platform team can
 * open the cafe again with a fresh code; end the grant to stop that too.
 */
export async function endSupportVisit(db: Db, actor: Actor, visitId: string, now = new Date()): Promise<CafeSupport> {
  const { tenantId } = actor
  try {
    await db.batch([
      repo.requireVisitOpen(db, tenantId, visitId, now),
      ...repo.endPersonVisitsStatements(db, actor, tenantId, visitId, now),
    ])
  }
  catch (error) {
    // Unknown, another cafe's, already closed or past its hour.
    if (isStaleWrite(error)) throw visitNotFound()
    throw error
  }
  return getCafeSupport(db, tenantId, now)
}

/** Whether the cafe's owner allows support now, for the console's cafe page. */
export async function tenantSupport(db: Db, tenantId: string, now = new Date()): Promise<TenantSupport | null> {
  const grant = await repo.findActiveGrant(db, tenantId, now)
  return grant ? { grantedAt: toIso(grant.grantedAt), expiresAt: toIso(grant.expiresAt) } : null
}

// --- The platform's side (`/api/platform/tenants/{id}/support`) ---

export interface SupportVisitor {
  userId: string
  sessionId: string
  requestId?: string
}

/**
 * Opens a visit to the cafe for this session after a fresh two-step code (`verifyCode`, Better
 * Auth's own check of the super admin's authenticator code). At most `MAX_CODE_FAILURES` wrong codes
 * per super admin in 15 minutes, each one audited: Better Auth doesn't limit a signed-in check.
 * `visitId` is for the caller (the owners' alert), not for the browser.
 */
export async function openSupportVisit(db: Db, visitor: SupportVisitor, tenantId: string, verifyCode: () => Promise<boolean>, now = new Date()): Promise<SupportOpened & { visitId: string }> {
  const tenant = await tenantById(db, tenantId)
  if (!tenant) throw grantNotFound()
  // Nobody can use a paused cafe's admin: a visit would only be refused there.
  if (!await activeTenantById(db, tenantId)) throw tenantSuspended()
  const grant = await repo.findActiveGrant(db, tenantId, now)
  if (!grant) throw supportNotAllowed()

  const reservationId = newId()
  const since = new Date(now.getTime() - CODE_WINDOW_MS)
  const failures = actorAuditCountSince(db, visitor.userId, CODE_FAILED_ACTION, since)
  if (!await tryGuardedBatch(db, [
    repo.requireCodeSlot(db, visitor.userId, since, failures, MAX_CODE_FAILURES),
    repo.pruneCodeSlotsStatement(db, visitor.userId, since),
    repo.reserveCodeSlotStatement(db, visitor.userId, reservationId, now),
  ])) throw tooManyCodes()

  // An interrupted check holds its slot until it ages out of the window.
  const release = repo.releaseCodeSlotStatement(db, visitor.userId, reservationId)
  const by = { userId: visitor.userId, tenantId, requestId: visitor.requestId }
  if (!await verifyCode()) {
    await db.batch([
      auditStatement(db, by, { action: CODE_FAILED_ACTION, targetType: 'support_grant', targetId: grant.id, metadata: {} }),
      release,
    ])
    throw invalidCode()
  }

  const id = newId()
  const expiresAt = new Date(Math.min(now.getTime() + SUPPORT_VISIT_MINUTES * 60_000, grant.expiresAt.getTime()))
  if (!await tryGuardedBatch(db, [
    repo.requireGrantActive(db, tenantId, grant.id, now),
    repo.requireActiveCafe(db, tenantId),
    // One open visit per session: leaving or ending it must leave nothing behind.
    ...repo.replaceSessionVisitsStatements(db, visitor, tenantId, visitor.sessionId, now),
    repo.insertVisitStatement(db, { id, tenantId, grantId: grant.id, userId: visitor.userId, sessionId: visitor.sessionId, openedAt: now, expiresAt }),
    auditStatement(db, by, { action: OPEN_ACTION, targetType: 'support_grant', targetId: grant.id, metadata: { visitId: id, expiresAt: toIso(expiresAt) } }),
    release,
  ])) {
    // The owner ended it, or the cafe was paused, between the check and the save.
    await db.batch([release])
    throw await activeTenantById(db, tenantId) ? supportNotAllowed() : tenantSuspended()
  }
  return { path: `/c/${tenant.slug}/admin`, expiresAt: toIso(expiresAt), visitId: id }
}

/** Leaves the cafe: closes this session's open visits there. Leaving again (a second tab, a repeated request) changes nothing and records nothing. */
export async function closeSupportVisits(db: Db, visitor: SupportVisitor, tenantId: string, now = new Date()): Promise<void> {
  await tryGuardedBatch(db, [
    repo.requireSessionVisitOpen(db, tenantId, visitor.sessionId, now),
    repo.closeSessionVisitsStatement(db, tenantId, visitor.sessionId, now),
    auditStatement(db, { userId: visitor.userId, tenantId, requestId: visitor.requestId }, { action: 'tenant.support.close', targetType: 'tenant', targetId: tenantId, metadata: {} }),
  ])
}

// --- A request in the cafe's admin during a visit ---

export interface SupportRequest {
  user: SessionUser | null | undefined
  sessionId: string | undefined
  tenantId: string
  method: string
  /** The path without its query (a search can name a customer). */
  path: string
  requestId?: string
}

/** A super admin able to use the console now (as `authorizePlatform`): signed in, not banned, no temporary password, two-step sign-in on. */
const canSupport = (user: SessionUser | null | undefined): user is SessionUser =>
  !!user && !user.banned && !user.mustChangePassword && !!user.twoFactorEnabled && isSuperadmin(user.role)

async function openVisitFor(db: Db, request: Pick<SupportRequest, 'user' | 'sessionId' | 'tenantId'>, now: Date) {
  if (!canSupport(request.user) || !request.sessionId) return undefined
  const visit = await repo.findOpenVisit(db, request.tenantId, request.sessionId, now)
  return visit && visit.userId === request.user.id ? visit : undefined
}

const requestAudit = (db: Db, request: SupportRequest, visit: { id: string, grantId: string }) =>
  auditStatement(db, { userId: request.user!.id, tenantId: request.tenantId, requestId: request.requestId }, {
    action: 'support.request',
    targetType: 'support_grant',
    targetId: visit.grantId,
    metadata: { visitId: visit.id, method: request.method.toUpperCase(), path: request.path },
  })

/**
 * The actor of a request made during a support visit, for `requirePermission` when the caller isn't
 * the cafe's own: `undefined` without a visit (the usual refusal stands). With one, a write is 403
 * `SUPPORT_READ_ONLY` and a read outside the support permissions 403; an allowed read is audited and
 * acts as `role: 'support'`.
 */
export async function supportActor(db: Db, request: SupportRequest, permissions: TenantPermission, now = new Date()): Promise<Actor | undefined> {
  const visit = await openVisitFor(db, request, now)
  if (!visit) return undefined
  if (!isReadRequest(request.method)) throw supportReadOnly()
  if (!isSupportReadable(permissions)) throw supportNotPermitted()
  await db.batch([requestAudit(db, request, visit)])
  return { userId: request.user!.id, tenantId: request.tenantId, role: 'support', requestId: request.requestId }
}

/** `GET /api/c/<slug>/admin/me` during a visit: who is looking, read-only, and until when. `undefined` without one. */
export async function supportSession(db: Db, request: SupportRequest, now = new Date()): Promise<Omit<AdminSession, 'plan'> | undefined> {
  const visit = await openVisitFor(db, request, now)
  if (!visit) return undefined
  await db.batch([requestAudit(db, request, visit)])
  return {
    userId: request.user!.id,
    email: request.user!.email ?? '',
    name: request.user!.name ?? '',
    role: 'support',
    permissions: supportPermissionList(),
    mustChangePassword: false,
    twoFactorEnabled: Boolean(request.user!.twoFactorEnabled),
    support: { tenantId: request.tenantId, visitExpiresAt: toIso(visit.expiresAt), grantExpiresAt: toIso(visit.grantExpiresAt) },
    supportAllowedUntil: toIso(visit.grantExpiresAt),
  }
}
