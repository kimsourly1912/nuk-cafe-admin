import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { UpdateStampCardInput } from '#shared/contracts/stamps'
import { updateStampCardSchema } from '#shared/contracts/stamps'
import type { Actor } from '#server/features/identity'
import { archiveCategory, createCategory } from '#server/features/menu'
import { auditEvents } from '#server/features/platform/platform.schema'
import { getCustomerStampCard, getStampCard, getStampOffer, updateStampCard } from '#server/features/stamps'
import { stampCards, stampCategories, stampSettings } from '#server/features/stamps/stamps.schema'
import { createTestDb, createUser, ensureTenant, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleavedBatch } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { parseInput } from '#server/utils/validation'

// The owner's settings and what each reader sees of them (D346). What an order does to a card is in
// `server/features/orders/tests/stamps.orders.test.ts`.

const OTHER = 'tenant-2'
let db: Db
let owner: Actor
let coffee: string

const category = async (actor: Actor, name: string) => (await createCategory(db, actor, { name, description: '', parentId: null, availabilityRuleIds: [] })).id
const input = (over: Partial<UpdateStampCardInput> = {}): UpdateStampCardInput => ({ version: 0, enabled: true, goal: 10, maxValueMinor: 350, categoryIds: [coffee], ...over })

beforeEach(async () => {
  db = await createTestDb()
  for (const tenantId of [TEST_TENANT, OTHER]) {
    await ensureTenant(db, tenantId)
    await setPlan(db, 'business', { tenantId })
  }
  owner = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'owner' }
  coffee = await category(owner, 'Coffee')
})

describe('the owner\'s card', () => {
  it('starts off, at 10 stamps and $3.50', async () => {
    expect(await getStampCard(db, TEST_TENANT)).toEqual({ version: 0, enabled: false, goal: 10, maxValueMinor: 350, categoryIds: [], totals: { customers: 0, freeDrinksWaiting: 0, freeDrinksUsed: 0 } })
    expect(await getStampOffer(db, TEST_TENANT)).toBeNull()
  })

  it('is saved whole, with its version and an audit entry', async () => {
    const tea = await category(owner, 'Tea')
    expect(await updateStampCard(db, owner, input())).toMatchObject({ version: 1, enabled: true, categoryIds: [coffee] })
    expect(await updateStampCard(db, owner, input({ version: 1, goal: 8, maxValueMinor: 400, categoryIds: [tea] }))).toMatchObject({ version: 2, goal: 8, maxValueMinor: 400, categoryIds: [tea] })
    const audits = await db.select().from(auditEvents).where(eq(auditEvents.action, 'stamps.card.update'))
    expect(audits.map(row => row.metadata)).toEqual([
      { enabled: true, goal: 10, maxValueMinor: 350, categories: 1 },
      { enabled: true, goal: 8, maxValueMinor: 400, categories: 1, from: { enabled: true, goal: 10, maxValueMinor: 350, categories: 1 } },
    ])
  })

  it('refuses a stale save, checked before and in the write, the first save too', async () => {
    const first = interleavedBatch(db, sql => sql.startsWith('insert into "stamp_settings"'), () => updateStampCard(db, owner, input({ goal: 8 })))
    await expectApiError(() => updateStampCard(first, owner, input()), 409, 'VERSION_CONFLICT')
    await expectApiError(() => updateStampCard(db, owner, input()), 409, 'VERSION_CONFLICT')
    const second = interleavedBatch(db, sql => sql.startsWith('update "stamp_settings"'), () => updateStampCard(db, owner, input({ version: 1, goal: 12 })))
    await expectApiError(() => updateStampCard(second, owner, input({ version: 1 })), 409, 'VERSION_CONFLICT')
    expect(await getStampCard(db, TEST_TENANT)).toMatchObject({ version: 2, goal: 12 })
    expect(await db.$count(auditEvents, eq(auditEvents.action, 'stamps.card.update'))).toBe(2)
  })

  it('takes only active categories of this cafe, but keeps one archived since', async () => {
    const theirs = await category({ ...owner, tenantId: OTHER }, 'Coffee')
    for (const id of [theirs, 'nope']) await expectApiError(() => updateStampCard(db, owner, input({ categoryIds: [coffee, id] })), 422, 'STAMP_CATEGORY_NOT_AVAILABLE', ['categoryIds.1'])
    const during = interleavedBatch(db, sql => sql.startsWith('insert into "stamp_settings"'), () => archiveCategory(db, owner, coffee, { version: 1 }))
    await expectApiError(() => updateStampCard(during, owner, input()), 409, 'VERSION_CONFLICT')
    expect(await db.$count(stampSettings)).toBe(0)
    const tea = await category(owner, 'Tea')
    await updateStampCard(db, owner, input({ categoryIds: [tea] }))
    await archiveCategory(db, owner, tea, { version: 1 })
    expect(await updateStampCard(db, owner, input({ version: 1, goal: 12, categoryIds: [tea] }))).toMatchObject({ version: 2, categoryIds: [tea] })
    // The database refuses another cafe's category by itself.
    await expect(db.insert(stampCategories).values({ tenantId: TEST_TENANT, categoryId: theirs })).rejects.toThrow()
  })

  it('needs a category while it\'s on, one of the three numbers, and an amount', () => {
    const check = (over: Record<string, unknown>) => () => parseInput(updateStampCardSchema, { ...input(), ...over })
    expect(check({ enabled: false, categoryIds: [] })).not.toThrow()
    for (const wrong of [{ categoryIds: [] }, { goal: 9 }, { maxValueMinor: 0 }, { maxValueMinor: 10_001 }, { maxValueMinor: 2.5 }, { categoryIds: [coffee, coffee] }, { stamps: 5 }]) expect(check(wrong)).toThrow()
  })
})

