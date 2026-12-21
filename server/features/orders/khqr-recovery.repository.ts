import { and, asc, count, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, notExists, or, sql } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { KhqrCurrency, KhqrReviewReason, KhqrReviewStatus, OrderStatus, ReturnMethod } from '#shared/contracts/orders'
import { KHQR_RECOVERY_HOURS } from '#shared/contracts/orders'
import { branches, user } from '#server/db/tables'
import type { Db, Statement } from '#server/utils/batch'
import { requireCount, updateAtVersion } from '#server/utils/batch'
import type { WorkClaim } from '#server/utils/claims'
import { availableLease, claimAttempt } from '#server/utils/claims'
import { byId, firstRow, inTenant } from '#server/utils/query'
import { bakongTokens, khqrCharges, khqrReviewCases, orders } from './orders.schema'

/**
 * KHQR recovery (D266): the server's own checks of each QR with Bakong, and the review cases for
 * bank payments an order couldn't take. The work is the charge row itself (`recovery_*`), written in
 * the charge's insert.
 */

const openRecovery = eq(khqrCharges.recoveryState, 'open')
const dueAt = (now: Date) => or(isNull(khqrCharges.recoveryNextAt), lte(khqrCharges.recoveryNextAt, now))
const recoveryEndsAt = sql<number>`${khqrCharges.expiresAt} + ${KHQR_RECOVERY_HOURS * 3_600_000}`

/** Cooling cafes leave room in the batch for other cafes. At the deadline, settle as unchecked. */
function eligibleForRecovery(db: Db, now: Date) {
  return or(
    lte(recoveryEndsAt, now.getTime()),
    notExists(db.select({ tenantId: bakongTokens.tenantId }).from(bakongTokens)
      .where(and(eq(bakongTokens.tenantId, khqrCharges.tenantId), gt(bakongTokens.retryAt, now)))),
  )
}

export interface RecoveryCharge {
  id: string
  tenantId: string
  orderId: string
  branchId: string
  currency: KhqrCurrency
  amount: number
  accountId: string
  md5: string
  createdBy: string
  createdAt: Date
  expiresAt: Date
}

const recoveryColumns = {
  id: khqrCharges.id,
  tenantId: khqrCharges.tenantId,
  orderId: khqrCharges.orderId,
  branchId: khqrCharges.branchId,
  currency: khqrCharges.currency,
  amount: khqrCharges.amount,
  accountId: khqrCharges.accountId,
  md5: khqrCharges.md5,
  createdBy: khqrCharges.createdBy,
  createdAt: khqrCharges.createdAt,
  expiresAt: khqrCharges.expiresAt,
}

/**
 * Across cafes: open QRs whose next check is due (null: made before D266 rolled out, due now),
 * the longest waiting first. Uses `khqr_charges_recovery_idx` (open QRs only).
 */
export function dueRecoveryCharges(db: Db, now: Date, limit: number): Promise<RecoveryCharge[]> {
  return db.select(recoveryColumns).from(khqrCharges)
    .where(and(openRecovery, dueAt(now), eligibleForRecovery(db, now)))
    .orderBy(asc(khqrCharges.recoveryNextAt), asc(khqrCharges.id))
    .limit(limit)
}

/**
 * The turn to ask Bakong about this QR until `until`: the same lease the counter's check takes
 * (audit S5), so the two never ask at once, plus a fresh claim token only this run can settle with.
 * `undefined` when the QR isn't open any more or another check holds it.
 */
export async function claimRecovery(db: Db, tenantId: string, id: string, until: Date, now: Date): Promise<WorkClaim | undefined> {
  const attempt = claimAttempt({ claimToken: khqrCharges.recoveryClaimToken, attempts: khqrCharges.recoveryAttempts })
  const [claimed] = await db.update(khqrCharges)
    .set({ recoveryClaimToken: attempt.claimToken, recoveryAttempts: attempt.attempts, bakongCheckUntil: until })
    .where(inTenant(khqrCharges, tenantId, eq(khqrCharges.id, id), openRecovery, dueAt(now), eligibleForRecovery(db, now), availableLease(khqrCharges.bakongCheckUntil, now)))
    .returning({ claimToken: khqrCharges.recoveryClaimToken, attempts: khqrCharges.recoveryAttempts })
  return claimed?.claimToken ? { claimToken: claimed.claimToken, attempts: claimed.attempts } : undefined
}

