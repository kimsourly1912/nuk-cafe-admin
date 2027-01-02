import { url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { CheckoutQuote, CustomerOrders, Order } from '#shared/contracts/orders'
import type { PublicMenu } from '#shared/contracts/public-menu'
import { expectHttpError } from './support/api-errors'
import { setupE2e } from './support/mock-api'
import { e2eDatabase } from './support/database'
import { authPost, responseCookies, signInHttp as signIn } from './support/http-auth'

await setupE2e()

// `POST /api/shop/orders` and `GET /api/shop/orders/{id}` (step 6.2, D99) on the built server and
// its seeded database: real sessions, guests (D156), idempotency keys and HTTP codes.

const seed = inject('shopSeed')
const origin = new URL(url('/')).origin

async function anOrder() {
  const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
  const bread = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)]).find(i => i.name === 'Banana Bread')!
  const lines = [{ itemId: bread.id, variationId: bread.variations[0]!.id, quantity: 2, note: 'Warm' }]
  const quote = await (await fetch(url('/api/c/nuk/public/checkout/quote'), { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ branchId: seed.openBranchId, lines }) })).json() as CheckoutQuote
  return { branchId: seed.openBranchId, lines, expectedTotalMinor: quote.totalMinor }
}

const post = (body: unknown, headers: Record<string, string>) =>
  fetch(url('/api/c/nuk/shop/orders'), { method: 'POST', headers: { 'content-type': 'application/json', origin, ...headers }, body: JSON.stringify(body) })

describe('placing an order over HTTP', () => {
  it('a verified customer places it (201); the same key again answers 200 with the same order', async () => {
    const cookie = await signIn(seed.customers.verified)
    const body = await anOrder()
    const key = crypto.randomUUID()
    const first = await post(body, { cookie, 'idempotency-key': key.toUpperCase() })
    expect(first.status).toBe(201)
    const order = await first.json() as Order
    expect(order).toMatchObject({ status: 'awaiting_payment', orderType: 'pickup', branch: { name: 'Riverside' }, totalMinor: body.expectedTotalMinor })
    expect(order.pickupNumber).toBeGreaterThan(0)
    expect(order.lines[0]).toMatchObject({ itemName: 'Banana Bread', quantity: 2, note: 'Warm' })

    const again = await post(body, { cookie, 'idempotency-key': key })
    expect(again.status).toBe(200)
    expect((await again.json() as Order).id).toBe(order.id)

    const reused = await post({ ...body, expectedTotalMinor: body.expectedTotalMinor + 1 }, { cookie, 'idempotency-key': key })
    await expectHttpError(reused, 422, 'IDEMPOTENCY_MISMATCH')

    const read = await fetch(url(`/api/c/nuk/shop/orders/${order.id}`), { headers: { cookie } })
    expect((await read.json() as Order).pickupNumber).toBe(order.pickupNumber)
  })

  it('checks access, then the key, then the order and price; an unverified email orders (D156)', async () => {
    const body = await anOrder()
    const signedOut = await post({}, { 'idempotency-key': 'invalid' })
    await expectHttpError(signedOut, 401, 'UNAUTHENTICATED')
    const unverified = await signIn(seed.customers.apiUnverified)
    expect((await post(body, { 'cookie': unverified, 'idempotency-key': crypto.randomUUID() })).status).toBe(201)
    const cookie = await signIn(seed.customers.reset)
    const invalidHeaders: Record<string, string>[] = [{ cookie }, { 'cookie': cookie, 'idempotency-key': 'invalid' }]
    for (const headers of invalidHeaders) {
      const missingOrInvalid = await post({}, headers)
      const failure = await expectHttpError(missingOrInvalid, 400, 'VALIDATION_FAILED')
      expect(failure.message).toBe('The Idempotency-Key header is required and must be a UUID.')
    }
    const changed = await post({ ...body, expectedTotalMinor: body.expectedTotalMinor + 1 }, { 'cookie': cookie, 'idempotency-key': crypto.randomUUID() })
    await expectHttpError(changed, 409, 'PRICES_CHANGED')
    const closed = await post({ ...body, branchId: seed.closedBranchId }, { 'cookie': cookie, 'idempotency-key': crypto.randomUUID() })
    await expectHttpError(closed, 409, 'ORDERING_CLOSED')
  })

  it('a guest (Better Auth\'s anonymous sign-in) orders with a name, sees it, and is no one else (D156)', async () => {
    const signedIn = await authPost('sign-in/anonymous', {})
    expect(signedIn.status).toBe(200)
    const guest = responseCookies(signedIn)

    const body = await anOrder()
    // No name, or one nobody can see, is fine (D343), and never becomes the guest's own.
    const nameless = await post({ ...body, guestName: '\u200B ' }, { 'cookie': guest, 'idempotency-key': crypto.randomUUID() })
    expect(nameless.status).toBe(201)
    expect(await (await fetch(url('/api/c/nuk/shop/me'), { headers: { cookie: guest } })).json()).toEqual({ guest: true, name: 'Guest' })
    const placed = await post({ ...body, guestName: 'Srey Neang' }, { 'cookie': guest, 'idempotency-key': crypto.randomUUID() })
    expect(placed.status).toBe(201)
    const order = await placed.json() as Order

    expect(await (await fetch(url('/api/c/nuk/shop/me'), { headers: { cookie: guest } })).json()).toEqual({ guest: true, name: 'Srey Neang' })
    expect((await fetch(url(`/api/c/nuk/shop/orders/${order.id}`), { headers: { cookie: guest } })).status).toBe(200)
    const other = await signIn(seed.customers.verified)
    expect((await fetch(url(`/api/c/nuk/shop/orders/${order.id}`), { headers: { cookie: other } })).status).toBe(404)
    // A guest is never staff.
    expect((await fetch(url('/api/c/nuk/admin/me'), { headers: { cookie: guest } })).status).toBe(403)
  })

  it('someone else\'s order is 404', async () => {
    const owner = await signIn(seed.customers.reset)
    const order = await (await post(await anOrder(), { 'cookie': owner, 'idempotency-key': crypto.randomUUID() })).json() as Order
    const other = await signIn(seed.customers.verified)
    expect((await fetch(url(`/api/c/nuk/shop/orders/${order.id}`), { headers: { cookie: other } })).status).toBe(404)
  })

  it('scans an active table and accepts its QR only in its cafe and branch', async () => {
    const scan = (token: string) => fetch(url(`/api/tables/${token}`))
    const first = await scan(seed.openTableToken)
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ cafe: { slug: 'nuk' }, branch: { id: seed.openBranchId }, table: { label: 'T01' } })
    const second = await scan(seed.secondCafe.tableToken)
    expect(second.status).toBe(200)
    expect(await second.json()).toMatchObject({ cafe: { slug: seed.secondCafe.slug }, branch: { id: seed.secondCafe.branchId } })

    const signedIn = await authPost('sign-in/anonymous', {})
    expect(signedIn.status).toBe(200)
    const { user: { id } } = await signedIn.json() as { user: { id: string } }
    const cookie = responseCookies(signedIn)
    const body = { ...await anOrder(), guestName: 'QR fixture' }
    const db = e2eDatabase(seed.dbFile)
    try {
      const snapshot = async () => (await db.execute({
        sql: `select
          (select count(*) from orders where customer_id = ?) as orders,
          (select count(*) from order_lines where order_id in (select id from orders where customer_id = ?)) as lines,
          (select count(*) from outbox_messages where json_extract(payload, '$.orderId') in (select id from orders where customer_id = ?)) as outbox,
          (select count(*) from outbox_messages where kind = 'orders.placed' and json_extract(payload, '$.orderId') not in (select id from orders)) as orphaned,
          (select count(*) from idempotency_keys where actor_id = ? and operation = 'orders.place') as keys`,
        args: [id, id, id, id],
      })).rows[0]
      const before = await snapshot()
      for (const tableToken of [seed.closedTableToken, seed.secondCafe.tableToken]) {
        await expectHttpError(await post({ ...body, tableToken }, { 'cookie': cookie, 'idempotency-key': crypto.randomUUID() }), 409, 'TABLE_UNAVAILABLE')
        expect(await snapshot()).toEqual(before)
      }
      const placed = await post({ ...body, tableToken: seed.openTableToken }, { 'cookie': cookie, 'idempotency-key': crypto.randomUUID() })
      expect(placed.status).toBe(201)
      expect(await placed.json()).toMatchObject({ orderType: 'dine_in', table: { label: 'T01' } })
      expect(await snapshot()).toMatchObject({ orders: 1, lines: 1, keys: 1 })
    }
    finally {
      db.close()
    }
  })
})

