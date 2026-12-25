import { hashPassword } from 'better-auth/crypto'
import type { AccountBan, AccountListQuery, AccountPasswordInput, AccountTemporaryPassword, BanAccountInput, PlatformAccountDetail, PlatformAccountSummary, TurnOffTwoFactorInput, UnbanAccountInput } from '#shared/contracts/accounts'
import type { Page } from '#shared/contracts/common'
import { toPage } from '#shared/contracts/common'
import type { Db } from '#server/utils/batch'
import { isStaleWrite, runBatch, requireOneChange } from '#server/utils/batch'
import { toIso } from '#server/utils/time'
import { auditStatement } from '#server/features/platform'
import { accountBanned, accountChanged, accountNotFound, alreadyBanned, banEndInPast, notBanned, ownAccount, platformAccount, twoFactorNotOn } from './accounts.errors'
import * as repo from './accounts.repository'
import type { CafeMembershipRow, PlatformAccountRow } from './accounts.repository'
import { ownershipEndStatements } from './owners.service'
import * as staffRepo from './staff.repository'
import { generateTemporaryPassword, isBannedNow, isSuperadmin, nextVersion } from './staff.rules'

/**
 * The platform console's Accounts (step P1, D186, D187). A super admin manages **accounts**: who can
 * sign in, their sessions and their password; never a cafe's data. Every change is one batch with
 * its guards (the version read, still registered, not a super admin) and an audit row in the
 * platform's own history (`tenant_id` null). Super admins' accounts and one's own are never changed
 * here: another super admin is set by hand, one's own through the account menu.
 */

/** The super admin acting (`requirePlatformPermission`). */
export interface PlatformAccountActor {
  userId: string
  requestId?: string
}

const audit = (db: Db, actor: PlatformAccountActor, action: string, userId: string, metadata: Record<string, unknown> = {}) =>
  auditStatement(db, { userId: actor.userId, tenantId: null, requestId: actor.requestId }, { action, targetType: 'user', targetId: userId, metadata })

/** The ban on the row: in force, or a timed one past its end, which holds nobody back. */
function bansOf(row: PlatformAccountRow, now: Date): Record<'ban' | 'endedBan', AccountBan | null> {
  if (!row.banned) return { ban: null, endedBan: null }
  const ban = { reason: row.banReason ?? null, until: row.banExpires ? toIso(row.banExpires) : null }
  return isBannedNow(row, now) ? { ban, endedBan: null } : { ban: null, endedBan: ban }
}

function toSummary(row: PlatformAccountRow, memberships: CafeMembershipRow[], now: Date): PlatformAccountSummary {
  const own = memberships.filter(m => m.userId === row.id)
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    emailVerified: Boolean(row.emailVerified),
    isSuperadmin: isSuperadmin(row.role),
    ownerOf: own.filter(m => m.role === 'owner').length,
    staffOf: own.filter(m => m.role !== 'owner').length,
    ...bansOf(row, now),
    createdAt: toIso(row.createdAt),
  }
}

export async function listPlatformAccounts(db: Db, query: AccountListQuery, now = new Date()): Promise<Page<PlatformAccountSummary>> {
  const { rows, total } = await repo.listAccounts(db, query)
  const memberships = await repo.membershipsOf(db, rows.map(row => row.id))
  return toPage(rows.map(row => toSummary(row, memberships, now)), query, total)
}

async function loadAccount(db: Db, userId: string): Promise<PlatformAccountRow> {
  const row = await repo.findRegisteredAccount(db, userId)
  if (!row) throw accountNotFound()
  return row
}

