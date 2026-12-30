import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CreatePromotionInput } from '#shared/contracts/menu-promotions'
import { PROMOTION_TARGETS_MAX } from '#shared/contracts/menu-promotions'
import type { MenuItem } from '#shared/contracts/menu-items'
import { updateBranchSettings } from '#server/features/branches'
import type { Actor } from '#server/features/identity'
import { getAsset, uploadImage } from '#server/features/media/media.service'
import type { ObjectStore } from '#server/features/media/media.service'
import { getPublicMenu } from '#server/features/menu/catalog.service'
import { archiveCategory, createCategory } from '#server/features/menu/categories.service'
import { archiveItem, createItem, publishItem } from '#server/features/menu/items.service'
import { menuItems, menuPromotions } from '#server/features/menu/menu.schema'
import { sellableGuards } from '#server/features/menu/promotions.repository'
import { createPromotion, deletePromotion, endPromotion, getPromotion, listPromotions, publishPromotion, updatePromotion } from '#server/features/menu/promotions.service'
import { countMenuData, deleteAllMenuStatements } from '#server/features/menu/reset.repository'
import { orders } from '#server/features/orders/orders.schema'
import { getOrder, placeOrder } from '#server/features/orders/orders.service'
import { getCheckoutQuote } from '#server/features/orders/quote.service'
import { promotionResults } from '#server/features/orders/reports.service'
import { apiContract } from '#shared/contracts/api'
import { expectOutput } from '#server/tests/support/contract'
import { createTestDb, createUser, ensureTenant, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved, interleavedRead } from '#server/tests/support/interleave'
import type { Db, Statement } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

// Promotions (M1, D163) against the real menu, branches, media and orders services and the
// migrations: phases, prices on the menu, the quote and the order, the guards, and isolation.

const OTHER = 'tenant-2'
const admin: Actor = { userId: 'admin-1', tenantId: TEST_TENANT, role: 'owner' }
const theirs: Actor = { userId: 'their-owner', tenantId: OTHER, role: 'owner' }
const store: ObjectStore = { put: async () => undefined, del: async () => undefined }
const PNG = new Uint8Array([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, ...Array.from({ length: 32 }, (_, i) => i)])

/** Thursday 2026-10-15, noon in Phnom Penh (UTC+7). */
const at = (date: string, hhmm = '12:00') => new Date(`${date}T${hhmm}:00+07:00`)
const NOW = at('2026-10-15')

let db: Db
let riverside: string
let kiosk: string
let coffee: string
let bakery: string
let latte: MenuItem
let bread: MenuItem

async function published(categoryId: string, name: string, priceMinor: number, actor = admin): Promise<MenuItem> {
  const draft = await createItem(db, actor, { categoryId, name, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  return publishItem(db, actor, draft.id, { version: draft.version })
}

const input = (over: Partial<CreatePromotionInput> = {}): CreatePromotionInput => ({
  name: 'Coffee week',
  description: '',
  discount: { kind: 'percent', percent: 20 },
  scope: 'selected',
  itemIds: [],
  categoryIds: [coffee],
  branchIds: [],
  startsOn: '2026-10-15',
  endsOn: '2026-10-21',
  posterId: null,
  publish: true,
  ...over,
})

/** The menu's price of `item` at `branchId` (or Riverside) at `now`. */
async function priceOf(item: MenuItem, now = NOW, branchId = riverside) {
  const menu = await getPublicMenu(db, TEST_TENANT, { branchId }, now)
  const found = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)]).find(i => i.id === item.id)!
  return { priceMinor: found.variations[0]!.priceMinor, regularPriceMinor: found.variations[0]!.regularPriceMinor, label: found.promotion?.label ?? null }
}

/** Holds every racer at `db.batch` until all have arrived, then lets them commit (one by one: SQLite). */
function racing(count: number): Db {
  let arrived = 0
  let open!: () => void
  const all = new Promise<void>((resolve) => {
    open = resolve
  })
  const racer = Object.create(db) as Db
  racer.batch = (async (statements: Parameters<Db['batch']>[0]) => {
    if (++arrived === count) open()
    await all
    return db.batch(statements)
  }) as unknown as Db['batch']
  return racer
}

