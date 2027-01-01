import type { BrowserContext, Locator, Page, Route } from 'playwright-core'
import type { NuxtPage } from '@nuxt/test-utils/e2e'
import { getBrowser, setup, url, waitForHydration } from '@nuxt/test-utils/e2e'
import { afterEach, expect, inject } from 'vitest'
import type { CafeProfile } from '../../../shared/contracts/cafe'
import type { Page as ApiPage } from '../../../shared/contracts/common'
import type { CafePlanOverview } from '#shared/contracts/plans'
import type { PlanNeed } from '#shared/contracts/plan-values'
import { PLAN_FEATURES } from '#shared/contracts/plan-values'
import type { AdminSession } from '../../../shared/contracts/identity'
import type { MenuCategory } from '../../../shared/contracts/menu-categories'
import type { ItemCounts, MenuItem, MenuItemSummary } from '../../../shared/contracts/menu-items'
import type { BranchOption } from '../../../shared/contracts/branches'
import type { StaffMember } from '../../../shared/contracts/staff'
import { pendingCount } from './browser-problems'
import { captureFailures } from './failure-capture'

/** Requests no handler answered, across every `mockApi` of the current test. */
const unhandled: string[] = []

/** Browser contexts opened by `openTabs` in the current test; closed after it so they don't pile up. */
const contexts: BrowserContext[] = []

/**
 * Call at the top of every e2e file: a browser against the app served by `global-setup.ts`.
 * Each test then fails if the app made an API request that no handler answers (see `mockApi`).
 */
export async function setupE2e() {
  afterEach(async () => {
    await Promise.all(contexts.splice(0).map(context => context.close().catch(() => {})))
    const missing = unhandled.splice(0)
    expect(missing, 'API requests without a mock handler (add them to the test explicitly)').toEqual([])
  })
  // test-utils registers its hooks after an `await` inside `setup`: wait for it, so the capture's
  // hooks come after them. Its `beforeEach` then runs after test-utils' (which sets the browser),
  // and its `afterEach` first, while the failed test's tabs are still open (hooks unwind like a stack).
  await setup({
    host: inject('e2eHost'),
    browser: true,
    browserOptions: { type: 'chromium', launch: process.env.E2E_BROWSER_PATH ? { executablePath: process.env.E2E_BROWSER_PATH } : { channel: 'chrome' } },
  })
  captureFailures()
}

/**
 * Mocks the server in the browser: every `/api/**` request is answered from `handlers`. Keys are
 * `'METHOD /path'` without query:
 * - our API without its `/api` prefix: `'GET /admin/menu/categories'`;
 * - Better Auth as `/auth/...`: `'POST /auth/sign-in/email'`.
 * A segment containing a digit can be written `{id}` (`'PATCH /admin/menu/categories/{id}'`).
 *
 * A handler's return value is the JSON body (HTTP 200). Throw `MockFailure` (or a `failures.*`
 * preset) for an error response in the API's format.
 *
 * **Unknown endpoints fail visibly:** HTTP 501, and the test fails in `afterEach`.
 */
export type MockHandler = (request: { url: URL, body: unknown, headers: Record<string, string> }) => unknown | Promise<unknown>

export interface MockApi {
  /** Every request seen, as `'METHOD /path'`. */
  calls: string[]
  /** Requests no handler answered (they also fail the test). */
  unhandled: string[]
  /** Replace or add handlers mid-test. */
  set: (handlers: Record<string, MockHandler>) => void
}

// --- Fixtures ---

const STAMP = '2026-09-26T00:00:00.000Z'

export const ADMIN: AdminSession = {
  userId: 'user-1',
  email: 'admin@nukcafe.test',
  name: 'alice',
  role: 'admin',
  // An owner's, as the server grants them (tenantRoles.owner): pages check them (D240).
  permissions: [
    'menu:read', 'menu:write', 'menu:publish', 'media:upload', 'branch:create', 'branch:read', 'branch:update',
    'staff:read', 'staff:create', 'staff:update', 'staff:disable', 'staff:reset-password', 'voucherTemplate:manage',
    'loyalty:adjust', 'settings:manage', 'report:read', 'report:export', 'audit:read', 'assistant:use', 'support:grant',
    'payment:review', 'furniture:manage', 'plan:read',
  ],
  mustChangePassword: false,
  twoFactorEnabled: false,
  supportAllowedUntil: null,
  plan: { applies: 'business', state: 'active', features: [...PLAN_FEATURES] },
}

