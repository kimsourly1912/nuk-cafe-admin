import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanId } from '#shared/contracts/plans'
import { EXTRA_BRANCH_PRICE_MINOR, PLAN_FEATURES, PLAN_IDS, PLANS } from '#shared/contracts/plans'
import { member, user } from '#server/db/tables'
import { allowSupport, openSupportVisit } from '#server/features/support'
import { updateTenantPlan } from '#server/features/tenants'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { askApi, cafeRoutes, stubApiServer } from '#server/tests/support/api-handler'
import type { TestSession } from '#server/tests/support/api-handler'
import { addBranchStaff, createAdmin, createTestDb, createUser, ensureTenant, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'

// What the app is told of a cafe's plan (D328), asked through the API's own handler: the admin's and
// the counter's session, and the owner's plan page. Nobody but the owner gets more than the features.

let db: Db
vi.mock('#server/utils/db', () => ({ useDb: () => db }))
let current: TestSession | null
let owner: { userId: string }
let branchId: string
const OTHER = 'tenant-2'
const SUPER = '0a1b2c3d-0000-4000-8000-0000000000a1'

const signIn = (id: string, extra: Record<string, unknown> = {}) => {
  current = { user: { id, email: `${id}@example.com`, name: 'X', role: 'customer', emailVerified: true, ...extra }, session: { id: `session-${id}`, createdAt: new Date() } }
}
const ask = (name: string, slug = 'nuk') => askApi(cafeRoutes.find(entry => entry.name === name)!, { slug, branchId })
const planIn = async (name: string, slug?: string) => ((await ask(name, slug)).body as { plan: unknown }).plan

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-20T05:00:00Z') })
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
  await ensureTenant(db, OTHER, 'other')
  owner = await createAdmin(db, 'owner@example.com')
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
  signIn(owner.userId)
  await stubApiServer({ db: () => db, session: () => current })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const ALL = [...PLAN_FEATURES]
/** Phnom Penh is UTC+7: its day starts at 17:00 UTC. Paid until 31 January 2027. */
const DAYS = [
  ['the last paid day, its last second', '2027-01-31T16:59:59.999Z', 'active', 'business'],
  ['the first extra day, its first second', '2027-01-31T17:00:00Z', 'extra_days', 'business'],
  ['the 7th extra day, its last second', '2027-02-07T16:59:59.999Z', 'extra_days', 'business'],
  ['the day after, its first second', '2027-02-07T17:00:00Z', 'ended', 'free'],
] as const

describe('the session says which plan applies', () => {
  it.each<[PlanId, readonly string[]]>([['free', []], ['regular', ALL], ['business', ALL]])('%s', async (plan, features) => {
    await setPlan(db, plan)
    expect(await planIn('admin.session.get')).toEqual({ applies: plan, state: 'active', features })
    expect(await planIn('counter.session.get')).toEqual({ features })
  })

  it.each(DAYS)('%s (%s) is %s on %s\'s rules', async (_day, now, state, applies) => {
    await setPlan(db, 'business', { paidUntil: '2027-01-31' })
    vi.setSystemTime(new Date(now))
    signIn(owner.userId)
    const features = applies === 'free' ? [] : ALL
    expect(await planIn('admin.session.get')).toEqual({ applies, state, features })
    expect(await planIn('counter.session.get')).toEqual({ features })
    expect((await ask('admin.plan.get')).body).toMatchObject({ plan: 'business', paidUntil: '2027-01-31', extraDaysUntil: '2027-02-07', state, applies })
  })

  it('each cafe says its own plan', async () => {
    await setPlan(db, 'business', { tenantId: OTHER })
    await db.insert(member).values({ id: newId(), organizationId: OTHER, userId: owner.userId, role: 'owner', createdAt: new Date() })
    expect(await planIn('admin.session.get')).toMatchObject({ applies: 'free' })
    expect(await planIn('admin.session.get', 'other')).toMatchObject({ applies: 'business' })
    expect(await planIn('counter.session.get')).toEqual({ features: [] })
    expect(await planIn('counter.session.get', 'other')).toEqual({ features: ALL })
  })
})

describe('the plan page\'s route', () => {
  it('answers each cafe\'s own plan and numbers to its owner', async () => {
    await setPlan(db, 'business', { extraBranches: 1 })
    await db.insert(member).values({ id: newId(), organizationId: OTHER, userId: owner.userId, role: 'owner', createdAt: new Date() })
    for (const email of ['a@example.com', 'b@example.com']) await addBranchStaff(db, branchId, (await createUser(db, email)).id, 'staff')
    expect((await ask('admin.plan.get')).body).toMatchObject({ plan: 'business', limits: { branches: 4, staff: 40, ordersPerMonth: null }, usage: { branches: 1, staff: 2, paidOrdersThisMonth: 0 } })
    expect((await ask('admin.plan.get', 'other')).body).toMatchObject({ plan: 'free', limits: { branches: 1, staff: 2, ordersPerMonth: 300 }, usage: { branches: 0, staff: 0, paidOrdersThisMonth: 0 } })
  })

  it('refuses another cafe\'s owner, a manager, staff, a visitor and a support visit', async () => {
    const refusal = async (slug?: string) => {
      const { status, code } = await ask('admin.plan.get', slug)
      return { status, code }
    }
    expect(await refusal('other')).toEqual({ status: 403, code: 'FORBIDDEN' })
    for (const role of ['manager', 'staff']) {
      const person = await createUser(db, `${role}@example.com`)
      await addBranchStaff(db, branchId, person.id, role)
      signIn(person.id)
      expect(await refusal(), role).toEqual({ status: 403, code: 'FORBIDDEN' })
    }
    await db.insert(user).values({ id: SUPER, email: 'ops@example.com', name: 'Ops', role: 'superadmin', emailVerified: true, twoFactorEnabled: true })
    await allowSupport(db, { userId: owner.userId, tenantId: TEST_TENANT, role: 'owner' })
    await openSupportVisit(db, { userId: SUPER, sessionId: `session-${SUPER}` }, TEST_TENANT, async () => true)
    signIn(SUPER, { role: 'superadmin', twoFactorEnabled: true })
    // The visit itself is on, and says the plan that applies, so the same things look faded.
    expect((await ask('admin.session.get')).body).toMatchObject({ role: 'support', plan: { applies: 'free', state: 'active', features: [] } })
    expect(await refusal()).toEqual({ status: 403, code: 'FORBIDDEN' })
    current = null
    expect((await ask('admin.plan.get')).status).toBe(401)
  })

  it('never answers the super admin\'s note, or who changed the plan', async () => {
    await updateTenantPlan(db, { userId: owner.userId }, TEST_TENANT, { version: 1, plan: 'business', paidUntil: '2027-02-20', extraBranches: 0, note: 'Paid late, call Bea' })
    for (const name of ['admin.session.get', 'counter.session.get', 'admin.plan.get']) {
      const { status, body } = await ask(name)
      expect(status).toBe(200)
      expect(JSON.stringify(body), name).not.toMatch(/Paid late|note|updatedBy/)
    }
  })

  it('no answer holds a price: the app shows them from the plans file, to the owner only', async () => {
    const prices = [...PLAN_IDS.map(id => PLANS[id].priceMinor), EXTRA_BRANCH_PRICE_MINOR].filter(Boolean)
    const manager = await createUser(db, 'manager@example.com')
    await addBranchStaff(db, branchId, manager.id, 'manager')
    signIn(manager.id)
    const answers = [(await ask('counter.session.get')).body, (await ask('counter.reports.summary')).data, (await ask('admin.promotions.create')).data]
    signIn(owner.userId)
    answers.push((await ask('admin.session.get')).body, (await ask('admin.promotions.create')).data)
    for (const answer of answers) {
      expect(JSON.stringify(answer ?? null)).not.toMatch(/price|\$/i)
      for (const price of prices) expect(JSON.stringify(answer ?? null)).not.toMatch(new RegExp(`[:,\\[]${price}\\b`))
    }
  })
})
