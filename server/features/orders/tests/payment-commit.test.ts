import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { CancelOrderInput, PayOrderInput } from '#shared/contracts/orders'
import { updateBranchSettings } from '#server/features/branches'
import { authorizeBranch, disableStaff, getStaffMember, tenantBySlug } from '#server/features/identity'
import type { Actor, BranchActor, SessionUser } from '#server/features/identity'
import { createCategory, createItem, publishItem } from '#server/features/menu'
import { auditEvents, idempotencyKeys } from '#server/features/platform/platform.schema'
import { suspendTenant } from '#server/features/tenants'
import { cancelOrderAtCounter, completeOrder, markOrderReady, payOrder } from '#server/features/orders/counter.service'
import { expireUnpaidOrders } from '#server/features/orders/expiry.service'
import { counterPayments, orderEvents, orders } from '#server/features/orders/orders.schema'
import { cancelMyOrder, placeOrder } from '#server/features/orders/orders.service'
import { refundOrder } from '#server/features/orders/refund.service'
import { addBranchStaff, createAdmin, createTestDb, createUser, insertBranch, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

// Payment validation at commit (checkout-concurrency review, follow-up 2). Each case lets one
// command finish its reads, holds only its write batch, commits a competing write with the real
// service, then releases the held command. Rate and deadline at commit (D267) are in
// counter.service.test.ts → "payment conditions at commit" and checkout-d1.test.ts; this file
// covers the competing order commands and access changes.

let db: Db
let owner: Actor
let branchId: string
let itemId: string
let variationId: string
let sokha: Actor
let cashier: BranchActor
let colleague: BranchActor
let ownerAtCounter: BranchActor

/** Monday 2026-09-28, local time in Phnom Penh (UTC+7). */
const monday = (hhmm: string) => new Date(`2026-09-28T${hhmm}:00+07:00`)
const allWeek = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 420, endMinute: 1260 }))

const key = () => crypto.randomUUID()
const cash: PayOrderInput = { version: 1, method: 'cash_usd' }
const cancelInput = (over: Partial<CancelOrderInput> = {}): CancelOrderInput =>
  ({ version: 2, reason: 'customer_changed_mind', note: null, returnMethod: 'cash', ...over })

/** A $8.75 order placed at noon, taken as far as `to` by the counter. */
async function order(to: 'awaiting_payment' | 'preparing' | 'ready' | 'completed') {
  const { orderId } = await placeOrder(db, sokha, {
    branchId,
    tableToken: null,
    lines: [{ itemId, variationId, modifierIds: [], quantity: 1, note: null }],
    expectedTotalMinor: 875,
  }, key(), monday('12:00'))
  if (to === 'awaiting_payment') return orderId
  await payOrder(db, colleague, orderId, cash, key(), monday('12:05'))
  if (to === 'preparing') return orderId
  await markOrderReady(db, colleague, orderId, { version: 2 }, key(), monday('12:10'))
  if (to === 'ready') return orderId
  await completeOrder(db, colleague, orderId, { version: 3 }, key(), monday('12:15'))
  return orderId
}

const orderRow = async (id: string) => (await db.select().from(orders).where(eq(orders.id, id)))[0]!
const paymentsOf = async (id: string) => db.select().from(counterPayments).where(eq(counterPayments.orderId, id))
const eventsOf = async (id: string) => (await db.select().from(orderEvents).where(eq(orderEvents.orderId, id))).sort((a, b) => a.toVersion - b.toVersion)
const auditsOf = async (id: string, operation: string) =>
  db.select().from(auditEvents).where(and(eq(auditEvents.targetId, id), eq(auditEvents.action, `orders.order.${operation}`)))
const keyStored = async (k: string) => (await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, k))).length > 0

/** The held command wrote nothing of its own: no audit entry, no retry key. */
async function expectNothingWritten(id: string, operation: string, k: string) {
  expect(await auditsOf(id, operation)).toHaveLength(0)
  expect(await keyStored(k)).toBe(false)
}

const sessionOf = (actor: Actor): SessionUser => ({ id: actor.userId, emailVerified: true })

