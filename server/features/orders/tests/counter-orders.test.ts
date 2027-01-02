import { and, count, eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createCounterOrderSchema, MAX_UNPAID_ORDERS, MAX_WAITING_UNCONFIRMED_ORDERS } from '#shared/contracts/orders'
import type { CreateCounterOrderInput } from '#shared/contracts/orders'
import type { ReportPeriodQuery } from '#shared/contracts/reports'
import { account, member, organization, session, user } from '#server/db/tables'
import { archiveTable, createTable, listOrderTables, pauseBranch, updateBranchSettings } from '#server/features/branches'
import type { Actor, BranchActor } from '#server/features/identity'
import { clearIdleGuests } from '#server/features/identity/guests.service'
import { branchAc, branchRoles } from '#server/features/identity/identity.permissions'
import { createCategory, createItem, createPromotion, publishItem, setSoldOut, updateItem } from '#server/features/menu'
import type { MenuItem } from '#shared/contracts/menu-items'
import { newOrderMessage, paymentMessage } from '#server/features/notifications/notifications.messages'
import { cancelOrderAtCounter, completeOrder, getCounterOrder, getCounterOrderHistory, listCounterQueue, markOrderReady, payOrder } from '#server/features/orders/counter.service'
import { expireUnpaidOrders } from '#server/features/orders/expiry.service'
import { orderAlert } from '#server/features/orders/orders.events'
import { countWaitingForBuyer } from '#server/features/orders/orders.repository'
import { orderEvents, orders } from '#server/features/orders/orders.schema'
import { customersOrderingSince, getOrder, listMyOrders, paidOrderCounts, placeCounterOrder, placeOrder } from '#server/features/orders/orders.service'
import { orderHistory, orderHistoryDetail, reportSummary } from '#server/features/orders/reports.service'
import { auditEvents, outboxMessages, usageDaily } from '#server/features/platform/platform.schema'
import { askApi, cafeRoutes, stubApiServer } from '#server/tests/support/api-handler'
import type { TestSession } from '#server/tests/support/api-handler'
import { addBranchStaff, createAdmin, createTestDb, createUser, ensureTenant, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleavedBatch } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import * as v from 'valibot'

// Orders staff make at the counter (D340), with the real menu, branches, plans and migrations.

let db: Db
vi.mock('#server/utils/db', () => ({ useDb: () => db }))

const OTHER = 'tenant-2'
const WALK_IN = `walk-in-${TEST_TENANT}`
const at = (time: string) => new Date(`2026-09-28T${time}:00+07:00`)
const NOON = at('12:00')
/** Open 07:00 to 21:00 every day. */
const HOURS = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 420, endMinute: 1260 }))
const qr = { secret: 'test-qr-secret-that-is-long-enough', baseUrl: 'https://cafe.example' }
const key = () => crypto.randomUUID()

interface Cafe { tenantId: string, owner: Actor, branchId: string, secondBranchId: string, cashier: BranchActor, item: MenuItem }
let ours: Cafe
let theirs: Cafe

