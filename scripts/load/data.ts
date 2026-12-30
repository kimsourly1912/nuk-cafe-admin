import { drizzle } from 'drizzle-orm/libsql'
import { eq } from 'drizzle-orm'
import type { PublicMenuItem } from '#shared/contracts/public-menu'
import { member, organization, session, user } from '#server/db/tables'
import { updateBranchSettings } from '#server/features/branches'
import type { Actor, BranchActor } from '#server/features/identity'
import { createItem, createPromotion, getPublicMenu, listCategories, listModifierGroups, listOptionSets, publishItem } from '#server/features/menu'
import { notificationRules, telegramDestinations } from '#server/features/notifications/notifications.schema'
import { completeOrder, getCheckoutQuote, markOrderReady, payOrder, placeOrder, saveKhqrSettings, setExchangeRate } from '#server/features/orders'
import { loadSampleMenuStep } from '#server/features/sample-data'
import type { Db } from '#server/utils/batch'
import { e2eDatabase } from '../../test/e2e/support/database'
import { addBranchStaff, applyMigration, ensureTenant, insertBranch, migrationFiles, setPlan } from '../../server/tests/support/db'
import { createTestAuth } from '../../server/tests/support/auth'

/**
 * The cafes `scripts/load.mjs` measures, made through the app's own services: menus, branches,
 * staff and customers, plus one real order taken from placed to completed, whose rows are the
 * pattern `history.mjs` copies. Sample data only.
 */

export interface LoadSize {
  cafes: number
  itemsPerCafe: number
  /** Customers with an account and a session already. */
  accounts: number
}

/** The Standard sample menu's own items; the rest are added. */
const SAMPLE_ITEMS = 40
const PASSWORD = 'load-test-password-1'
const ALL_DAY = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 0, endMinute: 1440 }))
const key = () => crypto.randomUUID()

const itemsIn = (list: { items: PublicMenuItem[], categories?: unknown }[]): PublicMenuItem[] =>
  list.flatMap(category => [...category.items, ...itemsIn((category.categories ?? []) as { items: PublicMenuItem[] }[])])

/** A signed-in person: the row Better Auth's sign-in writes; `traffic.mjs` signs the cookie. */
async function addSession(db: Db, userId: string) {
  const token = `load${crypto.randomUUID().replaceAll('-', '')}`.slice(0, 32)
  const now = new Date()
  await db.insert(session).values({ id: crypto.randomUUID(), token, userId, createdAt: now, updatedAt: now, expiresAt: new Date(now.getTime() + 90 * 86_400_000), keepSignedIn: true, ipAddress: '10.0.0.1', userAgent: 'load-test' })
  return token
}

