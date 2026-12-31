import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateTenantPlanInput } from '#shared/contracts/plans'
import type { TenantListQuery } from '#shared/contracts/tenants'
import type { Db } from '#server/utils/batch'
import { auditEvents, organization, user } from '#server/db/tables'
import { orders } from '#server/features/orders/orders.schema'
import { tenantPlans } from '#server/features/plans/plans.schema'
import { approveCafeRequest, createCafeRequest, createTenant, getCafePlan, getTenant, listPlatformActivity, listTenants, seedTenant, suspendTenant, updateTenantPlan } from '#server/features/tenants'
import { createTestDb, createUser, ensureTenant, insertBranch, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved } from '#server/tests/support/interleave'

// Cafe plans in the console (D328): a super admin sees and changes each cafe's plan, and the cafe's
// owner sees the same numbers on the plan page. Against SQLite built from the migrations.

let db: Db
const OTHER = 'tenant-2'
const SUPER = '0a1b2c3d-0000-4000-8000-0000000000a1'
const admin = { userId: SUPER, requestId: 'req-1' }
// 12:00 on 20 January in Phnom Penh.
const NOW = new Date('2027-01-20T05:00:00Z')

const change = (overrides: Partial<UpdateTenantPlanInput> = {}): UpdateTenantPlanInput => ({ version: 1, plan: 'regular', paidUntil: '2027-02-20', extraBranches: 0, note: null, ...overrides })
const planRow = async (tenantId: string) => (await db.select().from(tenantPlans).where(eq(tenantPlans.tenantId, tenantId)))[0]
const changesOf = (tenantId: string) => db.select({ actorId: auditEvents.actorId, metadata: auditEvents.metadata }).from(auditEvents)
  .where(and(eq(auditEvents.action, 'tenant.plan.change'), eq(auditEvents.tenantId, tenantId)))
const FREE_ROW = { plan: 'free', paidUntil: null, extraBranches: 0, version: 1, updatedBy: null }

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
  await ensureTenant(db, OTHER, 'brown-bean')
  await db.insert(user).values({ id: SUPER, email: 'ops@example.com', name: 'Ops', role: 'superadmin', emailVerified: true })
})
afterEach(() => {
  vi.restoreAllMocks()
})

describe('every new cafe starts on Free', () => {
  const cafe = { name: 'New Cafe', slug: 'new-cafe', branchName: 'Main', timezone: 'Asia/Phnom_Penh' }

  it('New cafe', async () => {
    const { tenant } = await createTenant(db, admin, { ...cafe, owner: { kind: 'new', name: 'Bea', email: 'bea@example.com' } }, crypto.randomUUID())
    expect(await planRow(tenant.id)).toMatchObject(FREE_ROW)
    expect(tenant.plan).toMatchObject({ plan: 'free', state: 'active', applies: 'free', paidUntil: null, version: 1 })
  })

  it('an approved request', async () => {
    const bea = await createUser(db, 'bea@example.com', 'Bea')
    const session = { id: bea.id, email: bea.email, name: 'Bea', emailVerified: true, role: 'customer', banned: false, isAnonymous: false }
    const request = await createCafeRequest(db, session, { cafeName: cafe.name, slug: cafe.slug, branchName: cafe.branchName, timezone: cafe.timezone, contactPhone: '+85512345678', note: null }, crypto.randomUUID())
    const { tenant } = await approveCafeRequest(db, admin, request.id, { version: 1 })
    expect(await planRow(tenant.id)).toMatchObject(FREE_ROW)
  })

  it('a dev account\'s cafe', async () => {
    expect(await planRow((await seedTenant(db, { name: 'Dev', slug: 'dev-cafe' })).id)).toMatchObject(FREE_ROW)
  })

  it('and no cafe is made when its plan can\'t be: one batch', async () => {
    await db.run('create trigger no_plans before insert on tenant_plans begin select raise(abort, \'no plans today\'); end')
    await expect(createTenant(db, admin, { ...cafe, owner: { kind: 'new', name: 'Bea', email: 'bea@example.com' } }, crypto.randomUUID())).rejects.toThrow()
    expect(await db.select({ id: organization.id }).from(organization).where(eq(organization.slug, 'new-cafe'))).toEqual([])
  })
})

