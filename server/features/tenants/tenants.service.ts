import type { Page } from '#shared/contracts/common'
import { toPage } from '#shared/contracts/common'
import type { AccountCafe, CafeProfile, CafeSettings, UpdateCafeInput } from '#shared/contracts/cafe'
import type { AddedOwner, AddOwnerInput, ChangeTenantSlugInput, CreatedTenant, CreateTenantInput, NewCafeOwner, OwnerChange, OwnerSearchQuery, PlatformOwner, RemoveOwnerInput, ResumeTenantInput, SlugAvailability, SuspendTenantInput, TenantCounts, TenantDetail, TenantListQuery, TenantNotes, TenantStatus, TenantSummary, TransferOwnerInput, UpdateTenantNotesInput } from '#shared/contracts/tenants'
import type { CafePlanOverview, PlanLocks, PlanValues, UpdateTenantPlanInput } from '#shared/contracts/plans'
import { TENANT_STATUSES } from '#shared/contracts/tenants'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite, isUniqueViolation, requireOneChange } from '#server/utils/batch'
import { notFound } from '#server/utils/errors'
import { newId } from '#server/utils/ids'
import { toIso } from '#server/utils/time'
import { activeBranchCounts, branchesInAddedOrder, firstBranchStatement } from '#server/features/branches'
import { accountForEmail, accountWorkspaces, activeOwnerCounts, emailConfirmed, otherOwnerCanSignIn, ownerCandidates, ownershipFacts, planExistingOwner, planNewOwner, planOwnerRemoval, planStaffCreate, requireAnOwner, requireEligibleAccount, staffCounts, staffInAddedOrder, tenantOwners } from '#server/features/identity'
import type { Actor, OwnerAccount, OwnerAddPlan, SessionUser } from '#server/features/identity'
import { cancelDuePostsStatement } from '#server/features/marketing'
import { assetUrls, attachStatements, mediaNotAvailable, releaseStatement } from '#server/features/media'
import { orderActivity, paidOrderCounts } from '#server/features/orders'
import { changePlan, locksWith, newCafePlanStatement, planMonthStart, planOf, plansOf } from '#server/features/plans'
import { tenantSupport } from '#server/features/support'
import { auditEntriesOf, auditStatement, creationMark, findCreation, requireFirstCreation } from '#server/features/platform'
import type { AuditActor, CreationKey, CreationMark } from '#server/features/platform'
import { accountExists, accountNotEligible, alreadyOwner, alreadySuspended, emailUnavailable, lastOwner, notesChanged, notSuspended, ownerAccountChanged, ownerEmailNotConfirmed, ownerNotFound, ownershipChanged, ownOwnership, sameSlug, slugTaken, tenantChanged, tenantNotFound } from './tenants.errors'
import * as repo from './tenants.repository'
import type { TenantRow } from './tenants.repository'

/**
 * The platform console (step T2a, D142): super admins create cafes (tenants, D134) with their
 * first branch and owner, pause and resume them, and change their web address. A super admin sees
 * a cafe's usage numbers, never its menu, orders or customers. Every change is versioned (409 when
 * stale) and audited in the cafe's own history, with the super admin as the actor.
 */

/** A super admin acting in the console (`requirePlatformPermission`). */
export interface PlatformActor {
  userId: string
  requestId?: string
}

const statusOf = (row: TenantRow): TenantStatus => row.status === 'suspended' ? 'suspended' : 'active'
const versionOf = (row: TenantRow) => row.version ?? 1

/** The audit trail of a change to a cafe: in that cafe's history, by the super admin. */
const audit = (db: Db, actor: PlatformActor, tenantId: string, action: string, metadata: Record<string, unknown> = {}) =>
  auditStatement(db, { userId: actor.userId, tenantId, requestId: actor.requestId } satisfies AuditActor, { action, targetType: 'tenant', targetId: tenantId, metadata })

async function toSummaries(db: Db, rows: TenantRow[], now: Date): Promise<TenantSummary[]> {
  const ids = rows.map(row => row.id)
  const [branches, staff, orders, owners, plans, paidOrders] = await Promise.all([
    activeBranchCounts(db, ids),
    staffCounts(db, ids),
    orderActivity(db, ids, now),
    activeOwnerCounts(db, ids),
    plansOf(db, ids, now),
    paidOrderCounts(db, ids, planMonthStart(now)),
  ])
  return rows.map((row) => {
    const activity = orders.get(row.id)
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      status: statusOf(row),
      suspendedReason: statusOf(row) === 'suspended' ? row.suspendedReason ?? null : null,
      createdAt: toIso(row.createdAt),
      version: versionOf(row),
      usage: {
        branches: branches.get(row.id) ?? 0,
        staff: staff.get(row.id) ?? 0,
        ordersLast30Days: activity?.recent ?? 0,
        lastOrderAt: activity?.lastPlacedAt ? toIso(activity.lastPlacedAt) : null,
        paidOrdersThisMonth: paidOrders.get(row.id) ?? 0,
      },
      plan: plans.get(row.id)!,
      activeOwners: owners.get(row.id) ?? 0,
    }
  })
}

