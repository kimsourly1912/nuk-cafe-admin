import { and, eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/libsql'
import { beforeEach, describe, expect, it } from 'vitest'
import type { PlaceOrderInput } from '#shared/contracts/orders'
import { session as sessionTable, user } from '#server/db/tables'
import { updateBranchSettings } from '#server/features/branches'
import { deleteAccount } from '#server/features/identity'
import type { Actor, BranchActor, SessionUser } from '#server/features/identity'
import { createCategory, createItem, publishItem } from '#server/features/menu'
import { cancelOrderAtCounter, completeOrder, markOrderReady, payOrder } from '#server/features/orders/counter.service'
import { expireUnpaidOrders } from '#server/features/orders/expiry.service'
import { addGuestOrders } from '#server/features/orders/guest-orders.service'
import { placersOf } from '#server/features/orders/orders.repository'
import { orders } from '#server/features/orders/orders.schema'
import { cafesWithOrderInProgress, cancelMyOrder, getOrder, placeOrder, requireNoOrderInProgress } from '#server/features/orders/orders.service'
import { refundOrder } from '#server/features/orders/refund.service'
import { purgeDailyUsage } from '#server/features/platform'
import { DAILY_LIMITS } from '#server/features/platform/platform.rules'
import { usageDaily } from '#server/features/platform/platform.schema'
import type { UsageKind } from '#server/features/platform/platform.schema'
import { createTestDb, createUser, ensureTenant, insertBranch, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleavedBatch } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

/** The daily budgets of one customer in one cafe (D325): online orders and online cancellations. */

const OTHER = 'tenant-2'
const TODAY = '2026-09-28'
const at = (time: string, date = TODAY) => new Date(`${date}T${time}+07:00`)
const NOON = at('12:00:00')
const ALL_DAY = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 0, endMinute: 1440 }))
const key = () => crypto.randomUUID()

let db: Db
let sokha: string
let ours: Awaited<ReturnType<typeof cafe>>
let theirs: Awaited<ReturnType<typeof cafe>>

async function cafe(tenantId: string) {
  const owner: Actor = { userId: (await createUser(db)).id, tenantId, role: 'owner' }
  const branchId = newId()
  await insertBranch(db, { id: branchId, name: `Branch of ${tenantId}`, timezone: 'Asia/Phnom_Penh', tenantId })
  await updateBranchSettings(db, owner, branchId, { version: 1, hours: ALL_DAY })
  const category = await createCategory(db, owner, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })
  const draft = await createItem(db, owner, { categoryId: category.id, name: 'Iced Latte', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 250, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  const item = await publishItem(db, owner, draft.id, { version: draft.version })
  const cashier: BranchActor = { userId: (await createUser(db)).id, tenantId, role: 'member', branchId, branchRole: 'staff' }
  const input: PlaceOrderInput = { branchId, tableToken: null, lines: [{ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity: 1, note: null }], expectedTotalMinor: 250 }
  const customer = (userId = sokha): Actor => ({ userId, tenantId, role: 'customer' })
  return { tenantId, owner, branchId, cashier, input, customer }
}

const place = (on: Db = db, where = ours, now = NOON, who = where.customer(), idempotencyKey = key()) =>
  placeOrder(on, who, who.guest ? { ...where.input, guestName: 'Srey' } : where.input, idempotencyKey, now)
const cancel = (orderId: string, on: Db = db, now = NOON, who = ours.customer(), idempotencyKey = key()) =>
  cancelMyOrder(on, who, orderId, { version: 1 }, idempotencyKey, now)

/** The counts as if the customer had already done this today. */
const used = (kind: UsageKind, count: number, scopeId = sokha, tenantId = TEST_TENANT, day = TODAY) =>
  db.insert(usageDaily).values({ scope: 'customer', scopeId, tenantId, day, kind, count })

async function countOf(kind: UsageKind, scopeId = sokha, tenantId = TEST_TENANT, day = TODAY) {
  const [row] = await db.select({ count: usageDaily.count }).from(usageDaily)
    .where(and(eq(usageDaily.scopeId, scopeId), eq(usageDaily.tenantId, tenantId), eq(usageDaily.day, day), eq(usageDaily.kind, kind)))
  return row?.count ?? 0
}

/** Runs `meanwhile` after every check, right before the batch that writes. */
const beforeWrite = (meanwhile: () => Promise<unknown>) => interleavedBatch(db, sql => sql.startsWith('insert into "idempotency_keys"'), meanwhile)

async function guest() {
  const guestId = (await createUser(db)).id
  await db.update(user).set({ isAnonymous: true }).where(eq(user.id, guestId))
  const sessionId = newId()
  await db.insert(sessionTable).values({ id: sessionId, token: newId(), userId: guestId, expiresAt: new Date(Date.now() + 3600_000), createdAt: NOON, updatedAt: NOON })
  return { actor: { ...ours.customer(guestId), guest: true } as Actor, proof: { guestId, sessionId } }
}

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db)
  await ensureTenant(db, OTHER)
  sokha = (await createUser(db, 'sokha@example.com', 'Sokha Chan')).id
  ours = await cafe(TEST_TENANT)
  theirs = await cafe(OTHER)
})