describe('changing a plan', () => {
  it('saves it with the old and the new one in the history, and no other cafe\'s changes', async () => {
    const changed = await updateTenantPlan(db, admin, TEST_TENANT, change({ plan: 'business', extraBranches: 2, note: '$8.97 by KHQR' }), NOW)
    expect(changed.plan).toEqual({ plan: 'business', paidUntil: '2027-02-20', extraBranches: 2, state: 'active', applies: 'business', extraDaysUntil: '2027-02-27', renewUntil: '2027-03-20', version: 2 })
    // The cafe's own version hasn't moved: a pause doesn't conflict with a plan.
    expect(changed.version).toBe(1)
    expect(await planRow(TEST_TENANT)).toMatchObject({ version: 2, updatedBy: SUPER, updatedAt: NOW })
    expect(await changesOf(TEST_TENANT)).toEqual([{ actorId: SUPER, metadata: {
      from: { plan: 'free', paidUntil: null, extraBranches: 0 },
      to: { plan: 'business', paidUntil: '2027-02-20', extraBranches: 2 },
      note: '$8.97 by KHQR',
    } }])
    expect(await planRow(OTHER)).toMatchObject(FREE_ROW)
    expect(await changesOf(OTHER)).toEqual([])

    const [entry] = (await listPlatformActivity(db, { page: 1, pageSize: 20 }, 'Asia/Phnom_Penh')).items
    expect(entry).toMatchObject({ action: 'tenant.plan.change', cafe: { id: TEST_TENANT }, details: { plan: { from: { plan: 'free' }, to: { plan: 'business', extraBranches: 2 } }, note: '$8.97 by KHQR' } })
  })

  it('two super admins at once: one wins, the other gets 409 and writes nothing', async () => {
    const racing = interleaved(db, () => updateTenantPlan(db, { userId: 'superadmin-2' }, TEST_TENANT, change({ plan: 'business' }), NOW))
    await expectApiError(() => updateTenantPlan(racing, admin, TEST_TENANT, change(), NOW), 409, 'VERSION_CONFLICT')
    expect(await planRow(TEST_TENANT)).toMatchObject({ plan: 'business', version: 2, updatedBy: 'superadmin-2' })
    expect((await changesOf(TEST_TENANT)).map(row => row.actorId)).toEqual(['superadmin-2'])
    // And one that read the plan before.
    await expectApiError(() => updateTenantPlan(db, admin, TEST_TENANT, change(), NOW), 409, 'VERSION_CONFLICT')
  })

  it('a pause meanwhile doesn\'t get in the way, and an unknown cafe is 404', async () => {
    const racing = interleaved(db, () => suspendTenant(db, admin, TEST_TENANT, { version: 1, reason: 'Unpaid' }))
    expect(await updateTenantPlan(racing, admin, TEST_TENANT, change(), NOW)).toMatchObject({ status: 'suspended', plan: { plan: 'regular' } })
    await expectApiError(() => updateTenantPlan(db, admin, 'nobody', change(), NOW), 404, 'NOT_FOUND')
  })

  it('a cafe without a row is on Free, which is logged, and saving a plan at version 0 repairs it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    await db.delete(tenantPlans).where(eq(tenantPlans.tenantId, TEST_TENANT))
    expect((await getTenant(db, TEST_TENANT, NOW)).plan).toMatchObject({ plan: 'free', state: 'active', version: 0 })
    expect(JSON.parse(String(logged.mock.calls[0]![0]))).toMatchObject({ level: 'error', tenantIds: [TEST_TENANT] })

    const racing = interleaved(db, () => updateTenantPlan(db, { userId: 'superadmin-2' }, TEST_TENANT, change({ version: 0, plan: 'business' }), NOW))
    await expectApiError(() => updateTenantPlan(racing, admin, TEST_TENANT, change({ version: 0 }), NOW), 409, 'VERSION_CONFLICT')
    expect(await planRow(TEST_TENANT)).toMatchObject({ plan: 'business', version: 1 })
    logged.mockClear()
    await getTenant(db, TEST_TENANT, NOW)
    expect(logged).not.toHaveBeenCalled()
  })
})

