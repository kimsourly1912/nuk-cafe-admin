import { isError } from 'h3'
import type { H3Event } from 'h3'
import { authorizeBranch, authorizeCustomer, authorizePlatform, authorizeSignedIn, authorizeTenant, guestCookie, readGuestProof, requireRecentConfirmation, requireWorkspaceSession, tenantBySlug } from '#server/features/identity'
import type { Actor, BranchActor, BranchPermission, GuestProof, PlatformPermission, SessionStamp, SessionUser, TenantPermission } from '#server/features/identity'
import { currentSlugFor } from '#server/features/tenants'
import { CAFE_PAUSED_HEADER } from '#shared/contracts/paused-cafe'
import type { PlatformActor } from '#server/features/tenants'
import { supportActor } from '#server/features/support'
import type { SupportRequest } from '#server/features/support'
import { useDb } from './db'
import { enforceAccountRateLimit } from './rate-limit'

/**
 * Access checks for routes (docs/server/security.md → Checking, D134). Every route under
 * `/api/admin`, `/api/counter` and `/api/shop` calls exactly one of these first; each returns the
 * actor the service receives, with the tenant it acts in. The session gate in `nuxt.config.ts`
 * `routeRules` is only a second line: it can't see permissions, tenants, branches or
 * `mustChangePassword`.
 */

const requestIdOf = (event: H3Event) => event.context.requestId as string | undefined

/**
 * The session as it is, any age, with the account's request counted (D325). For the account's own
 * routes (`/api/me/**`), which belong to no cafe; the helpers below use it for a cafe's customers.
 */
export async function accountSession(event: H3Event): Promise<{ user: SessionUser | null, stamp: SessionStamp | undefined }> {
  const session = await getUserSession(event)
  const user = (session?.user as SessionUser | undefined) ?? null
  if (user) await enforceAccountRateLimit(event, user.id)
  return { user, stamp: session?.session as SessionStamp | undefined }
}

/** `paused`: the platform paused the cafe, and this route is one that still works (D323). */
export interface RequestTenant { id: string, slug: string, name: string, paused?: true }

/**
 * The tenant this request acts in (D134, D140): the one its path names (`/api/c/<slug>/…`),
 * resolved once per request; unknown 404, suspended 403 `TENANT_SUSPENDED` unless the route is one
 * that finishes existing orders (`shared/contracts/paused-cafe.ts`, D323). The path only names
 * it: whether the caller may act there is the helpers' check below. Public routes call it
 * directly; the helpers below call it for the others. A route outside `/api/c/<slug>/` has no
 * tenant: 404.
 *
 * An address the cafe had before (D142) is refused like an unknown one, before anything is read or
 * written; `movedTo` lets the error handler forward the request to the current address (D319).
 */
export async function requireTenant(event: H3Event): Promise<RequestTenant> {
  const known = event.context.tenant as RequestTenant | undefined
  if (known) return known
  const slug = getRouterParam(event, 'slug') ?? ''
  try {
    const tenant = await tenantBySlug(useDb(), slug, { allowPaused: event.context.worksWhilePaused === true })
    event.context.tenant = tenant
    // How an open page learns of the pause from a route that keeps answering (`useCafePause`).
    if (tenant.paused) setResponseHeader(event, CAFE_PAUSED_HEADER, '1')
    return tenant
  }
  catch (error) {
    if (isError(error) && error.statusCode === 404) event.context.movedTo = await currentSlugFor(useDb(), slug)
    throw error
  }
}

/** Any signed-in account (e.g. reading one's own profile). */
export async function requireSignedIn(event: H3Event): Promise<Actor> {
  const tenant = await requireTenant(event)
  return { ...await authorizeSignedIn(useDb(), (await accountSession(event)).user, tenant.id), requestId: requestIdOf(event) }
}

/** `/api/shop` writes: a signed-in customer or guest (D156). */
export async function requireCustomer(event: H3Event): Promise<Actor> {
  const tenant = await requireTenant(event)
  return { ...await authorizeCustomer(useDb(), (await accountSession(event)).user, tenant.id), requestId: requestIdOf(event) }
}

/** The session's id too: a support visit is bound to the session that opened it (D193). */
async function sessionOf(event: H3Event): Promise<{ user: SessionUser | null, sessionId: string | undefined }> {
  const session = await getUserSession(event)
  return { user: (session?.user as SessionUser | undefined) ?? null, sessionId: (session?.session as { id?: string } | undefined)?.id }
}

