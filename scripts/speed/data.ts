import { join } from 'node:path'
import { drizzle } from 'drizzle-orm/libsql'
import { eq } from 'drizzle-orm'
import { createBlobStorage } from '@nuxthub/core/blob'
import { createDriver } from '@nuxthub/core/blob/drivers/fs'
import type { MenuItem } from '#shared/contracts/menu-items'
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { user } from '#server/db/tables'
import type { Actor, BranchActor } from '#server/features/identity'
import type { ObjectStore } from '#server/features/media'
import { uploadImage, uploadPhoto } from '#server/features/media'
import { createItem, createPromotion, getItem, getPublicMenu, listCategories, listItems, listModifierGroups, listOptionSets, publishItem, updateItem } from '#server/features/menu'
import { getCheckoutQuote, markOrderReady, payOrder, placeOrder } from '#server/features/orders'
import type { Db } from '#server/utils/batch'
import { e2eDatabase } from '../../test/e2e/support/database'
import { seedShop } from '../../test/e2e/support/seed'
import { TEST_TENANT } from '../../server/tests/support/db'

/**
 * The cafe `scripts/speed.mjs` measures: the e2e suite's seed (the Standard sample menu, people,
 * branches, a table), then what a busy cafe adds, through the same services: more items, a photo on
 * every item, a promotion with a poster, and a full counter queue. Sample data only.
 */

/** Images drawn by the browser (base64), in the sizes the photo editor makes. */
export interface SpeedPhoto {
  source: string
  card: string
  detail: string
  detailSmall: string
  placeholder: string
}

const EXTRA_ITEMS = 45
const QUEUE = { awaiting: 8, preparing: 18, ready: 10 }
const key = () => crypto.randomUUID()
const webp = (base64: string) => ({ type: 'image/webp', data: new Uint8Array(Buffer.from(base64, 'base64')) })

