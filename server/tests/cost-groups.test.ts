import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { isContractProcedure } from '@orpc/contract'
import type { AnyContractRouter } from '@orpc/contract'
import { createError, isError } from 'h3'
import type { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apiContract } from '#shared/contracts/api'
import type { Db } from '#server/utils/batch'
import { createAdmin, createTestDb, ensureTenant, insertBranch, TEST_TENANT } from '#server/tests/support/db'
import { COST_GROUPS, fileRouteCostGroup, PUBLIC_PROCEDURES } from '#server/utils/cost-groups'
import { newId } from '#server/utils/ids'
import { accountRateLimit, enforceAccountRateLimit } from '#server/utils/rate-limit'
import type { RateLimitBinding, RateLimiter } from '#server/utils/rate-limit'

// Every signed-in route has a cost group and is really counted by it (D325): each one is asked here
// through the API's own handler and access checks, with limiters that refuse everyone.

let db: Db
vi.mock('#server/utils/db', () => ({ useDb: () => db }))

interface Entry { name: string, method: string, path: string }
function procedures(router: AnyContractRouter, prefix: string[] = []): Entry[] {
  if (isContractProcedure(router)) return [{ name: prefix.join('.'), method: router['~orpc'].route.method ?? 'POST', path: router['~orpc'].route.path ?? '' }]
  return Object.entries(router).flatMap(([key, value]) => procedures(value as AnyContractRouter, [...prefix, key]))
}
const all = procedures(apiContract)
const isPublic = (name: string) => (PUBLIC_PROCEDURES as readonly string[]).includes(name)
const signedIn = all.filter(entry => !isPublic(entry.name))
const groupOf = (name: string) => (COST_GROUPS as Record<string, string>)[name]

const apiDir = fileURLToPath(new URL('../api', import.meta.url))
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? files(join(dir, entry.name)) : [join(dir, entry.name)])
/** `c/[slug]/admin/media/index.post.ts` → `POST /c/{slug}/admin/media`. */
const fileRoutes = files(apiDir).map((file) => {
  const match = /^(.*?)(?:\.(get|post|put|patch|delete))?\.ts$/.exec(relative(apiDir, file).replaceAll('\\', '/'))!
  return `${(match[2] ?? 'any').toUpperCase()} /${match[1]}`.replace(/\/index$/, '').replace(/\[(\w+)\]/g, '{$1}')
})
/** File routes without an account: monitoring, the API's own documents, browser reports, Telegram, and the contract's handler. */
const PUBLIC_FILES = ['ANY /[...]', 'GET /docs', 'GET /health', 'GET /openapi.json', 'POST /client-errors', 'POST /webhooks/telegram']

/**
 * Work no limit may stop: this file's own copy, so taking one out of the group is a decision someone
 * reviews. Every write under `/counter` belongs here too (checked below by its address).
 */
const NEVER_REFUSED = [
  'admin.branches.resume', 'admin.exchangeRates.set', 'admin.khqr.removeToken', 'admin.khqr.reviews.checkAgain', 'admin.khqr.reviews.recordReturn',
  'admin.khqr.save', 'admin.khqr.saveToken', 'admin.reports.orders.refund',
  'counter.orders.cancel', 'counter.orders.complete', 'counter.orders.create', 'counter.orders.khqr.check', 'counter.orders.khqr.create', 'counter.orders.pay', 'counter.orders.ready',
  'counter.pause.pause', 'counter.pause.resume', 'counter.soldOut.set',
  'counter.tables.archive', 'counter.tables.create', 'counter.tables.restore', 'counter.tables.rotateQr', 'counter.tables.update',
  'platform.tenants.resume', 'platform.tenants.suspend',
]

/** A limiter that allows `limit` calls per key, like Cloudflare's within one minute. */
function limiterOf(limit: number): RateLimiter {
  const counts = new Map<string, number>()
  return {
    limit: async ({ key }) => {
      counts.set(key, (counts.get(key) ?? 0) + 1)
      return { success: counts.get(key)! <= limit }
    },
  }
}