export async function listTenants(db: Db, query: TenantListQuery, now = new Date()): Promise<Page<TenantSummary>> {
  const { rows, total } = await repo.listTenants(db, query, now)
  return toPage(await toSummaries(db, rows, now), query, total)
}

/** The list's status tabs in one read: every status, zeros included. */
export async function countTenants(db: Db): Promise<TenantCounts> {
  const counts = Object.fromEntries(TENANT_STATUSES.map(status => [status, 0])) as TenantCounts
  for (const row of await repo.countTenants(db)) counts[row.status] = row.total
  return counts
}

export async function getTenant(db: Db, id: string, now = new Date()): Promise<TenantDetail> {
  const row = await repo.findTenant(db, id)
  if (!row) throw tenantNotFound()
  const [[summary], owners, formerSlugs, notes, support] = await Promise.all([toSummaries(db, [row], now), tenantOwners(db, id), repo.slugsOf(db, id, row.slug), repo.findNotes(db, id), tenantSupport(db, id)])
  return { ...summary!, owners, formerSlugs, notes: notesOf(notes), support }
}

function notesOf(row: repo.TenantNotesRow | undefined): TenantNotes {
  return {
    contactName: row?.contactName ?? null,
    contactPhone: row?.contactPhone ?? null,
    notes: row?.notes ?? null,
    version: row?.version ?? 0,
    updatedAt: row ? toIso(row.updatedAt) : null,
  }
}

/** Accounts with the cafes they own, by name (D146). */
export async function withCafes(db: Db, owners: OwnerAccount[]): Promise<PlatformOwner[]> {
  if (!owners.length) return []
  const refs = await repo.findTenantRefs(db, [...new Set(owners.flatMap(owner => owner.tenantIds))])
  return owners.map(({ tenantIds, ...owner }) => ({ ...owner, cafes: refs.filter(ref => tenantIds.includes(ref.id)) }))
}

/** A bounded search of the accounts a cafe can be given to, by name or email (`GET /api/platform/owner-candidates`, D185). */
export async function searchOwnerAccounts(db: Db, query: OwnerSearchQuery): Promise<PlatformOwner[]> {
  return withCafes(db, await ownerCandidates(db, { search: query.search }))
}

/** One such account by id, for a page that opens with it chosen; 404 when it can't be chosen. */
export async function getOwnerAccount(db: Db, userId: string): Promise<PlatformOwner> {
  const [account] = await withCafes(db, await ownerCandidates(db, { userId }))
  if (!account) throw notFound('The account')
  return account
}

/**
 * Whether no cafe has or had this address (`GET /api/platform/slug-availability`, D185): the
 * address history keeps every address a cafe ever had. Advisory: another save may take it before
 * this one, and creating the cafe decides.
 */
export async function checkSlug(db: Db, slug: string): Promise<SlugAvailability> {
  return { slug, available: !await repo.findSlugOwner(db, slug) }
}

/** Why "Create new account" can't use an email that has an account. */
async function emailTaken(db: Db, known: { id: string, eligible: boolean }) {
  if (!known.eligible) return emailUnavailable()
  return await emailConfirmed(db, known.id) ? accountExists() : ownerEmailNotConfirmed('owner.email')
}

/**
 * The first owner's account: an existing account by id (registered and not disabled; its name and
 * email are the account's own), or a new person by name and email. A new person's email must have
 * no account: one that exists is chosen as an existing account instead, so "Create new account"
 * never quietly hands out access on someone's own password (D185).
 */
async function resolveOwner(db: Db, owner: CreateTenantInput['owner']): Promise<{ name: string, email: string, userId?: string }> {
  if (owner.kind === 'existing') {
    const [account] = await ownerCandidates(db, { userId: owner.userId })
    if (!account) throw accountNotEligible()
    if (!await emailConfirmed(db, account.id)) throw ownerEmailNotConfirmed('owner.userId')
    return { name: account.name, email: account.email, userId: account.id }
  }
  const known = await accountForEmail(db, owner.email)
  if (known) throw await emailTaken(db, known)
  return { name: owner.name, email: owner.email }
}

/** A new cafe's statements, before they run: the caller may add its own to the same batch. */
export interface TenantCreatePlan {
  tenantId: string
  ownerId: string
  /** The cafe, its address, its Free plan, its first branch and owner, the owner's eligibility guard and the audit row. */
  statements: Statement[]
  temporaryPassword: string | null
  ownerName: string
  ownerEmail: string
  /** Turns the batch's failure into the cafe's own error (address taken, owner changed); rethrows anything else. */
  explainFailure: (error: unknown) => Promise<never>
}

