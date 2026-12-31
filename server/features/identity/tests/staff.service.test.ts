import { hashPassword } from 'better-auth/crypto'
import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import * as v from 'valibot'
import { createStaffSchema, updateStaffAccessSchema } from '#shared/contracts/staff'
import type { CreatedStaff, CreateStaffInput, StaffListQuery, UpdateStaffAccessInput } from '#shared/contracts/staff'
import { seedDemoBranch } from '#server/features/branches'
import { account, auditEvents, branchStaff, member, user } from '#server/db/tables'
import { auditStatement } from '#server/features/platform'
import { idempotencyKeys, outboxMessages } from '#server/features/platform/platform.schema'
import { newId } from '#server/utils/ids'
import type { Db } from '#server/utils/batch'
import { createTestAuth, signIn } from '#server/tests/support/auth'
import type { TestAuth } from '#server/tests/support/auth'
import { apiContract } from '#shared/contracts/api'
import { expectOutput } from '#server/tests/support/contract'
import { addBranchStaff, createTestDb, createUser, ensureTenant, insertBranch, setEmailConfirmed, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError, failure } from '#server/tests/support/failure'
import { interleaved, interleavedRead } from '#server/tests/support/interleave'
import { confirmByLink, confirmByReset } from '#server/features/identity/accounts.confirm'
import { setTemporaryPassword } from '#server/features/identity/accounts.service'
import { createStaff as createStaffOnce, disableStaff, getStaffMember, listStaff, resetStaffPassword, seedFirstOwner, updateStaffAccess } from '#server/features/identity/staff.service'
import { seedTenant } from '#server/features/tenants'
import type { Actor } from '#server/features/identity/identity.types'

let db: Db
let auth: TestAuth
let branchId: string
let otherBranchId: string
let actor: Actor

async function addBranch(name: string, status = 'active') {
  const id = newId()
  await insertBranch(db, { id, name, timezone: 'Asia/Phnom_Penh', status })
  return id
}

const staffInput = (overrides: Partial<CreateStaffInput> = {}): CreateStaffInput =>
  ({ name: 'Sophea', email: 'sophea@example.com', admin: false, memberships: [{ branchId, role: 'staff' }], ...overrides })

/** Each call its own `Idempotency-Key`, unless the test sends one again. */
const createStaff = (on: Db, by: Actor, input: CreateStaffInput, key: string = crypto.randomUUID()) => createStaffOnce(on, by, input, key)

/** A customer who signed up by themselves and confirmed their email. */
async function signUpCustomer(email: string, password = 'the customer password') {
  const { user: created } = await auth.api.signUpEmail({ body: { email, password, name: 'Customer' } })
  await setConfirmed(created.id, true)
  return created.id
}

/** Keeps the version: only an in-batch state guard can catch it. */
const setConfirmed = (userId: string, confirmed: boolean) => setEmailConfirmed(db, userId, confirmed)

const PAGE = { page: 1, pageSize: 20 }

beforeEach(async () => {
  db = await createTestDb()
  await setPlan(db, 'business')
  auth = createTestAuth(db)
  branchId = await addBranch('Riverside')
  otherBranchId = await addBranch('Airport')
  const seeded = await seedFirstOwner(db, await ensureTenant(db), { name: 'Owner', email: 'owner@example.com' })
  actor = { userId: seeded!.staff.id, tenantId: TEST_TENANT, role: 'owner' }
})

describe('create', () => {
  it('creates an account with a temporary password it can sign in with, then must change', async () => {
    const created = await createStaff(db, actor, staffInput())
    expect(created.temporaryPassword).toMatch(/^[A-Za-z2-9]{4}(-[A-Za-z2-9]{4}){3}$/)
    expectOutput(apiContract.admin.staff.create, created)
    expect(created.staff).toMatchObject({
      name: 'Sophea',
      email: 'sophea@example.com',
      admin: false,
      memberships: [{ branchId, branchName: 'Riverside', role: 'staff' }],
      mustChangePassword: true,
    })

    // Better Auth accepts the account we wrote: same password hash and credential format.
    const headers = await signIn(auth, 'sophea@example.com', created.temporaryPassword!)
    const session = await auth.api.getSession({ headers })
    expect(session?.user).toMatchObject({ id: created.staff.id, emailVerified: false, role: 'customer', mustChangePassword: true })
  })

  it('audits the creation with who did it and the access given, never the password', async () => {
    const created = await createStaff(db, actor, staffInput())
    const rows = await db.select().from(auditEvents).where(eq(auditEvents.targetId, created.staff.id))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actorId: actor.userId, action: 'staff.create', targetType: 'user' })
    expect(JSON.stringify(rows[0]!.metadata)).not.toContain(created.temporaryPassword!)
  })

  it('gives access to an existing customer account without touching its password', async () => {
    const customerId = await signUpCustomer('dara@example.com')
    const created = await createStaff(db, actor, staffInput({ email: 'dara@example.com', name: 'Ignored' }))
    expect(created.temporaryPassword).toBeNull()
    expect(created.staff).toMatchObject({ id: customerId, name: 'Customer', mustChangePassword: false, memberships: [{ branchId, role: 'staff' }] })
    await expect(signIn(auth, 'dara@example.com', 'the customer password')).resolves.toBeDefined()
  })

  it('refuses an email that already has staff access, or belongs to an admin', async () => {
    await createStaff(db, actor, staffInput())
    await expectApiError(() => createStaff(db, actor, staffInput({ memberships: [{ branchId: otherBranchId, role: 'manager' }] })), 409, 'STAFF_ALREADY_EXISTS')
    await expectApiError(() => createStaff(db, actor, staffInput({ email: 'owner@example.com' })), 409, 'STAFF_ALREADY_EXISTS')
  })

  it('leaves a staff grant made just before commit intact', async () => {
    const email = 'dara@example.com'
    const id = await signUpCustomer(email)
    const now = new Date()
    const racing = interleaved(db, () => db.batch([
      db.insert(member).values({ id: newId(), organizationId: TEST_TENANT, userId: id, role: 'owner', createdAt: now }),
      db.insert(branchStaff).values({ tenantId: TEST_TENANT, branchId: otherBranchId, userId: id, role: 'manager', createdAt: now }),
      auditStatement(db, actor, { action: 'tenant.owner.add', targetType: 'user', targetId: id }),
    ]))
    await expectApiError(() => createStaff(racing, actor, staffInput({ email })), 409, 'STAFF_ALREADY_EXISTS')
    expect(await getStaffMember(db, actor, id)).toMatchObject({ admin: true, memberships: [{ branchId: otherBranchId, role: 'manager' }] })
    expect(await db.select({ action: auditEvents.action }).from(auditEvents).where(eq(auditEvents.targetId, id))).toEqual([{ action: 'tenant.owner.add' }])
  })

  it('refuses giving staff access to an erased account, including one erased at commit', async () => {
    const email = 'dara@example.com'
    const alreadyErased = await createUser(db, email)
    await db.update(user).set({ anonymizedAt: new Date() }).where(eq(user.id, alreadyErased.id))
    await expectApiError(() => createStaff(db, actor, staffInput({ email })), 404, 'NOT_FOUND')

    const racingEmail = 'vanna@example.com'
    const target = await createUser(db, racingEmail)
    const [before] = await db.select().from(user).where(eq(user.id, target.id))
    const racing = interleaved(db, () => db.update(user).set({ anonymizedAt: new Date(), updatedAt: before!.updatedAt }).where(eq(user.id, target.id)))
    await expectApiError(() => createStaff(racing, actor, staffInput({ email: racingEmail })), 404, 'NOT_FOUND')
    expect(await db.select().from(member).where(eq(member.userId, target.id))).toEqual([])
    expect(await db.select().from(branchStaff).where(eq(branchStaff.userId, target.id))).toEqual([])
    expect(await db.select().from(auditEvents).where(eq(auditEvents.targetId, target.id))).toEqual([])
  })

  it('refuses unknown and archived branches, naming each one', async () => {
    const archived = await addBranch('Old town', 'archived')
    const error = await createStaff(db, actor, staffInput({ memberships: [{ branchId, role: 'staff' }, { branchId: archived, role: 'staff' }, { branchId: newId(), role: 'manager' }] }))
      .catch((e: { statusCode: number, data: { fieldErrors: Record<string, string[]> } }) => e)
    expect(error).toMatchObject({ statusCode: 400, data: { code: 'VALIDATION_FAILED' } })
    expect(Object.keys((error as { data: { fieldErrors: object } }).data.fieldErrors)).toEqual(['memberships.1.branchId', 'memberships.2.branchId'])
  })

  it('creates an admin with no branch', async () => {
    const created = await createStaff(db, actor, staffInput({ admin: true, memberships: [] }))
    expect(created.staff).toMatchObject({ admin: true, memberships: [] })
  })
})

