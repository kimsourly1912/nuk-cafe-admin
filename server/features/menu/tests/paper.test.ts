import { beforeEach, describe, expect, it } from 'vitest'
import { apiContract } from '#shared/contracts/api'
import type { Actor } from '#server/features/identity'
import { archiveItem, createAvailabilityRule, createCategory, createItem, createOptionSet, createPromotion, getPaperMenu, publishItem, setSoldOut } from '#server/features/menu'
import { paperPrices } from '#server/features/menu/paper.rules'
import { expectOutput } from '#server/tests/support/contract'
import { createAdmin, createTestDb, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

// The menu as paper shows it (D345): no time of day, no promotion, no sold out.

const OTHER = 'tenant-2'
const admin: Actor = { userId: '', tenantId: TEST_TENANT, role: 'owner' }
const theirs: Actor = { userId: '', tenantId: OTHER, role: 'owner' }
let db: Db
let branchId: string

beforeEach(async () => {
  db = await createTestDb()
  admin.userId = (await createAdmin(db)).userId
  theirs.userId = (await createAdmin(db, undefined, OTHER)).userId
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
})

const category = (name: string, options: { parentId?: string, ruleIds?: string[], actor?: Actor } = {}) =>
  createCategory(db, options.actor ?? admin, { name, description: '', parentId: options.parentId ?? null, availabilityRuleIds: options.ruleIds ?? [] })
const draft = (categoryId: string, name: string, actor = admin) =>
  createItem(db, actor, { categoryId, name, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 350, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
async function item(categoryId: string, name: string, actor = admin) {
  const made = await draft(categoryId, name, actor)
  return publishItem(db, actor, made.id, { version: made.version })
}

describe('getPaperMenu', () => {
  it('has the published items at their normal price, in the menu\'s order, and only this cafe\'s', async () => {
    const drinks = await category('Drinks')
    const coffee = await category('Coffee', { parentId: drinks.id })
    const tea = await category('Tea', { parentId: drinks.id })
    await category('Nothing in it')
    const latte = await item(coffee.id, 'Latte')
    await item(tea.id, 'Earl Grey')
    await draft(coffee.id, 'Not published')
    const old = await item(coffee.id, 'Old')
    await archiveItem(db, admin, old.id, { version: old.version })
    await item((await category('Coffee', { actor: theirs })).id, 'Theirs', theirs)

    const menu = await getPaperMenu(db, TEST_TENANT)
    expectOutput(apiContract.admin.menuDesigns.menu, menu)
    expect(menu.categories.map(c => [c.name, c.items.map(i => i.name)])).toEqual([['Coffee', ['Latte']], ['Tea', ['Earl Grey']]])
    expect(menu.categories[0]!.items[0]).toEqual({ id: latte.id, name: 'Latte', image: null, prices: [{ label: '', priceMinor: 350 }] })
  })

  it('keeps an item sold at another time of day, one sold out, and its price before a promotion', async () => {
    await setPlan(db, 'business')
    // A minute a week: almost never on the customers' menu.
    const rule = await createAvailabilityRule(db, admin, { name: 'Monday dawn', windows: [{ weekday: 1, startMinute: 0, endMinute: 1 }] })
    const coffee = await category('Coffee', { ruleIds: [rule.id] })
    const latte = await item(coffee.id, 'Latte')
    await setSoldOut(db, { ...admin, branchId }, { variationIds: latte.variations.map(v => v.id), soldOut: true })
    await createPromotion(db, admin, { name: 'Half', description: '', discount: { kind: 'percent', percent: 50 }, scope: 'menu', itemIds: [], categoryIds: [], branchIds: [], startsOn: '2026-01-01', endsOn: null, posterId: null, publish: true }, newId())
    expect((await getPaperMenu(db, TEST_TENANT)).categories).toMatchObject([{ name: 'Coffee', items: [{ name: 'Latte', prices: [{ label: '', priceMinor: 350 }] }] }])
  })

  it('reads an item\'s sizes from its versions', async () => {
    const size = await createOptionSet(db, admin, { name: 'Size', values: ['Small', 'Large'] })
    const [small, large] = size.values.map(value => value.id)
    const coffee = await category('Coffee')
    const made = await createItem(db, admin, { categoryId: coffee.id, name: 'Latte', description: '', imageId: null, optionSetIds: [size.id], variations: [{ valueIds: [small!], priceMinor: 250, status: 'active' }, { valueIds: [large!], priceMinor: 300, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
    await publishItem(db, admin, made.id, { version: made.version })
    expect((await getPaperMenu(db, TEST_TENANT)).categories[0]!.items[0]!.prices).toEqual([{ label: 'Small', priceMinor: 250 }, { label: 'Large', priceMinor: 300 }])
  })
})

describe('paperPrices', () => {
  const sets = [
    { id: 'size', name: 'Size', values: [{ id: 's', name: 'Small' }, { id: 'l', name: 'Large' }] },
    { id: 'temp', name: 'Temperature', values: [{ id: 'h', name: 'Hot' }, { id: 'i', name: 'Iced' }] },
  ]
  const versions = (prices: Record<string, number>) => Object.entries(prices).map(([key, priceMinor]) => ({ id: key, valueIds: key.split(','), label: key, priceMinor }))
  const labels = (prices: Record<string, number>) => paperPrices({ optionSets: sets, variations: versions(prices) }).map(price => `${price.label} ${price.priceMinor}`.trim())

  it('names only the choices that change the price', () => {
    expect(labels({ 's,h': 250, 's,i': 250, 'l,h': 300, 'l,i': 300 })).toEqual(['Small 250', 'Large 300'])
    expect(labels({ 's,h': 250, 's,i': 275, 'l,h': 250, 'l,i': 275 })).toEqual(['Hot 250', 'Iced 275'])
    expect(labels({ 's,h': 250, 's,i': 250, 'l,h': 250, 'l,i': 250 })).toEqual(['250'])
    expect(labels({ 's,h': 250, 's,i': 275, 'l,h': 300, 'l,i': 350 })).toEqual(['Small, Hot 250', 'Small, Iced 275', 'Large, Hot 300', 'Large, Iced 350'])
  })
})
