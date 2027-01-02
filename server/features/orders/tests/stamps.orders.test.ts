import { and, eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { MenuItem } from '#shared/contracts/menu-items'
import type { OrderLineInput, PayOrderInput, PlaceOrderInput } from '#shared/contracts/orders'
import { placeOrderSchema } from '#shared/contracts/orders'
import { itemSalesQuerySchema, orderHistoryQuerySchema } from '#shared/contracts/reports'
import type { UpdateStampCardInput } from '#shared/contracts/stamps'
import { user } from '#server/db/tables'
import { updateBranchSettings } from '#server/features/branches'
import { deleteAccount } from '#server/features/identity'
import type { Actor, BranchActor } from '#server/features/identity'
import { createCategory, createItem, createPromotion, publishItem } from '#server/features/menu'
import { cancelOrderAtCounter, completeOrder, getCounterOrder, markOrderReady, payOrder } from '#server/features/orders/counter.service'
import { expireUnpaidOrders } from '#server/features/orders/expiry.service'
import { createKhqrCharge, saveKhqrSettings } from '#server/features/orders/khqr.service'
import { orderAlert } from '#server/features/orders/orders.events'
import { placersOf } from '#server/features/orders/orders.repository'
import { orderLines, orders } from '#server/features/orders/orders.schema'
import { cancelMyOrder, getOrder, listMyOrders, placeCounterOrder, placeOrder, requireNoOrderInProgress } from '#server/features/orders/orders.service'
import { getCheckoutQuote } from '#server/features/orders/quote.service'
import { itemSalesExport, itemSalesReport, orderHistory, orderHistoryDetail, orderHistoryExport, promotionResults, reportMessage, reportSummary, summaryExport } from '#server/features/orders/reports.service'
import { refundOrder } from '#server/features/orders/refund.service'
import { eraseStampsStatements, getCustomerStampCard, getStampCard, updateStampCard } from '#server/features/stamps'
import { stampCards, stampEntries, stampRewards } from '#server/features/stamps/stamps.schema'
import { createTestDb, createUser, ensureTenant, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleavedBatch } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { parseInput } from '#server/utils/validation'

// The stamp card in an order's life (D348), against the real menu, order, counter, refund and expiry
// services and the migrations: what is earned, held, used, given back and taken back, each retried and raced.

let db: Db
const NOON = new Date('2026-09-28T12:00:00+07:00')
const later = (minutes: number) => new Date(NOON.getTime() + minutes * 60_000)
const key = () => crypto.randomUUID()

interface Cafe { tenantId: string, owner: Actor, cashier: BranchActor, branchId: string, latte: MenuItem, tea: MenuItem, bread: MenuItem, coffee: string, drinks: string, milkTea: string }
let cafe: Cafe
let sokha: Actor
let dara: Actor

async function openCafe(tenantId = TEST_TENANT): Promise<Cafe> {
  await ensureTenant(db, tenantId)
  await setPlan(db, 'business', { tenantId })
  const owner: Actor = { userId: (await createUser(db)).id, tenantId, role: 'owner' }
  const branchId = newId()
  await insertBranch(db, { id: branchId, tenantId, name: 'Riverside', timezone: 'Asia/Phnom_Penh', status: 'active' })
  await updateBranchSettings(db, owner, branchId, { version: 1, hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 0, endMinute: 1440 })) })
  const category = async (name: string, parentId: string | null = null) => (await createCategory(db, owner, { name, description: '', parentId, availabilityRuleIds: [] })).id
  const item = async (name: string, categoryId: string, priceMinor: number) => {
    const draft = await createItem(db, owner, { categoryId, name, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
    return publishItem(db, owner, draft.id, { version: draft.version })
  }
  const [coffee, drinks, bakery] = [await category('Coffee'), await category('Drinks'), await category('Bakery')]
  const milkTea = await category('Milk tea', drinks)
  return {
    tenantId, owner, branchId, coffee, drinks, milkTea,
    cashier: { userId: (await createUser(db)).id, tenantId, role: 'customer', branchId, branchRole: 'staff' },
    latte: await item('Latte', coffee, 300),
    tea: await item('Thai tea', milkTea, 450),
    bread: await item('Banana Bread', bakery, 250),
  }
}

const card = (over: Partial<UpdateStampCardInput> = {}): UpdateStampCardInput =>
  ({ version: 0, enabled: true, goal: 10, maxValueMinor: 350, categoryIds: [cafe.coffee, cafe.drinks], ...over })
/** Saves over whatever version there is. */
const setCard = async (over: Partial<UpdateStampCardInput> = {}) =>
  updateStampCard(db, cafe.owner, card({ version: (await getStampCard(db, TEST_TENANT)).version, ...over }), NOON)

const line = (item: MenuItem, quantity = 1): OrderLineInput => ({ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity, note: null })
const lattes = (n: number) => [line(cafe.latte, n)]
/** Places `lines`, asking first what they cost, as the page does. */
async function order(who: Actor, lines: OrderLineInput[], useFreeDrink?: true, options: { on?: Db, key?: string, now?: Date } = {}) {
  const now = options.now ?? NOON
  const quote = await getCheckoutQuote(db, who.tenantId, { branchId: cafe.branchId, lines, useFreeDrink }, now)
  const input: PlaceOrderInput = { branchId: cafe.branchId, tableToken: null, lines, expectedTotalMinor: quote.totalMinor, ...(useFreeDrink && { useFreeDrink }) }
  return (await placeOrder(options.on ?? db, who, input, options.key ?? key(), now)).orderId
}
const cash: PayOrderInput = { version: 1, method: 'cash_usd' }
async function ready(id: string) {
  await payOrder(db, cafe.cashier, id, cash, key(), NOON)
  await markOrderReady(db, cafe.cashier, id, { version: 2 }, key(), NOON)
  return id
}
const complete = async (id: string, now = NOON) => {
  await ready(id)
  await completeOrder(db, cafe.cashier, id, { version: 3 }, key(), now)
  return id
}
const collect = async (who: Actor, drinks: number, now = NOON) => complete(await order(who, lattes(drinks)), now)
const refund = (id: string, version = 4, k = key(), on = db) =>
  refundOrder(on, { ...cafe.owner, branchId: cafe.branchId }, id, { version, returnMethod: 'cash', note: 'Wrong' }, k, later(10))

const mine = async (who: Actor) => {
  const own = await getCustomerStampCard(db, who, undefined, NOON)
  return own && { stamps: own.stamps, freeDrinks: own.freeDrinks }
}
const rewards = async (who: Actor) => (await db.select().from(stampRewards).where(eq(stampRewards.customerId, who.userId))).map(row => row.state).sort()
const history = async (who: Actor) => (await db.select().from(stampEntries).where(eq(stampEntries.customerId, who.userId)).orderBy(sql`rowid`)).map(row => `${row.kind} ${row.stamps}`)
/** A card always equals its history. */
async function expectBalanced() {
  const sums = await db.select({ customerId: stampEntries.customerId, tenantId: stampEntries.tenantId, stamps: sql<number>`sum(${stampEntries.stamps})` }).from(stampEntries).groupBy(stampEntries.tenantId, stampEntries.customerId)
  for (const sum of sums) {
    const [own] = await db.select().from(stampCards).where(and(eq(stampCards.tenantId, sum.tenantId), eq(stampCards.customerId, sum.customerId)))
    expect(own?.stamps ?? 0).toBe(sum.stamps)
  }
}
const saved = async () => ({
  orders: await db.$count(orders), lines: await db.$count(orderLines), entries: await db.$count(stampEntries),
  rewards: (await db.select().from(stampRewards)).map(row => `${row.id} ${row.state} ${row.orderId}`).sort(),
})

beforeEach(async () => {
  db = await createTestDb()
  cafe = await openCafe()
  sokha = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
  dara = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
  await setCard()
})

describe('collecting stamps', () => {
  it('gives one for each unit in a chosen category, a main one covering its sub-categories', async () => {
    const id = await order(sokha, [line(cafe.latte, 2), line(cafe.tea, 3), line(cafe.bread, 4)])
    expect(await mine(sokha)).toEqual({ stamps: 0, freeDrinks: 0 })
    await complete(id)
    expect(await mine(sokha)).toEqual({ stamps: 5, freeDrinks: 0 })
    expect(await history(sokha)).toEqual(['earn 5'])
    expect(await getCustomerStampCard(db, sokha, id, NOON)).toMatchObject({ orderStamps: 5 })
    expect(await getCustomerStampCard(db, dara, id, NOON)).toMatchObject({ orderStamps: 0, stamps: 0 })
  })

  it('a sub-category chosen alone covers only itself', async () => {
    await setCard({ categoryIds: [cafe.milkTea] })
    await complete(await order(sokha, [line(cafe.tea, 2), line(cafe.latte, 3)]))
    expect(await mine(sokha)).toEqual({ stamps: 2, freeDrinks: 0 })
  })

  it('9 + 3 is one free drink and 2 stamps; 10 is one and none; 25 more is two', async () => {
    await collect(sokha, 9)
    await collect(sokha, 3)
    expect(await mine(sokha)).toEqual({ stamps: 2, freeDrinks: 1 })
    expect(await history(sokha)).toEqual(['earn 9', 'earn 3', 'reward -10'])
    await collect(dara, 10)
    expect(await mine(dara)).toEqual({ stamps: 0, freeDrinks: 1 })
    await complete(await order(dara, [line(cafe.latte, 15), line(cafe.tea, 10)]))
    expect(await mine(dara)).toEqual({ stamps: 5, freeDrinks: 3 })
    await expectBalanced()
  })

  it('completing again, by a retry or a second cashier at once, counts once', async () => {
    const id = await ready(await order(sokha, lattes(3)))
    const once = key()
    await completeOrder(db, cafe.cashier, id, { version: 3 }, once, NOON)
    await completeOrder(db, cafe.cashier, id, { version: 3 }, once, NOON)
    expect(await mine(sokha)).toEqual({ stamps: 3, freeDrinks: 0 })

    const raced = await ready(await order(sokha, lattes(3)))
    const on = interleavedBatch(db, sql => sql.startsWith('insert into "stamp_entries"'), () => completeOrder(db, cafe.cashier, raced, { version: 3 }, key(), NOON))
    await expectApiError(() => completeOrder(on, cafe.cashier, raced, { version: 3 }, key(), NOON), 409, 'ORDER_CHANGED')
    expect(await mine(sokha)).toEqual({ stamps: 6, freeDrinks: 0 })
    await expectBalanced()
  })

  it('the database itself refuses a second earn for an order', async () => {
    const id = await collect(sokha, 2)
    await expect(db.insert(stampEntries).values({ tenantId: TEST_TENANT, customerId: sokha.userId, kind: 'earn', stamps: 2, orderId: id, at: NOON })).rejects.toThrow()
    await expect(db.update(stampCards).set({ stamps: -1 }).where(eq(stampCards.customerId, sokha.userId))).rejects.toThrow()
  })

  it('a guest, a counter order and a customer named by staff collect nothing; staff ordering for themselves do', async () => {
    const guest = (await createUser(db)).id
    await db.update(user).set({ isAnonymous: true }).where(eq(user.id, guest))
    await complete(await order({ userId: guest, tenantId: TEST_TENANT, role: 'customer', guest: true }, lattes(3)))
    const { orderId } = await placeCounterOrder(db, cafe.cashier, { tableId: null, lines: lattes(3), expectedTotalMinor: 900 } as never, key(), NOON)
    await complete(orderId)
    expect((await db.select({ stamps: orders.stamps }).from(orders).where(eq(orders.id, orderId)))[0]).toEqual({ stamps: null })
    expect(await db.$count(stampEntries)).toBe(0)
    expect(await db.$count(stampCards)).toBe(0)

    const staff: Actor = { userId: cafe.owner.userId, tenantId: TEST_TENANT, role: 'owner' }
    await collect(staff, 2)
    expect(await mine(staff)).toEqual({ stamps: 2, freeDrinks: 0 })
  })

  it('a guest\'s order that joins an account before pickup gives it the stamps, even as it is completed; one finished earlier gives none', async () => {
    const guestId = (await createUser(db)).id
    await db.update(user).set({ isAnonymous: true }).where(eq(user.id, guestId))
    const guest: Actor = { userId: guestId, tenantId: TEST_TENANT, role: 'customer', guest: true }
    const early = await complete(await order(guest, lattes(4)))
    const id = await ready(await order(guest, lattes(3)))
    const join = () => db.update(orders).set({ customerId: sokha.userId }).where(eq(orders.customerId, guestId))
    const on = interleavedBatch(db, sql => sql.startsWith('insert into "stamp_entries"'), join)
    await completeOrder(on, cafe.cashier, id, { version: 3 }, key(), NOON)
    expect(await mine(sokha)).toEqual({ stamps: 3, freeDrinks: 0 })
    // Refunding the one finished as a guest takes nothing it never gave.
    await refund(early)
    expect(await mine(sokha)).toEqual({ stamps: 3, freeDrinks: 0 })
  })
})

describe('a free drink', () => {
  beforeEach(() => collect(sokha, 10))

  it('takes off the dearest chosen drink up to the value, is held, then used, and its unit gives no stamp', async () => {
    const lines = [line(cafe.latte, 2), line(cafe.tea, 1), line(cafe.bread, 1)]
    expect(await getCheckoutQuote(db, TEST_TENANT, { branchId: cafe.branchId, lines, useFreeDrink: false }, NOON)).toMatchObject({ freeDrink: { amountMinor: 350, used: false }, totalMinor: 1300 })
    const id = await order(sokha, lines, true)
    expect(await getOrder(db, sokha, id)).toMatchObject({ subtotalMinor: 1300, freeDrinkMinor: 350, totalMinor: 950, lines: [{ totalMinor: 600 }, { totalMinor: 450 }, { totalMinor: 250 }] })
    expect(await getCounterOrder(db, cafe.cashier, id)).toMatchObject({ freeDrinkMinor: 350, totalMinor: 950 })
    expect(await orderAlert(db, TEST_TENANT, id)).toMatchObject({ freeDrinkMinor: 350, totalMinor: 950 })
    expect((await listMyOrders(db, sokha, { page: 1, pageSize: 10 })).inProgress).toMatchObject([{ totalMinor: 950 }])
    expect(await rewards(sokha)).toEqual(['reserved'])
    expect(await mine(sokha)).toEqual({ stamps: 0, freeDrinks: 0 })
    await complete(id)
    expect(await rewards(sokha)).toEqual(['used'])
    expect(await mine(sokha)).toEqual({ stamps: 2, freeDrinks: 0 })
    expect(await history(sokha)).toEqual(['earn 10', 'reward -10', 'reserve 0', 'use 0', 'earn 2'])
  })

  it('covers only the price after a promotion', async () => {
    await createPromotion(db, cafe.owner, {
      name: 'Coffee week', description: '', discount: { kind: 'percent', percent: 50 }, scope: 'menu', itemIds: [], categoryIds: [],
      branchIds: [cafe.branchId], startsOn: '2026-09-28', endsOn: null, posterId: null, publish: true,
    }, key(), NOON)
    const quote = await getCheckoutQuote(db, TEST_TENANT, { branchId: cafe.branchId, lines: lattes(2), useFreeDrink: true }, NOON)
    expect(quote).toMatchObject({ subtotalMinor: 300, freeDrink: { amountMinor: 150, used: true }, totalMinor: 150 })
    const id = await complete(await order(sokha, lattes(2), true))
    expect(await getOrder(db, sokha, id)).toMatchObject({ subtotalMinor: 300, freeDrinkMinor: 150, totalMinor: 150, lines: [{ unitPriceMinor: 150, regularUnitPriceMinor: 300 }] })
  })

  it('needs a chosen drink in the order, and one of your own', async () => {
    await expectApiError(() => order(sokha, [line(cafe.bread)], true), 409, 'FREE_DRINK_GONE')
    await expectApiError(() => order(dara, lattes(1), true), 409, 'FREE_DRINK_GONE')
    await expectApiError(() => order({ ...sokha, guest: true }, lattes(1), true), 409, 'FREE_DRINK_GONE')
    expect(await db.$count(orders)).toBe(1)
    expect(await rewards(sokha)).toEqual(['available'])
  })

  it('checks the total the customer saw, with the free drink in it', async () => {
    const body: PlaceOrderInput = { branchId: cafe.branchId, tableToken: null, lines: lattes(2), expectedTotalMinor: 600, useFreeDrink: true }
    await expectApiError(() => placeOrder(db, sokha, body, key(), NOON), 409, 'PRICES_CHANGED')
    expect(await rewards(sokha)).toEqual(['available'])
  })

  it('two phones with one free drink: one order has it, the other is refused and writes nothing', async () => {
    let between: Awaited<ReturnType<typeof saved>> | undefined
    const on = interleavedBatch(db, sql => sql.startsWith('insert into "orders"'), async () => {
      await order(sokha, lattes(1), true)
      between = await saved()
    })
    await expectApiError(() => order(sokha, lattes(2), true, { on }), 409, 'FREE_DRINK_GONE', undefined, 'Your free drink can\'t be used in this order now. Your cart is still here.')
    expect(between).toBeDefined()
    expect(await saved()).toEqual(between)
  })

  it('a retry with the same key is the same order, in turn or at once', async () => {
    const same = key()
    const first = await order(sokha, lattes(1), true, { key: same })
    expect(await order(sokha, lattes(1), true, { key: same })).toBe(first)
    await cancelMyOrder(db, sokha, first, { version: 1 }, key(), NOON)
    const raced = key()
    let winner: string | undefined
    const on = interleavedBatch(db, sql => sql.startsWith('insert into "orders"'), async () => {
      winner = await order(sokha, lattes(1), true, { key: raced })
    })
    expect(await order(sokha, lattes(1), true, { key: raced, on })).toBe(winner)
    expect(await rewards(sokha)).toEqual(['reserved'])
  })

  it('a card changed between the check and the save is checked again', async () => {
    const on = interleavedBatch(db, sql => sql.startsWith('insert into "orders"'), () => setCard({ enabled: false }))
    await expectApiError(() => order(sokha, lattes(1), true, { on }), 409, 'FREE_DRINK_GONE')
    const cheaper = interleavedBatch(db, sql => sql.startsWith('insert into "orders"'), () => setCard({ maxValueMinor: 100 }))
    await setCard()
    await expectApiError(() => order(sokha, lattes(1), true, { on: cheaper }), 409, 'PRICES_CHANGED')
    expect(await rewards(sokha)).toEqual(['available'])
  })

  it('a plan that ends between the check and the save stops it too', async () => {
    const on = interleavedBatch(db, sql => sql.startsWith('insert into "orders"'), () => setPlan(db, 'free'))
    await expectApiError(() => order(sokha, lattes(1), true, { on }), 409, 'FREE_DRINK_GONE')
    expect(await rewards(sokha)).toEqual(['available'])
  })

  it('comes back when the customer, the counter or the 30 minutes cancel it, once however often they try', async () => {
    const byCustomer = await order(sokha, lattes(1), true)
    const once = key()
    await cancelMyOrder(db, sokha, byCustomer, { version: 1 }, once, NOON)
    await cancelMyOrder(db, sokha, byCustomer, { version: 1 }, once, NOON)
    expect(await rewards(sokha)).toEqual(['available'])

    const byCounter = await order(sokha, lattes(1), true)
    await payOrder(db, cafe.cashier, byCounter, cash, key(), NOON)
    const cancel = { version: 2, reason: 'other', note: 'No milk', returnMethod: 'cash' } as never
    const raced = interleavedBatch(db, sql => sql.startsWith('update "stamp_rewards"'), () => cancelOrderAtCounter(db, cafe.cashier, byCounter, cancel, key(), NOON))
    await expectApiError(() => cancelOrderAtCounter(raced, cafe.cashier, byCounter, cancel, key(), NOON), 409, 'ORDER_CHANGED')
    expect(await rewards(sokha)).toEqual(['available'])

    await order(sokha, lattes(1), true)
    expect(await rewards(sokha)).toEqual(['reserved'])
    await expireUnpaidOrders(db, later(31))
    await expireUnpaidOrders(db, later(32))
    expect(await rewards(sokha)).toEqual(['available'])
    expect((await history(sokha)).filter(entry => entry === 'release 0')).toHaveLength(3)
    await expectBalanced()
  })

  it('a payment and the customer\'s cancel at once: one of them, and the free drink follows it', async () => {
    const id = await order(sokha, lattes(1), true)
    const on = interleavedBatch(db, sql => sql.startsWith('update "stamp_rewards"'), () => payOrder(db, cafe.cashier, id, cash, key(), NOON))
    await expectApiError(() => cancelMyOrder(on, sokha, id, { version: 1 }, key(), NOON), 409, 'ORDER_NOT_CANCELLABLE')
    expect(await rewards(sokha)).toEqual(['reserved'])
  })

  it('the refund of a ready order gives it back, and takes no stamps', async () => {
    const id = await ready(await order(sokha, lattes(3), true))
    await refund(id, 3)
    expect(await rewards(sokha)).toEqual(['available'])
    expect(await mine(sokha)).toEqual({ stamps: 0, freeDrinks: 1 })
  })

  it('two are used oldest first, in two orders', async () => {
    await collect(sokha, 10, later(1))
    const [oldest] = await db.select().from(stampRewards).orderBy(stampRewards.createdAt)
    await order(sokha, lattes(1), true)
    expect((await db.select().from(stampRewards).where(eq(stampRewards.state, 'reserved'))).map(row => row.id)).toEqual([oldest!.id])
    const second = await order(sokha, lattes(1), true)
    expect(await rewards(sokha)).toEqual(['reserved', 'reserved'])
    const held = await db.select().from(stampRewards).where(eq(stampRewards.orderId, second))
    await expect(db.update(stampRewards).set({ orderId: second }).where(eq(stampRewards.id, oldest!.id)), 'one free drink per order').rejects.toThrow()
    expect(held).toHaveLength(1)
  })
})

describe('the refund of a completed order', () => {
  it('takes its stamps back, once', async () => {
    await collect(sokha, 4)
    const id = await collect(sokha, 3)
    const once = key()
    await refund(id, 4, once)
    await refund(id, 4, once)
    expect(await mine(sokha)).toEqual({ stamps: 4, freeDrinks: 0 })
    expect(await getCustomerStampCard(db, sokha, id, NOON)).toMatchObject({ orderStamps: 0 })
    const second = await collect(sokha, 2)
    const on = interleavedBatch(db, sql => sql.startsWith('insert into "stamp_entries"'), () => refund(second))
    await expect(refund(second, 4, key(), on)).rejects.toThrow()
    expect(await mine(sokha)).toEqual({ stamps: 4, freeDrinks: 0 })
    await expectBalanced()
  })

  it('turns the newest free drink back into stamps when the card has too few', async () => {
    await collect(sokha, 10)
    await collect(sokha, 9, later(1))
    const id = await collect(sokha, 3, later(2))
    expect(await mine(sokha)).toEqual({ stamps: 2, freeDrinks: 2 })
    await refund(id)
    expect(await mine(sokha)).toEqual({ stamps: 9, freeDrinks: 1 })
    const [newest] = await db.select().from(stampRewards).where(eq(stampRewards.state, 'taken_back'))
    expect(newest!.createdAt).toEqual(later(2))
    expect((await history(sokha)).slice(-2)).toEqual(['return 10', 'take_back -3'])
    await expectBalanced()
  })

  it('never goes below zero when the free drink was used or is held, which stays as it is', async () => {
    const id = await collect(sokha, 10)
    await complete(await order(sokha, lattes(2), true))
    expect(await mine(sokha)).toEqual({ stamps: 1, freeDrinks: 0 })
    await refund(id)
    expect(await mine(sokha)).toEqual({ stamps: 0, freeDrinks: 0 })
    expect(await rewards(sokha)).toEqual(['used'])

    const other = await collect(dara, 10)
    await order(dara, lattes(1), true)
    await refund(other)
    expect(await rewards(dara)).toEqual(['reserved'])
    expect(await mine(dara)).toEqual({ stamps: 0, freeDrinks: 0 })
    await expectBalanced()
  })

  it('makes the free drink it used available again, and takes its stamps', async () => {
    await collect(sokha, 10)
    const id = await complete(await order(sokha, lattes(4), true))
    expect(await mine(sokha)).toEqual({ stamps: 3, freeDrinks: 0 })
    await refund(id)
    expect(await mine(sokha)).toEqual({ stamps: 0, freeDrinks: 1 })
    await expectBalanced()
  })

  it('turns back only as many as it needs, for an order that made several', async () => {
    await collect(sokha, 10)
    const id = await collect(sokha, 20, later(1))
    expect(await mine(sokha)).toEqual({ stamps: 0, freeDrinks: 3 })
    await refund(id)
    expect(await mine(sokha)).toEqual({ stamps: 0, freeDrinks: 1 })
    await expectBalanced()
  })

  it('leaves no full card when the free drink turned back cost more than today\'s number', async () => {
    await setCard({ goal: 12 })
    const id = await collect(sokha, 12)
    await setCard({ goal: 8 })
    const small = await collect(sokha, 1, later(1))
    expect(await mine(sokha)).toEqual({ stamps: 1, freeDrinks: 1 })
    await complete(await order(dara, lattes(1)))
    await refund(small)
    expect(await mine(sokha)).toEqual({ stamps: 0, freeDrinks: 1 })
    await collect(sokha, 2, later(2))
    await refund(id)
    expect(await mine(sokha)).toEqual({ stamps: 2, freeDrinks: 0 })
    await expectBalanced()
  })
})

describe('when the owner changes the card', () => {
  it('a lower number turns full cards into free drinks at once; a higher one keeps stamps and free drinks', async () => {
    await collect(sokha, 9)
    await collect(dara, 7)
    await setCard({ goal: 8 })
    expect(await mine(sokha)).toEqual({ stamps: 1, freeDrinks: 1 })
    expect(await mine(dara)).toEqual({ stamps: 7, freeDrinks: 0 })
    await setCard({ goal: 12 })
    expect(await mine(sokha)).toEqual({ stamps: 1, freeDrinks: 1 })
    expect(await mine(dara)).toEqual({ stamps: 7, freeDrinks: 0 })
    expect((await db.select().from(stampRewards)).map(row => row.cost)).toEqual([8])
    await expectBalanced()
  })

  it.each(['off', 'plan ended'] as const)('%s: cards are hidden and nothing new is earned or used, but an order already placed keeps its own', async (how) => {
    await collect(sokha, 10)
    const held = await order(sokha, lattes(3), true)
    if (how === 'off') await setCard({ enabled: false })
    else await setPlan(db, 'free')
    expect(await mine(sokha)).toBeNull()
    await complete(held)
    expect(await rewards(sokha)).toEqual(['used'])
    await collect(sokha, 5)
    await expectApiError(() => order(sokha, lattes(1), true), 409, 'FREE_DRINK_GONE')
    if (how === 'off') await setCard()
    else await setPlan(db, 'business')
    expect(await mine(sokha)).toEqual({ stamps: 2, freeDrinks: 0 })
  })

  it('an order placed before the change gives the stamps it was placed with', async () => {
    const id = await order(sokha, lattes(3))
    await setCard({ categoryIds: [cafe.drinks], goal: 8 })
    await complete(id)
    expect(await mine(sokha)).toEqual({ stamps: 3, freeDrinks: 0 })
  })
})

describe('an order of $0.00', () => {
  let id: string
  beforeEach(async () => {
    await collect(sokha, 10)
    id = await order(sokha, lattes(1), true)
  })

  it('waits for the cashier, who confirms it as cash; no KHQR', async () => {
    expect(await getOrder(db, sokha, id)).toMatchObject({ status: 'awaiting_payment', totalMinor: 0, paymentDueAt: later(30).toISOString() })
    await saveKhqrSettings(db, cafe.owner, { version: 0, enabled: true, accountId: 'nukcafe@aclb', merchantName: 'NUK Cafe', merchantCity: 'Phnom Penh', currencies: ['USD', 'KHR'] } as never, NOON)
    await expectApiError(() => createKhqrCharge(db, cafe.cashier, id, { currency: 'USD' }, NOON), 409, 'NOTHING_TO_PAY')
    await expectApiError(() => payOrder(db, cafe.cashier, id, { version: 1, method: 'khqr', reference: null } as never, key(), NOON), 409, 'NOTHING_TO_PAY')
    expect(await payOrder(db, cafe.cashier, id, cash, key(), NOON)).toMatchObject({ status: 'preparing', payment: { method: 'cash_usd', amountMinor: 0 } })
  })

  it('can be completed and refunded like any other', async () => {
    await complete(id)
    expect(await rewards(sokha)).toEqual(['used'])
    await refund(id)
    expect(await rewards(sokha)).toEqual(['available'])
  })

  it('is cancelled after 30 minutes', async () => {
    await expireUnpaidOrders(db, later(31))
    expect(await getOrder(db, sokha, id)).toMatchObject({ status: 'cancelled', totalMinor: 0, freeDrinkMinor: 300 })
    expect(await rewards(sokha)).toEqual(['available'])
  })
})

describe('between cafes', () => {
  it('a card, its stamps and its free drinks stay in their own cafe', async () => {
    const here = cafe
    await collect(sokha, 10)
    const there = await openCafe('tenant-2')
    await updateStampCard(db, there.owner, { version: 0, enabled: true, goal: 12, maxValueMinor: 350, categoryIds: [there.coffee] }, NOON)
    const abroad: Actor = { ...sokha, tenantId: 'tenant-2' }
    expect(await mine(abroad)).toEqual({ stamps: 0, freeDrinks: 0 })
    cafe = there
    await expectApiError(() => order(abroad, lattes(1), true), 409, 'FREE_DRINK_GONE')
    const id = await collect(abroad, 9)
    expect(await mine(abroad)).toEqual({ stamps: 9, freeDrinks: 0 })
    expect(await getCustomerStampCard(db, sokha, id, NOON)).toMatchObject({ stamps: 0, freeDrinks: 1, orderStamps: 0 })
    cafe = here
    // Full at this cafe's number, not at its own.
    await setCard({ goal: 8 })
    expect(await mine(abroad)).toEqual({ stamps: 9, freeDrinks: 0 })
    // The database refuses an order or a category of another cafe.
    await expect(db.insert(stampEntries).values({ tenantId: TEST_TENANT, customerId: sokha.userId, kind: 'take_back', stamps: -1, orderId: id, at: NOON })).rejects.toThrow()
    await expectApiError(() => setCard({ categoryIds: [there.coffee] }), 422, 'STAMP_CATEGORY_NOT_AVAILABLE', ['categoryIds.0'])
    await expectBalanced()
  })
})

describe('deleting the account', () => {
  it('empties its cards in every cafe; what is left names nobody', async () => {
    const used = await collect(sokha, 12)
    const withFreeDrink = await complete(await order(sokha, lattes(1), true))
    await collect(sokha, 10)
    await deleteAccount(db, { id: sokha.userId, name: 'Sokha', email: 'x@example.com' } as never, { password: 'x' }, {
      verifyPassword: async () => true,
      cafesWithOrderInProgress: async () => [],
      noOrderInProgress: requireNoOrderInProgress(db, sokha.userId),
      cafeRequestErasure: [],
      orderAlertErasure: [],
      stampErasure: eraseStampsStatements(db, sokha.userId, NOON),
      orderPlacers: placersOf(db, sokha.userId),
      now: NOON,
    })
    expect(await db.$count(stampCards)).toBe(0)
    expect(await rewards(sokha)).toEqual(['taken_back', 'used'])
    expect((await history(sokha)).at(-1)).toBe('erase -2')
    // A refund later gives nobody a card again.
    await refund(used)
    expect(await rewards(sokha)).toEqual(['taken_back', 'used'])
    await refund(withFreeDrink)
    expect(await db.$count(stampCards)).toBe(0)
    expect(await rewards(sokha)).toEqual(['taken_back', 'taken_back'])
    await expectBalanced()
  })
})

describe('reports', () => {
  const DAY = '2026-09-28'
  const day = () => ({ branchId: cafe.branchId, from: DAY, to: DAY })
  const items = (over: Record<string, unknown> = {}) => parseInput(itemSalesQuerySchema, { ...day(), ...over })
  const lastLine = (csv: string) => csv.trimEnd().split('\r\n').at(-1)

  it('sales are what was paid; free drinks have their own row, so the items minus them are the total', async () => {
    await collect(sokha, 10)
    const id = await complete(await order(sokha, [line(cafe.latte), line(cafe.tea, 2)], true))
    const summary = await reportSummary(db, TEST_TENANT, day(), later(5))
    expect(summary).toMatchObject({ paid: { salesMinor: 3000 + 850, orders: 2 }, freeDrinks: { count: 1, amountMinor: 350 } })
    const sales = await itemSalesReport(db, TEST_TENANT, items(), later(5))
    expect(sales).toMatchObject({ totals: { salesMinor: 4200 }, freeDrinks: { paid: { count: 1, amountMinor: 350 }, refunded: { count: 0, amountMinor: 0 } } })
    expect(sales.totals.salesMinor - sales.freeDrinks!.paid.amountMinor).toBe(summary.paid.salesMinor)
    // An order's, not an item's: no row under a part of the items.
    expect((await itemSalesReport(db, TEST_TENANT, items({ search: 'tea' }), later(5))).freeDrinks).toBeNull()

    const history = await orderHistory(db, TEST_TENANT, parseInput(orderHistoryQuerySchema, { ...day(), sort: 'number', direction: 'asc' }), later(5))
    expect(history.orders.map(row => [row.totalMinor, row.freeDrinkMinor])).toEqual([[3000, null], [850, 350]])
    expect(await orderHistoryDetail(db, TEST_TENANT, id)).toMatchObject({ totalMinor: 850, freeDrinkMinor: 350 })

    expect(lastLine((await itemSalesExport(db, TEST_TENANT, items(), later(5))).csv)).toBe('Free drinks,Stamp card,1,-3.50,0.00')
    expect((await itemSalesExport(db, TEST_TENANT, items({ search: 'tea' }), later(5))).csv).not.toContain('Free drinks')
    expect((await summaryExport(db, TEST_TENANT, day(), later(5))).csv).toContain('Free drinks (not in sales),Stamp card,1,3.50,')
    expect(lastLine((await orderHistoryExport(db, TEST_TENANT, parseInput(orderHistoryQuerySchema, { ...day(), sort: 'number', direction: 'asc' }), later(5))).csv)).toMatch(/,8\.50,3\.50$/)
    expect((await reportMessage(db, TEST_TENANT, { kind: 'summary', query: day() }, { attachCsv: false }, later(5))).text).toContain('Free drinks: 1 ($3.50, not in sales)')
    expect((await reportMessage(db, TEST_TENANT, { kind: 'items', query: items() as never }, { attachCsv: false }, later(5))).text).toContain('Free drinks: 1 · −$3.50')

    await refund(id)
    expect(await itemSalesReport(db, TEST_TENANT, items(), later(20))).toMatchObject({ totals: { refundedMinor: 1200 }, freeDrinks: { refunded: { count: 1, amountMinor: 350 } } })
    expect(await reportSummary(db, TEST_TENANT, day(), later(20))).toMatchObject({ refunds: { amountMinor: 850 } })
  })

  it('an average order with a free one counts it, and a day of only free ones divides by nothing odd', async () => {
    await collect(sokha, 10, later(-60 * 24))
    await complete(await order(sokha, lattes(1), true))
    const summary = await reportSummary(db, TEST_TENANT, day(), later(5))
    expect(summary.paid).toEqual({ salesMinor: 3000, orders: 2, averageMinor: 1500 })
    expect(summary.payments.find(row => row.method === 'cash_usd')).toMatchObject({ orders: 2, amountMinor: 3000 })
  })

  it('a promotion\'s results don\'t count a free drink', async () => {
    await collect(sokha, 10)
    const promotion = await createPromotion(db, cafe.owner, {
      name: 'Coffee week', description: '', discount: { kind: 'percent', percent: 50 }, scope: 'menu', itemIds: [], categoryIds: [],
      branchIds: [cafe.branchId], startsOn: '2026-09-28', endsOn: null, posterId: null, publish: true,
    }, key(), NOON)
    await complete(await order(sokha, lattes(2), true))
    expect(await promotionResults(db, TEST_TENANT, promotion.id)).toMatchObject({ units: 2, discountMinor: 300, salesMinor: 300 })
  })
})

describe('pages opened before it (D338)', () => {
  it('a request that says nothing of it is priced and placed as before, and "off" is the same request', async () => {
    const quote = await getCheckoutQuote(db, TEST_TENANT, { branchId: cafe.branchId, lines: lattes(1) }, NOON)
    expect(quote).not.toHaveProperty('freeDrink')
    const body = { branchId: cafe.branchId, tableToken: null, lines: lattes(1), expectedTotalMinor: 300 }
    const same = key()
    const first = await placeOrder(db, sokha, parseInput(placeOrderSchema, body), same, NOON)
    expect(await placeOrder(db, sokha, parseInput(placeOrderSchema, { ...body, useFreeDrink: false }), same, NOON)).toEqual({ orderId: first.orderId, replayed: true })
    expect(await getOrder(db, sokha, first.orderId)).toMatchObject({ freeDrinkMinor: null, totalMinor: 300 })
  })
})
