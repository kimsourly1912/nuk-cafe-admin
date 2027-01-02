import { eq } from 'drizzle-orm'
import * as v from 'valibot'
import { beforeEach, describe, expect, it } from 'vitest'
import { placeOrderSchema } from '#shared/contracts/orders'
import type { PlaceOrderInput } from '#shared/contracts/orders'
import { session as sessionTable, user } from '#server/db/tables'
import { updateBranchSettings } from '#server/features/branches'
import { customerProfiles } from '#server/features/customers/customers.schema'
import { authorizeCustomer, authorizeSignedIn, guestNameStatement } from '#server/features/identity'
import type { Actor, SessionUser } from '#server/features/identity'
import { createCategory, createItem, publishItem } from '#server/features/menu'
import { getCounterOrder, getCounterOrderHistory, listCounterQueue } from '#server/features/orders/counter.service'
import { addGuestOrders, countGuestOrders } from '#server/features/orders/guest-orders.service'
import { orders } from '#server/features/orders/orders.schema'
import { cancelMyOrder, getOrder, listMyOrders, placeOrder } from '#server/features/orders/orders.service'
import { orderHistoryDetail, reportSummary } from '#server/features/orders/reports.service'
import { createTestAuth, sessionHeaders } from '#server/tests/support/auth'
import type { TestAuth } from '#server/tests/support/auth'
import { createTestDb, createUser, ensureTenant, insertBranch, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleavedBatch } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

// Guest ordering (D156): Place order without an account signs the browser in as a guest (Better
// Auth's anonymous plugin). The order rules are the same; a guest names themselves for the counter;
// their orders join an account only when the person signed in on that device says so (D317).

let db: Db
let auth: TestAuth
const admin: Actor = { userId: 'admin-1', tenantId: TEST_TENANT, role: 'owner' }
let branchId: string
let bread: { id: string, variationId: string }

const NOON = new Date('2026-09-28T12:00:00+07:00')

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db)
  auth = createTestAuth(db)
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh', status: 'active' })
  await updateBranchSettings(db, admin, branchId, { version: 1, hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 420, endMinute: 1260 })) })
  const category = await createCategory(db, admin, { name: 'Bakery', description: '', parentId: null, availabilityRuleIds: [] })
  const draft = await createItem(db, admin, {
    categoryId: category.id,
    name: 'Banana Bread',
    description: '',
    imageId: null,
    optionSetIds: [],
    variations: [{ valueIds: [], priceMinor: 250, status: 'active' }],
    modifierGroups: [],
    availabilityRuleIds: [],
  })
  const item = await publishItem(db, admin, draft.id, { version: draft.version })
  bread = { id: item.id, variationId: item.variations[0]!.id }
})

const input = (over: Partial<PlaceOrderInput> = {}): PlaceOrderInput => ({
  branchId,
  tableToken: null,
  lines: [{ itemId: bread.id, variationId: bread.variationId, modifierIds: [], quantity: 1, note: null }],
  expectedTotalMinor: 250,
  ...over,
})
const place = (actor: Actor, over: Partial<PlaceOrderInput> = {}) => placeOrder(db, actor, input(over), crypto.randomUUID(), NOON)

/** A guest as Better Auth's anonymous sign-in makes one: a session, `isAnonymous`, named "Guest". */
async function signInAsGuest() {
  const { headers } = await auth.api.signInAnonymous({ returnHeaders: true })
  const session = sessionHeaders(headers)
  const sessionUser = (await auth.api.getSession({ headers: session }))!.user as SessionUser
  const { session: stored } = (await auth.api.getSession({ headers: session }))!
  return { headers: session, proof: { guestId: sessionUser.id, sessionId: stored.id }, sessionUser, actor: await authorizeCustomer(db, sessionUser, TEST_TENANT) }
}

/** Runs `meanwhile` right before the batch that inserts the order, after all of its checks. */
const beforeOrderInsert = (target: Db, meanwhile: () => Promise<unknown>) => interleavedBatch(target, statement => statement.startsWith('insert into "orders"'), meanwhile)

type Guest = Awaited<ReturnType<typeof signInAsGuest>>

const nameOf = async (userId: string) => (await db.select({ name: user.name }).from(user).where(eq(user.id, userId)))[0]!.name

