import { desc, eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { apiContract } from '#shared/contracts/api'
import { MAX_MENU_DESIGNS } from '#shared/contracts/menu-designs'
import { auditEvents, branches } from '#server/db/tables'
import type { Actor } from '#server/features/identity'
import { archiveItem, createCategory, createItem, deleteItem, publishItem, unpublishItem } from '#server/features/menu'
import { copyDesign, createDesign, deleteDesign, getDesign, listDesigns, renameDesign, saveDesign } from '#server/features/menu-designs'
import { menuDesigns } from '#server/features/menu-designs/menu-designs.schema'
import { expectOutput } from '#server/tests/support/contract'
import { createAdmin, createTestDb, insertBranch, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleavedBatch } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { designOf, menuThing, textThing } from './designs.fixture'

// Menu Studio's designs (D345) against the migrations, in two cafes.

const OTHER = 'tenant-2'
const admin: Actor = { userId: '', tenantId: TEST_TENANT, role: 'owner' }
const theirs: Actor = { userId: '', tenantId: OTHER, role: 'owner' }

interface Cafe { branchId: string, categoryId: string, itemId: string }
let db: Db
let ours: Cafe
let their: Cafe

async function cafeOf(actor: Actor): Promise<Cafe> {
  const branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh', tenantId: actor.tenantId })
  const category = await createCategory(db, actor, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })
  return { branchId, categoryId: category.id, itemId: (await publishedItem(actor, category.id, 'Latte')).id }
}