/**
 * Plans a new cafe with its first branch and its first owner: every statement of New cafe, not yet
 * run. `createTenant` runs it alone; approving a cafe request (D288) runs it with the request's own
 * guard in the same batch, so the cafe and the decision commit together or not at all.
 * `creation`: the mark of New cafe's `Idempotency-Key`, kept in the audit entry.
 */
export async function planTenantCreate(db: Db, actor: PlatformActor, input: CreateTenantInput, options: { creation?: CreationMark, now?: Date } = {}): Promise<TenantCreatePlan> {
  const { creation, now = new Date() } = options
  if (await repo.findSlugOwner(db, input.slug)) throw slugTaken()
  const ownerInput = await resolveOwner(db, input.owner)

  const tenantId = newId()
  const branch = firstBranchStatement(db, { tenantId, name: input.branchName, timezone: input.timezone, now })
  const owner = await planStaffCreate(db, { userId: actor.userId, tenantId, requestId: actor.requestId }, tenantId, {
    name: ownerInput.name,
    email: ownerInput.email,
    admin: true,
    memberships: [],
  }, now)
  // A new person's email got an account between the check and the plan.
  if (input.owner.kind === 'new' && owner.temporaryPassword === null) throw accountExists()
  // The chosen owner's email now belongs to another account: they changed it meanwhile.
  if (ownerInput.userId && owner.userId !== ownerInput.userId) throw ownerAccountChanged()
  const statements: Statement[] = [
    repo.insertTenantStatement(db, { id: tenantId, name: input.name, slug: input.slug, now }),
    repo.insertSlugStatement(db, { slug: input.slug, tenantId, now }),
    newCafePlanStatement(db, tenantId, now),
    branch.statement,
    // An account that was disabled, or became a guest, since it was read aborts everything.
    ...(ownerInput.userId ? [requireEligibleAccount(db, ownerInput.userId)] : []),
    ...owner.statements,
    audit(db, actor, tenantId, 'tenant.create', { slug: input.slug, branchId: branch.id, ownerId: owner.userId, ownerKind: input.owner.kind, existingAccount: owner.temporaryPassword === null, ...(creation && { creation }) }),
  ]
  async function explainFailure(error: unknown): Promise<never> {
    // Another save took the address meanwhile, or the owner's account was created or changed.
    if (isUniqueViolation(error) && await repo.findSlugOwner(db, input.slug)) throw slugTaken()
    if (isUniqueViolation(error) && input.owner.kind === 'new' && await accountForEmail(db, input.owner.email)) throw accountExists()
    if (isUniqueViolation(error)) throw ownerAccountChanged()
    if (isStaleWrite(error)) {
      // The chosen account's version moved, or it can't own a cafe any more.
      if (ownerInput.userId && !(await ownerCandidates(db, { userId: ownerInput.userId })).length) throw accountNotEligible()
      if (ownerInput.userId && !await emailConfirmed(db, ownerInput.userId)) throw ownerEmailNotConfirmed('owner.userId')
      throw ownerAccountChanged()
    }
    throw error
  }
  return { tenantId, ownerId: owner.userId, statements, temporaryPassword: owner.temporaryPassword, ownerName: ownerInput.name, ownerEmail: ownerInput.email, explainFailure }
}

/** A cafe just made (its plan), or made by an earlier try whose answer never arrived. */
interface MadeTenant {
  tenantId: string
  ownerId: string
  ownerName: string
  ownerEmail: string
}

/** The answer to a new cafe: the cafe and every cafe its owner has now, the new one included. */
async function createdTenantOf(db: Db, made: MadeTenant, password: Pick<CreatedTenant, 'temporaryPassword' | 'passwordLost'>): Promise<CreatedTenant> {
  const [tenant, ownerCafes] = await Promise.all([getTenant(db, made.tenantId), ownerCandidates(db, { userId: made.ownerId }).then(accounts => withCafes(db, accounts))])
  // The answer names the cafe it was given even when the account is no longer eligible.
  const fallback = { id: made.ownerId, name: made.ownerName, email: made.ownerEmail, cafes: [{ id: tenant.id, name: tenant.name, slug: tenant.slug }] }
  return { tenant, ...password, owner: ownerCafes[0] ?? fallback }
}

/**
 * A new cafe with its first branch and its first owner, in one batch: all of it or nothing. A new
 * owner gets a temporary password shown once; an existing account keeps its own. The answer names
 * every cafe the owner has now, the new one included.
 *
 * Once per `Idempotency-Key` of this super admin: a retry after a lost answer finds the cafe the
 * first one made (the same request only), says `passwordLost` for a new owner, and makes nothing.
 */
