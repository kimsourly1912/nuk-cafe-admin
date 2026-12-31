import { hashPassword } from 'better-auth/crypto'
import type { Page } from '#shared/contracts/common'
import { toPage } from '#shared/contracts/common'
import type { BranchRoleName, CreatedStaff, CreateStaffInput, DisableStaffInput, ResetStaffPasswordInput, StaffListQuery, StaffMember, StaffPasswordReset, UpdateStaffAccessInput } from '#shared/contracts/staff'
import { sameStaffAccess } from '#shared/utils/staff-access'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, isUniqueViolation, requireOneChange } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import { profileStatement } from '#server/features/customers'
import { accountsCreatedFor, auditStatement, withIdempotency } from '#server/features/platform'
import type { AuditActor } from '#server/features/platform'
import { planChanged, planMoved, planOf, planRequired, requirePlanVersion } from '#server/features/plans'
import type { CafePlan } from '#server/features/plans'
import type { Actor } from './identity.types'
import { confirmationRequired } from './identity.errors'
import { findTenantRole } from './identity.repository'
import { lockedStaffIds } from './identity.service'
import { ownershipEndStatements } from './owners.service'
import { lastWorkspaceVisits } from './visits.service'
import { lastAdmin, ownAccess, staffAlreadyExists, staffChanged, staffElsewhere, staffEmailConfirmed, staffEmailNotConfirmed, staffNotFound, staffOwnPassword, unknownBranches } from './staff.errors'
import * as repo from './staff.repository'
import type { AccountRow } from './staff.repository'
import { generateTemporaryPassword, givesMoreAccess, isSuperadmin, nextVersion } from './staff.rules'

/**
 * Staff management (docs/server/security.md → Staff onboarding, D49, D134), in one tenant. Only its
 * owners reach these (`staff:create|update|disable`). "Admin" in the contract and the screens is
 * the tenant's `owner` role. Owners manage **memberships**: an account can belong to other
 * tenants too, so changes to the account itself (a password) are limited to accounts of this tenant
 * alone.
 */

type Memberships = { branchId: string, role: BranchRoleName }[]

/** What the cafe knows about these people besides their account. */
async function staffFacts(db: Db, tenantId: string, ids: string[]) {
  const createdHere = await accountsCreatedFor(db, tenantId, ids)
  const [owners, memberships, visits, locked, awaitingConfirmation] = await Promise.all([
    repo.ownersAmong(db, tenantId, ids),
    repo.membershipsOf(db, tenantId, ids),
    lastWorkspaceVisits(db, tenantId, ids),
    lockedStaffIds(db, tenantId),
    repo.neverConfirmed(db, [...createdHere]),
  ])
  return { owners, memberships, visits, createdHere, locked, awaitingConfirmation }
}

function toStaffMember(row: AccountRow, facts: Awaited<ReturnType<typeof staffFacts>>): StaffMember {
  const { owners, memberships, visits, createdHere, locked, awaitingConfirmation } = facts
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    admin: owners.has(row.id),
    memberships: memberships.filter(m => m.userId === row.id).map(m => ({ branchId: m.branchId, branchName: m.branchName, role: m.role as BranchRoleName })),
    mustChangePassword: Boolean(row.mustChangePassword),
    twoFactorEnabled: Boolean(row.twoFactorEnabled),
    createdHere: createdHere.has(row.id),
    awaitingConfirmation: awaitingConfirmation.has(row.id),
    locked: locked.has(row.id),
    lastActiveAt: visits.has(row.id) ? toIso(visits.get(row.id)!) : null,
    version: row.updatedAt.getTime(),
    createdAt: toIso(row.createdAt),
  }
}

/** A member of the tenant, else 404: another tenant's people don't exist here. */
async function loadStaffMember(db: Db, tenantId: string, userId: string): Promise<StaffMember> {
  const row = await repo.findAccount(db, userId)
  if (!row || !await findTenantRole(db, tenantId, userId)) throw staffNotFound()
  return toStaffMember(row, await staffFacts(db, tenantId, [userId]))
}