async function addItems(db: Db, actor: Actor, count: number) {
  const [categories, sets, groups] = await Promise.all([
    listCategories(db, actor.tenantId, { status: 'active' }),
    listOptionSets(db, actor.tenantId, { status: 'active' }),
    listModifierGroups(db, actor.tenantId, { status: 'active' }),
  ])
  const leaves = categories.filter(category => !categories.some(child => child.parentId === category.id))
  const size = sets.find(set => set.name === 'Size')!
  const milk = groups.find(group => group.name === 'Milk')!
  for (let n = 0; n < count; n++) {
    const withChoices = n % 3 !== 0
    const draft = await createItem(db, actor, {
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
    await publishItem(db, actor, draft.id, { version: draft.version })
  }
}

export async function seedCafes(options: { dbFile: string, size: LoadSize }) {
  const { dbFile, size } = options
  const client = e2eDatabase(dbFile)
  await client.execute('PRAGMA journal_mode = WAL')
  await client.execute('PRAGMA synchronous = OFF')
  await client.execute('PRAGMA foreign_keys = OFF')
  for (const file of migrationFiles()) await applyMigration(client, file)
  await client.execute('PRAGMA foreign_keys = ON')
  const db: Db = drizzle({ client, casing: 'snake_case' })
  const auth = createTestAuth(db)

  async function addPerson(name: string, email: string) {
    const [row] = await db.insert(user).values({ id: crypto.randomUUID(), name, email, emailVerified: true }).returning({ id: user.id })
    return { id: row!.id, email, token: await addSession(db, row!.id) }
  }

  const cafes = []
  for (let n = 1; n <= size.cafes; n++) {
    const id = `load-${n}`
    await ensureTenant(db, id, id)
    // Promotions, alerts and 30-day reports are part of what is measured (D328).
    await setPlan(db, 'business', { tenantId: id })
    await db.update(organization).set({ name: `Load Cafe ${n}` }).where(eq(organization.id, id))
    const owner = await addPerson(`Owner ${n}`, `owner${n}@load.example`)
    await db.insert(member).values({ id: crypto.randomUUID(), organizationId: id, userId: owner.id, role: 'owner', createdAt: new Date() })
    const actor: Actor = { userId: owner.id, tenantId: id, role: 'owner' }

    const branches = []
    // The first cafe is the busy one and has three branches.
    for (let b = 1; b <= (n === 1 ? 3 : (n % 3) + 1); b++) {
      const branchId = crypto.randomUUID()
      await insertBranch(db, { id: branchId, name: `Branch ${b}`, timezone: 'Asia/Phnom_Penh', tenantId: id })
      await updateBranchSettings(db, actor, branchId, { version: 1, hours: ALL_DAY })
      const cashier = await addPerson(`Cashier ${n}-${b}`, `cashier${n}-${b}@load.example`)
      await addBranchStaff(db, branchId, cashier.id, 'staff', id)
      branches.push({ id: branchId, cashier })
    }

    for (let steps = 0; ; steps++) {
      const state = await loadSampleMenuStep(db, actor, { size: size.itemsPerCafe < SAMPLE_ITEMS ? 'small' : 'standard' }, 'E2E')
      if (state.menu.run?.finished) break
      if (steps > 100) throw new Error('The sample menu never finished loading')
    }
    await addItems(db, actor, Math.max(0, size.itemsPerCafe - SAMPLE_ITEMS))
    await setExchangeRate(db, actor, { version: 0, khrPerUsd: 4100 })
    await saveKhqrSettings(db, actor, { version: 0, enabled: true, accountId: `load${n}@test`, merchantName: `Load Cafe ${n}`, merchantCity: 'Phnom Penh', currencies: ['USD', 'KHR'] })
    const promotion = await createPromotion(db, actor, { name: 'House week', description: '20% off.', discount: { kind: 'percent', percent: 20 }, scope: 'selected', itemIds: [], categoryIds: [(await listCategories(db, id, { status: 'active' }))[0]!.id], branchIds: [], startsOn: '2026-01-01', endsOn: null, posterId: null, publish: true }, key())
    // Every fourth cafe follows its orders in a (fake) Telegram chat.
    if (n % 4 === 1) {
      const chat = `chat-${n}`
      await db.insert(telegramDestinations).values({ id: chat, tenantId: id, chatId: String(1000 + n), kind: 'group', title: 'Team' })
      await db.insert(notificationRules).values({ tenantId: id, kind: 'new_order', destinationId: chat })
    }

    const menu = await getPublicMenu(db, id, { branchId: branches[0]!.id })
    const items = itemsIn(menu.categories as never).filter(item => !item.soldOut && !item.modifierGroups.some(group => (group as { minSelect?: number }).minSelect))
      .map(item => ({ itemId: item.id, name: item.name, variationIds: item.variations.map(variation => variation.id) }))
    cafes.push({ id, slug: id, owner, branches, items, promotionId: promotion.id })
  }

  const customers = []
  for (let n = 1; n <= size.accounts; n++) customers.push(await addPerson(`Customer ${n}`, `customer${n}@load.example`))

  const platform = await addPerson('Platform', 'platform@load.example')
  await db.update(user).set({ role: 'superadmin', twoFactorEnabled: true }).where(eq(user.id, platform.id))

  // One person with a real password, for the sign-in tests.
  const { user: signer } = await auth.api.signUpEmail({ body: { name: 'Sign In', email: 'signin@load.example', password: PASSWORD } })
  await db.update(user).set({ emailVerified: true }).where(eq(user.id, signer.id))
  await client.execute('delete from outbox_messages')

  // The pattern: one real order from placed to completed.
  const cafe = cafes[0]!
  const branchId = cafe.branches[0]!.id
  const lines = cafe.items.slice(0, 2).map(item => ({ itemId: item.itemId, variationId: item.variationIds[0]!, modifierIds: [], quantity: 1, note: null }))
  const quote = await getCheckoutQuote(db, cafe.id, { branchId, lines })
  const customer: Actor = { userId: customers[0]!.id, tenantId: cafe.id, role: 'customer' }
  const cashier: BranchActor = { userId: cafe.branches[0]!.cashier.id, tenantId: cafe.id, role: 'staff', branchId, branchRole: 'staff' }
  const { orderId } = await placeOrder(db, customer, { branchId, lines, tableToken: null, expectedTotalMinor: quote.totalMinor }, key())
  const paid = await payOrder(db, cashier, orderId, { version: 1, method: 'cash_usd' }, key())
  const ready = await markOrderReady(db, cashier, orderId, { version: paid.version }, key())
  await completeOrder(db, cashier, orderId, { version: ready.version }, key())

  await client.execute('PRAGMA wal_checkpoint(TRUNCATE)')
  client.close()
  return { cafes, customers, platform, signer: { email: 'signin@load.example', password: PASSWORD }, patternOrderId: orderId }
}