export async function createTenant(db: Db, actor: PlatformActor, input: CreateTenantInput, key: string, now = new Date()): Promise<CreatedTenant> {
  const creation = { actorId: actor.userId, action: 'tenant.create', mark: await creationMark(key, input) }
  const earlier = await madeEarlier(db, creation, input)
  if (earlier) return earlier

  let plan: TenantCreatePlan | undefined
  try {
    plan = await planTenantCreate(db, actor, input, { creation: creation.mark, now })
    const statements: Statement[] = [...plan.statements, requireFirstCreation(db, creation)]
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    // The same request may have committed while this one ran: its own address then reads as taken.
    const concurrent = await madeEarlier(db, creation, input)
    if (concurrent) return concurrent
    if (!plan) throw error
    return plan.explainFailure(error)
  }
  return createdTenantOf(db, plan, { temporaryPassword: plan.temporaryPassword, passwordLost: false })
}

async function madeEarlier(db: Db, creation: CreationKey, input: CreateTenantInput): Promise<CreatedTenant | undefined> {
  const found = await findCreation(db, creation)
  if (!found) return undefined
  const ownerId = String(found.metadata.ownerId)
  const owner = input.owner.kind === 'new' ? input.owner : (await tenantOwners(db, found.id)).find(({ id }) => id === ownerId)
  const made = { tenantId: found.id, ownerId, ownerName: owner?.name ?? '', ownerEmail: owner?.email ?? '' }
  return createdTenantOf(db, made, { temporaryPassword: null, passwordLost: found.metadata.existingAccount === false })
}

/** Runs a change guarded by the cafe's version; a stale write is someone else's change. */
async function runTenantChange(db: Db, statements: Statement[]) {
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (isStaleWrite(error)) throw tenantChanged()
    throw error
  }
}

async function loadForChange(db: Db, id: string, version: number): Promise<TenantRow> {
  const row = await repo.findTenant(db, id)
  if (!row) throw tenantNotFound()
  if (versionOf(row) !== version) throw tenantChanged()
  return row
}

/**
 * Pauses a cafe: it takes no new orders, and every cafe route answers 403 `TENANT_SUSPENDED` except
 * the few that finish the orders it has (D323, `shared/contracts/paused-cafe.ts`). Nothing is
 * deleted, and unpaid orders still expire (D134).
 */
export async function suspendTenant(db: Db, actor: PlatformActor, id: string, input: SuspendTenantInput): Promise<TenantDetail> {
  const row = await loadForChange(db, id, input.version)
  if (statusOf(row) === 'suspended') throw alreadySuspended()
  await runTenantChange(db, [
    repo.updateTenantStatement(db, id, input.version, { status: 'suspended', suspendedReason: input.reason }),
    requireOneChange(db),
    audit(db, actor, id, 'tenant.suspend', { reason: input.reason }),
  ])
  return getTenant(db, id)
}

/** Reopens a paused cafe. Its scheduled promotion posts that came due meanwhile are cancelled, never sent late (D319). */
export async function resumeTenant(db: Db, actor: PlatformActor, id: string, input: ResumeTenantInput, now = new Date()): Promise<TenantDetail> {
  const row = await loadForChange(db, id, input.version)
  if (statusOf(row) !== 'suspended') throw notSuspended()
  await runTenantChange(db, [
    repo.updateTenantStatement(db, id, input.version, { status: 'active', suspendedReason: null }),
    requireOneChange(db),
    cancelDuePostsStatement(db, id, now),
    audit(db, actor, id, 'tenant.resume'),
  ])
  return getTenant(db, id)
}

/** The cafe's past pauses, oldest first, from its history (Pause and Resume each write an entry). One still going on isn't here. */
export async function pastPauses(db: Db, tenantId: string): Promise<{ from: Date, to: Date }[]> {
  const [started, ended] = await Promise.all(['tenant.suspend', 'tenant.resume'].map(action => auditEntriesOf(db, tenantId, action, 'tenant', [tenantId])))
  const oldestFirst = (a: { at: Date }, b: { at: Date }) => a.at.getTime() - b.at.getTime()
  const starts = started!.sort(oldestFirst)
  return ended!.sort(oldestFirst).flatMap(({ at: to }) => {
    const from = starts.findLast(({ at }) => at.getTime() <= to.getTime())?.at
    return from ? [{ from, to }] : []
  })
}

/**
 * Gives a cafe a new web address. The old one stays the cafe's and redirects to the new one
 * (printed menus, bookmarks, links already sent); no other cafe can take it. A cafe can take back
 * an address it had before. Printed table QR codes don't change: they don't name the cafe.
 */
