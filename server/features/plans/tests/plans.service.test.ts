import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PLAN_FEATURES } from '#shared/contracts/plans'
import { planChanged, planIncludes, planMoved, planOf, planRequired, requirePlanFeature, requirePlanVersion } from '#server/features/plans'
import { tenantPlans } from '#server/features/plans/plans.schema'
import { createTestDb, ensureTenant, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import type { Db, Statement } from '#server/utils/batch'
import { isStaleWrite } from '#server/utils/batch'

// What a cafe's plan allows now (D328), read once from the database, for that cafe only.

let db: Db
const OTHER = 'tenant-2'

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db)
  await ensureTenant(db, OTHER)
})

describe('planOf', () => {
  it('gives each plan\'s limits and features, with extra branches while Business applies', async () => {
    expect(await planOf(db, TEST_TENANT)).toMatchObject({ applies: 'free', limits: { branches: 1, staff: 2 }, features: [], version: 1 })
    await setPlan(db, 'regular')
    expect(await planOf(db, TEST_TENANT)).toMatchObject({ applies: 'regular', limits: { branches: 1, staff: 10 }, features: PLAN_FEATURES, version: 2 })
    await setPlan(db, 'business', { extraBranches: 2 })
    expect(await planOf(db, TEST_TENANT)).toMatchObject({ applies: 'business', limits: { branches: 5, staff: 50 }, features: PLAN_FEATURES, version: 3 })
  })

  it.each([
    ['the last paid day', '2027-01-31T05:00:00Z', 'business', 5],
    ['the first extra day, from midnight in Phnom Penh', '2027-01-31T17:00:00Z', 'business', 5],
    ['the 7th extra day, its last second', '2027-02-07T16:59:59.999Z', 'business', 5],
    ['the day after, from midnight in Phnom Penh', '2027-02-07T17:00:00Z', 'free', 1],
  ] as const)('%s: %s is %s', async (_day, now, applies, branches) => {
    await setPlan(db, 'business', { paidUntil: '2027-01-31', extraBranches: 2 })
    const plan = await planOf(db, TEST_TENANT, new Date(now))
    expect(plan).toMatchObject({ applies, limits: { branches } })
    for (const feature of PLAN_FEATURES) expect(await planIncludes(db, TEST_TENANT, feature, new Date(now))).toBe(applies !== 'free')
  })

  it('a missing row is Free, and is logged as an error', async () => {
    await setPlan(db, 'business')
    await db.delete(tenantPlans).where(eq(tenantPlans.tenantId, TEST_TENANT))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await planOf(db, TEST_TENANT)).toMatchObject({ applies: 'free', version: 0 })
    expect(JSON.stringify(error.mock.calls)).toContain(TEST_TENANT)
    error.mockRestore()
  })
})

describe('the refusal', () => {
  it('is 403 PLAN_REQUIRED with what is missing, in plain words and without a price', async () => {
    await expectApiError(() => requirePlanFeature(db, TEST_TENANT, 'fullReports'), 403, 'PLAN_REQUIRED')
    await setPlan(db, 'regular')
    await requirePlanFeature(db, TEST_TENANT, 'fullReports')
    const refusals = [...PLAN_FEATURES.map(feature => planRequired({ feature })), planRequired({ limit: 'branches', max: 1 }), planRequired({ limit: 'branches', max: 3 }), planRequired({ limit: 'staff', max: 2 })]
    expect(refusals.map(error => (error.data as { message: string }).message)).toEqual([
      'This cafe\'s plan doesn\'t include promotions.',
      'This cafe\'s plan doesn\'t include the stamp card.',
      'This cafe\'s plan doesn\'t include Telegram alerts.',
      'This cafe\'s plan doesn\'t include full reports.',
      'This cafe\'s plan allows 1 branch.',
      'This cafe\'s plan allows 3 branches.',
      'This cafe\'s plan allows 2 staff.',
    ])
    expect(refusals[0]!.data).toMatchObject({ code: 'PLAN_REQUIRED', plan: { feature: 'promotions' } })
    expect(planChanged().statusCode).toBe(409)
  })
})

describe('two cafes', () => {
  const guard = (tenantId: string, version: number) => db.batch([requirePlanVersion(db, tenantId, version)] as [Statement])

  it('one cafe\'s plan opens and closes nothing in the other', async () => {
    await setPlan(db, 'business')
    expect(await planIncludes(db, OTHER, 'promotions')).toBe(false)
    await setPlan(db, 'free')
    await setPlan(db, 'business', { tenantId: OTHER })
    expect(await planIncludes(db, TEST_TENANT, 'promotions')).toBe(false)
    expect(await planIncludes(db, OTHER, 'promotions')).toBe(true)
  })

  it('the version guard stops a batch after a change of this cafe\'s plan only', async () => {
    const plan = await planOf(db, TEST_TENANT)
    await setPlan(db, 'business', { tenantId: OTHER })
    await guard(TEST_TENANT, plan.version)
    expect(await planMoved(db, TEST_TENANT, plan)).toBe(false)
    await setPlan(db, 'business')
    expect(isStaleWrite(await guard(TEST_TENANT, plan.version).catch((error: unknown) => error))).toBe(true)
    expect(await planMoved(db, TEST_TENANT, plan)).toBe(true)
    // No row is version 0.
    await guard('no-such-cafe', 0)
  })
})