export async function seedSpeedCafe(options: { dir: string, qrSecret: string, encryptionKey: string, photos: SpeedPhoto[] }) {
  const { dir, qrSecret, encryptionKey, photos } = options
  const dbFile = join(dir, 'sqlite.db')
  const seed = await seedShop(dbFile, qrSecret, { encryptionKey, token: 'speed-sample-token' })
  const client = e2eDatabase(dbFile)
  await client.execute('PRAGMA foreign_keys = ON')
  const db: Db = drizzle({ client, casing: 'snake_case' })
  const store: ObjectStore = createBlobStorage(createDriver({ dir: join(dir, 'blob') }))
  const userId = async (email: string) => (await db.select({ id: user.id }).from(user).where(eq(user.email, email)))[0]!.id
  const owner: Actor = { userId: await userId(seed.owner.email), tenantId: TEST_TENANT, role: 'owner' }

  // Items: the sample menu's own, then variants of them with the same choices.
  const [categories, sets, groups] = await Promise.all([
    listCategories(db, TEST_TENANT, { status: 'active' }),
    listOptionSets(db, TEST_TENANT, { status: 'active' }),
    listModifierGroups(db, TEST_TENANT, { status: 'active' }),
  ])
  const leaves = categories.filter(category => !categories.some(child => child.parentId === category.id))
  const size = sets.find(set => set.name === 'Size')!
  const milk = groups.find(group => group.name === 'Milk')!
  for (let n = 0; n < EXTRA_ITEMS; n++) {
    const withChoices = n % 3 !== 0
    const draft = await createItem(db, owner, {
      categoryId: leaves[n % leaves.length]!.id,
      name: `House Special No. ${n + 1}`,
      description: 'Made to order with beans roasted in Phnom Penh and a little palm sugar.',
      imageId: null,
      optionSetIds: withChoices ? [size.id] : [],
      variations: withChoices
        ? size.values.map((value, index) => ({ valueIds: [value.id], priceMinor: 250 + index * 50, status: 'active' as const }))
        : [{ valueIds: [], priceMinor: 225, status: 'active' }],
      modifierGroups: withChoices ? [{ groupId: milk.id, rules: null, prices: [] }] : [],
      availabilityRuleIds: [],
    })
    await publishItem(db, owner, draft.id, { version: draft.version })
  }

  // A photo of its own on every published item, as uploads from the photo editor are.
  const items: MenuItem[] = []
  for (let page = 1; ; page++) {
    const result = await listItems(db, TEST_TENANT, { page, pageSize: 100, status: 'active' })
    for (const { id } of result.items) items.push(await getItem(db, TEST_TENANT, id))
    if (page >= result.totalPages) break
  }
  const view = { zoom: 1, x: 0.5, y: 0.5, adjusted: false }
  for (const [index, item] of items.entries()) {
    const photo = photos[index % photos.length]!
    const { id } = await uploadPhoto(db, store, owner, {
      source: webp(photo.source), card: webp(photo.card), detail: webp(photo.detail), detailSmall: webp(photo.detailSmall),
      placeholder: photo.placeholder, edit: { focus: { x: 0.5, y: 0.5 }, card: view, detail: view, fill: '#ffffff' },
    })
    await updateItem(db, owner, item.id, { version: item.version, imageId: id })
  }

  const poster = await uploadImage(db, store, owner, webp(photos[0]!.detail), webp(photos[0]!.card))
  const discounted = items.filter(item => item.name.startsWith('House Special')).slice(0, 6)
  await createPromotion(db, owner, { name: 'House week', description: 'Our house specials, 20% off all week.', discount: { kind: 'percent', percent: 20 }, scope: 'selected', itemIds: discounted.map(item => item.id), categoryIds: [], branchIds: [], startsOn: '2026-01-01', endsOn: null, posterId: poster.id, publish: true }, crypto.randomUUID())

  // The queue: orders placed by the seeded customers, paid and made ready by the cashier.
  const branchId = seed.openBranchId
  const cashier: BranchActor = { userId: await userId(seed.customers.cashier.email), tenantId: TEST_TENANT, role: 'staff', branchId, branchRole: 'staff' }
  const menu = await getPublicMenu(db, TEST_TENANT, { branchId })
  const all = (list: typeof menu.categories): PublicMenuItem[] => list.flatMap(category => [...category.items, ...all(category.categories)])
  const simple = all(menu.categories).filter(item => !item.soldOut && item.variations.length === 1 && !item.modifierGroups.length)
  const { verified, shopperA, shopperB, shopperC, tracker, followerA, followerB, followerC, followerD, a11yGuest } = seed.customers
  const buyers = [verified, shopperA, shopperB, shopperC, tracker, followerA, followerB, followerC, followerD, a11yGuest]
  const followed: string[] = []
  async function order(index: number) {
    const buyer: Actor = { userId: await userId(buyers[index % buyers.length]!.email), tenantId: TEST_TENANT, role: 'customer' }
    const lines = [0, 1, 2].map(line => simple[(index + line) % simple.length]!)
      .map((item, line) => ({ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity: line + 1, note: null }))
    const quote = await getCheckoutQuote(db, TEST_TENANT, { branchId, lines })
    const placed = await placeOrder(db, buyer, { branchId, lines, tableToken: null, expectedTotalMinor: quote.totalMinor }, key())
    if (buyers[index % buyers.length] === followerA) followed.push(placed.orderId)
    return placed.orderId
  }
  for (let n = 0; n < QUEUE.preparing + QUEUE.ready; n++) {
    const id = await order(n)
    const paid = await payOrder(db, cashier, id, { version: 1, method: 'cash_usd' }, key())
    if (n >= QUEUE.preparing) await markOrderReady(db, cashier, id, { version: paid.version }, key())
  }
  for (let n = 0; n < QUEUE.awaiting; n++) await order(n)

  // What the browser's order holds: an item with choices and one without.
  const cart = simple.slice(0, 3).map(item => ({ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity: 1, name: item.name }))
  const editorItem = items.find(item => item.name === 'Latte')!
  client.close()
  return { branchId, cart, owner: seed.owner, cashier: seed.customers.cashier, customer: followerA, orderId: followed[0]!, itemId: editorItem.id, published: items.length }
}
