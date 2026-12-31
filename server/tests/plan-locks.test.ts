import { and, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanValues } from '#shared/contracts/plans'
import { branches, member, user } from '#server/db/tables'
import { getShopBranch, lockedBranchIds, listPublicBranches, updateBranchSettings } from '#server/features/branches'
import { authorizeBranch, disableStaff, listStaff, updateStaffAccess } from '#server/features/identity'
import type { Actor, BranchActor } from '#server/features/identity'
import { createCategory, createItem, getPublicMenu, publishItem } from '#server/features/menu'
import type { BakongClient } from '#server/features/orders/bakong'
import { cancelOrderAtCounter, completeOrder, listCounterQueue, markOrderReady, payOrder } from '#server/features/orders/counter.service'
import { checkKhqrCharge } from '#server/features/orders/khqr-check.service'
import { createKhqrCharge, saveKhqrSettings } from '#server/features/orders/khqr.service'
import { counterPayments, orders } from '#server/features/orders/orders.schema'
import { cancelMyOrder, getOrder, placeOrder } from '#server/features/orders/orders.service'
import { getCheckoutQuote } from '#server/features/orders/quote.service'
import { refundOrder } from '#server/features/orders/refund.service'
import { getCafePlan, previewTenantPlan, updateTenantPlan } from '#server/features/tenants'
import { tenantPlans } from '#server/features/plans/plans.schema'
import { addBranchStaff, createAdmin, createTestDb, createUser, ensureTenant, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleavedBatch } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'

// What a plan's limits lock (D328), with the real services and migrations. Which routes ask is
// server/tests/plan-lock-routes.test.ts. A plan is changed as the platform team changes it.

const OTHER = 'tenant-2'
const platform = { userId: 'superadmin-1', requestId: 'req-1' }
/** Wednesday 20 January 2027, noon in Phnom Penh: everything is open. */
const NOW = new Date('2027-01-20T05:00:00Z')
const minutesOn = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)
const BRANCHES = ['b1', 'b2', 'b3']
const PEOPLE = Array.from({ length: 12 }, (_, i) => `p${String(i + 1).padStart(2, '0')}`)
const FREE: PlanValues = { plan: 'free', paidUntil: null, extraBranches: 0 }
const REGULAR: PlanValues = { plan: 'regular', paidUntil: '2027-01-31', extraBranches: 0 }
const BUSINESS: PlanValues = { plan: 'business', paidUntil: '2027-01-31', extraBranches: 0 }

let db: Db
let logged: string[]
let owner: Actor
let customer: Actor
let cashier: BranchActor
let lines: { itemId: string, variationId: string, modifierIds: string[], quantity: number, note: null }[]

async function savePlan(values: PlanValues, tenantId = TEST_TENANT) {
  const [row] = await db.select({ version: tenantPlans.version }).from(tenantPlans).where(eq(tenantPlans.tenantId, tenantId))
  await updateTenantPlan(db, platform, tenantId, { ...values, version: row!.version, note: null })
}
async function locked(tenantId = TEST_TENANT, now?: Date) {
  const plan = (await getCafePlan(db, tenantId, now)).locked
  return { branches: plan.branches.map(b => b.id), staff: plan.staff.map(p => p.id) }
}
const branchActor = (userId: string, branchId: string): BranchActor => ({ userId, tenantId: TEST_TENANT, role: 'customer', branchId, branchRole: 'staff' })
const key = () => crypto.randomUUID()
const place = (branchId: string, options: { on?: Db, key?: string, now?: Date } = {}) =>
  placeOrder(options.on ?? db, customer, { branchId, tableToken: null, lines, expectedTotalMinor: 875 }, options.key ?? key(), options.now ?? NOW)