beforeEach(async () => {
  db = await createTestDb()
  await setPlan(db, 'business')
  await setPlan(db, 'business', { tenantId: OTHER })
  riverside = newId()
  kiosk = newId()
  await insertBranch(db, { id: riverside, name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
  await insertBranch(db, { id: kiosk, name: 'Kiosk', timezone: 'Asia/Phnom_Penh' })
  coffee = (await createCategory(db, admin, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })).id
  bakery = (await createCategory(db, admin, { name: 'Bakery', description: '', parentId: null, availabilityRuleIds: [] })).id
  latte = await published(coffee, 'Latte', 350)
  bread = await published(bakery, 'Banana Bread', 250)
})

describe('promotions', () => {
  it('a published promotion lowers the price on the menu at once; a draft doesn\'t', async () => {
    const draft = await createPromotion(db, admin, input({ publish: false }), crypto.randomUUID(), NOW)
    expect(draft).toMatchObject({ status: 'draft', phase: 'draft', label: '20% off', categories: [{ id: coffee, name: 'Coffee', status: 'active' }], branches: [] })
    expect(await priceOf(latte)).toEqual({ priceMinor: 350, regularPriceMinor: null, label: null })

    const live = await publishPromotion(db, admin, draft.id, { version: draft.version }, NOW)
    expect(live).toMatchObject({ status: 'published', phase: 'live', version: 2 })
    expectOutput(apiContract.admin.promotions.create, draft)
    expectOutput(apiContract.admin.promotions.publish, live)
    expect(await priceOf(latte)).toEqual({ priceMinor: 280, regularPriceMinor: 350, label: '20% off' })
    // Not in the promotion.
    expect(await priceOf(bread)).toEqual({ priceMinor: 250, regularPriceMinor: null, label: null })
    const menu = await getPublicMenu(db, TEST_TENANT, { branchId: riverside }, NOW)
    expect(menu.promotions).toEqual([{ id: live.id, name: 'Coffee week', description: '', label: '20% off', endsOn: '2026-10-21', posterUrl: null, posterSmallUrl: null, itemIds: [latte.id] }])
  })

  it('runs from its first day to its last, on each branch\'s calendar', async () => {
    const promotion = await createPromotion(db, admin, input({ startsOn: '2026-10-16', endsOn: '2026-10-17' }), crypto.randomUUID(), NOW)
    expect(promotion.phase).toBe('scheduled')
    expect((await priceOf(latte, at('2026-10-15', '23:59'))).label).toBeNull()
    expect((await priceOf(latte, at('2026-10-16', '00:00'))).label).toBe('20% off')
    expect((await priceOf(latte, at('2026-10-17', '23:59'))).label).toBe('20% off')
    expect((await priceOf(latte, at('2026-10-18', '00:00'))).label).toBeNull()
    expect((await getPromotion(db, TEST_TENANT, promotion.id, at('2026-10-18'))).phase).toBe('ended')
  })

  it('runs at the chosen branches only', async () => {
    await createPromotion(db, admin, input({ branchIds: [kiosk] }), crypto.randomUUID(), NOW)
    expect((await priceOf(latte, NOW, riverside)).label).toBeNull()
    expect((await priceOf(latte, NOW, kiosk)).label).toBe('20% off')
  })

  it('never adds two promotions: the bigger discount wins', async () => {
    await createPromotion(db, admin, input({ name: 'Small', discount: { kind: 'percent', percent: 10 } }), crypto.randomUUID(), NOW)
    await createPromotion(db, admin, input({ name: 'Whole menu', scope: 'menu', categoryIds: [], discount: { kind: 'amount', amountMinor: 100 } }), crypto.randomUUID(), NOW)
    expect(await priceOf(latte)).toEqual({ priceMinor: 250, regularPriceMinor: 350, label: '$1.00 off' })
    expect(await priceOf(bread)).toEqual({ priceMinor: 150, regularPriceMinor: 250, label: '$1.00 off' })
  })

  it('refuses to publish a promotion whose last day has passed', async () => {
    await expectApiError(() => createPromotion(db, admin, input({ startsOn: '2026-10-01', endsOn: '2026-10-14' }), crypto.randomUUID(), NOW), 422, 'PROMOTION_DATES_PASSED')
    // As a draft, it can be saved and fixed later.
    const draft = await createPromotion(db, admin, input({ startsOn: '2026-10-01', endsOn: '2026-10-14', publish: false }), crypto.randomUUID(), NOW)
    await expectApiError(() => publishPromotion(db, admin, draft.id, { version: draft.version }, NOW), 422, 'PROMOTION_DATES_PASSED')
  })

  it('refuses archived items and categories, and another cafe\'s', async () => {
    const old = await published(bakery, 'Old cake', 300)
    await archiveItem(db, admin, old.id, { version: old.version })
    await expectApiError(() => createPromotion(db, admin, input({ categoryIds: [], itemIds: [bread.id, old.id] }), crypto.randomUUID(), NOW), 422, 'PROMOTION_TARGET_NOT_AVAILABLE')

    const gone = await createCategory(db, admin, { name: 'Seasonal', description: '', parentId: null, availabilityRuleIds: [] })
    await archiveCategory(db, admin, gone.id, { version: gone.version })
    await expectApiError(() => createPromotion(db, admin, input({ categoryIds: [gone.id] }), crypto.randomUUID(), NOW), 422, 'PROMOTION_TARGET_NOT_AVAILABLE')

    await ensureTenant(db, OTHER)
    const theirCategory = await createCategory(db, theirs, { name: 'Tea', description: '', parentId: null, availabilityRuleIds: [] })
    const theirItem = await published(theirCategory.id, 'Tea', 200, theirs)
    await expectApiError(() => createPromotion(db, admin, input({ categoryIds: [], itemIds: [theirItem.id] }), crypto.randomUUID(), NOW), 422, 'PROMOTION_TARGET_NOT_AVAILABLE')
    await expectApiError(() => createPromotion(db, admin, input({ categoryIds: [theirCategory.id] }), crypto.randomUUID(), NOW), 422, 'PROMOTION_TARGET_NOT_AVAILABLE')
    const theirBranch = newId()
    await insertBranch(db, { id: theirBranch, name: 'Theirs', timezone: 'Asia/Phnom_Penh', tenantId: OTHER })
    await expectApiError(() => createPromotion(db, admin, input({ branchIds: [theirBranch] }), crypto.randomUUID(), NOW), 422, 'PROMOTION_TARGET_NOT_AVAILABLE')
  })

  it('keeps an item it already named after the item is archived', async () => {
    const promotion = await createPromotion(db, admin, input({ categoryIds: [], itemIds: [bread.id] }), crypto.randomUUID(), NOW)
    const fresh = await archiveItem(db, admin, bread.id, { version: bread.version })
    const saved = await updatePromotion(db, admin, promotion.id, { ...input({ categoryIds: [], itemIds: [bread.id], name: 'Renamed' }), version: promotion.version }, NOW)
    expect(saved.items).toEqual([{ id: bread.id, name: 'Banana Bread', status: fresh.status }])
  })

  describe('a draft that names something archived since', () => {
    const itemDraft = () => createPromotion(db, admin, input({ publish: false, categoryIds: [coffee], itemIds: [latte.id, bread.id] }), crypto.randomUUID(), NOW)
    const archiveBread = () => archiveItem(db, admin, bread.id, { version: bread.version })
    /** A category the draft names, archived later: it holds no items, so it can be. */
    async function categoryDraft() {
      const empty = await createCategory(db, admin, { name: 'Empty', description: '', parentId: null, availabilityRuleIds: [] })
      const draft = await createPromotion(db, admin, input({ publish: false, categoryIds: [coffee, empty.id] }), crypto.randomUUID(), NOW)
      return { draft, empty, archive: () => archiveCategory(db, admin, empty.id, { version: empty.version }) }
    }
    const statusOf = async (id: string) => {
      const { status, version } = await getPromotion(db, TEST_TENANT, id, NOW)
      return { status, version }
    }
    const refusal = 'PROMOTION_TARGET_NOT_AVAILABLE'

    it('isn\'t published, from its page or the editor; it can still be saved as a draft', async () => {
      const draft = await itemDraft()
      await archiveBread()
      await expectApiError(() => publishPromotion(db, admin, draft.id, { version: draft.version }, NOW), 422, refusal, undefined, 'A menu item you chose doesn\'t exist or is archived.')
      const body = input({ categoryIds: [coffee], itemIds: [latte.id, bread.id] })
      await expectApiError(() => updatePromotion(db, admin, draft.id, { ...body, version: draft.version }, NOW), 422, refusal, ['itemIds.1'])
      expect(await statusOf(draft.id)).toEqual({ status: 'draft', version: draft.version })

      const saved = await updatePromotion(db, admin, draft.id, { ...body, publish: false, name: 'Later', version: draft.version }, NOW)
      expect(saved).toMatchObject({ status: 'draft', name: 'Later' })
      // Without the archived item it goes live.
      expect(await updatePromotion(db, admin, draft.id, { ...body, itemIds: [latte.id], version: saved.version }, NOW)).toMatchObject({ status: 'published' })
    })

    it('isn\'t published with an archived category either', async () => {
      const { draft, archive } = await categoryDraft()
      await archive()
      await expectApiError(() => publishPromotion(db, admin, draft.id, { version: draft.version }, NOW), 422, refusal, ['categoryIds.1'], 'A category you chose doesn\'t exist or is archived.')
      expect(await statusOf(draft.id)).toEqual({ status: 'draft', version: draft.version })
    })

    it('isn\'t published when the item or category is archived at the same moment', async () => {
      const first = await itemDraft()
      const { draft: second, empty, archive } = await categoryDraft()
      const editor = input({ categoryIds: [coffee, empty.id] })
      const names = vi.fn(archive)
      // The read of what it names is a batch too: the write is the second. The page's order is by name.
      await expectApiError(() => updatePromotion(interleaved(db, names, 1), admin, second.id, { ...editor, version: second.version }, NOW), 422, refusal, ['categoryIds.1'])
      expect(names).toHaveBeenCalledOnce()
      const items = vi.fn(archiveBread)
      await expectApiError(() => publishPromotion(interleaved(db, items, 1), admin, first.id, { version: first.version }, NOW), 422, refusal, ['itemIds.0'])
      expect(items).toHaveBeenCalledOnce()
      expect([await statusOf(first.id), await statusOf(second.id)]).toEqual([{ status: 'draft', version: 1 }, { status: 'draft', version: 1 }])
    })

    it('isn\'t created published when the item is archived at the same moment', async () => {
      const archive = vi.fn(archiveBread)
      await expectApiError(() => createPromotion(interleaved(db, archive), admin, input({ categoryIds: [], itemIds: [bread.id] }), crypto.randomUUID(), NOW), 422, refusal, ['itemIds.0'])
      expect(archive).toHaveBeenCalledOnce()
      expect(await listPromotions(db, TEST_TENANT, NOW)).toEqual([])
    })

    it('says someone else changed it, before the item, when both happened', async () => {
      const draft = await itemDraft()
      const both = async () => {
        await archiveBread()
        await updatePromotion(db, admin, draft.id, { ...input({ publish: false, categoryIds: [coffee], itemIds: [latte.id, bread.id] }), version: draft.version }, NOW)
      }
      await expectApiError(() => publishPromotion(interleaved(db, both, 1), admin, draft.id, { version: draft.version }, NOW), 409, 'VERSION_CONFLICT')
    })

    it('ignores what it still names for a whole-menu promotion, and another cafe\'s archived item', async () => {
      const whole = await createPromotion(db, admin, input({ publish: false, scope: 'menu', categoryIds: [] }), crypto.randomUUID(), NOW)
      await ensureTenant(db, OTHER)
      const theirCategory = await createCategory(db, theirs, { name: 'Tea', description: '', parentId: null, availabilityRuleIds: [] })
      const tea = await published(theirCategory.id, 'Tea', 200, theirs)
      const theirDraft = await createPromotion(db, theirs, input({ publish: false, categoryIds: [], itemIds: [tea.id] }), crypto.randomUUID(), NOW)
      await archiveBread()
      expect(await publishPromotion(db, admin, whole.id, { version: whole.version }, NOW)).toMatchObject({ status: 'published' })
      expect(await publishPromotion(db, theirs, theirDraft.id, { version: theirDraft.version }, NOW)).toMatchObject({ status: 'published' })
      // The guard itself counts the cafe's own rows only.
      await expect(db.batch(sellableGuards(db, TEST_TENANT, { itemIds: [tea.id], categoryIds: [] }) as [Statement])).rejects.toThrow()
      await expect(db.batch(sellableGuards(db, TEST_TENANT, { itemIds: [], categoryIds: [theirCategory.id] }) as [Statement])).rejects.toThrow()
      await db.batch(sellableGuards(db, OTHER, { itemIds: [tea.id], categoryIds: [theirCategory.id] }) as [Statement])
    })
  })

  it('is another cafe\'s to neither read, change, nor apply', async () => {
    await ensureTenant(db, OTHER)
    const ours = await createPromotion(db, admin, input({ scope: 'menu', categoryIds: [] }), crypto.randomUUID(), NOW)
    expect(await listPromotions(db, OTHER, NOW)).toEqual([])
    await expectApiError(() => getPromotion(db, OTHER, ours.id), 404, 'NOT_FOUND')
    await expectApiError(() => updatePromotion(db, theirs, ours.id, { ...input(), version: ours.version }, NOW), 404, 'NOT_FOUND')
    await expectApiError(() => endPromotion(db, theirs, ours.id, { version: ours.version }), 404, 'NOT_FOUND')
    await expectApiError(() => deletePromotion(db, theirs, ours.id, { version: ours.version }), 404, 'NOT_FOUND')

    // Their whole-menu promotion doesn't touch our prices, and ours doesn't touch theirs.
    const theirCategory = await createCategory(db, theirs, { name: 'Tea', description: '', parentId: null, availabilityRuleIds: [] })
    const tea = await published(theirCategory.id, 'Tea', 200, theirs)
    const theirBranch = newId()
    await insertBranch(db, { id: theirBranch, name: 'Theirs', timezone: 'Asia/Phnom_Penh', tenantId: OTHER })
    await createPromotion(db, theirs, input({ scope: 'menu', categoryIds: [], discount: { kind: 'percent', percent: 50 } }), crypto.randomUUID(), NOW)
    expect(await priceOf(latte)).toEqual({ priceMinor: 280, regularPriceMinor: 350, label: '20% off' })
    const theirMenu = await getPublicMenu(db, OTHER, { branchId: theirBranch }, NOW)
    expect(theirMenu.categories[0]!.items[0]).toMatchObject({ id: tea.id, promotion: { label: '50% off' } })
  })

  it('refuses a save at an old version, and one of two saves at the same version', async () => {
    const promotion = await createPromotion(db, admin, input(), crypto.randomUUID(), NOW)
    await updatePromotion(db, admin, promotion.id, { ...input({ name: 'First' }), version: promotion.version }, NOW)
    await expectApiError(() => updatePromotion(db, admin, promotion.id, { ...input({ name: 'Late' }), version: promotion.version }, NOW), 409, 'VERSION_CONFLICT')

    const current = await getPromotion(db, TEST_TENANT, promotion.id, NOW)
    const racer = racing(2)
    const results = await Promise.allSettled([
      updatePromotion(racer, admin, promotion.id, { ...input({ name: 'A' }), version: current.version }, NOW),
      updatePromotion(racer, admin, promotion.id, { ...input({ name: 'B', discount: { kind: 'percent', percent: 90 } }), version: current.version }, NOW),
    ])
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1)
    const [lost] = results.filter(r => r.status === 'rejected') as PromiseRejectedResult[]
    expect(lost!.reason).toMatchObject({ statusCode: 409, data: { code: 'VERSION_CONFLICT' } })
  })

  it('ends a published promotion: prices go back, and it can\'t change anymore', async () => {
    const promotion = await createPromotion(db, admin, input(), crypto.randomUUID(), NOW)
    const ended = await endPromotion(db, admin, promotion.id, { version: promotion.version }, NOW)
    expect(ended).toMatchObject({ status: 'ended', phase: 'ended', endedAt: NOW.toISOString() })
    expect((await priceOf(latte)).label).toBeNull()
    await expectApiError(() => updatePromotion(db, admin, promotion.id, { ...input(), version: ended.version }, NOW), 409, 'PROMOTION_ENDED')
    await expectApiError(() => endPromotion(db, admin, promotion.id, { version: ended.version }, NOW), 409, 'PROMOTION_ENDED')
    await expectApiError(() => deletePromotion(db, admin, promotion.id, { version: ended.version }), 409, 'PROMOTION_ENDED')
  })

  it('deletes a draft, never a published one', async () => {
    const live = await createPromotion(db, admin, input(), crypto.randomUUID(), NOW)
    await expectApiError(() => deletePromotion(db, admin, live.id, { version: live.version }), 409, 'INVALID_STATE')
    const draft = await createPromotion(db, admin, input({ publish: false }), crypto.randomUUID(), NOW)
    await deletePromotion(db, admin, draft.id, { version: draft.version })
    expect((await listPromotions(db, TEST_TENANT, NOW)).map(p => p.id)).toEqual([live.id])
  })

  it('attaches its poster, releases the old one when replaced, and releases it when a draft is deleted', async () => {
    const first = await uploadImage(db, store, admin, { type: 'image/png', data: PNG as Uint8Array<ArrayBuffer> })
    const second = await uploadImage(db, store, admin, { type: 'image/png', data: PNG as Uint8Array<ArrayBuffer> })
    const draft = await createPromotion(db, admin, input({ publish: false, posterId: first.id }), crypto.randomUUID(), NOW)
    // Without a small copy (a poster from before D310), lists get the original.
    expect(draft.poster).toEqual({ id: first.id, url: first.url, smallUrl: first.url })
    expect((await getAsset(db, TEST_TENANT, first.id))).toBeDefined()
    // A poster already in use can't be attached twice.
    await expectApiError(() => createPromotion(db, admin, input({ posterId: first.id }), crypto.randomUUID(), NOW), 422, 'MEDIA_NOT_AVAILABLE')

    const replaced = await updatePromotion(db, admin, draft.id, { ...input({ publish: false, posterId: second.id }), version: draft.version }, NOW)
    expect(replaced.poster?.id).toBe(second.id)
    // The first is free again: another promotion can use it.
    const other = await createPromotion(db, admin, input({ publish: false, posterId: first.id }), crypto.randomUUID(), NOW)
    expect(other.poster?.id).toBe(first.id)

    await deletePromotion(db, admin, replaced.id, { version: replaced.version })
    const again = await createPromotion(db, admin, input({ publish: false, posterId: second.id }), crypto.randomUUID(), NOW)
    expect(again.poster?.id).toBe(second.id)
  })

  describe('created again with the same key', () => {
    const rows = () => db.select({ id: menuPromotions.id, tenantId: menuPromotions.tenantId }).from(menuPromotions)
    const upload = () => uploadImage(db, store, admin, { type: 'image/png', data: PNG as Uint8Array<ArrayBuffer> })

    it.each([true, false])('returns the promotion already made, poster and all (publish: %s)', async (publish) => {
      const poster = await upload()
      const [body, key] = [input({ publish, posterId: poster.id }), crypto.randomUUID()]
      const first = await createPromotion(db, admin, body, key, NOW)
      const again = await createPromotion(db, admin, body, key, NOW)
      expect(again).toEqual(first)
      expect(again.poster?.id).toBe(poster.id)
      expect(await rows()).toHaveLength(1)
    })

    it('makes one when two identical requests arrive together', async () => {
      const [body, key] = [input(), crypto.randomUUID()]
      const both = racing(2)
      const [a, b] = await Promise.all([createPromotion(both, admin, body, key, NOW), createPromotion(both, admin, body, key, NOW)])
      expect(a.id).toBe(b.id)
      expect(await rows()).toHaveLength(1)
    })

    it('returns it when the first request took the poster while this one was checked', async () => {
      const poster = await upload()
      const [body, key] = [input({ scope: 'menu', categoryIds: [], posterId: poster.id }), crypto.randomUUID()]
      let first: Awaited<ReturnType<typeof createPromotion>> | undefined
      const raced = interleavedRead(db, sql => sql.includes('idempotency_keys'), async () => {
        first = await createPromotion(db, admin, body, key, NOW)
      })
      const again = await createPromotion(raced, admin, body, key, NOW)
      expect(again.id).toBe(first!.id)
      expect(await rows()).toHaveLength(1)
    })

    it('refuses other values, and changes nothing', async () => {
      const key = crypto.randomUUID()
      const first = await createPromotion(db, admin, input({ publish: false }), key, NOW)
      await expectApiError(() => createPromotion(db, admin, input({ publish: false, discount: { kind: 'percent', percent: 90 } }), key, NOW), 422, 'IDEMPOTENCY_MISMATCH')
      await expectApiError(() => createPromotion(db, admin, input({ publish: true }), key, NOW), 422, 'IDEMPOTENCY_MISMATCH')
      expect(await getPromotion(db, TEST_TENANT, first.id, NOW)).toEqual(first)
      expect(await rows()).toHaveLength(1)
    })

    it('keeps another cafe\'s and another admin\'s same key apart', async () => {
      await ensureTenant(db, OTHER)
      const [body, key] = [input({ scope: 'menu', categoryIds: [] }), crypto.randomUUID()]
      const ours = await createPromotion(db, admin, body, key, NOW)
      const colleague = await createPromotion(db, { ...admin, userId: 'admin-2' }, body, key, NOW)
      const other = await createPromotion(db, theirs, body, key, NOW)
      // The same person with a role in both cafes, too.
      const bothCafes = await createPromotion(db, { ...admin, tenantId: OTHER }, body, key, NOW)
      expect(new Set([ours.id, colleague.id, other.id, bothCafes.id]).size).toBe(4)
      expect((await rows()).filter(row => row.tenantId === OTHER).map(row => row.id).sort()).toEqual([other.id, bothCafes.id].sort())
    })
  })

  it('prices the quote and keeps the promotion on the order as it was', async () => {
    await updateBranchSettings(db, admin, riverside, { version: 1, hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 420, endMinute: 1260 })) })
    const promotion = await createPromotion(db, admin, input(), crypto.randomUUID(), NOW)
    const lines = [
      { itemId: latte.id, variationId: latte.variations[0]!.id, modifierIds: [], quantity: 2, note: null },
      { itemId: bread.id, variationId: bread.variations[0]!.id, modifierIds: [], quantity: 1, note: null },
    ]
    const quote = await getCheckoutQuote(db, TEST_TENANT, { branchId: riverside, lines }, NOW)
    expect(quote.lines.map(l => [l.unitPriceMinor, l.regularUnitPriceMinor, l.promotion?.label ?? null])).toEqual([[280, 350, '20% off'], [250, null, null]])
    expect(quote).toMatchObject({ subtotalMinor: 810, totalMinor: 810, savingsMinor: 140 })

    const customer: Actor = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
    const { orderId } = await placeOrder(db, customer, { branchId: riverside, tableToken: null, lines, expectedTotalMinor: 810 }, crypto.randomUUID(), NOW)
    // The promotion changes afterwards: the order keeps what was sold.
    await updatePromotion(db, admin, promotion.id, { ...input({ name: 'Renamed', discount: { kind: 'percent', percent: 50 } }), version: promotion.version }, NOW)
    const order = await getOrder(db, customer, orderId)
    expect(order.lines.map(l => [l.unitPriceMinor, l.regularUnitPriceMinor, l.promotion])).toEqual([
      [280, 350, { name: 'Coffee week', label: '20% off' }],
      [250, null, null],
    ])
    expect(order.totalMinor).toBe(810)

    // Results count paid orders only.
    expect(await promotionResults(db, TEST_TENANT, promotion.id)).toEqual({ orders: 0, units: 0, discountMinor: 0, salesMinor: 0, bySource: { telegram: 0, facebook: 0 } })
    await db.update(orders).set({ status: 'completed' }).where(eq(orders.id, orderId))
    expect(await promotionResults(db, TEST_TENANT, promotion.id)).toEqual({ orders: 1, units: 2, discountMinor: 140, salesMinor: 560, bySource: { telegram: 0, facebook: 0 } })
    // Another cafe asking about the same id gets nothing.
    expect(await promotionResults(db, OTHER, promotion.id)).toEqual({ orders: 0, units: 0, discountMinor: 0, salesMinor: 0, bySource: { telegram: 0, facebook: 0 } })
  })

  it('names the most items it may in statements D1 accepts', async () => {
    const ids = Array.from({ length: PROMOTION_TARGETS_MAX }, () => newId())
    for (let i = 0; i < ids.length; i += 10) {
      await db.insert(menuItems).values(ids.slice(i, i + 10).map((id, j) => ({ id, tenantId: TEST_TENANT, categoryId: bakery, name: `Cake ${i + j}`, status: 'active' as const })))
    }
    const promotion = await createPromotion(db, admin, input({ categoryIds: [], itemIds: ids }), crypto.randomUUID(), NOW)
    expect(promotion.items).toHaveLength(PROMOTION_TARGETS_MAX)
    const saved = await updatePromotion(db, admin, promotion.id, { ...input({ categoryIds: [], itemIds: ids }), version: promotion.version }, NOW)
    expect(saved.items).toHaveLength(PROMOTION_TARGETS_MAX)
  })

  it('goes with the menu in a sample-data reset', async () => {
    await createPromotion(db, admin, input(), crypto.randomUUID(), NOW)
    await db.batch(deleteAllMenuStatements(db, TEST_TENANT) as [Statement, ...Statement[]])
    expect(await db.select().from(menuPromotions)).toEqual([])
    expect((await countMenuData(db, TEST_TENANT)).categories).toBe(0)
  })
})

