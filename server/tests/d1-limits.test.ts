// @module-tag slow (every test writes or reads the largest data the contracts allow; see vitest.config.ts)
import { sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_AVAILABILITY_WINDOWS, MAX_TARGET_RULES } from '#shared/contracts/menu-availability'
import { MAX_ITEM_MODIFIER_GROUPS } from '#shared/contracts/menu-items'
import { MAX_SOLD_OUT_VARIATIONS } from '#shared/contracts/menu-sold-out'
import { MAX_SIBLINGS } from '#shared/contracts/menu-categories'
import { MAX_MODIFIERS } from '#shared/contracts/menu-modifiers'
import { MAX_OPTION_VALUES } from '#shared/contracts/menu-options'
import { MAX_MEMBERSHIPS } from '#shared/contracts/staff'
import { MAX_PAGE_SIZE } from '#shared/contracts/common'
import type { Actor } from '#server/features/identity'
import { createStaff, listStaff, updateStaffAccess } from '#server/features/identity/staff.service'
import { createAvailabilityRule, listAvailabilityRules } from '#server/features/menu/availability.service'
import { createCategory, listCategories, reorderCategories } from '#server/features/menu/categories.service'
import { createItem, publishItem, updateItem } from '#server/features/menu/items.service'
import { createModifierGroup, listModifierGroups } from '#server/features/menu/modifiers.service'
import { createOptionSet, listOptionSets } from '#server/features/menu/options.service'
import { setSoldOut } from '#server/features/menu/soldout.service'
import { getPublicMenu } from '#server/features/menu/catalog.service'
import { mediaAssets } from '#server/features/media/media.schema'
import { findTenants } from '#server/features/tenants/tenants.repository'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { insertAll } from '#server/utils/batch'
import { imageRows } from '#server/features/media/media.repository'
import { insertObjectPlansStatements, deleteObjectPlansStatements, dueObjectDeletions } from '#server/features/media/media.objects.repository'
import { dueMessages } from '#server/features/platform/platform.outbox.repository'
import { listAuditEvents } from '#server/features/platform/platform.audit.repository'
import { auditEvents, outboxMessages } from '#server/features/platform/platform.schema'
import { MAX_BRANCH_TABLES } from '#shared/contracts/branches'
import { LAYOUT_MAX_FLOORS, MAX_CUSTOM_ITEM_LOOKS } from '#shared/contracts/shop-layout'
import { createItemLook, getLayout, listItemLooks, saveLayout } from '#server/features/branches'
import { branchLayoutItemLooks, diningTables } from '#server/features/branches/branches.schema'
import { largestLayout } from '#server/tests/support/layouts'
import { addBranchStaff, createAdmin, createTestDb, createUser, D1_MAX_PARAMS, ensureTenant, insertBranch, TEST_TENANT } from '#server/tests/support/db'

/**
 * D1 refuses a statement with more than 100 bound parameters (D62); the test database does too.
 * Each test runs a write or read at the largest size the contracts allow.
 */

let db: Db
const actor: Actor = { userId: 'admin-1', tenantId: TEST_TENANT, role: 'owner', requestId: 'req-1' }

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db)
})

const names = (n: number, prefix: string) => Array.from({ length: n }, (_, i) => `${prefix} ${String(i + 1).padStart(3, '0')}`)

it('batches 201 provisional object keys and image ids, and intersects large outbox/audit filter sets (D194)', async () => {
  const now = new Date('2026-10-21T03:00:00Z')
  const ids = names(201, 'asset')
  const commit = async (statements: import('#server/utils/batch').Statement[]) => {
    const [first, ...rest] = statements
    if (first) await db.batch([first, ...rest])
  }
  await commit(insertAll(db, mediaAssets, ids.map(id => ({ id, tenantId: TEST_TENANT, objectKey: id, mimeType: 'image/png', byteSize: 1, sha256: 'a'.repeat(64) }))))
  expect(new Set((await imageRows(db, TEST_TENANT, [...ids, 'unknown'])).assets.map(row => row.id))).toEqual(new Set(ids))
  await commit(insertObjectPlansStatements(db, TEST_TENANT, ids, now))
  expect(await dueObjectDeletions(db, now, 300)).toHaveLength(201)
  await commit(deleteObjectPlansStatements(db, TEST_TENANT, ids))
  expect(await dueObjectDeletions(db, now, 300)).toEqual([])
  await commit(insertAll(db, outboxMessages, ids.map(id => ({ id, tenantId: TEST_TENANT, kind: 'orders.ready', payload: {}, nextAttemptAt: now }))))
  expect(await dueMessages(db, now, 300, { ids: [...ids, 'unknown'], kinds: [...ids, 'orders.ready'] })).toHaveLength(201)
  await db.insert(auditEvents).values({ action: 'platform.test', tenantId: TEST_TENANT, targetType: 'test', at: now })
  expect(await listAuditEvents(db, { actions: [...ids, 'platform.test'], limit: 10, offset: 0 })).toMatchObject({ total: 1, rows: [{ action: 'platform.test' }] })
})

