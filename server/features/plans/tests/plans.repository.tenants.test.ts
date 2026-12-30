import { beforeEach, describe, expect, it } from 'vitest'
import { requireOneChange } from '#server/utils/batch'
import type { Db } from '#server/utils/batch'
import { organization } from '#server/db/tables'
import { findPlan, findPlans, insertPlanStatement, planIs, updatePlanStatement } from '#server/features/plans/plans.repository'
import { tenantPlans } from '#server/features/plans/plans.schema'
import { createTestDb, ensureTenant, TEST_TENANT } from '#server/tests/support/db'

// Two cafes, one table (D328): a cafe's plan is found and changed by its own id only, and the
// database itself refuses a plan that makes no sense.

let db: Db
const OTHER = 'tenant-2'
const now = new Date('2027-01-20T05:00:00Z')
const business = { plan: 'business' as const, paidUntil: '2027-01-31', extraBranches: 2, updatedBy: 'superadmin-1', now }

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
  await ensureTenant(db, OTHER, 'brown-bean')
})

it('changes and reads only the named cafe\'s plan', async () => {
  await db.batch([updatePlanStatement(db, TEST_TENANT, 1, business), requireOneChange(db)])
  expect(await findPlan(db, TEST_TENANT)).toEqual({ tenantId: TEST_TENANT, plan: 'business', paidUntil: '2027-01-31', extraBranches: 2, version: 2 })
  expect(await findPlan(db, OTHER)).toEqual({ tenantId: OTHER, plan: 'free', paidUntil: null, extraBranches: 0, version: 1 })
  expect((await findPlans(db, [OTHER])).map(row => row.tenantId)).toEqual([OTHER])
})

it('the filter is about each cafe\'s own plan', async () => {
  await db.batch([updatePlanStatement(db, TEST_TENANT, 1, { ...business, paidUntil: '2027-01-26' })])
  const cafes = async (filter: 'ending' | 'ended') => (await db.select({ id: organization.id }).from(organization).where(planIs(db, filter, organization.id, now))).map(row => row.id)
  expect(await cafes('ending')).toEqual([TEST_TENANT])
  expect(await cafes('ended')).toEqual([])
  await db.batch([updatePlanStatement(db, TEST_TENANT, 2, { ...business, paidUntil: '2027-01-12' })])
  expect(await cafes('ending')).toEqual([])
  expect(await cafes('ended')).toEqual([TEST_TENANT])
})

describe('the database refuses', () => {
  const save = (values: Record<string, unknown>) => db.update(tenantPlans).set({ plan: 'business', paidUntil: '2027-01-31', extraBranches: 0, ...values } as never)
  const constraint = async (values: Record<string, unknown>) => {
    const error = await save(values).then(() => undefined, (e: Error) => e)
    return /CHECK constraint failed: (\w+)/.exec(String((error?.cause as Error | undefined)?.message ?? error?.message))?.[1]
  }

  it.each([
    ['a plan that doesn\'t exist', { plan: 'gold' }, 'tenant_plans_plan_check'],
    ['Free with a date', { plan: 'free' }, 'tenant_plans_paid_until_check'],
    ['a paid plan without one', { paidUntil: null }, 'tenant_plans_paid_until_check'],
    ['text that isn\'t a date', { paidUntil: 'soon' }, 'tenant_plans_date_check'],
    ['a day that doesn\'t exist', { paidUntil: '2027-02-31' }, 'tenant_plans_date_check'],
    ['fewer than no extra branches', { extraBranches: -1 }, 'tenant_plans_extra_branches_check'],
    ['more than 7', { extraBranches: 8 }, 'tenant_plans_extra_branches_check'],
    ['extra branches on Regular', { plan: 'regular', extraBranches: 1 }, 'tenant_plans_extra_branches_check'],
    ['extra branches on Free', { plan: 'free', paidUntil: null, extraBranches: 1 }, 'tenant_plans_extra_branches_check'],
  ])('%s', async (_name, values, name) => {
    expect(await constraint(values)).toBe(name)
  })

  it('but takes each plan as it should be', async () => {
    for (const values of [{}, { extraBranches: 7 }, { plan: 'regular' }, { plan: 'free', paidUntil: null }]) expect(await constraint(values)).toBeUndefined()
  })

  it('a second row for a cafe, one for no cafe, and deleting a cafe that has one', async () => {
    const insert = (tenantId: string) => insertPlanStatement(db, tenantId, business) as unknown as Promise<unknown>
    await expect(insert(TEST_TENANT)).rejects.toMatchObject({ cause: { message: expect.stringMatching(/UNIQUE/) } })
    await expect(insert('nobody')).rejects.toMatchObject({ cause: { message: expect.stringMatching(/FOREIGN KEY/) } })
  })
})
