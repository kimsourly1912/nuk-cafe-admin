import type { Workspace } from '#shared/contracts/account'
import type { AccountCafe } from '#shared/contracts/cafe'
import { apiFetch } from './api'
import type { ApiFetchOptions } from './api-fetch'
import { ApiError } from './api-error'
import { tenantUrl } from './tenant-path'

/**
 * The cafes one account works in (T2c, D144). Your cafes and the switcher read them through the
 * cafe feature's `useAccountCafes()`; the admin and counter sign-ins ask once, when the account
 * isn't let in here, what it may open instead (D239).
 */

/** Your cafes: signed out, the page sends the person to sign in first. */
export const CAFES_PATH = '/cafes'

/** The applicant's cafe request form, also the return address for sign-in and verification. */
export const REQUEST_CAFE_PATH = '/cafes/request'

/** The site's root: the platform's home page, never a cafe's (D221). */
export const SITE_HOME_PATH = '/'

/** `GET /api/me/cafes`: the signed-in account's cafes, by name. Throws `ApiError` (401 signed out). */
export function fetchAccountCafes(request?: ApiFetchOptions) {
  return apiClient.cafes.mine(undefined, request)
}

/**
 * The address of a cafe's workspace: `/c/<slug>/admin` or `/c/<slug>/counter`. Open it as a full
 * page load (`external`): moving to another cafe never reuses this one's sessions or data (D141).
 */
export function workspaceUrl(slug: string, workspace: Workspace) {
  return tenantUrl(slug, workspace === 'admin' ? '/admin' : '/counter')
}

/** Whether a workspace opens in this cafe: while the platform has it paused, only its counter, to finish orders (D323). */
const opensIn = (cafe: AccountCafe, workspace: Workspace) => cafe.workspaces.includes(workspace) && (cafe.status === 'active' || workspace === 'counter')

/** The cafes, other than the one of `currentSlug`, whose `workspace` opens. */
export function otherCafes(cafes: readonly AccountCafe[] | null | undefined, currentSlug: string, workspace: Workspace) {
  return (cafes ?? []).filter(cafe => cafe.slug !== currentSlug && opensIn(cafe, workspace))
}

/** The platform console's home (D142); its own sign-in and session decide access there. */
export const PLATFORM_CONSOLE_PATH = '/platform'

/**
 * A staff sign-in that may refuse an account: a cafe's admin or counter, or the platform console
 * (D241). The console has no cafe: its `currentSlug` is `''`, so no cafe is "here".
 */
export type WorkspaceDoor = Workspace | 'console'

/** What an account refused at a workspace may open instead (D239). */
export interface OtherAccess {
  /** This cafe's other workspace, when it opens: a manager refused by the admin app works at the counter. */
  here: Workspace | null
  /** Whether it works at another cafe that opens (Your cafes lists it), whatever the workspace. */
  elsewhere: boolean
  /** It works here, but is over the staff limit of the cafe's plan now (D328). */
  locked?: boolean
  /** A platform team account (super admin): it never opens a cafe's data, only the console (D135, D193). */
  platform: boolean
}

/** Nothing to offer: only Use another account. */
export const NO_OTHER_ACCESS: OtherAccess = { here: null, elsewhere: false, platform: false }

/** What `cafes` (and the console) open other than `workspace` at `currentSlug`; `null` when nothing does (a customer). */
export function otherAccess(cafes: readonly AccountCafe[], currentSlug: string, workspace: WorkspaceDoor, platform = false): OtherAccess | null {
  const current = cafes.find(cafe => cafe.slug === currentSlug)
  const here = current?.workspaces.find(w => w !== workspace && opensIn(current, w)) ?? null
  const elsewhere = cafes.some(cafe => cafe.slug !== currentSlug && cafe.workspaces.some(w => opensIn(cafe, w)))
  return here || elsewhere || platform ? { here, elsewhere, platform } : null
}

/**
 * A sign-in refused at this workspace by an account that works somewhere (D239, after T2c's D144):
 * it stays signed in, and the page shows `<WorkspaceRefused>` with where it may go instead.
 */
export class WorkspaceRefusedError extends ApiError {
  /** `access`: `null` when it couldn't be checked (the network); the page offers Try again (Q4). */
  constructor(readonly access: OtherAccess | null, cause: unknown) {
    super('This account can\'t open this workspace.', { kind: 'forbidden', status: 403, code: 'WORKSPACE_REFUSED', cause })
    this.name = 'WorkspaceRefusedError'
  }
}