const enter = (userId: string, branchId: string, options: { finishesOrders?: boolean, now?: Date } = {}, tenantId = TEST_TENANT) =>
  authorizeBranch(db, { id: userId } as never, tenantId, branchId, { order: ['read'] }, options)

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  logged = []
  db = await createTestDb({ logger: { logQuery: query => void logged.push(query) } })
  await ensureTenant(db)
  await setPlan(db, 'business', { paidUntil: '2027-01-31' })
  owner = { userId: (await createAdmin(db)).userId, tenantId: TEST_TENANT, role: 'owner' }
  // By name the last one added comes first, so an order by name can't pass for the order they were added in.
  for (const [i, id] of BRANCHES.entries()) {
    await insertBranch(db, { id, name: `Branch ${9 - i}`, timezone: 'Asia/Phnom_Penh' })
    await db.update(branches).set({ createdAt: new Date(Date.UTC(2026, 0, i + 1)) }).where(eq(branches.id, id))
    await updateBranchSettings(db, owner, id, { version: 1, hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 0, endMinute: 1440 })) })
  }
  const category = await createCategory(db, owner, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })
  const draft = await createItem(db, owner, { categoryId: category.id, name: 'Iced Latte', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 875, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  const item = await publishItem(db, owner, draft.id, { version: draft.version })
  lines = [{ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity: 1, note: null }]
  customer = { userId: (await createUser(db, 'sokha@example.com', 'Sokha Chan')).id, tenantId: TEST_TENANT, role: 'customer' }
  cashier = branchActor((await createUser(db, 'visitor@example.com', 'Visitor')).id, 'b3')
})
afterEach(() => {
  vi.useRealTimers()
})

/** Twelve people, added in this order, each at two branches; their names sort the other way round. */
async function hirePeople(tenantId = TEST_TENANT, at = ['b2', 'b3'], ids = PEOPLE) {
  for (const [i, id] of ids.entries()) {
    await db.insert(user).values({ id, name: `Person ${99 - i}`, email: `${id}@example.com`, emailVerified: true }).onConflictDoNothing()
    for (const branchId of at) await addBranchStaff(db, branchId, id, 'staff', tenantId)
    await db.update(member).set({ createdAt: new Date(Date.UTC(2026, 1, i + 1)) }).where(eq(member.userId, id))
  }
}