async function ensureActiveBranches(db: Db, tenantId: string, memberships: Memberships) {
  const active = await repo.activeBranchIds(db, tenantId, memberships.map(m => m.branchId))
  const missing = memberships.flatMap((m, i) => active.has(m.branchId) ? [] : [i])
  if (missing.length) throw unknownBranches(missing)
}

const staffAudit = (db: Db, by: AuditActor, tenantId: string, action: string, userId: string, metadata: Record<string, unknown>) =>
  auditStatement(db, by, { action, targetType: 'user', targetId: userId, metadata: { ...metadata, tenantId } })

const tenantRole = (admin: boolean) => admin ? 'owner' as const : 'member' as const

/** Whether this cafe may give the account (more) access: its email is proven, or the account was made for this cafe (D316). */
async function grantable(db: Db, tenantId: string, userId: string): Promise<boolean> {
  return await repo.emailConfirmed(db, userId) || (await accountsCreatedFor(db, tenantId, [userId])).has(userId)
}

const refuseUnconfirmed = async () => {
  throw confirmationRequired()
}

const accessMetadata = (admin: boolean, memberships: Memberships) => ({ admin, memberships })

/**
 * Runs a batch that changes an account's access. A guard failure is either a stale version (someone
 * changed the account) or the last-owner guard; which one is told apart by reading the account again.
 */
async function runAccessBatch(db: Db, statements: Statement[], userId: string, expectedVersion: number, grantTo?: string) {
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (!isStaleWrite(error)) throw error
    const current = await repo.findAccount(db, userId)
    if (!current) throw staffNotFound()
    if (current.updatedAt.getTime() !== expectedVersion) throw staffChanged()
    if (grantTo && !await grantable(db, grantTo, userId)) throw staffEmailNotConfirmed()
    throw lastAdmin()
  }
}

export async function listStaff(db: Db, actor: Actor, query: StaffListQuery): Promise<Page<StaffMember>> {
  const { rows, total } = await repo.listStaff(db, actor.tenantId, query)
  const facts = await staffFacts(db, actor.tenantId, rows.map(r => r.id))
  return toPage(rows.map(row => toStaffMember(row, facts)), query, total)
}

export async function getStaffMember(db: Db, actor: Actor, userId: string): Promise<StaffMember> {
  return loadStaffMember(db, actor.tenantId, userId)
}

/**
 * Creates a staff account with a temporary password, or gives access to an existing account with
 * that email (a customer, or someone working at another cafe: they keep their password; D49), once
 * its email is confirmed by the person (D316). The cafe that made the account can always give it
 * access again.
 *
 * Once per `Idempotency-Key`: a retry after a lost answer finds the person already added. What is
 * stored with the key names the account, never its password, so the retry says `passwordLost`.
 *
 * The plan's staff limit (D328) is checked in the write, with the version of the plan it was read
 * from; one owner isn't counted, a second one is. A plan changed meanwhile is read once more, then
 * 409. Only here: a super admin making a cafe or adding an owner (`planStaffCreate`) isn't limited.
 */
