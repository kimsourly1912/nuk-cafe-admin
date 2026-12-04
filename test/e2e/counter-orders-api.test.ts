import { url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { CheckoutQuote, CounterOrder, CounterQueue, Order } from '#shared/contracts/orders'
import type { PublicMenu } from '#shared/contracts/public-menu'
import type { OrderHistoryDetail } from '#shared/contracts/reports'
import { expectHttpError } from './support/api-errors'
import { setupE2e } from './support/mock-api'
import { signInHttp as signIn } from './support/http-auth'

await setupE2e()

// The counter's order routes (step 6.3, D101) on the built server and its seeded database: real
// sessions and branch membership, the permission each command needs, idempotency keys and HTTP
// codes. The rules themselves are covered by the server tests (counter.service.test.ts).

const seed = inject('shopSeed')
const origin = new URL(url('/')).origin
const counter = (path = '') => url(`/api/c/nuk/counter/${seed.openBranchId}/orders${path}`)

const send = (path: string, cookie: string, body: unknown, key: string | null = crypto.randomUUID()) =>
  fetch(path, { method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, ...(key ? { 'idempotency-key': key } : {}) }, body: JSON.stringify(body) })

/** An order placed by the seeded counter customer (Banana Bread at Riverside). */
async function placeOrder(cookie: string, tableToken: string | null = null) {
  const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
  const bread = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)]).find(i => i.name === 'Banana Bread')!
  const lines = [{ itemId: bread.id, variationId: bread.variations[0]!.id, quantity: 1, note: null }]
  const input = { branchId: seed.openBranchId, lines }
  const price = await fetch(url('/api/c/nuk/public/checkout/quote'), { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(input) })
  expect(price.status).toBe(200)
  const quote = await price.json() as CheckoutQuote
  const response = await send(url('/api/c/nuk/shop/orders'), cookie, { ...input, tableToken, expectedTotalMinor: quote.totalMinor })
  expect(response.status).toBe(201)
  return await response.json() as Order
}

