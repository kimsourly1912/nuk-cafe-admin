import type { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '#server/utils/batch'
import { createAdmin, createTestDb, ensureTenant, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'

// Every kind of access check counts the signed-in reads (D321), before it reads the page's data.

let db: Db
vi.mock('#server/utils/db', () => ({ useDb: () => db }))
let userId: string
const refusals: string[] = []

function eventOf(path: string, method = 'GET') {
  const limit = async ({ key }: { key: string }) => {
    refusals.push(key)
    return { success: false }
  }
  const env = Object.fromEntries(['MY_ORDERS', 'COUNTER', 'REPORTS', 'CONSOLE'].map(name => [`RATE_LIMIT_${name}`, { limit }]))
  return { method, path, context: { cloudflare: { env } }, node: { req: { url: path, headers: {} } } } as unknown as H3Event
}

beforeEach(async () => {
  refusals.length = 0
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
  userId = (await createAdmin(db, 'owner@example.com')).userId
  vi.stubGlobal('getUserSession', async () => ({ user: { id: userId, email: 'owner@example.com', name: 'Owner' }, session: { id: 's1', createdAt: new Date() } }))
  vi.stubGlobal('getRouterParam', (_event: H3Event, name: string) => (name === 'slug' ? 'nuk' : undefined))
  vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(`https://cafe.example${event.path}`))
  vi.stubGlobal('setResponseHeader', () => {})
})

afterEach(() => vi.unstubAllGlobals())

describe('signed-in reads are counted per account', () => {
  it('the customer\'s, the cafe team\'s and the console\'s checks all refuse with 429', async () => {
    const access = await import('#server/utils/access')
    await expectApiError(() => access.requireCustomer(eventOf('/api/c/nuk/shop/orders')), 429, 'RATE_LIMITED')
    await expectApiError(() => access.requirePermission(eventOf('/api/c/nuk/admin/reports/today'), { report: ['read'] }), 429, 'RATE_LIMITED')
    await expectApiError(() => access.requirePlatformPermission(eventOf('/api/platform/health'), { tenant: ['read'] }), 429, 'RATE_LIMITED')
    expect(refusals).toEqual([userId, userId, userId])
  })

  it('a request without a cost group and a rule of its own isn\'t counted', async () => {
    const { requireCustomer } = await import('#server/utils/access')
    await requireCustomer(eventOf('/api/c/nuk/shop/orders', 'POST'))
    await requireCustomer(eventOf('/api/c/nuk/shop/orders/1'))
    expect(refusals).toEqual([])
  })
})