describe('what is locked as a plan shrinks, ends and is renewed', () => {
  beforeEach(() => hirePeople())

  it('Business to Regular to Free and back: the last ones added, at once, and nothing in the database changes', async () => {
    const rows = async () => ({ branches: await db.select().from(branches), members: await db.select().from(member) })
    const before = await rows()
    expect(await locked()).toEqual({ branches: [], staff: [] })
    await savePlan(REGULAR)
    expect(await locked()).toEqual({ branches: ['b2', 'b3'], staff: PEOPLE.slice(10) })
    await savePlan(FREE)
    expect(await locked()).toEqual({ branches: ['b2', 'b3'], staff: PEOPLE.slice(2) })
    await savePlan(BUSINESS)
    expect(await locked()).toEqual({ branches: [], staff: [] })
    expect(await rows()).toEqual(before)
  })

  // Phnom Penh is UTC+7: its day starts at 17:00 UTC. Paid until 31 January 2027.
  it.each([
    ['the last paid day, its last second', '2027-01-31T16:59:59Z', false],
    ['the first of the 7 extra days', '2027-01-31T17:00:00Z', false],
    ['the last extra day, its last second', '2027-02-07T16:59:59Z', false],
    ['the day after, its first second', '2027-02-07T17:00:00Z', true],
  ])('%s (%s): locked %s', async (_day, iso, isLocked) => {
    const now = new Date(iso)
    expect(await locked(TEST_TENANT, now)).toEqual(isLocked ? { branches: ['b2', 'b3'], staff: PEOPLE.slice(2) } : { branches: [], staff: [] })
    const third = () => enter('p03', 'b2', { now })
    const last = () => place('b3', { now })
    if (isLocked) {
      await expectApiError(third, 403, 'STAFF_LOCKED')
      await expectApiError(last, 409, 'BRANCH_LOCKED')
      vi.setSystemTime(now)
      await savePlan({ ...BUSINESS, paidUntil: '2027-03-07' })
    }
    expect(await third()).toMatchObject({ userId: 'p03' })
    expect(await last()).toMatchObject({ replayed: false })
  })

  it('two made in the same moment keep a fixed order, by id', async () => {
    const same = new Date(Date.UTC(2026, 0, 1))
    await db.update(branches).set({ createdAt: same }).where(eq(branches.tenantId, TEST_TENANT))
    await db.update(member).set({ createdAt: same }).where(eq(member.role, 'member'))
    await savePlan(FREE)
    expect(await locked()).toEqual({ branches: ['b2', 'b3'], staff: PEOPLE.slice(2) })
    await expectApiError(() => enter('p03', 'b1', { finishesOrders: true }), 404, 'NOT_FOUND')
    await expectApiError(() => enter('p03', 'b2', { finishesOrders: true }), 403, 'STAFF_LOCKED')
    expect(await enter('p02', 'b2', { finishesOrders: true })).toMatchObject({ userId: 'p02' })
  })

  it('an archived branch takes no place', async () => {
    await savePlan(FREE)
    await db.update(branches).set({ status: 'archived' }).where(eq(branches.id, 'b1'))
    expect([...await lockedBranchIds(db, TEST_TENANT)]).toEqual(['b3'])
    expect(await place('b2')).toMatchObject({ replayed: false })
  })

  it('the console is told the same before saving, by name, and saves nothing', async () => {
    const preview = await previewTenantPlan(db, TEST_TENANT, REGULAR)
    expect(preview).toEqual({ branches: [{ id: 'b2', name: 'Branch 8' }, { id: 'b3', name: 'Branch 7' }], staff: [{ id: 'p11', name: 'Person 89' }, { id: 'p12', name: 'Person 88' }] })
    expect((await previewTenantPlan(db, TEST_TENANT, { ...BUSINESS, paidUntil: '2027-01-01' })).staff).toHaveLength(10)
    expect(await previewTenantPlan(db, TEST_TENANT, BUSINESS)).toEqual({ branches: [], staff: [] })
    expect(await locked()).toEqual({ branches: [], staff: [] })
    await expectApiError(() => previewTenantPlan(db, 'nowhere', REGULAR), 404, 'NOT_FOUND')
    await savePlan(REGULAR)
    expect((await getCafePlan(db, TEST_TENANT)).locked).toEqual(preview)
  })
})

