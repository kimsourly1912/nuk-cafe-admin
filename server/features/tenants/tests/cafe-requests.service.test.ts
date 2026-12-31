import { and, count, eq } from 'drizzle-orm'
import * as v from 'valibot'
import { beforeEach, describe, expect, it } from 'vitest'
import type { CreateCafeRequestInput } from '#shared/contracts/cafe-requests'
import { createCafeRequestSchema, rejectCafeRequestSchema } from '#shared/contracts/cafe-requests'
import type { Db } from '#server/utils/batch'
import { auditEvents, branches, member, organization, user } from '#server/db/tables'
import type { SessionUser } from '#server/features/identity'
import { authorizeTenant } from '#server/features/identity'
import { outboxMessages } from '#server/features/platform/platform.schema'
import { approveCafeRequest, CAFE_REQUEST_MAIL_KINDS, cafeRequestMailHandlers, checkRequestSlug, countCafeRequests, createCafeRequest, createTenant, getCafeRequest, listCafeRequests, listMyCafeRequests, rejectCafeRequest, updateCafeRequest, withdrawCafeRequest } from '#server/features/tenants'
import { cafeRequests, tenantNotes } from '#server/features/tenants/tenants.schema'
import { createTestDb, ensureTenant, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved } from '#server/tests/support/interleave'

// Cafe requests (D288): an account with a verified email asks; a super admin edits, approves (New
// cafe's plan, in one batch with the request's guard) or rejects. Against SQLite from the migrations.

let db: Db
const SUPER = 'superadmin-1'
const SUPER_TWO = 'superadmin-2'
const admin = { userId: SUPER, requestId: 'req-1' }
const NOW = new Date('2026-11-28T03:00:00Z')

const input = (overrides: Partial<CreateCafeRequestInput> = {}): CreateCafeRequestInput =>
  v.parse(createCafeRequestSchema, { cafeName: 'Brown Bean', slug: 'brown-bean', branchName: 'Bean Street', timezone: 'Asia/Phnom_Penh', contactPhone: '+85512345678', note: 'Near the market', ...overrides })

/** A signed-in account as the session returns it; verified unless asked otherwise. */
async function account(email: string, overrides: Partial<SessionUser> & { name?: string } = {}): Promise<SessionUser> {
  const { name = 'Bea Brown', ...fields } = overrides
  const id = crypto.randomUUID()
  const session: SessionUser = { id, email, name, emailVerified: true, role: 'customer', banned: false, isAnonymous: false, ...fields }
  await db.insert(user).values({ id, email, name, emailVerified: session.emailVerified, role: session.role ?? 'customer', banned: session.banned ?? false, isAnonymous: session.isAnonymous ?? false })
  return session
}

const requestRow = async (id: string) => (await db.select().from(cafeRequests).where(eq(cafeRequests.id, id)))[0]!
const tenantCount = async () => (await db.select({ n: count() }).from(organization))[0]!.n
const mailsOf = (kind: string) => db.select({ payload: outboxMessages.payload }).from(outboxMessages).where(eq(outboxMessages.kind, kind))

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
  await db.insert(user).values([
    { id: SUPER, email: 'super@example.com', name: 'Super', role: 'superadmin', emailVerified: true },
    { id: SUPER_TWO, email: 'second@example.com', name: 'Second', role: 'superadmin', emailVerified: true },
    // Not told: banned, and unverified.
    { id: 'superadmin-3', email: 'banned@example.com', name: 'Banned', role: 'superadmin', emailVerified: true, banned: true },
    { id: 'superadmin-4', email: 'unverified@example.com', name: 'New', role: 'superadmin', emailVerified: false },
  ])
})

