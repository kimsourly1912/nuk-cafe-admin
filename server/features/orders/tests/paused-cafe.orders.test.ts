import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { updateBranchSettings } from '#server/features/branches'
import type { Actor, BranchActor } from '#server/features/identity'
import { createCategory, createItem, publishItem } from '#server/features/menu'
import { auditEvents, idempotencyKeys } from '#server/features/platform/platform.schema'
import type { BakongAnswer, BakongClient } from '#server/features/orders/bakong'
import { cancelOrderAtCounter, completeOrder, getCounterOrder, listCounterQueue, listFinishedToday, markOrderReady, payOrder } from '#server/features/orders/counter.service'
import { expireUnpaidOrders } from '#server/features/orders/expiry.service'
import { checkKhqrCharge } from '#server/features/orders/khqr-check.service'
import { recoverKhqrPayments } from '#server/features/orders/khqr-recovery.service'
import { createKhqrCharge, saveKhqrSettings } from '#server/features/orders/khqr.service'
import { counterPayments, orders } from '#server/features/orders/orders.schema'
import { cancelMyOrder, getOrder, listMyOrders, placeOrder } from '#server/features/orders/orders.service'
import { refundOrder } from '#server/features/orders/refund.service'
import { resumeTenant, suspendTenant } from '#server/features/tenants'
import { createAdmin, createTestDb, createUser, ensureTenant, insertBranch, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

// A cafe the platform paused (D320) takes no new order, and its staff take the ones it has to their
// end. The pause is committed by the real service, in the middle of each command where the race
// matters; which routes get this far is server/tests/paused-cafe.test.ts.

let db: Db
let owner: Actor
let ownerAtCounter: BranchActor
let cashier: BranchActor
let colleague: BranchActor
let customer: Actor
let branchId: string
let lines: { itemId: string, variationId: string, modifierIds: string[], quantity: number, note: null }[]
let version: number

const platform = { userId: 'superadmin-1', requestId: 'req-1' }
/** Monday 2026-09-28, local time in Phnom Penh (UTC+7). */
const monday = (hhmm: string) => new Date(`2026-09-28T${hhmm}:00+07:00`)
const key = () => crypto.randomUUID()

async function pause() {
  await suspendTenant(db, platform, TEST_TENANT, { version: version++, reason: 'Unpaid invoice' })
}
async function resume() {
  await resumeTenant(db, platform, TEST_TENANT, { version: version++ })
}
const place = (on: Db = db, k = key(), at = monday('12:00')) => placeOrder(on, customer, { branchId, tableToken: null, lines, expectedTotalMinor: 875 }, k, at)
const pay = (id: string, who = cashier, on: Db = db) => payOrder(on, who, id, { version: 1, method: 'cash_usd' }, key(), monday('12:05'))
const paymentsOf = (id: string) => db.select().from(counterPayments).where(eq(counterPayments.orderId, id))
const statusOf = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0]!.status

function bakong(answer: () => BakongAnswer | Promise<BakongAnswer>): BakongClient {
  return { checkByMd5: async () => answer() }
}
const paidAnswer = (): BakongAnswer => ({ kind: 'paid', transaction: { hash: 'hash-1', fromAccountId: 'customer@abaa', toAccountId: 'nukcafe@aclb', currency: 'USD', amount: 8.75, externalRef: '100FT1', createdAt: monday('12:03') } })

beforeEach(async () => {
  db = await createTestDb()
  version = 1
  await ensureTenant(db, TEST_TENANT)
  owner = { userId: (await createAdmin(db)).userId, tenantId: TEST_TENANT, role: 'owner' }
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh', status: 'active' })
  await updateBranchSettings(db, owner, branchId, { version: 1, hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 420, endMinute: 1260 })) })
  const category = await createCategory(db, owner, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })
  const draft = await createItem(db, owner, { categoryId: category.id, name: 'Iced Latte', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 875, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  const item = await publishItem(db, owner, draft.id, { version: draft.version })
  lines = [{ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity: 1, note: null }]
  customer = { userId: (await createUser(db, 'sokha@example.com', 'Sokha Chan')).id, tenantId: TEST_TENANT, role: 'customer' }
  const staff = async (name: string): Promise<BranchActor> => ({ userId: (await createUser(db, `${name}@example.com`, name)).id, tenantId: TEST_TENANT, role: 'customer', branchId, branchRole: 'staff' })
  cashier = await staff('sophea')
  colleague = await staff('dara')
  ownerAtCounter = { ...owner, branchId }
  await saveKhqrSettings(db, owner, { version: 0, enabled: true, accountId: 'nukcafe@aclb', merchantName: 'NUK Cafe', merchantCity: 'Phnom Penh', currencies: ['USD', 'KHR'] }, monday('09:00'))
})