describe('the order people were added in', () => {
  beforeEach(async () => {
    await hirePeople(TEST_TENANT, ['b1', 'b2'], PEOPLE.slice(0, 4))
    await savePlan(FREE)
  })
  const versionOf = async (id: string) => (await listStaff(db, owner, { page: 1, pageSize: 50 })).items.find(person => person.id === id)!.version

  it('a changed branch or role moves nobody, a round trip through owner included', async () => {
    const memberships = [{ branchId: 'b1', role: 'manager' as const }]
    const joined = await db.select({ id: member.id, at: member.createdAt }).from(member).where(eq(member.userId, 'p01'))
    await updateStaffAccess(db, owner, 'p01', { version: await versionOf('p01'), admin: false, memberships })
    await updateStaffAccess(db, owner, 'p01', { version: await versionOf('p01'), admin: true, memberships }, { confirmAdminGrant: async () => {} })
    await updateStaffAccess(db, owner, 'p01', { version: await versionOf('p01'), admin: false, memberships })
    expect(await db.select({ id: member.id, at: member.createdAt }).from(member).where(eq(member.userId, 'p01'))).toEqual(joined)
    expect((await locked()).staff).toEqual(['p03', 'p04'])
  })

  it('removing a person opens the next one by itself', async () => {
    await expectApiError(() => enter('p03', 'b1'), 403, 'STAFF_LOCKED')
    await disableStaff(db, owner, 'p01', { version: await versionOf('p01') })
    expect(await enter('p03', 'b1')).toMatchObject({ userId: 'p03' })
    await expectApiError(() => enter('p04', 'b1'), 403, 'STAFF_LOCKED')
    expect((await locked()).staff).toEqual(['p04'])
  })

  it('owners never lock, however late they came; the first takes no place, a second one takes one', async () => {
    await updateStaffAccess(db, owner, 'p04', { version: await versionOf('p04'), admin: true, memberships: [] }, { confirmAdminGrant: async () => {} })
    expect((await locked()).staff).toEqual(['p02', 'p03'])
    expect(await enter('p04', 'b1')).toMatchObject({ role: 'owner' })
    expect(await enter(owner.userId, 'b1')).toMatchObject({ role: 'owner' })
    // Three owners fill Free's places alone.
    await updateStaffAccess(db, owner, 'p03', { version: await versionOf('p03'), admin: true, memberships: [] }, { confirmAdminGrant: async () => {} })
    expect((await locked()).staff).toEqual(['p01', 'p02'])
    // A branch over the limit is locked for its owner too, except to finish its orders.
    await expectApiError(() => enter(owner.userId, 'b2'), 403, 'BRANCH_LOCKED')
    expect(await enter(owner.userId, 'b2', { finishesOrders: true })).toMatchObject({ role: 'owner' })
  })

  it('the staff list marks exactly the locked ones', async () => {
    const { items } = await listStaff(db, owner, { page: 1, pageSize: 50 })
    expect(items.filter(person => person.locked).map(person => person.id).sort()).toEqual(['p03', 'p04'])
  })
})

describe('two cafes', () => {
  it('one cafe\'s plan and people never lock the other\'s, for a person working in both too', async () => {
    await ensureTenant(db, OTHER)
    await insertBranch(db, { id: 't1', name: 'Theirs', timezone: 'Asia/Phnom_Penh', tenantId: OTHER })
    await insertBranch(db, { id: 't2', name: 'Theirs too', timezone: 'Asia/Phnom_Penh', tenantId: OTHER })
    await db.update(branches).set({ createdAt: new Date(Date.UTC(2020, 0, 1)) }).where(eq(branches.id, 't1'))
    await hirePeople(TEST_TENANT, ['b1'], PEOPLE.slice(0, 4))
    await addBranchStaff(db, 't1', 'p04', 'staff', OTHER)

    await savePlan(FREE)
    await setPlan(db, 'business', { tenantId: OTHER })
    expect(await locked()).toEqual({ branches: ['b2', 'b3'], staff: ['p03', 'p04'] })
    expect(await locked(OTHER)).toEqual({ branches: [], staff: [] })
    await expectApiError(() => enter('p04', 'b1'), 403, 'STAFF_LOCKED')
    expect(await enter('p04', 't1', {}, OTHER)).toMatchObject({ userId: 'p04' })

    await savePlan(BUSINESS)
    await savePlan(FREE, OTHER)
    expect(await locked()).toEqual({ branches: [], staff: [] })
    expect(await locked(OTHER)).toEqual({ branches: ['t2'], staff: [] })
    expect(await enter('p04', 'b1')).toMatchObject({ userId: 'p04' })
    expect(await place('b3')).toMatchObject({ replayed: false })
  })

  it('another cafe\'s owners, and the day someone started there, take no place here', async () => {
    await ensureTenant(db, OTHER)
    await insertBranch(db, { id: 't1', name: 'Theirs', timezone: 'Asia/Phnom_Penh', tenantId: OTHER })
    for (const email of ['one@theirs.example', 'two@theirs.example', 'three@theirs.example']) await createAdmin(db, email, OTHER)
    await hirePeople(TEST_TENANT, ['b1'], PEOPLE.slice(0, 3))
    // The last person with a place here started there later than everyone here.
    await addBranchStaff(db, 't1', 'p02', 'staff', OTHER)
    await db.update(member).set({ createdAt: new Date(Date.UTC(2026, 11, 1)) }).where(and(eq(member.organizationId, OTHER), eq(member.userId, 'p02')))

    await savePlan(FREE)
    expect(await locked()).toEqual({ branches: ['b2', 'b3'], staff: ['p03'] })
    expect(await enter('p02', 'b1')).toMatchObject({ userId: 'p02' })
    await expectApiError(() => enter('p03', 'b1'), 403, 'STAFF_LOCKED')
  })
})