describe('asking for a cafe', () => {
  it('saves a pending request from the session\'s account, audits it and emails each super admin who can sign in', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID(), { requestId: 'req-a', now: NOW })

    expect(mine).toMatchObject({ cafeName: 'Brown Bean', slug: 'brown-bean', branchName: 'Bean Street', contactPhone: '+85512345678', note: 'Near the market', status: 'pending', message: null, cafe: null, version: 1, createdAt: NOW.toISOString() })
    expect(await requestRow(mine.id)).toMatchObject({ userId: bea.id, status: 'pending', tenantId: null })
    expect(await db.select({ actorId: auditEvents.actorId, tenantId: auditEvents.tenantId, requestId: auditEvents.requestId }).from(auditEvents).where(eq(auditEvents.action, 'cafe_request.create')))
      .toEqual([{ actorId: bea.id, tenantId: null, requestId: 'req-a' }])
    const mails = (await mailsOf(CAFE_REQUEST_MAIL_KINDS.received)).map(m => m.payload.to).sort()
    expect(mails).toEqual(['second@example.com', 'super@example.com'])
    expect(await listMyCafeRequests(db, bea)).toEqual([mine])
  })

  it('refuses a guest, an unverified email, a super admin and someone signed out; nothing is saved', async () => {
    await expectApiError(async () => createCafeRequest(db, await account('guest@example.com', { isAnonymous: true }), input(), crypto.randomUUID()), 403, 'CAFE_REQUEST_NOT_ALLOWED')
    await expectApiError(async () => createCafeRequest(db, await account('new@example.com', { emailVerified: false }), input(), crypto.randomUUID()), 403, 'EMAIL_NOT_VERIFIED')
    await expectApiError(async () => createCafeRequest(db, await account('boss@example.com', { role: 'superadmin' }), input(), crypto.randomUUID()), 403, 'CAFE_REQUEST_NOT_ALLOWED')
    await expectApiError(() => createCafeRequest(db, null, input(), crypto.randomUUID()), 401, 'UNAUTHENTICATED')
    expect(await db.select().from(cafeRequests)).toEqual([])
  })

  it('lists one\'s own requests on a temporary password too (Your cafes loads for it), but asking needs the full sign-in', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    const onTemporary = { ...bea, mustChangePassword: true }
    expect((await listMyCafeRequests(db, onTemporary)).map(r => r.id)).toEqual([mine.id])
    await expectApiError(() => createCafeRequest(db, { ...onTemporary, id: crypto.randomUUID() }, input({ slug: 'other' }), crypto.randomUUID()), 403, 'PASSWORD_CHANGE_REQUIRED')
    await expectApiError(() => listMyCafeRequests(db, null), 401, 'UNAUTHENTICATED')
    expect(await listMyCafeRequests(db, { ...bea, id: crypto.randomUUID(), isAnonymous: true })).toEqual([])
  })

  it('checks the account again in the write: banned meanwhile, nothing is saved', async () => {
    const bea = await account('bea@example.com')
    const racing = interleaved(db, () => db.update(user).set({ banned: true }).where(eq(user.id, bea.id)))
    await expectApiError(() => createCafeRequest(racing, bea, input(), crypto.randomUUID()), 403, 'CAFE_REQUEST_NOT_ALLOWED')
    expect(await db.select().from(cafeRequests)).toEqual([])
    expect(await mailsOf(CAFE_REQUEST_MAIL_KINDS.received)).toEqual([])
  })

  it('one open request at a time, enforced by the database even when two arrive at once', async () => {
    const bea = await account('bea@example.com')
    await createCafeRequest(db, bea, input(), crypto.randomUUID())
    await expectApiError(() => createCafeRequest(db, bea, input({ slug: 'other-bean' }), crypto.randomUUID()), 409, 'CAFE_REQUEST_OPEN')

    const sam = await account('sam@example.com')
    const racing = interleaved(db, () => createCafeRequest(db, sam, input({ slug: 'sams-first' }), crypto.randomUUID()))
    await expectApiError(() => createCafeRequest(racing, sam, input({ slug: 'sams-second' }), crypto.randomUUID()), 409, 'CAFE_REQUEST_OPEN')
    expect((await listMyCafeRequests(db, sam)).map(r => r.slug)).toEqual(['sams-first'])
  })

  describe('sending it again after a lost answer', () => {
    const key = '0192f0c8-0000-7000-8000-000000000001'

    it('gets the request the first try sent, and emails nobody again', async () => {
      const bea = await account('bea@example.com')
      const first = await createCafeRequest(db, bea, input(), key)
      const mails = await mailsOf(CAFE_REQUEST_MAIL_KINDS.received)
      expect(await createCafeRequest(db, bea, input(), key)).toEqual(first)
      expect(await db.select().from(cafeRequests)).toHaveLength(1)
      expect(await mailsOf(CAFE_REQUEST_MAIL_KINDS.received)).toEqual(mails)
    })

    it('approved meanwhile: gets it approved with its cafe, though the address is taken now', async () => {
      const bea = await account('bea@example.com')
      const mine = await createCafeRequest(db, bea, input(), key)
      const { tenant } = await approveCafeRequest(db, admin, mine.id, { version: 1 })
      expect(await createCafeRequest(db, bea, input(), key)).toMatchObject({ id: mine.id, status: 'approved', cafe: { id: tenant.id } })
    })

    it('only the same request of the same account: another waiting one is still CAFE_REQUEST_OPEN', async () => {
      const bea = await account('bea@example.com')
      await createCafeRequest(db, bea, input(), key)
      await expectApiError(() => createCafeRequest(db, bea, input(), crypto.randomUUID()), 409, 'CAFE_REQUEST_OPEN')
      await expectApiError(() => createCafeRequest(db, bea, input({ cafeName: 'Other' }), key), 422, 'IDEMPOTENCY_MISMATCH')
      const sam = await account('sam@example.com')
      expect(await createCafeRequest(db, sam, input(), key)).toMatchObject({ status: 'pending' })
      expect(await db.select().from(cafeRequests)).toHaveLength(2)
    })

    it('two at once: one request, both get it; withdrawn in between, no second one is made', async () => {
      const bea = await account('bea@example.com')
      const racing = interleaved(db, () => createCafeRequest(db, bea, input(), key))
      expect(await createCafeRequest(racing, bea, input(), key)).toMatchObject({ status: 'pending' })

      const sam = await account('sam@example.com')
      const withdrawn = interleaved(db, async () => {
        const first = await createCafeRequest(db, sam, input(), key)
        await withdrawCafeRequest(db, sam, first.id, { version: 1 })
      })
      expect(await createCafeRequest(withdrawn, sam, input(), key)).toMatchObject({ status: 'withdrawn' })
      expect(await db.select().from(cafeRequests)).toHaveLength(2)
    })
  })

  it('leaves out a rejection once the platform made the account a cafe another way, not for an older cafe or someone else\'s', async () => {
    const bea = await account('bea@example.com')
    const sam = await account('sam@example.com')
    const cafeFor = (userId: string, slug: string, now: Date) =>
      createTenant(db, admin, { name: slug, slug, branchName: 'Main', timezone: 'Asia/Phnom_Penh', owner: { kind: 'existing', userId } }, crypto.randomUUID(), now)
    const at = (day: number) => new Date(Date.UTC(2026, 10, day))
    const statuses = async () => (await listMyCafeRequests(db, bea)).map(request => request.status)

    await cafeFor(bea.id, 'older', at(1))
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID(), { now: at(2) })
    await rejectCafeRequest(db, admin, mine.id, { version: 1, reason: 'Duplicate', message: null }, at(3))
    await cafeFor(sam.id, 'sams', at(4))
    expect(await statuses()).toEqual(['rejected'])

    await cafeFor(bea.id, 'newer', at(5))
    expect(await statuses()).toEqual([])
    // Asked again and rejected after that: shown again.
    const next = await createCafeRequest(db, bea, input({ slug: 'third' }), crypto.randomUUID(), { now: at(6) })
    await rejectCafeRequest(db, admin, next.id, { version: 1, reason: 'Enough', message: null }, at(7))
    expect(await statuses()).toEqual(['rejected'])
  })

  it('may ask again after withdrawing; the withdrawn one stays in the list', async () => {
    const bea = await account('bea@example.com')
    const first = await createCafeRequest(db, bea, input(), crypto.randomUUID(), { now: new Date('2026-11-27T00:00:00Z') })
    expect(await withdrawCafeRequest(db, bea, first.id, { version: 1 })).toMatchObject({ status: 'withdrawn', version: 2 })
    await createCafeRequest(db, bea, input({ slug: 'brown-bean-2' }), crypto.randomUUID(), { now: NOW })
    expect((await listMyCafeRequests(db, bea)).map(r => [r.slug, r.status])).toEqual([['brown-bean-2', 'pending'], ['brown-bean', 'withdrawn']])
  })

  describe('at most 3 new requests a day', () => {
    /** 23:00 in Phnom Penh; the next day starts an hour later. */
    const EVENING = new Date('2026-11-28T16:00:00Z')
    const NEXT_DAY = new Date('2026-11-28T17:00:00Z')
    const ask = (as: SessionUser, slug: string, key: string = crypto.randomUUID(), now = EVENING, on = db) => createCafeRequest(on, as, input({ slug }), key, { now })
    const withdraw = (as: SessionUser, request: { id: string, version: number }) => withdrawCafeRequest(db, as, request.id, { version: request.version })
    /** Asks and withdraws `times` requests. */
    async function used(as: SessionUser, times: number) {
      for (let i = 0; i < times; i++) await withdraw(as, await ask(as, `asked-${i}`))
    }

    it('refuses the fourth until midnight in Phnom Penh, saving and sending nothing; another account isn\'t affected', async () => {
      const bea = await account('bea@example.com')
      await used(bea, 3)
      const mails = (await mailsOf(CAFE_REQUEST_MAIL_KINDS.received)).length
      await expectApiError(() => ask(bea, 'fourth'), 429, 'DAILY_LIMIT_REACHED')
      expect(await listMyCafeRequests(db, bea)).toHaveLength(3)
      expect(await mailsOf(CAFE_REQUEST_MAIL_KINDS.received)).toHaveLength(mails)
      expect(await ask(await account('sam@example.com'), 'sams')).toMatchObject({ status: 'pending' })
      expect(await ask(bea, 'fourth', crypto.randomUUID(), NEXT_DAY)).toMatchObject({ status: 'pending' })
    })

    it('two at once: only one takes the last place', async () => {
      const bea = await account('bea@example.com')
      await used(bea, 2)
      // The other one is withdrawn again, so only the day's count can refuse this one.
      const racing = interleaved(db, async () => withdraw(bea, await ask(bea, 'third')))
      await expectApiError(() => ask(bea, 'fourth', crypto.randomUUID(), EVENING, racing), 429, 'DAILY_LIMIT_REACHED')
      expect((await listMyCafeRequests(db, bea)).map(request => request.slug)).not.toContain('fourth')
    })

    it('a retry with the same key isn\'t a new one, and the last one can still be corrected and withdrawn', async () => {
      const bea = await account('bea@example.com')
      await used(bea, 2)
      const key = crypto.randomUUID()
      const last = await ask(bea, 'third', key)
      for (let i = 0; i < 3; i++) expect(await ask(bea, 'third', key)).toEqual(last)
      const corrected = await updateCafeRequest(db, admin, last.id, { version: 1, cafeName: 'Third Bean', slug: 'third', branchName: 'Main', timezone: 'Asia/Phnom_Penh' })
      await expectApiError(() => ask(bea, 'fourth'), 409, 'CAFE_REQUEST_OPEN')
      expect(await withdraw(bea, corrected)).toMatchObject({ status: 'withdrawn' })
      expect(await ask(bea, 'third', key)).toMatchObject({ id: last.id, status: 'withdrawn' })
    })
  })

  it('refuses an address a cafe has or had, and an unknown time zone', async () => {
    const bea = await account('bea@example.com')
    await expectApiError(() => createCafeRequest(db, bea, input({ slug: 'nuk' }), crypto.randomUUID()), 409, 'SLUG_TAKEN', ['slug'])
    await expectApiError(() => createCafeRequest(db, bea, input({ timezone: 'Mars/Olympus' }), crypto.randomUUID()), 422, 'VALIDATION_FAILED', ['timezone'])
    expect(await checkRequestSlug(db, bea, 'nuk')).toEqual({ slug: 'nuk', available: false })
    expect(await checkRequestSlug(db, bea, 'brown-bean')).toEqual({ slug: 'brown-bean', available: true })
  })

  it('a phone is required', () => {
    expect(v.safeParse(createCafeRequestSchema, { cafeName: 'A', slug: 'abc', branchName: 'B', timezone: 'Asia/Phnom_Penh', contactPhone: '', note: '' }).success).toBe(false)
  })

  it('takes a blank note or rejection message as `null`, as the browser sends it', () => {
    expect(v.parse(createCafeRequestSchema, { cafeName: 'A', slug: 'abc', branchName: 'B', timezone: 'Asia/Phnom_Penh', contactPhone: '+85512345678', note: null }).note).toBeNull()
    expect(v.parse(rejectCafeRequestSchema, { version: 1, reason: 'Duplicate', message: null }).message).toBeNull()
    expect(v.parse(rejectCafeRequestSchema, { version: 1, reason: 'Duplicate', message: '  ' }).message).toBeNull()
  })
})