describe('the counter over HTTP', () => {
  it('a shift runs from the table QR to two cashiers and one payment in the branch report', async () => {
    const customer = await signIn(seed.customers.counterCustomer)
    const placed = await placeOrder(customer, seed.openTableToken)
    expect(placed).toMatchObject({ orderType: 'dine_in', table: { label: 'T01' } })
    const cashiers = await Promise.all([signIn(seed.customers.cashier), signIn(seed.customers.manager)])
    const cashier = cashiers[0]!

    const queue = await (await fetch(counter(), { headers: { cookie: cashier } })).json() as CounterQueue
    const inQueue = queue.orders.find(order => order.id === placed.id)!
    expect(inQueue).toMatchObject({ status: 'awaiting_payment', version: 1, customer: { name: 'Pisey Ly' }, payment: null })

    const [popupManager, beanOwner] = await Promise.all([signIn(seed.customers.popupManager), signIn(seed.customers.beanOwner)])
    const bean = seed.secondCafe
    const deniedPayment = { version: 1, method: 'cash_usd' }
    await expectHttpError(await send(url(`/api/c/nuk/counter/${seed.popupBranchId}/orders/${placed.id}/pay`), popupManager, deniedPayment), 404, 'NOT_FOUND')
    await expectHttpError(await send(url(`/api/c/${bean.slug}/counter/${bean.branchId}/orders/${placed.id}/pay`), beanOwner, deniedPayment), 404, 'NOT_FOUND')
    const untouched = await fetch(counter(`/${placed.id}`), { headers: { cookie: cashier } })
    expect(untouched.status).toBe(200)
    expect(await untouched.json()).toMatchObject({ id: placed.id, status: 'awaiting_payment', version: 1, payment: null })

    // A command without an Idempotency-Key is refused.
    await expectHttpError(await send(counter(`/${placed.id}/pay`), cashier, { version: 1, method: 'cash_usd' }, null), 400, 'VALIDATION_FAILED')

    const owner = await signIn(seed.owner)
    const refundPath = (orderId: string, branchId = seed.openBranchId) => url(`/api/c/nuk/admin/branches/${branchId}/orders/${orderId}/refund`)
    const refund = { version: 1, returnMethod: 'cash', note: 'Payment returned' }
    await expectHttpError(await send(refundPath(placed.id), owner, refund), 409, 'ORDER_NOT_REFUNDABLE')
    await expectHttpError(await send(refundPath(crypto.randomUUID()), owner, refund), 404, 'NOT_FOUND')
    const invalidRefund = await expectHttpError(await send(refundPath(placed.id), owner, { ...refund, note: '' }), 400, 'VALIDATION_FAILED')
    expect(invalidRefund.fieldErrors).toEqual({ note: ['Say why the money went back'] })

    const attempts = await Promise.all(cashiers.map(async (cookie) => {
      const key = crypto.randomUUID()
      const response = await send(counter(`/${placed.id}/pay`), cookie, { version: 1, method: 'cash_usd' }, key)
      return { key, cookie, response }
    }))
    expect(attempts.map(attempt => attempt.response.status).sort()).toEqual([200, 409])
    const paid = attempts.find(attempt => attempt.response.ok)!
    const lost = attempts.find(attempt => !attempt.response.ok)!
    await expectHttpError(lost.response, 409, 'ORDER_CHANGED')
    const paidOrder = await paid.response.json() as CounterOrder
    expect(paidOrder).toMatchObject({ status: 'preparing', version: 2, payment: { method: 'cash_usd' } })
    // The same key again: the same answer, still one payment.
    expect(await (await send(counter(`/${placed.id}/pay`), paid.cookie, { version: 1, method: 'cash_usd' }, paid.key)).json()).toEqual(paidOrder)
    // Another key: the order moved on.
    const again = await send(counter(`/${placed.id}/pay`), cashier, { version: 1, method: 'cash_usd' })
    expect([again.status, (await again.json()).data.code]).toEqual([409, 'ORDER_CHANGED'])

    expect((await (await send(counter(`/${placed.id}/ready`), cashier, { version: 2 })).json()).status).toBe('ready')
    const cancel = await send(counter(`/${placed.id}/cancel`), cashier, { version: 3, reason: 'customer_changed_mind', returnMethod: 'cash' })
    expect([cancel.status, (await cancel.json()).data.code]).toEqual([409, 'ORDER_NOT_CANCELLABLE'])
    expect((await (await send(counter(`/${placed.id}/complete`), cashier, { version: 3 })).json()).status).toBe('completed')

    // The customer sees it too.
    const mine = await (await fetch(url(`/api/c/nuk/shop/orders/${placed.id}`), { headers: { cookie: customer } })).json() as Order
    expect(mine.status).toBe('completed')
    const single = await (await fetch(counter(`/${placed.id}`), { headers: { cookie: cashier } })).json() as CounterOrder
    expect(single.status).toBe('completed')

    const report = await fetch(url(`/api/c/nuk/counter/${seed.openBranchId}/reports/orders/${placed.id}`), { headers: { cookie: cashiers[1]! } })
    expect(report.status).toBe(200)
    const detail = await report.json() as OrderHistoryDetail
    expect(detail).toMatchObject({ status: 'completed', orderType: 'dine_in', tableLabel: 'T01', payment: { state: 'paid', method: 'cash_usd', amountMinor: placed.totalMinor } })
    expect(detail.timeline.filter(event => event.toStatus === 'preparing')).toHaveLength(1)

    const read = (path: string, cookie: string) => fetch(url(path), { headers: { cookie } })
    const period = (branchId: string) => `?branchId=${branchId}&from=${detail.businessDate}&to=${detail.businessDate}`
    const reportPath = '/api/c/nuk/admin/reports'
    const beanReportPath = `/api/c/${bean.slug}/admin/reports`
    const csv = `/summary.csv${period(seed.openBranchId)}`
    const beanPeriod = period(bean.branchId)
    expect((await read(`${reportPath}/orders/${placed.id}`, owner)).status).toBe(200)
    const exported = await read(`${reportPath}${csv}`, owner)
    expect(exported.status).toBe(200)
    expect(exported.headers.get('content-type')).toContain('text/csv')
    expect(await exported.text()).not.toBe('')
    await expectHttpError(await read(`${reportPath}${csv}`, cashiers[1]!), 403, 'FORBIDDEN')
    expect((await read(`${beanReportPath}/summary${beanPeriod}`, beanOwner)).status).toBe(200)
    await expectHttpError(await read(`${beanReportPath}/summary${beanPeriod}`, owner), 403, 'FORBIDDEN')
    await expectHttpError(await read(`${beanReportPath}/summary.csv${beanPeriod}`, owner), 403, 'FORBIDDEN')
    await expectHttpError(await read(`${beanReportPath}/orders/${placed.id}`, beanOwner), 404, 'NOT_FOUND')
    await expectHttpError(await read(`/api/c/nuk/counter/${seed.popupBranchId}/reports/orders/${placed.id}`, popupManager), 404, 'NOT_FOUND')

    const refundKey = crypto.randomUUID()
    const refundInput = { ...refund, version: detail.version }
    const refunded = await send(refundPath(placed.id), owner, refundInput, refundKey)
    expect(refunded.status).toBe(200)
    const returned = await refunded.json() as OrderHistoryDetail
    expect(returned).toMatchObject({ id: placed.id, version: detail.version + 1, payment: { state: 'refunded', returnMethod: 'cash' } })
    await expectHttpError(await send(refundPath(placed.id, seed.popupBranchId), owner, refundInput, refundKey), 404, 'NOT_FOUND')
    const replay = await send(refundPath(placed.id), owner, refundInput, refundKey)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(returned)
  })

  it('a customer, or staff of another branch, doesn\'t reach the counter: 404, like an unknown branch; signed out: 401', async () => {
    const customer = await signIn(seed.customers.counterCustomer)
    expect((await fetch(counter(), { headers: { cookie: customer } })).status).toBe(404)
    const cashier = await signIn(seed.customers.cashier)
    expect((await fetch(url(`/api/c/nuk/counter/${seed.closedBranchId}/orders`), { headers: { cookie: cashier } })).status).toBe(404)
    expect((await fetch(counter())).status).toBe(401)
  })

  it('a cancelled unpaid order needs a reason; "Other" needs words', async () => {
    const customer = await signIn(seed.customers.counterCustomer)
    const placed = await placeOrder(customer)
    const cashier = await signIn(seed.customers.cashier)
    const refused = await send(counter(`/${placed.id}/cancel`), cashier, { version: 1, reason: 'other' })
    expect([refused.status, Object.keys((await refused.json()).data.fieldErrors)]).toEqual([400, ['note']])
    const cancelled = await send(counter(`/${placed.id}/cancel`), cashier, { version: 1, reason: 'other', note: 'Left the cafe' })
    expect((await cancelled.json()).status).toBe('cancelled')
  })
})