export async function changeTenantSlug(db: Db, actor: PlatformActor, id: string, input: ChangeTenantSlugInput, now = new Date()): Promise<TenantDetail> {
  const row = await loadForChange(db, id, input.version)
  if (row.slug === input.slug) throw sameSlug()
  const owner = await repo.findSlugOwner(db, input.slug)
  if (owner && owner !== id) throw slugTaken()
  try {
    await runTenantChange(db, [
      repo.updateTenantStatement(db, id, input.version, { slug: input.slug }),
      requireOneChange(db),
      repo.forgetOwnSlugStatement(db, id, input.slug),
      repo.insertSlugStatement(db, { slug: input.slug, tenantId: id, now }),
      audit(db, actor, id, 'tenant.slug.change', { from: row.slug, to: input.slug }),
    ])
  }
  catch (error) {
    // Another cafe took the address meanwhile (the address history or the cafe's own index).
    if (isUniqueViolation(error)) throw slugTaken()
    throw error
  }
  return getTenant(db, id)
}

// --- Ownership (step P2, D189) ---

/*
 * A super admin adds, removes or transfers a cafe's ownership alone, with a reason kept in the
 * audit row (D186). Each change is one batch: the cafe's version (409 when stale), each account's
 * version and eligibility, the last-owner guard (`requireAnOwner`: at least one owner who can sign
 * in) and the audit row in the cafe's history. Never one's own ownership: that is one's own role,
 * changed by another super admin (the plan's self-protection). A super admin may be a cafe's owner
 * (QT4, answered 2026-10-19).
 */

/** The account to make an owner: an existing one that can own a cafe and doesn't own this one yet, or a new person. */
async function planAddition(db: Db, actor: PlatformActor, tenantId: string, owner: NewCafeOwner, now: Date): Promise<OwnerAddPlan> {
  if (owner.kind === 'new') {
    const known = await accountForEmail(db, owner.email)
    if (known) throw await emailTaken(db, known)
    return planNewOwner(db, tenantId, owner, now)
  }
  if (owner.userId === actor.userId) throw ownOwnership()
  const facts = (await ownerCandidates(db, { userId: owner.userId })).length ? await ownershipFacts(db, tenantId, owner.userId) : undefined
  if (!facts) throw accountNotEligible()
  if (facts.role === 'owner') throw alreadyOwner()
  if (!await emailConfirmed(db, owner.userId)) throw ownerEmailNotConfirmed('owner.userId')
  return planExistingOwner(db, tenantId, facts, now)
}

/**
 * Runs an ownership batch and names what stopped it: someone changed the cafe, an account made with
 * the new owner's email meanwhile, the chosen account can't own a cafe any more, the last owner who
 * can sign in would go (`removing`), or an account's version moved.
 */
async function runOwnershipBatch(db: Db, tenantId: string, version: number, statements: Statement[], change: { owner?: NewCafeOwner, removing?: string }) {
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    if (isUniqueViolation(error) && change.owner?.kind === 'new') throw accountExists()
    if (!isStaleWrite(error)) throw error
    const current = await repo.findTenant(db, tenantId)
    if (!current || versionOf(current) !== version) throw tenantChanged()
    if (change.owner?.kind === 'existing' && !(await ownerCandidates(db, { userId: change.owner.userId })).length) throw accountNotEligible()
    if (change.owner?.kind === 'existing' && !await emailConfirmed(db, change.owner.userId)) throw ownerEmailNotConfirmed('owner.userId')
    if (change.removing && !change.owner && !await otherOwnerCanSignIn(db, tenantId, change.removing)) throw lastOwner()
    throw ownershipChanged()
  }
}

/** The cafe's version moves with every ownership change: two super admins can't both act on what they saw. */
const ownershipVersion = (db: Db, tenantId: string, version: number) => [repo.updateTenantStatement(db, tenantId, version, {}), requireOneChange(db)]

/**
 * Gives the ownership to someone once per `Idempotency-Key` of this super admin (D318): a retry
 * after a lost answer finds the change the first one made (the same request only), says
 * `passwordLost` for a new account, and changes nothing. Asked before `change` checks the cafe's
 * version, which the first try moved, and after it is refused: the same request may have committed
 * meanwhile.
 */
async function giveOwnershipOnce(db: Db, creation: CreationKey, change: () => Promise<AddedOwner>): Promise<AddedOwner> {
  const earlier = await ownershipGivenEarlier(db, creation)
  if (earlier) return earlier
  try {
    return await change()
  }
  catch (error) {
    const concurrent = await ownershipGivenEarlier(db, creation)
    if (concurrent) return concurrent
    throw error
  }
}

async function ownershipGivenEarlier(db: Db, creation: CreationKey): Promise<AddedOwner | undefined> {
  const found = await findCreation(db, creation)
  if (!found) return undefined
  const { ownerId, toId, newAccount } = found.metadata
  return { tenant: await getTenant(db, found.id), temporaryPassword: null, passwordLost: newAccount === true, ownerId: String(ownerId ?? toId) }
}