describe('withdrawing', () => {
  it('only one\'s own request: another account\'s is 404; a stale version is 409; a decided one is refused', async () => {
    const bea = await account('bea@example.com')
    const sam = await account('sam@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    await expectApiError(() => withdrawCafeRequest(db, sam, mine.id, { version: 1 }), 404, 'NOT_FOUND')
    await expectApiError(() => withdrawCafeRequest(db, bea, mine.id, { version: 2 }), 409, 'VERSION_CONFLICT')
    await rejectCafeRequest(db, admin, mine.id, { version: 1, reason: 'Duplicate', message: null })
    await expectApiError(() => withdrawCafeRequest(db, bea, mine.id, { version: 2 }), 409, 'INVALID_STATE')
  })

  it('a rejection meanwhile: the withdrawal changes nothing', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    const racing = interleaved(db, () => rejectCafeRequest(db, admin, mine.id, { version: 1, reason: 'No', message: null }))
    await expectApiError(() => withdrawCafeRequest(racing, bea, mine.id, { version: 1 }), 409, 'INVALID_STATE')
    expect(await requestRow(mine.id)).toMatchObject({ status: 'rejected', version: 2 })
  })

  it('withdraw and approve racing: one wins, the other changes nothing', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    const racing = interleaved(db, () => withdrawCafeRequest(db, bea, mine.id, { version: 1 }))
    await expectApiError(() => approveCafeRequest(racing, admin, mine.id, { version: 1 }), 409, 'INVALID_STATE')
    expect(await requestRow(mine.id)).toMatchObject({ status: 'withdrawn', tenantId: null })
    expect(await tenantCount()).toBe(1)
  })
})

