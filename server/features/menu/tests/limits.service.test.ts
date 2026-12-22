import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { MAX_AVAILABILITY_RULES } from '#shared/contracts/menu-availability'
import { MAX_CATEGORIES } from '#shared/contracts/menu-categories'
import { MAX_ITEMS } from '#shared/contracts/menu-items'
import { MAX_MODIFIER_GROUPS } from '#shared/contracts/menu-modifiers'
import { MAX_OPTION_SETS } from '#shared/contracts/menu-options'
import type { Actor } from '#server/features/identity'
import { archiveAvailabilityRule, createAvailabilityRule, deleteAvailabilityRule, restoreAvailabilityRule, updateAvailabilityRule } from '#server/features/menu/availability.service'
import { archiveCategory, createCategory, deleteCategory, restoreCategory, updateCategory } from '#server/features/menu/categories.service'
import { archiveItem, createItem, deleteItem, restoreItem, updateItem } from '#server/features/menu/items.service'
import { menuAvailabilityRules, menuCategories, menuItems, menuModifierGroups, menuOptionSets } from '#server/features/menu/menu.schema'
import { archiveModifierGroup, createModifierGroup, deleteModifierGroup, restoreModifierGroup, updateModifierGroup } from '#server/features/menu/modifiers.service'
import { archiveOptionSet, createOptionSet, deleteOptionSet, renameOptionSet, restoreOptionSet } from '#server/features/menu/options.service'
import { createTestDb, ensureTenant, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved } from '#server/tests/support/interleave'
import type { Db, Statement } from '#server/utils/batch'
import { insertAll } from '#server/utils/batch'

// How much of each a cafe can have (D309): archived ones count, creating checks it, nothing else does.

let db: Db
const ours: Actor = { userId: 'admin-1', tenantId: TEST_TENANT, role: 'owner' }
const OTHER_TENANT = 'other-cafe'
const theirs: Actor = { ...ours, tenantId: OTHER_TENANT }
const NOW = new Date('2026-12-22T03:00:00Z')

interface Versioned { id: string, version: number }

interface Kind {
  what: string
  max: number
  code: string
  table: typeof menuCategories | typeof menuOptionSets | typeof menuModifierGroups | typeof menuAvailabilityRules | typeof menuItems
  /** A row's own columns, for filling the cafe without going through the service. */
  row?: (tenantId: string) => Record<string, unknown>
  create: (on: Db, actor: Actor, name: string) => Promise<Versioned>
  rename: (record: Versioned, name: string) => Promise<Versioned>
  archive: (record: Versioned) => Promise<Versioned>
  restore: (record: Versioned) => Promise<Versioned>
  remove: (record: Versioned) => Promise<void>
}

/** The category the items go in, per cafe. */
const homeOf = (tenantId: string) => `home-${tenantId}`

