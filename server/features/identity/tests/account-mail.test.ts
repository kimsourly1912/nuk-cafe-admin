import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { verification } from '#server/db/tables'
import { accountMailStatements } from '#server/features/identity/account-mail.repository'
import { MAIL_KINDS, verificationMail } from '#server/features/identity/identity.mail'
import { outboxMessages } from '#server/features/platform/platform.schema'
import { createTestAuth, TEST_SITE } from '#server/tests/support/auth'
import type { TestAuth } from '#server/tests/support/auth'
import { createTestDb } from '#server/tests/support/db'
import { interleavedBatch } from '#server/tests/support/interleave'
import { tryGuardedBatch } from '#server/utils/batch'
import type { Db } from '#server/utils/batch'

/** Account emails per receiver (D327), through Better Auth's own handler as the pages call it. */

const EMAIL = 'dara@example.com'
const PASSWORD = 'a long enough password'

let db: Db
let auth: TestAuth

async function post(path: string, body: Record<string, unknown>, on = auth) {
  const response = await on.handler(new Request(`${TEST_SITE}/api/auth${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'origin': TEST_SITE }, body: JSON.stringify(body),
  }))
  return { status: response.status, body: await response.json() as Record<string, unknown> }
}
const signUp = (email = EMAIL) => post('/sign-up/email', { name: 'Dara', email, password: PASSWORD })
const askReset = (email = EMAIL, on = auth) => post('/request-password-reset', { email, redirectTo: '/reset-password' }, on)
const askConfirm = (email = EMAIL) => post('/send-verification-email', { email, callbackURL: '/email-verified' })

async function mails(kind?: string, to?: string) {
  const rows = (await db.select().from(outboxMessages)).map(row => ({ kind: row.kind, ...row.payload as { to: string, url: string } }))
  return rows.filter(row => (!kind || row.kind === kind) && (!to || row.to === to))
}

it('the confirmation fits someone who signed up to order and someone who asked for a cafe (D338)', () => {
  const { text, html } = verificationMail(EMAIL, 'https://app.test/verify', 'Angder')
  for (const body of [text, html]) {
    expect(body).toContain('to finish setting up your account')
    expect(body).not.toMatch(/order/i)
  }
})

beforeEach(async () => {
  db = await createTestDb()
  auth = createTestAuth(db)
  expect((await signUp()).status).toBe(200)
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('account emails to one address', () => {
  it('are at most 3 password resets an hour; the 4th answers the same and sends nothing', async () => {
    const answers = []
    for (let i = 0; i < 4; i++) answers.push(await askReset())
    expect(await mails(MAIL_KINDS.resetPassword)).toHaveLength(3)
    expect(answers[3]).toEqual(answers[0])
    // Nor different from an address without an account.
    expect(answers[3]).toEqual(await askReset('nobody@example.com'))
  })

  it('every link sent in the hour works: a new request cancels none', async () => {
    for (let i = 0; i < 4; i++) await askReset()
    const tokens = (await mails(MAIL_KINDS.resetPassword)).map(mail => new URL(mail.url).pathname.split('/').at(-1)!)
    expect(new Set(tokens).size).toBe(3)
    for (const [i, token] of tokens.entries()) expect((await post('/reset-password', { token, newPassword: `another password ${i}` })).status).toBe(200)
  })

  it('count sign-up\'s own confirmation email, apart from the resets', async () => {
    const answers = []
    for (let i = 0; i < 3; i++) answers.push(await askConfirm())
    expect(await mails(MAIL_KINDS.verifyEmail)).toHaveLength(3)
    expect(answers[2]).toEqual(answers[0])
    expect(answers[2]!.status).toBe(200)
    await askReset()
    expect(await mails(MAIL_KINDS.resetPassword)).toHaveLength(1)
  })

  it('count one address whatever its case, and each address alone', async () => {
    await signUp('sokha@example.com')
    for (const email of ['Dara@Example.com', 'DARA@EXAMPLE.COM', 'dara@example.com', 'daRa@example.com']) await askReset(email)
    expect(await mails(MAIL_KINDS.resetPassword, EMAIL)).toHaveLength(3)
    await askReset('sokha@example.com')
    expect(await mails(MAIL_KINDS.resetPassword, 'sokha@example.com')).toHaveLength(1)
    // Better Auth looks accounts up in lower case; the count doesn't rely on it.
    const queue = async (to: string) => tryGuardedBatch(db, await accountMailStatements(db, 'secret', { kind: 'test', to, url: TEST_SITE }, new Date()))
    expect([await queue('A@example.com'), await queue('a@EXAMPLE.com'), await queue('a@example.com'), await queue('A@Example.com')]).toEqual([true, true, true, false])
  })

  it('two at once for the last place: one is sent, and both answer the same', async () => {
    await askReset()
    await askReset()
    let inner: Awaited<ReturnType<typeof askReset>> | undefined
    const racing = createTestAuth(interleavedBatch(db, sql => sql.startsWith('insert into "verification"'), async () => {
      inner = await askReset()
    }))
    const outer = await askReset(EMAIL, racing)
    expect(inner).toBeDefined()
    expect(outer).toEqual(inner)
    expect(await mails(MAIL_KINDS.resetPassword)).toHaveLength(3)
  })

  it('start again after an hour', async () => {
    for (let i = 0; i < 4; i++) await askReset()
    vi.useFakeTimers({ now: Date.now() + 60 * 60 * 1000 + 1000, toFake: ['Date'] })
    await askReset()
    expect(await mails(MAIL_KINDS.resetPassword)).toHaveLength(4)
  })

  it('are counted without a readable address, and logged without one', async () => {
    const lines: string[] = []
    vi.spyOn(console, 'log').mockImplementation((line: string) => {
      lines.push(line)
    })
    for (let i = 0; i < 4; i++) await askReset()
    const counts = (await db.select().from(verification)).filter(row => row.identifier.startsWith('account-mail:'))
    expect(counts).toHaveLength(4)
    expect(JSON.stringify(counts).toLowerCase()).not.toContain('dara')
    const line = lines.find(text => text.includes('hourly limit'))
    expect(JSON.parse(line!)).toMatchObject({ level: 'info', kind: MAIL_KINDS.resetPassword })
    expect(lines.join().toLowerCase()).not.toContain('dara')
  })
})
