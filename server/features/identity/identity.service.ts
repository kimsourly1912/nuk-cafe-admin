import type { Workspace } from '#shared/contracts/account'
import type { AdminSession, CounterSession } from '#shared/contracts/identity'
import type { PlatformSession } from '#shared/contracts/tenants'
import type { Db } from '#server/utils/batch'
import { branchesInAddedOrder, branchLocked, listBranchOptions } from '#server/features/branches'
import { locksOf } from '#server/features/plans'
import { findActiveTenant, findTenant, findTenantBySlug, listActiveTenantPage } from '#server/features/tenants'
import { branchNotFound, forbidden, notAdmin, notPlatformAdmin, notStaff, passwordChangeRequired, staffLocked, tenantNotFound, tenantSuspended, twoFactorRequired, unauthenticated } from './identity.errors'
import { branchRoles, branchStatements, platformRoles, tenantRoles, tenantStatements } from './identity.permissions'
import type { BranchPermission, BranchRole, PlatformPermission, PlatformRole, TenantPermission, TenantRole } from './identity.permissions'
import * as repo from './identity.repository'
import type { Actor, BranchActor, SessionUser } from './identity.types'

/**
 * Access decisions (docs/server/security.md → Roles and permissions, D134). The helpers in
 * `server/utils/access.ts` read the session and the request's tenant and call these; everything
 * here is plain data in, actor out (or an error thrown), so it's tested without Nitro.
 */

function platformRolesOf(user: SessionUser): PlatformRole[] {
  const roles = (user.role ?? '').split(',').map(r => r.trim()).filter((r): r is PlatformRole => r in platformRoles)
  return roles.length > 0 ? roles : ['customer']
}

const tenantRoleOf = (role: string | undefined): TenantRole | undefined =>
  role && role in tenantRoles ? role as TenantRole : undefined

/**
 * The tenant a request's path names (`/api/c/<slug>/…`, D140). The only way a request gets a
 * tenant: nothing falls back to a default or the oldest cafe (D221). Unknown: 404 (nothing says whether
 * a cafe ever had that address); suspended: 403 `TENANT_SUSPENDED`, or with `allowPaused` the cafe
 * marked `paused` (only for what finishes its existing orders, D323).
 */
export async function tenantBySlug(db: Db, slug: string, options: { allowPaused?: boolean } = {}): Promise<{ id: string, slug: string, name: string, paused?: true }> {
  const tenant = await findTenantBySlug(db, slug)
  if (options.allowPaused && tenant?.status === 'suspended') return { id: tenant.id, slug: tenant.slug, name: tenant.name, paused: true }
  return activeRequestTenant(tenant)
}

function activeRequestTenant(tenant: Awaited<ReturnType<typeof findTenant>>): { id: string, slug: string, name: string } {
  if (!tenant) throw tenantNotFound()
  if ((tenant.status ?? 'active') !== 'active') throw tenantSuspended()
  return { id: tenant.id, slug: tenant.slug, name: tenant.name }
}

/**
 * One cafe by id while it is active; `undefined` when it's missing or suspended. Reads that cafe
 * only, never every cafe (audit N6). Grants no permission to its data.
 */
export async function activeTenantById(db: Db, id: string): Promise<{ id: string, slug: string, name: string } | undefined> {
  return findActiveTenant(db, id)
}

export const requireActiveCafeOwner = repo.requireActiveCafeOwner

/**
 * Any signed-in account that may use the app: not banned, and not holding a temporary password
 * (Better Auth doesn't enforce `mustChangePassword`; we do, on every surface but /api/auth).
 */
export function signedIn(user: SessionUser | null | undefined): SessionUser {
  if (!user || user.banned) throw unauthenticated()
  if (user.mustChangePassword) throw passwordChangeRequired()
  return user
}

/**
 * Any signed-in account, acting in the tenant (its role there, or `customer`). A guest (D156) is a
 * customer whatever the tenant: never a member, so never more.
 */