/** The owner's plan page and reminder (`GET /admin/plan`, D328): Business far from its end, with room. */
export const PLAN_OVERVIEW: CafePlanOverview = {
  plan: 'business', paidUntil: '2030-12-31', extraBranches: 0, state: 'active', applies: 'business', extraDaysUntil: '2031-01-07', endingSoon: false,
  limits: { branches: 3, staff: 30, ordersPerMonth: null },
  usage: { branches: 1, staff: 1, paidOrdersThisMonth: 12 },
  locked: { branches: [], staff: [] },
}

/** A category of the new menu API (`/api/admin/menu/categories`). */
export function menuCategoryOf(id: string, name: string, overrides: Partial<MenuCategory> = {}): MenuCategory {
  return { id, name, description: '', parentId: null, status: 'active', sortOrder: 1, childCount: 0, itemCount: 0, availabilityRules: [], version: 1, createdAt: STAMP, updatedAt: STAMP, deleteBlocker: null, ...overrides }
}

/** A menu item as the list shows it (`GET /api/admin/menu/items`): a draft in Tea at $3.50. */
export function menuItemSummaryOf(id: string, name: string, overrides: Partial<MenuItemSummary> = {}): MenuItemSummary {
  return { id, name, categoryId: 'cat-1', categoryName: 'Tea', status: 'draft', imageUrl: null, image: null, priceMinMinor: 350, priceMaxMinor: 350, sortOrder: 1, version: 1, updatedAt: STAMP, deleteBlocker: null, ...overrides }
}

/** A whole menu item (`GET /api/admin/menu/items/{id}`): one version at $3.50, no option sets or add-ons. */
export function menuItemOf(id: string, name: string, overrides: Partial<MenuItem> = {}): MenuItem {
  return {
    id,
    categoryId: 'cat-1',
    name,
    description: '',
    image: null,
    status: 'draft',
    sortOrder: 1,
    optionSets: [],
    variations: [{ id: `${id}-v`, valueIds: [], label: '', priceMinor: 350, status: 'active', sellable: true }],
    modifierGroups: [],
    availabilityRules: [],
    version: 1,
    createdAt: STAMP,
    updatedAt: STAMP,
    ...overrides,
  }
}

export const RIVERSIDE: BranchOption = { id: 'branch-1', name: 'Riverside', locked: false }
export const AIRPORT: BranchOption = { id: 'branch-2', name: 'Airport', locked: false }

export function staffOf(id: string, name: string, overrides: Partial<StaffMember> = {}): StaffMember {
  return {
    id,
    name,
    email: `${name.toLowerCase()}@nukcafe.test`,
    admin: false,
    memberships: [{ branchId: RIVERSIDE.id, branchName: RIVERSIDE.name, role: 'staff' }],
    mustChangePassword: false,
    twoFactorEnabled: false,
    createdHere: true,
    awaitingConfirmation: true,
    locked: false,
    lastActiveAt: null,
    version: 1790000000000,
    createdAt: STAMP,
    ...overrides,
  }
}

export const MENU_TEA = menuCategoryOf('cat-1', 'Tea')
export const MENU_COFFEE = menuCategoryOf('cat-2', 'Coffee', { sortOrder: 2 })

export function pageOf<T>(items: T[], page = 1, pageSize = 20): ApiPage<T> {
  return { items, page, pageSize, total: items.length, totalPages: Math.max(1, Math.ceil(items.length / pageSize)) }
}

/** The default cafe's profile (`GET /api/cafes/nuk`, D143). */
export const NUK_PROFILE: CafeProfile = { slug: 'nuk', name: 'NUK Cafe', logoUrl: null, status: 'active' }

