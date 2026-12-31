import type { ApprovedCafeRequest, CafeRequestCounts, CafeRequestDetail, CafeRequestListQuery, CafeRequestPerson, CafeRequestSummary, CafeRequestVersionInput, CreateCafeRequestInput, MyCafeRequest, RejectCafeRequestInput, UpdateCafeRequestInput } from '#shared/contracts/cafe-requests'
import { MY_CAFE_REQUESTS_LIMIT } from '#shared/contracts/cafe-requests'
import type { Page } from '#shared/contracts/common'
import { toPage } from '#shared/contracts/common'
import type { SlugAvailability } from '#shared/contracts/tenants'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, isUniqueViolation, requireAtMost, requireOneChange } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import { isKnownTimeZone } from '#server/utils/weekly-windows'
import { accountIdentities, isSuperadmin, ownerCandidates, platformTeamEmails, requireCafeApplicant, signedIn } from '#server/features/identity'
import type { SessionUser } from '#server/features/identity'
import { auditStatement, creationMark, findCreation, outboxStatement, redactAccountMailStatement, requireFirstCreation, usageDayStart } from '#server/features/platform'
import { CAFE_REQUEST_MAIL_KINDS } from './cafe-requests.mail'
import * as repo from './cafe-requests.repository'
import type { CafeRequestRow } from './cafe-requests.repository'
import { cafeRequestChanged, cafeRequestDailyLimit, cafeRequestDecided, cafeRequestEmailNotVerified, cafeRequestNotAllowed, cafeRequestNotFound, cafeRequestOpen, cafeRequestSignedOut, cafeRequestUnknownTimezone, ownCafeRequest, slugTaken } from './tenants.errors'
import * as tenantsRepo from './tenants.repository'
import type { PlatformActor } from './tenants.service'
import { getTenant, planTenantCreate, withCafes } from './tenants.service'

/**
 * Cafe requests (D288): an account with a verified email asks for a cafe; a super admin edits,
 * approves or rejects it. Approval is New cafe's own plan with the applicant as the existing owner,
 * plus the request's pending-and-version guard, the cafe's contact notes, the audit rows and the
 * applicant's email, in one batch. A request never reserves its address. Nothing is automatic.
 */

/**
 * New requests per account a day, from midnight in Phnom Penh like the other daily limits (D325).
 * `usage_daily` counts per cafe and a request has none yet, so its own rows are counted: they are
 * never deleted, so a withdrawn one still counts.
 */
export const CAFE_REQUESTS_PER_DAY = 3

/** Options for an applicant's write. */
export interface ApplicantOptions {
  requestId?: string
  now?: Date
}

const cafeRefs = async (db: Db, rows: CafeRequestRow[]) => {
  const ids = [...new Set(rows.flatMap(row => row.tenantId ?? []))]
  return new Map((await tenantsRepo.findTenantRefs(db, ids)).map(cafe => [cafe.id, cafe]))
}

// --- The applicant (`/api/me/cafe-requests`) ---

function toMine(row: CafeRequestRow, cafes: Map<string, { id: string, name: string, slug: string }>): MyCafeRequest {
  return {
    id: row.id,
    cafeName: row.cafeName,
    slug: row.requestedSlug,
    branchName: row.branchName,
    timezone: row.timezone,
    contactPhone: row.contactPhone,
    note: row.note,
    status: row.status,
    // Only a rejection's message to the applicant; the platform team's reason stays with it.
    message: row.status === 'rejected' ? row.applicantMessage : null,
    cafe: row.tenantId ? cafes.get(row.tenantId) ?? null : null,
    createdAt: toIso(row.createdAt),
    decidedAt: row.decidedAt ? toIso(row.decidedAt) : null,
    version: row.version,
  }
}

/** The account allowed to ask, from the session; the batch repeats the check (`requireCafeApplicant`). */
function applicantOf(user: SessionUser | null | undefined): SessionUser {
  const me = signedIn(user)
  // A guest has no email to be told on; a super admin makes cafes with New cafe.
  if (me.isAnonymous || isSuperadmin(me.role)) throw cafeRequestNotAllowed()
  if (!me.emailVerified) throw cafeRequestEmailNotVerified()
  return me
}

/**
 * The signed-in account's own requests, newest first. A guest has none. Like Your cafes' list
 * (`GET /api/me/cafes`), it answers an account still on a temporary password: Your cafes must load
 * for it; asking for a cafe needs the full sign-in. A rejection is left out once the account owns a
 * cafe made after it: the platform team gave them one another way, so it no longer says anything.
 */
