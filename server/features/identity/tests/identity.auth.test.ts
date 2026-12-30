import { eq, like } from 'drizzle-orm'
import { betterAuth } from 'better-auth'
import { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as authSchema from '#auth/schema'
import { session as sessionTable } from '#server/db/tables'
import { identityAuthOptions } from '#server/features/identity/identity.auth'
import { seedFirstOwner } from '#server/features/identity/staff.service'
import { auditEvents } from '#server/features/platform/platform.schema'
import { seedTenant } from '#server/features/tenants'
import { createTestAuth, sessionHeaders, signIn, TEST_SITE as SITE } from '#server/tests/support/auth'
import type { TestAuth as Auth } from '#server/tests/support/auth'
import { createTestDb } from '#server/tests/support/db'
import type { Db } from '#server/utils/batch'

// Our Better Auth configuration against the real migration (server/db/migrations).
let db: Db
let auth: Auth
let accounts = 0

beforeEach(async () => {
  db = await createTestDb()
  auth = createTestAuth(db)
})

/** Signs up a new account and returns its id and the headers of its session. */
async function signUp(body: Record<string, unknown> = {}) {
  const email = `person${++accounts}@example.com`
  const { headers, response } = await auth.api.signUpEmail({
    body: { email, password: 'a long enough password', name: 'Person', ...body } as never,
    returnHeaders: true,
  })
  return { userId: response.user.id, headers: sessionHeaders(headers) }
}

async function makeSuperadmin(userId: string) {
  await db.update(authSchema.user).set({ role: 'superadmin' }).where(eq(authSchema.user.id, userId))
}

async function userRow(userId: string) {
  const rows = await db.select().from(authSchema.user).where(eq(authSchema.user.id, userId))
  return rows[0]!
}

describe('accounts', () => {
  it('signs everyone up as a customer who needs no password change', async () => {
    const { userId } = await signUp()
    const row = await userRow(userId)
    expect(row.role).toBe('customer')
    expect(row.mustChangePassword).toBe(false)
  })

  it('ignores a sign-up that tries to set its own flags', async () => {
    // `input: false`: Better Auth drops the field instead of refusing the request.
    const { userId } = await signUp({ mustChangePassword: true })
    expect((await userRow(userId)).mustChangePassword).toBe(false)
  })

  it('never lets a sign-up choose its role', async () => {
    const attempt = signUp({ role: 'admin' }).then(({ userId }) => userRow(userId))
    // Either refused or ignored; never an admin.
    const row = await attempt.catch(() => undefined)
    expect(row?.role ?? 'refused').not.toBe('admin')
  })

  it('lets the server create a staff account that must change its password', async () => {
    const { user } = await auth.api.createUser({
      body: { email: 'new.staff@example.com', password: 'a temporary password', name: 'New Staff', data: { mustChangePassword: true, emailVerified: true } },
    })
    const row = await userRow(user.id)
    expect(row).toMatchObject({ role: 'customer', mustChangePassword: true, emailVerified: true })
  })

  it('keeps sessions for 90 days (D286)', async () => {
    const { headers } = await signUp()
    const session = await auth.api.getSession({ headers })
    const days = (session!.session.expiresAt.getTime() - Date.now()) / 86_400_000
    expect(days).toBeGreaterThan(89.99)
    expect(days).toBeLessThanOrEqual(90)
  })

  it('renews a session still in use: 90 days from the last visit (D286)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const { headers } = await signUp()
      const signedIn = (await auth.api.getSession({ headers }))!
      vi.setSystemTime(Date.now() + 60 * 86_400_000)
      const renewed = (await auth.api.getSession({ headers }))!
      expect(renewed.session.id).toBe(signedIn.session.id)
      const days = (renewed.session.expiresAt.getTime() - Date.now()) / 86_400_000
      expect(days).toBeGreaterThan(89.99)
    }
    finally {
      vi.useRealTimers()
    }
  })

  it('never shows the browser Keep me signed in, and a new session doesn\'t have it (D286)', async () => {
    const { headers } = await signUp()
    const current = (await auth.api.getSession({ headers }))!
    expect(current.session).not.toHaveProperty('keepSignedIn')
    const [row] = await db.select({ keepSignedIn: sessionTable.keepSignedIn }).from(sessionTable).where(eq(sessionTable.id, current.session.id))
    expect(row?.keepSignedIn).toBe(false)
  })

  it('trusts only the site origin', () => {
    expect(identityAuthOptions({ db, siteUrl: 'https://cafe.example/some/path' }).trustedOrigins).toEqual([SITE])
    expect(identityAuthOptions({ db }).trustedOrigins).toEqual([])
  })
})

