import { and, count, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { PlaceOrderInput } from '#shared/contracts/orders'
import { MAX_WAITING_UNCONFIRMED_ORDERS } from '#shared/contracts/orders'
import { session as sessionTable, user } from '#server/db/tables'
import { updateBranchSettings } from '#server/features/branches'
import type { Actor, BranchActor } from '#server/features/identity'
import { createCategory, createItem, publishItem } from '#server/features/menu'
import { cancelOrderAtCounter, payOrder } from '#server/features/orders/counter.service'
import { expireUnpaidOrders } from '#server/features/orders/expiry.service'
import { addGuestOrders } from '#server/features/orders/guest-orders.service'
import { countWaitingForBuyer, requireWaitingForBuyerAtMost } from '#server/features/orders/orders.repository'
import { orders } from '#server/features/orders/orders.schema'
import { cancelMyOrder, placeOrder } from '#server/features/orders/orders.service'
import { createTestDb, createUser, ensureTenant, insertBranch, setEmailConfirmed, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleavedBatch } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

/** The unpaid orders of guests and accounts without a confirmed email one branch may have waiting (D327, D333). */

const OTHER = 'tenant-2'
const at = (time: string) => new Date(`2026-09-28T${time}+07:00`)
const NOON = at('12:00:00')
const ALL_DAY = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 0, endMinute: 1440 }))
const REFUSAL = 'This branch has many unpaid orders waiting right now. Sign in with a confirmed email to place yours, or order at the counter.'
const CONFIRM = 'This branch has many unpaid orders waiting right now. Confirm your email to place yours, or order at the counter.'
const key = () => crypto.randomUUID()

let db: Db
let ours: Awaited<ReturnType<typeof cafe>>
let theirs: Awaited<ReturnType<typeof cafe>>
let filler: string

