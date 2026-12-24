import { eq } from 'drizzle-orm'
import { is } from 'valibot'
import { beforeEach, describe, expect, it } from 'vitest'
import { ITEM_NAME_MAX, restoreItemSchema } from '#shared/contracts/menu-items'
import type { CreateItemInput } from '#shared/contracts/menu-items'
import type { OptionSet } from '#shared/contracts/menu-options'
import type { Actor } from '#server/features/identity'
import { mediaAssets } from '#server/features/media/media.schema'
import { auditEvents } from '#server/features/platform/platform.schema'
import { archiveCategory, createCategory, listCategories, updateCategory } from '#server/features/menu/categories.service'
import { archiveItem, countItems, createItem, createItemOnce, deleteItem, getItem, listItems, publishItem, reorderItems, restoreItem, unpublishItem, updateItem } from '#server/features/menu/items.service'
import { loadCatalog } from '#server/features/menu/catalog.service'
import { deleteItemStatement } from '#server/features/menu/items.repository'
import { menuCategories, menuItems, menuItemVariations, menuOptionSets, menuOptionValues, menuPromotionItems } from '#server/features/menu/menu.schema'
import { createPromotion } from '#server/features/menu/promotions.service'
import { addOptionValue, archiveOptionSet, archiveOptionValue, createOptionSet, getOptionSet, restoreOptionValue } from '#server/features/menu/options.service'
import { apiContract } from '#shared/contracts/api'
import { expectOutput } from '#server/tests/support/contract'
import { createTestDb, ensureTenant, insertSoldLine, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved, interleavedRead } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

let db: Db
const actor: Actor = { userId: 'admin-1', tenantId: TEST_TENANT, role: 'owner', requestId: 'req-1' }

let drinks: string
let hot: string
let size: OptionSet
let temp: OptionSet

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db)
  const top = await createCategory(db, actor, { name: 'Drinks', description: '', parentId: null, availabilityRuleIds: [] })
  drinks = top.id
  hot = (await createCategory(db, actor, { name: 'Hot drinks', description: '', parentId: drinks, availabilityRuleIds: [] })).id
  size = await createOptionSet(db, actor, { name: 'Size', values: ['Small', 'Large'] })
  temp = await createOptionSet(db, actor, { name: 'Temperature', values: ['Hot', 'Iced'] })
})

const v = (set: OptionSet, name: string) => set.values.find(x => x.name === name)!.id

/** A priced grid for these sets, every cell on at `price` (+50 per row). */
function grid(sets: OptionSet[], price = 300) {
  const rows = sets.reduce<string[][]>((acc, set) => acc.flatMap(row => set.values.filter(x => x.status === 'active').map(x => [...row, x.id])), [[]])
  return rows.map((valueIds, i) => ({ valueIds, priceMinor: price + i * 50, status: 'active' as const }))
}

const latte = (overrides: Partial<CreateItemInput> = {}) => createItem(db, actor, {
  categoryId: hot,
  name: 'Latte',
  description: '',
  imageId: null,
  optionSetIds: [size.id, temp.id],
  variations: grid([size, temp]),
  modifierGroups: [],
  availabilityRuleIds: [],
  ...overrides,
})
const croissant = () => createItem(db, actor, { categoryId: hot, name: 'Croissant', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 250, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })

async function upload() {
  const id = newId()
  await db.insert(mediaAssets).values({ id, tenantId: TEST_TENANT, objectKey: `menu/${id}.png`, mimeType: 'image/png', byteSize: 10, sha256: 'x' })
  return id
}
const assetState = async (id: string) => (await db.select().from(mediaAssets).where(eq(mediaAssets.id, id)))[0]?.state