/**
 * Adds an owner: an existing account (it keeps its password, its branch roles and its other cafes)
 * or a new account with a temporary password, returned once. For a cafe whose owners are all banned
 * or unreachable (the plan's "No active owner"). Once per `key` (`giveOwnershipOnce`).
 */
export async function addOwner(db: Db, actor: PlatformActor, tenantId: string, input: AddOwnerInput, key: string, now = new Date()): Promise<AddedOwner> {
  const creation = { actorId: actor.userId, action: 'tenant.owner.add', mark: await creationMark(key, { tenantId, ...input }) }
  return giveOwnershipOnce(db, creation, () => addOwnerNow(db, actor, tenantId, input, creation, now))
}

async function addOwnerNow(db: Db, actor: PlatformActor, tenantId: string, input: AddOwnerInput, creation: CreationKey, now: Date): Promise<AddedOwner> {
  await loadForChange(db, tenantId, input.version)
  const plan = await planAddition(db, actor, tenantId, input.owner, now)
  await runOwnershipBatch(db, tenantId, input.version, [
    ...ownershipVersion(db, tenantId, input.version),
    ...plan.statements,
    audit(db, actor, tenantId, creation.action, { ownerId: plan.userId, newAccount: plan.temporaryPassword !== null, ...(plan.temporaryPassword === null ? {} : { startsUnconfirmed: true }), reason: input.reason, creation: creation.mark }),
    requireFirstCreation(db, creation),
  ], { owner: input.owner })
  return { tenant: await getTenant(db, tenantId), temporaryPassword: plan.temporaryPassword, passwordLost: false, ownerId: plan.userId }
}

/** An owner of this cafe other than the caller; another cafe's owner is 404 here. */
async function loadOwner(db: Db, actor: PlatformActor, tenantId: string, userId: string) {
  if (userId === actor.userId) throw ownOwnership()
  const facts = await ownershipFacts(db, tenantId, userId)
  if (facts?.role !== 'owner') throw ownerNotFound()
  return facts
}

/**
 * Removes an owner: they keep staff access only if they work at one of the cafe's branches, and
 * every session of theirs ends. Refused when no other owner could sign in (409 `LAST_OWNER`):
 * transfer the ownership instead.
 */
export async function removeOwner(db: Db, actor: PlatformActor, tenantId: string, userId: string, input: RemoveOwnerInput, now = new Date()): Promise<OwnerChange> {
  await loadForChange(db, tenantId, input.version)
  const facts = await loadOwner(db, actor, tenantId, userId)
  if (!await otherOwnerCanSignIn(db, tenantId, userId)) throw lastOwner()
  const removal = await planOwnerRemoval(db, actor, tenantId, facts, now)
  await runOwnershipBatch(db, tenantId, input.version, [
    ...ownershipVersion(db, tenantId, input.version),
    ...removal.statements,
    requireAnOwner(db, tenantId),
    audit(db, actor, tenantId, 'tenant.owner.remove', { ownerId: userId, staysStaff: removal.staysStaff, reason: input.reason }),
  ], { removing: userId })
  return { tenant: await getTenant(db, tenantId), temporaryPassword: null }
}

/**
 * Transfers an owner's ownership: the new owner is added and this one removed in one batch, so the
 * cafe is never without both. Works when the old owner is banned (the usual case: "owner
 * unreachable"). The old owner keeps staff access only if they work at a branch. Once per `key`
 * (`giveOwnershipOnce`).
 */
export async function transferOwner(db: Db, actor: PlatformActor, tenantId: string, fromUserId: string, input: TransferOwnerInput, key: string, now = new Date()): Promise<AddedOwner> {
  const creation = { actorId: actor.userId, action: 'tenant.owner.transfer', mark: await creationMark(key, { tenantId, fromUserId, ...input }) }
  return giveOwnershipOnce(db, creation, () => transferOwnerNow(db, actor, tenantId, fromUserId, input, creation, now))
}

async function transferOwnerNow(db: Db, actor: PlatformActor, tenantId: string, fromUserId: string, input: TransferOwnerInput, creation: CreationKey, now: Date): Promise<AddedOwner> {
  await loadForChange(db, tenantId, input.version)
  const from = await loadOwner(db, actor, tenantId, fromUserId)
  const plan = await planAddition(db, actor, tenantId, input.owner, now)
  const removal = await planOwnerRemoval(db, actor, tenantId, from, now)
  await runOwnershipBatch(db, tenantId, input.version, [
    ...ownershipVersion(db, tenantId, input.version),
    ...plan.statements,
    ...removal.statements,
    requireAnOwner(db, tenantId),
    audit(db, actor, tenantId, creation.action, { fromId: fromUserId, toId: plan.userId, newAccount: plan.temporaryPassword !== null, ...(plan.temporaryPassword === null ? {} : { startsUnconfirmed: true }), staysStaff: removal.staysStaff, reason: input.reason, creation: creation.mark }),
    requireFirstCreation(db, creation),
  ], { owner: input.owner, removing: fromUserId })
  return { tenant: await getTenant(db, tenantId), temporaryPassword: plan.temporaryPassword, passwordLost: false, ownerId: plan.userId }
}

