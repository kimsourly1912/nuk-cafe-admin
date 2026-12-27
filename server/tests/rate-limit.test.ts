import { describe, expect, it } from 'vitest'
import type { RateLimiter } from '#server/utils/rate-limit'
import { accountRateLimit, checkAccountRateLimit, checkRateLimit, enforceAccountRateLimit, RATE_LIMIT_RULES, rateLimited, rateLimitPath, rateLimitRule } from '#server/utils/rate-limit'

/** Allows `limit` calls per key, like Cloudflare's binding within one period. */
function fakeLimiter(limit: number) {
  const counts = new Map<string, number>()
  const keys: string[] = []
  const limiter: RateLimiter = {
    limit: async ({ key }) => {
      keys.push(key)
      const count = (counts.get(key) ?? 0) + 1
      counts.set(key, count)
      return { success: count <= limit }
    },
  }
  return { limiter, keys }
}

describe('public API rate limits (D121)', () => {
  it('the quote has its own, smaller limit; other public routes share the general one', async () => {
    const quote = fakeLimiter(2)
    const general = fakeLimiter(100)
    const limiters = { RATE_LIMIT_QUOTE: quote.limiter, RATE_LIMIT_PUBLIC: general.limiter }
    const request = (path: string) => checkRateLimit({ path, address: '203.0.113.7', limiters })

    expect(await request('/api/c/nuk/public/checkout/quote')).toEqual({ checked: true, limited: null })
    expect(await request('/api/c/nuk/public/checkout/quote')).toEqual({ checked: true, limited: null })
    expect(await request('/api/c/nuk/public/checkout/quote')).toEqual({ checked: true, limited: 'RATE_LIMIT_QUOTE' })
    // The menu still loads for the same address.
    expect(await request('/api/c/nuk/public/menu')).toEqual({ checked: true, limited: null })
    expect(quote.keys).toEqual(['203.0.113.7', '203.0.113.7', '203.0.113.7'])
    expect(general.keys).toEqual(['203.0.113.7'])
  })

  it('counts per address: another visitor isn\'t limited by the first', async () => {
    const quote = fakeLimiter(1)
    const limiters = { RATE_LIMIT_QUOTE: quote.limiter }
    await checkRateLimit({ path: '/api/public/checkout/quote', address: '203.0.113.7', limiters })
    expect((await checkRateLimit({ path: '/api/public/checkout/quote', address: '203.0.113.7', limiters })).limited).toBe('RATE_LIMIT_QUOTE')
    expect((await checkRateLimit({ path: '/api/public/checkout/quote', address: '198.51.100.2', limiters })).limited).toBeNull()
  })

  it('checks nothing without a binding (dev server, tests), without an address, or outside the public API', async () => {
    const general = fakeLimiter(0)
    expect(await checkRateLimit({ path: '/api/public/menu', address: '203.0.113.7', limiters: {} })).toEqual({ checked: false, limited: null })
    expect(await checkRateLimit({ path: '/api/public/menu', address: undefined, limiters: { RATE_LIMIT_PUBLIC: general.limiter } })).toEqual({ checked: false, limited: null })
    expect(await checkRateLimit({ path: '/api/c/nuk/shop/orders', address: '203.0.113.7', limiters: { RATE_LIMIT_PUBLIC: general.limiter } })).toEqual({ checked: false, limited: null })
    expect(general.keys).toEqual([])
  })

  it('the quote rule comes before the general prefix, so it wins over it', () => {
    const prefixes = RATE_LIMIT_RULES.map(rule => rule.prefix)
    expect(prefixes.indexOf('/api/public/checkout/quote')).toBeLessThan(prefixes.indexOf('/api/public/'))
    expect(prefixes.every(prefix => prefix.startsWith('/api/public/') || ['/c/', '/media/', '/api/auth/sign-in/anonymous', '/api/tables/', '/api/cafes/', '/api/client-errors', '/api/password-ranges/', '/api/account/providers', '/api/shop/orders', '/api/me/delete-account', '/api/me/confirm', '/api/me/cafe-requests', '/api/me/cafe-requests/slug-availability'].includes(prefix))).toBe(true)
  })

  it('deleting an account has its own small limit (D237); only its POST counts', async () => {
    const accounts = fakeLimiter(1)
    const limiters = { RATE_LIMIT_ACCOUNT: accounts.limiter }
    const remove = () => checkRateLimit({ path: '/api/me/delete-account', method: 'POST', address: '203.0.113.7', limiters })
    expect(await remove()).toEqual({ checked: true, limited: null })
    expect(await remove()).toEqual({ checked: true, limited: 'RATE_LIMIT_ACCOUNT' })
    expect(await checkRateLimit({ path: '/api/me/cafes', method: 'GET', address: '203.0.113.7', limiters })).toEqual({ checked: false, limited: null })
  })

  it('confirming it\'s you shares the account limit (D246); only its POST counts', () => {
    expect(rateLimitRule('/api/me/confirm', 'POST')?.binding).toBe('RATE_LIMIT_ACCOUNT')
    expect(rateLimitRule('/api/me/confirm', 'GET')).toBeUndefined()
    // Asking for a cafe (D288): the POST only; reading one's own requests isn't limited.
    expect(rateLimitRule('/api/me/cafe-requests', 'POST')?.binding).toBe('RATE_LIMIT_ACCOUNT')
    expect(rateLimitRule('/api/me/cafe-requests', 'GET')).toBeUndefined()
    expect(rateLimitRule('/api/me/cafe-requests/slug-availability', 'GET')?.binding).toBe('RATE_LIMIT_PUBLIC')
  })

  it('placing an order has its own limit (D156); the order page polling its order never counts', async () => {
    const orders = fakeLimiter(1)
    const limiters = { RATE_LIMIT_ORDERS: orders.limiter }
    const place = () => checkRateLimit({ path: '/api/c/nuk/shop/orders', method: 'POST', address: '203.0.113.7', limiters })
    expect(await place()).toEqual({ checked: true, limited: null })
    expect(await place()).toEqual({ checked: true, limited: 'RATE_LIMIT_ORDERS' })
    expect(await checkRateLimit({ path: '/api/c/nuk/shop/orders/0191', method: 'GET', address: '203.0.113.7', limiters })).toEqual({ checked: false, limited: null })
    expect(await checkRateLimit({ path: '/api/c/nuk/shop/orders', method: 'GET', address: '203.0.113.7', limiters })).toEqual({ checked: false, limited: null })
    expect(orders.keys).toHaveLength(2)
  })

  it('counts every cafe\'s public routes and the table scan by one address (D140)', async () => {
    expect(rateLimitPath('/api/c/nuk/public/menu')).toBe('/api/public/menu')
    expect(rateLimitPath('/api/c/brown-bean/public/checkout/quote')).toBe('/api/public/checkout/quote')
    expect(rateLimitPath('/api/public/menu')).toBe('/api/public/menu')
    expect(rateLimitPath('/api/c/nuk')).toBe('/api/c/nuk')
    const general = fakeLimiter(2)
    const limiters = { RATE_LIMIT_PUBLIC: general.limiter }
    const request = (path: string) => checkRateLimit({ path, address: '203.0.113.7', limiters })
    expect((await request('/api/c/nuk/public/menu')).limited).toBeNull()
    expect((await request('/api/tables/abc')).limited).toBeNull()
    // A second cafe's address doesn't start a fresh count.
    expect((await request('/api/c/other/public/menu')).limited).toBe('RATE_LIMIT_PUBLIC')
  })

  it('order actions do not consume creation slots; query/trailing slash forms still count', async () => {
    const orders = fakeLimiter(2)
    const limiters = { RATE_LIMIT_ORDERS: orders.limiter }
    const request = (path: string) => checkRateLimit({ path, method: 'POST', address: '203.0.113.7', limiters })
    for (const path of ['/api/c/nuk/shop/orders/0191/cancel', '/api/c/nuk/shop/orders/0191/telegram', '/api/c/nuk/shop/orders-other']) {
      expect((await request(path)).checked).toBe(false)
    }
    expect((await request('/api/c/nuk/shop/orders?retry=1')).limited).toBeNull()
    expect((await request('/api/c/other/shop/orders/')).limited).toBeNull()
    expect((await request('/api/c/nuk/shop/orders')).limited).toBe('RATE_LIMIT_ORDERS')
    expect(orders.keys).toHaveLength(3)
  })

  it('a simulated shared connection can browse and quote while health, callbacks and polling stay outside the rules', async () => {
    const general = fakeLimiter(600)
    const quote = fakeLimiter(120)
    const orders = fakeLimiter(20)
    const limiters = { RATE_LIMIT_PUBLIC: general.limiter, RATE_LIMIT_QUOTE: quote.limiter, RATE_LIMIT_ORDERS: orders.limiter }
    for (let person = 0; person < 50; person++) {
      for (const [path, method] of [['/api/c/nuk/public/menu', 'GET'], ['/api/c/nuk/public/checkout/quote', 'POST']] as const) {
        expect((await checkRateLimit({ path, method, address: '203.0.113.7', limiters })).limited).toBeNull()
      }
    }
    for (const path of ['/api/health', '/api/webhooks/telegram', '/api/c/nuk/shop/orders/0191', '/api/c/nuk/counter/branch/queue']) {
      expect((await checkRateLimit({ path, method: 'GET', address: '203.0.113.7', limiters })).checked).toBe(false)
    }
    expect(orders.keys).toEqual([])
  })

  it('keeps browser reports and public menu requests on independent budgets (D149)', async () => {
    const general = fakeLimiter(1)
    const reports = fakeLimiter(1)
    const limiters = { RATE_LIMIT_PUBLIC: general.limiter, RATE_LIMIT_CLIENT_ERRORS: reports.limiter }
    const report = (address: string) => checkRateLimit({ path: '/api/client-errors', method: 'POST', address, limiters })
    const menu = (address: string) => checkRateLimit({ path: '/api/c/nuk/public/menu', address, limiters })
    expect(await report('203.0.113.7')).toEqual({ checked: true, limited: null })
    expect((await report('203.0.113.7')).limited).toBe('RATE_LIMIT_CLIENT_ERRORS')
    expect(await menu('203.0.113.7')).toEqual({ checked: true, limited: null })
    expect(await menu('198.51.100.2')).toEqual({ checked: true, limited: null })
    expect((await menu('198.51.100.2')).limited).toBe('RATE_LIMIT_PUBLIC')
    expect(await report('198.51.100.2')).toEqual({ checked: true, limited: null })
    expect(rateLimitRule('/api/client-errors', 'GET')).toBeUndefined()
    expect(rateLimitRule('/api/client-errors/other', 'POST')).toBeUndefined()
  })

  it('the leaked-password ranges share the public limit (D210)', async () => {
    const general = fakeLimiter(1)
    const limiters = { RATE_LIMIT_PUBLIC: general.limiter }
    expect((await checkRateLimit({ path: '/api/password-ranges/5BAA6', address: '203.0.113.7', limiters })).limited).toBeNull()
    expect((await checkRateLimit({ path: '/api/password-ranges/21BD1', address: '203.0.113.7', limiters })).limited).toBe('RATE_LIMIT_PUBLIC')
  })

  it('refuses with 429 RATE_LIMITED and a message safe to show', () => {
    const error = rateLimited()
    expect(error.statusCode).toBe(429)
    expect(error.data).toEqual({ code: 'RATE_LIMITED', message: 'Too many requests from your connection. Wait a minute and try again.' })
  })

  it('pages, photos and new guests each have their own limit (D321)', async () => {
    expect(rateLimitRule('/c/nuk?item=1', 'GET')?.binding).toBe('RATE_LIMIT_PAGES')
    expect(rateLimitRule('/c/nuk/_payload.json', 'GET')?.binding).toBe('RATE_LIMIT_PAGES')
    expect(rateLimitRule('/media/t/1/menu/2.webp', 'GET')?.binding).toBe('RATE_LIMIT_MEDIA')
    expect(rateLimitRule('/api/auth/sign-in/anonymous', 'POST')?.binding).toBe('RATE_LIMIT_GUESTS')
    expect(rateLimitRule('/api/auth/sign-in/email', 'POST')).toBeUndefined()
    expect(rateLimitRule('/api/health', 'GET')).toBeUndefined()
    expect(rateLimitRule('/api/webhooks/telegram', 'POST')).toBeUndefined()
  })

  it('one IPv6 connection is one visitor, and a malformed address is nobody', async () => {
    const orders = fakeLimiter(1)
    const place = (address: string) => checkRateLimit({ path: '/api/c/nuk/shop/orders', method: 'POST', address, limiters: { RATE_LIMIT_ORDERS: orders.limiter } })
    expect((await place('2001:db8::1')).limited).toBeNull()
    expect((await place('2001:db8::2')).limited).toBe('RATE_LIMIT_ORDERS')
    expect((await place('2001:db8:0:1::1')).limited).toBeNull()
    expect(await place('unknown')).toEqual({ checked: false, limited: null })
  })
})