describe('a customer at a locked branch', () => {
  it('sees the menu, reads that it takes no online orders, and can\'t order', async () => {
    await savePlan(FREE)
    const menu = await getPublicMenu(db, TEST_TENANT, { branchId: 'b3' }, NOW)
    expect(menu.branch).toMatchObject({ id: 'b3', openNow: true, onlineOrdersOff: true })
    expect(menu.categories.length).toBeGreaterThan(0)
    const quote = await getCheckoutQuote(db, TEST_TENANT, { branchId: 'b3', lines }, NOW)
    expect(quote).toMatchObject({ orderable: false, problems: [{ code: 'BRANCH_LOCKED', message: 'Branch 7 isn\'t taking online orders.' }] })
    await expectApiError(() => place('b3'), 409, 'BRANCH_LOCKED')
    expect(await db.select().from(orders)).toEqual([])
    // The branch added first is as before, and says nothing about it.
    expect((await getPublicMenu(db, TEST_TENANT, { branchId: 'b1' }, NOW)).branch).not.toHaveProperty('onlineOrdersOff')
    expect(await place('b1')).toMatchObject({ replayed: false })
  })

  it('gets an open branch when the default one is locked, and the list agrees', async () => {
    const chosen = async () => (await getShopBranch(db, TEST_TENANT, undefined, NOW)).branch.id
    const listed = async () => (await listPublicBranches(db, TEST_TENANT, NOW)).map(branch => ({ id: branch.id, isDefault: branch.isDefault, off: branch.onlineOrdersOff ?? false }))
    expect(await chosen()).toBe('b3')
    await savePlan(FREE)
    expect(await chosen()).toBe('b1')
    expect(await listed()).toEqual([{ id: 'b3', isDefault: false, off: true }, { id: 'b2', isDefault: false, off: true }, { id: 'b1', isDefault: true, off: false }])
    await savePlan(BUSINESS)
    expect(await chosen()).toBe('b3')
  })
})

describe('an order placed before the lock', () => {
  const bakong: BakongClient = { checkByMd5: async () => ({ kind: 'paid', transaction: { hash: 'hash-1', fromAccountId: 'customer@abaa', toAccountId: 'nukcafe@aclb', currency: 'USD', amount: 8.75, externalRef: '100FT1', createdAt: minutesOn(3) } }) }

  it('is paid, made ready, completed and refunded after it; others are cancelled by staff and by the customer', async () => {
    await saveKhqrSettings(db, owner, { version: 0, enabled: true, accountId: 'nukcafe@aclb', merchantName: 'NUK Cafe', merchantCity: 'Phnom Penh', currencies: ['USD', 'KHR'] }, NOW)
    const cash = (await place('b3')).orderId
    const dropped = (await place('b3')).orderId
    await savePlan(FREE)
    expect((await listCounterQueue(db, cashier, minutesOn(1))).orders).toHaveLength(2)
    await payOrder(db, cashier, cash, { version: 1, method: 'cash_usd' }, key(), minutesOn(2))
    await cancelOrderAtCounter(db, cashier, dropped, { version: 1, reason: 'customer_changed_mind', note: null, returnMethod: null }, key(), minutesOn(2))
    await markOrderReady(db, cashier, cash, { version: 2 }, key(), minutesOn(5))
    await completeOrder(db, cashier, cash, { version: 3 }, key(), minutesOn(6))
    await refundOrder(db, { ...owner, branchId: 'b3' }, cash, { version: 4, returnMethod: 'cash', note: 'Wrong drink' }, key(), minutesOn(30))
    expect(await db.select({ returned: counterPayments.returnMethod }).from(counterPayments)).toEqual([{ returned: 'cash' }])
    expect(await getOrder(db, customer, cash)).toMatchObject({ status: 'completed' })

    await savePlan(BUSINESS)
    const [byKhqr, own] = [(await place('b3')).orderId, (await place('b3')).orderId]
    await savePlan(FREE)
    const charge = await createKhqrCharge(db, cashier, byKhqr, { currency: 'USD' }, minutesOn(1))
    expect(await checkKhqrCharge(db, cashier, byKhqr, charge.id, bakong, minutesOn(3))).toMatchObject({ status: 'paid' })
    expect(await cancelMyOrder(db, customer, own, { version: 1 }, key(), minutesOn(4))).toMatchObject({ status: 'cancelled' })
  })

  it('answers the same to the same key after the lock, and a new key is refused', async () => {
    const k = key()
    const { orderId } = await place('b3', { key: k })
    await savePlan(FREE)
    expect(await place('b3', { key: k })).toEqual({ orderId, replayed: true })
    await expectApiError(() => place('b3'), 409, 'BRANCH_LOCKED')
  })
})