export async function listMyCafeRequests(db: Db, user: SessionUser | null | undefined): Promise<MyCafeRequest[]> {
  if (!user || user.banned) throw cafeRequestSignedOut()
  if (user.isAnonymous) return []
  const all = await repo.listOwnCafeRequests(db, user.id, MY_CAFE_REQUESTS_LIMIT)
  const newestCafe = all.some(row => row.status === 'rejected') ? await newestOwnCafeAt(db, user.id) : undefined
  const rows = all.filter(row => row.status !== 'rejected' || !newestCafe || !row.decidedAt || newestCafe <= row.decidedAt)
  const cafes = await cafeRefs(db, rows)
  return rows.map(row => toMine(row, cafes))
}

/** When the newest cafe this account owns was made. */
async function newestOwnCafeAt(db: Db, userId: string): Promise<Date | undefined> {
  const [account] = await ownerCandidates(db, { userId })
  const cafes = await tenantsRepo.findTenants(db, account?.tenantIds ?? [])
  return cafes.map(cafe => cafe.createdAt).sort((a, b) => b.getTime() - a.getTime())[0]
}

/** Whether no cafe has or had the address (advisory, as New cafe's check: approval decides). */
export async function checkRequestSlug(db: Db, user: SessionUser | null | undefined, slug: string): Promise<SlugAvailability> {
  applicantOf(user)
  return { slug, available: !await tenantsRepo.findSlugOwner(db, slug) }
}

/**
 * Asks for a cafe. One open request per account: a second is 409 `CAFE_REQUEST_OPEN`, refused by
 * the database's unique index even when two arrive at once. The platform team is emailed.
 *
 * Once per `Idempotency-Key` of this account: a retry after a lost answer gets the request the
 * first one made, as it is now, and nothing is sent again. At most `CAFE_REQUESTS_PER_DAY` new ones a
 * day: the batch counts them, so two at once can't both take the last place; a retry isn't a new one.
 */
export async function createCafeRequest(db: Db, user: SessionUser | null | undefined, input: CreateCafeRequestInput, key: string, options: ApplicantOptions = {}): Promise<MyCafeRequest> {
  const { requestId, now = new Date() } = options
  const me = applicantOf(user)
  if (!isKnownTimeZone(input.timezone)) throw cafeRequestUnknownTimezone()
  const creation = { actorId: me.id, action: 'cafe_request.create', mark: await creationMark(key, input) }
  async function sentEarlier() {
    const made = await findCreation(db, creation)
    const row = made && await repo.findOwnCafeRequest(db, me.id, made.id)
    return row && toMine(row, await cafeRefs(db, [row]))
  }
  const earlier = await sentEarlier()
  if (earlier) return earlier
  if (await tenantsRepo.findSlugOwner(db, input.slug)) throw slugTaken()

  const id = newId()
  const today = usageDayStart(now)
  const recipients = await platformTeamEmails(db)
  const statements: Statement[] = [
    repo.insertCafeRequestStatement(db, {
      id,
      userId: me.id,
      cafeName: input.cafeName,
      requestedSlug: input.slug,
      branchName: input.branchName,
      timezone: input.timezone,
      contactPhone: input.contactPhone,
      note: input.note,
      now,
    }),
    // Banned, turned guest or promoted since the session was read: nothing is saved.
    requireCafeApplicant(db, me.id),
    // With this one, the day's requests are within the limit.
    requireAtMost(db, repo.ownCafeRequestsSince(me.id, today), CAFE_REQUESTS_PER_DAY),
    auditStatement(db, { userId: me.id, tenantId: null, requestId }, { action: 'cafe_request.create', targetType: 'cafe_request', targetId: id, metadata: { slug: input.slug, creation: creation.mark } }),
    requireFirstCreation(db, creation),
    ...recipients.map(to => outboxStatement(db, null, CAFE_REQUEST_MAIL_KINDS.received, { to, requestId: id, cafeName: input.cafeName })),
  ]
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    // The same request may have committed while this one ran.
    const concurrent = await sentEarlier()
    if (concurrent) return concurrent
    if (isUniqueViolation(error)) throw cafeRequestOpen()
    if (isStaleWrite(error)) {
      throw await repo.countOwnCafeRequestsSince(db, me.id, today) >= CAFE_REQUESTS_PER_DAY ? cafeRequestDailyLimit() : cafeRequestNotAllowed()
    }
    throw error
  }
  const row = await repo.findOwnCafeRequest(db, me.id, id)
  return toMine(row!, new Map())
}