describe('adding someone again after a lost answer', () => {
  const key = '0192f0c8-0000-7000-8000-000000000001'

  it('finds the person the first try added, says the password is lost, and keeps no password', async () => {
    const first = await createStaff(db, actor, staffInput(), key)
    const again = await createStaff(db, actor, staffInput(), key)

    expect(again).toEqual({ staff: first.staff, temporaryPassword: null, passwordLost: true })
    expect(first.passwordLost).toBe(false)
    expect(JSON.stringify([await db.select().from(idempotencyKeys), await db.select().from(auditEvents)])).not.toContain(first.temporaryPassword)
    // The existing way out: a new password for the account this cafe made.
    expect((await resetStaffPassword(db, actor, again.staff.id, { version: again.staff.version })).temporaryPassword).toBeTruthy()
  })

  it('someone who had an account lost no password', async () => {
    await signUpCustomer('sophea@example.com')
    await createStaff(db, actor, staffInput(), key)
    expect(await createStaff(db, actor, staffInput(), key)).toMatchObject({ temporaryPassword: null, passwordLost: false })
  })

  it('only for the same request, by the same owner, in the same cafe', async () => {
    await createStaff(db, actor, staffInput(), key)
    await expectApiError(() => createStaff(db, actor, staffInput({ name: 'Dara' }), key), 422, 'IDEMPOTENCY_MISMATCH')
    await expectApiError(() => createStaff(db, actor, staffInput()), 409, 'STAFF_ALREADY_EXISTS')

    const secondOwner = await createStaff(db, actor, staffInput({ email: 'second@example.com', admin: true, memberships: [] }))
    await expectApiError(() => createStaff(db, { ...actor, userId: secondOwner.staff.id }, staffInput(), key), 409, 'STAFF_ALREADY_EXISTS')
    // Another cafe never sees whose account it is, not even with the key.
    const elsewhere = await ensureTenant(db, newId(), 'elsewhere')
    await expectApiError(() => createStaff(db, { ...actor, tenantId: elsewhere }, staffInput({ admin: true, memberships: [] }), key), 409, 'EMAIL_NOT_VERIFIED')
  })

  it.each([
    ['checked', () => interleavedRead(db, sql => sql.includes('idempotency_keys'), () => createStaff(db, actor, staffInput(), key))],
    ['saved', () => interleaved(db, () => createStaff(db, actor, staffInput(), key))],
  ])('the first try commits while the second is %s: the second finds the person', async (_, race) => {
    const racing = race()
    expect(await createStaff(racing, actor, staffInput(), key)).toMatchObject({ staff: { email: 'sophea@example.com' }, passwordLost: true })
  })
})

describe('an existing account gets access only with a confirmed email (D316)', () => {
  const EMAIL = 'dara@example.com'
  const grantsOf = async (userId: string) => ({
    member: await db.select({ tenantId: member.organizationId, role: member.role }).from(member).where(eq(member.userId, userId)),
    branches: (await db.select({ branchId: branchStaff.branchId, role: branchStaff.role }).from(branchStaff).where(eq(branchStaff.userId, userId))),
  })

  it.each([false, true])('refuses to add an unconfirmed account (admin: %s): no access for its open session, nothing recorded', async (admin) => {
    const id = await signUpCustomer(EMAIL)
    await setConfirmed(id, false)
    const input = staffInput({ email: EMAIL, admin, memberships: admin ? [] : [{ branchId, role: 'staff' }] })
    await expectApiError(() => createStaff(db, actor, input), 409, 'EMAIL_NOT_VERIFIED', ['email'])
    expect(await grantsOf(id)).toEqual({ member: [], branches: [] })
    expect(await db.select().from(auditEvents).where(eq(auditEvents.targetId, id))).toEqual([])

    // Once they confirm it, the same request works.
    await setConfirmed(id, true)
    expect((await createStaff(db, actor, input)).staff).toMatchObject({ id, admin })
  })

  it('checks again when it saves', async () => {
    const id = await signUpCustomer(EMAIL)
    await expectApiError(() => createStaff(interleaved(db, () => setConfirmed(id, false)), actor, staffInput({ email: EMAIL })), 409, 'EMAIL_NOT_VERIFIED', ['email'])
    expect(await grantsOf(id)).toEqual({ member: [], branches: [] })
  })

  it('someone unconfirmed at another cafe is refused here, and keeps their access there', async () => {
    const other = await ensureTenant(db, 'tenant-2')
    const theirBranch = newId()
    await insertBranch(db, { id: theirBranch, name: 'Theirs', timezone: 'Asia/Phnom_Penh', tenantId: other })
    const id = await signUpCustomer(EMAIL)
    await addBranchStaff(db, theirBranch, id, 'staff', other)
    await setConfirmed(id, false)
    await expectApiError(() => createStaff(db, actor, staffInput({ email: EMAIL })), 409, 'EMAIL_NOT_VERIFIED', ['email'])
    expect(await grantsOf(id)).toEqual({ member: [{ tenantId: other, role: 'member' }], branches: [{ branchId: theirBranch, role: 'staff' }] })
  })

  describe('an account a cafe made', () => {
    let theirs: Actor
    let made: CreatedStaff
    const addThere = (on = db) => createStaff(on, theirs, staffInput({ admin: true, memberships: [] }))
    async function resetByEmail(newPassword: string) {
      await auth.api.requestPasswordReset({ body: { email: 'sophea@example.com', redirectTo: 'https://cafe.example/reset-password' } })
      const mails = await db.select().from(outboxMessages).where(eq(outboxMessages.kind, 'identity.reset-password'))
      const token = new URL((mails.at(-1)!.payload as { url: string }).url).pathname.split('/').at(-1)!
      await auth.api.resetPassword({ body: { token, newPassword } })
    }
    beforeEach(async () => {
      const other = await ensureTenant(db, 'tenant-2')
      const owner = await seedFirstOwner(db, other, { name: 'Their owner', email: 'their-owner@example.com' })
      theirs = { userId: owner!.staff.id, tenantId: other, role: 'owner' }
      made = await createStaff(db, actor, staffInput())
    })

    it('joins another cafe only once the person confirmed it by email, and then only their own password works', async () => {
      await expectApiError(() => addThere(), 409, 'EMAIL_NOT_VERIFIED', ['email'])
      expect((await grantsOf(made.staff.id)).member).toEqual([{ tenantId: TEST_TENANT, role: 'member' }])
      await resetByEmail('their own new password')
      expect((await addThere()).staff).toMatchObject({ id: made.staff.id, admin: true })
      await expect(signIn(auth, 'sophea@example.com', made.temporaryPassword!)).rejects.toThrow()
      await expect(signIn(auth, 'sophea@example.com', 'their own new password')).resolves.toBeDefined()
    })

    it('works in its own cafe meanwhile: signs in, chooses a password, gets more access, is disabled and added again', async () => {
      const headers = await signIn(auth, 'sophea@example.com', made.temporaryPassword!)
      await auth.api.changePassword({ headers, body: { currentPassword: made.temporaryPassword!, newPassword: 'a password of their own' } })
      const id = made.staff.id
      const access = { admin: true, memberships: [] }
      const { version } = await getStaffMember(db, actor, id)
      const admin = await updateStaffAccess(db, actor, id, { version, ...access }, { confirmAdminGrant: async () => {} })
      expect(admin.admin).toBe(true)
      await disableStaff(db, actor, id, { version: admin.version })
      expect((await createStaff(db, actor, staffInput())).staff).toMatchObject({ id, createdHere: true })
      expect(await db.select({ emailVerified: user.emailVerified }).from(user).where(eq(user.id, id))).toEqual([{ emailVerified: false }])
    })

    it('stays confirmed: its cafe can\'t reset the password from then on, so another cafe can add it (D331)', async () => {
      const reset = async () => resetStaffPassword(db, actor, made.staff.id, { version: (await getStaffMember(db, actor, made.staff.id)).version })
      await reset()
      await expectApiError(() => addThere(), 409, 'EMAIL_NOT_VERIFIED', ['email'])
      await resetByEmail('their own new password')
      await expectApiError(reset, 409, 'STAFF_EMAIL_CONFIRMED')
      await expect(addThere()).resolves.toMatchObject({ staff: { admin: true } })
    })

    it('made before accounts started unconfirmed: another cafe still waits for the person\'s own reset, once', async () => {
      // As it was saved then: marked confirmed, and an entry that doesn't say it starts unconfirmed.
      await setConfirmed(made.staff.id, true)
      await db.update(auditEvents).set({ metadata: sql`json_remove(${auditEvents.metadata}, '$.startsUnconfirmed')` })
      const early = await signIn(auth, 'sophea@example.com', made.temporaryPassword!)
      await db.update(user).set({ twoFactorEnabled: true, updatedAt: user.updatedAt }).where(eq(user.id, made.staff.id))
      await expectApiError(() => addThere(), 409, 'EMAIL_NOT_VERIFIED', ['email'])
      // Its own cafe manages it as before.
      const { version } = await getStaffMember(db, actor, made.staff.id)
      await updateStaffAccess(db, actor, made.staff.id, { version, admin: false, memberships: [{ branchId, role: 'manager' }] })

      await resetByEmail('their own new password')
      expect(await auth.api.getSession({ headers: early })).toBeNull()
      // Marked confirmed already, so its two-step sign-in stays.
      expect(await db.select({ on: user.twoFactorEnabled }).from(user).where(eq(user.id, made.staff.id))).toEqual([{ on: true }])
      expect(await db.select({ actorId: auditEvents.actorId, tenantId: auditEvents.tenantId }).from(auditEvents).where(eq(auditEvents.action, 'identity.email.confirm'))).toEqual([{ actorId: made.staff.id, tenantId: null }])
      await expect(addThere()).resolves.toMatchObject({ staff: { admin: true } })
      // Confirmed for good: another reset by email keeps it as it is and adds no entry.
      await resetByEmail('yet another password')
      expect(await db.$count(auditEvents, eq(auditEvents.action, 'identity.email.confirm'))).toBe(1)
    })
  })

  describe('changing the access of someone unconfirmed who had it before', () => {
    let id: string
    const change = async (access: Pick<UpdateStaffAccessInput, 'admin' | 'memberships'>, on = db) =>
      updateStaffAccess(on, actor, id, { version: (await getStaffMember(db, actor, id)).version, ...access }, { confirmAdminGrant: async () => {} })
    beforeEach(async () => {
      id = await signUpCustomer(EMAIL)
      await addBranchStaff(db, branchId, id, 'staff')
      await setConfirmed(id, false)
    })

    it.each([
      ['admin', () => ({ admin: true, memberships: [] })],
      ['a higher role', () => ({ admin: false, memberships: [{ branchId, role: 'manager' as const }] })],
      ['another branch', () => ({ admin: false, memberships: [{ branchId, role: 'staff' as const }, { branchId: otherBranchId, role: 'staff' as const }] })],
    ])('refuses to give %s, also when it changed at the save', async (_what, access) => {
      const before = await grantsOf(id)
      await expectApiError(() => change(access()), 409, 'EMAIL_NOT_VERIFIED')
      await setConfirmed(id, true)
      await expectApiError(() => change(access(), interleaved(db, () => setConfirmed(id, false))), 409, 'EMAIL_NOT_VERIFIED')
      expect(await grantsOf(id)).toEqual(before)
      await setConfirmed(id, true)
      await expect(change(access())).resolves.toMatchObject({ id })
    })

    it('still allows taking access away', async () => {
      await db.update(branchStaff).set({ role: 'manager' }).where(eq(branchStaff.userId, id))
      await expect(change({ admin: false, memberships: [{ branchId, role: 'staff' }] })).resolves.toMatchObject({ memberships: [{ branchId, role: 'staff' }] })
      await db.update(member).set({ role: 'owner' }).where(eq(member.userId, id))
      await expect(change({ admin: false, memberships: [{ branchId: otherBranchId, role: 'manager' }] })).resolves.toMatchObject({ admin: false })
      await disableStaff(db, actor, id, { version: (await getStaffMember(db, actor, id)).version })
      expect(await grantsOf(id)).toEqual({ member: [], branches: [] })
    })
  })
})