describe('new orders', () => {
  it('a pause while the order is being placed lets nothing through; the same key places one after Resume', async () => {
    const k = key()
    await expectApiError(() => place(interleaved(db, pause), k), 403, 'TENANT_SUSPENDED')
    expect(await db.select().from(orders)).toHaveLength(0)
    expect(await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, k))).toHaveLength(0)
    await resume()
    const { orderId, replayed } = await place(db, k)
    expect(replayed).toBe(false)
    expect(await place(db, k)).toEqual({ orderId, replayed: true })
  })

  it('pause, resume, pause again: refused each time, whoever orders', async () => {
    for (let round = 0; round < 2; round++) {
      await pause()
      await expectApiError(() => place(), 403, 'TENANT_SUSPENDED')
      await expectApiError(() => placeOrder(db, owner, { branchId, tableToken: null, lines, expectedTotalMinor: 875 }, key(), monday('12:00')), 403, 'TENANT_SUSPENDED')
      await resume()
      await place()
    }
    expect(await db.select().from(orders)).toHaveLength(2)
  })
})

describe('the counter finishes what was there', () => {
  it('takes payment, marks ready and completes; the queue and the finished list show them', async () => {
    const [unpaid, dropped] = [(await place()).orderId, (await place()).orderId]
    await pause()
    expect((await listCounterQueue(db, cashier, monday('12:04'))).orders.map(o => o.id).sort()).toEqual([unpaid, dropped].sort())
    expect(await pay(unpaid)).toMatchObject({ status: 'preparing' })
    await cancelOrderAtCounter(db, cashier, dropped, { version: 1, reason: 'customer_changed_mind', note: null }, key(), monday('12:06'))
    await markOrderReady(db, cashier, unpaid, { version: 2 }, key(), monday('12:10'))
    await completeOrder(db, cashier, unpaid, { version: 3 }, key(), monday('12:15'))
    const finished = await listFinishedToday(db, cashier, monday('12:20'))
    expect(finished.orders.map(o => [o.id, o.status]).sort()).toEqual([[unpaid, 'completed'], [dropped, 'cancelled']].sort())
  })

  it('a pause in the middle of a payment: it is taken once, and the same press answers the same', async () => {
    const { orderId } = await place()
    const k = key()
    const input = { version: 1, method: 'cash_usd' as const }
    await payOrder(interleaved(db, pause), cashier, orderId, input, k, monday('12:05'))
    expect(await payOrder(db, cashier, orderId, input, k, monday('12:06'))).toMatchObject({ status: 'preparing' })
    expect(await paymentsOf(orderId)).toHaveLength(1)
  })

  it('two staff on two tablets: the second press on the order they both saw is refused', async () => {
    const { orderId } = await place()
    await pause()
    const [seenByOne, seenByTwo] = [await getCounterOrder(db, cashier, orderId), await getCounterOrder(db, colleague, orderId)]
    expect(seenByOne.version).toBe(seenByTwo.version)
    const results = await Promise.allSettled([pay(orderId, cashier), pay(orderId, colleague)])
    expect(results.map(r => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    expect((results.find(r => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ statusCode: 409 })
    expect(await paymentsOf(orderId)).toHaveLength(1)
  })

  it('a cashier of another branch or cafe finds no order there', async () => {
    const { orderId } = await place()
    await pause()
    const otherBranch = newId()
    await insertBranch(db, { id: otherBranch, name: 'Airport', timezone: 'Asia/Phnom_Penh', status: 'active' })
    const otherCafe = await ensureTenant(db, 'tenant-2')
    const theirs = newId()
    await insertBranch(db, { id: theirs, name: 'Theirs', timezone: 'Asia/Phnom_Penh', status: 'active', tenantId: otherCafe })
    for (const stranger of [{ ...cashier, branchId: otherBranch }, { ...cashier, tenantId: otherCafe, branchId: theirs }]) {
      await expectApiError(() => pay(orderId, stranger), 404, 'NOT_FOUND')
      expect((await listCounterQueue(db, stranger, monday('12:04'))).orders).toEqual([])
    }
    expect(await statusOf(orderId)).toBe('awaiting_payment')
  })
})

describe('KHQR', () => {
  it('a QR made during the pause is paid once, and a pause in the middle of a check loses nothing', async () => {
    const { orderId } = await place()
    const charge = await createKhqrCharge(db, cashier, orderId, { currency: 'USD', version: 1 }, monday('12:01'))
    const check = await checkKhqrCharge(db, cashier, orderId, charge.id, bakong(async () => {
      await pause()
      return paidAnswer()
    }), monday('12:03'))
    expect(check).toMatchObject({ status: 'paid' })
    expect(await paymentsOf(orderId)).toHaveLength(1)

    await resume()
    const second = (await place()).orderId
    await pause()
    expect(await createKhqrCharge(db, cashier, second, { currency: 'USD', version: 1 }, monday('12:02'))).toMatchObject({ currency: 'USD' })
  })

  it('money that arrived after the counter stopped asking is still recorded', async () => {
    const { orderId } = await place()
    await createKhqrCharge(db, cashier, orderId, { currency: 'USD', version: 1 }, monday('12:01'))
    await pause()
    const client = bakong(paidAnswer)
    for (const at of ['12:05', '12:10', '12:15']) await recoverKhqrPayments(db, async () => client, monday(at))
    expect(await statusOf(orderId)).toBe('preparing')
    expect(await paymentsOf(orderId)).toHaveLength(1)
  })
})

describe('the rest of an order\'s life', () => {
  it('an unpaid one still expires after 30 minutes', async () => {
    const { orderId } = await place()
    await pause()
    await expireUnpaidOrders(db, monday('12:29'))
    expect(await statusOf(orderId)).toBe('awaiting_payment')
    await expireUnpaidOrders(db, monday('12:31'))
    expect(await statusOf(orderId)).toBe('cancelled')
  })

  it('its customer follows it and cancels it while it is unpaid', async () => {
    const [first, second] = [(await place()).orderId, (await place()).orderId]
    await pause()
    expect((await listMyOrders(db, customer, { page: 1, pageSize: 20 })).inProgress).toHaveLength(2)
    expect(await getOrder(db, customer, first)).toMatchObject({ status: 'awaiting_payment', pickupNumber: 1 })
    expect(await cancelMyOrder(db, customer, first, { version: 1 }, key(), monday('12:04'))).toMatchObject({ status: 'cancelled' })
    await pay(second)
    await expectApiError(() => cancelMyOrder(db, customer, second, { version: 2 }, key(), monday('12:06')), 409, 'ORDER_NOT_CANCELLABLE')
  })

  it('an owner who also works at the counter refunds within 30 days, once, also when the pause lands in the middle', async () => {
    const { orderId } = await place()
    await pay(orderId, ownerAtCounter)
    await markOrderReady(db, ownerAtCounter, orderId, { version: 2 }, key(), monday('12:10'))
    await completeOrder(db, ownerAtCounter, orderId, { version: 3 }, key(), monday('12:15'))
    const old = (await place()).orderId
    await pay(old)
    await markOrderReady(db, cashier, old, { version: 2 }, key(), monday('12:10'))
    await completeOrder(db, cashier, old, { version: 3 }, key(), monday('12:15'))

    const input = { version: 4, returnMethod: 'cash' as const, note: 'Wrong drink' }
    const k = key()
    await refundOrder(interleaved(db, pause), ownerAtCounter, orderId, input, k, monday('13:00'))
    await refundOrder(db, ownerAtCounter, orderId, input, k, monday('13:01'))
    expect(await paymentsOf(orderId)).toMatchObject([{ returnMethod: 'cash', returnedBy: owner.userId }])
    expect(await db.select().from(auditEvents).where(and(eq(auditEvents.targetId, orderId), eq(auditEvents.action, 'orders.order.refund')))).toHaveLength(1)
    await expectApiError(() => refundOrder(db, ownerAtCounter, old, input, key(), new Date(monday('12:15').getTime() + 31 * 24 * 3600_000)), 409, 'REFUND_TOO_LATE')
  })
})