const KINDS: Kind[] = [
  {
    what: 'categories',
    max: MAX_CATEGORIES,
    code: 'CATEGORY_LIMIT',
    table: menuCategories,
    create: (on, actor, name) => createCategory(on, actor, { name, description: '', parentId: null, availabilityRuleIds: [] }),
    rename: ({ id, version }, name) => updateCategory(db, ours, id, { version, name }),
    archive: ({ id, version }) => archiveCategory(db, ours, id, { version }),
    restore: ({ id, version }) => restoreCategory(db, ours, id, { version }),
    remove: ({ id, version }) => deleteCategory(db, ours, id, { version }),
  },
  {
    what: 'option sets',
    max: MAX_OPTION_SETS,
    code: 'OPTION_SET_LIMIT',
    table: menuOptionSets,
    create: (on, actor, name) => createOptionSet(on, actor, { name, values: ['Small'] }),
    rename: ({ id, version }, name) => renameOptionSet(db, ours, id, { version, name }),
    archive: ({ id, version }) => archiveOptionSet(db, ours, id, { version }),
    restore: ({ id, version }) => restoreOptionSet(db, ours, id, { version }),
    remove: ({ id, version }) => deleteOptionSet(db, ours, id, { version }),
  },
  {
    what: 'add-on groups',
    max: MAX_MODIFIER_GROUPS,
    code: 'MODIFIER_GROUP_LIMIT',
    table: menuModifierGroups,
    row: () => ({ minSelect: 0, maxSelect: null }),
    create: (on, actor, name) => createModifierGroup(on, actor, { name, minSelect: 0, maxSelect: null, modifiers: [{ name: 'Oat milk', priceDeltaMinor: 50, isDefault: false }] }),
    rename: ({ id, version }, name) => updateModifierGroup(db, ours, id, { version, name }),
    archive: ({ id, version }) => archiveModifierGroup(db, ours, id, { version }),
    restore: ({ id, version }) => restoreModifierGroup(db, ours, id, { version }),
    remove: ({ id, version }) => deleteModifierGroup(db, ours, id, { version }),
  },
  {
    what: 'availability rules',
    max: MAX_AVAILABILITY_RULES,
    code: 'AVAILABILITY_RULE_LIMIT',
    table: menuAvailabilityRules,
    create: (on, actor, name) => createAvailabilityRule(on, actor, { name, windows: [{ weekday: 1, startMinute: 420, endMinute: 660 }] }),
    rename: ({ id, version }, name) => updateAvailabilityRule(db, ours, id, { version, name }),
    archive: ({ id, version }) => archiveAvailabilityRule(db, ours, id, { version }),
    restore: ({ id, version }) => restoreAvailabilityRule(db, ours, id, { version }),
    remove: ({ id, version }) => deleteAvailabilityRule(db, ours, id, { version }),
  },
  {
    what: 'menu items',
    max: MAX_ITEMS,
    code: 'ITEM_LIMIT',
    table: menuItems,
    row: tenantId => ({ categoryId: homeOf(tenantId) }),
    create: (on, actor, name) => createItem(on, actor, { categoryId: homeOf(actor.tenantId), name, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 350, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] }),
    rename: ({ id, version }, name) => updateItem(db, ours, id, { version, name }),
    archive: ({ id, version }) => archiveItem(db, ours, id, { version }),
    restore: ({ id, version }) => restoreItem(db, ours, id, { version }),
    remove: ({ id, version }) => deleteItem(db, ours, id, { version }),
  },
]

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db)
  await ensureTenant(db, OTHER_TENANT)
})

describe.each(KINDS)('the limit of $what', (kind) => {
  const { max, code, table, create } = kind
  const count = (tenantId = TEST_TENANT) => db.$count(table, eq(table.tenantId, tenantId))

  /** Gives the cafe `n` records, every other one archived. */
  async function fill(tenantId: string, n: number) {
    const rows = Array.from({ length: n }, (_, i) => ({
      id: `${tenantId}-${i}`,
      tenantId,
      name: `Record ${i}`,
      status: i % 2 ? 'archived' : 'active',
      sortOrder: i + 1,
      createdAt: NOW,
      updatedAt: NOW,
      ...kind.row?.(tenantId),
    }))
    await db.batch(insertAll(db, table, rows as never) as [Statement, ...Statement[]])
  }

  beforeEach(async () => {
    if (table !== menuItems) return
    await db.insert(menuCategories).values([TEST_TENANT, OTHER_TENANT].map(tenantId => ({ id: homeOf(tenantId), tenantId, name: 'Home', sortOrder: 1, createdAt: NOW, updatedAt: NOW })))
  })

  it('allows the last one and refuses the next, archived ones counted', async () => {
    await fill(TEST_TENANT, max - 1)
    await create(db, ours, 'The last')
    await expectApiError(() => create(db, ours, 'One more'), 409, code, [], `A cafe can have at most ${max} ${kind.what}, archived ones included. Delete one you don't need first.`)
    expect(await count()).toBe(max)
  })

  it('two creates at the same moment can\'t both take the last place', async () => {
    await fill(TEST_TENANT, max - 1)
    const racer = interleaved(db, () => create(db, ours, 'First'))
    await expectApiError(() => create(racer, ours, 'Second'), 409, code)
    expect(await count()).toBe(max)
  })

  it('counts each cafe alone', async () => {
    await fill(OTHER_TENANT, max)
    await create(db, ours, 'Ours')
    await expectApiError(() => create(db, theirs, 'Theirs'), 409, code)
    expect([await count(), await count(OTHER_TENANT)]).toEqual([1, max])
  })

  it('at and past the limit, records still change, archive and restore; deleting makes room', async () => {
    const record = await create(db, ours, 'Mine')
    await fill(TEST_TENANT, max)
    const renamed = await kind.rename(record, 'Renamed')
    const restored = await kind.restore(await kind.archive(renamed))
    expect(await count()).toBe(max + 1)
    await expectApiError(() => create(db, ours, 'One more'), 409, code)

    await kind.remove(await kind.archive(restored))
    await expectApiError(() => create(db, ours, 'Still full'), 409, code)
    await db.delete(table).where(eq(table.id, `${TEST_TENANT}-1`))
    await create(db, ours, 'Room again')
    expect(await count()).toBe(max)
  })
})