describe('input', () => {
  it('lowercases the email and needs some access', () => {
    expect(v.parse(createStaffSchema, { ...staffInput(), email: '  Sophea@Example.COM ' }).email).toBe('sophea@example.com')
    const none = v.safeParse(createStaffSchema, { ...staffInput(), memberships: [] })
    expect(none.success).toBe(false)
    expect(v.flatten(none.issues!).nested).toHaveProperty('memberships')
  })

  it('lists each branch once', () => {
    const twice = v.safeParse(updateStaffAccessSchema, { version: 1, admin: false, memberships: [{ branchId, role: 'staff' }, { branchId, role: 'manager' }] })
    expect(twice.success).toBe(false)
  })
})

describe('update access', () => {
  it('replaces the roles, ends the person\'s sessions and moves the version on', async () => {
    const created = await createStaff(db, actor, staffInput())
    const headers = await signIn(auth, 'sophea@example.com', created.temporaryPassword!)

    const updated = await updateStaffAccess(db, actor, created.staff.id, {
      version: created.staff.version,
      admin: false,
      memberships: [{ branchId: otherBranchId, role: 'manager' }],
    })
    expect(updated.memberships).toEqual([{ branchId: otherBranchId, branchName: 'Airport', role: 'manager' }])
    expect(updated.version).toBeGreaterThan(created.staff.version)
    expect(await auth.api.getSession({ headers })).toBeNull()
  })

  it('keeps sessions, version and audit history for the same assignments in another order', async () => {
    const created = await createStaff(db, actor, staffInput({ memberships: [{ branchId, role: 'staff' }, { branchId: otherBranchId, role: 'manager' }] }))
    const headers = await signIn(auth, created.staff.email, created.temporaryPassword!)
    const before = await db.select().from(auditEvents)
    const updated = await updateStaffAccess(db, actor, created.staff.id, {
      version: created.staff.version,
      admin: false,
      memberships: [{ branchId: otherBranchId, role: 'manager' }, { branchId, role: 'staff' }],
    })
    expect(updated.version).toBe(created.staff.version)
    expect(await auth.api.getSession({ headers })).not.toBeNull()
    expect(await db.select().from(auditEvents)).toHaveLength(before.length)
  })

  it('refuses a stale version and changes nothing', async () => {
    const created = await createStaff(db, actor, staffInput())
    const input = { version: created.staff.version, admin: false, memberships: [{ branchId, role: 'manager' as const }] }
    await updateStaffAccess(db, actor, created.staff.id, input)
    await expectApiError(() => updateStaffAccess(db, actor, created.staff.id, { ...input, memberships: [], admin: true }), 409, 'VERSION_CONFLICT')
    const [current] = (await listStaff(db, actor, { ...PAGE, search: 'sophea' })).items
    expect(current).toMatchObject({ admin: false, memberships: [{ role: 'manager' }] })
  })

  it('lets exactly one of two simultaneous saves of the same version through', async () => {
    const created = await createStaff(db, actor, staffInput())
    const save = (role: 'staff' | 'manager') => updateStaffAccess(db, actor, created.staff.id, { version: created.staff.version, admin: false, memberships: [{ branchId: otherBranchId, role }] })
    const results = await Promise.allSettled([save('manager'), save('staff')])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    const rejected = results.find(r => r.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toMatchObject({ statusCode: 409, data: { code: 'VERSION_CONFLICT' } })
  })

  it('lets admins grant admin, but never remove their own', async () => {
    const created = await createStaff(db, actor, staffInput())
    // Giving admin asks for the password (D246): refused unconfirmed, nothing changed.
    await expectApiError(() => updateStaffAccess(db, actor, created.staff.id, { version: created.staff.version, admin: true, memberships: [] }), 403, 'CONFIRMATION_REQUIRED')
    let asked = 0
    const confirmAdminGrant = async () => {
      asked++
    }
    const promoted = await updateStaffAccess(db, actor, created.staff.id, { version: created.staff.version, admin: true, memberships: [] }, { confirmAdminGrant })
    expect(promoted.admin).toBe(true)
    expect(asked).toBe(1)
    // Already an admin: changing their branches doesn't ask again.
    await updateStaffAccess(db, actor, created.staff.id, { version: promoted.version, admin: true, memberships: [{ branchId, role: 'manager' }] }, { confirmAdminGrant })
    expect(asked).toBe(1)

    const owner = (await listStaff(db, actor, { ...PAGE, search: 'owner' })).items[0]!
    await expectApiError(() => updateStaffAccess(db, actor, actor.userId, { version: owner.version, admin: false, memberships: [{ branchId, role: 'manager' }] }), 409, 'OWN_ACCESS')
  })

  it('keeps the admin\'s own session when they change their own branches', async () => {
    const created = await createStaff(db, actor, staffInput({ admin: true, memberships: [] }))
    const headers = await signIn(auth, 'sophea@example.com', created.temporaryPassword!)
    const self: Actor = { userId: created.staff.id, tenantId: TEST_TENANT, role: 'owner' }
    await updateStaffAccess(db, self, created.staff.id, { version: created.staff.version, admin: true, memberships: [{ branchId, role: 'manager' }] })
    expect(await auth.api.getSession({ headers })).not.toBeNull()
  })

  it('never leaves the cafe without an admin, even when two admins demote each other at once', async () => {
    const second = await createStaff(db, actor, staffInput({ admin: true, memberships: [] }))
    const owner = (await listStaff(db, actor, { ...PAGE, search: 'owner' })).items[0]!
    // Both read each other's version, then both save: the owner demotes the second admin first…
    await updateStaffAccess(db, actor, second.staff.id, { version: second.staff.version, admin: false, memberships: [{ branchId, role: 'staff' }] })
    // …and the second admin's request, already past its permission check, demotes the owner.
    const secondActor: Actor = { userId: second.staff.id, tenantId: TEST_TENANT, role: 'owner' }
    await expectApiError(() => updateStaffAccess(db, secondActor, actor.userId, { version: owner.version, admin: false, memberships: [{ branchId, role: 'staff' }] }), 409, 'LAST_ADMIN')
    expect((await listStaff(db, actor, { ...PAGE, role: 'admin' })).total).toBe(1)
  })
})

describe('disable', () => {
  it('takes all access away and signs the person out; the account stays a customer', async () => {
    const created = await createStaff(db, actor, staffInput({ admin: true, memberships: [{ branchId, role: 'manager' }] }))
    const headers = await signIn(auth, 'sophea@example.com', created.temporaryPassword!)

    await disableStaff(db, actor, created.staff.id, { version: created.staff.version })

    expect(await auth.api.getSession({ headers })).toBeNull()
    expect((await listStaff(db, actor, PAGE)).items.map(s => s.email)).toEqual(['owner@example.com'])
    const [row] = await db.select({ role: user.role }).from(user).where(eq(user.id, created.staff.id))
    expect(row!.role).toBe('customer')
    // They can still sign in, as a customer.
    await expect(signIn(auth, 'sophea@example.com', created.temporaryPassword!)).resolves.toBeDefined()
  })

  it('refuses disabling oneself, and a stale version', async () => {
    const owner = (await listStaff(db, actor, { ...PAGE, search: 'owner' })).items[0]!
    await expectApiError(() => disableStaff(db, actor, actor.userId, { version: owner.version }), 409, 'OWN_ACCESS')

    const created = await createStaff(db, actor, staffInput())
    await expectApiError(() => disableStaff(db, actor, created.staff.id, { version: created.staff.version - 1 }), 409, 'VERSION_CONFLICT')
  })

  it('answers 404 for an unknown account', async () => {
    expect(await failure(disableStaff(db, actor, newId(), { version: 1 }))).toEqual({ status: 404, code: 'NOT_FOUND' })
  })
})

// Slow: each test hashes and checks several passwords (scrypt, CPU-bound; vitest.config.ts).
describe('reset password (step 10.1, D115)', { tags: ['slow'] }, () => {
  it('does not issue a staff password when the account is erased at commit', async () => {
    const created = await createStaff(db, actor, staffInput())
    const { id, version } = created.staff
    const credentials = await db.select().from(account).where(eq(account.userId, id))
    const racing = interleaved(db, () => db.update(user).set({ anonymizedAt: new Date(), updatedAt: new Date(version) }).where(eq(user.id, id)))
    await expectApiError(() => resetStaffPassword(racing, actor, id, { version }), 409, 'VERSION_CONFLICT')
    await expectApiError(() => resetStaffPassword(db, actor, id, { version }), 404, 'NOT_FOUND')
    expect(await db.select().from(account).where(eq(account.userId, id))).toEqual(credentials)
    expect(await db.select({ action: auditEvents.action }).from(auditEvents).where(eq(auditEvents.targetId, id))).toEqual([{ action: 'staff.create' }])
  })

  it('gives a new temporary password: the old one stops working, every session ends, and they must change it', async () => {
    const created = await createStaff(db, actor, staffInput())
    const headers = await signIn(auth, 'sophea@example.com', created.temporaryPassword!)

    const reset = await resetStaffPassword(db, actor, created.staff.id, { version: created.staff.version })
    expectOutput(apiContract.admin.staff.resetPassword, reset)
    expectOutput(apiContract.admin.staff.list, await listStaff(db, actor, { page: 1, pageSize: 20 }))

    expect(reset.temporaryPassword).toMatch(/^[A-Za-z2-9]{4}(-[A-Za-z2-9]{4}){3}$/)
    expect(reset.temporaryPassword).not.toBe(created.temporaryPassword)
    expect(reset.staff).toMatchObject({ id: created.staff.id, mustChangePassword: true })
    expect(reset.staff.version).toBeGreaterThan(created.staff.version)
    expect(await auth.api.getSession({ headers })).toBeNull()
    await expect(signIn(auth, 'sophea@example.com', created.temporaryPassword!)).rejects.toThrow()
    const fresh = await signIn(auth, 'sophea@example.com', reset.temporaryPassword)
    expect((await auth.api.getSession({ headers: fresh }))?.user).toMatchObject({ mustChangePassword: true })
  })

  it('works for a person who had changed their password (must change again), and for another admin', async () => {
    const created = await createStaff(db, actor, staffInput({ admin: true, memberships: [] }))
    await db.update(user).set({ mustChangePassword: false }).where(eq(user.id, created.staff.id))
    const [current] = (await listStaff(db, actor, { ...PAGE, search: 'sophea' })).items
    const reset = await resetStaffPassword(db, actor, created.staff.id, { version: current!.version })
    expect(reset.staff).toMatchObject({ admin: true, mustChangePassword: true })
  })

  it('audits who reset whose password, never the password', async () => {
    const created = await createStaff(db, actor, staffInput())
    const reset = await resetStaffPassword(db, actor, created.staff.id, { version: created.staff.version })
    const rows = await db.select().from(auditEvents).where(eq(auditEvents.action, 'staff.password.reset'))
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ actorId: actor.userId, targetType: 'user', targetId: created.staff.id })
    expect(JSON.stringify(rows[0])).not.toContain(reset.temporaryPassword)
  })

  it('refuses one\'s own password, a stale version, a customer and an unknown account', async () => {
    const owner = (await listStaff(db, actor, { ...PAGE, search: 'owner' })).items[0]!
    await expectApiError(() => resetStaffPassword(db, actor, actor.userId, { version: owner.version }), 409, 'OWN_ACCESS')

    const created = await createStaff(db, actor, staffInput())
    await expectApiError(() => resetStaffPassword(db, actor, created.staff.id, { version: created.staff.version - 1 }), 409, 'VERSION_CONFLICT')
    // Still the first password: nothing changed.
    await expect(signIn(auth, 'sophea@example.com', created.temporaryPassword!)).resolves.toBeDefined()

    // A customer resets by email; a disabled staff member is a customer again.
    const customerId = await signUpCustomer('guest@example.com')
    expect(await failure(resetStaffPassword(db, actor, customerId, { version: 1 }))).toEqual({ status: 404, code: 'NOT_FOUND' })
    await disableStaff(db, actor, created.staff.id, { version: created.staff.version })
    expect(await failure(resetStaffPassword(db, actor, created.staff.id, { version: created.staff.version }))).toEqual({ status: 404, code: 'NOT_FOUND' })
    expect(await failure(resetStaffPassword(db, actor, newId(), { version: 1 }))).toEqual({ status: 404, code: 'NOT_FOUND' })
  })

  /** The person's version now, as the staff page has it. */
  const versionOf = async (id: string) => (await getStaffMember(db, actor, id)).version

  describe('only for an account made for this cafe (D316)', () => {
    /** Nothing about the sign-in changed: the password still works and no reset was recorded. */
    async function expectUnchanged(email: string, password: string) {
      await expect(signIn(auth, email, password)).resolves.toBeDefined()
      expect(await db.select().from(auditEvents).where(eq(auditEvents.action, 'staff.password.reset'))).toEqual([])
    }

    it('refuses an account the person already had; the page knows it, and they reset it by email', async () => {
      const email = 'dara@example.com'
      const id = await signUpCustomer(email)
      const { staff } = await createStaff(db, actor, staffInput({ email }))
      expect(staff.createdHere).toBe(false)
      expect((await listStaff(db, actor, PAGE)).items.map(s => [s.email, s.createdHere])).toEqual([[email, false], ['owner@example.com', true]])
      await expectApiError(() => resetStaffPassword(db, actor, id, { version: staff.version }), 409, 'STAFF_OWN_PASSWORD')
      await expectUnchanged(email, 'the customer password')

      await auth.api.requestPasswordReset({ body: { email, redirectTo: 'https://cafe.example/reset-password' } })
      const [mail] = await db.select().from(outboxMessages).where(eq(outboxMessages.kind, 'identity.reset-password'))
      const token = new URL((mail!.payload as { url: string }).url).pathname.split('/').at(-1)!
      await auth.api.resetPassword({ body: { token, newPassword: 'their own new password' } })
      const headers = await signIn(auth, email, 'their own new password')
      expect((await auth.api.getSession({ headers }))?.user).toMatchObject({ id, mustChangePassword: false })
    })

    it('still refuses it after they were disabled and added again', async () => {
      const id = await signUpCustomer('dara@example.com')
      const first = await createStaff(db, actor, staffInput({ email: 'dara@example.com' }))
      await disableStaff(db, actor, id, { version: first.staff.version })
      const { staff } = await createStaff(db, actor, staffInput({ email: 'dara@example.com' }))
      await expectApiError(() => resetStaffPassword(db, actor, id, { version: staff.version }), 409, 'STAFF_OWN_PASSWORD')
    })

    it('allows an account this cafe made, also after they were disabled and added again', async () => {
      const made = await createStaff(db, actor, staffInput())
      expect(made.staff.createdHere).toBe(true)
      await disableStaff(db, actor, made.staff.id, { version: made.staff.version })
      const again = await createStaff(db, actor, staffInput())
      expect(again).toMatchObject({ temporaryPassword: null, staff: { createdHere: true } })
      const { temporaryPassword } = await resetStaffPassword(db, actor, made.staff.id, { version: again.staff.version })
      await expect(signIn(auth, 'sophea@example.com', temporaryPassword)).resolves.toBeDefined()
    })

    it('refuses an account with no record of who made it', async () => {
      const id = await signUpCustomer('dara@example.com')
      await addBranchStaff(db, branchId, id, 'staff')
      expect((await getStaffMember(db, actor, id)).createdHere).toBe(false)
      const version = await versionOf(id)
      await expectApiError(() => resetStaffPassword(db, actor, id, { version }), 409, 'STAFF_OWN_PASSWORD')
      await expectUnchanged('dara@example.com', 'the customer password')
      // An entry that doesn't say whether the account existed says nothing.
      await db.batch([auditStatement(db, actor, { action: 'staff.create', targetType: 'user', targetId: id, metadata: { tenantId: TEST_TENANT } })])
      await expectApiError(() => resetStaffPassword(db, actor, id, { version }), 409, 'STAFF_OWN_PASSWORD')
    })

    it('counts only this cafe\'s own record: another cafe having made the account isn\'t enough', async () => {
      const other = await ensureTenant(db, 'tenant-2')
      const otherOwner = await seedFirstOwner(db, other, { name: 'Their owner', email: 'their-owner@example.com' })
      const theirs: Actor = { userId: otherOwner!.staff.id, tenantId: other, role: 'owner' }
      const theirBranch = newId()
      await insertBranch(db, { id: theirBranch, name: 'Their branch', timezone: 'Asia/Phnom_Penh', tenantId: other })
      const made = await createStaff(db, theirs, staffInput({ memberships: [{ branchId: theirBranch, role: 'staff' }] }))
      await disableStaff(db, theirs, made.staff.id, { version: made.staff.version })
      await setConfirmed(made.staff.id, true)

      const { staff } = await createStaff(db, actor, staffInput())
      expect(staff.createdHere).toBe(false)
      await expectApiError(() => resetStaffPassword(db, actor, staff.id, { version: staff.version }), 409, 'STAFF_OWN_PASSWORD')
      await expectUnchanged('sophea@example.com', made.temporaryPassword!)
    })

    it('checks the record again when it saves', async () => {
      const { staff, temporaryPassword } = await createStaff(db, actor, staffInput())
      const racing = interleaved(db, () => db.delete(auditEvents).where(eq(auditEvents.targetId, staff.id)))
      await expectApiError(() => resetStaffPassword(racing, actor, staff.id, { version: staff.version }), 409, 'STAFF_OWN_PASSWORD')
      await expectUnchanged('sophea@example.com', temporaryPassword!)
    })

    it('an account changed between the read and the save gets no new password', async () => {
      const { staff, temporaryPassword } = await createStaff(db, actor, staffInput())
      const racing = interleaved(db, () => db.update(user).set({ updatedAt: new Date(staff.version + 1) }).where(eq(user.id, staff.id)))
      await expectApiError(() => resetStaffPassword(racing, actor, staff.id, { version: staff.version }), 409, 'VERSION_CONFLICT')
      await expectUnchanged('sophea@example.com', temporaryPassword!)
    })
  })

  describe('only until the person confirms the email (D331)', () => {
    const EMAIL = 'sophea@example.com'
    const OWN = 'a password of their own'
    const reset = async (id: string, on = db) => resetStaffPassword(on, actor, id, { version: await versionOf(id) })
    /** The person's own confirmation link, opened while signed in with `password`. */
    async function confirmEmail(id: string, password: string) {
      const headers = await signIn(auth, EMAIL, password)
      const current = await auth.api.getSession({ headers })
      return confirmByLink(db, id, current!.session.id)
    }

    it('the usual start: a temporary password, their own, reset while unconfirmed, then confirmed and theirs alone', async () => {
      const { staff, temporaryPassword } = await createStaff(db, actor, staffInput())
      expect(staff).toMatchObject({ createdHere: true, awaitingConfirmation: true })
      const choose = async (current: string, newPassword: string) => auth.api.changePassword({ headers: await signIn(auth, EMAIL, current), body: { currentPassword: current, newPassword } })
      await choose(temporaryPassword!, 'their first password')
      // Forgotten before they confirmed: the cafe can still help.
      const again = await reset(staff.id)
      expect(again.staff).toMatchObject({ awaitingConfirmation: true, mustChangePassword: true })
      await choose(again.temporaryPassword, OWN)

      expect(await confirmEmail(staff.id, OWN)).toBe(true)
      expect(await getStaffMember(db, actor, staff.id)).toMatchObject({ createdHere: true, awaitingConfirmation: false })
      expect((await listStaff(db, actor, PAGE)).items.map(member => [member.email, member.awaitingConfirmation])).toEqual([['owner@example.com', true], [EMAIL, false]])
      await expectApiError(() => reset(staff.id), 409, 'STAFF_EMAIL_CONFIRMED')
      await expect(signIn(auth, EMAIL, OWN)).resolves.toBeDefined()
    })

    it('a confirmation at the same moment wins', async () => {
      const { staff, temporaryPassword } = await createStaff(db, actor, staffInput())
      // The version stays, so only the reset's own check in the batch can see it.
      const racing = interleaved(db, () => setConfirmed(staff.id, true))
      await expectApiError(() => reset(staff.id, racing), 409, 'STAFF_EMAIL_CONFIRMED')
      await expect(signIn(auth, EMAIL, temporaryPassword!)).resolves.toBeDefined()
      expect(await db.select().from(auditEvents).where(eq(auditEvents.action, 'staff.password.reset'))).toEqual([])
    })

    it('a reset by the cafe while the person\'s own emailed reset is saving: their password is the one that works', async () => {
      const { staff } = await createStaff(db, actor, staffInput())
      let theirs = ''
      const racing = interleaved(db, async () => {
        theirs = (await reset(staff.id)).temporaryPassword
      })
      await confirmByReset(racing, staff.id, () => hashPassword(OWN))
      await expect(signIn(auth, EMAIL, theirs)).rejects.toThrow()
      const headers = await signIn(auth, EMAIL, OWN)
      expect((await auth.api.getSession({ headers }))?.user).toMatchObject({ emailVerified: true, mustChangePassword: false })
    })

    it('a temporary password from the platform asks for a new confirmation, but doesn\'t give the reset back to the cafe', async () => {
      const { staff } = await createStaff(db, actor, staffInput())
      await confirmByReset(db, staff.id, () => hashPassword(OWN))
      const superadmin = await createUser(db, 'super@example.com', 'Super')
      await db.update(user).set({ role: 'superadmin' }).where(eq(user.id, superadmin.id))
      await setTemporaryPassword(db, { userId: superadmin.id }, staff.id, { version: await versionOf(staff.id), reason: 'Lost their phone' })
      expect(await db.select({ emailVerified: user.emailVerified }).from(user).where(eq(user.id, staff.id))).toEqual([{ emailVerified: false }])
      expect((await getStaffMember(db, actor, staff.id)).awaitingConfirmation).toBe(false)
      await expectApiError(() => reset(staff.id), 409, 'STAFF_EMAIL_CONFIRMED')
    })

    it('two cafes: neither resets a confirmed person, and the other cafe never could', async () => {
      const other = await ensureTenant(db, 'tenant-2')
      const owner = await seedFirstOwner(db, other, { name: 'Their owner', email: 'their-owner@example.com' })
      const theirs: Actor = { userId: owner!.staff.id, tenantId: other, role: 'owner' }
      const { staff } = await createStaff(db, actor, staffInput())
      const there = async () => resetStaffPassword(db, theirs, staff.id, { version: await versionOf(staff.id) })
      await expectApiError(there, 404, 'NOT_FOUND')
      await confirmByReset(db, staff.id, () => hashPassword(OWN))
      const added = await createStaff(db, theirs, staffInput({ admin: true, memberships: [] }))
      expect(added.staff).toMatchObject({ createdHere: false, awaitingConfirmation: false })
      await disableStaff(db, actor, staff.id, { version: added.staff.version })
      // Only the other cafe's now: it didn't make the account.
      await expectApiError(async () => resetStaffPassword(db, theirs, staff.id, { version: (await getStaffMember(db, theirs, staff.id)).version }), 409, 'STAFF_OWN_PASSWORD')
      await createStaff(db, actor, staffInput())
      await disableStaff(db, theirs, staff.id, { version: await versionOf(staff.id) })
      await expectApiError(() => reset(staff.id), 409, 'STAFF_EMAIL_CONFIRMED')
      await expect(signIn(auth, EMAIL, OWN)).resolves.toBeDefined()
    })
  })

  it('two admins resetting the same person at once: one wins, and only its password works', async () => {
    const created = await createStaff(db, actor, staffInput())
    const second = await createStaff(db, actor, staffInput({ name: 'Dara', email: 'dara@example.com', admin: true, memberships: [] }))
    const secondActor: Actor = { userId: second.staff.id, tenantId: TEST_TENANT, role: 'owner' }
    const input = { version: created.staff.version }
    const results = await Promise.allSettled([resetStaffPassword(db, actor, created.staff.id, input), resetStaffPassword(db, secondActor, created.staff.id, input)])

    const won = results.filter(r => r.status === 'fulfilled')
    expect(won).toHaveLength(1)
    expect((results.find(r => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ statusCode: 409, data: { code: 'VERSION_CONFLICT' } })
    // The admin who saw a password can hand over one that works.
    await expect(signIn(auth, 'sophea@example.com', won[0]!.value.temporaryPassword)).resolves.toBeDefined()
  })
})

