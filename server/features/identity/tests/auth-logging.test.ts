import { inspect } from 'node:util'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { user } from '#server/db/tables'
import { createTestAuth, sessionHeaders, TEST_SITE } from '#server/tests/support/auth'
import type { TestAuth } from '#server/tests/support/auth'
import { createTestDb } from '#server/tests/support/db'
import type { Db } from '#server/utils/batch'
import { log } from '#server/utils/log'

/** What Better Auth writes to the logs: through `log`, and of a failed query never its values. */

const EMAIL = 'dara@private.example'
const PASSWORD = 'a-long-password-1'

let db: Db
let auth: TestAuth
let lines: string[]

const ask = (path: string, body?: object, headers = new Headers()) => {
  headers.set('origin', TEST_SITE)
  if (body) headers.set('content-type', 'application/json')
  return auth.handler(new Request(`${TEST_SITE}/api/auth${path}`, { method: body ? 'POST' : 'GET', headers, body: body && JSON.stringify(body) }))
}
/** Every query on this table fails from here on. */
async function breakTable(table: string) {
  await db.run(sql`pragma foreign_keys=off`)
  await db.run(sql.raw(`alter table "${table}" rename to "gone"`))
}

beforeEach(async () => {
  db = await createTestDb()
  auth = createTestAuth(db)
  lines = []
  // Every argument, as the console prints it: an error's own fields too.
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(one => typeof one === 'string' ? one : inspect(one, { depth: 10 })).join(' ')))
  }
})
afterEach(() => vi.restoreAllMocks())

describe('a query that fails inside Better Auth', () => {
  it.each([
    ['user', '/sign-in/email', { email: EMAIL, password: PASSWORD }],
    ['account', '/sign-in/email', { email: EMAIL, password: PASSWORD }],
    ['session', '/sign-in/email', { email: EMAIL, password: PASSWORD }],
    ['account', '/sign-up/email', { email: 'sok@private.example', password: PASSWORD, name: 'Sok' }],
    ['verification', '/request-password-reset', { email: EMAIL }],
  ])('on "%s" at %s goes to our error handler, and no value is logged', async (table, path, body) => {
    expect((await ask('/sign-up/email', { email: EMAIL, password: PASSWORD, name: 'Dara' })).status).toBe(200)
    const [account] = await db.select().from(user)
    await breakTable(table)
    lines = []
    const error = await ask(path, body).then(() => undefined, (one: unknown) => one)
    expect(error).toMatchObject({ query: expect.stringContaining(`"${table}"`), params: expect.any(Array) })
    // What `server/error-handler.ts` does with it.
    log('error', 'Unhandled error', { error })
    const all = lines.join('\n')
    expect(all).toContain(`no such table: ${table}`)
    const values = (error as { params: unknown[] }).params.filter(value => typeof value === 'string' && value.length > 5) as string[]
    expect(values.length).toBeGreaterThan(0)
    for (const value of [...values, account!.id, 'private.example']) expect(all).not.toContain(value)
    // Every line is one of ours: JSON.
    for (const line of lines) expect(() => JSON.parse(line), line).not.toThrow()
  })

  it('is logged when Better Auth answers it itself with a 500', async () => {
    const signedUp = await ask('/sign-up/email', { email: EMAIL, password: PASSWORD, name: 'Dara' })
    const { token } = await signedUp.json() as { token: string }
    await breakTable('session')
    lines = []
    const response = await ask('/get-session', undefined, sessionHeaders(signedUp.headers))
    expect(response.status).toBe(500)
    expect(await response.text()).not.toContain(token)
    const written = lines.map(line => JSON.parse(line) as { message: string })
    expect(written.map(line => line.message)).toEqual(expect.arrayContaining(['Better Auth: INTERNAL_SERVER_ERROR', 'Better Auth: APIError']))
    expect(lines.join('\n')).toContain('no such table: session')
    expect(lines.join('\n')).not.toContain(token)
  })
})

it('keeps Better Auth\'s own refusals as its answers', async () => {
  const response = await ask('/sign-in/email', { email: EMAIL, password: PASSWORD })
  expect(response.status).toBe(401)
  expect(await response.json()).toMatchObject({ code: 'INVALID_EMAIL_OR_PASSWORD' })
  expect(lines.map(line => JSON.parse(line))).toEqual([expect.objectContaining({ level: 'warn', message: 'Better Auth: User not found' })])
})