/** A signed-in admin with two categories. */
export const DEFAULT_HANDLERS: Record<string, MockHandler> = {
  // Better Auth's client plugin reads the session once at startup; the app itself uses /admin/me.
  'GET /auth/get-session': () => null,
  'GET /account/providers': () => ({ google: false }),
  // Asked before the app loads a page again by itself (D338).
  'GET /api/health': () => ({ status: 'ok' }),
  'POST /auth/sign-out': () => ({ success: true }),
  // The new-password checklist's leaked-password check (D210): nothing leaked unless a test says so.
  'GET /password-ranges/{prefix}': () => ({ suffixes: [] }),
  'GET /admin/me': () => ADMIN,
  'GET /admin/plan': () => PLAN_OVERVIEW,
  'GET /admin/menu/categories': () => [MENU_TEA, MENU_COFFEE],
  'POST /admin/menu/categories': ({ body }) => menuCategoryOf('cat-3', String((body as { name?: string })?.name ?? 'New')),
  // The category and item forms' pickers and libraries.
  'GET /admin/menu/availability-rules': () => [],
  'GET /admin/menu/option-sets': () => [],
  'GET /admin/menu/modifier-groups': () => [],
  // The cafe's name and logo (D143), for the sidebar, the sign-in pages and the tab title.
  'GET /cafes/nuk': () => NUK_PROFILE,
  // The account's cafes (D144): only this one, so the sidebar shows no switcher.
  'GET /me/cafes': () => [{ ...NUK_PROFILE, workspaces: ['admin', 'counter'] }],
  // The account's cafe requests (D288): none.
  'GET /me/cafe-requests': () => [],
  // The console's waiting cafe requests (D288): none, so the navigation has no badge.
  'GET /platform/cafe-requests/counts': () => ({ pending: 0 }),
  // Your devices on the account security page (D243): only this browser.
  'GET /me/sessions': () => [{ id: 'session-here', device: 'Chrome on Linux', signedInAt: STAMP, current: true }],
  // The dashboard (D155): a new cafe with nothing set up and no branch to report on. Tests of the
  // pages behind each step override their own.
  'GET /admin/reports/today': () => [],
  'GET /admin/branches/counts': () => ({ active: 0, withHours: 0, activeTables: 0 }),
  'GET /admin/reports/branches': () => [],
  'GET /admin/branches/options': () => [],
  // A test listing branches gets them without hours (the opening-hours step still to do).
  'GET /admin/branches/{id}': ({ url: request }) => ({ id: request.pathname.split('/').pop(), name: 'Branch', timezone: 'Asia/Phnom_Penh', timezoneLocked: false, address: null, phone: null, status: 'active', hours: [], openNow: false, today: 1, version: 1 }),
  // No shop layout yet (D273): Design shop shows the starters.
  'GET /admin/branches/{id}/layout': () => ({ version: 0, updatedAt: null, updatedByName: null, floors: [], placements: [], tables: [] }),
  // No custom table looks (D273, step 3a): the built-in ones only.
  'GET /admin/furniture-looks': () => [],
  // No chair or fixture looks (step 3d): the built-in pieces only.
  'GET /admin/item-looks': () => [],
  // No saved groups (plan Phase 5, D284).
  'GET /admin/layout-groups': () => [],
  'GET /admin/menu/items': () => pageOf([]),
  'GET /admin/exchange-rates': () => ({ version: 0, current: null, history: [] }),
  'GET /admin/khqr': () => ({ version: 1, enabled: false, accountId: null, merchantName: null, merchantCity: null, currencies: ['USD'], updatedAt: null, updatedBy: null, automaticCheck: false, token: null, tokenStorage: false }),
  // KHQR payments to review (D266): none.
  'GET /admin/khqr/reviews': () => ({ open: [], returned: [], unchecked: 0, overdue: null, bakongRetryAt: null, rechecking: 0 }),
  'GET /admin/telegram': () => ({ enabled: false, botUsername: null, destinations: [], lostChats: [], rules: [] }),
  'GET /admin/staff': () => pageOf([]),
  'GET /admin/cafe': () => ({ ...NUK_PROFILE, logoAssetId: null, version: 1 }),
  // The help assistant is off unless a test turns it on (no AI key: its routes answer 404, D109).
  'GET /admin/assistant': () => {
    throw failures.notFound('This page was not found.')
  },
}

/** Throw this from a handler to answer with an error in the API's format. */
export class MockFailure {
  constructor(
    public status: number,
    public code: string,
    public message: string,
    public fieldErrors?: Record<string, string[]>,
    public plan?: PlanNeed,
  ) {}
}