/** Withdraws the account's own pending request at the version read; another account's is 404. */
export async function withdrawCafeRequest(db: Db, user: SessionUser | null | undefined, id: string, input: CafeRequestVersionInput, options: ApplicantOptions = {}): Promise<MyCafeRequest> {
  const { requestId, now = new Date() } = options
  const me = signedIn(user)
  const row = await repo.findOwnCafeRequest(db, me.id, id)
  if (!row) throw cafeRequestNotFound()
  if (row.status !== 'pending') throw cafeRequestDecided()
  if (row.version !== input.version) throw cafeRequestChanged()
  await runRequestChange(db, id, [
    repo.withdrawCafeRequestStatement(db, me.id, id, input.version, now),
    requireOneChange(db),
    auditStatement(db, { userId: me.id, tenantId: null, requestId }, { action: 'cafe_request.withdraw', targetType: 'cafe_request', targetId: id }),
  ])
  const updated = await repo.findOwnCafeRequest(db, me.id, id)
  return toMine(updated!, new Map())
}

/** Account erasure's statements (D237): the pending request withdrawn, personal fields and unsent mail to the applicant cleared. */
export function eraseApplicantStatements(db: Db, userId: string, now = new Date()): Statement[] {
  return [
    ...repo.eraseApplicantStatements(db, userId, now),
    redactAccountMailStatement(db, userId, [CAFE_REQUEST_MAIL_KINDS.approved, CAFE_REQUEST_MAIL_KINDS.rejected]),
  ]
}

// --- The platform console (`/api/platform/cafe-requests`) ---

const personOf = (people: Map<string, { id: string, name: string, email: string }>, id: string, fallbackName: string | null = null): CafeRequestPerson => {
  const found = people.get(id)
  return { id, name: found?.name ?? fallbackName, email: found?.email ?? null }
}

function toSummary(row: CafeRequestRow, people: Map<string, { id: string, name: string, email: string }>): CafeRequestSummary {
  return {
    id: row.id,
    cafeName: row.cafeName,
    slug: row.requestedSlug,
    branchName: row.branchName,
    timezone: row.timezone,
    status: row.status,
    applicant: personOf(people, row.userId, row.userName),
    createdAt: toIso(row.createdAt),
    decidedAt: row.decidedAt ? toIso(row.decidedAt) : null,
    version: row.version,
  }
}

async function toDetail(db: Db, row: CafeRequestRow): Promise<CafeRequestDetail> {
  const [people, candidates, cafes, slugOwner] = await Promise.all([
    accountIdentities(db, [row.userId, ...(row.decidedBy ? [row.decidedBy] : [])]),
    ownerCandidates(db, { userId: row.userId }),
    cafeRefs(db, [row]),
    row.status === 'pending' ? tenantsRepo.findSlugOwner(db, row.requestedSlug) : Promise.resolve(undefined),
  ])
  const [applicant] = await withCafes(db, candidates)
  return {
    ...toSummary(row, people),
    contactPhone: row.contactPhone,
    note: row.note,
    decisionReason: row.decisionReason,
    applicantMessage: row.applicantMessage,
    decidedBy: row.decidedBy ? personOf(people, row.decidedBy) : null,
    cafe: row.tenantId ? cafes.get(row.tenantId) ?? null : null,
    applicantEligible: Boolean(applicant),
    applicantCafes: applicant?.cafes ?? [],
    slugAvailable: row.status === 'pending' ? !slugOwner : null,
  }
}

/** Requests, pending first, then newest. */
export async function listCafeRequests(db: Db, query: CafeRequestListQuery): Promise<Page<CafeRequestSummary>> {
  const { rows, total } = await repo.listCafeRequests(db, query)
  const people = await accountIdentities(db, rows.map(row => row.userId))
  return toPage(rows.map(row => toSummary(row, people)), query, total)
}

export async function countCafeRequests(db: Db): Promise<CafeRequestCounts> {
  return { pending: await repo.countPendingCafeRequests(db) }
}

export async function getCafeRequest(db: Db, id: string): Promise<CafeRequestDetail> {
  const row = await repo.findCafeRequest(db, id)
  if (!row) throw cafeRequestNotFound()
  return toDetail(db, row)
}

/** The pending request at the version read, which this super admin may decide (never their own). */
async function loadPending(db: Db, actor: PlatformActor, id: string, version: number): Promise<CafeRequestRow> {
  const row = await repo.findCafeRequest(db, id)
  if (!row) throw cafeRequestNotFound()
  if (row.userId === actor.userId) throw ownCafeRequest()
  if (row.status !== 'pending') throw cafeRequestDecided()
  if (row.version !== version) throw cafeRequestChanged()
  return row
}

/** Runs a change guarded by the request's state and version; a stale write is someone else's change. */
async function runRequestChange(db: Db, id: string, statements: Statement[]): Promise<void> {
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (isStaleWrite(error)) throw await staleRequestError(db, id)
    throw error
  }
}