describe('cost groups', () => {
  it('every route of the contract has one, or is listed as public', () => {
    expect(all.filter(entry => !isPublic(entry.name) && !groupOf(entry.name)).map(entry => entry.name), 'Add the route to COST_GROUPS in server/utils/cost-groups.ts').toEqual([])
    expect(PUBLIC_PROCEDURES.filter(name => !all.some(entry => entry.name === name))).toEqual([])
    // Under a cafe's admin, counter or shop, and in the console, nothing is public.
    expect(PUBLIC_PROCEDURES.filter(name => /^(?:admin|counter|shop|platform)\./.test(name))).toEqual([])
  })

  it('every file route has one, or is listed as public', () => {
    expect(fileRoutes.filter(route => !PUBLIC_FILES.includes(route) && !groupOf(route)), 'Add the route to COST_GROUPS in server/utils/cost-groups.ts').toEqual([])
  })

  it('names no route that is gone', () => {
    const known = [...all.map(entry => entry.name), ...fileRoutes]
    expect(Object.keys(COST_GROUPS).filter(name => !known.includes(name))).toEqual([])
  })

  it('what no limit may stop is the reviewed list, with every write at the counter', () => {
    const free = signedIn.filter(entry => entry.method !== 'GET' && !accountRateLimit(groupOf(entry.name) as never, `/api${entry.path}`, entry.method)).map(entry => entry.name)
    expect(free.sort()).toEqual(NEVER_REFUSED)
    expect(all.filter(entry => entry.method !== 'GET' && entry.path.includes('/counter/')).map(entry => entry.name).filter(name => !NEVER_REFUSED.includes(name))).toEqual([])
  })

  it('finds a file route by its address, whatever the cafe, query or trailing slash', () => {
    expect(fileRouteCostGroup('POST', '/api/c/nuk/admin/media?x=1')).toBe('upload')
    expect(fileRouteCostGroup('POST', '/api/c/other/admin/media/photos/')).toBe('upload')
    expect(fileRouteCostGroup('GET', '/api/c/nuk/admin/media/photos/0191/source')).toBe('ordinary')
    expect(fileRouteCostGroup('POST', '/api/c/nuk/admin/assistant/chat')).toBe('message')
    expect(fileRouteCostGroup('GET', '/api/c/nuk/admin/media')).toBeUndefined()
    expect(fileRouteCostGroup('GET', '/api/health')).toBeUndefined()
  })
})