// --- Internal notes (step P2, D189) ---

const NOTE_FIELDS = ['contactName', 'contactPhone', 'notes'] as const

/**
 * Replaces the platform team's notes about a cafe, at the notes' version read (0 before the first
 * save). The audit row names the fields changed, never their values (a phone is personal data).
 */
export async function updateTenantNotes(db: Db, actor: PlatformActor, tenantId: string, input: UpdateTenantNotesInput, now = new Date()): Promise<TenantDetail> {
  if (!await repo.findTenant(db, tenantId)) throw tenantNotFound()
  const current = notesOf(await repo.findNotes(db, tenantId))
  if (current.version !== input.version) throw notesChanged()
  const values = { contactName: input.contactName, contactPhone: input.contactPhone, notes: input.notes, updatedBy: actor.userId, now }
  const fields = NOTE_FIELDS.filter(field => current[field] !== input[field])
  const statements: Statement[] = input.version === 0
    ? [repo.insertNotesStatement(db, tenantId, values)]
    : [repo.updateNotesStatement(db, tenantId, input.version, values), requireOneChange(db)]
  statements.push(audit(db, actor, tenantId, 'tenant.notes.update', { fields }))
  try {
    await db.batch(statements as [Statement, ...Statement[]])
  }
  catch (error) {
    // Someone saved them first: the first save's key, or a later one's version.
    if (isUniqueViolation(error) || isStaleWrite(error)) throw notesChanged()
    throw error
  }
  return getTenant(db, tenantId)
}

/**
 * The cafe's own plan page (D328): what the console shows of its plan, counted the same way, for its
 * owners. The platform's note about the plan isn't read here.
 */
export async function getCafePlan(db: Db, tenantId: string, now = new Date()): Promise<CafePlanOverview> {
  const ids = [tenantId]
  const [plan, added, paidOrders] = await Promise.all([
    planOf(db, tenantId, now),
    addedToCafe(db, tenantId),
    paidOrderCounts(db, ids, planMonthStart(now)),
  ])
  const { features: _features, version: _version, ...shown } = plan
  return {
    ...shown,
    usage: {
      branches: added.branches.length,
      // One owner isn't counted, as in the limit itself.
      staff: Math.max(0, added.owners + added.staff.length - 1),
      paidOrdersThisMonth: paidOrders.get(tenantId) ?? 0,
    },
    locked: planLocks(plan, added, now),
  }
}

/** The cafe's branches and people, in the order its plan's limits count them. */
async function addedToCafe(db: Db, tenantId: string) {
  const [branches, people] = await Promise.all([branchesInAddedOrder(db, tenantId), staffInAddedOrder(db, tenantId)])
  return { branches, ...people }
}

/** What a plan locks of them, by name. */
function planLocks(values: PlanValues, added: Awaited<ReturnType<typeof addedToCafe>>, now: Date): PlanLocks {
  const locked = locksWith(values, { branches: added.branches.map(branch => branch.id), owners: added.owners, staff: added.staff.map(person => person.id) }, now)
  return { branches: added.branches.filter(branch => locked.branches.has(branch.id)), staff: added.staff.filter(person => locked.staff.has(person.id)) }
}

/** What saving this plan now would lock, for the console to show first (D328). Saves nothing. */
export async function previewTenantPlan(db: Db, tenantId: string, values: PlanValues, now = new Date()): Promise<PlanLocks> {
  if (!await repo.findTenant(db, tenantId)) throw tenantNotFound()
  return planLocks(values, await addedToCafe(db, tenantId), now)
}

/**
 * Changes a cafe's plan, at the plan's own version (D328). It applies at once: with a smaller one paid
 * features stop, and the branches and staff over its limits are locked. Nothing of theirs is changed.
 */
export async function updateTenantPlan(db: Db, actor: PlatformActor, tenantId: string, input: UpdateTenantPlanInput, now = new Date()): Promise<TenantDetail> {
  if (!await repo.findTenant(db, tenantId)) throw tenantNotFound()
  await changePlan(db, actor, tenantId, input, now)
  return getTenant(db, tenantId, now)
}

/**
 * For a page at an address a cafe no longer uses (D142): the cafe's current address, to redirect
 * to; `undefined` when no cafe ever had it.
 */
export async function currentSlugFor(db: Db, formerSlug: string): Promise<string | undefined> {
  const tenantId = await repo.findSlugOwner(db, formerSlug)
  if (!tenantId) return undefined
  const row = await repo.findTenant(db, tenantId)
  return row && row.slug !== formerSlug ? row.slug : undefined
}