describe('a plan saved while an order is being placed', () => {
  /** The next write that adds an order waits for `meanwhile`, after every check has passed. */
  const during = (meanwhile: () => Promise<unknown>) => interleavedBatch(db, sql => /insert into "orders"/i.test(sql), meanwhile)

  it('a smaller plan lets nothing through, and the key works once the branch is open again', async () => {
    const k = key()
    await expectApiError(() => place('b3', { key: k, on: during(() => savePlan(FREE)) }), 409, 'BRANCH_LOCKED')
    expect(await db.select().from(orders)).toEqual([])
    await savePlan(BUSINESS)
    expect(await place('b3', { key: k })).toMatchObject({ replayed: false })
    expect(await db.select().from(orders)).toHaveLength(1)
  })

  it('a change that keeps the branch open doesn\'t refuse the order, and places it once', async () => {
    expect(await place('b3', { on: during(() => savePlan({ ...BUSINESS, paidUntil: '2027-02-28' })) })).toMatchObject({ replayed: false })
    expect(await db.select().from(orders)).toHaveLength(1)
  })

  it('at the branch no plan locks, the order doesn\'t wait for the plan at all', async () => {
    let tries = 0
    const on = during(async () => {
      tries++
      await savePlan(FREE)
    })
    expect(await place('b1', { on })).toMatchObject({ replayed: false })
    expect(tries).toBe(1)
    expect(await db.select().from(orders)).toHaveLength(1)
  })
})

describe('the reads it costs', () => {
  /** How often the plan is read, not counting the guard inside an order's own batch. */
  async function planReads(work: () => Promise<unknown>) {
    logged = []
    await work()
    return logged.filter(query => /from "tenant_plans"/.test(query) && query.startsWith('select')).length
  }

  it('none for the first branch and the first two people, one for the others', async () => {
    await hirePeople(TEST_TENANT, ['b1', 'b2'], PEOPLE.slice(0, 3))
    expect(await planReads(() => getPublicMenu(db, TEST_TENANT, { branchId: 'b1' }, NOW))).toBe(0)
    expect(await planReads(() => getPublicMenu(db, TEST_TENANT, { branchId: 'b2' }, NOW))).toBe(1)
    expect(await planReads(() => enter('p01', 'b1'))).toBe(0)
    expect(await planReads(() => enter(owner.userId, 'b1'))).toBe(0)
    expect(await planReads(() => enter('p01', 'b2'))).toBe(1)
    // A third person at a second branch: both answers from the one read.
    expect(await planReads(() => enter('p03', 'b2'))).toBe(1)
    expect(await planReads(() => place('b1'))).toBe(0)
    expect(await planReads(() => place('b2'))).toBe(1)
  })
})