async function publishedItem(actor: Actor, categoryId: string, name: string) {
  const draft = await createItem(db, actor, { categoryId, name, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 350, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  return publishItem(db, actor, draft.id, { version: draft.version })
}

const ourMenu = () => menuThing({ categoryId: ours.categoryId, itemIds: [ours.itemId] })
const create = (name = 'Table menu', change: { design?: ReturnType<typeof designOf>, branchId?: string, copyOf?: string } = {}, key = newId(), actor = admin) =>
  createDesign(db, actor, { name, branchId: (actor === admin ? ours : their).branchId, design: designOf([textThing()]), ...change }, key)
const lastAudit = async () => (await db.select({ action: auditEvents.action, targetId: auditEvents.targetId, tenantId: auditEvents.tenantId, metadata: auditEvents.metadata }).from(auditEvents).orderBy(desc(sql`rowid`)).limit(1))[0]

beforeEach(async () => {
  db = await createTestDb()
  admin.userId = (await createAdmin(db)).userId
  theirs.userId = (await createAdmin(db, undefined, OTHER)).userId
  ours = await cafeOf(admin)
  their = await cafeOf(theirs)
})

describe('creating', () => {
  it('keeps the design as sent, and the list leaves it out', async () => {
    const design = designOf([textThing(), ourMenu()], { size: 'a5', palette: 'green', template: 'board' })
    const made = await create('Table menu', { design })
    expect(made).toMatchObject({ name: 'Table menu', branchId: ours.branchId, branchName: 'Riverside', size: 'a5', palette: 'green', template: 'board', version: 1, design })
    expectOutput(apiContract.admin.menuDesigns.get, made)
    const list = await listDesigns(db, TEST_TENANT)
    expect(list).toHaveLength(1)
    expect(list[0]).not.toHaveProperty('design')
    expectOutput(apiContract.admin.menuDesigns.list, list)
    expect(await lastAudit()).toMatchObject({ action: 'menu_design.create', targetId: made.id, tenantId: TEST_TENANT, metadata: { name: 'Table menu', things: 2 } })
  })

  it('one key makes one design, and another request with it is refused', async () => {
    const key = newId()
    const [first, again] = [await create('Menu', {}, key), await create('Menu', {}, key)]
    expect(again.id).toBe(first.id)
    await expectApiError(() => create('Other', {}, key), 422, 'IDEMPOTENCY_MISMATCH')
    expect(await listDesigns(db, TEST_TENANT)).toHaveLength(1)
  })

  it('refuses another cafe\'s branch, an unknown one and an archived one', async () => {
    await expectApiError(() => create('Menu', { branchId: their.branchId }), 422, 'DESIGN_TARGET_NOT_AVAILABLE', ['branchId'])
    await expectApiError(() => create('Menu', { branchId: newId() }), 422, 'DESIGN_TARGET_NOT_AVAILABLE', ['branchId'])
    await db.update(branches).set({ status: 'archived' }).where(eq(branches.id, ours.branchId))
    await expectApiError(() => create(), 422, 'DESIGN_TARGET_NOT_AVAILABLE', ['branchId'])
  })

  it('refuses another cafe\'s items and categories, wherever the design names them', async () => {
    const refused = (thing: Parameters<typeof designOf>[0], field: string) =>
      expectApiError(() => create('Menu', { design: designOf(thing) }), 422, 'DESIGN_TARGET_NOT_AVAILABLE', [`design.things.0.${field}`])
    await refused([menuThing({ categoryId: their.categoryId, itemIds: [] })], 'categoryId')
    await refused([menuThing({ categoryId: ours.categoryId, itemIds: [ours.itemId, their.itemId] })], 'itemIds.1')
    await refused([menuThing({ categoryId: ours.categoryId, itemIds: [], bestItemIds: [their.itemId] })], 'bestItemIds.0')
    await refused([{ id: 'p1', type: 'photo', itemId: their.itemId, radius: 50, x: 0, y: 0, w: 10, turn: 0, opacity: 1, locked: false }], 'itemId')
    // An item id where a category belongs is no category of ours either.
    await refused([menuThing({ categoryId: ours.itemId, itemIds: [] })], 'categoryId')
    expect(await listDesigns(db, TEST_TENANT)).toEqual([])
  })

  it('checks a long menu within D1\'s limits', async () => {
    const itemIds = Array.from({ length: 150 }, () => ours.itemId)
    await expect(create('Menu', { design: designOf([menuThing({ categoryId: ours.categoryId, itemIds: [...itemIds.slice(1), ours.itemId] })]) })).resolves.toBeTruthy()
    await expectApiError(() => create('Menu', { design: designOf([menuThing({ categoryId: ours.categoryId, itemIds: Array.from({ length: 150 }, () => newId()) })]) }), 422, 'DESIGN_TARGET_NOT_AVAILABLE')
  })
})

describe('the limit', () => {
  async function fill(count: number, tenantId = TEST_TENANT, branchId = ours.branchId) {
    for (let i = 0; i < count; i++) await db.insert(menuDesigns).values({ tenantId, branchId, name: `Design ${i}`, design: designOf() })
  }

  it('takes the 50th and refuses the 51st, for a new one and a copy; the other cafe isn\'t counted', async () => {
    await fill(MAX_MENU_DESIGNS, OTHER, their.branchId)
    await fill(MAX_MENU_DESIGNS - 1)
    const last = await create('The 50th')
    await expectApiError(() => create('The 51st'), 409, 'DESIGN_LIMIT')
    await expectApiError(() => copyDesign(db, admin, last.id, { name: 'Copy', version: 1 }, newId()), 409, 'DESIGN_LIMIT')
    expect(await listDesigns(db, TEST_TENANT)).toHaveLength(MAX_MENU_DESIGNS)
  })

  it('of two creates at the 50th place, one is made', async () => {
    await fill(MAX_MENU_DESIGNS - 1)
    let other: Promise<unknown> | undefined
    // The other create commits between this one's checks and its write.
    const racing = interleavedBatch(db, text => text.startsWith('insert into "menu_designs"'), () => other = create('First'))
    await expectApiError(() => createDesign(racing, admin, { name: 'Second', branchId: ours.branchId, design: designOf() }, newId()), 409, 'DESIGN_LIMIT')
    await other
    const names = (await listDesigns(db, TEST_TENANT)).map(design => design.name)
    expect(names).toHaveLength(MAX_MENU_DESIGNS)
    expect(names).toContain('First')
    expect(names).not.toContain('Second')
  })
})

describe('changing', () => {
  it('saves the next version; a stale save, rename, copy or delete changes nothing', async () => {
    const made = await create()
    const design = designOf([textThing({ text: 'New words' })], { size: 'story' })
    const saved = await saveDesign(db, admin, made.id, { branchId: ours.branchId, design, version: 1 })
    expect(saved).toMatchObject({ version: 2, size: 'story' })
    expectOutput(apiContract.admin.menuDesigns.save, saved)
    expect(await lastAudit()).toMatchObject({ action: 'menu_design.save', targetId: made.id })

    await expectApiError(() => saveDesign(db, admin, made.id, { branchId: ours.branchId, design: designOf(), version: 1 }), 409, 'VERSION_CONFLICT')
    await expectApiError(() => renameDesign(db, admin, made.id, { name: 'Late', version: 1 }), 409, 'VERSION_CONFLICT')
    await expectApiError(() => copyDesign(db, admin, made.id, { name: 'Late', version: 1 }, newId()), 409, 'VERSION_CONFLICT')
    await expectApiError(() => deleteDesign(db, admin, made.id, { version: 1 }), 409, 'VERSION_CONFLICT')
    expect(await getDesign(db, TEST_TENANT, made.id)).toMatchObject({ name: 'Table menu', version: 2, design })
    expect(await listDesigns(db, TEST_TENANT)).toHaveLength(1)
  })

  it.each(['save', 'rename', 'delete'] as const)('a %s that loses a race inside its write is refused', async (action) => {
    const made = await create()
    const racing = interleavedBatch(db, text => /^(?:update|delete from) "menu_designs"/.test(text), () => renameDesign(db, admin, made.id, { name: 'Theirs', version: 1 }))
    const run = {
      save: () => saveDesign(racing, admin, made.id, { branchId: ours.branchId, design: designOf(), version: 1 }),
      rename: () => renameDesign(racing, admin, made.id, { name: 'Mine', version: 1 }),
      delete: () => deleteDesign(racing, admin, made.id, { version: 1 }),
    }[action]
    await expectApiError(run, 409, 'VERSION_CONFLICT')
    expect(await getDesign(db, TEST_TENANT, made.id)).toMatchObject({ name: 'Theirs', version: 2, design: { things: [{ text: 'Hello' }] } })
    expect(await lastAudit()).toMatchObject({ action: 'menu_design.rename', metadata: { name: 'Theirs' } })
  })

  it('renames, copies once per key, and deletes', async () => {
    const made = await create('Menu', { design: designOf([ourMenu()]) })
    expect(await renameDesign(db, admin, made.id, { name: 'Summer menu', version: 1 })).toMatchObject({ name: 'Summer menu', version: 2 })
    const key = newId()
    const copy = await copyDesign(db, admin, made.id, { name: 'Summer menu copy', version: 2 }, key)
    expect((await copyDesign(db, admin, made.id, { name: 'Summer menu copy', version: 2 }, key)).id).toBe(copy.id)
    expect(await getDesign(db, TEST_TENANT, copy.id)).toMatchObject({ name: 'Summer menu copy', version: 1, branchId: ours.branchId, design: made.design })
    await deleteDesign(db, admin, made.id, { version: 2 })
    expect((await listDesigns(db, TEST_TENANT)).map(design => design.id)).toEqual([copy.id])
    await expectApiError(() => getDesign(db, TEST_TENANT, made.id), 404, 'NOT_FOUND')
  })

  it('refuses another cafe\'s items on a save too', async () => {
    const made = await create()
    await expectApiError(() => saveDesign(db, admin, made.id, { branchId: ours.branchId, design: designOf([menuThing({ categoryId: ours.categoryId, itemIds: [their.itemId] })]), version: 1 }), 422, 'DESIGN_TARGET_NOT_AVAILABLE')
    await expectApiError(() => saveDesign(db, admin, made.id, { branchId: their.branchId, design: designOf(), version: 1 }), 422, 'DESIGN_TARGET_NOT_AVAILABLE', ['branchId'])
  })

  it('still saves a design whose item was deleted or hidden, or whose branch was archived, since', async () => {
    const gone = await publishedItem(admin, ours.categoryId, 'Seasonal')
    const hidden = await publishedItem(admin, ours.categoryId, 'Hidden')
    const design = designOf([menuThing({ categoryId: ours.categoryId, itemIds: [gone.id, hidden.id, ours.itemId] })])
    const made = await create('Menu', { design })
    const draft = await unpublishItem(db, admin, gone.id, { version: gone.version })
    await deleteItem(db, admin, gone.id, { version: draft.version })
    await archiveItem(db, admin, hidden.id, { version: hidden.version })
    await db.update(branches).set({ status: 'archived' }).where(eq(branches.id, ours.branchId))
    expect(await saveDesign(db, admin, made.id, { branchId: ours.branchId, design, version: 1 })).toMatchObject({ version: 2 })

    await db.update(branches).set({ status: 'active' }).where(eq(branches.id, ours.branchId))
    // A new design can't name what never was in it, unless it's that design's copy.
    await expectApiError(() => create('New', { design }), 422, 'DESIGN_TARGET_NOT_AVAILABLE')
    await expect(create('My copy', { design, copyOf: made.id })).resolves.toMatchObject({ design })
  })
})

describe('two cafes', () => {
  it('neither reads, changes, copies nor deletes the other\'s design', async () => {
    const made = await create('Theirs', {}, newId(), theirs)
    expect(await listDesigns(db, TEST_TENANT)).toEqual([])
    const body = { branchId: ours.branchId, design: designOf(), version: 1 }
    for (const call of [
      () => getDesign(db, TEST_TENANT, made.id),
      () => saveDesign(db, admin, made.id, body),
      () => renameDesign(db, admin, made.id, { name: 'Mine', version: 1 }),
      () => copyDesign(db, admin, made.id, { name: 'Mine', version: 1 }, newId()),
      () => deleteDesign(db, admin, made.id, { version: 1 }),
    ]) await expectApiError(call, 404, 'NOT_FOUND')
    expect(await getDesign(db, OTHER, made.id)).toEqual(made)
  })

  it('the other cafe\'s design doesn\'t open the door for its items through `copyOf`', async () => {
    const design = designOf([menuThing({ categoryId: their.categoryId, itemIds: [their.itemId] })])
    const made = await create('Theirs', { design }, newId(), theirs)
    await expectApiError(() => create('Mine', { design, copyOf: made.id }), 422, 'DESIGN_TARGET_NOT_AVAILABLE')
  })

  it('the database refuses a design at the other cafe\'s branch', async () => {
    await expect(db.insert(menuDesigns).values({ tenantId: TEST_TENANT, branchId: their.branchId, name: 'Mixed', design: designOf() })).rejects.toThrow()
  })
})