describe('limits per account and cost group', () => {
  const NUMBERS: Partial<Record<RateLimitBinding, number>> = { RATE_LIMIT_MY_ORDERS: 60, RATE_LIMIT_COUNTER: 600, RATE_LIMIT_REPORTS: 120, RATE_LIMIT_CONSOLE: 60, RATE_LIMIT_ACCOUNT_REQUESTS: 300, RATE_LIMIT_UPLOADS: 30, RATE_LIMIT_MESSAGES: 30 }

  /** One minute at the real numbers: `ask` answers whether the request got through. */
  function minute() {
    const limiters = Object.fromEntries(Object.entries(NUMBERS).map(([name, limit]) => [name, limiterOf(limit)]))
    return async (userId: string, name: string) => {
      const entry = all.find(found => found.name === name)
      const [method, path] = entry ? [entry.method, `/api${entry.path}`] : [name.split(' ')[0]!, `/api${name.split(' ')[1]!}`]
      const binding = accountRateLimit(groupOf(name) as never, path, method)
      return !binding || (await limiters[binding]!.limit({ key: userId })).success
    }
  }
  const allowed = async (ask: ReturnType<typeof minute>, userId: string, name: string, times: number) => {
    let passed = 0
    for (let i = 0; i < times; i++) if (await ask(userId, name)) passed++
    return passed
  }

  it('ordinary reads, saves and orders share 300 a minute; uploads and hand-sent messages have 30 each', async () => {
    const ask = minute()
    expect(await allowed(ask, 'a', 'admin.items.list', 200)).toBe(200)
    expect(await allowed(ask, 'a', 'admin.items.update', 200)).toBe(100)
    expect(await allowed(ask, 'a', 'shop.orders.cancel', 1)).toBe(0)
    expect(await allowed(ask, 'a', 'POST /c/{slug}/admin/media', 40)).toBe(30)
    expect(await allowed(ask, 'a', 'admin.telegram.destinations.test', 20)).toBe(20)
    expect(await allowed(ask, 'a', 'admin.khqr.test', 20)).toBe(10)
    expect(await allowed(ask, 'b', 'admin.items.update', 1)).toBe(1)
  })

  it('an account over every limit still pays, refunds, returns, marks sold out and pauses', async () => {
    const ask = minute()
    for (const name of ['admin.items.list', 'counter.orders.queue', 'admin.reports.summary']) await allowed(ask, 'a', name, 700)
    for (const name of NEVER_REFUSED) expect(await allowed(ask, 'a', name, 700), name).toBe(700)
  })

  it('the admin\'s work never uses up the counter\'s reads', async () => {
    const ask = minute()
    await allowed(ask, 'a', 'admin.items.list', 700)
    expect(await allowed(ask, 'a', 'counter.orders.get', 100)).toBe(100)
  })

  it('a tablet\'s minute reaches no limit, nor do twenty on one account', async () => {
    const ask = minute()
    // The queue every 10 s, sold out every 15 s, and three refreshes every 30 s: 16 requests.
    const tablet = { 'counter.orders.queue': 6, 'counter.soldOut.list': 4, 'counter.orders.finished': 2, 'counter.pause.get': 2, 'counter.session.get': 2 }
    for (let i = 0; i < 20; i++) for (const [name, times] of Object.entries(tablet)) expect(await allowed(ask, 'a', name, times)).toBe(times)
  })

  it('50 customers on one address in a rush are each counted alone', async () => {
    const ask = minute()
    const visit = { 'shop.me.get': 3, 'shop.orders.place': 2, 'shop.orders.get': 8, 'shop.orders.list': 6, 'shop.orders.cancel': 1 }
    for (let person = 0; person < 50; person++) for (const [name, times] of Object.entries(visit)) expect(await allowed(ask, `customer-${person}`, name, times)).toBe(times)
  })
})