describe('approving', () => {
  it('creates the cafe with the applicant as its owner, notes their phone, and records and emails the decision, in one batch', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())

    const { request, tenant } = await approveCafeRequest(db, admin, mine.id, { version: 1 }, NOW)

    expect(tenant).toMatchObject({ name: 'Brown Bean', slug: 'brown-bean', status: 'active', owners: [{ id: bea.id, email: 'bea@example.com' }] })
    expect(request).toMatchObject({ status: 'approved', version: 2, decidedAt: NOW.toISOString(), decidedBy: { id: SUPER, name: 'Super' }, cafe: { id: tenant.id, slug: 'brown-bean' }, slugAvailable: null })
    expect(await db.select({ name: branches.name, timezone: branches.timezone }).from(branches).where(eq(branches.tenantId, tenant.id))).toEqual([{ name: 'Bean Street', timezone: 'Asia/Phnom_Penh' }])
    expect(await db.select({ contactName: tenantNotes.contactName, contactPhone: tenantNotes.contactPhone }).from(tenantNotes).where(eq(tenantNotes.tenantId, tenant.id))).toEqual([{ contactName: 'Bea Brown', contactPhone: '+85512345678' }])
    expect((await db.select({ action: auditEvents.action }).from(auditEvents).where(eq(auditEvents.tenantId, tenant.id))).map(a => a.action).sort()).toEqual(['platform.cafe_request.approve', 'staff.create', 'tenant.create'])
    expect(await mailsOf(CAFE_REQUEST_MAIL_KINDS.approved)).toEqual([{ payload: { to: 'bea@example.com', accountId: bea.id, cafeName: 'Brown Bean', slug: 'brown-bean' } }])
    // The applicant sees the cafe; they now own it, and only it.
    expect((await listMyCafeRequests(db, bea))[0]).toMatchObject({ status: 'approved', cafe: { slug: 'brown-bean' } })
    await expect(authorizeTenant(db, bea, tenant.id, { menu: ['write'] })).resolves.toMatchObject({ role: 'owner' })
    await expectApiError(() => authorizeTenant(db, bea, TEST_TENANT, { menu: ['write'] }), 403, 'FORBIDDEN')
  })

  it('two approvals at once make one cafe; the second changes nothing', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    const racing = interleaved(db, () => approveCafeRequest(db, { userId: SUPER_TWO }, mine.id, { version: 1 }))
    await expectApiError(() => approveCafeRequest(racing, admin, mine.id, { version: 1 }), 409, 'INVALID_STATE')
    expect(await tenantCount()).toBe(2)
    expect(await db.select({ n: count() }).from(member).where(eq(member.userId, bea.id))).toEqual([{ n: 1 }])
    expect(await mailsOf(CAFE_REQUEST_MAIL_KINDS.approved)).toHaveLength(1)
  })

  it('an edit meanwhile (another address too): the old version is refused, nothing is created', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    // The new address is free, so only the request's own guard can stop a cafe at the old one.
    const racing = interleaved(db, () => updateCafeRequest(db, { userId: SUPER_TWO }, mine.id, { version: 1, cafeName: 'Bean Two', slug: 'bean-two', branchName: 'Bean Street', timezone: 'Asia/Phnom_Penh' }))
    await expectApiError(() => approveCafeRequest(racing, admin, mine.id, { version: 1 }), 409, 'VERSION_CONFLICT')
    expect(await tenantCount()).toBe(1)
    expect(await requestRow(mine.id)).toMatchObject({ status: 'pending', cafeName: 'Bean Two', requestedSlug: 'bean-two', version: 2 })
  })

  it('an address taken after the request: SLUG_TAKEN and the request stays pending, to correct and approve', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    await createTenant(db, admin, { name: 'Other Bean', slug: 'brown-bean', branchName: 'Main', timezone: 'Asia/Phnom_Penh', owner: { kind: 'new', name: 'Ola', email: 'ola@example.com' } }, crypto.randomUUID())
    expect((await getCafeRequest(db, mine.id)).slugAvailable).toBe(false)
    await expectApiError(() => approveCafeRequest(db, admin, mine.id, { version: 1 }), 409, 'SLUG_TAKEN', ['slug'])
    expect(await requestRow(mine.id)).toMatchObject({ status: 'pending', version: 1 })

    const fixed = await updateCafeRequest(db, admin, mine.id, { version: 1, cafeName: 'Brown Bean', slug: 'brown-bean-pp', branchName: 'Bean Street', timezone: 'Asia/Phnom_Penh' })
    expect(fixed).toMatchObject({ slug: 'brown-bean-pp', version: 2, slugAvailable: true })
    expect((await approveCafeRequest(db, admin, mine.id, { version: 2 })).tenant.slug).toBe('brown-bean-pp')
  })

  it('the address taken in the moment between the check and the write: SLUG_TAKEN, still pending', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    const racing = interleaved(db, () => createTenant(db, admin, { name: 'Other', slug: 'brown-bean', branchName: 'Main', timezone: 'Asia/Phnom_Penh', owner: { kind: 'new', name: 'Ola', email: 'ola@example.com' } }, crypto.randomUUID()))
    await expectApiError(() => approveCafeRequest(racing, admin, mine.id, { version: 1 }), 409, 'SLUG_TAKEN', ['slug'])
    expect(await requestRow(mine.id)).toMatchObject({ status: 'pending', tenantId: null })
  })

  it('the applicant banned before or during approval: refused, nothing written', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    const racing = interleaved(db, () => db.update(user).set({ banned: true }).where(eq(user.id, bea.id)))
    await expectApiError(() => approveCafeRequest(racing, admin, mine.id, { version: 1 }), 422, 'VALIDATION_FAILED')
    expect(await requestRow(mine.id)).toMatchObject({ status: 'pending' })
    expect(await tenantCount()).toBe(1)
    expect((await getCafeRequest(db, mine.id)).applicantEligible).toBe(false)
    await expectApiError(() => approveCafeRequest(db, admin, mine.id, { version: 1 }), 422, 'VALIDATION_FAILED')
  })

  it('the applicant\'s email no longer confirmed before or during approval: refused, nothing written; confirmed again, approved (D316)', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    const [{ updatedAt }] = await db.select({ updatedAt: user.updatedAt }).from(user).where(eq(user.id, bea.id)) as [{ updatedAt: Date }]
    const setConfirmed = (emailVerified: boolean) => db.update(user).set({ emailVerified, updatedAt }).where(eq(user.id, bea.id))
    const racing = interleaved(db, () => setConfirmed(false))
    await expectApiError(() => approveCafeRequest(racing, admin, mine.id, { version: 1 }), 409, 'EMAIL_NOT_VERIFIED')
    await expectApiError(() => approveCafeRequest(db, admin, mine.id, { version: 1 }), 409, 'EMAIL_NOT_VERIFIED')
    expect(await requestRow(mine.id)).toMatchObject({ status: 'pending', version: 1 })
    expect(await tenantCount()).toBe(1)
    await setConfirmed(true)
    expect((await approveCafeRequest(db, admin, mine.id, { version: 1 })).request.status).toBe('approved')
  })

  it('a super admin never decides their own request, even one made before they became one', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    await db.update(user).set({ role: 'superadmin' }).where(eq(user.id, bea.id))
    await expectApiError(() => approveCafeRequest(db, { userId: bea.id }, mine.id, { version: 1 }), 409, 'OWN_ACCOUNT')
    await expectApiError(() => rejectCafeRequest(db, { userId: bea.id }, mine.id, { version: 1, reason: 'x', message: null }), 409, 'OWN_ACCOUNT')
    await expectApiError(() => updateCafeRequest(db, { userId: bea.id }, mine.id, { version: 1, cafeName: 'x', slug: 'xyz', branchName: 'y', timezone: 'Asia/Phnom_Penh' }), 409, 'OWN_ACCOUNT')
  })

  it('an unknown request is 404; a decided one is refused', async () => {
    await expectApiError(() => approveCafeRequest(db, admin, crypto.randomUUID(), { version: 1 }), 404, 'NOT_FOUND')
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    await approveCafeRequest(db, admin, mine.id, { version: 1 })
    await expectApiError(() => approveCafeRequest(db, admin, mine.id, { version: 2 }), 409, 'INVALID_STATE')
  })
})