const ownsRecovery = (tenantId: string, id: string, token: string) =>
  inTenant(khqrCharges, tenantId, eq(khqrCharges.id, id), openRecovery, eq(khqrCharges.recoveryClaimToken, token))

/** After an answer that settles nothing: the next check, and why this one couldn't answer. Only the claim's own run. */
export async function rescheduleRecovery(db: Db, tenantId: string, id: string, token: string, values: { nextAt: Date, problem: string | null, checkedAt: Date }): Promise<boolean> {
  const changed = await db.update(khqrCharges)
    .set({ recoveryNextAt: values.nextAt, recoveryProblem: values.problem, recoveryCheckedAt: values.checkedAt, recoveryClaimToken: null })
    .where(ownsRecovery(tenantId, id, token))
    .returning({ id: khqrCharges.id })
  return changed.length > 0
}

/**
 * The QR's checks end: `done` (a payment names it or a review case holds its money) or `stopped`
 * (the window is over). With `token`, only that claim's run; without, whoever settles it first (a
 * counter's payment or case). Changes nothing once it isn't open, so it never needs a guard after it.
 */
export function finishRecoveryStatement(db: Db, tenantId: string, id: string, values: { state: 'done' | 'stopped', problem?: string | null, checkedAt?: Date }, token?: string): Statement {
  return db.update(khqrCharges)
    .set({ recoveryState: values.state, recoveryNextAt: null, recoveryClaimToken: null, ...(values.problem !== undefined && { recoveryProblem: values.problem }), ...(values.checkedAt && { recoveryCheckedAt: values.checkedAt }) })
    .where(token ? ownsRecovery(tenantId, id, token) : inTenant(khqrCharges, tenantId, eq(khqrCharges.id, id), openRecovery))
}

/**
 * The cafe's QRs whose checks ended since `since` without Bakong ever answering the last one (no
 * token, refused, errors): Payments' unchecked count, and what Check again sends back (D298). Uses
 * `khqr_charges_tenant_recovery_idx`.
 */
const uncheckedCharge = (tenantId: string, since: Date) => inTenant(
  khqrCharges,
  tenantId,
  eq(khqrCharges.recoveryState, 'stopped'),
  gt(khqrCharges.expiresAt, since),
  isNotNull(khqrCharges.recoveryProblem),
  // Bakong answered those: the money went to another account (logged), not unchecked.
  ne(khqrCharges.recoveryProblem, 'account_mismatch'),
)

function countUncheckedCharges(db: Db, tenantId: string, since: Date) {
  return db.select({ count: count() }).from(khqrCharges).where(uncheckedCharge(tenantId, since))
}

/**
 * Open checks past the 24-hour window: QRs Check again sent back (D298) that the server hasn't
 * asked about yet. A QR's own last check is due at the window's end too, so one can count here for
 * the minute before its run settles it.
 */
function rechecking(db: Db, tenantId: string, now: Date) {
  return db.select({ count: count() }).from(khqrCharges)
    .where(inTenant(khqrCharges, tenantId, openRecovery, lte(recoveryEndsAt, now.getTime())))
}

export async function countRechecking(db: Db, tenantId: string, now: Date): Promise<number> {
  return (await rechecking(db, tenantId, now))[0]?.count ?? 0
}

/**
 * A guard after `recheckStatement`: aborts the batch unless it reopened every QR it named. Two
 * presses at once pick the same newest QRs, so the second reopens nothing (nor audits).
 */
export function recheckedAllGuard(db: Db, count: number): Statement {
  return requireCount(db, sql`changes()`, count)
}

/** The newest unchecked QRs since `since`, at most `limit`: the ones Check again sends back first. */
export async function uncheckedChargeIds(db: Db, tenantId: string, since: Date, limit: number): Promise<string[]> {
  const rows = await db.select({ id: khqrCharges.id }).from(khqrCharges)
    .where(uncheckedCharge(tenantId, since))
    .orderBy(desc(khqrCharges.expiresAt), desc(khqrCharges.id))
    .limit(limit)
  return rows.map(row => row.id)
}