async function cafe(tenantId: string): Promise<Cafe> {
  const owner: Actor = { userId: (await createAdmin(db, undefined, tenantId)).userId, tenantId, role: 'owner' }
  const branch = async (name: string) => {
    const id = newId()
    await insertBranch(db, { id, name, timezone: 'Asia/Phnom_Penh', tenantId })
    await updateBranchSettings(db, owner, id, { version: 1, hours: HOURS })
    return id
  }
  const [branchId, secondBranchId] = [await branch('Riverside'), await branch('Airport')]
  const category = await createCategory(db, owner, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })
  const draft = await createItem(db, owner, { categoryId: category.id, name: 'Iced Latte', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 250, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  const item = await publishItem(db, owner, draft.id, { version: draft.version })
  return { tenantId, owner, branchId, secondBranchId, cashier: await worker('staff', branchId, tenantId, 'Dara Cashier'), item }
}

async function worker(branchRole: 'manager' | 'staff', branchId: string, tenantId = TEST_TENANT, name = 'Test User'): Promise<BranchActor> {
  const { id } = await createUser(db, undefined, name)
  await addBranchStaff(db, branchId, id, branchRole, tenantId)
  return { userId: id, tenantId, role: 'customer', branchId, branchRole }
}

const input = (over: Partial<CreateCounterOrderInput> = {}, where = ours): CreateCounterOrderInput =>
  ({ tableId: null, customerName: null, lines: [{ itemId: where.item.id, variationId: where.item.variations[0]!.id, modifierIds: [], quantity: 1, note: null }], expectedTotalMinor: 250, expectedUnitPricesMinor: [250], ...over })
const create = async (over: Partial<CreateCounterOrderInput> = {}, options: { who?: BranchActor, now?: Date, key?: string, on?: Db } = {}) =>
  placeCounterOrder(options.on ?? db, options.who ?? ours.cashier, input(over), options.key ?? key(), options.now ?? NOON)
const online = (who: Actor, now = NOON) =>
  placeOrder(db, who, { branchId: ours.branchId, tableToken: null, lines: input().lines, expectedTotalMinor: 250, ...(who.guest ? { guestName: 'Srey' } : {}) }, key(), now)
const row = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0]!
const total = async (table: typeof orders | typeof user | typeof usageDaily | typeof outboxMessages) => (await db.select({ n: count() }).from(table))[0]!.n
/** Another request's write just before the order is saved, after every check has passed. */
const beforeSave = (meanwhile: () => Promise<unknown>) => interleavedBatch(db, sql => sql.startsWith('insert into "idempotency_keys"'), meanwhile)

beforeEach(async () => {
  db = await createTestDb()
  for (const tenantId of [TEST_TENANT, OTHER]) {
    await ensureTenant(db, tenantId)
    await setPlan(db, 'business', { tenantId })
  }
  ours = await cafe(TEST_TENANT)
  theirs = await cafe(OTHER)
})