describe('online orders of one day', () => {
  it('are 20 in a cafe: the 21st is refused in plain words, and nothing of it is stored', async () => {
    expect(DAILY_LIMITS).toEqual({ orders: 20, order_cancels: 5 })
    // Each one is paid at the counter, so only the day's limit can stop the next.
    for (let i = 0; i < 20; i++) {
      const { orderId } = await place()
      await payOrder(db, ours.cashier, orderId, { version: 1, method: 'cash_usd' }, key(), NOON)
    }
    await expectApiError(() => place(), 429, 'DAILY_LIMIT_REACHED', undefined, 'You\'ve reached today\'s limit for online orders at this cafe. It resets at midnight. The counter can still help you.')
    expect(await db.select().from(orders)).toHaveLength(20)
    expect(await countOf('orders')).toBe(20)
  })

  it('two at once for the last place: one wins', async () => {
    await used('orders', DAILY_LIMITS.orders - 1)
    await expectApiError(() => place(beforeWrite(() => place())), 429, 'DAILY_LIMIT_REACHED')
    expect(await db.select().from(orders)).toHaveLength(1)
    expect(await countOf('orders')).toBe(DAILY_LIMITS.orders)
  })

  it('a replay counts once, also when the limit is reached meanwhile', async () => {
    await used('orders', DAILY_LIMITS.orders - 1)
    const same = key()
    const first = await place(db, ours, NOON, ours.customer(), same)
    expect(await place(db, ours, NOON, ours.customer(), same)).toEqual({ orderId: first.orderId, replayed: true })
    expect(await countOf('orders')).toBe(DAILY_LIMITS.orders)
  })

  it('a refused or failed order counts nothing', async () => {
    await expectApiError(() => placeOrder(db, ours.customer(), { ...ours.input, expectedTotalMinor: 1 }, key(), NOON), 409, 'PRICES_CHANGED')
    await place()
    await place()
    await expectApiError(() => place(), 409, 'TOO_MANY_UNPAID_ORDERS')
    expect(await countOf('orders')).toBe(2)
  })

  it('start again at midnight in Phnom Penh, which is 17:00 UTC', async () => {
    await used('orders', DAILY_LIMITS.orders)
    await expectApiError(() => place(db, ours, new Date('2026-09-28T16:59:59Z')), 429, 'DAILY_LIMIT_REACHED')
    await place(db, ours, new Date('2026-09-28T17:00:00Z'))
    expect(await countOf('orders', sokha, TEST_TENANT, '2026-09-29')).toBe(1)
  })

  it('one cafe\'s counts never affect another cafe, nor another customer', async () => {
    await used('orders', DAILY_LIMITS.orders)
    await used('order_cancels', DAILY_LIMITS.order_cancels)
    const { orderId } = await place(db, theirs)
    await cancel(orderId, db, NOON, theirs.customer())
    expect([await countOf('orders', sokha, OTHER), await countOf('order_cancels', sokha, OTHER)]).toEqual([1, 1])
    await place(db, ours, NOON, ours.customer((await createUser(db)).id))
    expect(await countOf('orders')).toBe(DAILY_LIMITS.orders)
  })
})