describe('limits per account (D321)', () => {
  it.each([
    ['/api/c/nuk/shop/orders?page=2', 'RATE_LIMIT_MY_ORDERS'],
    ['/api/c/nuk/counter/b1/orders', 'RATE_LIMIT_COUNTER'],
    ['/api/c/nuk/counter/b1/orders/finished', 'RATE_LIMIT_COUNTER'],
    ['/api/c/nuk/counter/b1/sold-out', 'RATE_LIMIT_COUNTER'],
    ['/api/c/nuk/admin/reports/today', 'RATE_LIMIT_REPORTS'],
    ['/api/c/nuk/admin/reports/orders.csv?from=2026-01-01', 'RATE_LIMIT_REPORTS'],
    ['/api/c/nuk/counter/b1/reports/summary', 'RATE_LIMIT_REPORTS'],
    ['/api/platform/activity', 'RATE_LIMIT_CONSOLE'],
    ['/api/platform/health', 'RATE_LIMIT_CONSOLE'],
  ])('%s counts in %s', (path, binding) => {
    // A route's own rule wins over its cost group's limit (cost-groups.test.ts).
    expect(accountRateLimit('ordinary', path, 'GET')).toBe(binding)
    expect(accountRateLimit('counter', path, 'POST')).toBeUndefined()
  })

  it.each(['/api/c/nuk/shop/orders/0191', '/api/c/nuk/counter/b1/orders/0191', '/api/c/nuk/counter/me', '/api/health'])('%s has no rule of its own', path => expect(accountRateLimit(undefined, path, 'GET')).toBeUndefined())

  it('two staff on one address have a count each', async () => {
    const counter = fakeLimiter(1)
    const read = (userId: string) => checkAccountRateLimit({ group: 'counter', path: '/api/c/nuk/counter/b1/orders', method: 'GET', userId, limiters: { RATE_LIMIT_COUNTER: counter.limiter } })
    expect((await read('sophea')).limited).toBeNull()
    expect((await read('dara')).limited).toBeNull()
    expect((await read('sophea')).limited).toBe('RATE_LIMIT_COUNTER')
  })

  it('a request is counted once, however many access checks it passes', async () => {
    const counter = fakeLimiter(9)
    const event = { path: '/api/c/nuk/counter/b1/orders', method: 'GET', context: { cloudflare: { env: { RATE_LIMIT_COUNTER: counter.limiter } } } }
    await enforceAccountRateLimit(event as never, 'sophea')
    await enforceAccountRateLimit(event as never, 'sophea')
    expect(counter.keys).toEqual(['sophea'])
  })
})