export async function authorizeSignedIn(db: Db, user: SessionUser | null | undefined, tenantId: string): Promise<Actor> {
  const { id, isAnonymous } = signedIn(user)
  if (isAnonymous) return { userId: id, tenantId, role: 'customer', guest: true }
  return { userId: id, tenantId, role: tenantRoleOf(await repo.findTenantRole(db, tenantId, id)) ?? 'customer' }
}

/**
 * Shop writes (placing and cancelling one's own orders): any signed-in customer, a guest included.
 * A verified email is no longer asked for (D156, replacing D45's rule): customers pay at the counter
 * before anything is made, so an order proves nothing an email would.
 */
export async function authorizeCustomer(db: Db, user: SessionUser | null | undefined, tenantId: string): Promise<Actor> {
  return authorizeSignedIn(db, user, tenantId)
}

/** Explain a failed checkout guard with the same access refusal as the request's entry point. */
export async function requireCheckoutEligibility(db: Db, actor: Actor): Promise<void> {
  activeRequestTenant(await findTenant(db, actor.tenantId))
  const buyer = await repo.checkoutBuyer(db, actor.userId)
  if (buyer?.anonymizedAt) throw unauthenticated()
  signedIn(buyer)
}

/** The admin surface: the user's role in the tenant must grant every requested action. */
export async function authorizeTenant(db: Db, user: SessionUser | null | undefined, tenantId: string, permissions: TenantPermission): Promise<Actor> {
  const actor = await authorizeSignedIn(db, user, tenantId)
  // `support` comes only from a support visit (P5, D193), never from a membership.
  if (actor.role === 'customer' || actor.role === 'support' || !tenantRoles[actor.role].authorize(permissions).success) throw forbidden()
  return actor
}

/**
 * The platform surface (T2): a super admin whose platform role grants the actions, signed in with
 * two-step sign-in set up (P1b, D188): a stolen password alone doesn't open the console. The
 * temporary-password check comes first, so the console asks for a new password, then for 2FA.
 */
export function authorizePlatform(user: SessionUser | null | undefined, permissions: PlatformPermission): { userId: string } {
  const { id } = signedIn(user)
  if (!platformRolesOf(user!).some(role => platformRoles[role].authorize(permissions).success)) throw forbidden()
  if (!user!.twoFactorEnabled) throw twoFactorRequired()
  return { userId: id }
}

/**
 * The counter surface: the caller must work at **this** branch of the tenant with a role that
 * grants every requested action, or be an owner of the tenant (who holds every branch permission).
 * An unknown or archived branch, another tenant's, or one the caller doesn't work at, is 404: the
 * caller learns nothing about branches they can't use. Staff without the permission get 403.
 *
 * After the role, the cafe's plan (D328): a person over its staff limit is 403 `STAFF_LOCKED` at every
 * branch, and a branch over its limit 403 `BRANCH_LOCKED`, for an owner too, unless the route only
 * finishes orders it already has (`finishesOrders`: the list of a paused cafe, D323).
 */
export async function authorizeBranch(db: Db, user: SessionUser | null | undefined, tenantId: string, branchId: string, permissions: BranchPermission, options: { finishesOrders?: boolean, now?: Date } = {}): Promise<BranchActor> {
  const actor = await authorizeSignedIn(db, user, tenantId)
  const access = await repo.findBranchAccess(db, tenantId, branchId, actor.userId)
  if (!access || access.status !== 'active') throw branchNotFound()

  const branchRole = access.staffRole && access.staffRole in branchRoles ? access.staffRole as BranchRole : undefined
  if (actor.role !== 'owner') {
    if (!branchRole) throw branchNotFound()
    if (!branchRoles[branchRole].authorize(permissions).success) throw forbidden()
  }
  // `access.staff` is empty for an owner: they never lock.
  const locked = await locksOf(db, tenantId, access, options.now)
  if (locked.staff.has(actor.userId)) throw staffLocked()
  const isLocked = locked.branches.has(branchId)
  if (isLocked && !options.finishesOrders) throw branchLocked()
  return { ...actor, branchId, ...(branchRole && { branchRole }), ...(isLocked && { branchLocked: true }) }
}