describe('the cafe\'s plan (D328)', () => {
  const allDay = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 0, endMinute: 1440 }))
  const PAID_UNTIL = '2026-10-08'
  /** The 7th extra day is NOW's; the day after starts at midnight. */
  const ENDED = at('2026-10-16', '00:00')

  beforeEach(async () => {
    await updateBranchSettings(db, admin, riverside, { version: 1, hours: allDay })
    await createPromotion(db, admin, input(), crypto.randomUUID(), NOW)
    await setPlan(db, 'business', { paidUntil: PAID_UNTIL })
  })

  it('prices are normal from the day after the 7th extra day, and lowered again after a renewal', async () => {
    expect(await priceOf(latte, at('2026-10-15', '23:59'))).toMatchObject({ priceMinor: 280, label: '20% off' })
    expect(await priceOf(latte, ENDED)).toEqual({ priceMinor: 350, regularPriceMinor: null, label: null })
    expect((await getPublicMenu(db, TEST_TENANT, { branchId: riverside }, ENDED)).promotions).toEqual([])
    await setPlan(db, 'regular', { paidUntil: '2026-11-30' })
    expect(await priceOf(latte, ENDED)).toMatchObject({ priceMinor: 280, label: '20% off' })
  })

  it('checkout prices again: the lower total is refused as changed, the normal one is taken', async () => {
    const customer: Actor = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
    const lines = [{ itemId: latte.id, variationId: latte.variations[0]!.id, modifierIds: [], quantity: 1, note: null }]
    const order = (expectedTotalMinor: number, now: Date) => placeOrder(db, customer, { branchId: riverside, tableToken: null, lines, expectedTotalMinor }, crypto.randomUUID(), now)
    await order(280, NOW)
    expect(await getCheckoutQuote(db, TEST_TENANT, { branchId: riverside, lines }, ENDED)).toMatchObject({ totalMinor: 350, savingsMinor: 0 })
    await expectApiError(() => order(280, ENDED), 409, 'PRICES_CHANGED')
    await order(350, ENDED)
  })

  it('reads the plan only when a promotion is running', async () => {
    let reads = 0
    const counting = Object.create(db) as Db
    counting.select = ((...args: Parameters<Db['select']>) => {
      if (args[0] && 'paidUntil' in args[0]) reads++
      return db.select(...args)
    }) as unknown as Db['select']
    await getPublicMenu(counting, TEST_TENANT, { branchId: riverside }, at('2026-10-14'))
    expect(reads).toBe(0)
    await getPublicMenu(counting, TEST_TENANT, { branchId: riverside }, NOW)
    expect(reads).toBe(1)
  })

  it('another cafe\'s plan neither ends nor keeps our prices', async () => {
    await setPlan(db, 'free', { tenantId: OTHER })
    expect((await priceOf(latte)).priceMinor).toBe(280)
    await setPlan(db, 'free')
    await setPlan(db, 'business', { tenantId: OTHER })
    expect((await priceOf(latte)).priceMinor).toBe(350)
  })
})