describe('the numbers and the list\'s filters', () => {
  let customerId: string
  let number = 0
  type Status = 'awaiting_payment' | 'preparing' | 'completed' | 'cancelled'
  const order = (tenantId: string, paidAt: Date | null, status: Status = 'completed') => ({
    tenantId, branchId: `${tenantId}-branch`, customerId, businessDate: '2027-01-20', pickupNumber: ++number, orderType: 'pickup' as const,
    subtotalMinor: 100, totalMinor: 100, placedAt: paidAt ?? NOW, paymentDueAt: NOW, paidAt, status,
  })
  const save = async (rows: ReturnType<typeof order>[]) => {
    for (let i = 0; i < rows.length; i += 4) await db.insert(orders).values(rows.slice(i, i + 4))
  }
  const list = async (overrides: Partial<TenantListQuery> = {}) => (await listTenants(db, { page: 1, pageSize: 20, ...overrides }, NOW))
  const slugs = async (plan: TenantListQuery['plan']) => (await list({ plan })).items.map(cafe => cafe.slug)

  beforeEach(async () => {
    customerId = (await createUser(db)).id
    for (const tenantId of [TEST_TENANT, OTHER]) await insertBranch(db, { id: `${tenantId}-branch`, tenantId, name: 'Main', timezone: 'Asia/Phnom_Penh' })
  })

  it('counts each cafe\'s own paid orders since the 1st in Phnom Penh, refunded ones too', async () => {
    const monthStart = new Date('2026-12-31T17:00:00Z')
    await save([
      order(TEST_TENANT, new Date(monthStart.getTime() - 1)),
      order(TEST_TENANT, monthStart),
      order(TEST_TENANT, NOW, 'preparing'),
      // Refunded: cancelled after it was paid.
      order(TEST_TENANT, NOW, 'cancelled'),
      // Never paid.
      order(TEST_TENANT, null, 'cancelled'),
      order(TEST_TENANT, null, 'awaiting_payment'),
      order(OTHER, NOW),
    ])
    const usage = Object.fromEntries((await list()).items.map(cafe => [cafe.slug, cafe.usage.paidOrdersThisMonth]))
    expect(usage).toEqual({ 'nuk': 3, 'brown-bean': 1 })
    expect((await getTenant(db, TEST_TENANT, NOW)).usage.paidOrdersThisMonth).toBe(3)
    // The owner's page counts the same way, and only its own cafe.
    expect((await getCafePlan(db, TEST_TENANT, NOW)).usage.paidOrdersThisMonth).toBe(3)
    expect((await getCafePlan(db, OTHER, NOW)).usage.paidOrdersThisMonth).toBe(1)
  })

  it('Over 300 orders starts at the 301st, and only this month\'s paid ones count', async () => {
    await save([
      ...Array.from({ length: 300 }, () => order(TEST_TENANT, NOW)),
      ...Array.from({ length: 20 }, () => order(TEST_TENANT, null, 'cancelled')),
      ...Array.from({ length: 20 }, () => order(TEST_TENANT, new Date('2026-12-20T05:00:00Z'))),
      order(OTHER, NOW),
    ])
    expect(await slugs('over_orders')).toEqual([])
    await save([order(TEST_TENANT, NOW)])
    expect(await slugs('over_orders')).toEqual(['nuk'])
    expect((await list({ plan: 'over_orders' })).total).toBe(1)
    expect((await list({ plan: 'over_orders', search: 'brown' })).total).toBe(0)
  })

  it('Ending soon is the last 7 paid days and the 7 extra days; Ended comes after', async () => {
    const paidUntil = async (date: string | null) => {
      const { plan } = await getTenant(db, TEST_TENANT, NOW)
      return updateTenantPlan(db, admin, TEST_TENANT, change({ version: plan.version, plan: date ? 'regular' : 'free', paidUntil: date }), NOW)
    }
    const filters = async () => ({ ending: await slugs('ending'), ended: await slugs('ended') })
    await paidUntil('2027-01-27')
    expect(await filters()).toEqual({ ending: [], ended: [] })
    for (const date of ['2027-01-26', '2027-01-20', '2027-01-13']) {
      await paidUntil(date)
      expect(await filters()).toEqual({ ending: ['nuk'], ended: [] })
    }
    expect((await paidUntil('2027-01-12')).plan.state).toBe('ended')
    expect(await filters()).toEqual({ ending: [], ended: ['nuk'] })
    // Free never ends.
    await paidUntil(null)
    expect(await filters()).toEqual({ ending: [], ended: [] })
  })
})