/** Error responses our server sends (server/utils/api-error.ts). */
export const failures = {
  validation: (message = 'Some of the submitted data is invalid.', fieldErrors?: Record<string, string[]>) =>
    new MockFailure(400, 'VALIDATION_FAILED', message, fieldErrors),
  notFound: (message = 'The category was not found. It may have been deleted.') => new MockFailure(404, 'NOT_FOUND', message),
  conflict: (code = 'VERSION_CONFLICT', message = 'This category was changed by someone else. Reload it and try again.') =>
    new MockFailure(409, code, message),
  /** A crash: the user sees a generic message, never this text. */
  server: () => new MockFailure(500, 'INTERNAL', 'D1_ERROR: no such table: menu_categories'),
  /** No session (expired, or signed out elsewhere). */
  unauthorized: () => new MockFailure(401, 'UNAUTHENTICATED', 'Sign in to continue.'),
  /** Signed in, but not a platform admin (a customer, branch staff). */
  notAdmin: () => new MockFailure(403, 'NOT_ADMIN', 'This account doesn\'t have access to the admin app.'),
  /** The /api/admin route gate's answer to a non-admin. */
  forbidden: () => new MockFailure(403, 'FORBIDDEN', 'You don\'t have permission to do this.'),
  /** The cafe's plan doesn't include it (D328). */
  planRequired: (plan: PlanNeed) => new MockFailure(403, 'PLAN_REQUIRED', 'This cafe\'s plan doesn\'t include this.', undefined, plan),
  passwordChangeRequired: () => new MockFailure(403, 'PASSWORD_CHANGE_REQUIRED', 'Change your temporary password to continue.'),
}

/** Handlers for a signed-out browser: no session, and no staff session. */
export const SIGNED_OUT: Record<string, MockHandler> = {
  'GET /admin/me': () => {
    throw failures.unauthorized()
  },
}

/**
 * The first `times` sends of a write reach the server, but their answer never arrives. The list
 * returned holds what was sent, so the test can check the retries are the same request. Allow it
 * with `allowBrowserProblems`.
 */
export async function loseAnswers(page: Page, path: string, times: number, method = 'POST') {
  const lost: { body: unknown, key: string | undefined }[] = []
  await page.route(address => address.pathname === path, async (route) => {
    const request = route.request()
    if (request.method() !== method || lost.length >= times) return route.fallback()
    lost.push({ body: request.postDataJSON(), key: request.headers()['idempotency-key'] })
    await route.abort('connectionfailed')
  })
  return lost
}

/**
 * A response held back until the test lets it go: for "while saving…" / out-of-order scenarios.
 * Each call to `handler` waits; `release` answers the oldest waiting call.
 *
 * @example
 * const save = deferred()
 * await mockApi(page, { 'PATCH /admin/categories/{id}': save.handler })
 * … await save.started() … save.release(category) / save.fail(failures.validation())
 */
export function deferred() {
  const waiting: { resolve: (data: unknown) => void, reject: (error: unknown) => void }[] = []
  let notify: (() => void) | undefined
  let calls = 0
  return {
    handler: (() => new Promise((resolve, reject) => {
      calls++
      waiting.push({ resolve, reject })
      notify?.()
    })) as MockHandler,
    /** Resolves once at least `count` calls are waiting or were answered. */
    started: (count = 1) => new Promise<void>((resolve) => {
      const check = () => {
        if (calls >= count) resolve()
        else notify = check
      }
      check()
    }),
    release: (data: unknown = null) => waiting.shift()?.resolve(data),
    fail: (failure: MockFailure) => waiting.shift()?.reject(failure),
    get calls() {
      return calls
    },
  }
}

/**
 * A list endpoint that searches (`search`, on `searchField`), filters by `status` and paginates
 * like the server (1-based `page`, `pageSize`). Pass a function to let the rows change during the
 * test (e.g. after deletes).
 */
export function paginatedHandler<T extends Record<string, unknown>>(rows: T[] | (() => T[]), searchField: keyof T = 'name'): MockHandler {
  return ({ url }) => {
    const all = typeof rows === 'function' ? rows() : rows
    const search = url.searchParams.get('search')?.toLowerCase()
    const page = Number(url.searchParams.get('page') ?? 1)
    const pageSize = Number(url.searchParams.get('pageSize') ?? 20)
    const status = url.searchParams.get('status')
    const matching = all
      .filter(r => !search || String(r[searchField]).toLowerCase().includes(search))
      // Like the server's `status` filter (also what status-tab counts ask for); `all` is every status.
      .filter(r => !status || status === 'all' || r.status === status)
    return {
      items: matching.slice((page - 1) * pageSize, page * pageSize),
      page,
      pageSize,
      total: matching.length,
      totalPages: Math.max(1, Math.ceil(matching.length / pageSize)),
    }
  }
}

/** The last path segment of a request: the record id of `/admin/categories/{id}`. */
export const lastSegment = (url: URL) => url.pathname.split('/').pop()!