async function cafe(tenantId: string) {
  const owner: Actor = { userId: (await createUser(db)).id, tenantId, role: 'owner' }
  const branch = async () => {
    const id = newId()
    await insertBranch(db, { id, name: `Branch ${id}`, timezone: 'Asia/Phnom_Penh', tenantId })
    await updateBranchSettings(db, owner, id, { version: 1, hours: ALL_DAY })
    return id
  }
  const [branchId, secondBranchId] = [await branch(), await branch()]
  const category = await createCategory(db, owner, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })
  const draft = await createItem(db, owner, { categoryId: category.id, name: 'Iced Latte', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 250, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  const item = await publishItem(db, owner, draft.id, { version: draft.version })
  const cashier: BranchActor = { userId: (await createUser(db)).id, tenantId, role: 'member', branchId, branchRole: 'staff' }
  const input = (where = branchId): PlaceOrderInput => ({ branchId: where, tableToken: null, lines: [{ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity: 1, note: null }], expectedTotalMinor: 250 })
  return { tenantId, branchId, secondBranchId, cashier, input }
}

/** A guest with a session: its own person, so no per-customer limit is in the way. */
async function guest(tenantId = TEST_TENANT) {
  const guestId = (await createUser(db)).id
  await db.update(user).set({ isAnonymous: true, emailVerified: false }).where(eq(user.id, guestId))
  const sessionId = newId()
  await db.insert(sessionTable).values({ id: sessionId, token: newId(), userId: guestId, expiresAt: new Date(Date.now() + 3600_000), createdAt: NOON, updatedAt: NOON })
  return { actor: { userId: guestId, tenantId, role: 'customer', guest: true } as Actor, proof: { guestId, sessionId } }
}

/** Someone with an account whose email isn't confirmed. */
async function unconfirmed(tenantId = TEST_TENANT): Promise<Actor> {
  const { id } = await createUser(db)
  await setEmailConfirmed(db, id, false)
  return { userId: id, tenantId, role: 'customer' }
}

const place = async (options: { who?: Actor, on?: Db, where?: PlaceOrderInput, key?: string, now?: Date } = {}) => {
  const who = options.who ?? (await guest()).actor
  const input = options.where ?? ours.input()
  return placeOrder(options.on ?? db, who, who.guest ? { ...input, guestName: 'Srey' } : input, options.key ?? key(), options.now ?? NOON)
}

let pickup = 0
/** Waiting guest orders as stored, without placing each. */
async function fill(amount: number, where: { tenantId: string, branchId: string } = ours, change: Partial<typeof orders.$inferInsert> = {}) {
  for (let i = 0; i < amount; i++) {
    await db.insert(orders).values({
      id: newId(), tenantId: where.tenantId, branchId: where.branchId, customerId: filler, guestName: 'Guest', businessDate: '2026-09-01', pickupNumber: ++pickup,
      status: 'awaiting_payment', orderType: 'pickup', subtotalMinor: 250, totalMinor: 250, placedAt: NOON, paymentDueAt: at('12:30:00'), ...change,
    })
  }
}
const waiting = (tenantId = TEST_TENANT, branchId = ours.branchId, now = NOON) => countWaitingForBuyer(db, tenantId, branchId, 'nobody', now)
const beforeWrite = (meanwhile: () => Promise<unknown>) => interleavedBatch(db, sql => sql.startsWith('insert into "idempotency_keys"'), meanwhile)

beforeEach(async () => {
  db = await createTestDb()
  // Two branches, both open: Free allows one (D328).
  await setPlan(db, 'business')
  pickup = 0
  await ensureTenant(db)
  await ensureTenant(db, OTHER)
  filler = (await createUser(db)).id
  ours = await cafe(TEST_TENANT)
  theirs = await cafe(OTHER)
})

describe('unpaid guest orders waiting at one branch', () => {
  it('are at most 30: the next is refused in plain words, and nothing of it is stored', async () => {
    expect(MAX_WAITING_UNCONFIRMED_ORDERS).toBe(30)
    await fill(29)
    await place()
    await expectApiError(() => place(), 409, 'GUEST_ORDERS_FULL', undefined, REFUSAL)
    expect(await db.select({ n: count() }).from(orders)).toEqual([{ n: 30 }])
  })

  it('count an order without a name, and refuse one like any other (D343)', async () => {
    await fill(29)
    await placeOrder(db, (await guest()).actor, ours.input(), key(), NOON)
    expect(await waiting()).toBe(30)
    await expectApiError(async () => placeOrder(db, (await guest()).actor, ours.input(), key(), NOON), 409, 'GUEST_ORDERS_FULL', undefined, REFUSAL)
  })

  it('two at once for the last place: one wins', async () => {
    await fill(29)
    const second = (await guest()).actor
    await expectApiError(() => place({ on: beforeWrite(() => place({ who: second })) }), 409, 'GUEST_ORDERS_FULL')
    expect(await waiting()).toBe(30)
    expect(await db.select({ n: count() }).from(orders).where(eq(orders.customerId, second.userId))).toEqual([{ n: 1 }])
  })

  it('never stop a signed-in customer, nor the counter', async () => {
    await fill(29)
    const { orderId } = await place()
    const sokha: Actor = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
    await place({ who: sokha })
    expect(await waiting()).toBe(30)
    expect(await payOrder(db, ours.cashier, orderId, { version: 1, method: 'cash_usd' }, key(), NOON)).toMatchObject({ status: 'preparing' })
    // Paid, so its place is free.
    const next = await place()
    await expectApiError(() => place(), 409, 'GUEST_ORDERS_FULL')
    expect(await cancelOrderAtCounter(db, ours.cashier, next.orderId, { version: 1, reason: 'customer_changed_mind', returnMethod: null, note: null }, key(), NOON)).toMatchObject({ status: 'cancelled' })
    await place()
  })

  it('more of them than the limit (it was lowered) stop no signed-in customer either', async () => {
    await fill(MAX_WAITING_UNCONFIRMED_ORDERS + 5)
    await place({ who: { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' } })
    await expectApiError(() => place(), 409, 'GUEST_ORDERS_FULL')
  })

  it('count an account without a confirmed email like a guest, and tell it to confirm or go to the counter (D333)', async () => {
    await fill(28)
    const sokha = await unconfirmed()
    const same = key()
    const first = await place({ who: sokha, key: same })
    await place()
    expect(await waiting()).toBe(30)
    // Each is held up by the other's orders; a retry of the order that got in isn't.
    await expectApiError(() => place(), 409, 'GUEST_ORDERS_FULL', undefined, REFUSAL)
    await expectApiError(async () => place({ who: await unconfirmed() }), 409, 'EMAIL_NOT_CONFIRMED', undefined, CONFIRM)
    expect(await place({ who: sokha, key: same })).toEqual({ orderId: first.orderId, replayed: true })
    expect(await payOrder(db, ours.cashier, first.orderId, { version: 1, method: 'cash_usd' }, key(), NOON)).toMatchObject({ status: 'preparing' })
  })

  it('stop counting someone the moment their email is confirmed, and let them order', async () => {
    await fill(29)
    const sokha = await unconfirmed()
    await place({ who: sokha })
    await expectApiError(() => place({ who: sokha }), 409, 'EMAIL_NOT_CONFIRMED')
    await setEmailConfirmed(db, sokha.userId)
    expect(await waiting()).toBe(29)
    await place({ who: sokha })
    expect(await waiting()).toBe(29)
  })

  it('two at once for the last place, a guest and an unconfirmed account: one wins', async () => {
    await fill(29)
    await expectApiError(async () => place({ who: await unconfirmed(), on: beforeWrite(() => place()) }), 409, 'EMAIL_NOT_CONFIRMED')
    expect(await waiting()).toBe(30)
  })

  it('a retry with the same key gets its order, also when the branch filled up meanwhile', async () => {
    await fill(29)
    const srey = (await guest()).actor
    const same = key()
    const first = await place({ who: srey, key: same })
    expect(await place({ who: srey, key: same })).toEqual({ orderId: first.orderId, replayed: true })
    // The first try commits while the second is on its way to the database.
    await db.delete(orders).where(and(eq(orders.pickupNumber, 1), eq(orders.guestName, 'Guest')))
    const dara = (await guest()).actor
    const both = key()
    let winner: { orderId: string } | undefined
    const retried = await place({ who: dara, key: both, on: beforeWrite(async () => {
      winner = await place({ who: dara, key: both })
    }) })
    expect(retried).toEqual({ orderId: winner!.orderId, replayed: true })
    expect(await waiting()).toBe(30)
  })

  it('a cancelled or expired one frees its place', async () => {
    await fill(29)
    const srey = (await guest()).actor
    const { orderId } = await place({ who: srey })
    await cancelMyOrder(db, srey, orderId, { version: 1 }, key(), NOON)
    await place()
    await expectApiError(() => place(), 409, 'GUEST_ORDERS_FULL')
    // Due at 12:30: from that moment none of them counts, before the expiry task ran too.
    await expectApiError(() => place({ now: at('12:29:59') }), 409, 'GUEST_ORDERS_FULL')
    await place({ now: at('12:30:00') })
    await expireUnpaidOrders(db, at('12:31:00'))
    expect(await waiting(TEST_TENANT, ours.branchId, at('12:31:00'))).toBe(1)
  })

  it('one that joined an account doesn\'t count, nor one saved just after joining', async () => {
    await fill(29)
    const srey = await guest()
    await place({ who: srey.actor })
    const sokha = (await createUser(db)).id
    await addGuestOrders(db, { accountId: sokha, guest: srey.proof })
    expect(await waiting()).toBe(29)
    await fill(1)
    const dara = await guest()
    await place({ who: dara.actor, on: beforeWrite(() => addGuestOrders(db, { accountId: filler, guest: dara.proof })) }).catch((error: { data?: { code?: string } }) => expect(error.data?.code).not.toBe('GUEST_ORDERS_FULL'))
  })

  it('a full branch changes nothing at the cafe\'s other branch, nor in another cafe', async () => {
    await fill(30)
    await expectApiError(() => place(), 409, 'GUEST_ORDERS_FULL')
    await place({ where: ours.input(ours.secondBranchId) })
    await place({ who: (await guest(OTHER)).actor, where: theirs.input() })
    expect([await waiting(), await waiting(TEST_TENANT, ours.secondBranchId), await waiting(OTHER, theirs.branchId)]).toEqual([30, 1, 1])
    // Our branch's id asked for as the other cafe finds nothing.
    expect(await waiting(OTHER, ours.branchId)).toBe(0)
    await db.batch([requireWaitingForBuyerAtMost(db, OTHER, ours.branchId, 'nobody', NOON, 0)])
  })

  it.each([false, true])('are counted from the branch\'s orders in play only (statistics: %s)', async (analyzed) => {
    await fill(40, ours, { status: 'completed' })
    await fill(3)
    const client = (db as unknown as { $client: { execute: (query: string | { sql: string, args: unknown[] }) => Promise<{ rows: { detail?: unknown }[] }> } }).$client
    if (analyzed) await client.execute('ANALYZE')
    const { sql, params } = (requireWaitingForBuyerAtMost(db, TEST_TENANT, ours.branchId, 'nobody', NOON, 30) as unknown as { toSQL: () => { sql: string, params: unknown[] } }).toSQL()
    const plan = (await client.execute({ sql: `EXPLAIN QUERY PLAN ${sql}`, args: params })).rows.map(row => String(row.detail)).filter(detail => /^(?:SEARCH|SCAN) (?:orders|user)/.test(detail))
    // The buyer and each account by id, never the whole table.
    expect(plan).toEqual(['SEARCH user USING INDEX sqlite_autoindex_user_1 (id=?)', 'SEARCH orders USING INDEX orders_active_queue_idx (tenant_id=? AND branch_id=?)', 'SEARCH user USING INDEX sqlite_autoindex_user_1 (id=?)'])
  })
})