describe('online cancellations of one day', () => {
  it('are 5 in a cafe: the next is refused in plain words and the order stays', async () => {
    for (let i = 0; i < 5; i++) await cancel((await place()).orderId)
    const { orderId } = await place()
    await expectApiError(() => cancel(orderId), 429, 'DAILY_LIMIT_REACHED', undefined, 'You\'ve reached today\'s limit for cancelling orders at this cafe. It resets at midnight. The counter can still cancel this order for you.')
    expect(await getOrder(db, ours.customer(), orderId)).toMatchObject({ status: 'awaiting_payment', version: 1 })
    expect(await countOf('order_cancels')).toBe(5)
  })

  it('two at once for the last place: one wins, and the other order stays', async () => {
    const [first, second] = [(await place()).orderId, (await place()).orderId]
    await used('order_cancels', DAILY_LIMITS.order_cancels - 1)
    await expectApiError(() => cancel(first, beforeWrite(() => cancel(second))), 429, 'DAILY_LIMIT_REACHED')
    expect([(await getOrder(db, ours.customer(), first)).status, (await getOrder(db, ours.customer(), second)).status]).toEqual(['awaiting_payment', 'cancelled'])
    expect(await countOf('order_cancels')).toBe(DAILY_LIMITS.order_cancels)
  })

  it('a replay counts once; one refused because the order was paid counts nothing', async () => {
    const same = key()
    const { orderId } = await place()
    await cancel(orderId, db, NOON, ours.customer(), same)
    expect((await cancel(orderId, db, NOON, ours.customer(), same)).status).toBe('cancelled')
    expect(await countOf('order_cancels')).toBe(1)

    const paid = (await place()).orderId
    await expectApiError(() => cancel(paid, beforeWrite(() => payOrder(db, ours.cashier, paid, { version: 1, method: 'cash_usd' }, key(), NOON))), 409, 'ORDER_NOT_CANCELLABLE')
    expect(await countOf('order_cancels')).toBe(1)
  })
})

describe('what never counts and is never stopped', () => {
  it('the counter takes payment for, cancels and refunds the orders of a customer over both limits', async () => {
    const [paid, unpaid] = [(await place()).orderId, (await place()).orderId]
    await db.delete(usageDaily)
    await used('orders', DAILY_LIMITS.orders)
    await used('order_cancels', DAILY_LIMITS.order_cancels)
    await expectApiError(() => place(), 429, 'DAILY_LIMIT_REACHED')
    await expectApiError(() => cancel(unpaid), 429, 'DAILY_LIMIT_REACHED')

    await payOrder(db, ours.cashier, paid, { version: 1, method: 'cash_usd' }, key(), NOON)
    await markOrderReady(db, ours.cashier, paid, { version: 2 }, key(), NOON)
    await completeOrder(db, ours.cashier, paid, { version: 3 }, key(), NOON)
    expect(await refundOrder(db, { ...ours.owner, branchId: ours.branchId }, paid, { version: 4, returnMethod: 'cash', note: 'Wrong drink' }, key(), NOON)).toMatchObject({ payment: { state: 'refunded' } })
    expect(await cancelOrderAtCounter(db, ours.cashier, unpaid, { version: 1, reason: 'customer_changed_mind', returnMethod: null, note: null }, key(), NOON)).toMatchObject({ status: 'cancelled' })
    expect([await countOf('orders'), await countOf('order_cancels')]).toEqual([DAILY_LIMITS.orders, DAILY_LIMITS.order_cancels])
  })

  it('an order that expires is not a cancellation', async () => {
    const { orderId } = await place()
    await expireUnpaidOrders(db, at('12:31:00'))
    expect((await getOrder(db, ours.customer(), orderId)).status).toBe('cancelled')
    expect(await countOf('order_cancels')).toBe(0)
  })
})

