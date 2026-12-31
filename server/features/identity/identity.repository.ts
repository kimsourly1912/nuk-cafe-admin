import { and, asc, eq, exists, gt, inArray, isNull, lt, lte, ne, not, or, sql } from 'drizzle-orm'
import type { AnyColumn, SQL } from 'drizzle-orm'
import { alias } from 'drizzle-orm/sqlite-core'
import type { Db, Statement } from '#server/utils/batch'
import { requireCount } from '#server/utils/batch'
import { firstRow, inTenant } from '#server/utils/query'
import type { GuestProof } from './guest-proof'
import { branches, branchStaff, member, organization, session, user } from '#server/db/tables'
import { activeBranch, branchesAddedUpTo } from '#server/features/branches'
import { confirmationUnknown } from '#server/features/platform'
import { activeCafe } from '#server/features/tenants'

// --- Row types ---

/** The cafe's people as the plan's staff limit counts them (D328). */
export interface AddedStaff {
  owners: number
  /** Everyone else with access, the ones added first in front. */
  staff: string[]
}

export interface BranchAccessRow extends AddedStaff {
  status: string
  staffRole: string | null
  /** The cafe's active branches added up to this one, itself last. */
  branches: string[]
}

export interface WorkspaceRoleRow {
  tenantId: string
  role: string
}

// --- Shared conditions ---

/** Better Auth's legacy null flags mean false. An erased account stays only for history. */
export const accountCanSignIn = and(isNull(user.anonymizedAt), or(eq(user.banned, false), isNull(user.banned)))!
/**
 * A registered account excludes anonymous carts, including legacy null flags. Written out as in
 * `user_registered_idx` (migration 0073), so SQLite can use that index (D322).
 */
export const registeredAccount = sql`(${user.isAnonymous} = 0 or ${user.isAnonymous} is null)`

/** Across cafes: the person proved the account's email themselves, not only marked so when someone else made it (D316). */
export const emailProven = (db: Db) => and(eq(user.emailVerified, true), not(confirmationUnknown(db, user.id)))!

/** As `accountCanSignIn`, for a person who isn't here now: a ban past its end still sits on the row until their next sign-in, which clears it. */
export const couldSignIn = (now: Date) => and(isNull(user.anonymizedAt), or(eq(user.banned, false), isNull(user.banned), lte(user.banExpires, now)))!

/** An owner's membership whose account can sign in; reused by reads and the last-owner guard. */
export const ownerCanSignIn = (db: Db, accountCondition?: SQL): SQL => and(
  eq(member.role, 'owner'),
  exists(db.select({ id: user.id }).from(user).where(and(eq(user.id, member.userId), couldSignIn(new Date()), accountCondition))),
)!

/** Across cafes: whether this cafe has an owner who can sign in (platform console). */
export const hasActiveOwner = (db: Db, tenant: AnyColumn): SQL =>
  inArray(tenant, db.select({ tenantId: member.organizationId }).from(member).where(ownerCanSignIn(db)))

/** A deferred owner action needs the same owner and an active cafe at commit. */
export function requireActiveCafeOwner(db: Db, tenantId: string, userId: string): Statement {
  const eligibleAccount = and(registeredAccount, or(eq(user.mustChangePassword, false), isNull(user.mustChangePassword)))
  const owner = db.select({ id: member.id }).from(member)
    .where(and(eq(member.organizationId, tenantId), eq(member.userId, userId), ownerCanSignIn(db, eligibleAccount)))
  return requireCount(db, db.$count(organization, and(eq(organization.id, tenantId), activeCafe, exists(owner))), 1)
}

// --- Reads ---

export function checkoutBuyer(db: Db, userId: string) {
  return firstRow(db.select({
    id: user.id,
    emailVerified: user.emailVerified,
    banned: user.banned,
    mustChangePassword: user.mustChangePassword,
    anonymizedAt: user.anonymizedAt,
  }).from(user).where(eq(user.id, userId)))
}

/** A new order must still have a usable buyer when its batch commits. `userId` may be a scalar subquery. */
export function checkoutBuyerGuard(db: Db, userId: string | SQL): Statement {
  return requireCount(db, db.$count(user, and(
    eq(user.id, userId), accountCanSignIn,
    or(eq(user.mustChangePassword, false), isNull(user.mustChangePassword)),
  )), 1)
}

/** An order may join this account: registered, not only a guest, and usable when the batch commits. */
export function orderOwnerGuard(db: Db, userId: string): Statement {
  return requireCount(db, db.$count(user, and(
    eq(user.id, userId), registeredAccount, accountCanSignIn,
    or(eq(user.mustChangePassword, false), isNull(user.mustChangePassword)),
  )), 1)
}

/** The guest's session is still live when the batch commits (D317). */
export function guestSessionGuard(db: Db, guest: GuestProof, now: Date): Statement {
  const usable = exists(db.select({ id: user.id }).from(user).where(and(eq(user.id, session.userId), eq(user.isAnonymous, true), accountCanSignIn)))
  return requireCount(db, db.$count(session, and(eq(session.id, guest.sessionId), eq(session.userId, guest.guestId), gt(session.expiresAt, now), usable)), 1)
}

/** The user's role in the cafe. Uses member_organizationId_idx. */
export async function findTenantRole(db: Db, tenantId: string, userId: string): Promise<string | undefined> {
  return (await firstRow(db.select({ role: member.role }).from(member)
    .where(and(eq(member.organizationId, tenantId), eq(member.userId, userId)))))?.role
}

