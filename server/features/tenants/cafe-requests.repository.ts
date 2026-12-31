import { and, asc, count, desc, eq, gte, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { CafeRequestListQuery, CafeRequestStatus } from '#shared/contracts/cafe-requests'
import type { Db, Statement } from '#server/utils/batch'
import { firstRow, readPage, searchIn, withStatus } from '#server/utils/query'
import { user } from '#server/db/tables'
import { cafeRequests } from './tenants.schema'

// A platform table (D288): requests aren't a cafe's data, so nothing here names a cafe. The
// console's reads are across every request on purpose; an applicant's reads name their account.

// --- Row types ---

export interface CafeRequestRow {
  id: string
  userId: string
  /** The applicant's name, `null` when the account can't be found. */
  userName: string | null
  cafeName: string
  requestedSlug: string
  branchName: string
  timezone: string
  contactPhone: string | null
  note: string | null
  status: CafeRequestStatus
  decisionReason: string | null
  applicantMessage: string | null
  decidedBy: string | null
  decidedAt: Date | null
  tenantId: string | null
  version: number
  createdAt: Date
}

export interface NewCafeRequest {
  id: string
  userId: string
  cafeName: string
  requestedSlug: string
  branchName: string
  timezone: string
  contactPhone: string | null
  note: string | null
  now: Date
}

// --- Column lists and conditions ---

const requestColumns = {
  id: cafeRequests.id,
  userId: cafeRequests.userId,
  userName: user.name,
  cafeName: cafeRequests.cafeName,
  requestedSlug: cafeRequests.requestedSlug,
  branchName: cafeRequests.branchName,
  timezone: cafeRequests.timezone,
  contactPhone: cafeRequests.contactPhone,
  note: cafeRequests.note,
  status: cafeRequests.status,
  decisionReason: cafeRequests.decisionReason,
  applicantMessage: cafeRequests.applicantMessage,
  decidedBy: cafeRequests.decidedBy,
  decidedAt: cafeRequests.decidedAt,
  tenantId: cafeRequests.tenantId,
  version: cafeRequests.version,
  createdAt: cafeRequests.createdAt,
}

const isPending = eq(cafeRequests.status, 'pending')

/** The request at the version read while it's still pending: the one state a change starts from. */
const pendingAt = (id: string, version: number) => and(eq(cafeRequests.id, id), isPending, eq(cafeRequests.version, version))

const selectRequests = (db: Db) => db.select(requestColumns).from(cafeRequests).leftJoin(user, eq(user.id, cafeRequests.userId))

// --- Reads ---

/** Across cafes: one request by id (the platform console). */
export async function findCafeRequest(db: Db, id: string): Promise<CafeRequestRow | undefined> {
  return firstRow(selectRequests(db).where(eq(cafeRequests.id, id)))
}

/** Across cafes: the account's own request by id; another account's is `undefined`. */
export async function findOwnCafeRequest(db: Db, userId: string, id: string): Promise<CafeRequestRow | undefined> {
  return firstRow(selectRequests(db).where(and(eq(cafeRequests.id, id), eq(cafeRequests.userId, userId))))
}

/** Across cafes: the account's own requests, newest first, at most `limit`. */
export async function listOwnCafeRequests(db: Db, userId: string, limit: number): Promise<CafeRequestRow[]> {
  return selectRequests(db).where(eq(cafeRequests.userId, userId))
    .orderBy(desc(cafeRequests.createdAt), desc(cafeRequests.id))
    .limit(limit)
}

/** Across cafes: the console's list: pending first, then newest; searched by cafe name, address or applicant's name. */
export async function listCafeRequests(db: Db, query: CafeRequestListQuery): Promise<{ rows: CafeRequestRow[], total: number }> {
  const where = and(
    withStatus(cafeRequests.status, query.status),
    searchIn(query.search, cafeRequests.cafeName, cafeRequests.requestedSlug, user.name),
  )
  const pendingFirst = sql`case when ${isPending} then 0 else 1 end`
  return readPage(db,
    selectRequests(db).where(where).orderBy(asc(pendingFirst), desc(cafeRequests.createdAt), desc(cafeRequests.id)).$dynamic(),
    db.select({ total: count() }).from(cafeRequests).leftJoin(user, eq(user.id, cafeRequests.userId)).where(where),
    query)
}

/** Across cafes: a scalar subquery for the daily limit's guard: how many requests the account made since `since` (`cafe_requests_user_idx`). */
export const ownCafeRequestsSince = (userId: string, since: Date): SQL =>
  sql`select count(*) from ${cafeRequests} where ${cafeRequests.userId} = ${userId} and ${cafeRequests.createdAt} >= ${sql.param(since, cafeRequests.createdAt)}`

/** Across cafes: how many requests the account made since `since`. */
export async function countOwnCafeRequestsSince(db: Db, userId: string, since: Date): Promise<number> {
  return db.$count(cafeRequests, and(eq(cafeRequests.userId, userId), gte(cafeRequests.createdAt, since)))
}

/** Across cafes: requests waiting for a decision. */
export async function countPendingCafeRequests(db: Db): Promise<number> {
  return db.$count(cafeRequests, isPending)
}

// --- Write statements ---

/** Across cafes: the account's new pending request, before any cafe exists. A second pending one of the account fails on `cafe_requests_one_pending_idx`. */
export function insertCafeRequestStatement(db: Db, row: NewCafeRequest): Statement {
  const { now, ...values } = row
  return db.insert(cafeRequests).values({ ...values, status: 'pending', version: 1, createdAt: now, updatedAt: now })
}

/** Across cafes: the applicant withdraws their own pending request at the version read. Follow it with `requireOneChange`. */
export function withdrawCafeRequestStatement(db: Db, userId: string, id: string, version: number, now: Date): Statement {
  return db.update(cafeRequests)
    .set({ status: 'withdrawn', version: version + 1, updatedAt: now })
    .where(and(pendingAt(id, version), eq(cafeRequests.userId, userId)))
}

/** Across cafes: the platform team corrects a pending request's cafe details at the version read. Follow it with `requireOneChange`. */
export function updateCafeRequestStatement(db: Db, id: string, version: number, values: { cafeName: string, requestedSlug: string, branchName: string, timezone: string }, now: Date): Statement {
  return db.update(cafeRequests)
    .set({ ...values, version: version + 1, updatedAt: now })
    .where(pendingAt(id, version))
}

/** Across cafes: the platform team approves a pending request at the version read, naming the cafe made from it. Follow it with `requireOneChange`. */
export function approveCafeRequestStatement(db: Db, id: string, version: number, values: { tenantId: string, decidedBy: string }, now: Date): Statement {
  return db.update(cafeRequests)
    .set({ status: 'approved', tenantId: values.tenantId, decidedBy: values.decidedBy, decidedAt: now, version: version + 1, updatedAt: now })
    .where(pendingAt(id, version))
}

/** Across cafes: the platform team rejects a pending request at the version read. Follow it with `requireOneChange`. */
export function rejectCafeRequestStatement(db: Db, id: string, version: number, values: { reason: string, message: string | null, decidedBy: string }, now: Date): Statement {
  return db.update(cafeRequests)
    .set({ status: 'rejected', decisionReason: values.reason, applicantMessage: values.message, decidedBy: values.decidedBy, decidedAt: now, version: version + 1, updatedAt: now })
    .where(pendingAt(id, version))
}

/**
 * Across cafes: an account's erasure (D237, D288): its pending request is withdrawn, and the personal fields of
 * all of its requests are cleared. The rows stay as the record of what was decided.
 */
export function eraseApplicantStatements(db: Db, userId: string, now: Date): Statement[] {
  return [
    db.update(cafeRequests)
      .set({ status: 'withdrawn', version: sql`${cafeRequests.version} + 1`, updatedAt: now })
      .where(and(eq(cafeRequests.userId, userId), isPending)),
    db.update(cafeRequests)
      .set({ contactPhone: null, note: null, applicantMessage: null })
      .where(eq(cafeRequests.userId, userId)),
  ]
}