/**
 * Check again (D298): these QRs' checks open once more, due at `nextAt`. Past the window, the
 * server's run asks Bakong once and settles them as usual (a payment, a review case, not found, or
 * unchecked again). Only QRs still unchecked: one that changed meanwhile is left as it is.
 */
export function recheckStatement(db: Db, tenantId: string, ids: string[], since: Date, nextAt: Date): Statement {
  return db.update(khqrCharges)
    .set({ recoveryState: 'open', recoveryNextAt: nextAt, recoveryClaimToken: null })
    .where(and(uncheckedCharge(tenantId, since), inArray(khqrCharges.id, ids)))
}

/** Overdue starts after both the normal due time and any required wait, up to the recovery deadline. */
function overdueCharges(db: Db, tenantId: string, before: Date) {
  const eligibleAt = sql<number>`max(coalesce(${khqrCharges.recoveryNextAt}, ${khqrCharges.createdAt}), min(coalesce(${bakongTokens.retryAt}, 0), ${recoveryEndsAt}))`
  return db.select({ count: count(), oldestAt: sql<number | null>`min(${eligibleAt})` }).from(khqrCharges)
    .leftJoin(bakongTokens, eq(bakongTokens.tenantId, khqrCharges.tenantId))
    .where(inTenant(khqrCharges, tenantId, openRecovery, lte(eligibleAt, before.getTime())))
}

// --- Review cases ---

export interface NewReviewCase {
  tenantId: string
  branchId: string
  orderId: string
  chargeId: string
  reason: KhqrReviewReason
  receivedCurrency: KhqrCurrency
  receivedAmount: number
  bankHash: string | null
  bankReference: string | null
  foundBy: string | null
  foundAt: Date
}

/**
 * Opens the QR's case. A second one for the same QR (the counter and the server at once) fails the
 * batch on `khqr_review_cases_charge_idx`: the caller treats that as already opened.
 */
export function insertReviewCaseStatement(db: Db, review: NewReviewCase & { id: string }): Statement {
  return db.insert(khqrReviewCases).values(review)
}

const foundByUser = alias(user, 'found_by_user')
const returnedByUser = alias(user, 'returned_by_user')

export interface ReviewCaseRow {
  id: string
  version: number
  status: KhqrReviewStatus
  reason: KhqrReviewReason
  branchId: string
  branchName: string
  orderId: string
  pickupNumber: number
  businessDate: string
  orderStatus: OrderStatus
  totalMinor: number
  expectedCurrency: KhqrCurrency
  expectedAmount: number
  chargeCreatedAt: Date
  receivedCurrency: KhqrCurrency
  receivedAmount: number
  bankReference: string | null
  bankHash: string | null
  foundAt: Date
  foundByName: string | null
  returnMethod: ReturnMethod | null
  returnCurrency: KhqrCurrency | null
  returnAmount: number | null
  returnedAt: Date | null
  returnReference: string | null
  returnNote: string | null
  returnedByName: string | null
  returnRecordedAt: Date | null
}

const reviewColumns = {
  id: khqrReviewCases.id,
  version: khqrReviewCases.version,
  status: khqrReviewCases.status,
  reason: khqrReviewCases.reason,
  branchId: khqrReviewCases.branchId,
  branchName: branches.name,
  orderId: khqrReviewCases.orderId,
  pickupNumber: orders.pickupNumber,
  businessDate: orders.businessDate,
  orderStatus: orders.status,
  totalMinor: orders.totalMinor,
  expectedCurrency: khqrCharges.currency,
  expectedAmount: khqrCharges.amount,
  chargeCreatedAt: khqrCharges.createdAt,
  receivedCurrency: khqrReviewCases.receivedCurrency,
  receivedAmount: khqrReviewCases.receivedAmount,
  bankReference: khqrReviewCases.bankReference,
  bankHash: khqrReviewCases.bankHash,
  foundAt: khqrReviewCases.foundAt,
  foundByName: foundByUser.name,
  returnMethod: khqrReviewCases.returnMethod,
  returnCurrency: khqrReviewCases.returnCurrency,
  returnAmount: khqrReviewCases.returnAmount,
  returnedAt: khqrReviewCases.returnedAt,
  returnReference: khqrReviewCases.returnReference,
  returnNote: khqrReviewCases.returnNote,
  returnedByName: returnedByUser.name,
  returnRecordedAt: khqrReviewCases.returnRecordedAt,
}