describe('creating', () => {
  it('creates a draft with its price grid, one version per combination, in grid order', async () => {
    const item = await latte()
    expect(item).toMatchObject({ name: 'Latte', status: 'draft', categoryId: hot, sortOrder: 1, version: 1 })
    expect(item.optionSets.map(s => s.name)).toEqual(['Size', 'Temperature'])
    expect(item.variations.map(x => [x.label, x.priceMinor, x.sellable])).toEqual([
      ['Small, Hot', 300, true],
      ['Small, Iced', 350, true],
      ['Large, Hot', 400, true],
      ['Large, Iced', 450, true],
    ])
    const [audit] = await db.select().from(auditEvents).where(eq(auditEvents.targetId, item.id))
    expect(audit).toMatchObject({ action: 'menu.item.create', actorId: 'admin-1' })
  })

  it('creates an item without option sets as a single version', async () => {
    const item = await croissant()
    expect(item.variations).toEqual([expect.objectContaining({ valueIds: [], label: '', priceMinor: 250, sellable: true })])
  })

  it('puts items only in active leaf categories', async () => {
    await expectApiError(() => latte({ categoryId: drinks }), 422, 'CATEGORY_NOT_A_LEAF')
    await archiveCategory(db, actor, hot, { version: 1 })
    await expectApiError(() => latte(), 422, 'CATEGORY_NOT_AVAILABLE')
    await expectApiError(() => latte({ categoryId: newId() }), 422, 'CATEGORY_NOT_AVAILABLE')
  })

  it('refuses an archived option set, and a grid that doesn\'t match its sets', async () => {
    await archiveOptionSet(db, actor, temp.id, { version: temp.version })
    await expectApiError(() => latte(), 422, 'OPTION_SET_NOT_AVAILABLE')
    await expectApiError(() => latte({ optionSetIds: [size.id], variations: grid([size]).slice(1) }), 422, 'PRICE_GRID')
  })

  it('refuses a create when the category gets a sub-category between the check and the write', async () => {
    // Written straight to the table: the API wouldn't nest three levels, but the guard mustn't rely on that.
    const racing = interleaved(db, () => db.insert(menuCategories).values({ tenantId: TEST_TENANT, name: 'Espresso', parentId: hot }))
    await expectApiError(() => createItem(racing, actor, { categoryId: hot, name: 'Latte', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 300, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] }), 422, 'CATEGORY_NOT_A_LEAF')
  })

  it('refuses a create when an option value is archived between the check and the write', async () => {
    const racing = interleaved(db, () => db.update(menuOptionValues).set({ status: 'archived' }).where(eq(menuOptionValues.id, v(size, 'Large'))))
    await expectApiError(() => createItem(racing, actor, { categoryId: hot, name: 'Latte', description: '', imageId: null, optionSetIds: [size.id], variations: grid([size]), modifierGroups: [], availabilityRuleIds: [] }), 422, 'PRICE_GRID')
  })

  it('attaches the image, and refuses one that\'s gone or already used', async () => {
    const image = await upload()
    const item = await latte({ imageId: image })
    expect(item.image).toEqual({ id: image, url: expect.stringMatching(/^\/media\/menu\//), display: { card: item.image!.url, detail: item.image!.url, detailSmall: null, placeholder: null } })
    expect(await assetState(image)).toBe('attached')
    await expectApiError(() => croissantWith(image), 422, 'MEDIA_NOT_AVAILABLE')
    await expectApiError(() => croissantWith(newId()), 422, 'MEDIA_NOT_AVAILABLE')
  })

  it('an upload whose item save fails at the write stays unattached: no item points at it, it can be used again, and the hourly purge removes it if not (release check 10.5)', async () => {
    const image = await upload()
    const racing = interleaved(db, () => db.update(menuOptionValues).set({ status: 'archived' }).where(eq(menuOptionValues.id, v(size, 'Large'))))
    await expectApiError(() => createItem(racing, actor, { categoryId: hot, name: 'Latte', description: '', imageId: image, optionSetIds: [size.id], variations: grid([size]), modifierGroups: [], availabilityRuleIds: [] }), 422, 'PRICE_GRID')
    // The batch was all or nothing: the image is still temporary, which the purge deletes after 24 hours (media tests).
    expect(await assetState(image)).toBe('temporary')
    expect((await listItems(db, TEST_TENANT, { categoryId: hot, page: 1, pageSize: 50 })).items.map(item => item.name)).not.toContain('Latte')
    expect((await croissantWith(image)).image?.id).toBe(image)
  })
})

describe('created again with the same key', () => {
  const OTHER = 'tenant-2'
  const theirs: Actor = { userId: 'their-admin', tenantId: OTHER, role: 'owner', requestId: 'req-2' }
  const input = (overrides: Partial<CreateItemInput> = {}): CreateItemInput => ({ categoryId: hot, name: 'Latte', description: '', imageId: null, optionSetIds: [size.id], variations: grid([size]), modifierGroups: [], availabilityRuleIds: [], ...overrides })
  const rows = () => db.select({ id: menuItems.id, tenantId: menuItems.tenantId }).from(menuItems)

  /** Both batches start before either commits. */
  function together(): Db {
    let open!: () => void
    const all = new Promise<void>((resolve) => {
      open = resolve
    })
    let arrived = 0
    const racer = Object.create(db) as Db
    racer.batch = (async (statements: Parameters<Db['batch']>[0]) => {
      if (++arrived === 2) open()
      await all
      return db.batch(statements)
    }) as unknown as Db['batch']
    return racer
  }

  it('returns the item already made, photo and prices included, as it is now', async () => {
    const [body, key] = [input({ imageId: await upload() }), crypto.randomUUID()]
    const first = await createItemOnce(db, actor, body, key)
    expect(await createItemOnce(db, actor, body, key)).toEqual(first)
    expect(first.image?.id).toBe(body.imageId)
    const published = await publishItem(db, actor, first.id, { version: first.version })
    expect(await createItemOnce(db, actor, body, key)).toEqual(published)
    expect(await rows()).toHaveLength(1)
  })

  it('makes one when two identical requests arrive together', async () => {
    const [body, key, both] = [input(), crypto.randomUUID(), together()]
    const [a, b] = await Promise.all([createItemOnce(both, actor, body, key), createItemOnce(both, actor, body, key)])
    expect(a.id).toBe(b.id)
    expect(await rows()).toHaveLength(1)
  })

  it('returns it when the first request took the photo while this one was checked', async () => {
    const [body, key] = [input({ imageId: await upload() }), crypto.randomUUID()]
    let first: Awaited<ReturnType<typeof createItemOnce>> | undefined
    const raced = interleavedRead(db, sql => sql.includes('idempotency_keys'), async () => {
      first = await createItemOnce(db, actor, body, key)
    })
    expect((await createItemOnce(raced, actor, body, key)).id).toBe(first!.id)
    expect(await rows()).toHaveLength(1)
  })

  it('refuses other values with the same key, and changes nothing', async () => {
    const key = crypto.randomUUID()
    const first = await createItemOnce(db, actor, input(), key)
    await expectApiError(() => createItemOnce(db, actor, input({ name: 'Mocha' }), key), 422, 'IDEMPOTENCY_MISMATCH')
    expect(await getItem(db, TEST_TENANT, first.id)).toEqual(first)
    expect(await rows()).toHaveLength(1)
  })

  it('answers an archived item as archived, and 404 for a deleted one: never a second one', async () => {
    const [body, key] = [input(), crypto.randomUUID()]
    const first = await createItemOnce(db, actor, body, key)
    const archived = await archiveItem(db, actor, first.id, { version: first.version })
    expect(await createItemOnce(db, actor, body, key)).toEqual(archived)
    await deleteItem(db, actor, first.id, { version: archived.version })
    await expectApiError(() => createItemOnce(db, actor, body, key), 404, 'NOT_FOUND')
    expect(await rows()).toEqual([])
  })

  it('says why a create was refused at the write, and keeps the key free for the next try', async () => {
    const [body, key] = [input({ imageId: await upload() }), crypto.randomUUID()]
    const racing = interleaved(db, () => db.update(menuOptionValues).set({ status: 'archived' }).where(eq(menuOptionValues.id, v(size, 'Large'))), 1) // After the batch that reads the sets.
    await expectApiError(() => createItemOnce(racing, actor, body, key), 422, 'PRICE_GRID')
    expect(await rows()).toEqual([])
    const made = await createItemOnce(db, actor, { ...body, variations: body.variations.filter(x => !x.valueIds.includes(v(size, 'Large'))) }, key)
    expect(made.name).toBe('Latte')
  })

  it('keeps another cafe\'s and another admin\'s same key apart, and refuses another cafe\'s category', async () => {
    await ensureTenant(db, OTHER)
    const theirCategory = (await createCategory(db, theirs, { name: 'Tea', description: '', parentId: null, availabilityRuleIds: [] })).id
    const plain = { optionSetIds: [], variations: [{ valueIds: [], priceMinor: 300, status: 'active' as const }] }
    const key = crypto.randomUUID()
    const ours = await createItemOnce(db, actor, input(plain), key)
    const colleague = await createItemOnce(db, { ...actor, userId: 'admin-2' }, input(plain), key)
    const other = await createItemOnce(db, theirs, input({ ...plain, categoryId: theirCategory }), key)
    expect(new Set([ours.id, colleague.id, other.id]).size).toBe(3)
    expect((await rows()).filter(row => row.tenantId === OTHER)).toEqual([{ id: other.id, tenantId: OTHER }])
    await expectApiError(() => createItemOnce(db, theirs, input(plain), crypto.randomUUID()), 422, 'CATEGORY_NOT_AVAILABLE')
  })
})

/** A top-level category with an item directly in it (a leaf, since it has no sub-categories). */
async function topLevelWithToast() {
  const id = (await createCategory(db, actor, { name: 'Food', description: '', parentId: null, availabilityRuleIds: [] })).id
  const item = await createItem(db, actor, { categoryId: id, name: 'Toast', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 300, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  return { id, item }
}

const croissantWith = (imageId: string) => createItem(db, actor, { categoryId: hot, name: 'Croissant', description: '', imageId, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 250, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })

describe('updating', () => {
  it('changes prices and switches, keeping every version\'s id', async () => {
    const item = await latte()
    const cells = grid([size, temp], 500)
    cells[3]!.status = 'disabled' as never
    const updated = await updateItem(db, actor, item.id, { version: 1, variations: cells })
    expect(updated.variations.map(x => x.id)).toEqual(item.variations.map(x => x.id))
    expect(updated.variations.map(x => [x.priceMinor, x.status])).toEqual([[500, 'active'], [550, 'active'], [600, 'active'], [650, 'disabled']])
    expect(updated.version).toBe(2)
  })

  it('retires the old versions when the option sets change, and brings them back when they return', async () => {
    const item = await latte()
    const single = await updateItem(db, actor, item.id, { version: 1, optionSetIds: [size.id], variations: grid([size]) })
    expect(single.variations.map(x => x.label)).toEqual(['Small', 'Large'])
    const retired = await db.select().from(menuItemVariations).where(eq(menuItemVariations.status, 'retired'))
    expect(retired).toHaveLength(4)
    const back = await updateItem(db, actor, item.id, { version: single.version, optionSetIds: [size.id, temp.id], variations: grid([size, temp]) })
    expect(back.variations.map(x => x.id)).toEqual(item.variations.map(x => x.id))
  })

  it('refuses new option sets without the new grid (in the contract) or with a wrong one', async () => {
    const item = await latte()
    await expectApiError(() => updateItem(db, actor, item.id, { version: 1, optionSetIds: [size.id], variations: grid([size, temp]) }), 422, 'PRICE_GRID')
  })

  it('keeps an option set on an item after it\'s archived in the library, but won\'t add an archived one', async () => {
    const item = await latte()
    await archiveOptionSet(db, actor, temp.id, { version: temp.version })
    await expect(updateItem(db, actor, item.id, { version: 1, variations: grid([size, temp], 600) })).resolves.toMatchObject({ version: 2 })
    const plain = await croissant()
    await expectApiError(() => updateItem(db, actor, plain.id, { version: 1, optionSetIds: [temp.id], variations: grid([temp]) }), 422, 'OPTION_SET_NOT_AVAILABLE')
  })

  it('hides versions that use an archived value, and shows them again when it\'s restored', async () => {
    const item = await latte()
    const archived = await archiveOptionValue(db, actor, size.id, v(size, 'Large'), { version: size.version })
    const hidden = await getItem(db, TEST_TENANT, item.id)
    expect(hidden.variations.map(x => [x.label, x.sellable])).toEqual([['Small, Hot', true], ['Small, Iced', true], ['Large, Hot', false], ['Large, Iced', false]])
    expectOutput(apiContract.admin.items.get, hidden)
    expectOutput(apiContract.admin.items.list, await listItems(db, TEST_TENANT, { page: 1, pageSize: 20, status: 'all' }))
    expectOutput(apiContract.admin.items.counts, await countItems(db, TEST_TENANT, {}))
    // Saving the grid without the archived value keeps those versions for later.
    const saved = await updateItem(db, actor, item.id, { version: 1, variations: grid([{ ...size, values: size.values.filter(x => x.name !== 'Large') }, temp], 700) })
    expect(saved.variations).toHaveLength(4)
    await restoreOptionValue(db, actor, size.id, v(size, 'Large'), { version: archived.version })
    expect((await getItem(db, TEST_TENANT, item.id)).variations.every(x => x.sellable)).toBe(true)
  })

  it('shows a value added to a set as missing from the grid until it\'s priced or switched off', async () => {
    const item = await latte()
    const bigger = await addOptionValue(db, actor, size.id, { version: size.version, name: 'Extra large' })
    await expectApiError(() => updateItem(db, actor, item.id, { version: 1, variations: grid([size, temp]) }), 422, 'PRICE_GRID')
    await expect(updateItem(db, actor, item.id, { version: 1, variations: grid([bigger, temp]) })).resolves.toMatchObject({ version: 2 })
  })

  it('refuses a grid read before a value was added or archived, at the same version, and takes it once it matches (the editor\'s Reload)', async () => {
    const item = await latte({ optionSetIds: [size.id], variations: grid([size]) })
    const now = await addOptionValue(db, actor, size.id, { version: size.version, name: 'Medium' })
    // The item's version doesn't move for a change in Options: only the grid can say so.
    expect((await getItem(db, TEST_TENANT, item.id)).version).toBe(item.version)
    await expectApiError(() => updateItem(db, actor, item.id, { version: item.version, variations: grid([size]) }), 422, 'PRICE_GRID')
    const withoutLarge = await archiveOptionValue(db, actor, size.id, v(size, 'Large'), { version: now.version })
    await expectApiError(() => updateItem(db, actor, item.id, { version: item.version, variations: grid([now]) }), 422, 'PRICE_GRID')
    const saved = await updateItem(db, actor, item.id, { version: item.version, variations: grid([withoutLarge]) })
    expect(saved.variations.filter(x => x.sellable).map(x => x.label)).toEqual(['Small', 'Medium'])
  })

  it('moves the item to the end of another leaf category', async () => {
    const iced = (await createCategory(db, actor, { name: 'Iced drinks', description: '', parentId: drinks, availabilityRuleIds: [] })).id
    await createItem(db, actor, { categoryId: iced, name: 'Iced tea', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 200, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
    const item = await latte()
    const moved = await updateItem(db, actor, item.id, { version: 1, categoryId: iced })
    expect(moved).toMatchObject({ categoryId: iced, sortOrder: 2 })
    await expectApiError(() => updateItem(db, actor, item.id, { version: 2, categoryId: drinks }), 422, 'CATEGORY_NOT_A_LEAF')
  })

  it('replaces the image (releasing the old one) and removes it', async () => {
    const first = await upload()
    const second = await upload()
    const item = await latte({ imageId: first })
    const replaced = await updateItem(db, actor, item.id, { version: 1, imageId: second })
    expect(replaced.image?.id).toBe(second)
    expect([await assetState(first), await assetState(second)]).toEqual(['temporary', 'attached'])
    const removed = await updateItem(db, actor, item.id, { version: 2, imageId: null })
    expect(removed.image).toBeNull()
    expect(await assetState(second)).toBe('temporary')
  })

  it('refuses a stale version, also one that arrives between the check and the write, and an archived item', async () => {
    const item = await latte()
    await updateItem(db, actor, item.id, { version: 1, name: 'Caffè latte' })
    await expectApiError(() => updateItem(db, actor, item.id, { version: 1, name: 'Latte' }), 409, 'VERSION_CONFLICT')
    const racing = interleaved(db, () => updateItem(db, actor, item.id, { version: 2, description: 'Milky' }))
    await expectApiError(() => updateItem(racing, actor, item.id, { version: 2, name: 'Latte' }), 409, 'VERSION_CONFLICT')
    const archived = await archiveItem(db, actor, item.id, { version: 3 })
    await expectApiError(() => updateItem(db, actor, item.id, { version: archived.version, name: 'X' }), 409, 'INVALID_STATE')
  })

  it('refuses adding an option set archived between the check and the write', async () => {
    const plain = await croissant()
    const racing = interleaved(db, () => db.update(menuOptionSets).set({ status: 'archived' }).where(eq(menuOptionSets.id, size.id)))
    await expectApiError(() => updateItem(racing, actor, plain.id, { version: 1, optionSetIds: [size.id], variations: grid([size]), modifierGroups: [] }), 422, 'OPTION_SET_NOT_AVAILABLE')
  })
})

describe('publishing and archiving', () => {
  it('publishes a draft with something to sell; unpublishes it again', async () => {
    const item = await latte()
    const live = await publishItem(db, actor, item.id, { version: 1 })
    expect(live.status).toBe('active')
    await expectApiError(() => publishItem(db, actor, item.id, { version: live.version }), 409, 'INVALID_STATE')
    await expect(unpublishItem(db, actor, item.id, { version: live.version })).resolves.toMatchObject({ status: 'draft' })
  })

  it('won\'t publish an item with nothing sellable', async () => {
    const item = await createItem(db, actor, { categoryId: hot, name: 'Tea', description: '', imageId: null, optionSetIds: [size.id], variations: [{ valueIds: [v(size, 'Small')], priceMinor: 200, status: 'active' }, { valueIds: [v(size, 'Large')], priceMinor: null, status: 'disabled' }], modifierGroups: [], availabilityRuleIds: [] })
    await archiveOptionValue(db, actor, size.id, v(size, 'Small'), { version: size.version })
    await expectApiError(() => publishItem(db, actor, item.id, { version: 1 }), 422, 'NOTHING_TO_SELL')
  })

  it('archives from draft or active, and restores to a draft at the end of its category', async () => {
    const item = await latte()
    await croissant()
    const archived = await archiveItem(db, actor, item.id, { version: 1 })
    expect(archived.status).toBe('archived')
    await expectApiError(() => archiveItem(db, actor, item.id, { version: archived.version }), 409, 'INVALID_STATE')
    const restored = await restoreItem(db, actor, item.id, { version: archived.version })
    expect(restored).toMatchObject({ status: 'draft', sortOrder: 3 })
  })

  it('an undo puts it back where it was, in the status it had (D152)', async () => {
    const item = await latte()
    await croissant()
    const published = await publishItem(db, actor, item.id, { version: 1 })
    const archived = await archiveItem(db, actor, item.id, { version: published.version })
    const back = await restoreItem(db, actor, item.id, { version: archived.version, undo: { status: 'active' } })
    expect(back).toMatchObject({ status: 'active', sortOrder: item.sortOrder })
    const again = await archiveItem(db, actor, item.id, { version: back.version })
    expect(await restoreItem(db, actor, item.id, { version: again.version, undo: { status: 'draft' } })).toMatchObject({ status: 'draft', sortOrder: item.sortOrder })
  })

  it('an undo to published passes Publish\'s checks, and names the version read', async () => {
    // Its only priced version's option value is archived while the item is: nothing left to sell.
    const plain = await createItem(db, actor, { categoryId: hot, name: 'Tea', description: '', imageId: null, optionSetIds: [size.id], variations: [{ valueIds: [v(size, 'Small')], priceMinor: 200, status: 'active' }, { valueIds: [v(size, 'Large')], priceMinor: null, status: 'disabled' }], modifierGroups: [], availabilityRuleIds: [] })
    const live = await publishItem(db, actor, plain.id, { version: plain.version })
    const archived = await archiveItem(db, actor, plain.id, { version: live.version })
    await archiveOptionValue(db, actor, size.id, v(size, 'Small'), { version: size.version })
    await expectApiError(() => restoreItem(db, actor, plain.id, { version: archived.version - 1, undo: { status: 'draft' } }), 409, 'VERSION_CONFLICT')
    // An undo can't put it back on the menu with nothing to sell.
    await expectApiError(() => restoreItem(db, actor, plain.id, { version: archived.version, undo: { status: 'active' } }), 422, 'NOTHING_TO_SELL')
    expect((await getItem(db, TEST_TENANT, plain.id)).status).toBe('archived')
  })

  it('won\'t restore into a category that has since got sub-categories', async () => {
    // A top-level category holding items directly is a leaf too.
    const food = await topLevelWithToast()
    const archived = await archiveItem(db, actor, food.item.id, { version: 1 })
    await createCategory(db, actor, { name: 'Sandwiches', description: '', parentId: food.id, availabilityRuleIds: [] })
    await expectApiError(() => restoreItem(db, actor, food.item.id, { version: archived.version }), 422, 'CATEGORY_NOT_A_LEAF')
  })

  describe('into another category, when its own can\'t hold items anymore', () => {
    async function stuck() {
      const food = await topLevelWithToast()
      const archived = await archiveItem(db, actor, food.item.id, { version: 1 })
      const sub = await createCategory(db, actor, { name: 'Sandwiches', description: '', parentId: food.id, availabilityRuleIds: [] })
      return { id: food.item.id, version: archived.version, from: food.id, to: sub.id }
    }

    it('comes back as a draft at the end of the chosen one, at the version read', async () => {
      const item = await stuck()
      const first = await createItem(db, actor, { categoryId: item.to, name: 'Club', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 300, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
      await expectApiError(() => restoreItem(db, actor, item.id, { version: item.version - 1, categoryId: item.to }), 409, 'VERSION_CONFLICT')
      const restored = await restoreItem(db, actor, item.id, { version: item.version, categoryId: item.to })
      expect(restored).toMatchObject({ status: 'draft', categoryId: item.to, sortOrder: first.sortOrder + 1, version: item.version + 1 })
    })

    it('refuses one that can\'t hold items either: with sub-categories, archived, or another cafe\'s', async () => {
      const item = await stuck()
      await expectApiError(() => restoreItem(db, actor, item.id, { version: item.version, categoryId: item.from }), 422, 'CATEGORY_NOT_A_LEAF')
      const old = await createCategory(db, actor, { name: 'Old', description: '', parentId: null, availabilityRuleIds: [] })
      await archiveCategory(db, actor, old.id, { version: old.version })
      await expectApiError(() => restoreItem(db, actor, item.id, { version: item.version, categoryId: old.id }), 422, 'CATEGORY_NOT_AVAILABLE')
      const other: Actor = { userId: 'their-admin', tenantId: 'tenant-2', role: 'owner', requestId: 'req-2' }
      await ensureTenant(db, other.tenantId)
      const theirs = await createCategory(db, other, { name: 'Theirs', description: '', parentId: null, availabilityRuleIds: [] })
      await expectApiError(() => restoreItem(db, actor, item.id, { version: item.version, categoryId: theirs.id }), 422, 'CATEGORY_NOT_AVAILABLE')
      expect(await getItem(db, TEST_TENANT, item.id)).toMatchObject({ status: 'archived', version: item.version, categoryId: item.from })
    })

    it('writes nothing when the chosen one is archived, or gets a sub-category, at the same moment', async () => {
      const item = await stuck()
      const sub = (await listCategories(db, TEST_TENANT, { status: 'active' })).find(c => c.id === item.to)!
      const archiving = interleaved(db, () => archiveCategory(db, actor, sub.id, { version: sub.version }))
      await expectApiError(() => restoreItem(archiving, actor, item.id, { version: item.version, categoryId: item.to }), 422, 'CATEGORY_NOT_AVAILABLE')
      const main = await createCategory(db, actor, { name: 'Bakes', description: '', parentId: null, availabilityRuleIds: [] })
      const splitting = interleaved(db, () => createCategory(db, actor, { name: 'Cakes', description: '', parentId: main.id, availabilityRuleIds: [] }))
      await expectApiError(() => restoreItem(splitting, actor, item.id, { version: item.version, categoryId: main.id }), 422, 'CATEGORY_NOT_A_LEAF')
      expect(await getItem(db, TEST_TENANT, item.id)).toMatchObject({ status: 'archived', version: item.version })
    })

    it('isn\'t part of an undo, which puts the item back where it was', () => {
      expect(is(restoreItemSchema, { version: 1, categoryId: newId(), undo: { status: 'draft' } })).toBe(false)
      expect(is(restoreItemSchema, { version: 1, categoryId: newId() })).toBe(true)
    })
  })
})

describe('listing and ordering', () => {
  it('lists in the customer menu\'s order: main category, subcategory, item; the same page by page', async () => {
    const add = (categoryId: string, name: string) => createItem(db, actor, { categoryId, name, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 300, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
    const category = async (name: string, parentId: string | null) => (await createCategory(db, actor, { name, description: '', parentId, availabilityRuleIds: [] })).id
    // Drinks (Hot drinks, Cold drinks), Food (Bakery, Meals), Extras: each main's subcategories start at 1.
    const cold = await category('Cold drinks', drinks)
    const food = await category('Food', null)
    const bakery = await category('Bakery', food)
    const meals = await category('Meals', food)
    const extras = await category('Extras', null)
    for (const [categoryId, name] of [[extras, 'Honey'], [meals, 'Curry'], [bakery, 'Muffin'], [cold, 'Soda'], [bakery, 'Bagel'], [hot, 'Latte']] as const) {
      const item = await add(categoryId, name)
      await publishItem(db, actor, item.id, { version: item.version })
    }
    const expected = ['Latte', 'Soda', 'Muffin', 'Bagel', 'Curry', 'Honey']
    const names = async (page: number, pageSize: number) => (await listItems(db, TEST_TENANT, { page, pageSize })).items.map(item => item.name)
    expect(await names(1, 20)).toEqual(expected)
    expect([...await names(1, 2), ...await names(2, 2), ...await names(3, 2)]).toEqual(expected)

    // The same as the customers' menu, section by section.
    const { categories, items } = await loadCatalog(db, TEST_TENANT)
    const mains = categories.filter(c => !c.parentId)
    const sections = mains.flatMap(main => [main, ...categories.filter(c => c.parentId === main.id)])
    expect(sections.flatMap(section => items.filter(item => item.categoryId === section.id).map(item => item.name))).toEqual(expected)
  })

  it('keeps pages stable between items with the same position and name', async () => {
    const made = [await croissant(), await croissant(), await croissant(), await croissant()]
    await db.update(menuItems).set({ sortOrder: 1 })
    const pages = [1, 2, 3, 4].map(page => listItems(db, TEST_TENANT, { page, pageSize: 1 }))
    expect((await Promise.all(pages)).flatMap(p => p.items.map(item => item.id))).toEqual(made.map(item => item.id).sort())
  })

  // D1 refuses a LIKE pattern over 50 bytes, so a search is matched with instr(), not like (D183).
  describe('search', () => {
    const LONG_ASCII = 'Hazelnut oat milk cold brew with extra vanilla bean'.slice(0, 49)
    const KHMER_17 = 'ក'.repeat(17)
    const MAX = 'm'.repeat(ITEM_NAME_MAX)
    const SLASH = String.fromCharCode(92)
    const SYMBOLS = `100% _real_ ${SLASH} deal`
    const names = async (search: string, extra: Record<string, unknown> = {}) =>
      (await listItems(db, TEST_TENANT, { page: 1, pageSize: 20, status: 'all', search, ...extra })).items.map(i => i.name).sort()

    beforeEach(async () => {
      for (const name of ['Latte', LONG_ASCII, KHMER_17, 'កាហ្វេ Latte', SYMBOLS, 'Plain', MAX]) await latte({ name })
    })

    it('finds short searches, ignoring ASCII case, with Khmer and mixed text', async () => {
      expect(await names('LATTE')).toEqual(['Latte', 'កាហ្វេ Latte'].sort())
      expect(await names('កាហ្វេ')).toEqual(['កាហ្វេ Latte'])
      expect(await names('កាហ្វេ lat')).toEqual(['កាហ្វេ Latte'])
    })

    it('finds searches that would pass 50 bytes as a pattern: 49 ASCII letters, 17 Khmer letters, the contract maximum', async () => {
      expect(await names(LONG_ASCII)).toEqual([LONG_ASCII])
      expect(await names(LONG_ASCII.toUpperCase())).toEqual([LONG_ASCII])
      expect(await names(KHMER_17)).toEqual([KHMER_17])
      expect(await names('ក'.repeat(100))).toEqual([])
      expect(await names(MAX)).toEqual([MAX])
      expect(await names('m'.repeat(100))).toEqual([])
      expect(await names(`${MAX}x`)).toEqual([])
    })

    it('treats %, _ and backslash as plain characters', async () => {
      expect(await names('%')).toEqual([SYMBOLS])
      expect(await names('_')).toEqual([SYMBOLS])
      expect(await names(SLASH)).toEqual([SYMBOLS])
      expect(await names(`% _real_ ${SLASH} d`)).toEqual([SYMBOLS])
      expect(await names('_ea_')).toEqual([]) // "_" isn't one-character wildcards over "Latte" or "real"
      expect(await names('%'.repeat(25))).toEqual([])
      expect(await names(SLASH.repeat(60))).toEqual([])
    })

    it('counts, pages and isolates by cafe the same way', async () => {
      const other = await ensureTenant(db, 'tenant-2')
      const theirs: Actor = { ...actor, tenantId: other }
      const top = await createCategory(db, theirs, { name: 'Drinks', description: '', parentId: null, availabilityRuleIds: [] })
      const sub = await createCategory(db, theirs, { name: 'Hot', description: '', parentId: top.id, availabilityRuleIds: [] })
      await createItem(db, theirs, { categoryId: sub.id, name: LONG_ASCII, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 100, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })

      for (const search of ['latte', LONG_ASCII, KHMER_17, '%', MAX]) {
        const listed = await listItems(db, TEST_TENANT, { page: 1, pageSize: 20, status: 'all', search })
        const counted = await countItems(db, TEST_TENANT, { search })
        expect(listed.total).toBe(listed.items.length)
        expect(Object.values(counted).reduce((sum, c) => sum + c.items, 0)).toBe(listed.total)
      }
      expect(await names(LONG_ASCII)).toEqual([LONG_ASCII])
      expect((await listItems(db, other, { page: 1, pageSize: 20, status: 'all', search: LONG_ASCII })).items).toHaveLength(1)
      expect(await listItems(db, TEST_TENANT, { page: 2, pageSize: 1, status: 'all', search: 'latte' })).toMatchObject({ items: [{}], total: 2 })
    })
  })

  it('lists drafts and active items with their price range; archived ones on request', async () => {
    const item = await latte()
    const plain = await croissant()
    await archiveItem(db, actor, plain.id, { version: 1 })
    const page = await listItems(db, TEST_TENANT, { page: 1, pageSize: 20 })
    expect(page.items).toEqual([expect.objectContaining({ id: item.id, categoryName: 'Hot drinks', priceMinMinor: 300, priceMaxMinor: 450, status: 'draft' })])
    expect((await listItems(db, TEST_TENANT, { page: 1, pageSize: 20, status: 'archived' })).items.map(i => i.name)).toEqual(['Croissant'])
    expect((await listItems(db, TEST_TENANT, { page: 1, pageSize: 20, status: 'all', search: 'LAT' })).items.map(i => i.name)).toEqual(['Latte'])
  })

  it('reorders a category\'s items; the list must be exactly them', async () => {
    const a = await latte()
    const b = await croissant()
    await reorderItems(db, actor, { categoryId: hot, items: [b, a].map(x => ({ id: x.id, version: x.version })) })
    expect((await listItems(db, TEST_TENANT, { page: 1, pageSize: 20, categoryId: hot })).items.map(i => i.name)).toEqual(['Croissant', 'Latte'])
    await expectApiError(() => reorderItems(db, actor, { categoryId: hot, items: [{ id: a.id, version: a.version }] }), 409, 'VERSION_CONFLICT')
  })

  it('filtering by a main category lists the items of its sub-categories, not other categories\'', async () => {
    await latte()
    const food = (await createCategory(db, actor, { name: 'Food', description: '', parentId: null, availabilityRuleIds: [] })).id
    const bakery = (await createCategory(db, actor, { name: 'Bakery', description: '', parentId: food, availabilityRuleIds: [] })).id
    await createItem(db, actor, { categoryId: bakery, name: 'Croissant', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 250, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
    const names = async (categoryId: string) => (await listItems(db, TEST_TENANT, { page: 1, pageSize: 20, categoryId })).items.map(i => i.name)
    expect(await names(drinks)).toEqual(['Latte'])
    expect(await names(hot)).toEqual(['Latte'])
    expect(await names(food)).toEqual(['Croissant'])
    expect((await countItems(db, TEST_TENANT, { categoryId: drinks })).draft.items).toBe(1)
  })

  it('lists only the items without a photo, with the other filters (D160)', async () => {
    const pictured = await latte({ imageId: await upload() })
    await croissant()
    const names = async (query: Partial<Parameters<typeof listItems>[2]>) => (await listItems(db, TEST_TENANT, { page: 1, pageSize: 20, ...query })).items.map(i => i.name)
    expect(await names({ photo: 'missing' })).toEqual(['Croissant'])
    expect(await names({ photo: 'missing', search: 'lat' })).toEqual([])
    await updateItem(db, actor, pictured.id, { version: pictured.version, imageId: null })
    expect(await names({ photo: 'missing' })).toEqual(['Latte', 'Croissant'])
    expect((await listItems(db, TEST_TENANT, { page: 1, pageSize: 1, photo: 'missing' })).total).toBe(2)
  })

  it('counts the items of each status and those without a photo, with the list\'s filters, in one read (plan step 4)', async () => {
    const pictured = await latte({ imageId: await upload() })
    const plain = await croissant()
    await publishItem(db, actor, pictured.id, { version: pictured.version })
    expect(await countItems(db, TEST_TENANT, {})).toEqual({
      draft: { items: 1, withoutPhoto: 1 },
      active: { items: 1, withoutPhoto: 0 },
      archived: { items: 0, withoutPhoto: 0 },
    })
    await archiveItem(db, actor, plain.id, { version: plain.version })
    expect(await countItems(db, TEST_TENANT, {})).toMatchObject({ draft: { items: 0 }, archived: { items: 1, withoutPhoto: 1 } })
    expect(await countItems(db, TEST_TENANT, { search: 'LAT' })).toMatchObject({ active: { items: 1 }, archived: { items: 0 } })
    expect(await countItems(db, TEST_TENANT, { categoryId: drinks })).toMatchObject({ active: { items: 1 }, archived: { items: 1 } })
    expect(await countItems(db, TEST_TENANT, { categoryId: newId() })).toMatchObject({ active: { items: 0 }, archived: { items: 0 } })
  })

  it('counts the items that use an option set', async () => {
    await latte()
    expect((await getOptionSet(db, TEST_TENANT, size.id)).itemCount).toBe(1)
  })
})

describe('the category side of "items only in leaves"', () => {
  it('won\'t add a sub-category to a category with items, also when an item arrives meanwhile', async () => {
    const food = await topLevelWithToast()
    await expectApiError(() => createCategory(db, actor, { name: 'Sandwiches', description: '', parentId: food.id, availabilityRuleIds: [] }), 422, 'CATEGORY_HAS_ITEMS')
    const iced = await createCategory(db, actor, { name: 'Iced', description: '', parentId: null, availabilityRuleIds: [] })
    const racing = interleaved(db, () => createItem(db, actor, { categoryId: iced.id, name: 'Frappe', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 400, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] }))
    await expectApiError(() => createCategory(racing, actor, { name: 'Frozen', description: '', parentId: iced.id, availabilityRuleIds: [] }), 422, 'CATEGORY_HAS_ITEMS')
  })

  it('won\'t move a category under one that gets an item meanwhile', async () => {
    const iced = await createCategory(db, actor, { name: 'Iced', description: '', parentId: null, availabilityRuleIds: [] })
    const frozen = await createCategory(db, actor, { name: 'Frozen', description: '', parentId: null, availabilityRuleIds: [] })
    const racing = interleaved(db, () => createItem(db, actor, { categoryId: iced.id, name: 'Frappe', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 400, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] }))
    await expectApiError(() => updateCategory(racing, actor, frozen.id, { version: frozen.version, parentId: iced.id }), 422, 'CATEGORY_HAS_ITEMS')
  })

  it('archived items don\'t hold a category', async () => {
    const food = await topLevelWithToast()
    await archiveItem(db, actor, food.item.id, { version: 1 })
    await expect(createCategory(db, actor, { name: 'Sandwiches', description: '', parentId: food.id, availabilityRuleIds: [] })).resolves.toMatchObject({ parentId: food.id })
  })
})

describe('deleting permanently (D200)', () => {
  const exists = async (id: string) => (await db.select({ id: menuItems.id }).from(menuItems).where(eq(menuItems.id, id))).length === 1
  const archived = async () => {
    const item = await latte()
    return archiveItem(db, actor, item.id, { version: item.version })
  }
  /** A draft promotion naming `itemId`, which must be published to be chosen. */
  async function promote(itemId: string) {
    return createPromotion(db, actor, { name: 'Coffee week', description: '', discount: { kind: 'percent', percent: 20 }, scope: 'selected', itemIds: [itemId], categoryIds: [], branchIds: [], startsOn: '2026-10-25', endsOn: '2026-10-30', posterId: null, publish: false }, crypto.randomUUID(), new Date('2026-10-24T03:00:00Z'))
  }

  it('deletes a draft with its versions and links, releases its image and keeps its name in the audit', async () => {
    const image = await upload()
    const item = await latte({ imageId: image })
    await deleteItem(db, actor, item.id, { version: item.version })
    expect(await exists(item.id)).toBe(false)
    expect(await db.select().from(menuItemVariations).where(eq(menuItemVariations.itemId, item.id))).toEqual([])
    expect(await assetState(image)).toBe('temporary')
    const [audit] = await db.select().from(auditEvents).where(eq(auditEvents.action, 'menu.item.delete'))
    expect(audit).toMatchObject({ targetId: item.id, actorId: 'admin-1', metadata: { name: 'Latte', status: 'draft' } })
    await expectApiError(() => getItem(db, TEST_TENANT, item.id), 404, 'NOT_FOUND')
  })

  it('deletes an archived item', async () => {
    const item = await archived()
    await deleteItem(db, actor, item.id, { version: item.version })
    expect(await exists(item.id)).toBe(false)
  })

  it('refuses a published item: it is archived first', async () => {
    const draft = await latte()
    const item = await publishItem(db, actor, draft.id, { version: draft.version })
    await expectApiError(() => deleteItem(db, actor, item.id, { version: item.version }), 409, 'INVALID_STATE')
    expect(await exists(item.id)).toBe(true)
  })

  it('refuses an item that was ordered: it stays archived', async () => {
    const item = await archived()
    await insertSoldLine(db, { itemId: item.id })
    await expectApiError(() => deleteItem(db, actor, item.id, { version: item.version }), 409, 'ITEM_HAS_HISTORY')
    expect(await exists(item.id)).toBe(true)
  })

  it('refuses an item a promotion names, even a draft promotion', async () => {
    const draft = await latte()
    const item = await publishItem(db, actor, draft.id, { version: draft.version })
    await promote(item.id)
    const gone = await archiveItem(db, actor, item.id, { version: item.version })
    await expectApiError(() => deleteItem(db, actor, item.id, { version: gone.version }), 409, 'ITEM_HAS_HISTORY')
    expect(await db.select().from(menuPromotionItems).where(eq(menuPromotionItems.itemId, item.id))).toHaveLength(1)
  })

  it('refuses a stale version and an unknown item', async () => {
    const item = await archived()
    await expectApiError(() => deleteItem(db, actor, item.id, { version: item.version - 1 }), 409, 'VERSION_CONFLICT')
    await expectApiError(() => deleteItem(db, actor, newId(), { version: 1 }), 404, 'NOT_FOUND')
    expect(await exists(item.id)).toBe(true)
  })

  it('refuses when an order sells it meanwhile (the guard in the batch)', async () => {
    const item = await latte()
    const racing = interleaved(db, () => insertSoldLine(db, { itemId: item.id }))
    await expectApiError(() => deleteItem(racing, actor, item.id, { version: item.version }), 409, 'ITEM_HAS_HISTORY')
    expect(await exists(item.id)).toBe(true)
    expect(await db.select().from(auditEvents).where(eq(auditEvents.action, 'menu.item.delete'))).toEqual([])
  })

  it('refuses when a promotion names it meanwhile (the guard in the batch)', async () => {
    const other = await croissant()
    const promotion = await promote((await publishItem(db, actor, other.id, { version: other.version })).id)
    const item = await latte()
    const racing = interleaved(db, () => db.insert(menuPromotionItems).values({ tenantId: TEST_TENANT, promotionId: promotion.id, itemId: item.id }))
    await expectApiError(() => deleteItem(racing, actor, item.id, { version: item.version }), 409, 'ITEM_HAS_HISTORY')
    expect(await exists(item.id)).toBe(true)
  })

  it('refuses when someone publishes it meanwhile', async () => {
    const item = await latte()
    const racing = interleaved(db, () => publishItem(db, actor, item.id, { version: item.version }))
    await expectApiError(() => deleteItem(racing, actor, item.id, { version: item.version }), 409, 'VERSION_CONFLICT')
    expect(await exists(item.id)).toBe(true)
  })

  it('never deletes a published item, even at its version (the statement\'s own status guard)', async () => {
    const draft = await latte()
    const item = await publishItem(db, actor, draft.id, { version: draft.version })
    await db.batch([deleteItemStatement(db, TEST_TENANT, item.id, item.version)])
    expect(await exists(item.id)).toBe(true)
  })

  it('says in the list what keeps each item', async () => {
    const free = await latte()
    const sold = await croissant()
    await insertSoldLine(db, { itemId: sold.id })
    const page = await listItems(db, TEST_TENANT, { page: 1, pageSize: 20, status: 'all' } as never)
    expect(Object.fromEntries(page.items.map(i => [i.id, i.deleteBlocker]))).toEqual({ [free.id]: null, [sold.id]: 'ordered' })
  })
})
