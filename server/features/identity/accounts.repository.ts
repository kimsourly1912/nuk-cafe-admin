import { and, asc, count, desc, eq, exists, gt, inArray, isNull, max, ne, not, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { AccountListQuery } from '#shared/contracts/accounts'
import type { Db, Statement } from '#server/utils/batch'
import { readInChunks, requireCount } from '#server/utils/batch'
import { byName, firstRow, readPage, searchIn } from '#server/utils/query'
import { auditStatement, EMAIL_CONFIRMED_ACTION } from '#server/features/platform'
import { account, member, organization, session, twoFactor, user } from '#server/db/tables'
import { accountCanSignIn, couldSignIn, emailProven, ownerCanSignIn, registeredAccount } from './identity.repository'

// --- Row types ---

export interface PlatformAccountRow {
  id: string
  name: string
  email: string
  emailVerified: boolean | null
  role: string | null
  banned: boolean | null
  banReason: string | null
  banExpires: Date | null
  mustChangePassword: boolean | null
  twoFactorEnabled: boolean | null
  isAnonymous: boolean | null
  anonymizedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

export interface CafeMembershipRow {
  userId: string
  tenantId: string
  name: string
  slug: string
  role: string
}

// --- Column lists and conditions ---

const accountColumns = {
  id: user.id,
  name: user.name,
  email: user.email,
  emailVerified: user.emailVerified,
  role: user.role,
  banned: user.banned,
  banReason: user.banReason,
  banExpires: user.banExpires,
  mustChangePassword: user.mustChangePassword,
  twoFactorEnabled: user.twoFactorEnabled,
  isAnonymous: user.isAnonymous,
  anonymizedAt: user.anonymizedAt,
  createdAt: user.createdAt,
  updatedAt: user.updatedAt,
}

/** `role` can hold several roles, comma-separated (Better Auth's format). */
const superadmin = sql`instr(',' || replace(coalesce(${user.role}, ''), ' ', '') || ',', ',superadmin,') > 0`

const notSuperadmin = not(superadmin)

/** Banned now: a timed ban past its end stays on the row until the next sign-in, but holds nobody back. */
const isBanned = () => and(eq(user.banned, true), or(isNull(user.banExpires), gt(user.banExpires, new Date())))

/**
 * Registered accounts, for a read of all of them. The range every account is in (`created_at` is
 * never empty) makes SQLite walk `user_registered_idx`, not every guest too, even when its
 * statistics are from a time with few guests (D322).
 */
const everyRegistered = and(registeredAccount, sql`${user.createdAt} >= 0`)

const withRole = (db: Db, role: 'owner' | 'member') => inArray(user.id, db.select({ id: member.userId }).from(member).where(eq(member.role, role)))

const withAnyMembership = (db: Db) => inArray(user.id, db.select({ id: member.userId }).from(member))

/**
 * Only if the account is still at the version read, still registered and not a super admin: a role
 * granted meanwhile must not be missed. Follow each with `requireOneChange`.
 */
const changeable = (userId: string, expected: Date) =>
  and(
    eq(user.id, userId),
    eq(user.updatedAt, expected),
    registeredAccount,
    notSuperadmin,
  )

// --- Reads ---

function kindCondition(db: Db, kind: AccountListQuery['kind']): SQL | undefined {
  switch (kind) {
    case 'owner': return withRole(db, 'owner')
    case 'staff': return withRole(db, 'member')
    case 'customer': return and(not(withAnyMembership(db)), notSuperadmin)
    case 'superadmin': return superadmin
    case 'banned': return isBanned()
    default: return undefined
  }
}

/** Across cafes: the platform console's registered accounts, newest first, filtered and paginated. A search reads every registered account with `instr` (D183); `user_registered_idx` leaves the guests out. */
export async function listAccounts(db: Db, query: AccountListQuery): Promise<{ rows: PlatformAccountRow[], total: number }> {
  const where = and(
    everyRegistered,
    kindCondition(db, query.kind),
    searchIn(query.search, user.name, user.email),
  )
  return readPage(db,
    db.select(accountColumns).from(user).where(where).orderBy(desc(user.createdAt), desc(user.id)).$dynamic(),
    db.select({ total: count() }).from(user).where(where), query)
}

/** One registered account; `undefined` for a guest or an unknown id. */
export async function findRegisteredAccount(db: Db, userId: string): Promise<PlatformAccountRow | undefined> {
  return firstRow(db.select(accountColumns).from(user).where(and(eq(user.id, userId), registeredAccount)))
}

/** Across cafes: the cafes these accounts are members of (owners and staff: branch staff are members too), by cafe name. */
export async function membershipsOf(db: Db, userIds: string[]): Promise<CafeMembershipRow[]> {
  return readInChunks(userIds, ids => db
    .select({ userId: member.userId, tenantId: organization.id, name: organization.name, slug: organization.slug, role: member.role })
    .from(member)
    .innerJoin(organization, eq(organization.id, member.organizationId))
    .where(inArray(member.userId, ids))
    .orderBy(byName(organization.name), asc(organization.id)))
}

/** Across cafes: owners able to sign in (not banned) per cafe. */
export async function activeOwnerCounts(db: Db, tenantIds: string[]): Promise<Map<string, number>> {
  const rows = await readInChunks(tenantIds, ids => db
    .select({ tenantId: member.organizationId, total: count() })
    .from(member)
    .where(and(inArray(member.organizationId, ids), ownerCanSignIn(db)))
    .groupBy(member.organizationId))
  return new Map(rows.map(row => [row.tenantId, row.total]))
}

/** Sessions not expired yet, and the latest activity among them. */
export async function currentSessions(db: Db, userId: string, now: Date): Promise<{ total: number, lastActiveAt: Date | null }> {
  const rows = await db
    .select({ total: count(), lastActiveAt: max(session.updatedAt) })
    .from(session)
    .where(and(eq(session.userId, userId), gt(session.expiresAt, now)))
  return { total: rows[0]?.total ?? 0, lastActiveAt: rows[0]?.lastActiveAt ?? null }
}

/** Registered accounts banned now (the console's Overview, D191). */
export async function countBanned(db: Db): Promise<number> {
  const rows = await db.select({ total: count() }).from(user).where(and(everyRegistered, isBanned()))
  return rows[0]?.total ?? 0
}

/** These accounts' names and emails, guests included (an audit row may name any account). */
export async function findAccountIdentities(db: Db, userIds: string[]): Promise<{ id: string, name: string, email: string }[]> {
  return readInChunks(userIds, ids => db.select({ id: user.id, name: user.name, email: user.email }).from(user).where(inArray(user.id, ids)))
}

/** Across cafes: the platform team's verified addresses, for its own emails (a new cafe request, D288). */
export async function platformTeamEmails(db: Db): Promise<string[]> {
  const rows = await db.select({ email: user.email }).from(user)
    .where(and(superadmin, accountCanSignIn, eq(user.emailVerified, true)))
    .orderBy(asc(user.email))
  return rows.map(row => row.email)
}

// --- Guards ---

/** Protect a platform account's sessions even if its role changed after the request's read. */
export function requireSignOutTarget(db: Db, userId: string): Statement {
  return requireCount(db, db.$count(user, and(eq(user.id, userId), registeredAccount, notSuperadmin)), 1)
}

/**
 * Aborts unless the account may ask for a cafe (D288): registered, not banned, its email verified
 * and not a super admin's (super admins use New cafe).
 */
export function requireCafeApplicant(db: Db, userId: string): Statement {
  return requireCount(db, db.$count(user, and(
    eq(user.id, userId),
    registeredAccount,
    accountCanSignIn,
    eq(user.emailVerified, true),
    notSuperadmin,
  )), 1)
}

// --- Write statements ---

/** Bans a changeable, unbanned account at the version read. Follow it with `requireOneChange`. */
export function banAccountStatement(db: Db, userId: string, expected: Date, next: Date, ban: { reason: string, until: Date | null }): Statement {
  return db.update(user)
    .set({ banned: true, banReason: ban.reason, banExpires: ban.until, updatedAt: next })
    .where(and(changeable(userId, expected), couldSignIn(new Date())))
}

/** Unbans a registered, banned account at the version read. Follow it with `requireOneChange`. */
export function unbanAccountStatement(db: Db, userId: string, expected: Date, next: Date): Statement {
  return db.update(user)
    .set({ banned: false, banReason: null, banExpires: null, updatedAt: next })
    .where(and(
      eq(user.id, userId),
      eq(user.updatedAt, expected),
      registeredAccount,
      isBanned(),
    ))
}

/** Moves the changeable account's version and asks for a new password. Follow it with `requireOneChange`; the password is another statement. */
// Two-step sign-in off (D247), as Better Auth's own `/two-factor/disable` leaves it (1.7.7): the flag
// off and the account's `two_factor` row deleted.

/** The flag off, guarded by the version read and still on. */
export function turnOffTwoFactorStatement(db: Db, userId: string, expected: Date, next: Date): Statement {
  return db.update(user)
    .set({ twoFactorEnabled: false, updatedAt: next })
    .where(and(changeable(userId, expected), eq(user.twoFactorEnabled, true)))
}

/** The account's authenticator secret and backup codes. */
export function deleteTwoFactorStatement(db: Db, userId: string): Statement {
  return db.delete(twoFactor).where(eq(twoFactor.userId, userId))
}

/**
 * Across cafes: after a password reset by email, for an account whose email wasn't proven yet (D316): the email is
 * confirmed, and any session from before ends. Two-step sign-in ends too, except for an account
 * already marked confirmed and a super admin's, which is reset by hand only (D188). The person's new
 * password is written again: a cafe's reset since Better Auth saved it doesn't stay (D331). Each statement
 * applies only while the email is unproven, so the ones that confirm it come last.
 */
export function confirmByResetStatements(db: Db, userId: string, passwordHash: string, now: Date): [Statement, ...Statement[]] {
  const unproven = and(eq(user.id, userId), not(emailProven(db)))
  const losesTwoFactor = and(unproven, eq(user.emailVerified, false), sql`instr(coalesce(${user.role}, ''), 'superadmin') = 0`)
  const accountIn = (condition: SQL | undefined) => db.select({ id: user.id }).from(user).where(condition)
  return [
    db.delete(twoFactor).where(inArray(twoFactor.userId, accountIn(losesTwoFactor))),
    db.delete(session).where(inArray(session.userId, accountIn(unproven))),
    db.update(user).set({ twoFactorEnabled: false }).where(losesTwoFactor),
    db.update(account).set({ password: passwordHash, updatedAt: now }).where(and(inArray(account.userId, accountIn(unproven)), eq(account.providerId, 'credential'))),
    db.update(user).set({ emailVerified: true, mustChangePassword: false, updatedAt: now }).where(unproven),
    emailConfirmedAudit(db, userId),
  ]
}

/**
 * Across cafes: the confirmation link, opened as the signed-in account (D316): confirms the email and signs its
 * other devices out, only while that session lives and the password is the person's own.
 */
export function confirmByLinkStatements(db: Db, userId: string, sessionId: string, now: Date): [Statement, ...Statement[]] {
  const own = and(eq(user.id, userId), sql`coalesce(${user.mustChangePassword}, 0) = 0`, exists(db.select({ id: session.id }).from(session).where(and(eq(session.id, sessionId), eq(session.userId, user.id)))))
  return [
    requireCount(db, db.$count(user, own), 1),
    db.delete(session).where(and(eq(session.userId, userId), ne(session.id, sessionId))),
    db.update(user).set({ emailVerified: true, updatedAt: now }).where(eq(user.id, userId)),
    emailConfirmedAudit(db, userId),
  ]
}

const emailConfirmedAudit = (db: Db, userId: string) =>
  auditStatement(db, { userId, tenantId: null }, { action: EMAIL_CONFIRMED_ACTION, targetType: 'user', targetId: userId })

export function updateTemporaryPasswordStatement(db: Db, userId: string, expected: Date, next: Date): Statement {
  return db.update(user)
    // The email is confirmed again by the person only (D316), as after a cafe's reset.
    .set({ mustChangePassword: true, emailVerified: false, updatedAt: next })
    .where(and(changeable(userId, expected), couldSignIn(new Date())))
}