describe('rejecting', () => {
  it('keeps the reason from the applicant, who reads the message; the email holds no reason', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    const decided = await rejectCafeRequest(db, admin, mine.id, { version: 1, reason: 'Looks like a test', message: 'Please add your shop\'s photo.' }, NOW)

    expect(decided).toMatchObject({ status: 'rejected', decisionReason: 'Looks like a test', applicantMessage: 'Please add your shop\'s photo.', decidedBy: { id: SUPER } })
    const [seen] = await listMyCafeRequests(db, bea)
    expect(seen).toMatchObject({ status: 'rejected', message: 'Please add your shop\'s photo.' })
    expect(JSON.stringify(seen)).not.toContain('Looks like a test')
    const [mail] = await mailsOf(CAFE_REQUEST_MAIL_KINDS.rejected)
    expect(mail!.payload).toEqual({ to: 'bea@example.com', accountId: bea.id, cafeName: 'Brown Bean', message: 'Please add your shop\'s photo.' })
    expect(await db.select({ tenantId: auditEvents.tenantId }).from(auditEvents).where(eq(auditEvents.action, 'platform.cafe_request.reject'))).toEqual([{ tenantId: null }])
  })

  it('a stale version is refused', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    const racing = interleaved(db, () => rejectCafeRequest(db, { userId: SUPER_TWO }, mine.id, { version: 1, reason: 'First', message: null }))
    await expectApiError(() => rejectCafeRequest(racing, admin, mine.id, { version: 1, reason: 'Second', message: null }), 409, 'INVALID_STATE')
    expect(await requestRow(mine.id)).toMatchObject({ decisionReason: 'First' })
  })
})