describe('an order made at the counter', () => {
  it('is priced and numbered like any other, belongs to the walk-in account, and keeps who made it', async () => {
    const before = await online({ userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' })
    const { orderId, replayed } = await create()
    expect(replayed).toBe(false)
    expect(await getCounterOrder(db, ours.cashier, orderId)).toMatchObject({
      pickupNumber: (await row(before.orderId)).pickupNumber + 1, status: 'awaiting_payment', orderType: 'pickup', totalMinor: 250,
      customer: { name: '' }, madeAtCounter: true, note: null, paymentDueAt: at('12:30').toISOString(),
    })
    expect(await row(orderId)).toMatchObject({ customerId: WALK_IN, placedBy: ours.cashier.userId, guestName: null, source: null })
    expect(await getCounterOrder(db, ours.cashier, before.orderId)).toMatchObject({ madeAtCounter: false })
    const [event] = await db.select().from(orderEvents).where(eq(orderEvents.orderId, orderId))
    expect(event).toMatchObject({ actorId: ours.cashier.userId, fromStatus: null, toStatus: 'awaiting_payment' })
    const audit = await db.select().from(auditEvents).where(and(eq(auditEvents.tenantId, TEST_TENANT), eq(auditEvents.action, 'orders.order.create')))
    expect(audit).toMatchObject([{ actorId: ours.cashier.userId, targetType: 'order', targetId: orderId, branchId: ours.branchId }])
  })

  it('keeps a typed name, and a name of invisible characters is no name', async () => {
    const parsed = (customerName: string | null | undefined) => v.parse(createCounterOrderSchema, { ...input(), customerName }).customerName
    expect(parsed(' \u200BSrey Mom\u200B ')).toBe('Srey Mom')
    for (const none of ['', '  ', '\u200B\u200B', null, undefined]) expect(parsed(none)).toBeNull()
    expect(() => parsed('a'.repeat(41))).toThrow()
    // Left out it reads exactly as before D345: the same request sent again after a release keeps its fingerprint.
    const { customerName: _, ...unnamed } = input()
    expect(Object.entries(v.parse(createCounterOrderSchema, unnamed))).toEqual(Object.entries(input()))
    const { orderId } = await create({ customerName: 'Srey Mom' })
    expect(await getCounterOrder(db, ours.cashier, orderId)).toMatchObject({ customer: { name: 'Srey Mom' } })
    // The walk-in account serves every order: it never takes a name.
    expect((await db.select().from(user).where(eq(user.id, WALK_IN)))[0]!.name).toBe('Customer')
  })

  it('takes one note for the whole order, and the same key with another note isn\'t the same order (D345)', async () => {
    const note = (value: unknown) => v.parse(createCounterOrderSchema, { ...input(), note: value }).note
    expect(note('  less ice\nno straw ')).toBe('less ice\nno straw')
    expect(() => note('a'.repeat(201))).toThrow()
    const sameKey = key()
    const { orderId } = await create({ note: 'Less ice' }, { key: sameKey })
    expect(await getCounterOrder(db, ours.cashier, orderId)).toMatchObject({ note: 'Less ice', lines: [{ note: null }] })
    expect(await create({ note: 'Less ice' }, { key: sameKey })).toEqual({ orderId, replayed: true })
    await expectApiError(() => create({ note: 'No ice' }, { key: sameKey }), 422, 'IDEMPOTENCY_MISMATCH')
  })

  it('gets a promotion\'s price, as a customer does, and no body can name a price', async () => {
    await createPromotion(db, ours.owner, { name: 'Lunch', description: '', discount: { kind: 'percent', percent: 20 }, scope: 'menu', itemIds: [], categoryIds: [], branchIds: [ours.branchId], startsOn: '2026-09-28', endsOn: null, posterId: null, publish: true }, key(), NOON)
    await expectApiError(() => create(), 409, 'PRICES_CHANGED')
    await expectApiError(() => create({ expectedTotalMinor: 100, expectedUnitPricesMinor: [100] }), 409, 'PRICES_CHANGED')
    const { orderId } = await create({ expectedTotalMinor: 200, expectedUnitPricesMinor: [200] })
    expect((await row(orderId)).totalMinor).toBe(200)
    expect(() => v.parse(createCounterOrderSchema, { ...input(), discountMinor: 50 })).toThrow()
  })

  it('is paid, made and completed by the same person, and the history shows each step', async () => {
    const { orderId } = await create({ customerName: 'Srey Mom' })
    await payOrder(db, ours.cashier, orderId, { version: 1, method: 'cash_usd' }, key(), at('12:01'))
    const manager = await worker('manager', ours.branchId, TEST_TENANT, 'Sophea Manager')
    await markOrderReady(db, manager, orderId, { version: 2 }, key(), at('12:05'))
    await completeOrder(db, ours.cashier, orderId, { version: 3 }, key(), at('12:06'))
    const dara = { kind: 'staff', name: 'Dara Cashier' }
    const sophea = { kind: 'staff', name: 'Sophea Manager' }
    expect((await getCounterOrderHistory(db, ours.cashier, orderId)).timeline.map(step => step.by)).toEqual([dara, dara, sophea, dara])
    const detail = await orderHistoryDetail(db, TEST_TENANT, orderId)
    expect(detail).toMatchObject({ madeAtCounter: true, customerFirstName: 'Srey' })
    expect(detail.timeline.map(event => event.by)).toEqual([dara, dara, sophea, dara])
  })

  it('left unpaid, it\'s cancelled after 30 minutes by the system', async () => {
    const { orderId } = await create()
    await expireUnpaidOrders(db, at('12:29'))
    expect((await row(orderId)).status).toBe('awaiting_payment')
    await expireUnpaidOrders(db, at('12:31'))
    expect((await row(orderId)).status).toBe('cancelled')
    expect((await getCounterOrderHistory(db, ours.cashier, orderId)).timeline.at(-1)).toMatchObject({ by: { kind: 'system' } })
  })
})

describe('the table', () => {
  const table = (where: Cafe, branchId: string, label: string) => createTable(db, where.owner, branchId, { label, area: null, seats: 2 }, qr)

  it('is an active one of this branch: another branch\'s, another cafe\'s, an archived or a made-up one is refused', async () => {
    const t10 = await table(ours, ours.branchId, 'T10')
    const t2 = await table(ours, ours.branchId, 'T2')
    const archived = await table(ours, ours.branchId, 'T3')
    await archiveTable(db, ours.owner, ours.branchId, archived.id, { version: archived.version }, qr)
    const elsewhere = await table(ours, ours.secondBranchId, 'T4')
    const foreign = await table(theirs, theirs.branchId, 'T5')

    expect(await listOrderTables(db, TEST_TENANT, ours.branchId)).toEqual([{ id: t2.id, label: 'T2', area: null }, { id: t10.id, label: 'T10', area: null }])
    expect(await listOrderTables(db, OTHER, ours.branchId)).toEqual([])
    for (const tableId of [archived.id, elsewhere.id, foreign.id, newId()]) {
      await expectApiError(() => create({ tableId }), 409, 'TABLE_UNAVAILABLE', undefined, 'This table can\'t be used any more. Choose another table or pickup.')
    }
    expect(await total(orders)).toBe(0)
    expect(await row((await create({ tableId: t2.id })).orderId)).toMatchObject({ orderType: 'dine_in', tableId: t2.id, tableLabel: 'T2' })
  })

  it('archived after the checks, it stops the order', async () => {
    const t1 = await table(ours, ours.branchId, 'T1')
    await expectApiError(() => create({ tableId: t1.id }, { on: beforeSave(() => archiveTable(db, ours.owner, ours.branchId, t1.id, { version: t1.version }, qr)) }), 409, 'TABLE_UNAVAILABLE')
    expect(await total(orders)).toBe(0)
  })
})

describe('when it can be made', () => {
  const customer = async (): Promise<Actor> => ({ userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' })

  it('not while the branch is closed', async () => {
    for (const closed of [at('06:59'), at('21:00')]) await expectApiError(() => create({}, { now: closed }), 409, 'ORDERING_CLOSED')
    await updateBranchSettings(db, ours.owner, ours.branchId, { version: 2, hours: [] })
    await expectApiError(() => create(), 409, 'ORDERING_CLOSED')
  })

  it('in the last 15 minutes before closing, when a customer\'s is refused', async () => {
    const last = at('20:59')
    await expectApiError(async () => online(await customer(), last), 409, 'ORDERING_CLOSED')
    expect(await create({}, { now: last })).toMatchObject({ replayed: false })
  })

  it('while online orders are paused, also when the pause starts during it', async () => {
    const pause = () => pauseBranch(db, ours.cashier, ours.branchId, { for: '15m', reason: null }, NOON)
    expect(await create({}, { on: beforeSave(pause) })).toMatchObject({ replayed: false })
    await expectApiError(async () => online(await customer()), 409, 'ORDERING_CLOSED')
    expect(await create()).toMatchObject({ replayed: false })
  })

  it('not for what is sold out, before or during it, nor at another price', async () => {
    const soldOut = (is: boolean) => setSoldOut(db, ours.cashier, { variationIds: [ours.item.variations[0]!.id], soldOut: is })
    await expectApiError(() => create({}, { on: beforeSave(() => soldOut(true)) }), 409, 'ORDER_NOT_ORDERABLE')
    await expectApiError(() => create(), 409, 'ORDER_NOT_ORDERABLE')
    await soldOut(false)
    await expectApiError(() => create({}, { on: beforeSave(() => updateItem(db, ours.owner, ours.item.id, { version: ours.item.version, variations: [{ valueIds: [], priceMinor: 400, status: 'active' }] })) }), 409, 'PRICES_CHANGED')
    await expectApiError(() => create(), 409, 'PRICES_CHANGED')
    expect(await total(orders)).toBe(0)
  })

  it('not at a branch the plan locks, also when the plan shrinks during it', async () => {
    const atSecond = await worker('staff', ours.secondBranchId)
    const shrink = () => setPlan(db, 'free')
    await expectApiError(() => create({}, { who: atSecond, now: NOON, on: beforeSave(shrink) }), 403, 'BRANCH_LOCKED')
    await expectApiError(() => create({}, { who: atSecond }), 403, 'BRANCH_LOCKED')
    expect(await create()).toMatchObject({ replayed: false })
  })
})

describe('one order for one request', () => {
  it('a lost answer and a double tap: the same key gives the same order, also after prices changed', async () => {
    const k = key()
    const first = await create({}, { key: k })
    expect(await create({}, { key: k })).toEqual({ orderId: first.orderId, replayed: true })
    await updateItem(db, ours.owner, ours.item.id, { version: ours.item.version, variations: [{ valueIds: [], priceMinor: 400, status: 'active' }] })
    expect(await create({}, { key: k })).toEqual({ orderId: first.orderId, replayed: true })
    await expectApiError(() => create({ customerName: 'Someone else' }, { key: k }), 422, 'IDEMPOTENCY_MISMATCH')
    expect(await total(orders)).toBe(1)

    const both = key()
    const second = { expectedTotalMinor: 400, expectedUnitPricesMinor: [400] }
    let inner: { orderId: string } | undefined
    const outer = await create(second, { key: both, on: beforeSave(async () => {
      inner = await create(second, { key: both })
    }) })
    expect(outer).toEqual({ orderId: inner!.orderId, replayed: true })
    expect(await total(orders)).toBe(2)
  })

  it('the key belongs to the branch: the same one elsewhere is another request', async () => {
    const k = key()
    await create({}, { key: k })
    await expectApiError(() => create({}, { key: k, who: { ...ours.cashier, branchId: ours.secondBranchId } }), 422, 'IDEMPOTENCY_MISMATCH')
  })

  it('two cashiers at once, for the cafe\'s first order ever: two orders, two numbers, one walk-in account', async () => {
    const colleague = await worker('staff', ours.branchId)
    let second: { orderId: string } | undefined
    const first = await create({}, { on: beforeSave(async () => {
      second = await create({}, { who: colleague })
    }) })
    const rows = [await row(first.orderId), await row(second!.orderId)]
    expect(rows.map(order => order.pickupNumber).sort()).toEqual([1, 2])
    expect(rows.map(order => order.customerId)).toEqual([WALK_IN, WALK_IN])
    expect(rows.map(order => order.placedBy)).toEqual([ours.cashier.userId, colleague.userId])
    expect(await db.select({ n: count() }).from(user).where(eq(user.id, WALK_IN))).toEqual([{ n: 1 }])
  })

  it('a minute that turned meanwhile doesn\'t refuse it (D335)', async () => {
    const wait = () => new Promise(resolve => setTimeout(resolve, 30))
    expect(await create({}, { now: new Date(NOON.getTime() + 59_999), on: beforeSave(wait) })).toMatchObject({ replayed: false })
    expect(await total(orders)).toBe(1)
  })
})

describe('the customer limits', () => {
  it('neither apply to it nor are used up by it', async () => {
    const many = MAX_WAITING_UNCONFIRMED_ORDERS + 1
    for (let i = 0; i < many; i++) await create({ customerName: i % 2 ? 'Srey' : null })
    expect(many).toBeGreaterThan(MAX_UNPAID_ORDERS)
    expect(await total(orders)).toBe(many)
    // Every place for guests is still free, nobody's day was counted, and the cashier's own orders aren't held up.
    expect(await countWaitingForBuyer(db, TEST_TENANT, ours.branchId, 'nobody', NOON)).toBe(0)
    expect(await total(usageDaily)).toBe(0)
    const guestId = (await createUser(db)).id
    await db.update(user).set({ isAnonymous: true, emailVerified: false }).where(eq(user.id, guestId))
    await db.insert(session).values({ id: newId(), token: newId(), userId: guestId, expiresAt: new Date(Date.now() + 3600_000), createdAt: NOON, updatedAt: NOON })
    expect(await online({ userId: guestId, tenantId: TEST_TENANT, role: 'customer', guest: true })).toMatchObject({ replayed: false })
    for (let i = 0; i < MAX_UNPAID_ORDERS; i++) await online({ userId: ours.cashier.userId, tenantId: TEST_TENANT, role: 'customer' })
  }, 20_000)
})

describe('whose order it is', () => {
  it('nobody\'s: it\'s in no one\'s own orders, the cashier\'s included', async () => {
    const { orderId } = await create()
    const cashier: Actor = { userId: ours.cashier.userId, tenantId: TEST_TENANT, role: 'customer' }
    await expectApiError(() => getOrder(db, cashier, orderId), 404, 'NOT_FOUND')
    expect(await listMyOrders(db, cashier, { page: 1, pageSize: 20 } as never)).toMatchObject({ inProgress: [] })
  })

  it('the walk-in account can\'t sign in, isn\'t a member, and each cafe has its own', async () => {
    await create()
    await placeCounterOrder(db, theirs.cashier, input({}, theirs), key(), NOON)
    const accounts = await db.select().from(user).where(eq(user.isAnonymous, true))
    expect(accounts.map(one => one.id).sort()).toEqual([WALK_IN, `walk-in-${OTHER}`])
    for (const one of accounts) {
      expect(one).toMatchObject({ banned: true, banExpires: null, emailVerified: false })
      expect(one.email).toMatch(/^walk-in-.+@walk-in\.invalid$/)
      expect(await db.select().from(account).where(eq(account.userId, one.id))).toEqual([])
      expect(await db.select().from(member).where(eq(member.userId, one.id))).toEqual([])
    }
  })

  it('another cafe and another branch never see it', async () => {
    const { orderId } = await create()
    await expectApiError(() => getCounterOrder(db, theirs.cashier, orderId), 404, 'NOT_FOUND')
    await expectApiError(() => getCounterOrder(db, { ...ours.cashier, branchId: ours.secondBranchId }, orderId), 404, 'NOT_FOUND')
    expect((await listCounterQueue(db, theirs.cashier, NOON)).orders).toEqual([])
    // Another cafe's item can't be sold here.
    await expectApiError(() => create({ lines: input({}, theirs).lines }), 409, 'ORDER_NOT_ORDERABLE')
  })

  it('the cleanup of idle guests leaves the walk-in account and the typed names', async () => {
    const { orderId } = await create({ customerName: 'Srey Mom' })
    await db.update(orders).set({ status: 'completed' }).where(eq(orders.id, orderId))
    await db.update(user).set({ createdAt: at('00:00'), updatedAt: at('00:00') }).where(eq(user.id, WALK_IN))
    const aYearOn = new Date('2027-09-28T05:00:00Z')
    expect(await clearIdleGuests(db, { now: aYearOn, orderedSince: (ids, since) => customersOrderingSince(db, ids, since) })).toEqual({ emptied: 0, kept: 0 })
    expect((await db.select().from(user).where(eq(user.id, WALK_IN)))[0]).toMatchObject({ name: 'Customer', anonymizedAt: null })
    expect((await row(orderId)).guestName).toBe('Srey Mom')
  })

  it('a staff member\'s account can\'t be removed while an order names it', async () => {
    const { orderId } = await create()
    await expect(db.delete(user).where(eq(user.id, ours.cashier.userId))).rejects.toThrow()
    expect((await row(orderId)).placedBy).toBe(ours.cashier.userId)
  })
})

describe('reports, the plan and Telegram', () => {
  const day = { from: '2026-09-28', to: '2026-09-28' }
  const query = (): ReportPeriodQuery => ({ branchId: ours.branchId, ...day })

  it('count its sale, and its cancellations as the cafe\'s', async () => {
    const paid = await create()
    await payOrder(db, ours.cashier, paid.orderId, { version: 1, method: 'cash_usd' }, key(), at('12:01'))
    const cancelled = await create()
    await cancelOrderAtCounter(db, ours.cashier, cancelled.orderId, { version: 1, reason: 'customer_changed_mind', returnMethod: null, note: null }, key(), at('12:02'))
    const summary = await reportSummary(db, TEST_TENANT, query(), at('13:00'))
    expect(summary.cancelledUnpaid).toEqual({ customer: 0, cafe: 1, system: 0 })
    expect(JSON.stringify(summary)).toContain('250')
    const history = await orderHistory(db, TEST_TENANT, { ...query(), page: 1, pageSize: 20, sort: 'placed', direction: 'desc' } as never, at('13:00'))
    expect(history.orders.map(order => order.madeAtCounter)).toEqual([true, true])
    expect(await paidOrderCounts(db, [TEST_TENANT, OTHER], at('00:00'))).toEqual(new Map([[TEST_TENANT, 1], [OTHER, 0]]))
  })

  it('the alerts say "Counter order", a customer\'s keep their words', async () => {
    const { orderId } = await create()
    expect((await db.select().from(outboxMessages).where(eq(outboxMessages.kind, 'orders.placed'))).map(message => message.payload)).toEqual([{ orderId }])
    const url = 'https://cafe.example/c/nuk'
    expect(newOrderMessage((await orderAlert(db, TEST_TENANT, orderId))!, url).html).toMatch(/^🧾 <b>Counter order #001 · Riverside<\/b>\nPickup\n/)
    await payOrder(db, ours.cashier, orderId, { version: 1, method: 'cash_usd' }, key(), at('12:01'))
    expect(paymentMessage((await orderAlert(db, TEST_TENANT, orderId))!, url).html).toMatch(/^✅ <b>Paid · Counter order #001 · Riverside<\/b>\n/)
    const theirsOnline = await online({ userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' })
    expect(newOrderMessage((await orderAlert(db, TEST_TENANT, theirsOnline.orderId))!, url).html).toMatch(/^🧾 <b>New order #002 /)
  })
})

describe('who may, asked through the route', () => {
  let current: TestSession | null
  let sent: ReturnType<typeof vi.fn>
  const signIn = (id: string) => {
    current = { user: { id, email: `${id}@example.com`, name: 'X', role: 'customer', emailVerified: true }, session: { id: `session-${id}`, createdAt: new Date() } }
  }
  const ask = (name: 'create' | 'tables', options: { branchId?: string, slug?: string, body?: unknown } = {}) =>
    askApi(cafeRoutes.find(entry => entry.name === `counter.orders.${name}`)!, { slug: options.slug ?? TEST_TENANT, branchId: options.branchId ?? ours.branchId, body: options.body ?? input() })

  beforeEach(async () => {
    // The route asks the database for the time: open around the clock.
    await updateBranchSettings(db, ours.owner, ours.branchId, { version: 2, hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 0, endMinute: 1440 })) })
    await stubApiServer({ db: () => db, session: () => current })
    sent = vi.fn()
    vi.stubGlobal('sendOrderEventsNow', sent)
  })
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('owner, manager and cashier, each only where they work', async () => {
    const manager = await worker('manager', ours.branchId)
    for (const id of [ours.owner.userId, manager.userId, ours.cashier.userId]) {
      signIn(id)
      const made = await ask('create')
      expect(made).toMatchObject({ status: 201, body: { madeAtCounter: true, totalMinor: 250 } })
      expect(await row((made.body as { id: string }).id)).toMatchObject({ placedBy: id })
      expect(await ask('tables')).toMatchObject({ status: 200, body: [] })
    }
    for (const id of [manager.userId, ours.cashier.userId]) {
      signIn(id)
      for (const name of ['create', 'tables'] as const) {
        expect((await ask(name, { branchId: ours.secondBranchId })).status).toBe(404)
        expect((await ask(name, { branchId: theirs.branchId })).status).toBe(404)
      }
    }
    signIn(ours.owner.userId)
    expect((await ask('create', { branchId: theirs.branchId })).status).toBe(404)
    expect((await ask('create', { slug: OTHER, branchId: theirs.branchId })).status).toBe(404)
    expect(await total(orders)).toBe(3)
    // Each told the outbox's listeners at once, as a customer's order does.
    expect(sent.mock.calls.map(call => call[2])).toEqual(['orders.placed', 'orders.placed', 'orders.placed'])
  })

  it('nobody else: a customer, a platform admin, or a signed-out visitor', async () => {
    signIn((await createUser(db)).id)
    expect((await ask('create')).status).toBe(404)
    current!.user.role = 'superadmin'
    expect((await ask('create')).status).toBe(404)
    current = null
    expect((await ask('create')).status).toBe(401)
    expect(await total(orders)).toBe(0)
  })

  it('not a role without the permission to create, whatever else it may do with orders', async () => {
    const { statements } = branchRoles.staff
    const without = branchAc.newRole({ ...statements, order: statements.order.filter(action => action !== 'create') })
    const replaced = vi.spyOn(branchRoles.staff, 'authorize').mockImplementation(without.authorize as never)
    try {
      signIn(ours.cashier.userId)
      for (const name of ['create', 'tables'] as const) expect(await ask(name)).toMatchObject({ status: 403, code: 'FORBIDDEN' })
      expect(await total(orders)).toBe(0)
    }
    finally {
      replaced.mockRestore()
    }
  })

  it('a paused cafe refuses it', async () => {
    signIn(ours.owner.userId)
    await db.update(organization).set({ status: 'suspended' }).where(eq(organization.id, TEST_TENANT))
    expect(await ask('create')).toMatchObject({ status: 403, code: 'TENANT_SUSPENDED' })
    expect(await total(orders)).toBe(0)
  })
})