describe('temporary password', () => {
  async function staffOnTemporaryPassword() {
    const tenant = await seedTenant(db, { name: 'NUK Cafe', slug: 'nuk' })
    const created = await seedFirstOwner(db, tenant.id, { name: 'Owner', email: 'owner@example.com' })
    const headers = await signIn(auth, 'owner@example.com', created!.temporaryPassword!)
    return { userId: created!.staff.id, password: created!.temporaryPassword!, headers }
  }

  it('is cleared once its owner changes it', async () => {
    const staff = await staffOnTemporaryPassword()
    await auth.api.changePassword({ body: { currentPassword: staff.password, newPassword: 'a brand new password', revokeOtherSessions: true }, headers: staff.headers })
    expect((await userRow(staff.userId)).mustChangePassword).toBe(false)
  })

  it('can\'t be chosen again as the new password: it stays temporary', async () => {
    const staff = await staffOnTemporaryPassword()
    await expect(auth.api.changePassword({ body: { currentPassword: staff.password, newPassword: staff.password }, headers: staff.headers }))
      .rejects.toMatchObject({ body: { code: 'PASSWORD_UNCHANGED' } })
    expect((await userRow(staff.userId)).mustChangePassword).toBe(true)
  })

  it('stays when the change fails', async () => {
    const staff = await staffOnTemporaryPassword()
    await expect(auth.api.changePassword({ body: { currentPassword: 'wrong password', newPassword: 'a brand new password' }, headers: staff.headers })).rejects.toThrow()
    expect((await userRow(staff.userId)).mustChangePassword).toBe(true)
  })

  describe('with the emailed reset link', () => {
    async function resetToken(email: string) {
      await auth.api.requestPasswordReset({ body: { email, redirectTo: `${SITE}/reset-password` } })
      const links = await db.select().from(authSchema.verification)
      return links.map(row => row.identifier).filter(id => id.startsWith('reset-password:')).at(-1)!.replace('reset-password:', '')
    }
    const passwordHash = async (userId: string) => (await db.select().from(authSchema.account).where(eq(authSchema.account.userId, userId)))[0]!.password
    /** Everything a reset could change. */
    const saved = async (userId: string) => ({
      user: await userRow(userId),
      password: await passwordHash(userId),
      sessions: await db.select().from(sessionTable).where(eq(sessionTable.userId, userId)),
      links: await db.select().from(authSchema.verification).where(like(authSchema.verification.identifier, 'reset-password:%')),
      confirmed: await db.$count(auditEvents, eq(auditEvents.action, 'identity.email.confirm')),
    })

    it.each(['body', 'query'])('can\'t be kept (token in the %s): nothing changes, and the link still takes another password', async (place) => {
      const staff = await staffOnTemporaryPassword()
      const token = await resetToken('owner@example.com')
      const before = await saved(staff.userId)
      expect(before).toMatchObject({ user: { mustChangePassword: true, emailVerified: false }, sessions: [{}], links: [{}] })
      const same = place === 'body'
        ? { body: { token, newPassword: staff.password } }
        : { query: { token }, body: { newPassword: staff.password } }
      await expect(auth.api.resetPassword(same))
        .rejects.toMatchObject({ statusCode: 400, body: { code: 'PASSWORD_UNCHANGED', message: 'Choose a password different from the current one' } })
      expect(await saved(staff.userId)).toEqual(before)

      await auth.api.resetPassword({ body: { token, newPassword: 'a brand new password' } })
      expect(await saved(staff.userId)).toMatchObject({ user: { mustChangePassword: false, emailVerified: true }, sessions: [], links: [], confirmed: 1 })
      await signIn(auth, 'owner@example.com', 'a brand new password')
    })

    it('answers as for any dead link when the link is unknown, used or expired, with the right password too', async () => {
      const staff = await staffOnTemporaryPassword()
      const refused = { statusCode: 400, body: { code: 'INVALID_TOKEN', message: 'Invalid token' } }
      const tryLink = (token: string) => auth.api.resetPassword({ body: { token, newPassword: staff.password } })
      await expect(tryLink('never-sent')).rejects.toMatchObject(refused)

      const expired = await resetToken('owner@example.com')
      await db.update(authSchema.verification).set({ expiresAt: new Date(Date.now() - 1000) })
      await expect(tryLink(expired)).rejects.toMatchObject(refused)

      const used = await resetToken('owner@example.com')
      await auth.api.resetPassword({ body: { token: used, newPassword: 'a brand new password' } })
      await db.update(authSchema.user).set({ mustChangePassword: true })
      await expect(tryLink(used)).rejects.toMatchObject(refused)
    })

    it('takes the same password for an account not on a temporary one, as before', async () => {
      const { userId } = await signUp()
      const { email } = await userRow(userId)
      const token = await resetToken(email)
      await auth.api.resetPassword({ body: { token, newPassword: 'a long enough password' } })
      expect((await userRow(userId)).emailVerified).toBe(true)
      await signIn(auth, email, 'a long enough password')
    })
  })
})