/**
 * A JSON body parsed; any other body (multipart uploads) as its raw text, so a handler can still
 * check it; no body → `null`.
 */
function requestBody(request: ReturnType<Route['request']>): unknown {
  const raw = request.postData()
  if (raw === null) return null
  return request.headers()['content-type']?.includes('application/json') ? request.postDataJSON() : raw
}

const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')

/**
 * The menu items list's counts (`GET /admin/menu/items/counts`), asked of the test's own list
 * handler the way the server counts: per status, all items and those without a photo, with the
 * list's filters (`pageSize=1`, so handlers that tell count requests apart still can).
 */
function itemCountsFrom(list: () => MockHandler | undefined): MockHandler {
  return async (request) => {
    const handler = list()
    if (!handler) return { draft: { items: 0, withoutPhoto: 0 }, active: { items: 0, withoutPhoto: 0 }, archived: { items: 0, withoutPhoto: 0 } }
    const total = async (status: string, photo: boolean) => {
      const asked = new URL(request.url)
      asked.pathname = asked.pathname.replace(/\/counts$/, '')
      asked.searchParams.set('status', status)
      asked.searchParams.set('pageSize', '1')
      if (photo) asked.searchParams.set('photo', 'missing')
      return ((await handler({ ...request, url: asked })) as ApiPage<unknown>).total
    }
    const entries = await Promise.all(['draft', 'active', 'archived'].map(async status => [status, { items: await total(status, false), withoutPhoto: await total(status, true) }]))
    return Object.fromEntries(entries)
  }
}

export async function mockApi(page: Page, handlers: Record<string, MockHandler> = {}): Promise<MockApi> {
  const active: Record<string, MockHandler> = { ...DEFAULT_HANDLERS, ...handlers }
  if (!handlers['GET /admin/menu/items/counts']) active['GET /admin/menu/items/counts'] = itemCountsFrom(() => active['GET /admin/menu/items'])
  // As the server for a plain menu: something published is on it.
  active['GET /admin/menu/items/on-menu'] ??= async request => ({ any: ((await itemCountsFrom(() => active['GET /admin/menu/items'])(request)) as ItemCounts).active.items > 0 })
  const calls: string[] = []
  const missing: string[] = []
  const origin = new URL(url('/')).origin

  await page.route(`${origin}/api/**`, async (route: Route) => {
    const request = route.request()
    const requestUrl = new URL(request.url())
    // Keys name the route without `/api` and the cafe's address (`/api/c/<slug>`, D140): 'GET /admin/me',
    // 'GET /public/menu', 'POST /auth/sign-out', 'GET /tables/{id}'.
    const path = requestUrl.pathname.replace(/^\/api(?:\/c\/[^/]+)?(?=\/(?:admin|public|shop|counter|auth|tables|platform|cafes|me|client-errors|password-ranges|account)\b)/, '')
    // A leaked-password range (D210) is named by its 5-character prefix, which may have no digit.
    const key = `${request.method()} ${path}`.replace(/^(GET \/password-ranges\/)[0-9A-F]{5}$/, '$1{prefix}')
    calls.push(key)
    // 'DELETE /admin/categories/cat-1' also matches a 'DELETE /admin/categories/{id}' handler.
    const handler = active[key] ?? active[key.replace(/\/[^/]*\d[^/]*(?=\/|$)/g, '/{id}')]
    if (!handler) {
      missing.push(key)
      unhandled.push(key)
      await route.fulfill({ status: 501, json: { statusCode: 501, message: `No mock for ${key}`, data: { code: 'UNMOCKED', message: `No mock for ${key}` } } }).catch(() => {})
      return
    }
    try {
      const data = await handler({ url: requestUrl, body: requestBody(request), headers: request.headers() })
      await route.fulfill({ status: 200, json: data ?? null })
    }
    catch (error) {
      if (!(error instanceof MockFailure)) throw error
      const data = { code: error.code, message: error.message, ...(error.fieldErrors ? { fieldErrors: error.fieldErrors } : {}), ...(error.plan ? { plan: error.plan } : {}) }
      await route.fulfill({ status: error.status, json: { error: true, statusCode: error.status, message: error.message, data } })
    }
  })

  // Media is served by our own origin (`/media/<key>`, like the real server): any key answers with
  // a 1×1 PNG, so images render under the production CSP instead of failing to load.
  await page.route(`${origin}/media/**`, route => route.fulfill({ status: 200, contentType: 'image/png', body: TINY_PNG }))

  return { calls, unhandled: missing, set: next => Object.assign(active, next) }
}