/** The cafe's people over its plan's staff limit now (D328); never an owner. */
export async function lockedStaffIds(db: Db, tenantId: string, now = new Date()): Promise<ReadonlySet<string>> {
  const { owners, staff } = await repo.staffInAddedOrder(db, tenantId)
  return (await locksOf(db, tenantId, { owners, staff: staff.map(person => person.id) }, now)).staff
}

/** The cafe's people in the order the plan's limit counts them. */
export const staffInAddedOrder = repo.staffInAddedOrder

/** Every `resource:action` the role grants, from the statements (for the app to hide what's not allowed). */
function grantedPermissions(role: TenantRole): string[] {
  return Object.entries(tenantStatements).flatMap(([resource, actions]) =>
    (actions as readonly string[])
      .filter(action => tenantRoles[role].authorize({ [resource]: [action] } as TenantPermission).success)
      .map(action => `${resource}:${action}`))
}

/**
 * Every `resource:action` a branch role grants at a branch, for the counter to show only what opens
 * there (D240). A tenant's owner holds them all, whatever role they also have at the branch, as
 * `authorizeBranch` decides.
 */
function grantedBranchPermissions(role: BranchRole | 'owner'): string[] {
  return Object.entries(branchStatements).flatMap(([resource, actions]) =>
    (actions as readonly string[])
      .filter(action => role === 'owner' || branchRoles[role].authorize({ [resource]: [action] } as BranchPermission).success)
      .map(action => `${resource}:${action}`))
}

/**
 * The admin app's session check (`GET /api/admin/me`): an owner of the tenant, **including one still
 * on a temporary password** (the app then shows the change-password page; every other admin route
 * refuses). Not signed in or banned: 401. Signed in, not an owner: 403 `NOT_ADMIN`.
 */
export async function adminSession(db: Db, user: SessionUser | null | undefined, tenantId: string): Promise<Omit<AdminSession, 'plan'>> {
  if (!user || user.banned) throw unauthenticated()
  if (tenantRoleOf(await repo.findTenantRole(db, tenantId, user.id)) !== 'owner') throw notAdmin()
  return {
    userId: user.id,
    email: user.email ?? '',
    name: user.name ?? '',
    role: 'admin',
    permissions: grantedPermissions('owner'),
    mustChangePassword: Boolean(user.mustChangePassword),
    twoFactorEnabled: Boolean(user.twoFactorEnabled),
    supportAllowedUntil: null,
  }
}

/**
 * The counter app's session check (`GET /api/counter/me`, D102): the tenant's branches this account
 * works at, with its role there; an owner works at every active branch. Answers on a temporary
 * password too (the app asks for a new one; every other counter route refuses). Not signed in or
 * banned: 401. No branch and not an owner: 403 `NOT_STAFF`. Over the plan's staff limit: 403
 * `STAFF_LOCKED` (D328), whatever the branch. A branch over its limit is marked `locked`.
 */
export async function counterSession(db: Db, user: SessionUser | null | undefined, tenantId: string, now = new Date()): Promise<Omit<CounterSession, 'plan'>> {
  if (!user || user.banned) throw unauthenticated()
  const owner = tenantRoleOf(await repo.findTenantRole(db, tenantId, user.id)) === 'owner'
  const staff = await repo.listStaffBranches(db, tenantId, user.id)
  const roleOf = new Map(staff.filter(m => m.role in branchRoles).map(m => [m.id, m.role as BranchRole]))
  if (!staff.some(m => roleOf.has(m.id)) && !owner) throw notStaff()
  const [added, people] = await Promise.all([branchesInAddedOrder(db, tenantId), repo.staffUpTo(db, tenantId, user.id)])
  const locked = await locksOf(db, tenantId, { ...people, branches: added.map(branch => branch.id) }, now)
  if (locked.staff.has(user.id)) throw staffLocked()
  const branches = owner
    ? (await listBranchOptions(db, tenantId)).map(branch => ({ ...branch, role: roleOf.get(branch.id) ?? 'admin' as const, permissions: grantedBranchPermissions('owner') }))
    : staff.filter(m => roleOf.has(m.id)).map(m => ({ id: m.id, name: m.name, role: roleOf.get(m.id)!, permissions: grantedBranchPermissions(roleOf.get(m.id)!) }))
  return {
    userId: user.id,
    email: user.email ?? '',
    name: user.name ?? '',
    mustChangePassword: Boolean(user.mustChangePassword),
    twoFactorEnabled: Boolean(user.twoFactorEnabled),
    branches: branches.map(branch => ({ ...branch, locked: locked.branches.has(branch.id) })),
  }
}