describe('list', () => {
  beforeEach(async () => {
    await createStaff(db, actor, staffInput({ name: 'Sophea', email: 'sophea@example.com', memberships: [{ branchId, role: 'staff' }] }))
    await createStaff(db, actor, staffInput({ name: 'Vanna', email: 'vanna@example.com', memberships: [{ branchId: otherBranchId, role: 'manager' }, { branchId, role: 'staff' }] }))
    await signUpCustomer('customer@example.com')
  })

  it('lists people with access only, by name, with their branches', async () => {
    const page = await listStaff(db, actor, PAGE)
    expect(page.items.map(s => s.name)).toEqual(['Owner', 'Sophea', 'Vanna'])
    expect(page.items[2]!.memberships.map(m => m.branchName)).toEqual(['Airport', 'Riverside'])
    expect(page).toMatchObject({ total: 3, totalPages: 1 })
  })

  it('shows each person\'s two-step sign-in status (D242)', async () => {
    await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.email, 'vanna@example.com'))
    const page = await listStaff(db, actor, PAGE)
    expect(page.items.map(s => [s.name, s.twoFactorEnabled])).toEqual([['Owner', false], ['Sophea', false], ['Vanna', true]])
  })

  it('filters by role, branch and search, and paginates', async () => {
    expect((await listStaff(db, actor, { ...PAGE, role: 'admin' })).items.map(s => s.name)).toEqual(['Owner'])
    expect((await listStaff(db, actor, { ...PAGE, role: 'manager' })).items.map(s => s.name)).toEqual(['Vanna'])
    expect((await listStaff(db, actor, { ...PAGE, branchId: otherBranchId })).items.map(s => s.name)).toEqual(['Vanna'])
    expect((await listStaff(db, actor, { ...PAGE, branchId, role: 'manager' })).items).toEqual([])
    expect((await listStaff(db, actor, { ...PAGE, search: 'VANNA@' })).items.map(s => s.name)).toEqual(['Vanna'])
    expect((await listStaff(db, actor, { ...PAGE, search: '%' })).items).toEqual([])
    expect(await listStaff(db, actor, { page: 2, pageSize: 2 })).toMatchObject({ items: [{ name: 'Vanna' }], total: 3, totalPages: 2 })
  })

  // D1 refuses a LIKE pattern over 50 bytes, so a search is matched with instr(), not like.
  describe('long and literal searches', () => {
    const SLASH = String.fromCharCode(92)
    const ASCII_49 = 'a'.repeat(30) + 'Name' + 'b'.repeat(15)
    const KHMER_17 = 'ស'.repeat(17)
    const SYMBOLS = `Fifty% _off_ ${SLASH} Sam`
    const NAME_MAX = 100
    const names = async (search: string, query: object = {}) => (await listStaff(db, actor, { ...PAGE, search, ...query })).items.map(s => s.name).sort()

    beforeEach(async () => {
      await createStaff(db, actor, staffInput({ name: ASCII_49, email: 'ascii@example.com', memberships: [] }))
      await createStaff(db, actor, staffInput({ name: KHMER_17, email: 'khmer@example.com', memberships: [] }))
      await createStaff(db, actor, staffInput({ name: `${KHMER_17} Mixed`, email: 'mixed@example.com', memberships: [] }))
      await createStaff(db, actor, staffInput({ name: SYMBOLS, email: 'symbols@example.com', memberships: [] }))
      await createStaff(db, actor, staffInput({ name: 'z'.repeat(NAME_MAX), email: 'max@example.com', memberships: [] }))
    })

    it('finds what a 50-byte LIKE pattern could not hold, ignoring ASCII case', async () => {
      expect(ASCII_49).toHaveLength(49)
      expect(await names(ASCII_49)).toEqual([ASCII_49])
      expect(await names(ASCII_49.toUpperCase())).toEqual([ASCII_49])
      expect(await names(KHMER_17)).toEqual([KHMER_17, `${KHMER_17} Mixed`].sort())
      expect(await names(`${KHMER_17} mixed`)).toEqual([`${KHMER_17} Mixed`])
      expect(await names('z'.repeat(NAME_MAX))).toEqual(['z'.repeat(NAME_MAX)])
      expect(await names('z'.repeat(NAME_MAX).replace(/z$/, 'y'))).toEqual([])
      expect(await names('ស'.repeat(NAME_MAX))).toEqual([])
      expect(await names('MAX@EXAMPLE.COM')).toEqual(['z'.repeat(NAME_MAX)])
      expect(await names('x'.repeat(NAME_MAX) + '@example.com')).toEqual([])
    })

    it('treats %, _ and backslash as plain characters', async () => {
      for (const search of ['%', '_', SLASH, '% _off_ ', `${SLASH} Sam`]) expect(await names(search)).toEqual([SYMBOLS])
      expect(await names('_ff_')).toEqual([])
      expect(await names('%'.repeat(25))).toEqual([])
      expect(await names(SLASH.repeat(60))).toEqual([])
    })

    it('keeps the page and the total in step, with the other filters', async () => {
      const page = await listStaff(db, actor, { page: 2, pageSize: 1, search: KHMER_17 })
      expect(page).toMatchObject({ items: [{}], total: 2, totalPages: 2 })
      expect((await listStaff(db, actor, { ...PAGE, search: KHMER_17, role: 'admin' })).total).toBe(0)
      expect((await listStaff(db, actor, { ...PAGE, search: ASCII_49, branchId })).total).toBe(0)
    })
  })
})