/**
 * Whether the page would show the browser's "Leave site?" dialog. Headless Chrome never shows
 * it, so dispatch a cancelable `beforeunload` and check whether a listener prevented it.
 */
export function beforeUnloadPrevented(page: Page) {
  return page.evaluate(() => {
    const event = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(event)
    return event.defaultPrevented
  })
}

/**
 * Open the admin at `/c/nuk/admin` and click through the sidebar, so back/forward stay in-app (SPA history).
 * Returns once the router has committed the last navigation: every link adds its history entry.
 */
export async function gotoViaSidebar(page: NuxtPage, links: (string | RegExp)[]) {
  await page.goto(url('/c/nuk/admin'), { waitUntil: 'hydration' })
  for (const name of links) {
    const link = page.getByRole('link', { name }).first()
    const path = await link.getAttribute('href')
    await link.click()
    // A route change isn't a page load (`waitForLoadState` returns at once). Wait until the router
    // commits it (the URL changes), or the next click cancels it while its page chunk or middleware
    // is still pending, and its history entry is never pushed (the "asks on browser forward" flake).
    await page.waitForURL(address => address.pathname === path)
  }
}

/**
 * A toast by its title. Nuxt UI also renders a hidden `aria-live` copy of each toast's text,
 * so a plain `getByText` matches twice.
 */
export function toast(page: Page, title: string | RegExp) {
  return page.locator('[data-slot="title"]', { hasText: title })
}

/** A button on the toast with this title ('Undo', 'Retry failed', D152). */
export function toastAction(page: Page, title: string | RegExp, label: string) {
  return page.locator('li', { has: toast(page, title) }).getByRole('button', { name: label, exact: true })
}

/**
 * A category in the Categories tree (`/c/nuk/admin/categories`), by name. The tree loads
 * `GET /admin/menu/categories`; the default handlers answer it with MENU_TEA and MENU_COFFEE.
 */
export function categoryItem(page: Page, name: string) {
  return page.getByRole('listitem', { name, exact: true })
}

/** Tabs of one browser window: pages in one context share `BroadcastChannel`. */
export async function openTabs(count: number) {
  const context = await (await getBrowser()).newContext()
  contexts.push(context)
  return Promise.all(Array.from({ length: count }, () => context.newPage()))
}

/** `goto` for pages from `openTabs` (they lack test-utils' `waitUntil: 'hydration'` wrapper). */
export async function gotoHydrated(page: Page, path: string) {
  await page.goto(url(path))
  await waitForHydration(page, url(path), 'hydration')
}

/**
 * Cuts the network of the page's window, once every tab in it has loaded what it fetches by itself.
 * An idle page fetches the files of other pages ahead (Nuxt moves their links from a template into
 * the head), its app manifest and Nuxt Icon's own code; cut off halfway, those requests fail, which
 * is not what a test of the app's own offline handling is about.
 *
 * `networkidle` can't tell: once reached it stays reached, also for what an idle moment starts
 * later on a busy machine. Idle callbacks run in order, so one of our own comes after Nuxt's.
 */
export async function goOffline(page: Page) {
  const context = page.context()
  await Promise.all(context.pages().map(async (tab) => {
    await tab.waitForFunction(() => !document.querySelector<HTMLTemplateElement>('template[data-nuxt-prefetch]')?.content.querySelector('link'))
    await tab.evaluate(() => new Promise<void>(resolve => requestIdleCallback(() => resolve())))
  }))
  let quietSince = Date.now()
  await expect.poll(() => {
    if (pendingCount(context) > 0) quietSince = Date.now()
    return Date.now() - quietSince
  }, { timeout: 15_000 }).toBeGreaterThan(500)
  await context.setOffline(true)
}

/**
 * The click area of a name stretched over its row (D152): the box it covers, and whether a point
 * near its bottom, away from the name, still lands on the name's button.
 */
export async function stretchedTarget(target: Locator) {
  return target.evaluate((button) => {
    const area = button.closest('.relative')!.getBoundingClientRect()
    const hit = document.elementFromPoint(area.left + area.width / 2, area.bottom - 4)
    return { x: area.x, width: area.width, height: area.height, reaches: hit === button || button.contains(hit) }
  })
}