export async function createStaff(db: Db, actor: Actor, input: CreateStaffInput, key: string): Promise<CreatedStaff> {
  const { tenantId } = actor
  const scope = { tenantId, actorId: actor.userId, operation: 'staff.create', key }
  let plan: StaffCreatePlan | undefined
  let cafePlan: CafePlan | undefined
  async function work() {
    await ensureActiveBranches(db, tenantId, input.memberships)
    cafePlan = await planOf(db, tenantId)
    plan = await planStaffCreate(db, actor, tenantId, input)
    return {
      // Last: an existing account's own guards come first in its statements.
      statements: [...plan.statements, repo.membersAtMost(db, tenantId, cafePlan.limits.staff + 1), requirePlanVersion(db, tenantId, cafePlan.version)],
      response: { userId: plan.userId, newAccount: plan.temporaryPassword !== null },
    }
  }
  /** Why the plan's guards stopped the batch, if they did. */
  async function explainPlanLimit() {
    if (!cafePlan) return
    if (await planMoved(db, tenantId, cafePlan)) throw planChanged()
    // A new account's batch has no other guard.
    if (plan?.temporaryPassword || await repo.countMembers(db, tenantId) > cafePlan.limits.staff) throw planRequired({ limit: 'staff', max: cafePlan.limits.staff })
  }
  async function refused(error: unknown): Promise<never> {
    if (plan) await explainCreateFailure(db, tenantId, plan, error, explainPlanLimit)
    throw error
  }
  const create = () => withIdempotency(db, scope, input, work)
    // The same request may have committed while this one was checked: the person then reads as added already.
    .catch((error: unknown) => withIdempotency(db, scope, input, work, { replayOnly: () => error as Error }))
  const { response, replayed } = await create()
    .catch(async (error: unknown) => {
      if (isStaleWrite(error) && cafePlan && await planMoved(db, tenantId, cafePlan)) return create()
      throw error
    })
    .catch(refused)
  return {
    staff: await loadStaffMember(db, tenantId, response.userId),
    temporaryPassword: replayed ? null : plan?.temporaryPassword ?? null,
    passwordLost: replayed && response.newAccount,
  }
}

/**
 * The writes that create a staff member (or give an existing account access), for one batch: the
 * caller adds its own statements around them (a new cafe's, D142). For an existing account, the
 * first two statements guard its version: the batch fails as a stale write when it changed. Its
 * email must be confirmed, checked here and in the batch (D316), so every caller gets the rule.
 */
export interface StaffCreatePlan {
  userId: string
  /** `null` for an existing account: it keeps its own password. */
  temporaryPassword: string | null
  statements: Statement[]
}

export async function planStaffCreate(db: Db, by: AuditActor, tenantId: string, input: CreateStaffInput, now = new Date()): Promise<StaffCreatePlan> {
  const existing = await repo.findAccountByEmail(db, input.email)
  if (existing) {
    if (existing.anonymizedAt) throw staffNotFound()
    if (await findTenantRole(db, tenantId, existing.id)) throw staffAlreadyExists()
    if (!await grantable(db, tenantId, existing.id)) throw staffEmailNotConfirmed()
    return {
      userId: existing.id,
      temporaryPassword: null,
      statements: [
        repo.touchAccountStatement(db, existing.id, existing.updatedAt, nextVersion(existing.updatedAt, now)),
        requireOneChange(db),
        repo.requireUnanonymizedAccount(db, existing.id),
        repo.requireGrantable(db, tenantId, existing.id),
        ...repo.grantAccessStatements(db, tenantId, existing.id, tenantRole(input.admin), input.memberships, now),
        // Their profile in this cafe (D137): they're a customer here too.
        profileStatement(db, tenantId, existing.id),
        staffAudit(db, by, tenantId, 'staff.create', existing.id, { ...accessMetadata(input.admin, input.memberships), existingAccount: true }),
      ],
    }
  }

  const userId = newId()
  const temporaryPassword = generateTemporaryPassword()
  return {
    userId,
    temporaryPassword,
    statements: [
      ...repo.insertAccountStatements(db, { id: userId, name: input.name, email: input.email, passwordHash: await hashPassword(temporaryPassword), now }),
      // Better Auth's sign-up hook doesn't run for these writes (D49).
      profileStatement(db, tenantId, userId),
      ...repo.grantAccessStatements(db, tenantId, userId, tenantRole(input.admin), input.memberships, now),
      staffAudit(db, by, tenantId, 'staff.create', userId, { ...accessMetadata(input.admin, input.memberships), existingAccount: false, startsUnconfirmed: true }),
    ],
  }
}