describe('what a customer sees', () => {
  let sokha: Actor
  beforeEach(async () => {
    sokha = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
  })

  it('is the offer, and an empty card before the first stamp; a guest has no card', async () => {
    await updateStampCard(db, owner, input({ goal: 8 }))
    expect(await getStampOffer(db, TEST_TENANT)).toEqual({ goal: 8, maxValueMinor: 350 })
    expect(await getCustomerStampCard(db, sokha)).toEqual({ goal: 8, maxValueMinor: 350, stamps: 0, freeDrinks: 0, orderStamps: 0 })
    expect(await getCustomerStampCard(db, { ...sokha, guest: true })).toBeNull()
  })

  it('is nothing while it\'s off or the plan doesn\'t include it, and the card is kept', async () => {
    await updateStampCard(db, owner, input())
    await db.insert(stampCards).values({ tenantId: TEST_TENANT, customerId: sokha.userId, stamps: 4, createdAt: new Date(), updatedAt: new Date() })
    await setPlan(db, 'free')
    expect([await getStampOffer(db, TEST_TENANT), await getCustomerStampCard(db, sokha)]).toEqual([null, null])
    await setPlan(db, 'regular')
    await updateStampCard(db, owner, input({ version: 1, enabled: false }))
    expect([await getStampOffer(db, TEST_TENANT), await getCustomerStampCard(db, sokha)]).toEqual([null, null])
    await updateStampCard(db, owner, input({ version: 2 }))
    expect(await getCustomerStampCard(db, sokha)).toMatchObject({ stamps: 4 })
  })

  it('is this cafe\'s alone', async () => {
    await updateStampCard(db, owner, input())
    await db.insert(stampCards).values({ tenantId: TEST_TENANT, customerId: sokha.userId, stamps: 4, createdAt: new Date(), updatedAt: new Date() })
    expect(await getCustomerStampCard(db, { ...sokha, tenantId: OTHER })).toBeNull()
    expect((await getStampCard(db, OTHER)).totals.customers).toBe(0)
    expect((await getStampCard(db, TEST_TENANT)).totals.customers).toBe(1)
  })
})
