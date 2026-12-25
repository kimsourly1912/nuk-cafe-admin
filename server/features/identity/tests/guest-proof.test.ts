import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { CUSTOMER_SIGN_IN_HEADER } from '#shared/utils/customer-sign-in'
import { session, user } from '#server/db/tables'
import { guestCookie, readGuestProof } from '#server/features/identity/guest-proof'
import { createTestAuth, sessionHeaders } from '#server/tests/support/auth'
import type { TestAuth } from '#server/tests/support/auth'
import { createTestDb } from '#server/tests/support/db'
import type { Db } from '#server/utils/batch'

// The proof that a browser held a guest's session (D317), through Better Auth's own endpoints: kept
// only by a sign-in on the customer site, never read from anything but a live guest's signed token.

let db: Db
let auth: TestAuth
let cookieName: string
const PASSWORD = 'the customer password'

beforeEach(async () => {
  db = await createTestDb()
  auth = createTestAuth(db)
  cookieName = (await guestCookie(auth)).name
  await auth.api.signUpEmail({ body: { email: 'dara@example.com', password: PASSWORD, name: 'Dara' } })
})

/** A browser: keeps the cookies each answer sets, drops the ones it clears. */
function browser() {
  const cookies = new Map<string, string>()
  return {
    cookies,
    guestCookie: () => cookies.has(cookieName) ? decodeURIComponent(cookies.get(cookieName)!) : undefined,
    headers: (customerSite: boolean) => new Headers({
      cookie: [...cookies].map(([name, value]) => `${name}=${value}`).join('; '),
      ...(customerSite && { [CUSTOMER_SIGN_IN_HEADER]: '1' }),
    }),
    receive(headers: Headers) {
      for (const cookie of headers.getSetCookie()) {
        const [pair] = cookie.split(';')
        const at = pair!.indexOf('=')
        if (/max-age=0/i.test(cookie)) cookies.delete(pair!.slice(0, at))
        else cookies.set(pair!.slice(0, at), pair!.slice(at + 1))
      }
    },
  }
}
type Browser = ReturnType<typeof browser>

async function asGuest(at: Browser) {
  const { headers, response } = await auth.api.signInAnonymous({ headers: at.headers(true), returnHeaders: true })
  at.receive(headers)
  return response!.user.id
}
async function signIn(at: Browser, customerSite: boolean, password = PASSWORD) {
  const { headers } = await auth.api.signInEmail({ body: { email: 'dara@example.com', password }, headers: at.headers(customerSite), returnHeaders: true })
  at.receive(headers)
}
const proofOf = (at: Browser) => readGuestProof(auth, at.guestCookie())
const sessionsOf = (userId: string) => db.$count(session, eq(session.userId, userId))

describe('the guest a browser held before signing in', () => {
  it('is kept, HttpOnly, by a sign-in and a sign-up on the customer site', async () => {
    const at = browser()
    const guestId = await asGuest(at)
    await signIn(at, true)
    expect(await proofOf(at)).toMatchObject({ guestId })

    const other = browser()
    const otherGuest = await asGuest(other)
    const { headers } = await auth.api.signUpEmail({ body: { email: 'new@example.com', password: PASSWORD, name: 'New' }, headers: other.headers(true), returnHeaders: true })
    expect(headers.getSetCookie().find(cookie => cookie.startsWith(cookieName))).toMatch(/HttpOnly/i)
    other.receive(headers)
    expect(await proofOf(other)).toMatchObject({ guestId: otherGuest })
  })

  it('is never kept by the admin, the counter or the console, which also forget an unanswered one', async () => {
    const at = browser()
    await asGuest(at)
    await signIn(at, false)
    expect(at.guestCookie()).toBeUndefined()

    const asked = browser()
    await asGuest(asked)
    await signIn(asked, true)
    expect(await proofOf(asked)).not.toBeNull()
    await signIn(asked, false)
    expect(asked.guestCookie()).toBeUndefined()
  })

  it('is forgotten when another account signs in over the first', async () => {
    const at = browser()
    await asGuest(at)
    await signIn(at, true)
    await signIn(at, true)
    expect(at.guestCookie()).toBeUndefined()
  })

  it('a wrong password keeps the guest signed in and sets nothing aside', async () => {
    const at = browser()
    const guestId = await asGuest(at)
    await expect(signIn(at, true, 'not the password')).rejects.toThrow()
    expect(at.guestCookie()).toBeUndefined()
    expect((await auth.api.getSession({ headers: at.headers(false) }))!.user.id).toBe(guestId)
  })

  it('stays through the two-step code', async () => {
    const setUp = await auth.api.signInEmail({ body: { email: 'dara@example.com', password: PASSWORD }, returnHeaders: true })
    const owner = sessionHeaders(setUp.headers)
    const enabled = await auth.api.enableTwoFactor({ headers: owner, body: { password: PASSWORD, method: 'totp' } })
    if (enabled.method !== 'totp') throw new Error('expected TOTP')
    await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.email, 'dara@example.com'))

    const at = browser()
    const guestId = await asGuest(at)
    await signIn(at, true)
    // The password step ended the guest's cookie; the code finds only the challenge.
    expect(await auth.api.getSession({ headers: at.headers(false) })).toBeNull()
    const { headers } = await auth.api.verifyBackupCode({ body: { code: enabled.backupCodes[0]! }, headers: at.headers(false), returnHeaders: true })
    at.receive(headers)
    expect((await auth.api.getSession({ headers: at.headers(false) }))!.user.email).toBe('dara@example.com')
    expect(await proofOf(at)).toMatchObject({ guestId })
  })

  it('ends with the account\'s session at sign-out', async () => {
    const at = browser()
    const guestId = await asGuest(at)
    await signIn(at, true)
    expect(await sessionsOf(guestId)).toBe(1)
    const { headers } = await auth.api.signOut({ headers: at.headers(true), returnHeaders: true })
    at.receive(headers)
    expect(at.guestCookie()).toBeUndefined()
    expect(await sessionsOf(guestId)).toBe(0)
  })

  it('is refused unless it is a live guest\'s signed session', async () => {
    const at = browser()
    const guestId = await asGuest(at)
    await signIn(at, true)
    const value = at.guestCookie()!
    const [token] = value.split('.')
    const [account] = await db.select({ token: session.token }).from(session).innerJoin(user, eq(user.id, session.userId)).where(eq(user.email, 'dara@example.com')).limit(1)

    expect(await readGuestProof(auth, undefined)).toBeNull()
    // An id, a token without its signature, another token under this signature.
    expect(await readGuestProof(auth, guestId)).toBeNull()
    expect(await readGuestProof(auth, token)).toBeNull()
    expect(await readGuestProof(auth, value.replace(token!, account!.token))).toBeNull()
    // The account's own signed session is no guest.
    const own = [...at.cookies].find(([name]) => name.endsWith('session_token'))![1]
    expect(await readGuestProof(auth, decodeURIComponent(own))).toBeNull()

    await db.update(session).set({ expiresAt: new Date(0) }).where(eq(session.userId, guestId))
    expect(await readGuestProof(auth, value)).toBeNull()
  })
})