it('the test database refuses what D1 refuses', async () => {
  const list = (n: number) => sql.join(Array.from({ length: n }, () => sql`${1}`), sql`, `)
  await expect(db.run(sql`select 1 in (${list(D1_MAX_PARAMS)})`)).resolves.toBeDefined()
  const error = await db.run(sql`select 1 in (${list(D1_MAX_PARAMS + 1)})`).then(() => undefined, (e: Error) => e)
  expect(String((error?.cause as Error | undefined)?.message)).toMatch(/too many SQL variables/)
})

it('reads an account\'s cafes in pieces beyond D1\'s bind limit, omitting unknown ids (D194)', async () => {
  const ids = names(201, 'cafe')
  for (const id of ids) await ensureTenant(db, id)
  const rows = await findTenants(db, [...ids, 'unknown'])
  expect(rows.map(row => row.id).sort()).toEqual(ids.sort())
  expect(await findTenants(db, [])).toEqual([])
})

describe('menu at its limits', () => {
  it('creates an option set and an add-on group at their maximum size', async () => {
    expect((await createOptionSet(db, actor, { name: 'Size', values: names(MAX_OPTION_VALUES, 'Size') })).values).toHaveLength(MAX_OPTION_VALUES)
    const group = await createModifierGroup(db, actor, { name: 'Syrups', minSelect: 0, maxSelect: null, modifiers: names(MAX_MODIFIERS, 'Syrup').map(name => ({ name, priceDeltaMinor: 50, isDefault: false })) })
    expect(group.modifiers).toHaveLength(MAX_MODIFIERS)
  })

  it('lists more option sets and add-on groups than fit in one statement', async () => {
    for (const name of names(120, 'Set')) {
      await createOptionSet(db, actor, { name, values: ['A'] })
      await createModifierGroup(db, actor, { name, minSelect: 0, maxSelect: null, modifiers: [{ name: 'A', priceDeltaMinor: 0, isDefault: false }] })
    }
    const sets = await listOptionSets(db, TEST_TENANT, { status: 'active' })
    expect(sets).toHaveLength(120)
    expect(sets.every(s => s.values.length === 1)).toBe(true)
    const groups = await listModifierGroups(db, TEST_TENANT, { status: 'active' })
    expect(groups).toHaveLength(120)
    expect(groups.every(g => g.modifiers.length === 1)).toBe(true)
  })

  it('reorders the maximum number of sibling categories', async () => {
    const created = []
    for (const name of names(MAX_SIBLINGS, 'Category')) created.push(await createCategory(db, actor, { name, description: '', parentId: null, availabilityRuleIds: [] }))
    const reordered = await reorderCategories(db, actor, { parentId: null, items: [...created].reverse().map(c => ({ id: c.id, version: c.version })) })
    expect(reordered.map(c => c.id)).toEqual([...created].reverse().map(c => c.id))
    expect(await listCategories(db, TEST_TENANT, { status: 'active' })).toHaveLength(MAX_SIBLINGS)
  })

  it('writes and retires the largest price grid (20 × 20 versions)', async () => {
    const drinks = await createCategory(db, actor, { name: 'Drinks', description: '', parentId: null, availabilityRuleIds: [] })
    const size = await createOptionSet(db, actor, { name: 'Size', values: names(MAX_OPTION_VALUES, 'Size') })
    const milk = await createOptionSet(db, actor, { name: 'Milk', values: names(MAX_OPTION_VALUES, 'Milk') })
    const variations = size.values.flatMap(s => milk.values.map(m => ({ valueIds: [s.id, m.id], priceMinor: 300, status: 'active' as const })))
    const item = await createItem(db, actor, { categoryId: drinks.id, name: 'Latte', description: '', imageId: null, optionSetIds: [size.id, milk.id], variations, modifierGroups: [], availabilityRuleIds: [] })
    expect(item.variations).toHaveLength(400)
    const single = await updateItem(db, actor, item.id, { version: item.version, optionSetIds: [size.id], variations: size.values.map(s => ({ valueIds: [s.id], priceMinor: 300, status: 'active' as const })) })
    expect(single.variations).toHaveLength(MAX_OPTION_VALUES)
  })

  it('offers the most add-on groups, each with its own price for every add-on', async () => {
    const drinks = await createCategory(db, actor, { name: 'Drinks', description: '', parentId: null, availabilityRuleIds: [] })
    const groups = []
    for (const name of names(MAX_ITEM_MODIFIER_GROUPS, 'Group')) {
      groups.push(await createModifierGroup(db, actor, { name, minSelect: 0, maxSelect: null, modifiers: names(MAX_MODIFIERS, 'Extra').map(n => ({ name: n, priceDeltaMinor: 50, isDefault: false })) }))
    }
    const modifierGroups = groups.map(g => ({ groupId: g.id, rules: null, prices: g.modifiers.map(m => ({ modifierId: m.id, priceDeltaMinor: 60 })) }))
    const item = await createItem(db, actor, { categoryId: drinks.id, name: 'Latte', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 300, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
    const updated = await updateItem(db, actor, item.id, { version: item.version, modifierGroups })
    expect(updated.modifierGroups.flatMap(g => g.modifiers).filter(m => m.priceOverridden)).toHaveLength(MAX_ITEM_MODIFIER_GROUPS * MAX_MODIFIERS)
  })
})

describe('sold out at its limits', () => {
  it('switches every version of the largest price grid off and back on', async () => {
    const branchId = newId()
    await insertBranch(db, { id: branchId, name: 'Main', timezone: 'Asia/Phnom_Penh', status: 'active' })
    const drinks = await createCategory(db, actor, { name: 'Drinks', description: '', parentId: null, availabilityRuleIds: [] })
    const size = await createOptionSet(db, actor, { name: 'Size', values: names(MAX_OPTION_VALUES, 'Size') })
    const milk = await createOptionSet(db, actor, { name: 'Milk', values: names(MAX_OPTION_VALUES, 'Milk') })
    const variations = size.values.flatMap(s => milk.values.map(m => ({ valueIds: [s.id, m.id], priceMinor: 300, status: 'active' as const })))
    const item = await createItem(db, actor, { categoryId: drinks.id, name: 'Latte', description: '', imageId: null, optionSetIds: [size.id, milk.id], variations, modifierGroups: [], availabilityRuleIds: [] })
    const variationIds = item.variations.map(v => v.id)
    expect(variationIds).toHaveLength(MAX_SOLD_OUT_VARIATIONS)
    const staff = { userId: 'staff-1', tenantId: TEST_TENANT, role: 'customer' as const, branchId, branchRole: 'staff' as const }
    expect((await setSoldOut(db, staff, { variationIds, soldOut: true })).variations).toHaveLength(MAX_SOLD_OUT_VARIATIONS)
    expect((await setSoldOut(db, staff, { variationIds, soldOut: false })).variations).toHaveLength(0)
  })
})

describe('the public menu at its limits', () => {
  it('lists more items with images than fit in one statement', async () => {
    const branchId = newId()
    await insertBranch(db, { id: branchId, name: 'Main', timezone: 'Asia/Phnom_Penh', status: 'active' })
    const drinks = await createCategory(db, actor, { name: 'Drinks', description: '', parentId: null, availabilityRuleIds: [] })
    for (const name of names(120, 'Item')) {
      const imageId = newId()
      await db.insert(mediaAssets).values({ id: imageId, tenantId: TEST_TENANT, objectKey: `menu/${imageId}.png`, mimeType: 'image/png', byteSize: 10, sha256: 'x' })
      const item = await createItem(db, actor, { categoryId: drinks.id, name, description: '', imageId, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 300, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
      await publishItem(db, actor, item.id, { version: item.version })
    }
    const menu = await getPublicMenu(db, TEST_TENANT, { branchId })
    expect(menu.categories[0]!.items.filter(i => i.imageUrl)).toHaveLength(120)
  })
})

describe('availability rules at their limits', () => {
  it('creates a rule with the most windows, and gives an item and a category the most rules', async () => {
    const windows = [1, 2, 3, 4, 5, 6, 7].flatMap(weekday => [0, 120, 240].map(start => ({ weekday, startMinute: start, endMinute: start + 60 })))
    expect(windows).toHaveLength(MAX_AVAILABILITY_WINDOWS)
    const rule = await createAvailabilityRule(db, actor, { name: 'Busy', windows })
    expect(rule.windows).toHaveLength(MAX_AVAILABILITY_WINDOWS)
    const ruleIds = [rule.id]
    for (const name of names(MAX_TARGET_RULES - 1, 'Rule')) ruleIds.push((await createAvailabilityRule(db, actor, { name, windows: [{ weekday: 1, startMinute: 0, endMinute: 60 }] })).id)
    const drinks = await createCategory(db, actor, { name: 'Drinks', description: '', parentId: null, availabilityRuleIds: ruleIds })
    const item = await createItem(db, actor, { categoryId: drinks.id, name: 'Latte', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 300, status: 'active' }], modifierGroups: [], availabilityRuleIds: ruleIds })
    expect([drinks.availabilityRules.length, item.availabilityRules.length]).toEqual([MAX_TARGET_RULES, MAX_TARGET_RULES])
  })

  it('lists more rules than fit in one statement', async () => {
    for (const name of names(120, 'Rule')) await createAvailabilityRule(db, actor, { name, windows: [{ weekday: 1, startMinute: 0, endMinute: 60 }] })
    const rules = await listAvailabilityRules(db, TEST_TENANT, { status: 'active' })
    expect(rules).toHaveLength(120)
    expect(rules.every(r => r.windows.length === 1)).toBe(true)
  })
})

describe('staff at their limits', () => {
  it('gives one person the most branches, and lists a full page of staff', async () => {
    const admin = await createAdmin(db)
    const owner: Actor = { userId: admin.userId, tenantId: TEST_TENANT, role: 'owner' }
    const branchIds = Array.from({ length: MAX_MEMBERSHIPS }, () => newId())
    for (const [i, id] of branchIds.entries()) await insertBranch(db, { id, name: `Branch ${i}`, timezone: 'Asia/Phnom_Penh', status: 'active' })
    const memberships = branchIds.map(branchId => ({ branchId, role: 'staff' as const }))
    const created = await createStaff(db, owner, { name: 'Sophea', email: 'sophea@example.com', admin: false, memberships }, crypto.randomUUID())
    expect(created.staff.memberships).toHaveLength(MAX_MEMBERSHIPS)
    const changed = await updateStaffAccess(db, owner, created.staff.id, { version: created.staff.version, admin: false, memberships: memberships.map(m => ({ ...m, role: 'manager' as const })) })
    expect(changed.memberships.every(m => m.role === 'manager')).toBe(true)

    // Accounts with a membership, written directly: createStaff would hash 100 passwords.
    for (let i = 0; i < MAX_PAGE_SIZE; i++) {
      const account = await createUser(db, `staff${i}@example.com`, `Staff ${i}`)
      await addBranchStaff(db, branchIds[0]!, account.id, 'staff')
    }
    const page = await listStaff(db, owner, { page: 1, pageSize: MAX_PAGE_SIZE })
    expect(page.items).toHaveLength(MAX_PAGE_SIZE)
  })
})

describe('the shop layout at its limits (D273)', () => {
  it('saves and reads back every floor full with every table of the branch placed, then saves it again', async () => {
    const branchId = newId()
    await insertBranch(db, { id: branchId, name: 'Shophouse', timezone: 'Asia/Phnom_Penh' })
    const owner: Actor = { ...actor, userId: (await createUser(db)).id }
    const tables = Array.from({ length: MAX_BRANCH_TABLES }, (_, n) => ({ id: newId(), tenantId: TEST_TENANT, branchId, label: `T${n}`, qrTokenHash: newId() }))
    await db.batch(insertAll(db, diningTables, tables) as [never])
    const input = largestLayout(tables.map(table => table.id))
    const saved = await saveLayout(db, owner, branchId, input)
    expect(saved.version).toBe(1)
    expect(saved.floors).toEqual(input.layout.floors)
    expect(saved.placements).toHaveLength(MAX_BRANCH_TABLES)
    expect(await getLayout(db, TEST_TENANT, branchId)).toEqual(saved)
    expect((await saveLayout(db, owner, branchId, { ...input, version: 1 })).version).toBe(2)
  })

  it(`with ${MAX_CUSTOM_ITEM_LOOKS} item looks used on every floor (step 3d): every use row saved`, async () => {
    const branchId = newId()
    await insertBranch(db, { id: branchId, name: 'Look house', timezone: 'Asia/Phnom_Penh' })
    const owner: Actor = { ...actor, userId: (await createUser(db)).id }
    const lookIds: string[] = []
    for (let n = 0; n < MAX_CUSTOM_ITEM_LOOKS; n++) lookIds.push((await createItemLook(db, owner, { name: `Counter ${n}`, kind: 'service-counter', finishes: {}, defaultWidth: 180, defaultDepth: 65, defaultHeight: null, photoId: null })).id)
    const input = largestLayout([], 0, lookIds)
    const saved = await saveLayout(db, owner, branchId, input)
    expect(saved.floors).toEqual(input.layout.floors)
    expect(await db.$count(branchLayoutItemLooks)).toBe(LAYOUT_MAX_FLOORS * MAX_CUSTOM_ITEM_LOOKS)
    expect((await listItemLooks(db, TEST_TENANT)).reduce((sum, look) => sum + look.pieces, 0)).toBe(input.layout.floors.reduce((sum, floor) => sum + floor.items.length, 0))
    expect((await saveLayout(db, owner, branchId, { ...input, version: 1 })).version).toBe(2)
  })
})