describe('a guest whose orders join an account (D317)', () => {
  it('brings its counts, in every cafe and for every day, so joining never starts the day again', async () => {
    const srey = await guest()
    await used('orders', 15)
    await used('orders', 5, srey.proof.guestId)
    await used('order_cancels', 2, srey.proof.guestId)
    await used('orders', 3, srey.proof.guestId, OTHER)
    await used('orders', 7, srey.proof.guestId, TEST_TENANT, '2026-09-27')
    const someone = (await createUser(db)).id
    await used('orders', 4, someone)

    await addGuestOrders(db, { accountId: sokha, guest: srey.proof })
    expect([await countOf('orders'), await countOf('order_cancels'), await countOf('orders', sokha, OTHER), await countOf('orders', sokha, TEST_TENANT, '2026-09-27')]).toEqual([20, 2, 3, 7])
    expect(await db.select().from(usageDaily).where(eq(usageDaily.scopeId, srey.proof.guestId))).toEqual([])
    expect(await countOf('orders', someone)).toBe(4)
    await expectApiError(() => place(), 429, 'DAILY_LIMIT_REACHED')
  })

  it('an order or a cancellation saved just after joining counts for the account', async () => {
    const srey = await guest()
    const { orderId } = await place(db, ours, NOON, srey.actor)
    await place(beforeWrite(() => addGuestOrders(db, { accountId: sokha, guest: srey.proof })), ours, NOON, srey.actor)
    expect([await countOf('orders'), await countOf('orders', srey.proof.guestId)]).toEqual([2, 0])

    const dara = await guest()
    const theirsToo = (await place(db, ours, NOON, dara.actor)).orderId
    // The order is the account's by then, so reading it back as the guest is 404; the cancellation is saved.
    await cancel(theirsToo, beforeWrite(() => addGuestOrders(db, { accountId: sokha, guest: dara.proof })), NOON, dara.actor).catch(() => undefined)
    expect((await getOrder(db, ours.customer(), theirsToo)).status).toBe('cancelled')
    expect([await countOf('order_cancels'), await countOf('order_cancels', dara.proof.guestId)]).toEqual([1, 0])
    expect((await getOrder(db, ours.customer(), orderId)).status).toBe('awaiting_payment')
  })
})

describe('the counts themselves', () => {
  it('go when the account is deleted, in every cafe; nobody else\'s', async () => {
    const someone = (await createUser(db)).id
    await used('orders', 2)
    await used('order_cancels', 1, sokha, OTHER)
    await used('orders', 4, someone)
    await deleteAccount(db, { id: sokha, name: 'Sokha Chan', email: 'sokha@example.com' } as SessionUser, { password: 'checked by Better Auth' }, {
      verifyPassword: async () => true,
      cafesWithOrderInProgress: () => cafesWithOrderInProgress(db, sokha),
      noOrderInProgress: requireNoOrderInProgress(db, sokha),
      cafeRequestErasure: [],
      orderAlertErasure: [],
      stampErasure: [],
      orderPlacers: placersOf(db, sokha),
    })
    expect(await db.select({ scopeId: usageDaily.scopeId, count: usageDaily.count }).from(usageDaily)).toEqual([{ scopeId: someone, count: 4 }])
  })

  it('are removed after 35 days, the oldest first, a bounded batch at a time', async () => {
    for (const day of ['2026-08-24', '2026-08-23', '2026-08-22', '2026-08-21', TODAY]) await used('orders', 1, sokha, TEST_TENANT, day)
    const days = async () => (await db.select({ day: usageDaily.day }).from(usageDaily)).map(row => row.day).sort()
    expect(await purgeDailyUsage(db, NOON, 2)).toBe(2)
    expect(await days()).toEqual(['2026-08-23', '2026-08-24', TODAY])
    // 24 August is exactly 35 days before 28 September: kept.
    expect(await purgeDailyUsage(db, NOON, 2)).toBe(1)
    expect(await days()).toEqual(['2026-08-24', TODAY])
  })

  it('cost no database round trip: placing takes 11 (one reads the stamp card, D348) and cancelling 4', async () => {
    let trips = 0
    const client = new Proxy((db as unknown as { $client: object }).$client, {
      get(target, name) {
        const value = Reflect.get(target, name)
        if (typeof value !== 'function') return value
        return (...args: unknown[]) => {
          if (name === 'execute' || name === 'batch') trips++
          return value.apply(target, args)
        }
      },
    })
    const counted = drizzle(client as never, { casing: 'snake_case' }) as unknown as Db
    const { orderId } = await place(counted)
    expect(trips).toBe(11)
    trips = 0
    await cancel(orderId, counted)
    expect(trips).toBe(4)
  })
})