beforeEach(async () => {
  db = await createTestDb()
  const admin = await createAdmin(db, 'owner@example.com')
  owner = { userId: admin.userId, tenantId: TEST_TENANT, role: 'owner' }
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh', status: 'active' })
  await updateBranchSettings(db, owner, branchId, { version: 1, hours: allWeek })
  const category = await createCategory(db, owner, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })
  const draft = await createItem(db, owner, {
    categoryId: category.id,
    name: 'Iced Latte',
    description: '',
    imageId: null,
    optionSetIds: [],
    variations: [{ valueIds: [], priceMinor: 875, status: 'active' }],
    modifierGroups: [],
    availabilityRuleIds: [],
  })
  const item = await publishItem(db, owner, draft.id, { version: draft.version })
  itemId = item.id
  variationId = item.variations[0]!.id
  sokha = { userId: (await createUser(db, 'sokha@example.com', 'Sokha Chan')).id, tenantId: TEST_TENANT, role: 'customer' }
  // Real memberships, so the access checks below read the same rows the routes do.
  const sophea = await createUser(db, 'sophea@example.com', 'Sophea')
  const vanna = await createUser(db, 'vanna@example.com', 'Vanna')
  await addBranchStaff(db, branchId, sophea.id, 'staff')
  await addBranchStaff(db, branchId, vanna.id, 'staff')
  cashier = { userId: sophea.id, tenantId: TEST_TENANT, role: 'member', branchId, branchRole: 'staff' }
  colleague = { userId: vanna.id, tenantId: TEST_TENANT, role: 'member', branchId, branchRole: 'staff' }
  ownerAtCounter = { ...owner, branchId }
})

describe('a payment in flight against another order command', () => {
  it('the customer cancels while the cashier\'s payment waits to commit: no payment, the order stays cancelled', async () => {
    const id = await order('awaiting_payment')
    const k = key()
    const on = interleaved(db, () => cancelMyOrder(db, sokha, id, { version: 1 }, key(), monday('12:04')))
    await expectApiError(() => payOrder(on, cashier, id, cash, k, monday('12:05')), 409, 'ORDER_CHANGED')
    expect((await orderRow(id)).status).toBe('cancelled')
    expect(await paymentsOf(id)).toEqual([])
    expect((await eventsOf(id)).map(e => e.toStatus)).toEqual(['awaiting_payment', 'cancelled'])
    await expectNothingWritten(id, 'pay', k)
  })

  it('the expiry runs while a payment validated before the deadline waits to commit: no payment, the order stays cancelled', async () => {
    const id = await order('awaiting_payment')
    const k = key()
    const on = interleaved(db, () => expireUnpaidOrders(db, monday('12:31')))
    await expectApiError(() => payOrder(on, cashier, id, cash, k, monday('12:29')), 409, 'ORDER_CHANGED')
    expect((await orderRow(id)).status).toBe('cancelled')
    expect(await paymentsOf(id)).toEqual([])
    await expectNothingWritten(id, 'pay', k)
  })
})