async function staleRequestError(db: Db, id: string) {
  const current = await repo.findCafeRequest(db, id)
  return current && current.status !== 'pending' ? cafeRequestDecided() : cafeRequestChanged()
}

const platformAudit = (db: Db, actor: PlatformActor, tenantId: string | null, action: string, id: string, metadata: Record<string, unknown>) =>
  auditStatement(db, { userId: actor.userId, tenantId, requestId: actor.requestId }, { action, targetType: 'cafe_request', targetId: id, metadata })

const DETAIL_FIELDS = ['cafeName', 'slug', 'branchName', 'timezone'] as const

/** The platform team corrects a pending request's cafe details; the audit names the fields, not the values. */
export async function updateCafeRequest(db: Db, actor: PlatformActor, id: string, input: UpdateCafeRequestInput, now = new Date()): Promise<CafeRequestDetail> {
  const row = await loadPending(db, actor, id, input.version)
  if (!isKnownTimeZone(input.timezone)) throw cafeRequestUnknownTimezone()
  const current = { cafeName: row.cafeName, slug: row.requestedSlug, branchName: row.branchName, timezone: row.timezone }
  const fields = DETAIL_FIELDS.filter(field => current[field] !== input[field])
  await runRequestChange(db, id, [
    repo.updateCafeRequestStatement(db, id, input.version, { cafeName: input.cafeName, requestedSlug: input.slug, branchName: input.branchName, timezone: input.timezone }, now),
    requireOneChange(db),
    platformAudit(db, actor, null, 'platform.cafe_request.update', id, { fields, applicantId: row.userId }),
  ])
  return getCafeRequest(db, id)
}

/**
 * Approves: the cafe, its first branch and the applicant as its owner (New cafe's plan), the
 * request approved at the version read, the cafe's contact notes, audit and the applicant's email,
 * in one batch. Two approvals at once make one cafe: the second's request guard aborts its batch.
 * A taken address is `SLUG_TAKEN` and the request stays pending, to correct and approve again.
 */
export async function approveCafeRequest(db: Db, actor: PlatformActor, id: string, input: CafeRequestVersionInput, now = new Date()): Promise<ApprovedCafeRequest> {
  const row = await loadPending(db, actor, id, input.version)
  const plan = await planTenantCreate(db, actor, {
    name: row.cafeName,
    slug: row.requestedSlug,
    branchName: row.branchName,
    timezone: row.timezone,
    owner: { kind: 'existing', userId: row.userId },
  }, { now })
  const statements: Statement[] = [
    // The cafe first: the request then names it (a foreign key).
    ...plan.statements,
    // Decided or changed meanwhile: nothing of the cafe is kept.
    repo.approveCafeRequestStatement(db, id, input.version, { tenantId: plan.tenantId, decidedBy: actor.userId }, now),
    requireOneChange(db),
    tenantsRepo.insertNotesStatement(db, plan.tenantId, { contactName: plan.ownerName, contactPhone: row.contactPhone, notes: null, updatedBy: actor.userId, now }),
    platformAudit(db, actor, plan.tenantId, 'platform.cafe_request.approve', id, { applicantId: row.userId }),
    outboxStatement(db, null, CAFE_REQUEST_MAIL_KINDS.approved, { to: plan.ownerEmail, accountId: row.userId, cafeName: row.cafeName, slug: row.requestedSlug }),
  ]
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    // The request first: a decision meanwhile can also fail the cafe's statements (its address).
    const current = await repo.findCafeRequest(db, id)
    if (!current || current.status !== 'pending' || current.version !== input.version) throw await staleRequestError(db, id)
    await plan.explainFailure(error)
  }
  const [request, tenant] = await Promise.all([getCafeRequest(db, id), getTenant(db, plan.tenantId)])
  return { request, tenant }
}

/** Rejects with the platform team's reason (kept from the applicant) and an optional message to them. */
export async function rejectCafeRequest(db: Db, actor: PlatformActor, id: string, input: RejectCafeRequestInput, now = new Date()): Promise<CafeRequestDetail> {
  const row = await loadPending(db, actor, id, input.version)
  const applicant = (await accountIdentities(db, [row.userId])).get(row.userId)
  await runRequestChange(db, id, [
    repo.rejectCafeRequestStatement(db, id, input.version, { reason: input.reason, message: input.message, decidedBy: actor.userId }, now),
    requireOneChange(db),
    platformAudit(db, actor, null, 'platform.cafe_request.reject', id, { reason: input.reason, applicantId: row.userId }),
    ...(applicant ? [outboxStatement(db, null, CAFE_REQUEST_MAIL_KINDS.rejected, { to: applicant.email, accountId: row.userId, cafeName: row.cafeName, message: input.message })] : []),
  ])
  return getCafeRequest(db, id)
}