const isOwner = eq(member.role, 'owner')

/**
 * The order the plan's staff limit counts people in (D328): when they joined this cafe, then the
 * account's id. `member.created_at` is that date: a changed role or branch keeps it.
 */
const addedOrder = (table: Record<'createdAt' | 'userId', AnyColumn>) => [asc(table.createdAt), asc(table.userId)]

const ownerCount = (db: Db, tenantId: string) => db.$count(member, and(eq(member.organizationId, tenantId), isOwner))

/**
 * The cafe's people who aren't owners, up to this one (itself last); none when they are an owner or
 * have no access. Uses member_organizationId_idx.
 */
function staffAddedUpTo(db: Db, tenantId: string, userId: string): SQL<string[]> {
  const self = alias(member, 'self')
  const rows = db.select({ id: sql`${member.userId}`.as('id') }).from(member)
    .innerJoin(self, and(eq(self.organizationId, member.organizationId), eq(self.userId, userId), ne(self.role, 'owner')))
    .where(and(
      eq(member.organizationId, tenantId),
      not(isOwner),
      or(lt(member.createdAt, self.createdAt), and(eq(member.createdAt, self.createdAt), lte(member.userId, self.userId))),
    ))
    .orderBy(...addedOrder(member))
  return sql`(select json_group_array(id) from (${rows}))`.mapWith((ids: string) => JSON.parse(ids) as string[])
}

/** Everyone with access to the cafe, for the plan's staff limit. */
export async function staffInAddedOrder(db: Db, tenantId: string): Promise<{ owners: number, staff: { id: string, name: string }[] }> {
  const rows = await db.select({ id: member.userId, name: user.name, role: member.role }).from(member)
    .innerJoin(user, eq(user.id, member.userId))
    .where(eq(member.organizationId, tenantId)).orderBy(...addedOrder(member))
  const staff = rows.filter(row => row.role !== 'owner').map(({ id, name }) => ({ id, name }))
  return { owners: rows.length - staff.length, staff }
}

/** The people of the cafe up to this one: what decides whether the plan locks them. */
export async function staffUpTo(db: Db, tenantId: string, userId: string): Promise<AddedStaff> {
  const [row] = await db.select({
    owners: sql<number>`${ownerCount(db, tenantId)}`.mapWith(Number),
    staff: staffAddedUpTo(db, tenantId, userId),
  }).from(sql`(select 1)`)
  return row!
}

/**
 * The branch's status and the user's role there, with what the plan's limits need to know of both
 * (D328) in the same read; another cafe's branch is absent.
 */
export function findBranchAccess(db: Db, tenantId: string, branchId: string, userId: string): Promise<BranchAccessRow | undefined> {
  return firstRow(db.select({
    status: branches.status,
    staffRole: branchStaff.role,
    branches: branchesAddedUpTo(db, tenantId).as('branches_up_to'),
    owners: sql<number>`${ownerCount(db, tenantId)}`.mapWith(Number).as('owners'),
    staff: staffAddedUpTo(db, tenantId, userId).as('staff_up_to'),
  }).from(branches)
    .leftJoin(branchStaff, and(
      eq(branchStaff.tenantId, branches.tenantId),
      eq(branchStaff.branchId, branches.id),
      eq(branchStaff.userId, userId),
    ))
    .where(inTenant(branches, tenantId, eq(branches.id, branchId))))
}

/** The cafe's active branches the user works at. Uses branch_staff_user_idx. */
export function listStaffBranches(db: Db, tenantId: string, userId: string): Promise<{ id: string, name: string, role: string }[]> {
  return db.select({ id: branches.id, name: branches.name, role: branchStaff.role }).from(branchStaff)
    .innerJoin(branches, and(eq(branches.tenantId, branchStaff.tenantId), eq(branches.id, branchStaff.branchId)))
    .where(inTenant(branchStaff, tenantId, eq(branchStaff.userId, userId), activeBranch))
    .orderBy(asc(branches.name), asc(branches.id))
}

/** Across cafes: the account's own memberships and active branch roles, in one snapshot. */
export async function workspaceRoles(db: Db, userId: string): Promise<{ memberships: WorkspaceRoleRow[], staff: WorkspaceRoleRow[] }> {
  const [memberships, staff] = await db.batch([
    db.select({ tenantId: member.organizationId, role: member.role }).from(member).where(eq(member.userId, userId)),
    db.selectDistinct({ tenantId: branchStaff.tenantId, role: branchStaff.role }).from(branchStaff)
      .innerJoin(branches, and(eq(branches.tenantId, branchStaff.tenantId), eq(branches.id, branchStaff.branchId)))
      .where(and(eq(branchStaff.userId, userId), activeBranch)),
  ])
  return { memberships, staff }
}

// --- Write statements ---

/** Signs a guest out for good: without a password there is no way back in. Never an account. */
export function endGuestSessionsStatement(db: Db, guestId: string): Statement {
  return db.delete(session).where(and(
    eq(session.userId, guestId),
    exists(db.select({ id: user.id }).from(user).where(and(eq(user.id, guestId), eq(user.isAnonymous, true)))),
  ))
}

/** A guest's counter name (D156): never renames a registered account. */
export function updateGuestNameStatement(db: Db, userId: string, name: string, now: Date): Statement {
  return db.update(user).set({ name, updatedAt: now }).where(and(eq(user.id, userId), eq(user.isAnonymous, true)))
}