// The list starts from the cafe's own memberships and looks users up by primary key; `user` holds
// every customer and guest of every cafe, so a check per user would grow with them.
describe('list from the cafe\'s memberships', () => {
  const OTHER = 'tenant-2'
  const everyone = async (query: object = {}) => (await listStaff(db, actor, { ...PAGE, ...query })).items.map(s => s.name)
  let archivedBranchId: string
  let theirBranchId: string

  beforeEach(async () => {
    archivedBranchId = await addBranch('Closed', 'archived')
    await ensureTenant(db, OTHER)
    theirBranchId = newId()
    await insertBranch(db, { id: theirBranchId, name: 'Theirs', timezone: 'Asia/Phnom_Penh', tenantId: OTHER })
    // Customers and guests of every cafe, far more than this cafe's staff.
    for (let start = 0; start < 120; start += 12) {
      await db.insert(user).values(Array.from({ length: 12 }, (_, i) => ({ id: `crowd-${start + i}`, name: `Crowd ${start + i}`, email: `crowd${start + i}@example.com` })))
    }
    // Vanna works at three branches (one archived since). A second membership row is refused by the
    // database (`member_organization_user_unique`, D235; tested in `migrations.test.ts`).
    const vanna = (await createStaff(db, actor, staffInput({ name: 'Vanna', email: 'vanna@example.com', memberships: [{ branchId, role: 'staff' }, { branchId: otherBranchId, role: 'manager' }] }))).staff
    await addBranchStaff(db, archivedBranchId, vanna.id, 'staff')
    await createStaff(db, actor, staffInput({ name: 'Sophea', email: 'sophea@example.com', memberships: [{ branchId, role: 'staff' }] }))
    const closed = (await createStaff(db, actor, staffInput({ name: 'Closed hand', email: 'closed@example.com', memberships: [] }))).staff
    await addBranchStaff(db, archivedBranchId, closed.id, 'manager')
    // The other cafe: its own owner, and Vanna and a customer working there too.
    await addBranchStaff(db, theirBranchId, vanna.id, 'manager', OTHER)
    await addBranchStaff(db, theirBranchId, 'crowd-1', 'manager', OTHER)
    await db.insert(member).values({ id: newId(), organizationId: OTHER, userId: 'crowd-2', role: 'owner', createdAt: new Date() })
  })

  it('returns each person once, however many branches they work at', async () => {
    expect(await everyone()).toEqual(['Closed hand', 'Owner', 'Sophea', 'Vanna'])
    expect(await listStaff(db, actor, PAGE)).toMatchObject({ total: 4 })
    expect(await everyone({ role: 'staff' })).toEqual(['Sophea', 'Vanna'])
    expect(await listStaff(db, actor, { ...PAGE, role: 'staff' })).toMatchObject({ total: 2 })
    expect(await everyone({ role: 'manager' })).toEqual(['Closed hand', 'Vanna'])
    expect(await everyone({ branchId })).toEqual(['Sophea', 'Vanna'])
    expect(await everyone({ branchId, search: 'VAN' })).toEqual(['Vanna'])
    expect(await everyone({ branchId, role: 'staff', search: 'a' })).toEqual(['Sophea', 'Vanna'])
    expect((await listStaff(db, actor, { ...PAGE, search: 'a' })).total).toBe(await everyone({ search: 'a' }).then(names => names.length))
  })

  it('keeps people at an archived branch', async () => {
    expect(await everyone({ branchId: archivedBranchId })).toEqual(['Closed hand', 'Vanna'])
    expect(await everyone({ branchId: archivedBranchId, role: 'manager' })).toEqual(['Closed hand'])
  })

  it('answers the admin filter from owners alone, with or without a branch', async () => {
    expect(await everyone({ role: 'admin' })).toEqual(['Owner'])
    expect(await everyone({ role: 'admin', branchId })).toEqual([])
    const [sophea] = (await listStaff(db, actor, { ...PAGE, search: 'sophea' })).items
    await updateStaffAccess(db, actor, sophea!.id, { version: sophea!.version, admin: true, memberships: [{ branchId, role: 'staff' }] }, { confirmAdminGrant: async () => {} })
    expect(await everyone({ role: 'admin', branchId })).toEqual(['Sophea'])
  })

  it('never shows the other cafe\'s people or branches', async () => {
    expect(await everyone({ branchId: theirBranchId })).toEqual([])
    expect(await everyone({ search: 'crowd' })).toEqual([])
    const theirs: Actor = { userId: actor.userId, tenantId: OTHER, role: 'owner' }
    expect((await listStaff(db, theirs, PAGE)).items.map(s => s.name).sort()).toEqual(['Crowd 1', 'Crowd 2', 'Vanna'])
    expect((await listStaff(db, theirs, { ...PAGE, role: 'admin' })).items.map(s => s.name)).toEqual(['Crowd 2'])
    expect((await listStaff(db, theirs, { ...PAGE, role: 'manager' })).items.map(s => s.name)).toEqual(['Crowd 1', 'Vanna'])
    expect((await listStaff(db, theirs, { ...PAGE, branchId })).items).toEqual([])
  })

  it('pages stably: every person once across pages, totals matching', async () => {
    const seen: string[] = []
    for (const page of [1, 2, 3]) {
      const result = await listStaff(db, actor, { page, pageSize: 2 })
      expect(result).toMatchObject({ total: 4, totalPages: 2 })
      seen.push(...result.items.map(s => s.name))
    }
    expect(seen).toEqual(['Closed hand', 'Owner', 'Sophea', 'Vanna'])
  })

  it('looks users up by key from the memberships, never scanning every account', async () => {
    const seen: { sql: string, params: unknown[] }[] = []
    const probe = await createTestDb({ logger: { logQuery: (statement, params) => void seen.push({ sql: statement, params }) } })
    // libsql's logger omits batches: inspect both page statements before they execute (D194).
    const batch = probe.batch.bind(probe)
    probe.batch = ((items) => {
      for (const item of items) {
        seen.push((item as unknown as { toSQL: () => { sql: string, params: unknown[] } }).toSQL())
      }
      return batch(items)
    }) as typeof probe.batch
    const plan = (probe as unknown as { $client: { execute: (statement: { sql: string, args: unknown[] }) => Promise<{ rows: Record<string, unknown>[] }> } }).$client
    const probeBranch = newId()
    await insertBranch(probe, { id: probeBranch, name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
    const owner = await seedFirstOwner(probe, TEST_TENANT, { name: 'Owner', email: 'owner@example.com' })
    for (let i = 0; i < 30; i++) await createUser(probe, `crowd${i}@example.com`)
    const asOwner: Actor = { userId: owner!.staff.id, tenantId: TEST_TENANT, role: 'owner' }
    const queries: Partial<StaffListQuery>[] = [{}, { search: 'own' }, { role: 'admin' }, { role: 'manager' }, { branchId: probeBranch }, { branchId: probeBranch, role: 'staff', search: 'a' }, { role: 'admin', branchId: probeBranch }]
    for (const query of queries) {
      seen.length = 0
      const { items } = await listStaff(probe, asOwner, { ...PAGE, ...query })
      const reads = seen.filter(s => /from "user"/.test(s.sql))
      expect(reads, JSON.stringify(query)).toHaveLength(items.length ? 3 : 2) // the page and the count; and who hasn't confirmed, of the people made here
      for (const read of reads) {
        const details = (await plan.execute({ sql: `explain query plan ${read.sql}`, args: read.params })).rows.map(r => String(r.detail))
        expect(details.filter(d => /^SCAN (user|audit_events)\b/.test(d)), `${JSON.stringify(query)}: ${details.join(' | ')}`).toEqual([])
      }
    }
  })
})

describe('seed', () => {
  it('creates the cafe (a tenant) once, then finds it', async () => {
    const fresh = await createTestDb()
    const tenant = await seedTenant(fresh, { name: 'NUK Cafe', slug: 'nuk' })
    expect(tenant).toMatchObject({ name: 'NUK Cafe', slug: 'nuk', created: true })
    expect(await seedTenant(fresh, { name: 'NUK Cafe', slug: 'nuk' })).toEqual({ ...tenant, created: false })
    // Another address is another cafe, never the oldest one (D221).
    expect(await seedTenant(fresh, { name: 'Other', slug: 'other' })).toMatchObject({ slug: 'other', created: true })
  })

  it('creates the cafe\'s first owner once, then does nothing', async () => {
    const fresh = await createTestDb()
    const { id } = await seedTenant(fresh, { name: 'NUK Cafe', slug: 'nuk' })
    const first = await seedFirstOwner(fresh, id, { name: 'Owner', email: ' Owner@Example.com ' })
    expect(first).toMatchObject({ staff: { email: 'owner@example.com', admin: true, mustChangePassword: true } })
    expect(first!.temporaryPassword).toBeTruthy()
    expect(await seedFirstOwner(fresh, id, { name: 'Other', email: 'other@example.com' })).toBeNull()
  })

  it('creates a demo branch only while the cafe has none', async () => {
    const fresh = await createTestDb()
    const { id } = await seedTenant(fresh, { name: 'NUK Cafe', slug: 'nuk' })
    expect(await seedDemoBranch(fresh, id, { timezone: 'Asia/Phnom_Penh' })).toMatchObject({ name: 'Main branch' })
    expect(await seedDemoBranch(fresh, id, { timezone: 'Asia/Phnom_Penh' })).toBeNull()
  })
})

// One account can belong to several cafes (D134): each cafe manages its own memberships, sees only
// its own people, and can't change what the account means elsewhere.
describe('tenants', () => {
  const OTHER = 'tenant-2'
  let theirs: Actor
  let theirBranch: string

  beforeEach(async () => {
    await ensureTenant(db, OTHER)
    theirBranch = newId()
    await insertBranch(db, { id: theirBranch, name: 'Their branch', timezone: 'Asia/Phnom_Penh', tenantId: OTHER })
    const owner = await seedFirstOwner(db, OTHER, { name: 'Their owner', email: 'their-owner@example.com' })
    theirs = { userId: owner!.staff.id, tenantId: OTHER, role: 'owner' }
  })

  it('lists only the cafe\'s own people, and another cafe\'s person is 404 to every action', async () => {
    const ours = await createStaff(db, actor, staffInput())
    expect((await listStaff(db, theirs, PAGE)).items.map(s => s.email)).toEqual(['their-owner@example.com'])
    expect(await failure(getStaffMember(db, theirs, ours.staff.id))).toEqual({ status: 404, code: 'NOT_FOUND' })
    const version = { version: ours.staff.version }
    expect(await failure(updateStaffAccess(db, theirs, ours.staff.id, { ...version, admin: false, memberships: [{ branchId: theirBranch, role: 'staff' }] }))).toEqual({ status: 404, code: 'NOT_FOUND' })
    expect(await failure(disableStaff(db, theirs, ours.staff.id, version))).toEqual({ status: 404, code: 'NOT_FOUND' })
    expect(await failure(resetStaffPassword(db, theirs, ours.staff.id, version))).toEqual({ status: 404, code: 'NOT_FOUND' })
    // Nothing changed here.
    expect(await getStaffMember(db, actor, ours.staff.id)).toEqual(ours.staff)
  })

  it('shows two-step status for the cafe\'s own people only (D242)', async () => {
    const ours = await createStaff(db, actor, staffInput())
    await db.update(user).set({ twoFactorEnabled: true }).where(eq(user.id, ours.staff.id))
    expect((await listStaff(db, theirs, PAGE)).items.map(s => [s.email, s.twoFactorEnabled])).toEqual([['their-owner@example.com', false]])
    expect((await listStaff(db, actor, PAGE)).items.find(s => s.id === ours.staff.id)?.twoFactorEnabled).toBe(true)
  })

  it('searches only the cafe\'s own people, also with a search past 50 bytes', async () => {
    const long = 'Long name '.repeat(8).trim()
    await createStaff(db, actor, staffInput({ name: long, email: 'mine@example.com' }))
    await createStaff(db, theirs, staffInput({ name: long, email: 'their-long@example.com', memberships: [{ branchId: theirBranch, role: 'staff' }] }))
    expect((await listStaff(db, actor, { ...PAGE, search: long })).items.map(s => s.email)).toEqual(['mine@example.com'])
    expect((await listStaff(db, theirs, { ...PAGE, search: long })).items.map(s => s.email)).toEqual(['their-long@example.com'])
    expect((await listStaff(db, theirs, { ...PAGE, search: 'mine@' })).total).toBe(0)
  })

  it('refuses another cafe\'s branch as an unknown one', async () => {
    const error = await createStaff(db, actor, staffInput({ memberships: [{ branchId: theirBranch, role: 'staff' }] })).catch((e: { data: { fieldErrors: object } }) => e)
    expect(Object.keys((error as { data: { fieldErrors: object } }).data.fieldErrors)).toEqual(['memberships.0.branchId'])
  })

  it('adds someone who works at another cafe, keeping their password and their other access', async () => {
    const elsewhere = await createStaff(db, theirs, staffInput({ memberships: [{ branchId: theirBranch, role: 'manager' }] }))
    await setConfirmed(elsewhere.staff.id, true)
    const here = await createStaff(db, actor, staffInput())
    expect(here.temporaryPassword).toBeNull()
    expect(here.staff).toMatchObject({ id: elsewhere.staff.id, memberships: [{ branchId, role: 'staff' }] })
    expect((await getStaffMember(db, theirs, elsewhere.staff.id)).memberships).toEqual([{ branchId: theirBranch, branchName: 'Their branch', role: 'manager' }])

    // Disabling them here leaves the other cafe's access.
    await disableStaff(db, actor, here.staff.id, { version: here.staff.version })
    expect(await failure(getStaffMember(db, actor, here.staff.id))).toEqual({ status: 404, code: 'NOT_FOUND' })
    expect((await getStaffMember(db, theirs, elsewhere.staff.id)).memberships).toHaveLength(1)
  })

  it('won\'t reset the password of someone with access to another cafe, or of a super admin: it opens every cafe', async () => {
    const elsewhere = await createStaff(db, theirs, staffInput({ memberships: [{ branchId: theirBranch, role: 'staff' }] }))
    await setConfirmed(elsewhere.staff.id, true)
    const here = await createStaff(db, actor, staffInput())
    await expectApiError(() => resetStaffPassword(db, actor, here.staff.id, { version: here.staff.version }), 409, 'STAFF_ELSEWHERE')
    await expectApiError(() => resetStaffPassword(db, theirs, elsewhere.staff.id, { version: here.staff.version }), 409, 'STAFF_ELSEWHERE')

    const platform = await createStaff(db, actor, staffInput({ name: 'Kim', email: 'kim@example.com' }))
    await db.update(user).set({ role: 'superadmin' }).where(eq(user.id, platform.staff.id))
    const [current] = (await listStaff(db, actor, { ...PAGE, search: 'kim' })).items
    await expectApiError(() => resetStaffPassword(db, actor, platform.staff.id, { version: current!.version }), 409, 'STAFF_ELSEWHERE')
  })

  it('counts owners per cafe: another cafe\'s owner doesn\'t keep this one from losing its last', async () => {
    const owner = (await listStaff(db, actor, { ...PAGE, search: 'owner@' })).items[0]!
    // The other cafe's owner also works here, as an owner…
    await setConfirmed(theirs.userId, true)
    const second = await createStaff(db, actor, staffInput({ email: 'their-owner@example.com', admin: true, memberships: [] }))
    // …demotes our first owner, then is demoted: refused, this cafe would have no owner left.
    const secondActor: Actor = { userId: second.staff.id, tenantId: TEST_TENANT, role: 'owner' }
    await updateStaffAccess(db, secondActor, actor.userId, { version: owner.version, admin: false, memberships: [{ branchId, role: 'staff' }] })
    const [demoted] = (await listStaff(db, actor, { ...PAGE, search: 'their-owner' })).items
    await expectApiError(() => updateStaffAccess(db, actor, second.staff.id, { version: demoted!.version, admin: false, memberships: [{ branchId, role: 'staff' }] }), 409, 'LAST_ADMIN')
    expect((await db.select().from(member).where(eq(member.role, 'owner'))).length).toBe(2)
  })

  it('a branch staff row is the tenant\'s: the database refuses one for another cafe\'s branch', async () => {
    const someone = await createStaff(db, actor, staffInput())
    await expect(addBranchStaff(db, theirBranch, someone.staff.id, 'staff', TEST_TENANT)).rejects.toMatchObject({ cause: { message: expect.stringMatching(/FOREIGN KEY/) } })
  })
})

describe('the plan\'s staff (D328)', () => {
  const add = (on: Db, name: string, key: string = crypto.randomUUID(), over: Partial<CreateStaffInput> = {}, by = actor) =>
    createStaff(on, by, staffInput({ name, email: `${name.toLowerCase()}@example.com`, ...over }), key)
  const count = async () => (await listStaff(db, actor, PAGE)).total
  const refusal = (max: number) => ({ statusCode: 403, data: { code: 'PLAN_REQUIRED', plan: { limit: 'staff', max } } })

  it.each([['free', 2], ['regular', 10], ['business', 30]] as const)('%s: %i staff besides the owner', async (plan, max) => {
    await setPlan(db, plan)
    for (let i = 1; i < max; i++) {
      const id = (await createUser(db, `person-${i}@example.com`)).id
      await addBranchStaff(db, branchId, id, 'staff')
    }
    await add(db, 'Last')
    await expect(add(db, 'Extra')).rejects.toMatchObject(refusal(max))
    expect(await count()).toBe(max + 1)
    expect(await db.select().from(user).where(eq(user.email, 'extra@example.com'))).toEqual([])
  })

  it('a second owner counts; a customer of the cafe doesn\'t', async () => {
    await setPlan(db, 'free')
    await signUpCustomer('customer@example.com')
    await add(db, 'Partner', undefined, { admin: true, memberships: [] })
    await add(db, 'Second')
    await expect(add(db, 'Third', undefined, { admin: true, memberships: [] })).rejects.toMatchObject(refusal(2))
  })

  it('two at the limit: one is added, the other refused', async () => {
    await setPlan(db, 'free')
    await add(db, 'First')
    await expect(add(interleaved(db, () => add(db, 'Second')), 'Third')).rejects.toMatchObject(refusal(2))
    expect(await count()).toBe(3)
  })

  it('a plan lowered during the write is seen; one that still allows it is tried again', async () => {
    await add(db, 'First')
    await add(db, 'Second')
    await expect(add(interleaved(db, () => setPlan(db, 'free')), 'Third')).rejects.toMatchObject(refusal(2))
    expect(await count()).toBe(3)
    await setPlan(db, 'business')
    await add(interleaved(db, () => setPlan(db, 'regular')), 'Third')
    expect(await count()).toBe(4)
  })

  it('a finished request sent again answers its first result, also at the limit', async () => {
    const key = crypto.randomUUID()
    const first = await add(db, 'First', key)
    await setPlan(db, 'free')
    await add(db, 'Second')
    expect((await add(db, 'First', key)).staff.id).toBe(first.staff.id)
    await expectApiError(() => add(db, 'Third', key), 422, 'IDEMPOTENCY_MISMATCH')
  })

  it('an account that is already here keeps its own error below the limit', async () => {
    await setPlan(db, 'free')
    await add(db, 'First')
    await expectApiError(() => add(db, 'First'), 409, 'STAFF_ALREADY_EXISTS')
  })

  it('the first owner of a cafe is made by the platform, which no plan limits; another cafe\'s people don\'t count', async () => {
    await setPlan(db, 'free')
    const other = await ensureTenant(db, 'tenant-2')
    const owner = await seedFirstOwner(db, other, { name: 'Their owner', email: 'their-owner@example.com' })
    const by: Actor = { userId: owner!.staff.id, tenantId: other, role: 'owner' }
    for (const name of ['One', 'Two']) await add(db, name, undefined, { admin: true, memberships: [] }, by)
    await expect(add(db, 'Three', undefined, { admin: true, memberships: [] }, by)).rejects.toMatchObject(refusal(2))
    await add(db, 'First')
    await add(db, 'Second')
    expect(await count()).toBe(3)
  })
})