async function toDetail(db: Db, row: PlatformAccountRow, now: Date): Promise<PlatformAccountDetail> {
  const memberships = await repo.membershipsOf(db, [row.id])
  const owned = memberships.filter(m => m.role === 'owner').map(m => m.tenantId)
  const [activeOwners, sessions] = await Promise.all([repo.activeOwnerCounts(db, owned), repo.currentSessions(db, row.id, now)])
  return {
    ...toSummary(row, memberships, now),
    cafes: memberships.map(m => ({
      id: m.tenantId,
      name: m.name,
      slug: m.slug,
      role: m.role === 'owner' ? 'owner' as const : 'staff' as const,
      // This account can sign in and is the only owner of the cafe who can.
      onlyActiveOwner: m.role === 'owner' && !isBannedNow(row, now) && !row.anonymizedAt && activeOwners.get(m.tenantId) === 1,
    })),
    mustChangePassword: Boolean(row.mustChangePassword),
    twoFactorEnabled: Boolean(row.twoFactorEnabled),
    activeSessions: sessions.total,
    lastActiveAt: sessions.lastActiveAt ? toIso(sessions.lastActiveAt) : null,
    version: row.updatedAt.getTime(),
  }
}

/** One registered account, with the cafes it works in; 404 for a guest or an unknown id. */
export async function getPlatformAccount(db: Db, userId: string, now = new Date()): Promise<PlatformAccountDetail> {
  return toDetail(db, await loadAccount(db, userId), now)
}

/** An account the console may change: registered, not the caller's own, not a super admin's. */
async function loadChangeable(db: Db, actor: PlatformAccountActor, userId: string, version?: number): Promise<PlatformAccountRow> {
  if (actor.userId === userId) throw ownAccount()
  const row = await loadAccount(db, userId)
  if (isSuperadmin(row.role)) throw platformAccount()
  if (version !== undefined && row.updatedAt.getTime() !== version) throw accountChanged()
  return row
}

/**
 * Bans an account: it can't sign in anywhere (customer, admin, counter), and every session it has
 * ends in the same batch. A cafe it owns keeps running (D186): the console shows it without an
 * active owner. `until` ends the ban by itself.
 */
export async function banAccount(db: Db, actor: PlatformAccountActor, userId: string, input: BanAccountInput, now = new Date()): Promise<PlatformAccountDetail> {
  const row = await loadChangeable(db, actor, userId, input.version)
  if (isBannedNow(row, now)) throw alreadyBanned()
  const until = input.until ? new Date(input.until) : null
  if (until && until.getTime() <= now.getTime()) throw banEndInPast()

  await runBatch(db, [
    repo.banAccountStatement(db, userId, row.updatedAt, nextVersion(row.updatedAt, now), { reason: input.reason, until }),
    requireOneChange(db),
    staffRepo.deleteSessionsStatement(db, userId),
    ...ownershipEndStatements(db, actor, { userId }, now),
    audit(db, actor, 'platform.account.ban', userId, { reason: input.reason, until: until ? toIso(until) : null }),
  ], accountChanged)
  return getPlatformAccount(db, userId, now)
}

/** Lifts a ban. Any account's, a super admin's set by hand included: unbanning takes nothing away. */
export async function unbanAccount(db: Db, actor: PlatformAccountActor, userId: string, input: UnbanAccountInput, now = new Date()): Promise<PlatformAccountDetail> {
  if (actor.userId === userId) throw ownAccount()
  const row = await loadAccount(db, userId)
  if (row.updatedAt.getTime() !== input.version) throw accountChanged()
  if (!isBannedNow(row, now)) throw notBanned()

  await runBatch(db, [
    repo.unbanAccountStatement(db, userId, row.updatedAt, nextVersion(row.updatedAt, now)),
    requireOneChange(db),
    audit(db, actor, 'platform.account.unban', userId),
  ], accountChanged)
  return getPlatformAccount(db, userId, now)
}

/**
 * Signs an account out everywhere (a lost phone, a shared counter tablet). Nothing about the account
 * changes, so no version: running it twice ends the same sessions.
 */