describe('a guest (D156)', () => {
  it('is signed in as a guest with no profile or member code, and acts as a customer', async () => {
    const guest = await signInAsGuest()
    expect(guest.sessionUser).toMatchObject({ isAnonymous: true, name: 'Guest', emailVerified: false })
    expect(guest.actor).toMatchObject({ role: 'customer', guest: true })
    expect(await db.select().from(customerProfiles).where(eq(customerProfiles.userId, guest.sessionUser.id))).toEqual([])
  })

  it('orders with their name, which the counter shows; the order is theirs alone', async () => {
    const guest = await signInAsGuest()
    const { orderId } = await place(guest.actor, { guestName: '  Srey Neang ' })
    expect(await nameOf(guest.actor.userId)).toBe('Srey Neang')
    expect((await getOrder(db, guest.actor, orderId)).status).toBe('awaiting_payment')

    const queue = await listCounterQueue(db, { ...admin, branchId }, NOON)
    expect(queue.orders.map(order => order.customer.name)).toEqual(['Srey Neang'])

    const other: Actor = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
    await expectApiError(() => getOrder(db, other, orderId), 404, 'NOT_FOUND')
  })

  it('keeps the name entered for each order when the same guest orders again', async () => {
    const guest = await signInAsGuest()
    const first = await place(guest.actor, { guestName: '  Dara  ' })
    const second = await place(guest.actor, { guestName: 'Sophea' })
    const counter = { ...admin, branchId }
    const queue = await listCounterQueue(db, counter, NOON)
    expect(Object.fromEntries(queue.orders.map(order => [order.id, order.customer.name]))).toEqual({
      [first.orderId]: 'Dara',
      [second.orderId]: 'Sophea',
    })
    expect((await getCounterOrder(db, counter, first.orderId)).customer.name).toBe('Dara')
    expect(await nameOf(guest.actor.userId)).toBe('Sophea')
  })

  it('may give no name: "Guest" is saved and never shown (D345), and the name they gave before stays theirs (D343)', async () => {
    const guest = await signInAsGuest()
    const named = await place(guest.actor, { guestName: 'Dara' })
    const nameless = await place(guest.actor)
    expect(await nameOf(guest.actor.userId)).toBe('Dara')
    expect(await db.select({ id: orders.id, guestName: orders.guestName }).from(orders).orderBy(orders.pickupNumber)).toEqual([
      { id: named.orderId, guestName: 'Dara' },
      { id: nameless.orderId, guestName: 'Guest' },
    ])
    const counter = { ...admin, branchId }
    expect((await listCounterQueue(db, counter, NOON)).orders.map(order => order.customer.name).sort()).toEqual(['', 'Dara'])
    expect((await getCounterOrder(db, counter, nameless.orderId)).customer.name).toBe('')
    expect((await orderHistoryDetail(db, TEST_TENANT, nameless.orderId)).customerFirstName).toBe('')
    for (const read of [await getCounterOrderHistory(db, counter, nameless.orderId), await orderHistoryDetail(db, TEST_TENANT, nameless.orderId)]) {
      expect(read.timeline[0]!.by).toEqual({ kind: 'customer', name: null })
      expect(JSON.stringify(read)).not.toContain('Guest')
    }
  })

  it('an order without a name keeps none when the next one gives one', async () => {
    const guest = await signInAsGuest()
    const nameless = await place(guest.actor)
    await place(guest.actor, { guestName: 'Dara' })
    expect(await nameOf(guest.actor.userId)).toBe('Dara')
    expect((await getCounterOrder(db, { ...admin, branchId }, nameless.orderId)).customer.name).toBe('')
  })

  it.each([undefined, '', '   ', '\u200B\u2060 '])('reads %j as no name', (guestName) => {
    expect(v.parse(placeOrderSchema, { ...input(), guestName }).guestName).toBeUndefined()
  })

  it.each(['Srey', undefined])('with the name %j, places nothing for an account that can no longer buy when the guest joins it meanwhile', async (guestName) => {
    const guest = await signInAsGuest()
    const account = await createUser(db)
    const meanwhile = async () => {
      await addGuestOrders(db, { accountId: account.id, guest: guest.proof })
      await db.update(user).set({ banned: true }).where(eq(user.id, account.id))
    }
    await place(guest.actor, { guestName })
    await expect(placeOrder(beforeOrderInsert(db, meanwhile), guest.actor, input({ guestName }), crypto.randomUUID(), NOON)).rejects.toThrow()
    expect(await db.select().from(orders)).toHaveLength(1)
  })

  it('a name sent by an account never renames it (only a guest is named by an order)', async () => {
    const account: Actor = { userId: (await createUser(db, 'dara@example.com', 'Dara')).id, tenantId: TEST_TENANT, role: 'customer' }
    const { orderId } = await place(account, { guestName: 'Someone Else' })
    expect(await nameOf(account.userId)).toBe('Dara')
    expect((await getCounterOrder(db, { ...admin, branchId }, orderId)).customer.name).toBe('Dara')
  })

  it('the rename itself only touches a guest, whoever asks (the database guard behind the service)', async () => {
    const account = await createUser(db, 'dara@example.com', 'Dara')
    await db.batch([guestNameStatement(db, account.id, 'Someone Else', NOON)])
    expect(await nameOf(account.id)).toBe('Dara')
  })

  it('has the same limit as an account: two unpaid orders', async () => {
    const guest = await signInAsGuest()
    await place(guest.actor, { guestName: 'Srey' })
    await place(guest.actor, { guestName: 'Srey' })
    await expectApiError(() => place(guest.actor, { guestName: 'Srey' }), 409, 'TOO_MANY_UNPAID_ORDERS')
  })

  it('signing up on the same device moves nothing; saying yes moves their orders to the new account', async () => {
    const guest = await signInAsGuest()
    const { orderId } = await place(guest.actor, { guestName: 'Srey' })

    const { response } = await auth.api.signUpEmail({ body: { email: 'srey@example.com', password: 'the customer password', name: 'Srey Neang' }, headers: guest.headers, returnHeaders: true })
    const account = await authorizeSignedIn(db, response.user as SessionUser, TEST_TENANT)
    await expectApiError(() => getOrder(db, account, orderId), 404, 'NOT_FOUND')
    expect(await countGuestOrders(db, guest.proof.guestId)).toBe(1)

    expect(await addGuestOrders(db, { accountId: account.userId, guest: guest.proof })).toBe(1)
    expect((await getOrder(db, account, orderId)).id).toBe(orderId)
    expect((await getCounterOrder(db, { ...admin, branchId }, orderId)).customer.name).toBe('Srey Neang')
    expect(await db.select({ guestName: orders.guestName }).from(orders).where(eq(orders.id, orderId))).toEqual([{ guestName: null }])
    expect((await listMyOrders(db, guest.actor, { page: 1, pageSize: 20 })).inProgress).toEqual([])
    // The guest stays (its orders were the reason it can't be deleted), with nothing.
    expect(await nameOf(guest.actor.userId)).toBe('Srey')
    // Its session ended with the answer: a second yes, from any account, finds nothing to add.
    expect(await auth.api.getSession({ headers: guest.headers })).toBeNull()
    await expectApiError(() => addGuestOrders(db, { accountId: account.userId, guest: guest.proof }), 409, 'GUEST_ORDERS_GONE')
  })

  it.each([
    ['an expired guest session', async (guest: Guest) => db.update(sessionTable).set({ expiresAt: new Date(0) }).where(eq(sessionTable.userId, guest.proof.guestId))],
    ['another guest\'s session', async (guest: Guest) => {
      guest.proof.sessionId = (await signInAsGuest()).proof.sessionId
    }],
    ['a registered account\'s session', async (guest: Guest) => db.update(user).set({ isAnonymous: false }).where(eq(user.id, guest.proof.guestId))],
    ['a banned account', async (_: Guest, accountId: string) => db.update(user).set({ banned: true }).where(eq(user.id, accountId))],
    ['an account on a temporary password', async (_: Guest, accountId: string) => db.update(user).set({ mustChangePassword: true }).where(eq(user.id, accountId))],
    ['another guest', async (_: Guest, accountId: string) => db.update(user).set({ isAnonymous: true }).where(eq(user.id, accountId))],
  ] as const)('adds nothing with %s', async (_, change) => {
    const guest = await signInAsGuest()
    await place(guest.actor, { guestName: 'Srey' })
    const account = await createUser(db)
    await change(guest, account.id)
    await expectApiError(() => addGuestOrders(db, { accountId: account.id, guest: guest.proof }), 409, 'GUEST_ORDERS_GONE')
    expect(await db.select({ customerId: orders.customerId, guestName: orders.guestName }).from(orders)).toEqual([{ customerId: guest.actor.userId, guestName: 'Srey' }])
  })

  it('keeps cancellations by the guest and the linked account in customer history', async () => {
    const guest = await signInAsGuest()
    const first = await place(guest.actor, { guestName: 'Srey' })
    const second = await place(guest.actor, { guestName: 'Srey' })
    const cancel = (actor: Actor, id: string) => cancelMyOrder(db, actor, id, { version: 1 }, crypto.randomUUID(), NOON)
    await cancel(guest.actor, first.orderId)
    const account: Actor = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
    await addGuestOrders(db, { accountId: account.userId, guest: guest.proof })
    await cancel(account, second.orderId)
    for (const { orderId } of [first, second]) {
      await expectApiError(() => getOrder(db, guest.actor, orderId), 404, 'NOT_FOUND')
      expect((await getOrder(db, account, orderId)).cancellation).toEqual({ by: 'customer', reason: null })
      const counter = await getCounterOrderHistory(db, { ...admin, branchId }, orderId)
      const detail = await orderHistoryDetail(db, TEST_TENANT, orderId)
      expect(counter.timeline.map(step => step.by.kind)).toEqual(['customer', 'customer'])
      expect(detail.timeline.map(step => step.by.kind)).toEqual(['customer', 'customer'])
    }
    const period = { branchId, from: '2026-09-28', to: '2026-09-28' }
    expect((await reportSummary(db, TEST_TENANT, period, NOON)).cancelledUnpaid).toEqual({ customer: 2, cafe: 0, system: 0 })
  })

  it.each(['before', 'after'] as const)('an order saved %s the guest joins an account ends with the account', async (saved) => {
    const guest = await signInAsGuest()
    const account: Actor = { userId: (await createUser(db, 'dara@example.com', 'Dara')).id, tenantId: TEST_TENANT, role: 'customer' }
    const join = () => addGuestOrders(db, { accountId: account.userId, guest: guest.proof })
    // `after`: the guest passed every check, then joins just before the order's own batch.
    const { orderId } = await placeOrder(saved === 'after' ? beforeOrderInsert(db, join) : db, guest.actor, input({ guestName: 'Srey' }), crypto.randomUUID(), NOON)
    if (saved === 'before') await join()

    expect(await db.select({ customerId: orders.customerId, guestName: orders.guestName }).from(orders)).toEqual([{ customerId: account.userId, guestName: null }])
    expect((await getOrder(db, account, orderId)).id).toBe(orderId)
    await expectApiError(() => getOrder(db, guest.actor, orderId), 404, 'NOT_FOUND')
    expect((await getCounterOrder(db, { ...admin, branchId }, orderId)).customer.name).toBe('Dara')
  })

  it('an order that follows a guest to an account counts towards the account\'s two unpaid orders', async () => {
    const guest = await signInAsGuest()
    const account: Actor = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
    await place(account)
    await place(account)
    const late = beforeOrderInsert(db, () => addGuestOrders(db, { accountId: account.userId, guest: guest.proof }))
    await expectApiError(() => placeOrder(late, guest.actor, input({ guestName: 'Srey' }), crypto.randomUUID(), NOON), 409, 'TOO_MANY_UNPAID_ORDERS')
    expect(await db.select().from(orders)).toHaveLength(2)
  })

  it('moves orders in every cafe, and nobody else\'s', async () => {
    const guest = await signInAsGuest()
    const someone = await signInAsGuest()
    const account = await createUser(db)
    await place(guest.actor, { guestName: 'Srey' })
    await place(someone.actor, { guestName: 'Dara' })
    const OTHER = 'tenant-2'
    await ensureTenant(db, OTHER, 'brown-bean')
    const otherBranch = newId()
    await insertBranch(db, { id: otherBranch, tenantId: OTHER, name: 'Market', timezone: 'Asia/Phnom_Penh', status: 'active' })
    for (const [pickupNumber, customerId] of [[1, guest.actor.userId], [2, someone.actor.userId]] as const) {
      await db.insert(orders).values({ id: newId(), tenantId: OTHER, branchId: otherBranch, customerId, guestName: 'Other cafe', pickupNumber, businessDate: '2026-09-28', status: 'completed', orderType: 'pickup', subtotalMinor: 100, totalMinor: 100, placedAt: NOON, paymentDueAt: NOON })
    }

    expect(await countGuestOrders(db, guest.proof.guestId)).toBe(2)
    expect(await addGuestOrders(db, { accountId: account.id, guest: guest.proof })).toBe(2)
    const owners = await db.select({ tenantId: orders.tenantId, customerId: orders.customerId }).from(orders).orderBy(orders.tenantId, orders.placedAt, orders.pickupNumber)
    expect(owners.filter(row => row.customerId === account.id).map(row => row.tenantId).sort()).toEqual([TEST_TENANT, OTHER].sort())
    expect(owners.filter(row => row.customerId === someone.actor.userId)).toHaveLength(2)
    // The other guest still holds their session.
    expect(await auth.api.getSession({ headers: someone.headers })).not.toBeNull()
  })
})