describe('the console\'s list', () => {
  it('pending first, then newest; filters by status; searches cafe name, address and applicant\'s name; counts pending', async () => {
    const bea = await account('bea@example.com', { name: 'Bea Brown' })
    const sam = await account('sam@example.com', { name: 'Sam Lee' })
    const old = await createCafeRequest(db, bea, input({ cafeName: 'Old Bean', slug: 'old-bean' }), crypto.randomUUID(), { now: new Date('2026-11-01T00:00:00Z') })
    await rejectCafeRequest(db, admin, old.id, { version: 1, reason: 'No', message: null })
    await createCafeRequest(db, bea, input({ cafeName: 'Bea Cafe', slug: 'bea-cafe' }), crypto.randomUUID(), { now: new Date('2026-11-02T00:00:00Z') })
    await createCafeRequest(db, sam, input({ cafeName: 'Sam Tea', slug: 'sam-tea' }), crypto.randomUUID(), { now: new Date('2026-11-03T00:00:00Z') })

    const list = await listCafeRequests(db, { page: 1, pageSize: 20 })
    expect(list.items.map(r => r.cafeName)).toEqual(['Sam Tea', 'Bea Cafe', 'Old Bean'])
    expect(list.items[0]!.applicant).toEqual({ id: sam.id, name: 'Sam Lee', email: 'sam@example.com' })
    expect((await listCafeRequests(db, { page: 1, pageSize: 20, status: 'rejected' })).items.map(r => r.cafeName)).toEqual(['Old Bean'])
    expect((await listCafeRequests(db, { page: 1, pageSize: 20, search: 'lee' })).items.map(r => r.cafeName)).toEqual(['Sam Tea'])
    expect((await listCafeRequests(db, { page: 1, pageSize: 20, search: 'bea-ca' })).items.map(r => r.cafeName)).toEqual(['Bea Cafe'])
    expect(await countCafeRequests(db)).toEqual({ pending: 2 })
  })

  it('the request page names the applicant\'s cafes already owned', async () => {
    const bea = await account('bea@example.com')
    const first = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    await approveCafeRequest(db, admin, first.id, { version: 1 })
    const second = await createCafeRequest(db, bea, input({ cafeName: 'Second Bean', slug: 'second-bean' }), crypto.randomUUID())
    expect(await getCafeRequest(db, second.id)).toMatchObject({ applicantEligible: true, applicantCafes: [{ slug: 'brown-bean' }], slugAvailable: true })
  })
})

