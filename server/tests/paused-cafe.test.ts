import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { isContractProcedure } from '@orpc/contract'
import type { AnyContractRouter } from '@orpc/contract'
import { eq } from 'drizzle-orm'
import { createError, isError } from 'h3'
import type { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiContract, CAFE_SURFACES } from '#shared/contracts/api'
import { CAFE_PAUSED_HEADER, PAUSED_CAFE_PAGES, PAUSED_CAFE_PROCEDURES, pageOpensWhilePaused } from '#shared/contracts/paused-cafe'
import { organization, user } from '#server/db/tables'
import { customerProfiles } from '#server/features/customers/customers.schema'
import { allowSupport, openSupportVisit } from '#server/features/support'
import type { Db } from '#server/utils/batch'
import { addBranchStaff, createAdmin, createTestDb, createUser, ensureTenant, insertBranch, TEST_TENANT } from '#server/tests/support/db'
import { newId } from '#server/utils/ids'

// While the platform has paused a cafe (D323), a route works only when `shared/contracts/paused-cafe.ts`
// lists it. Every route of the contract is really asked here, through the API's own handler, access
// checks and a paused cafe in the database: a new route is refused until someone lists it, and this
// file's own copy of the list makes that a decision someone reviews.

const REVIEWED = [
  'admin.reports.branches', 'admin.reports.orders.get', 'admin.reports.orders.list', 'admin.reports.orders.refund', 'admin.session.get',
  'counter.orders.cancel', 'counter.orders.complete', 'counter.orders.finished', 'counter.orders.get', 'counter.orders.history',
  'counter.orders.khqr.check', 'counter.orders.khqr.create', 'counter.orders.pay', 'counter.orders.queue', 'counter.orders.ready', 'counter.session.get',
  'shop.me.get', 'shop.orders.cancel', 'shop.orders.get', 'shop.orders.list', 'shop.orders.telegram.link', 'shop.orders.telegram.status',
]

interface Entry { name: string, method: string, path: string }
function procedures(router: AnyContractRouter, prefix: string[] = []): Entry[] {
  if (isContractProcedure(router)) return [{ name: prefix.join('.'), method: router['~orpc'].route.method ?? 'POST', path: router['~orpc'].route.path ?? '' }]
  return Object.entries(router).flatMap(([key, value]) => procedures(value as AnyContractRouter, [...prefix, key]))
}
const cafeRoutes = procedures(apiContract).filter(entry => (CAFE_SURFACES as readonly string[]).includes(entry.name.split('.')[0]!))

let db: Db
vi.mock('#server/utils/db', () => ({ useDb: () => db }))
let current: { user: Record<string, unknown>, session: { id: string, createdAt: Date } } | null
let headers: Record<string, unknown>
let owner: { userId: string }
let branchId: string

const signIn = (id: string, extra: Record<string, unknown> = {}) => {
  current = { user: { id, email: `${id}@example.com`, name: 'X', role: 'customer', emailVerified: true, ...extra }, session: { id: `session-${id}`, createdAt: new Date() } }
}