describe('every signed-in route is counted', () => {
  let current: { user: Record<string, unknown>, session: { id: string, createdAt: Date } }
  let branchId: string
  let ownerId: string
  let asked: string[]

  const refuseAll = () => Object.fromEntries((['MY_ORDERS', 'COUNTER', 'REPORTS', 'CONSOLE', 'ACCOUNT_REQUESTS', 'UPLOADS', 'MESSAGES']).map(name => [`RATE_LIMIT_${name}`, {
    limit: async () => {
      asked.push(`RATE_LIMIT_${name}`)
      return { success: false }
    },
  }]))
  const down = async () => {
    throw new Error('limiter down')
  }
  const broken = () => Object.fromEntries(Object.keys(refuseAll()).map(name => [name, { limit: down }]))

  /** The account's own routes read the session after their input, so theirs must be valid. */
  const BODIES: Record<string, object> = {
    'account.confirm': { password: 'x' },
    'account.deleteAccount': { password: 'x' },
    'account.answerGuestOrders': { add: false },
    'cafeRequests.create': { cafeName: 'New', slug: 'new-cafe', branchName: 'First', timezone: 'Asia/Phnom_Penh', contactPhone: '+85512345678', note: null },
    'cafeRequests.withdraw': { version: 1 },
  }

  async function ask(entry: Entry, env: Record<string, unknown>) {
    asked = []
    const { handleApiRequest } = await import('#server/orpc/handler')
    const path = `/api${entry.path.replace('{slug}', 'nuk').replace('{branchId}', branchId).replace(/\{\w+\}/g, () => newId())}${entry.name === 'cafeRequests.slugAvailability' ? '?slug=new-cafe' : ''}`
    const event = { method: entry.method, path, context: { cloudflare: { env } }, headers: new Headers({ 'content-type': 'application/json', 'idempotency-key': newId() }), node: { req: Object.assign(Readable.from([Buffer.from(JSON.stringify(BODIES[entry.name] ?? {}))]), { url: path, method: entry.method, headers: {} }) } } as unknown as H3Event
    try {
      const response = await handleApiRequest(event)
      return response ? 'ok' : 'no route'
    }
    catch (error) {
      if (!isError(error)) return 'failed'
      return (error.data as { code?: string } | undefined)?.code ?? String(error.statusCode)
    }
  }

  beforeEach(async () => {
    for (const level of ['log', 'warn'] as const) vi.spyOn(console, level).mockImplementation(() => {})
    db = await createTestDb()
    await ensureTenant(db, TEST_TENANT, 'nuk')
    ownerId = (await createAdmin(db, 'owner@example.com')).userId
    branchId = newId()
    await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
    current = { user: { id: ownerId, email: 'owner@example.com', name: 'X', role: 'customer', emailVerified: true }, session: { id: 's1', createdAt: new Date() } }
    vi.stubGlobal('useDb', () => db)
    vi.stubGlobal('getUserSession', async () => current)
    vi.stubGlobal('getRouterParam', (event: H3Event, name: string) => event.context.params?.[name])
    vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(`https://cafe.example${event.path}`))
    vi.stubGlobal('getHeader', (event: H3Event, name: string) => event.headers.get(name) ?? undefined)
    vi.stubGlobal('setResponseHeader', () => {})
    vi.stubGlobal('createError', createError)
    const access = await import('#server/utils/access')
    for (const name of ['requireTenant', 'accountSession', 'workspaceSession', 'supportRequestOf'] as const) vi.stubGlobal(name, access[name])
    vi.stubGlobal('guestProofOf', async () => null)
    vi.stubGlobal('forgetGuestProof', async () => {})
    vi.stubGlobal('readIdParam', (await import('#server/utils/validation')).readIdParam)
    const telegram = await import('#server/utils/telegram')
    vi.stubGlobal('useTelegram', telegram.useTelegram)
    vi.stubGlobal('requireTelegram', telegram.requireTelegram)
    vi.stubGlobal('useBakong', async () => null)
    vi.stubGlobal('useRuntimeConfig', () => ({
      telegram: { botToken: '1:x', webhookSecret: 's'.repeat(40), botUsername: 'test_bot' },
      ai: { enabled: true, provider: 'anthropic', model: 'test', apiKey: 'test' },
      public: { sampleData: { enabled: true, environment: 'Test' }, studio: true, menuStudio: true },
    }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('each refuses an account over its limit, once; what no limit may stop asks no limiter', async () => {
    const wrong: string[] = []
    for (const entry of signedIn) {
      const code = await ask(entry, refuseAll())
      const free = NEVER_REFUSED.includes(entry.name)
      const expected = accountRateLimit(groupOf(entry.name) as never, `/api${entry.path}`, entry.method)
      const right = free ? code !== 'RATE_LIMITED' && !asked.length : code === 'RATE_LIMITED' && asked.length === 1 && asked[0] === expected
      if (!right) wrong.push(`${entry.name}: ${code}, asked ${asked.join(', ') || 'nobody'}`)
    }
    expect(wrong).toEqual([])
  })

  it('a missing or broken limiter lets each request through', async () => {
    for (const env of [{}, broken()]) {
      for (const name of ['admin.items.list', 'admin.cafe.update', 'shop.orders.place', 'admin.khqr.test', 'counter.orders.queue', 'account.sessions']) {
        expect(await ask(all.find(entry => entry.name === name)!, env), name).not.toBe('RATE_LIMITED')
      }
    }
  })

  it('a file route is counted by its address: an upload in its own limit', async () => {
    const event = (method: string, path: string) => ({ method, path, context: { cloudflare: { env: refuseAll() } } }) as unknown as H3Event
    asked = []
    await expect(enforceAccountRateLimit(event('POST', '/api/c/nuk/admin/media/photos'), ownerId)).rejects.toMatchObject({ statusCode: 429 })
    await expect(enforceAccountRateLimit(event('POST', '/api/c/nuk/admin/assistant/chat'), ownerId)).rejects.toMatchObject({ statusCode: 429 })
    expect(asked).toEqual(['RATE_LIMIT_UPLOADS', 'RATE_LIMIT_MESSAGES'])
  })
})