/** Turns a failed create's batch into what stopped it; rethrows anything else. `explainMore` throws for the caller's own guards. */
async function explainCreateFailure(db: Db, tenantId: string, plan: StaffCreatePlan, error: unknown, explainMore?: () => Promise<void>): Promise<never> {
  // Someone created this account or granted it access meanwhile.
  if (isUniqueViolation(error)) throw staffAlreadyExists()
  if (plan.temporaryPassword !== null && isStaleWrite(error)) await explainMore?.()
  if (plan.temporaryPassword === null && isStaleWrite(error)) {
    const current = await repo.findAccount(db, plan.userId)
    if (!current || current.anonymizedAt) throw staffNotFound()
    if (await findTenantRole(db, tenantId, plan.userId)) throw staffAlreadyExists()
    if (!await grantable(db, tenantId, plan.userId)) throw staffEmailNotConfirmed()
    await explainMore?.()
    throw staffChanged()
  }
  throw error
}

/** `userId: null`: the system (the seed task). */
async function createStaffAs(db: Db, by: AuditActor, tenantId: string, input: CreateStaffInput): Promise<CreatedStaff> {
  await ensureActiveBranches(db, tenantId, input.memberships)
  const plan = await planStaffCreate(db, by, tenantId, input)
  try {
    await db.batch(plan.statements as [Statement, ...Statement[]])
  }
  catch (error) {
    await explainCreateFailure(db, tenantId, plan, error)
  }
  return { staff: await loadStaffMember(db, tenantId, plan.userId), temporaryPassword: plan.temporaryPassword, passwordLost: false }
}

/**
 * Replaces a person's access (admin role and branch memberships). Their other sessions end, so a
 * removed role can't linger; an admin editing their own branches stays signed in.
 */
export interface UpdateStaffAccessOptions {
  /**
   * Called when the change **gives** admin access (D246): the route's `requireConfirmation`. Not
   * called for someone already an admin. The default refuses: a caller that forgets it can't skip it.
   * The batch's version guard covers a role changed between this read and the write.
   */
  confirmAdminGrant?: () => Promise<void>
}

export async function updateStaffAccess(db: Db, actor: Actor, userId: string, input: UpdateStaffAccessInput, options: UpdateStaffAccessOptions = {}): Promise<StaffMember> {
  const { confirmAdminGrant = refuseUnconfirmed } = options
  const { tenantId } = actor
  const target = await repo.findAccount(db, userId)
  const role = target ? await findTenantRole(db, tenantId, userId) : undefined
  if (!target || target.anonymizedAt || !role) throw staffNotFound()
  if (target.updatedAt.getTime() !== input.version) throw staffChanged()
  const self = actor.userId === userId
  if (self && !input.admin) throw ownAccess('remove admin')
  if (input.admin && role !== tenantRole(true)) await confirmAdminGrant()
  await ensureActiveBranches(db, tenantId, input.memberships)

  // A different presentation of the same roles must not end a shift or create a change event.
  const current = await loadStaffMember(db, tenantId, userId)
  if (current.version !== input.version) throw staffChanged()
  if (sameStaffAccess(current, input)) return current
  // Someone given access before the email had to be confirmed keeps it or loses some, never gets more (D316).
  const more = givesMoreAccess(current, input)
  if (more && !await grantable(db, tenantId, userId)) throw staffEmailNotConfirmed()

  const now = new Date()
  const statements: Statement[] = [
    repo.touchAccountStatement(db, userId, target.updatedAt, nextVersion(target.updatedAt, now)),
    requireOneChange(db),
    repo.requireUnanonymizedAccount(db, userId),
    ...(more ? [repo.requireGrantable(db, tenantId, userId)] : []),
    ...repo.replaceAccessStatements(db, tenantId, userId, tenantRole(input.admin), input.memberships, now),
    ...(input.admin ? [] : ownershipEndStatements(db, actor, { userId, tenantId }, now)),
    repo.requireAnOwner(db, tenantId),
    ...(self ? [] : [repo.deleteSessionsStatement(db, userId)]),
    staffAudit(db, actor, tenantId, 'staff.access.update', userId, accessMetadata(input.admin, input.memberships)),
  ]
  await runAccessBatch(db, statements, userId, input.version, more ? tenantId : undefined)
  return loadStaffMember(db, tenantId, userId)
}