export async function signOutAccount(db: Db, actor: PlatformAccountActor, userId: string, now = new Date()): Promise<PlatformAccountDetail> {
  await loadChangeable(db, actor, userId)
  try {
    await db.batch([
      repo.requireSignOutTarget(db, userId),
      staffRepo.deleteSessionsStatement(db, userId),
      audit(db, actor, 'platform.account.sign-out', userId),
    ])
  }
  catch (error) {
    if (!isStaleWrite(error)) throw error
    await loadChangeable(db, actor, userId)
    throw accountChanged()
  }
  return getPlatformAccount(db, userId, now)
}

/**
 * Gives an account a temporary password, returned once (as D115 for staff): the account must choose
 * its own at the next sign-in, and every session ends, so whoever knew the old password is out. The
 * email is unconfirmed until the person proves it again (D316).
 * For an owner or customer who lost access while email can't be sent (Q4). Never for a banned
 * account (unban first).
 */
export async function setTemporaryPassword(db: Db, actor: PlatformAccountActor, userId: string, input: AccountPasswordInput, now = new Date()): Promise<AccountTemporaryPassword> {
  const row = await loadChangeable(db, actor, userId, input.version)
  if (row.anonymizedAt) throw accountNotFound()
  if (isBannedNow(row, now)) throw accountBanned()

  const temporaryPassword = generateTemporaryPassword()
  await runBatch(db, [
    repo.updateTemporaryPasswordStatement(db, userId, row.updatedAt, nextVersion(row.updatedAt, now)),
    requireOneChange(db),
    staffRepo.setPasswordStatement(db, userId, await hashPassword(temporaryPassword), now, await staffRepo.hasPasswordAccount(db, userId)),
    staffRepo.deleteSessionsStatement(db, userId),
    audit(db, actor, 'platform.account.password.temporary', userId, { reason: input.reason }),
  ], accountChanged)
  return { account: await getPlatformAccount(db, userId, now), temporaryPassword }
}

/**
 * Turns off two-step sign-in for someone who lost both the authenticator and the backup codes (QA1,
 * D245, D247). Only the platform team, never a cafe owner (one account can work at several cafes);
 * never a super admin's (it's required for them, D188: the manual reset in operations) or one's own.
 * One batch: the flag off and the secret gone (as Better Auth's own disable), every session ended
 * (whoever holds a session made before can't keep it), and an audit row with how the team checked
 * it's really them. The route asks the super admin to confirm their password first (D246).
 */
export async function turnOffTwoFactor(db: Db, actor: PlatformAccountActor, userId: string, input: TurnOffTwoFactorInput, now = new Date()): Promise<PlatformAccountDetail> {
  const row = await loadChangeable(db, actor, userId, input.version)
  if (!row.twoFactorEnabled) throw twoFactorNotOn()

  await runBatch(db, [
    repo.turnOffTwoFactorStatement(db, userId, row.updatedAt, nextVersion(row.updatedAt, now)),
    requireOneChange(db),
    repo.deleteTwoFactorStatement(db, userId),
    staffRepo.deleteSessionsStatement(db, userId),
    audit(db, actor, 'platform.account.two-factor.off', userId, { reason: input.reason }),
  ], accountChanged)
  return getPlatformAccount(db, userId, now)
}

/** Registered accounts banned now, for the console's Overview (D191). */
export const countBannedAccounts = repo.countBanned

/** The names and emails of these accounts, by id (the console's Activity names its people, D191). */
export async function accountIdentities(db: Db, userIds: string[]): Promise<Map<string, { id: string, name: string, email: string }>> {
  const rows = await repo.findAccountIdentities(db, [...new Set(userIds)])
  return new Map(rows.map(row => [row.id, row]))
}

/** The platform team's verified email addresses (super admins who can sign in): who hears of a new cafe request (D288). */
export const platformTeamEmails = repo.platformTeamEmails

/** Aborts a batch unless the account may still ask for a cafe: registered, not banned, verified, not a super admin (D288). */
export const requireCafeApplicant = repo.requireCafeApplicant