describe('a paid order: cancel, ready, complete and refund in flight against each other', () => {
  it('a cancel giving the money back waits while another cashier marks it ready: refused, the payment is not returned', async () => {
    const id = await order('preparing')
    const k = key()
    const on = interleaved(db, () => markOrderReady(db, colleague, id, { version: 2 }, key(), monday('12:10')))
    await expectApiError(() => cancelOrderAtCounter(on, cashier, id, cancelInput(), k, monday('12:11')), 409, 'ORDER_CHANGED')
    expect((await orderRow(id)).status).toBe('ready')
    const [payment] = await paymentsOf(id)
    expect(payment!.returnedAt).toBeNull()
    expect(payment!.returnMethod).toBeNull()
    await expectNothingWritten(id, 'cancel', k)
  })

  it('marking ready waits while another cashier cancels with the money back: refused, the order stays cancelled and returned once', async () => {
    const id = await order('preparing')
    const k = key()
    const on = interleaved(db, () => cancelOrderAtCounter(db, colleague, id, cancelInput(), key(), monday('12:10')))
    await expectApiError(() => markOrderReady(on, cashier, id, { version: 2 }, k, monday('12:11')), 409, 'ORDER_CHANGED')
    expect((await orderRow(id)).status).toBe('cancelled')
    expect((await paymentsOf(id)).map(p => p.returnMethod)).toEqual(['cash'])
    expect((await eventsOf(id)).map(e => e.toStatus)).toEqual(['awaiting_payment', 'preparing', 'cancelled'])
    await expectNothingWritten(id, 'ready', k)
  })

  it('a refund of a ready order waits while the counter completes it: refused, the order stays completed and paid', async () => {
    const id = await order('ready')
    const k = key()
    const on = interleaved(db, () => completeOrder(db, colleague, id, { version: 3 }, key(), monday('12:20')))
    await expectApiError(() => refundOrder(on, ownerAtCounter, id, { version: 3, returnMethod: 'cash', note: 'Wrong drink' }, k, monday('12:21')), 409, 'ORDER_CHANGED')
    expect((await orderRow(id)).status).toBe('completed')
    expect((await paymentsOf(id))[0]!.returnedAt).toBeNull()
    await expectNothingWritten(id, 'refund', k)
  })

  it('completing waits while the owner refunds the ready order: refused, the order stays cancelled with its money returned', async () => {
    const id = await order('ready')
    const k = key()
    const on = interleaved(db, () => refundOrder(db, ownerAtCounter, id, { version: 3, returnMethod: 'cash', note: 'Wrong drink' }, key(), monday('12:20')))
    await expectApiError(() => completeOrder(on, cashier, id, { version: 3 }, k, monday('12:21')), 409, 'ORDER_CHANGED')
    expect((await orderRow(id)).status).toBe('cancelled')
    expect((await paymentsOf(id)).map(p => p.returnMethod)).toEqual(['cash'])
    await expectNothingWritten(id, 'complete', k)
  })

  it('two refunds of a completed order at once: one return, the second refused', async () => {
    const id = await order('completed')
    const k = key()
    const on = interleaved(db, () => refundOrder(db, ownerAtCounter, id, { version: 4, returnMethod: 'khqr', note: 'Cold' }, key(), monday('12:30')))
    await expectApiError(() => refundOrder(on, ownerAtCounter, id, { version: 4, returnMethod: 'cash', note: 'Cold' }, k, monday('12:31')), 409, 'ORDER_CHANGED')
    expect((await paymentsOf(id)).map(p => p.returnMethod)).toEqual(['khqr'])
    expect(await auditsOf(id, 'refund')).toHaveLength(1)
    expect(await keyStored(k)).toBe(false)
  })
})

// Access is decided when the request arrives (server/utils/access.ts), not again at commit. These
// record that behavior as evidence for the owner question in docs/progress.md (Q: authorization
// at commit); they are not an endorsement, and change with the owner's answer.
describe('access removed while a command is in flight (decided at admission today)', () => {
  it('the cashier is disabled while their payment waits to commit: the payment still commits', async () => {
    const id = await order('awaiting_payment')
    await authorizeBranch(db, sessionOf(cashier), TEST_TENANT, branchId, { payment: ['collect'] })
    const on = interleaved(db, async () => {
      const staff = await getStaffMember(db, owner, cashier.userId)
      await disableStaff(db, owner, cashier.userId, { version: staff.version })
    })
    const paid = await payOrder(on, cashier, id, cash, key(), monday('12:05'))
    // The disable did commit first: the next request is refused.
    await expectApiError(() => authorizeBranch(db, sessionOf(cashier), TEST_TENANT, branchId, { payment: ['collect'] }), 404, 'NOT_FOUND')
    expect(paid.status).toBe('preparing')
    expect((await paymentsOf(id))[0]!.collectedBy).toBe(cashier.userId)
  })

  it('the cashier is disabled while their cancel returning money waits: the return still commits', async () => {
    const id = await order('preparing')
    const on = interleaved(db, async () => {
      const staff = await getStaffMember(db, owner, cashier.userId)
      await disableStaff(db, owner, cashier.userId, { version: staff.version })
    })
    await cancelOrderAtCounter(on, cashier, id, cancelInput(), key(), monday('12:10'))
    expect((await paymentsOf(id))[0]!.returnedBy).toBe(cashier.userId)
  })

  it('the cafe is suspended while a payment waits to commit: the payment still commits', async () => {
    const id = await order('awaiting_payment')
    const platform = { userId: 'superadmin-1', requestId: 'req-1' }
    const on = interleaved(db, () => suspendTenant(db, platform, TEST_TENANT, { version: 1, reason: 'Unpaid invoice' }))
    const paid = await payOrder(on, cashier, id, cash, key(), monday('12:05'))
    await expectApiError(() => tenantBySlug(db, TEST_TENANT), 403, 'TENANT_SUSPENDED')
    expect(paid.status).toBe('preparing')
    expect(await paymentsOf(id)).toHaveLength(1)
  })
})