/** One request through the API's handler: the status and code it was refused with, or `ok`. */
async function ask(entry: Entry) {
  const { handleApiRequest } = await import('#server/orpc/handler')
  headers = {}
  const path = `/api${entry.path.replace('{slug}', 'nuk').replace('{branchId}', branchId).replace(/\{\w+\}/g, () => newId())}`
  const event = { method: entry.method, path, context: {}, headers: new Headers({ 'content-type': 'application/json', 'idempotency-key': newId() }), node: { req: Object.assign(Readable.from([Buffer.from('{}')]), { url: path, method: entry.method, headers: {} }) } } as unknown as H3Event
  try {
    const response = await handleApiRequest(event)
    return { status: response?.status, code: response ? 'ok' : 'no route', body: await response?.json().catch(() => null) as unknown }
  }
  catch (error) {
    if (!isError(error)) throw error
    return { status: error.statusCode, code: (error.data as { code?: string } | undefined)?.code, body: null }
  }
}
const route = (name: string) => cafeRoutes.find(entry => entry.name === name)!
const setCafe = (status: 'active' | 'suspended') => db.update(organization).set({ status }).where(eq(organization.id, TEST_TENANT))

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
  owner = await createAdmin(db, 'owner@example.com')
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
  signIn(owner.userId)
  vi.stubGlobal('useDb', () => db)
  vi.stubGlobal('getUserSession', async () => current)
  vi.stubGlobal('getRouterParam', (event: H3Event, name: string) => event.context.params?.[name])
  vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(`https://cafe.example${event.path}`))
  vi.stubGlobal('getHeader', (event: H3Event, name: string) => event.headers.get(name) ?? undefined)
  vi.stubGlobal('setResponseHeader', (_event: H3Event, name: string, value: unknown) => {
    headers[name] = value
  })
  const access = await import('#server/utils/access')
  for (const name of ['requireTenant', 'accountSession', 'workspaceSession', 'supportRequestOf'] as const) vi.stubGlobal(name, access[name])
  vi.stubGlobal('guestProofOf', async () => null)
  vi.stubGlobal('readIdParam', (await import('#server/utils/validation')).readIdParam)
  // This server has a Telegram bot, sample data, Studio and an assistant, so their routes get as far as the cafe.
  const telegram = await import('#server/utils/telegram')
  vi.stubGlobal('useTelegram', telegram.useTelegram)
  vi.stubGlobal('requireTelegram', telegram.requireTelegram)
  vi.stubGlobal('useBakong', async () => null)
  vi.stubGlobal('useRuntimeConfig', () => ({
    telegram: { botToken: '1:x', webhookSecret: 's'.repeat(40), botUsername: 'test_bot' },
    ai: { enabled: true, provider: 'anthropic', model: 'test', apiKey: 'test' },
    public: { sampleData: { enabled: true, environment: 'Test' }, studio: true },
  }))
  vi.stubGlobal('createError', createError)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a paused cafe\'s API routes', () => {
  it('finds them, and the list names only routes that exist and were reviewed', () => {
    expect(cafeRoutes.length).toBeGreaterThan(100)
    expect(cafeRoutes.map(entry => entry.name)).toEqual(expect.arrayContaining([...PAUSED_CAFE_PROCEDURES]))
    expect([...PAUSED_CAFE_PROCEDURES].sort()).toEqual(REVIEWED)
  })

  it('every one is refused as paused, for the owner too, unless the list names it', async () => {
    // The owner orders here too: a customer without a profile is refused as paused (below).
    expect(await ask(route('shop.me.get'))).toMatchObject({ status: 200 })
    await setCafe('suspended')
    const open: string[] = []
    for (const entry of cafeRoutes) {
      const { code } = await ask(entry)
      if (code !== 'TENANT_SUSPENDED') open.push(entry.name)
    }
    expect(open.sort()).toEqual(REVIEWED)
  })

  it('the file routes are never let through: only the contract\'s handler can be', () => {
    const dir = fileURLToPath(new URL('../', import.meta.url))
    const files = (path: string): string[] => readdirSync(path, { withFileTypes: true })
      .flatMap(entry => entry.isDirectory() ? files(join(path, entry.name)) : entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts') ? [join(path, entry.name)] : [])
    const mentions = files(dir).filter(file => /worksWhilePaused|allowPaused/.test(readFileSync(file, 'utf8')))
    expect(mentions.map(file => file.slice(dir.length).replaceAll('\\', '/')).sort()).toEqual([
      'features/identity/identity.service.ts', 'middleware/31.cafe-pages.ts', 'orpc/handler.ts', 'utils/access.ts', 'utils/paused-cafe.ts',
    ])
  })

  it('an answer says the cafe is paused, and stops saying it after Resume', async () => {
    await setCafe('suspended')
    expect(await ask(route('counter.orders.queue'))).toMatchObject({ status: 200 })
    expect(headers[CAFE_PAUSED_HEADER]).toBe('1')
    await setCafe('active')
    expect(await ask(route('counter.orders.queue'))).toMatchObject({ status: 200 })
    expect(headers[CAFE_PAUSED_HEADER]).toBeUndefined()
    expect(await ask(route('public.menu.get'))).toMatchObject({ status: 200 })
  })
})