/** A cafe for dev accounts and tests (D209): the one at this address, or a new one. Never "the oldest" (D221). */
export async function seedTenant(db: Db, input: { name: string, slug: string }): Promise<{ id: string, name: string, slug: string, created: boolean }> {
  const existing = await repo.findTenantBySlug(db, input.slug)
  if (existing) return { id: existing.id, name: existing.name, slug: existing.slug, created: false }
  const tenant = { id: newId(), name: input.name, slug: input.slug, now: new Date() }
  await db.batch([
    repo.insertTenantStatement(db, tenant),
    repo.insertSlugStatement(db, { slug: tenant.slug, tenantId: tenant.id, now: tenant.now }),
    newCafePlanStatement(db, tenant.id, tenant.now),
  ])
  return { id: tenant.id, name: tenant.name, slug: tenant.slug, created: true }
}

// --- The cafe's profile (step T2b, D143): its name and logo ---

async function profileOf(db: Db, row: TenantRow): Promise<CafeSettings> {
  const urls = row.logoAssetId ? await assetUrls(db, row.id, [row.logoAssetId]) : new Map<string, string>()
  return {
    slug: row.slug,
    name: row.name,
    logoUrl: (row.logoAssetId && urls.get(row.logoAssetId)) || null,
    logoAssetId: row.logoAssetId ?? null,
    status: statusOf(row),
    version: versionOf(row),
  }
}

/**
 * A cafe's name and logo for its pages, by its address (`GET /api/cafes/{slug}`). Public: anyone
 * may see a cafe's name. A paused cafe answers too (its pages say it's paused, by name); an
 * unknown address is 404.
 */
export async function getCafeProfile(db: Db, slug: string): Promise<CafeProfile> {
  const row = await repo.findTenantBySlug(db, slug)
  if (!row) throw tenantNotFound()
  const { logoAssetId: _, version: __, ...profile } = await profileOf(db, row)
  return profile
}

/**
 * The cafes the signed-in account works in, by name, with the workspaces it may open in each
 * (`GET /api/me/cafes`, T2c, D144): for Your cafes and the cafe switcher. Only links: each
 * workspace checks access on its own routes. A paused cafe is listed with its status.
 */
export async function listAccountCafes(db: Db, user: SessionUser | null | undefined): Promise<AccountCafe[]> {
  const entries = await accountWorkspaces(db, user)
  const rows = await repo.findTenants(db, entries.map(entry => entry.tenantId))
  const workspacesOf = new Map(entries.map(entry => [entry.tenantId, entry.workspaces]))
  const cafes = await Promise.all(rows.map(async (row) => {
    const workspaces = workspacesOf.get(row.id)!
    const { logoAssetId: _, version: __, ...profile } = await profileOf(db, row)
    return { ...profile, workspaces }
  }))
  return cafes.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.slug.localeCompare(b.slug))
}

/** The owner's settings page (`GET /api/c/<slug>/admin/cafe`). */
export async function getCafeSettings(db: Db, tenantId: string): Promise<CafeSettings> {
  const row = await repo.findTenant(db, tenantId)
  if (!row) throw tenantNotFound()
  return profileOf(db, row)
}

/**
 * The owner changes the cafe's name and logo. The logo is an upload of this cafe's (attached
 * here, the old one released), in the same batch as the change and its audit row. The address is
 * the platform team's to change (`changeTenantSlug`).
 */
export async function updateCafeSettings(db: Db, actor: Actor, input: UpdateCafeInput): Promise<CafeSettings> {
  const { tenantId } = actor
  const row = await loadForChange(db, tenantId, input.version)
  const logoChanged = (row.logoAssetId ?? null) !== input.logoAssetId
  const logoStatements = logoChanged
    ? [
        ...(row.logoAssetId ? [releaseStatement(db, tenantId, row.logoAssetId)] : []),
        ...(input.logoAssetId ? await attachStatements(db, tenantId, input.logoAssetId, 'logoAssetId') : []),
      ]
    : []
  try {
    await db.batch([
      repo.updateTenantStatement(db, tenantId, input.version, { name: input.name, logoAssetId: input.logoAssetId }),
      requireOneChange(db),
      ...logoStatements,
      auditStatement(db, { userId: actor.userId, tenantId, requestId: actor.requestId }, {
        action: 'tenant.profile.update',
        targetType: 'tenant',
        targetId: tenantId,
        metadata: { name: input.name, logoChanged },
      }),
    ])
  }
  catch (error) {
    if (!isStaleWrite(error)) throw error
    // Either someone changed the cafe, or the upload was cleaned up or used meanwhile.
    const current = await repo.findTenant(db, tenantId)
    if (versionOf(current ?? row) !== input.version) throw tenantChanged()
    throw mediaNotAvailable('logoAssetId')
  }
  return getCafeSettings(db, tenantId)
}