/**
 * The session of a workspace request (a cafe's admin and counter, the platform console, and their
 * `/me` checks): at most a day from sign-in (D243), 30 days for an owner who chose Keep me signed in
 * (D286); older, it's deleted and the request is 401 `SESSION_EXPIRED`. Customer routes keep Better
 * Auth's 90 days.
 */
export async function workspaceSession(event: H3Event): Promise<{ user: SessionUser | null, sessionId: string | undefined, stamp: SessionStamp | undefined }> {
  const session = await getUserSession(event)
  const user = (session?.user as SessionUser | undefined) ?? null
  const stamp = session?.session as SessionStamp | undefined
  await requireWorkspaceSession(useDb(), user, stamp)
  if (user) await enforceAccountRateLimit(event, user.id)
  return { user, sessionId: stamp?.id, stamp }
}

const isForbidden = (error: unknown) => (error as { statusCode?: number, data?: { code?: string } }).statusCode === 403 && (error as { data?: { code?: string } }).data?.code === 'FORBIDDEN'

/** What a support visit needs to know about this request: who, which session, and what it does where. */
export async function supportRequestOf(event: H3Event, tenantId: string): Promise<SupportRequest> {
  return { ...await sessionOf(event), tenantId, method: event.method, path: getRequestURL(event).pathname, requestId: requestIdOf(event) }
}

/**
 * `/api/admin`: the user's role in the tenant must grant the actions, e.g. `{ menu: ['write'] }`.
 * Refused, a super admin on a support visit the cafe's owner allowed may still read (P5, D193):
 * GET only, the support permissions only, every request audited.
 */
export async function requirePermission(event: H3Event, permissions: TenantPermission): Promise<Actor> {
  const tenant = await requireTenant(event)
  const { user } = await workspaceSession(event)
  try {
    return { ...await authorizeTenant(useDb(), user, tenant.id, permissions), requestId: requestIdOf(event) }
  }
  catch (error) {
    // No support visit reads a paused cafe (D319).
    if (!isForbidden(error) || tenant.paused) throw error
    const support = await supportActor(useDb(), await supportRequestOf(event, tenant.id), permissions)
    if (!support) throw error
    return support
  }
}

/**
 * `/api/counter/{branchId}`: works at that branch of the tenant with a role that grants the
 * actions (or owns the tenant). Pass the branch id from the path (`readIdParam(event, 'branchId',
 * 'The branch')`), never from the body. Unknown, archived, other tenants' and other people's
 * branches are 404. A person or a branch over the cafe's plan is refused after the role (D328); a locked
 * branch still answers the routes that finish existing orders, the ones of a paused cafe (D323).
 */
export async function requireBranchPermission(event: H3Event, branchId: string, permissions: BranchPermission): Promise<BranchActor> {
  const tenant = await requireTenant(event)
  const { user } = await workspaceSession(event)
  return { ...await authorizeBranch(useDb(), user, tenant.id, branchId, permissions, { finishesOrders: event.context.worksWhilePaused === true }), requestId: requestIdOf(event) }
}

/**
 * `/api/platform`: a super admin whose platform role grants the actions, e.g. `{ tenant: ['create'] }`
 * (the platform console, D142). No tenant: the console acts on cafes by id, and never reads a
 * cafe's menu, orders or customers.
 */
export async function requirePlatformPermission(event: H3Event, permissions: PlatformPermission): Promise<PlatformActor> {
  const { user } = await workspaceSession(event)
  return { ...authorizePlatform(user, permissions), requestId: requestIdOf(event) }
}

/**
 * Dangerous changes (D246): payment receiving settings, giving admin access, a cafe's owners. Called
 * **after** the route's permission check (someone without the permission is refused as before):
 * this session must have confirmed its password in the last 15 minutes, or 403
 * `CONFIRMATION_REQUIRED`. The app then asks for the password (`POST /api/me/confirm`) and repeats the
 * same request.
 */
export async function requireConfirmation(event: H3Event): Promise<void> {
  const { user, sessionId } = await workspaceSession(event)
  await requireRecentConfirmation(useDb(), user, sessionId)
}

/** The guest session this browser held before signing in on the customer site (D317), if it's still live. */
export async function guestProofOf(event: H3Event): Promise<GuestProof | null> {
  const auth = serverAuth(event)
  return readGuestProof(auth, getCookie(event, (await guestCookie(auth)).name))
}

/** The question about that guest's orders is answered: the browser keeps nothing of it. */
export async function forgetGuestProof(event: H3Event): Promise<void> {
  const { name, attributes } = await guestCookie(serverAuth(event))
  if (getCookie(event, name) !== undefined) deleteCookie(event, name, { path: attributes.path, secure: attributes.secure, httpOnly: attributes.httpOnly })
}