/** The part of Better Auth's session user read here. */
interface SessionAccount {
  email: string
  /** Platform roles, comma-separated (Better Auth's admin plugin): `superadmin` is the platform team. */
  role?: string | null
  /** A guest (D156): signed in by Place order, no account of its own. */
  isAnonymous?: boolean | null
}

/** This browser's Better Auth account; `null` when signed out. Throws on a failed request. */
async function sessionAccount(request?: ApiFetchOptions) {
  return (await apiFetch<{ user: SessionAccount } | null>('/auth/get-session', request))?.user ?? null
}

/** Only for what to offer: the console checks the role itself. */
const isPlatformTeam = (account: SessionAccount | null) => (account?.role ?? '').split(',').map(r => r.trim()).includes('superadmin')

/**
 * What the signed-in account may open instead of `workspace` at `currentSlug`; `null` when nothing (a
 * customer). Throws when it can't be checked: a sign-in then keeps the session and offers Try again
 * instead of signing out an account that may work here (Q4).
 */
export async function accessInstead(currentSlug: string, workspace: WorkspaceDoor): Promise<OtherAccess | null> {
  const [cafes, account] = await Promise.all([fetchAccountCafes(), sessionAccount()])
  // The console only refuses accounts off the platform team: never offer it back to them.
  return otherAccess(cafes, currentSlug, workspace, workspace !== 'console' && isPlatformTeam(account))
}

/**
 * Whether this browser's account is on the platform team, for Your cafes' link to the console (Q5,
 * D241). Signed out: `false`. Throws on a failed request. Only for what to show: the console checks
 * the role itself.
 */
export async function isPlatformTeamSession(request?: ApiFetchOptions): Promise<boolean> {
  return isPlatformTeam(await sessionAccount(request))
}

/** Where a staff account replaces its temporary password, and the place's name for the message. */
export interface ChangePasswordTarget {
  path: string
  /** "NUK Cafe's admin app", "the platform console". */
  name: string
}

/**
 * The change-password page of a workspace the account opens (Q3, D241): the first active cafe's
 * admin app, else its counter, else the platform console for the team; `null` when none opens. One is
 * enough: the password is the account's, wherever it's changed.
 */
export function changePasswordTargetOf(cafes: readonly AccountCafe[], platform: boolean): ChangePasswordTarget | null {
  const cafe = cafes.find(c => c.status === 'active' && c.workspaces.length > 0)
  if (cafe) {
    const admin = cafe.workspaces.includes('admin')
    return {
      path: tenantUrl(cafe.slug, admin ? '/admin/change-password' : '/counter/change-password'),
      name: `${cafe.name}'s ${admin ? 'admin app' : 'counter'}`,
    }
  }
  return platform ? { path: `${PLATFORM_CONSOLE_PATH}/change-password`, name: 'the platform console' } : null
}

/** `changePasswordTargetOf` for the signed-in account (`/api/me/cafes` answers on a temporary password). Throws on a failed request. */
export async function changePasswordTarget(): Promise<ChangePasswordTarget | null> {
  const [cafes, account] = await Promise.all([fetchAccountCafes(), sessionAccount()])
  return changePasswordTargetOf(cafes, isPlatformTeam(account))
}

/** A session the workspace refused, met on arriving at its sign-in: whose it is and where it may go. */
export interface RefusedSession {
  email: string
  /** `null`: a refused sign-in whose check failed (Q4); arriving signed in, it's always known. */
  access: OtherAccess | null
}

/**
 * Opening a workspace's sign-in already signed in (its own session check said 403): the account and
 * what it may open instead, even nothing, so the page says so instead of a form that would refuse it
 * again (D239). Signed out, a guest, or any failure: `null`, the form. `locked`: the workspace said the
 * person is over the cafe's plan (D328), though the account does work here.
 */
export async function refusedSession(currentSlug: string, workspace: WorkspaceDoor, locked = false): Promise<RefusedSession | null> {
  try {
    const account = await sessionAccount()
    if (!account || account.isAnonymous) return null
    // A platform team account opens the console after all (its check failed for another reason): the form.
    if (workspace === 'console' && isPlatformTeam(account)) return null
    const cafes = await fetchAccountCafes()
    // It opens here after all (the workspace's check failed for another reason): the form.
    if (!locked && cafes.some(cafe => cafe.slug === currentSlug && cafe.workspaces.some(w => w === workspace))) return null
    const access = otherAccess(cafes, currentSlug, workspace, workspace !== 'console' && isPlatformTeam(account))
    return { email: account.email, access: { ...(access ?? NO_OTHER_ACCESS), ...(locked && { locked }) } }
  }
  catch (error) {
    const failure = ApiError.from(error)
    if (failure.kind === 'unauthorized') return null
    throw failure
  }
}