// Tracking (step 6.5a, D106): the customer's list and cancelling while unpaid, as `tracker` (whose
// orders no other file touches).
describe('the customer\'s orders over HTTP (D106)', () => {
  const cancel = (id: string, body: unknown, headers: Record<string, string>) =>
    fetch(url(`/api/c/nuk/shop/orders/${id}/cancel`), { method: 'POST', headers: { 'content-type': 'application/json', origin, ...headers }, body: JSON.stringify(body) })

  it('lists them; cancels an unpaid one once (the same key answers the same); refuses signed out and someone else', async () => {
    const cookie = await signIn(seed.customers.tracker)
    const order = await (await post(await anOrder(), { 'cookie': cookie, 'idempotency-key': crypto.randomUUID() })).json() as Order
    expect(order.version).toBe(1)

    const list = await (await fetch(url('/api/c/nuk/shop/orders?pageSize=5'), { headers: { cookie } })).json() as CustomerOrders
    expect(list.inProgress.map(o => o.id)).toContain(order.id)
    expect(list.past.pageSize).toBe(5)
    expect((await fetch(url('/api/c/nuk/shop/orders'))).status).toBe(401)

    const other = await signIn(seed.customers.verified)
    expect((await cancel(order.id, { version: 1 }, { 'cookie': other, 'idempotency-key': crypto.randomUUID() })).status).toBe(404)
    expect((await cancel(order.id, { version: 1 }, { 'idempotency-key': crypto.randomUUID() })).status).toBe(401)
    expect((await cancel(order.id, { version: 1 }, { cookie })).status).toBe(400)

    const key = crypto.randomUUID()
    const first = await cancel(order.id, { version: 1 }, { cookie, 'idempotency-key': key })
    expect(first.status).toBe(200)
    expect(await first.json()).toMatchObject({ status: 'cancelled', version: 2, cancellation: { by: 'customer', reason: null } })
    expect((await cancel(order.id, { version: 1 }, { cookie, 'idempotency-key': key })).status).toBe(200)
    const again = await cancel(order.id, { version: 2 }, { cookie, 'idempotency-key': crypto.randomUUID() })
    expect([again.status, (await again.json()).data.code]).toEqual([409, 'ORDER_CHANGED'])

    const after = await (await fetch(url('/api/c/nuk/shop/orders'), { headers: { cookie } })).json() as CustomerOrders
    expect(after.inProgress.map(o => o.id)).not.toContain(order.id)
    expect(after.past.items[0]).toMatchObject({ id: order.id, status: 'cancelled', itemCount: 2 })
  })
})