/**
 * Takes all staff access to this tenant away: the membership and every branch, and signs them out
 * everywhere (a session can't be ended for one cafe only). The account stays, as a customer
 * account, with any other cafe's access (security.md → Staff onboarding).
 */
export async function disableStaff(db: Db, actor: Actor, userId: string, input: DisableStaffInput): Promise<void> {
  const { tenantId } = actor
  if (actor.userId === userId) throw ownAccess('disable')
  const target = await repo.findAccount(db, userId)
  if (!target || !await findTenantRole(db, tenantId, userId)) throw staffNotFound()
  if (target.updatedAt.getTime() !== input.version) throw staffChanged()

  const now = new Date()
  const statements: Statement[] = [
    repo.touchAccountStatement(db, userId, target.updatedAt, nextVersion(target.updatedAt, now)),
    requireOneChange(db),
    ...repo.replaceAccessStatements(db, tenantId, userId, null, [], now),
    ...ownershipEndStatements(db, actor, { userId, tenantId }, now),
    repo.requireAnOwner(db, tenantId),
    repo.deleteSessionsStatement(db, userId),
    staffAudit(db, actor, tenantId, 'staff.disable', userId, {}),
  ]
  await runAccessBatch(db, statements, userId, input.version)
}

/**
 * Gives a staff member a new temporary password (step 10.1, D115), for one who forgot theirs before
 * they confirmed their email; the admin hands it over in person. They must choose their own at the next sign-in, and every session they had ends,
 * so the old password (or whoever knew it) is out at once. Only for staff (a customer resets by
 * email), never one's own (Change password), and audited without the password. The password opens
 * every cafe the account belongs to, so only for an account of **this** cafe alone (D134): someone
 * who also works elsewhere, or a super admin, resets their own by email. And only for an account
 * made for this cafe (D316), by its own history: anyone who had their account before, or whose
 * account has no such record, resets it by email too. And only until the person confirms the email
 * (D331): from then on "Forgot password?" is theirs alone. The batch checks it again, so a
 * confirmation at the same moment wins. The route asks the admin's own password first (D246).
 */
export async function resetStaffPassword(db: Db, actor: Actor, userId: string, input: ResetStaffPasswordInput): Promise<StaffPasswordReset> {
  const { tenantId } = actor
  if (actor.userId === userId) throw ownAccess('reset password')
  const target = await repo.findAccount(db, userId)
  if (!target || target.anonymizedAt || !await findTenantRole(db, tenantId, userId)) throw staffNotFound()
  if (isSuperadmin(target.role) || await repo.hasAccessElsewhere(db, tenantId, userId)) throw staffElsewhere()
  const createdHere = async () => (await accountsCreatedFor(db, tenantId, [userId])).has(userId)
  const confirmed = async () => !(await repo.neverConfirmed(db, [userId])).has(userId)
  if (!await createdHere()) throw staffOwnPassword()
  if (await confirmed()) throw staffEmailConfirmed()
  if (target.updatedAt.getTime() !== input.version) throw staffChanged()

  const temporaryPassword = generateTemporaryPassword()
  const now = new Date()
  const statements: Statement[] = [
    // First: the next statement marks the email unconfirmed.
    repo.requireNeverConfirmed(db, userId),
    repo.updatePasswordRequirementStatement(db, userId, target.updatedAt, nextVersion(target.updatedAt, now)),
    requireOneChange(db),
    repo.requireUnanonymizedAccount(db, userId),
    repo.requireCreatedHere(db, tenantId, userId),
    repo.setPasswordStatement(db, userId, await hashPassword(temporaryPassword), now, await repo.hasPasswordAccount(db, userId)),
    repo.deleteSessionsStatement(db, userId),
    staffAudit(db, actor, tenantId, 'staff.password.reset', userId, {}),
  ]
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (!isStaleWrite(error)) throw error
    if (!await createdHere()) throw staffOwnPassword()
    if (await confirmed()) throw staffEmailConfirmed()
    // Someone changed the account between the read and the write.
    throw staffChanged()
  }
  return { staff: await loadStaffMember(db, tenantId, userId), temporaryPassword }
}