/** The case with its order, branch and QR, all joined within the cafe (composite keys). */
function selectReviews(db: Db) {
  return db.select(reviewColumns).from(khqrReviewCases)
    .innerJoin(branches, and(eq(branches.tenantId, khqrReviewCases.tenantId), eq(branches.id, khqrReviewCases.branchId)))
    .innerJoin(orders, and(eq(orders.tenantId, khqrReviewCases.tenantId), eq(orders.id, khqrReviewCases.orderId)))
    .innerJoin(khqrCharges, and(eq(khqrCharges.tenantId, khqrReviewCases.tenantId), eq(khqrCharges.id, khqrReviewCases.chargeId)))
    .leftJoin(foundByUser, eq(foundByUser.id, khqrReviewCases.foundBy))
    .leftJoin(returnedByUser, eq(returnedByUser.id, khqrReviewCases.returnedBy))
    .$dynamic()
}

/** The cafe's open and recent returned cases, with its recovery status from the same snapshot. */
export async function reviewCaseRows(db: Db, tenantId: string, criteria: {
  returnedLimit: number
  uncheckedSince: Date
  overdueBefore: Date
  now: Date
}): Promise<{
  open: ReviewCaseRow[]
  returned: ReviewCaseRow[]
  unchecked: number
  overdue: { count: number, oldestAt: Date } | null
  bakongRetryAt: Date | null
  rechecking: number
}> {
  const [open, returned, [unchecked], [overdue], [cooldown], [recheck]] = await db.batch([
    selectReviews(db).where(inTenant(khqrReviewCases, tenantId, eq(khqrReviewCases.status, 'open'))).orderBy(asc(khqrReviewCases.foundAt), asc(khqrReviewCases.id)),
    selectReviews(db).where(inTenant(khqrReviewCases, tenantId, eq(khqrReviewCases.status, 'returned'))).orderBy(desc(khqrReviewCases.foundAt), desc(khqrReviewCases.id)).limit(criteria.returnedLimit),
    countUncheckedCharges(db, tenantId, criteria.uncheckedSince),
    overdueCharges(db, tenantId, criteria.overdueBefore),
    db.select({ retryAt: bakongTokens.retryAt }).from(bakongTokens)
      .where(inTenant(bakongTokens, tenantId, gt(bakongTokens.retryAt, criteria.now))),
    rechecking(db, tenantId, criteria.now),
  ])
  return {
    open,
    returned,
    unchecked: unchecked?.count ?? 0,
    overdue: overdue?.oldestAt == null ? null : { count: overdue.count, oldestAt: new Date(overdue.oldestAt) },
    bakongRetryAt: cooldown?.retryAt ?? null,
    rechecking: recheck?.count ?? 0,
  }
}

/** Only the disposition of this QR. Review details stay in the owner workspace. */
export async function hasRecordedReturn(db: Db, tenantId: string, chargeId: string): Promise<boolean> {
  const review = await firstRow(db.select({ status: khqrReviewCases.status }).from(khqrReviewCases)
    .where(inTenant(khqrReviewCases, tenantId, eq(khqrReviewCases.chargeId, chargeId))))
  return review?.status === 'returned'
}

export function findReviewCase(db: Db, tenantId: string, id: string): Promise<ReviewCaseRow | undefined> {
  return firstRow(selectReviews(db).where(byId(khqrReviewCases, tenantId, id)))
}

export interface ReturnValues {
  returnMethod: ReturnMethod
  returnCurrency: KhqrCurrency
  returnAmount: number
  returnedAt: Date
  returnReference: string | null
  returnNote: string
  returnedBy: string
  returnRecordedAt: Date
}

/** The owner's record of how the money went back: only an open case, at the version read. Follow it with `requireOneChange`. */
export function recordReturnStatement(db: Db, tenantId: string, id: string, version: number, values: ReturnValues): Statement {
  return updateAtVersion(db, khqrReviewCases, { tenantId, id, version }, { ...values, status: 'returned' }, eq(khqrReviewCases.status, 'open'))
}