/**
 * The staff workspaces an account may open in the tenant, for the customer site's account menu
 * (`GET /api/shop/me`): the admin app for an owner (D52), the counter for whoever `counterSession`
 * accepts. Only links: each workspace checks access on its own routes.
 */
export async function workspacesOf(db: Db, user: SessionUser, tenantId: string): Promise<Workspace[]> {
  if (tenantRoleOf(await repo.findTenantRole(db, tenantId, user.id)) === 'owner') return ['admin', 'counter']
  const staff = await repo.listStaffBranches(db, tenantId, user.id)
  return staff.some(m => m.role in branchRoles) ? ['counter'] : []
}

/**
 * Every tenant an account works in, with the workspaces it may open there (`GET /api/me/cafes`,
 * T2c, D144): the admin app and the counter where it's an owner, the counter where it works at an
 * active branch (the same rules as `workspacesOf`, for all tenants at once). Signed in is enough,
 * **a temporary password included** (like `platformSession`): it only lists links, and each
 * workspace asks for a new password itself. Not signed in or banned: 401.
 */
export async function accountWorkspaces(db: Db, user: SessionUser | null | undefined): Promise<{ tenantId: string, workspaces: Workspace[] }[]> {
  if (!user || user.banned) throw unauthenticated()
  const { memberships, staff } = await repo.workspaceRoles(db, user.id)
  const owned = new Set(memberships.filter(m => tenantRoleOf(m.role) === 'owner').map(m => m.tenantId))
  const counter = new Set([...owned, ...staff.filter(s => s.role in branchRoles).map(s => s.tenantId)])
  return [...counter].map(tenantId => ({ tenantId, workspaces: owned.has(tenantId) ? ['admin', 'counter'] : ['counter'] }))
}

/**
 * The platform console's session check (`GET /api/platform/me`, D142): a super admin, **including
 * one still on a temporary password or without two-step sign-in** (the console then asks for a new
 * password, then for 2FA; every other platform route refuses). Not signed in or banned: 401. Signed in, not a super admin: 403 `NOT_PLATFORM_ADMIN`.
 */
export function platformSession(user: SessionUser | null | undefined): PlatformSession {
  if (!user || user.banned) throw unauthenticated()
  if (!platformRolesOf(user).includes('superadmin')) throw notPlatformAdmin()
  return { userId: user.id, email: user.email ?? '', name: user.name ?? '', mustChangePassword: Boolean(user.mustChangePassword), twoFactorEnabled: Boolean(user.twoFactorEnabled) }
}

/**
 * The statement naming a guest for the counter (D156), for the order's own batch: the name and the
 * order are stored together or not at all. Does nothing for an account.
 */
export function guestNameStatement(db: Db, userId: string, name: string, now: Date) {
  return repo.updateGuestNameStatement(db, userId, name, now)
}

/** Platform job enumeration and lookup; these grant no permission to cafe data. */
export const activeTenantPage = listActiveTenantPage
export async function tenantById(db: Db, id: string): Promise<{ id: string, slug: string, name: string } | undefined> {
  const row = await findTenant(db, id)
  return row && { id: row.id, slug: row.slug, name: row.name }
}