/**
 * Test setup: the tenant's first owner, with a temporary password. Does nothing (returns `null`)
 * when the tenant has an owner. Real cafes get theirs from the platform console (D142, D220).
 */
export async function seedFirstOwner(db: Db, tenantId: string, input: { name: string, email: string }): Promise<CreatedStaff | null> {
  if (await repo.countOwners(db, tenantId) > 0) return null
  return createStaffAs(db, { userId: null, tenantId }, tenantId, { ...input, email: input.email.trim().toLowerCase(), admin: true, memberships: [] })
}

/** People with access per cafe (owners and branch staff), for the platform console (D142); 0 when none. */
export async function staffCounts(db: Db, tenantIds: string[]): Promise<Map<string, number>> {
  const rows = await repo.memberCounts(db, tenantIds)
  return new Map(rows.map(row => [row.tenantId, row.total]))
}

/** A cafe's owners (name, email, banned, branch roles here), for the platform console's cafe details (D142, D189). */
export async function tenantOwners(db: Db, tenantId: string): Promise<repo.OwnerRow[]> {
  return repo.ownersOf(db, tenantId)
}

/** An account that can own a cafe, with the ids of the cafes it owns already, none included (D185). */
export interface OwnerAccount {
  id: string
  name: string
  email: string
  tenantIds: string[]
}

/** The most accounts one lookup answers: the platform console never gets the user table. */
export const OWNER_LOOKUP_LIMIT = 8

async function withOwnedTenants(db: Db, accounts: repo.AccountIdentity[]): Promise<OwnerAccount[]> {
  const owned = await repo.ownedTenants(db, accounts.map(account => account.id))
  return accounts.map(account => ({ ...account, tenantIds: owned.filter(row => row.userId === account.id).map(row => row.tenantId) }))
}

/**
 * Accounts a cafe can be given to (the platform console's "Use existing account", D185): one by id,
 * or a bounded search of names and emails. Registered accounts only: never a guest or a disabled
 * account, whatever their access elsewhere; customers, branch staff and owners all qualify.
 */
export async function ownerCandidates(db: Db, filter: { userId: string } | { search: string }): Promise<OwnerAccount[]> {
  if ('userId' in filter) {
    const account = await repo.findEligibleAccount(db, filter.userId)
    return account ? withOwnedTenants(db, [account]) : []
  }
  return withOwnedTenants(db, await repo.searchEligibleAccounts(db, filter.search, OWNER_LOOKUP_LIMIT))
}

/** The account that has this email, and whether it can own a cafe; `undefined` when there is none. */
export async function accountForEmail(db: Db, email: string): Promise<{ id: string, eligible: boolean } | undefined> {
  const account = await repo.findAccountByEmail(db, email)
  if (!account) return undefined
  return { id: account.id, eligible: Boolean(await repo.findEligibleAccount(db, account.id)) }
}

/** Whether the account's email is confirmed: an existing account becomes an owner only then (D316). */
export async function emailConfirmed(db: Db, userId: string): Promise<boolean> {
  return repo.emailConfirmed(db, userId)
}

/** Aborts a batch unless the account can still own a cafe (the platform console's create, D185). */
export const requireEligibleAccount = repo.requireEligibleAccount