describe('the emails', () => {
  it('render with links to the console and the new cafe, and never a reason', async () => {
    const sent: { to: string, subject: string, text: string }[] = []
    const handlers = cafeRequestMailHandlers(async (message) => {
      sent.push(message)
    }, { appName: 'Angder', siteUrl: 'https://angder.app/' })
    await handlers[CAFE_REQUEST_MAIL_KINDS.received]!({ id: '1', tenantId: null, kind: '', attempt: 1, payload: { to: 'super@example.com', requestId: 'r1', cafeName: 'Brown Bean' } })
    await handlers[CAFE_REQUEST_MAIL_KINDS.approved]!({ id: '2', tenantId: null, kind: '', attempt: 1, payload: { to: 'bea@example.com', cafeName: 'Brown Bean', slug: 'brown-bean' } })
    await handlers[CAFE_REQUEST_MAIL_KINDS.rejected]!({ id: '3', tenantId: null, kind: '', attempt: 1, payload: { to: 'bea@example.com', cafeName: 'Brown Bean', message: null } })
    expect(sent.map(m => m.to)).toEqual(['super@example.com', 'bea@example.com', 'bea@example.com'])
    expect(sent[0]!.text).toContain('https://angder.app/platform/requests/r1')
    expect(sent[1]!.text).toContain('https://angder.app/c/brown-bean/admin')
    expect(sent[2]!.text).toContain('You can ask again from Your cafes')
    await expect(handlers[CAFE_REQUEST_MAIL_KINDS.approved]!({ id: '4', tenantId: null, kind: '', attempt: 1, payload: { to: 'bea@example.com' } })).rejects.toThrow()
  })
})

describe('isolation', () => {
  it('approving touches no other cafe and gives no access to one', async () => {
    const bea = await account('bea@example.com')
    const mine = await createCafeRequest(db, bea, input(), crypto.randomUUID())
    await approveCafeRequest(db, admin, mine.id, { version: 1 })
    expect(await db.select({ n: count() }).from(member).where(and(eq(member.organizationId, TEST_TENANT)))).toEqual([{ n: 0 }])
    expect(await db.select({ n: count() }).from(branches).where(eq(branches.tenantId, TEST_TENANT))).toEqual([{ n: 0 }])
  })
})