describe('who may do what stays the same during a pause', () => {
  beforeEach(() => setCafe('suspended'))

  it('a cashier works at their own branch only, and never refunds', async () => {
    const other = newId()
    await insertBranch(db, { id: other, name: 'Airport', timezone: 'Asia/Phnom_Penh' })
    const cashier = await createUser(db, 'cashier@example.com')
    await addBranchStaff(db, branchId, cashier.id, 'staff')
    signIn(cashier.id)
    expect(await ask(route('counter.orders.queue'))).toMatchObject({ status: 200 })
    expect(await ask(route('admin.reports.orders.refund'))).toMatchObject({ status: 403, code: 'FORBIDDEN' })
    expect(await ask(route('admin.reports.orders.list'))).toMatchObject({ status: 403, code: 'FORBIDDEN' })
    branchId = other
    expect(await ask(route('counter.orders.queue'))).toMatchObject({ status: 404 })
  })

  it('another cafe\'s staff, a signed-out visitor and a temporary password get nothing', async () => {
    const second = await ensureTenant(db, 'tenant-2')
    const theirs = newId()
    await insertBranch(db, { id: theirs, name: 'Theirs', timezone: 'Asia/Phnom_Penh', tenantId: second })
    const stranger = await createUser(db, 'stranger@example.com')
    await addBranchStaff(db, theirs, stranger.id, 'manager', second)
    signIn(stranger.id)
    expect(await ask(route('counter.orders.queue'))).toMatchObject({ status: 404 })
    expect(await ask(route('counter.session.get'))).toMatchObject({ status: 403, code: 'NOT_STAFF' })
    signIn(owner.userId, { mustChangePassword: true })
    expect(await ask(route('counter.orders.queue'))).toMatchObject({ status: 403, code: 'PASSWORD_CHANGE_REQUIRED' })
    current = null
    for (const name of ['counter.orders.queue', 'shop.orders.list', 'admin.reports.orders.list']) expect(await ask(route(name))).toMatchObject({ status: 401 })
  })

  it('a support visit opened before the pause reads nothing, on the refund page\'s routes either', async () => {
    await setCafe('active')
    await db.insert(user).values({ id: 'ops', email: 'ops@example.com', name: 'Ops', role: 'superadmin', twoFactorEnabled: true })
    await allowSupport(db, { userId: owner.userId, tenantId: TEST_TENANT, role: 'owner' })
    await openSupportVisit(db, { userId: 'ops', sessionId: 'session-ops' }, TEST_TENANT, async () => true)
    signIn('ops', { role: 'superadmin', twoFactorEnabled: true })
    expect(await ask(route('admin.reports.branches'))).toMatchObject({ status: 200 })
    await setCafe('suspended')
    expect(await ask(route('admin.reports.branches'))).toMatchObject({ status: 403, code: 'FORBIDDEN' })
    expect(await ask(route('admin.session.get'))).toMatchObject({ status: 403, code: 'NOT_ADMIN' })
  })

  it('takes no new customer: only someone who already has a profile here', async () => {
    const customer = await createUser(db, 'new@example.com')
    signIn(customer.id)
    const profiles = () => db.select().from(customerProfiles).where(eq(customerProfiles.userId, customer.id))
    await db.delete(customerProfiles).where(eq(customerProfiles.userId, customer.id))
    expect(await ask(route('shop.me.get'))).toMatchObject({ status: 403, code: 'TENANT_SUSPENDED' })
    expect(await profiles()).toEqual([])
    await setCafe('active')
    expect(await ask(route('shop.me.get'))).toMatchObject({ status: 200 })
    await setCafe('suspended')
    expect(await ask(route('shop.me.get'))).toMatchObject({ status: 200 })
    expect(await profiles()).toHaveLength(1)
  })
})

describe('a paused cafe\'s pages', () => {
  const pagesDir = fileURLToPath(new URL('../../app/pages/c/[slug]', import.meta.url))
  const pageFiles = (dir: string, prefix = ''): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? pageFiles(join(dir, entry.name), `${prefix}/${entry.name}`) : [`${prefix}/${entry.name.replace(/\.vue$/, '')}`.replace(/\/index$/, '')])
  const pages = pageFiles(pagesDir).map(path => path.replace(/\[(\w+)\]/g, '{$1}'))

  it('only these open; every other page of the cafe shows that it\'s paused', () => {
    expect(pages.length).toBeGreaterThan(40)
    const open = pages.filter(page => pageOpensWhilePaused(`/c/nuk${page.replace(/\{\w+\}/g, 'x1')}`))
    expect(open.sort()).toEqual([
      '/admin/change-password', '/admin/login', '/admin/reports/orders', '/counter', '/counter/account-security', '/counter/change-password',
      '/counter/sign-in', '/counter/{branchId}', '/counter/{branchId}/finished', '/orders', '/orders/{id}',
    ])
    // The list names nothing that isn't a page (or an installed app's manifest).
    expect(PAUSED_CAFE_PAGES.filter(page => !page.endsWith('.webmanifest')).every(page => pages.includes(page))).toBe(true)
  })

  it('a trailing slash changes nothing; the menu and the checkout stay closed', () => {
    expect(pageOpensWhilePaused('/c/nuk/counter/')).toBe(true)
    for (const path of ['/c/nuk', '/c/nuk/', '/c/nuk/checkout', '/c/nuk/explore', '/c/nuk/admin', '/c/nuk/counter/x1/sold-out']) expect(pageOpensWhilePaused(path)).toBe(false)
  })
})