// A tenant (a cafe business) is a Better Auth organization (D134). Our routes manage memberships;
// these check Better Auth's own endpoints can't be used to go around them.
describe('tenants', () => {
  const tenant = { name: 'NUK Cafe', slug: 'nuk' }

  it('only lets super admins create a tenant, and makes the creator its owner', async () => {
    const customer = await signUp()
    await expect(auth.api.createOrganization({ body: tenant, headers: customer.headers })).rejects.toThrow()

    const superadmin = await signUp()
    await makeSuperadmin(superadmin.userId)
    const created = await auth.api.createOrganization({ body: tenant, headers: superadmin.headers })
    expect(created).toMatchObject({ slug: 'nuk', status: 'active' })
    expect(created!.members[0]).toMatchObject({ userId: superadmin.userId, role: 'owner' })
  })

  // Two guards: `disableOrganizationDeletion`, and no tenant role holds `organization:delete`.
  it('never deletes a tenant', async () => {
    const superadmin = await signUp()
    await makeSuperadmin(superadmin.userId)
    const created = await auth.api.createOrganization({ body: tenant, headers: superadmin.headers })
    await expect(auth.api.deleteOrganization({ body: { organizationId: created!.id }, headers: superadmin.headers })).rejects.toThrow()
  })

  it('checks a member\'s tenant role through Better Auth: owners hold the cafe, members nothing, nobody the membership endpoints', async () => {
    const superadmin = await signUp()
    await makeSuperadmin(superadmin.userId)
    const created = await auth.api.createOrganization({ body: tenant, headers: superadmin.headers })
    const staff = await signUp()
    await auth.api.addMember({ body: { organizationId: created!.id, userId: staff.userId, role: 'member' } })

    const can = async (headers: Headers, permissions: Record<string, string[]>) =>
      (await auth.api.hasPermission({ body: { organizationId: created!.id, permissions }, headers })).success
    expect(await can(superadmin.headers, { menu: ['write'], staff: ['create'] })).toBe(true)
    expect(await can(superadmin.headers, { member: ['create'] })).toBe(false)
    expect(await can(staff.headers, { menu: ['read'] })).toBe(false)
    expect(await can(staff.headers, { invitation: ['create'] })).toBe(false)
  })
})

describe('platform permissions', () => {
  it('checks the platform role through Better Auth', async () => {
    const customer = await signUp()
    const superadmin = await signUp()
    await makeSuperadmin(superadmin.userId)
    const can = async (userId: string, permissions: Record<string, string[]>) =>
      (await auth.api.userHasPermission({ body: { userId, permissions } })).success

    expect(await can(superadmin.userId, { tenant: ['create'] })).toBe(true)
    expect(await can(superadmin.userId, { user: ['impersonate'] })).toBe(false)
    expect(await can(customer.userId, { tenant: ['read'] })).toBe(false)
  })
})

describe('rate limits (production only, counted in the database)', () => {
  /** Our configuration with Better Auth's production rate limiting on. */
  function limitedAuth() {
    const options = identityAuthOptions({ db, siteUrl: SITE, checkBreachedPasswords: false })
    return betterAuth({
      ...options,
      rateLimit: { ...options.rateLimit, enabled: true },
      baseURL: SITE,
      secret: 'test-secret-that-is-at-least-32-characters-long',
      database: drizzleAdapter(db, { provider: 'sqlite', schema: authSchema }),
    })
  }
  const from = (address: string) => ({ 'cf-connecting-ip': address, 'origin': SITE })
  const counted = async (path: string) => (await db.select().from(authSchema.rateLimit)).filter(row => row.key.endsWith(path))

  it('never counts get-session: no database write per page load (RATE_LIMIT_SESSION counts it, D327)', async () => {
    const limited = limitedAuth()
    // Past Better Auth's default limit (100 per 10 s) from one address, like a busy cafe's Wi-Fi.
    for (let i = 0; i < 105; i++) {
      const response = await limited.handler(new Request(`${SITE}/api/auth/get-session`, { headers: from('203.0.113.7') }))
      expect(response.status).toBe(200)
    }
    expect(await counted('/get-session')).toEqual([])
  })

  it('still counts sign-in: the sixth try in a minute is refused', async () => {
    const limited = limitedAuth()
    const signInTry = () => limited.handler(new Request(`${SITE}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { ...from('203.0.113.8'), 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'nobody@example.com', password: 'a wrong password' }),
    }))
    for (let i = 0; i < 5; i++) expect((await signInTry()).status).toBe(401)
    expect((await signInTry()).status).toBe(429)
    expect(await counted('/sign-in/email')).toHaveLength(1)
  })
})
