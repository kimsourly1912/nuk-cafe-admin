import { beforeEach, describe, expect, it } from 'vitest'
import { rateLimit } from 'hub:db:schema'
import { createTestAuth, TEST_SITE } from '#server/tests/support/auth'
import { createTestDb } from '#server/tests/support/db'
import type { Db } from '#server/utils/batch'

// The configuration as `server/auth.config.ts` passes it, through the HTTP handler: nothing here
// turns the limits on.
let db: Db
let post: (path: string, address?: string, headers?: Record<string, string>) => Promise<number>

beforeEach(async () => {
  db = await createTestDb()
  const auth = createTestAuth(db)
  post = async (path, address, headers = {}) => (await auth.handler(new Request(`${TEST_SITE}/api/auth${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'origin': TEST_SITE, ...(address && { 'cf-connecting-ip': address }), ...headers },
    body: JSON.stringify({ email: 'dara@example.com', password: 'wrong password', code: '000000', token: 'none', newPassword: 'another password', currentPassword: 'wrong password' }),
  }))).status
})

async function refusedAfter(path: string, address: string, headers?: (n: number) => Record<string, string>) {
  for (let sent = 0; sent < 20; sent++) if (await post(path, address, headers?.(sent)) === 429) return sent
  return undefined
}

const LIMITS = [
  ['/sign-in/email', 5],
  ['/request-password-reset', 3],
  ['/reset-password', 5],
  ['/change-password', 5],
  ['/two-factor/verify-totp', 3],
  ['/two-factor/verify-backup-code', 3],
] as const

describe('sign-in limits (D103, D321)', () => {
  it.each(LIMITS)('%s is refused after %i tries from one address, and works from another', async (path, max) => {
    expect(await refusedAfter(path, '203.0.113.7')).toBe(max)
    expect(await post(path, '198.51.100.2')).not.toBe(429)
  })

  it.each(LIMITS)('%s counts only the address Cloudflare gives', async (path, max) => {
    expect(await refusedAfter(path, '203.0.113.7', n => ({ 'x-forwarded-for': `198.51.100.${n}`, 'x-real-ip': `198.51.100.${n}`, 'true-client-ip': `198.51.100.${n}` }))).toBe(max)
  })

  it.each(LIMITS)('%s: requests without an address share no count', async (path) => {
    for (let sent = 0; sent < 8; sent++) expect(await post(path)).not.toBe(429)
    expect(await post(path, 'not an address')).not.toBe(429)
    expect(await db.select().from(rateLimit)).toEqual([])
  })

  it('one IPv6 connection is one visitor', async () => {
    for (let n = 1; n <= 5; n++) expect(await post('/sign-in/email', `2001:db8::${n}`)).not.toBe(429)
    expect(await post('/sign-in/email', '2001:db8::6')).toBe(429)
    expect(await post('/sign-in/email', '2001:db8:0:1::1')).not.toBe(429)
  })

  it('a new guest is counted by RATE_LIMIT_GUESTS instead', async () => {
    for (let sent = 0; sent < 40; sent++) expect(await post('/sign-in/anonymous', '203.0.113.7')).toBe(200)
    expect(await db.select().from(rateLimit)).toEqual([])
  })
})
