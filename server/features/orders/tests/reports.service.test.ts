import { paymentsCollected } from '#server/features/orders/reports.repository'
import { eq, sql } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { PayOrderInput } from '#shared/contracts/orders'
import { REFUND_DAYS, toRiel } from '#shared/contracts/orders'
import { itemSalesQuerySchema, orderHistoryQuerySchema, reportPeriodQuerySchema } from '#shared/contracts/reports'
import { updateBranchSettings } from '#server/features/branches'
import type { Actor, BranchActor } from '#server/features/identity'
import { createCategory, createItem, publishItem, updateCategory, updateItem } from '#server/features/menu'
import { cancelOrderAtCounter, markOrderReady, payOrder, setExchangeRate } from '#server/features/orders/counter.service'
import { expireUnpaidOrders } from '#server/features/orders/expiry.service'
import { cancelMyOrder, placeOrder } from '#server/features/orders/orders.service'
import { contentDisposition, csvCell, csvFilename, moneyText } from '#server/features/orders/reports.csv'
import { counterPayments } from '#server/features/orders/orders.schema'
import { itemsMessage, periodText } from '#server/features/orders/reports.message'
import { itemSalesExport, itemSalesReport, orderHistory, orderHistoryDetail, orderHistoryExport, reportBranches, reportMessage, reportSummary, reportToday, summaryExport } from '#server/features/orders/reports.service'
import { businessDateAt, paymentWindows, periodInstants, sameTimeDaysBefore } from '#server/features/orders/reports.rules'
import { apiContract } from '#shared/contracts/api'
import { expectOutput } from '#server/tests/support/contract'
import { createTestDb, createUser, ensureTenant, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { parseInput } from '#server/utils/validation'

// The reports (step 8.1, docs/plans/reports.md, D110) against the real menu, order, counter and
// expiry services and the migrations. One Monday of orders, with every number worked out by hand.

let db: Db
const admin: Actor = { userId: 'admin-1', tenantId: TEST_TENANT, role: 'owner' }
let branchId: string
let latte: { itemId: string, variationId: string, version: number }
let croissant: { itemId: string, variationId: string }
let coffeeId: string
let cashier: BranchActor
const customers: Actor[] = []

/** Local time in Phnom Penh (UTC+7). */
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`)
const MON = '2026-09-28'
const TUE = '2026-09-29'
const RATE = 4100

/** Open 07:00 to 02:00 (past midnight) every day. */
const hours = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 420, endMinute: 120 }))

async function item(categoryId: string, name: string, priceMinor: number) {
  const draft = await createItem(db, admin, { categoryId, name, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  const published = await publishItem(db, admin, draft.id, { version: draft.version })
  return { itemId: published.id, variationId: published.variations[0]!.id, version: published.version }
}

let customerIndex = 0
/** Each order by its own customer (a customer may only have 2 unpaid). */
async function place(when: Date, lines: { item: { itemId: string, variationId: string }, quantity: number, note?: string }[], totalMinor: number) {
  const customer = customers[customerIndex++ % customers.length]!
  const { orderId } = await placeOrder(db, customer, {
    branchId,
    tableToken: null,
    lines: lines.map(line => ({ itemId: line.item.itemId, variationId: line.item.variationId, modifierIds: [], quantity: line.quantity, note: line.note ?? null })),
    expectedTotalMinor: totalMinor,
  }, crypto.randomUUID(), when)
  return { orderId, customer }
}

const pay = (orderId: string, when: Date, input: PayOrderInput = { version: 1, method: 'cash_usd' }) =>
  payOrder(db, cashier, orderId, input, crypto.randomUUID(), when)

const period = (from: string, to = from) => parseInput(reportPeriodQuerySchema, { branchId, from, to })

beforeEach(async () => {
  db = await createTestDb()
  await setPlan(db, 'business')
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh', status: 'active' })
  await updateBranchSettings(db, admin, branchId, { version: 1, hours })
  const coffee = await createCategory(db, admin, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })
  const bakery = await createCategory(db, admin, { name: 'Bakery', description: '', parentId: null, availabilityRuleIds: [] })
  coffeeId = coffee.id
  latte = await item(coffee.id, 'Iced Latte', 875)
  croissant = await item(bakery.id, 'Croissant', 300)
  customers.length = 0
  customerIndex = 0
  for (const name of ['Sokha Chan', 'Dara Sok', 'Vanna Lim', 'Bopha Keo', 'Rithy Om', 'Maly Chea', 'Nita Heng', 'Sina Ly']) {
    customers.push({ userId: (await createUser(db, `${name.split(' ')[0]!.toLowerCase()}@example.com`, name)).id, tenantId: TEST_TENANT, role: 'customer' })
  }
  cashier = { userId: (await createUser(db, 'sophea@example.com', 'Sophea Meas')).id, tenantId: TEST_TENANT, role: 'customer', branchId, branchRole: 'staff' }
  const rateSetter: Actor = { userId: (await createUser(db, 'kim@example.com', 'Kim')).id, tenantId: TEST_TENANT, role: 'owner' }
  await setExchangeRate(db, rateSetter, { version: 0, khrPerUsd: RATE }, at(MON, '06:00'))
})

/**
 * Monday's orders:
 * A 09:00 latte, paid cash USD 09:05 ($8.75) · B 10:00 two croissants, paid KHQR 10:05 ($6.00)
 * C 11:00 latte, paid cash riel 11:05 ($8.75 = ៛35,900) · E 13:00 latte, never paid (expires 13:30)
 * F 13:10 latte, cancelled by its customer · G 14:00 latte, paid 14:05, cancelled by the cafe on
 * Tuesday 09:00 with the money returned · H 00:10 Tuesday latte, paid 00:30 (both still Monday's business
 * day). Paid Monday: A, B, C, G, H = $41.00 in 5 orders.
 */
async function monday() {
  const a = await place(at(MON, '09:00'), [{ item: latte, quantity: 1, note: 'Less ice' }], 875)
  await pay(a.orderId, at(MON, '09:05'))
  const b = await place(at(MON, '10:00'), [{ item: croissant, quantity: 2 }], 600)
  await pay(b.orderId, at(MON, '10:05'), { version: 1, method: 'khqr', reference: '8812' })
  const c = await place(at(MON, '11:00'), [{ item: latte, quantity: 1 }], 875)
  await pay(c.orderId, at(MON, '11:05'), { version: 1, method: 'cash_khr', khrPerUsd: RATE })
  const e = await place(at(MON, '13:00'), [{ item: latte, quantity: 1 }], 875)
  await expireUnpaidOrders(db, at(MON, '13:31'))
  const f = await place(at(MON, '13:10'), [{ item: latte, quantity: 1 }], 875)
  await cancelMyOrder(db, f.customer, f.orderId, { version: 1 }, crypto.randomUUID(), at(MON, '13:12'))
  const g = await place(at(MON, '14:00'), [{ item: latte, quantity: 1 }], 875)
  await pay(g.orderId, at(MON, '14:05'))
  await cancelOrderAtCounter(db, cashier, g.orderId, { version: 2, reason: 'item_unavailable', note: null, returnMethod: 'cash' }, crypto.randomUUID(), at(TUE, '09:00'))
  const h = await place(at(TUE, '00:10'), [{ item: latte, quantity: 1 }], 875)
  await pay(h.orderId, at(TUE, '00:30'), { version: 1, method: 'khqr', reference: null })
  return { a, b, c, e, f, g, h }
}

describe('business days (D110)', () => {
  it('run from 04:00 to 04:00 in the branch\'s zone: start included, end excluded', () => {
    const { start, end } = periodInstants({ from: MON, to: MON }, 'Asia/Phnom_Penh')
    expect(start.toISOString()).toBe('2026-09-27T21:00:00.000Z')
    expect(end.toISOString()).toBe('2026-09-28T21:00:00.000Z')
    expect(businessDateAt(at(TUE, '00:30'), 'Asia/Phnom_Penh')).toBe(MON)
    expect(businessDateAt(at(TUE, '03:59'), 'Asia/Phnom_Penh')).toBe(MON)
    expect(businessDateAt(at(TUE, '04:00'), 'Asia/Phnom_Penh')).toBe(TUE)
    // Another zone: New York in daylight saving time (UTC-4).
    expect(periodInstants({ from: MON, to: TUE }, 'America/New_York').start.toISOString()).toBe('2026-09-28T08:00:00.000Z')
  })

  it('a period ends on or after it starts, and covers at most 93 days', async () => {
    await expectApiError(() => parseInput(reportPeriodQuerySchema, { branchId: 'b', from: TUE, to: MON }), 400, 'VALIDATION_FAILED')
    await expectApiError(() => parseInput(reportPeriodQuerySchema, { branchId: 'b', from: '2026-01-01', to: '2026-04-04' }), 400, 'VALIDATION_FAILED')
    expect(parseInput(reportPeriodQuerySchema, { branchId: 'b', from: '2026-01-01', to: '2026-04-03' }).to).toBe('2026-04-03')
  })
})

describe('SQL payment bucket boundaries', () => {
  it.each([
    ['2026-03-07', 'America/New_York', 23],
    ['2026-10-31', 'America/New_York', 25],
    ['2026-09-28', 'Asia/Phnom_Penh', 24],
  ])('covers the whole business day once across offset changes (%s, %s)', (date, zone, hours) => {
    const period = { from: String(date), to: String(date) }
    const windows = paymentWindows(period, String(zone))
    const range = periodInstants(period, String(zone))
    expect(windows[0]!.start).toBe(range.start.getTime())
    expect(windows.at(-1)!.end).toBe(range.end.getTime())
    expect(windows.reduce((sum, window) => sum + window.end - window.start, 0)).toBe(Number(hours) * 3600_000)
    for (let i = 1; i < windows.length; i++) expect(windows[i]!.start).toBe(windows[i - 1]!.end)
    expect(windows.every(window => window.end > window.start)).toBe(true)
  })
})

describe('the summary (D110)', () => {
  it('aggregates many sales into one SQL bucket and explicitly rejects another tenant scope', async () => {
    for (let i = 0; i < 25; i++) {
      const order = await place(at(MON, '09:00'), [{ item: latte, quantity: 1 }], 875)
      await pay(order.orderId, at(MON, '09:05'))
    }
    const range = { branchId, ...periodInstants({ from: MON, to: MON }, 'Asia/Phnom_Penh') }
    const windows = paymentWindows({ from: MON, to: MON }, 'Asia/Phnom_Penh')
    const buckets = await paymentsCollected(db, { tenantId: TEST_TENANT, ...range }, windows)
    expect(buckets).toHaveLength(1)
    expect(buckets[0]).toMatchObject({ method: 'cash_usd', orders: 25, amountMinor: 21875 })
    await ensureTenant(db, 'other-cafe')
    expect(await paymentsCollected(db, { tenantId: 'other-cafe', ...range }, windows)).toEqual([])
    const summary = await reportSummary(db, TEST_TENANT, period(MON), at(TUE, '12:00'))
    expect(summary.paid).toEqual({ salesMinor: 21875, orders: 25, averageMinor: 875 })
    expect(summary.trend.points.find(point => point.key === '09')).toEqual({ key: '09', salesMinor: 21875, orders: 25 })
    // The maximum allowed period still uses one JSON parameter, rather than two per day.
    const largest = await paymentsCollected(db, { tenantId: TEST_TENANT, ...range }, paymentWindows({ from: MON, to: '2026-12-29' }, 'Asia/Phnom_Penh'))
    expect(largest.reduce((sum, row) => sum + row.orders, 0)).toBe(25)
  })

  it('counts each paid order once, at payment time, and refunds when the money went back', async () => {
    await monday()
    const summary = await reportSummary(db, TEST_TENANT, period(MON), at(TUE, '12:00'))
    expect(summary.paid).toEqual({ salesMinor: 4100, orders: 5, averageMinor: 820 })
    expect(summary.refunds).toEqual({ amountMinor: 0, orders: 0, byMethod: [{ method: 'cash', amountMinor: 0, orders: 0 }, { method: 'khqr', amountMinor: 0, orders: 0 }] })
    expect(summary.netSalesMinor).toBe(4100)
    expect(summary.payments).toEqual([
      { method: 'cash_usd', orders: 2, amountMinor: 1750, amountKhr: null },
      { method: 'cash_khr', orders: 1, amountMinor: 875, amountKhr: toRiel(875, RATE) },
      { method: 'khqr', orders: 2, amountMinor: 1475, amountKhr: null },
    ])
    expect(toRiel(875, RATE)).toBe(35_900)
    // Placed Monday and cancelled unpaid: E expired (the system), F by its customer. G was paid.
    expect(summary.cancelledUnpaid).toEqual({ customer: 1, cafe: 0, system: 1 })
    expect(summary.ordersPlaced).toBe(7)
    expect(summary.bestSellers.map(row => [row.name, row.quantity, row.salesMinor])).toEqual([['Iced Latte', 4, 3500], ['Croissant', 2, 600]])
    // Asked on Tuesday: Monday isn't today, so no live counts.
    expect(summary.current).toBeNull()
    expect(summary.period).toEqual({ from: MON, to: MON, start: '2026-09-27T21:00:00.000Z', end: '2026-09-28T21:00:00.000Z' })
    expect(summary.asOf).toBe(at(TUE, '12:00').toISOString())

    const tuesday = await reportSummary(db, TEST_TENANT, period(TUE), at(TUE, '12:00'))
    expect(tuesday.paid).toEqual({ salesMinor: 0, orders: 0, averageMinor: null })
    expect(tuesday.refunds).toMatchObject({ amountMinor: 875, orders: 1 })
    expect(tuesday.netSalesMinor).toBe(-875)
    // Asked at noon: Monday's payments until noon (A, B, C), not all of Monday's $41.00.
    expect(tuesday.previousPaidSalesMinor).toBe(2350)
  })

  it('compares today with yesterday up to the same time of the business day, finished days in full', async () => {
    await monday()
    const WED = '2026-09-30'
    const previous = async (from: string, now: Date, to = from) => (await reportSummary(db, TEST_TENANT, period(from, to), now)).previousPaidSalesMinor
    // Monday: 09:05 $8.75, 10:05 $6.00, 11:05 $8.75, 14:05 $8.75, Tuesday 00:30 $8.75.
    expect(await previous(TUE, at(TUE, '04:00'))).toBe(0)
    expect(await previous(TUE, at(TUE, '09:05'))).toBe(0)
    expect(await previous(TUE, at(TUE, '09:06'))).toBe(875)
    // Around midnight and to the end of the business day at 04:00.
    expect(await previous(TUE, at(TUE, '23:59'))).toBe(3225)
    expect(await previous(TUE, at(WED, '00:00'))).toBe(3225)
    expect(await previous(TUE, at(WED, '00:31'))).toBe(4100)
    expect(await previous(TUE, at(WED, '03:59'))).toBe(4100)
    // From 04:00 Tuesday is finished: whole days, and never Tuesday's own sales.
    const tuesday = await place(at(TUE, '08:00'), [{ item: latte, quantity: 1 }], 875)
    await pay(tuesday.orderId, at(TUE, '08:05'))
    expect(await previous(TUE, at(WED, '04:00'))).toBe(4100)
    expect(await previous(TUE, at(WED, '09:00'))).toBe(4100)
    // A longer period that ends today stops as many days back as it's long: two days, so Monday.
    expect(await previous(TUE, at(WED, '09:05'), WED)).toBe(0)
    expect(await previous(TUE, at(WED, '10:06'), WED)).toBe(1475)
    const THU = '2026-10-01'
    expect(await previous(TUE, at(THU, '00:31'), WED)).toBe(4100)
    // Finished: in full again, from 04:00 on Thursday.
    expect(await previous(TUE, at(THU, '04:00'), WED)).toBe(4100)
    // "Last 7 days" and "This month": Monday is the last day of the 7 (or 30) before.
    expect(await previous(TUE, at('2026-10-05', '11:06'), '2026-10-05')).toBe(2350)
    expect(await previous(TUE, at('2026-10-06', '09:00'), '2026-10-05')).toBe(4100)
    expect(await previous(TUE, at('2026-10-28', '09:06'), '2026-10-28')).toBe(875)

    // The Overview says the same, for each branch and never from another cafe.
    const airport = newId()
    await insertBranch(db, { id: airport, name: 'Airport', timezone: 'Asia/Phnom_Penh', status: 'active' })
    await insertBranch(db, { id: newId(), name: 'Elsewhere', timezone: 'Asia/Phnom_Penh', tenantId: 'other-cafe' })
    const today = async (tenantId: string) => (await reportToday(db, tenantId, at(TUE, '12:00'))).map(entry => [entry.branch.name, entry.summary.previousPaidSalesMinor])
    expect(await today(TEST_TENANT)).toEqual([['Airport', 0], ['Riverside', 2350]])
    expect(await today('other-cafe')).toEqual([['Elsewhere', 0]])
  })

  it('splits refunds by how the money went back, on the business day it did', async () => {
    const o = await monday()
    const WED = '2026-09-30'
    // G ($8.75, paid in cash) went back in cash Tuesday 09:00. B ($6.00, KHQR) goes back in cash and C
    // ($8.75, riel) by KHQR at 03:59 Wednesday, still Tuesday's business day; H by KHQR at 04:00, Wednesday's.
    const back = (orderId: string, returnMethod: 'cash' | 'khqr', when: Date) =>
      cancelOrderAtCounter(db, cashier, orderId, { version: 2, reason: 'other', note: 'Spilled', returnMethod }, crypto.randomUUID(), when)
    await back(o.b.orderId, 'cash', at(WED, '03:59'))
    await back(o.c.orderId, 'khqr', at(WED, '03:59'))
    await back(o.h.orderId, 'khqr', at(WED, '04:00'))

    const refunds = async (from: string, to = from, branch = branchId, tenant = TEST_TENANT) => (await reportSummary(db, tenant, { branchId: branch, from, to }, at(WED, '12:00'))).refunds
    const none = [{ method: 'cash', amountMinor: 0, orders: 0 }, { method: 'khqr', amountMinor: 0, orders: 0 }]
    expect(await refunds(MON)).toEqual({ amountMinor: 0, orders: 0, byMethod: none })
    expect(await refunds(TUE)).toEqual({ amountMinor: 2350, orders: 3, byMethod: [{ method: 'cash', amountMinor: 1475, orders: 2 }, { method: 'khqr', amountMinor: 875, orders: 1 }] })
    expect(await refunds(WED)).toEqual({ amountMinor: 875, orders: 1, byMethod: [none[0], { method: 'khqr', amountMinor: 875, orders: 1 }] })
    // What was paid per method stays as it was.
    expect((await reportSummary(db, TEST_TENANT, period(MON), at(WED, '12:00'))).payments.map(p => p.amountMinor)).toEqual([1750, 875, 1475])

    // Another branch, and another cafe's branch, have none of it.
    const airport = newId()
    await insertBranch(db, { id: airport, name: 'Airport', timezone: 'Asia/Phnom_Penh', status: 'active' })
    const elsewhere = newId()
    await insertBranch(db, { id: elsewhere, name: 'Elsewhere', timezone: 'Asia/Phnom_Penh', tenantId: 'other-cafe' })
    await setPlan(db, 'business', { tenantId: 'other-cafe' })
    expect((await refunds(MON, WED, airport)).byMethod).toEqual(none)
    expect((await refunds(MON, WED, elsewhere, 'other-cafe')).byMethod).toEqual(none)
    await expectApiError(() => refunds(MON, WED, branchId, 'other-cafe'), 404, 'NOT_FOUND')

    // The message and the CSV say it too.
    const message = await reportMessage(db, TEST_TENANT, { kind: 'summary', query: period(TUE) }, { attachCsv: true }, at(WED, '12:00'))
    expect(message.text).toContain('Refunds −$23.50 (3)')
    expect(message.text).toContain('Given back: Cash −$14.75 · KHQR −$8.75')
    expect(message.csv!.csv).toContain('Refunds given back,Cash,2,-14.75,\r\nRefunds given back,KHQR,1,-8.75,\r\n')
    expect((await reportMessage(db, TEST_TENANT, { kind: 'summary', query: period(MON) }, { attachCsv: false }, at(WED, '12:00'))).text).not.toContain('Given back')
  })

  it('shows a refund without a saved method as not recorded, never guessed', async () => {
    const o = await monday()
    // The database refuses such a row today (`counter_payments_return_check`): one from before is made by hand.
    await db.run(sql`pragma ignore_check_constraints = on`)
    await db.update(counterPayments).set({ returnedAt: at(TUE, '10:00') }).where(eq(counterPayments.orderId, o.b.orderId))
    await db.run(sql`pragma ignore_check_constraints = off`)
    const summary = await reportSummary(db, TEST_TENANT, period(TUE), at(TUE, '12:00'))
    expect(summary.refunds).toEqual({ amountMinor: 1475, orders: 2, byMethod: [{ method: 'cash', amountMinor: 875, orders: 1 }, { method: 'khqr', amountMinor: 0, orders: 0 }, { method: null, amountMinor: 600, orders: 1 }] })
    expectOutput(apiContract.admin.reports.summary, summary)
    const message = await reportMessage(db, TEST_TENANT, { kind: 'summary', query: period(TUE) }, { attachCsv: true }, at(TUE, '12:00'))
    expect(message.text).toContain('Given back: Cash −$8.75 · Not recorded −$6.00')
    expect(message.csv!.csv).toContain('Refunds given back,Not recorded,1,-6.00,')
  })

  it('finds the same time days back on the branch\'s clock when the clock changed between', () => {
    // New York goes back an hour on Sunday 1 November 2026 at 02:00.
    expect(sameTimeDaysBefore(new Date('2026-11-01T15:30:20.000Z'), 1, 'America/New_York').toISOString()).toBe('2026-10-31T14:30:20.000Z')
    expect(sameTimeDaysBefore(new Date('2026-11-04T15:30:20.000Z'), 7, 'America/New_York').toISOString()).toBe('2026-10-28T14:30:20.000Z')
    expect(sameTimeDaysBefore(at(TUE, '00:30'), 1, 'Asia/Phnom_Penh')).toEqual(at(MON, '00:30'))
  })

  it('shows sales by hour for one day, by business date for longer', async () => {
    await monday()
    const day = await reportSummary(db, TEST_TENANT, period(MON), at(TUE, '12:00'))
    expect(day.trend.unit).toBe('hour')
    expect(day.trend.points.map(p => p.key)).toEqual(['04', '05', '06', '07', '08', '09', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '00', '01', '02', '03'])
    const sales = Object.fromEntries(day.trend.points.filter(p => p.orders).map(p => [p.key, p.salesMinor]))
    expect(sales).toEqual({ '09': 875, '10': 600, '11': 875, '14': 875, '00': 875 })

    const week = await reportSummary(db, TEST_TENANT, period(MON, '2026-10-04'), at(TUE, '12:00'))
    expect(week.trend.unit).toBe('day')
    expect(week.trend.points).toHaveLength(7)
    expect(week.trend.points[0]).toEqual({ key: MON, salesMinor: 4100, orders: 5 })
  })

  it('counts current orders live, only when the period includes today', async () => {
    const waiting = await place(at(MON, '15:00'), [{ item: latte, quantity: 1 }], 875)
    const preparing = await place(at(MON, '15:01'), [{ item: latte, quantity: 1 }], 875)
    await pay(preparing.orderId, at(MON, '15:02'))
    const ready = await place(at(MON, '15:03'), [{ item: latte, quantity: 1 }], 875)
    await pay(ready.orderId, at(MON, '15:04'))
    await markOrderReady(db, cashier, ready.orderId, { version: 2 }, crypto.randomUUID(), at(MON, '15:05'))
    expect(waiting).toBeTruthy()
    const summary = await reportSummary(db, TEST_TENANT, period(MON), at(MON, '15:10'))
    expect(summary.current).toEqual({ awaitingPayment: 1, preparing: 1, ready: 1 })
    const message = async (now: Date) => (await reportMessage(db, TEST_TENANT, { kind: 'summary', query: period(MON) }, { attachCsv: false }, now)).text
    expect(await message(at(MON, '15:10'))).toContain('Still open: 1 waiting for payment, 1 preparing, 1 ready')
    // Past its 30 minutes, a waiting order isn't counted (the expiry task cancels it).
    expect((await reportSummary(db, TEST_TENANT, period(MON), at(MON, '15:40'))).current?.awaitingPayment).toBe(0)
  })
})

describe('today in every branch (the Overview, D155)', () => {
  it('is each active branch\'s Summary for its own business date, as of one instant', async () => {
    await monday()
    const airport = newId()
    await insertBranch(db, { id: airport, name: 'Airport', timezone: 'Asia/Tokyo', status: 'active' })
    await insertBranch(db, { id: newId(), name: 'Closed', timezone: 'Asia/Phnom_Penh', status: 'archived' })
    // 03:00 Tuesday in Phnom Penh is still Monday's business day; in Tokyo (two hours ahead) it's Tuesday 05:00.
    const now = at(TUE, '03:00')
    const today = await reportToday(db, TEST_TENANT, now)

    expect(today.map(entry => [entry.branch.name, entry.branch.today])).toEqual([['Airport', TUE], ['Riverside', MON]])
    const riverside = today.find(entry => entry.branch.id === branchId)!
    expect(riverside.summary).toEqual(await reportSummary(db, TEST_TENANT, period(MON), now))
    expect(riverside.summary.paid.salesMinor).toBe(4100)
    expect(today.find(entry => entry.branch.id === airport)!.summary.paid).toEqual({ salesMinor: 0, orders: 0, averageMinor: null })
    expectOutput(apiContract.admin.reports.today, today)
  })

  it('reads only the asking cafe\'s branches', async () => {
    await monday()
    await insertBranch(db, { id: newId(), name: 'Elsewhere', timezone: 'Asia/Phnom_Penh', tenantId: 'other-cafe' })
    const mine = await reportToday(db, TEST_TENANT, at(MON, '15:00'))
    expect(mine.map(entry => entry.branch.name)).toEqual(['Riverside'])
    const theirs = await reportToday(db, 'other-cafe', at(MON, '15:00'))
    expect(theirs.map(entry => entry.branch.name)).toEqual(['Elsewhere'])
    expect(theirs[0]!.summary.ordersPlaced).toBe(0)
    expect(theirs[0]!.summary.paid.salesMinor).toBe(0)
  })

  it('is empty without an active branch', async () => {
    await ensureTenant(db, 'new-cafe')
    expect(await reportToday(db, 'new-cafe')).toEqual([])
  })
})

describe('sales by item (D110)', () => {
  it('uses the prices, names and categories as sold, not the menu\'s now', async () => {
    await monday()
    await updateItem(db, admin, latte.itemId, { version: latte.version, name: 'Latte (iced)', variations: [{ valueIds: [], priceMinor: 990, status: 'active' }] })
    const coffee = await updateCategory(db, admin, coffeeId, { version: 1, name: 'Coffee & Tea' })
    expect(coffee.name).toBe('Coffee & Tea')

    const report = await itemSalesReport(db, TEST_TENANT, parseInput(itemSalesQuerySchema, { branchId, from: MON, to: MON }), at(TUE, '12:00'))
    expect(report.items.map(row => [row.name, row.categoryName, row.quantity, row.salesMinor, row.refundedMinor])).toEqual([
      ['Iced Latte', 'Coffee', 4, 3500, 0],
      ['Croissant', 'Bakery', 2, 600, 0],
    ])
    expect(report.totals).toEqual({ items: 2, quantity: 6, salesMinor: 4100, refundedMinor: 0 })
    expect(report.categories.map(c => c.name)).toEqual(['Bakery', 'Coffee'])

    // G's refund counts on Tuesday, when the money went back.
    const tuesday = await itemSalesReport(db, TEST_TENANT, parseInput(itemSalesQuerySchema, { branchId, from: TUE, to: TUE }), at(TUE, '12:00'))
    expect(tuesday.items.map(row => [row.name, row.quantity, row.salesMinor, row.refundedMinor])).toEqual([['Iced Latte', 0, 0, 875]])
  })

  it('filters, sorts and pages, with totals over every matching row', async () => {
    await monday()
    const query = (over: Record<string, string>) => parseInput(itemSalesQuerySchema, { branchId, from: MON, to: MON, ...over })
    const bySales = await itemSalesReport(db, TEST_TENANT, query({ sort: 'sales', direction: 'asc', pageSize: '1' }))
    expect(bySales.items.map(row => row.name)).toEqual(['Croissant'])
    expect(bySales).toMatchObject({ total: 2, totalPages: 2, totals: { items: 2, salesMinor: 4100 } })
    expect((await itemSalesReport(db, TEST_TENANT, query({ search: 'crois' }))).totals).toEqual({ items: 1, quantity: 2, salesMinor: 600, refundedMinor: 0 })
    // A zero-width space, as Khmer keyboards add, changes nothing.
    expect((await itemSalesReport(db, TEST_TENANT, query({ search: 'cro\u200Bis' }))).totals.items).toBe(1)
    expect((await itemSalesReport(db, TEST_TENANT, query({ categoryId: coffeeId }))).items.map(row => row.name)).toEqual(['Iced Latte'])
    expect((await itemSalesReport(db, TEST_TENANT, query({ sort: 'name', direction: 'asc' }))).items.map(row => row.name)).toEqual(['Croissant', 'Iced Latte'])
  })
})

describe('order history (D110)', () => {
  it('lists the orders placed in the period with their payment and progress, filtered', async () => {
    const o = await monday()
    const query = (over: Record<string, string> = {}) => parseInput(orderHistoryQuerySchema, { branchId, from: MON, to: MON, ...over })
    const all = await orderHistory(db, TEST_TENANT, query(), at(TUE, '12:00'))
    expect(all.total).toBe(7)
    const byId = Object.fromEntries(all.orders.map(row => [row.id, [row.payment.state, row.payment.method, row.status]]))
    expect(byId[o.a.orderId]).toEqual(['paid', 'cash_usd', 'preparing'])
    expect(byId[o.e.orderId]).toEqual(['not_paid', null, 'cancelled'])
    expect(byId[o.f.orderId]).toEqual(['not_paid', null, 'cancelled'])
    expect(byId[o.g.orderId]).toEqual(['refunded', 'cash_usd', 'cancelled'])
    // Newest first by default.
    expect(all.orders[0]!.id).toBe(o.h.orderId)

    const ids = async (over: Record<string, string>) => (await orderHistory(db, TEST_TENANT, query(over))).orders.map(row => row.id).sort()
    expect(await ids({ payment: 'refunded' })).toEqual([o.g.orderId])
    expect(await ids({ payment: 'not_paid' })).toEqual([o.e.orderId, o.f.orderId].sort())
    expect(await ids({ payment: 'paid', method: 'khqr' })).toEqual([o.b.orderId, o.h.orderId].sort())
    expect(await ids({ progress: 'cancelled' })).toEqual([o.e.orderId, o.f.orderId, o.g.orderId].sort())
    expect(await ids({ search: '1' })).toEqual([o.a.orderId])
    const paged = await orderHistory(db, TEST_TENANT, query({ sort: 'total', direction: 'asc', pageSize: '2', page: '1' }))
    expect(paged).toMatchObject({ total: 7, totalPages: 4 })
    expect(paged.orders[0]!.totalMinor).toBe(600)
    // Tuesday has no orders placed (H, at 00:10 Tuesday, belongs to Monday's business day).
    expect((await orderHistory(db, TEST_TENANT, parseInput(orderHistoryQuerySchema, { branchId, from: TUE, to: TUE }))).total).toBe(0)
  })

  it('shows an order as sold, its payment and every recorded step with who took it', async () => {
    const o = await monday()
    const g = await orderHistoryDetail(db, TEST_TENANT, o.g.orderId)
    expect(g.customerFirstName).toBe('Maly')
    expect(g.payment).toMatchObject({ state: 'refunded', method: 'cash_usd', amountMinor: 875, collectedBy: 'Sophea Meas', returnMethod: 'cash', returnedBy: 'Sophea Meas', returnedAt: at(TUE, '09:00').toISOString() })
    expect(g.timeline.map(e => [e.toStatus, e.by.kind, e.by.name, e.reason])).toEqual([
      ['awaiting_payment', 'customer', 'Maly', null],
      ['preparing', 'staff', 'Sophea Meas', null],
      ['cancelled', 'staff', 'Sophea Meas', 'item_unavailable'],
    ])
    const a = await orderHistoryDetail(db, TEST_TENANT, o.a.orderId)
    expect(a.lines).toEqual([{ itemName: 'Iced Latte', categoryName: 'Coffee', detail: '', modifiers: [], unitPriceMinor: 875, quantity: 1, totalMinor: 875, note: 'Less ice', regularUnitPriceMinor: null, promotion: null }])
    const c = await orderHistoryDetail(db, TEST_TENANT, o.c.orderId)
    expect(c.payment).toMatchObject({ method: 'cash_khr', amountKhr: 35_900, khrPerUsd: RATE })
    const e = await orderHistoryDetail(db, TEST_TENANT, o.e.orderId)
    expect(e.timeline.at(-1)).toMatchObject({ toStatus: 'cancelled', by: { kind: 'system', name: null } })
    expect(e.payment.state).toBe('not_paid')
    await expectApiError(() => orderHistoryDetail(db, TEST_TENANT, newId()), 404, 'NOT_FOUND')
  })

  it('a manager\'s detail names its branch: another branch\'s order is not found (D198)', async () => {
    const o = await monday()
    expect((await orderHistoryDetail(db, TEST_TENANT, o.a.orderId, { branchId })).id).toBe(o.a.orderId)
    await expectApiError(() => orderHistoryDetail(db, TEST_TENANT, o.a.orderId, { branchId: newId() }), 404, 'NOT_FOUND')
  })
})

describe('CSV (8.1b, D111)', () => {
  it('neutralizes formulas, quotes what needs it and keeps amounts exact', () => {
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`)
    expect(csvCell('+1')).toBe('\'+1')
    expect(csvCell('-2')).toBe('\'-2')
    expect(csvCell('@SUM(A1)')).toBe('\'@SUM(A1)')
    for (const start of ['＝', '＋', '－', '＠', '\0=', '\u001F+', '\u007F＝', '\t', '\r\n@']) expect(csvCell(`${start}1`).replace(/^"/, ''), JSON.stringify(start)).toBe(`'${start}1${start.includes('\r') ? '"' : ''}`)
    for (const name of ['Café Crème', 'Half-price', '1+1 Latte', 'A＝B', '冰拿铁', '7Up', '012', '(Hot) Tea']) expect(csvCell(name)).toBe(name)
    expect(csvCell(-3)).toBe('-3')
    expect(csvCell('Iced Latte, large')).toBe('"Iced Latte, large"')
    expect(csvCell('ឡាតេ ៛')).toBe('ឡាតេ ៛')
    expect(csvCell({ amount: '-14.00' })).toBe('-14.00')
    expect(csvCell(null)).toBe('')
    expect([moneyText(875), moneyText(-1400), moneyText(5), moneyText(0)]).toEqual(['8.75', '-14.00', '0.05', '0.00'])
    expect(csvFilename('Riverside', { from: MON, to: MON }, 'summary')).toBe('riverside-2026-09-28-summary.csv')
    expect(csvFilename('Zeta Kiosk!', { from: MON, to: TUE }, 'orders')).toBe('zeta-kiosk-2026-09-28-to-2026-09-29-orders.csv')
  })

  it('names the file after a Khmer branch, vowel signs included, and stays safe in a path and a header', async () => {
    const name = (branch: string) => csvFilename(branch, { from: MON, to: MON }, 'summary')
    expect(name('សាខាភ្នំពេញ')).toBe('សាខាភ្នំពេញ-2026-09-28-summary.csv')
    expect(name('ទួលគោក')).not.toBe(name('បឹងកេងកង'))
    expect(name('NUK សៀមរាប ២')).toBe('nuk-សៀមរាប-២-2026-09-28-summary.csv')
    expect(name('Café Éclair')).toBe('cafe-eclair-2026-09-28-summary.csv')
    // Paths, quotes, line breaks, header separators and invisible direction marks never reach the name.
    expect(name('../..\\សាខា/"x";\r\nset-cookie: a=b')).toBe('សាខា-x-set-cookie-a-b-2026-09-28-summary.csv')
    expect(name('សាខា\u202Evsc.exe\u200B')).toBe('សាខាvsc-exe-2026-09-28-summary.csv')
    expect(name('…')).toBe('branch-2026-09-28-summary.csv')
    // The longest branch name still fits a file system's 255 bytes, never cut inside a stacked letter.
    const long = name('ភ្នំ'.repeat(25))
    expect(Buffer.byteLength(long)).toBeLessThan(255)
    expect(long).not.toMatch(/\u17D2-/)

    const header = contentDisposition(name('សាខាភ្នំពេញ'))
    expect(header).toBe(`attachment; filename="_-2026-09-28-summary.csv"; filename*=UTF-8''${encodeURIComponent('សាខាភ្នំពេញ')}-2026-09-28-summary.csv`)
    // A header holds bytes only: this throws for a raw Khmer name.
    expect(new Headers({ 'content-disposition': header }).get('content-disposition')).toBe(header)
    expect(contentDisposition('riverside-2026-09-28-summary.csv')).toBe('attachment; filename="riverside-2026-09-28-summary.csv"')
    expect(contentDisposition('a"\r\nx: y.csv')).not.toMatch(/[\r\n]|a"/)

    const khmer = newId()
    await insertBranch(db, { id: khmer, name: 'សាខាភ្នំពេញ', timezone: 'Asia/Phnom_Penh', status: 'active' })
    expect((await summaryExport(db, TEST_TENANT, { branchId: khmer, from: MON, to: MON })).filename).toBe('សាខាភ្នំពេញ-2026-09-28-summary.csv')
  })

  it('exports every matching row, in the page\'s order, agreeing with the report', async () => {
    await monday()
    const items = await itemSalesExport(db, TEST_TENANT, parseInput(itemSalesQuerySchema, { branchId, from: MON, to: MON, pageSize: '1' }))
    const lines = items.csv.replace(/^\uFEFF/, '').trimEnd().split('\r\n')
    expect(items.csv.startsWith('\uFEFF')).toBe(true)
    expect(lines).toEqual([
      'Item,Category,Quantity sold,Paid sales (USD),Refunded (USD)',
      'Iced Latte,Coffee,4,35.00,0.00',
      'Croissant,Bakery,2,6.00,0.00',
    ])
    const orders = await orderHistoryExport(db, TEST_TENANT, parseInput(orderHistoryQuerySchema, { branchId, from: MON, to: MON, pageSize: '2', sort: 'number', direction: 'asc' }))
    const orderLines = orders.csv.trimEnd().split('\r\n')
    expect(orderLines).toHaveLength(1 + 7)
    expect(orderLines[1]).toBe('001,2026-09-28,2026-09-28 09:00,Pickup,,Paid,Cash USD,Preparing,8.75,')
    expect(orders.filename).toBe('riverside-2026-09-28-orders.csv')
    const summary = await summaryExport(db, TEST_TENANT, period(TUE), at(TUE, '12:00'))
    expect(summary.csv).toContain('Sales,Refunds,1,-8.75,')
    expect(summary.csv).toContain('Sales,Net sales,,-8.75,')
  })

  it('lists the active branches with today\'s business date in each zone', async () => {
    expect(await reportBranches(db, TEST_TENANT, at(TUE, '03:00'))).toEqual([{ id: branchId, name: 'Riverside', timeZone: 'Asia/Phnom_Penh', today: MON }])
  })
})

describe('Telegram message (8.1c, D112)', () => {
  it('sends the Summary\'s figures, short, with the period and when they were read', async () => {
    await monday()
    const past = await reportMessage(db, TEST_TENANT, { kind: 'summary', query: { branchId, from: MON, to: MON } }, { attachCsv: true }, at(TUE, '12:00'))
    expect(past.html).toContain('<b>Summary · Riverside</b>')
    expect(past.html).toContain('Paid sales <b>$41.00</b> · 5 orders · average $8.20')
    expect(past.text).not.toContain('<b>')
    expect(past.text).toContain('Mon 28 Sep 2026')
    expect(past.text).toContain('Business days 4:00 AM to 4:00 AM, Asia/Phnom_Penh.')
    expect(past.csv?.filename).toBe('riverside-2026-09-28-summary.csv')
    expect(past.audit).toEqual({ report: 'summary', branchId, from: MON, to: MON })
    expect(JSON.stringify(past)).not.toMatch(/@example\.com/)

    const today = await reportMessage(db, TEST_TENANT, { kind: 'summary', query: { branchId, from: MON, to: MON } }, { attachCsv: false }, at(MON, '12:00'))
    expect(today.text).toContain('Figures as of 12:00 PM. Business day ends at 4:00 AM.')
    expect(today.csv).toBeNull()
  })

  it('lists items in the page\'s filters and order, with totals', async () => {
    await monday()
    const message = await reportMessage(db, TEST_TENANT, { kind: 'items', query: { branchId, from: MON, to: MON, sort: 'sales', direction: 'desc' } }, { attachCsv: true }, at(TUE, '12:00'))
    expect(message.text).toMatch(/^Sales by item · Riverside\nMon 28 Sep 2026\n\n1\. /)
    expect(message.text).toContain('Totals for 2 items: 6 sold · $41.00')
    expect(message.csv?.filename).toBe('riverside-2026-09-28-items.csv')
    await expectApiError(() => reportMessage(db, TEST_TENANT, { kind: 'items', query: { branchId, from: TUE, to: MON } }, { attachCsv: false }), 400, 'VALIDATION_FAILED')
  })

  it('escapes names for Telegram\'s HTML and says how many more there are', () => {
    const report = { branch: { id: 'b', name: 'R&D <Cafe>', timeZone: 'Asia/Phnom_Penh' }, period: { from: MON, to: TUE, start: '', end: '' }, asOf: at(TUE, '12:00').toISOString() }
    const rows = Array.from({ length: 17 }, (_, i) => ({ itemId: `i${i}`, name: i ? `Item ${i}` : 'Tea <b>&', categoryId: null, categoryName: null, quantity: 1, salesMinor: 100, refundedMinor: 0 }))
    const html = itemsMessage(report, rows, { search: '', categoryId: undefined }, null, false)
    expect(html).toContain('<b>Sales by item · R&amp;D &lt;Cafe&gt;</b>')
    expect(html).toContain('1. Tea &lt;b&gt;&amp;: 1 sold · $1.00')
    expect(html).toContain('…and 2 more.')
    expect(periodText({ from: MON, to: TUE })).toBe('28 – 29 Sep 2026')
  })
})

describe('report dates without full reports (D328)', () => {
  const day = (offset: number, from = TUE) => new Date(Date.parse(`${from}T00:00:00Z`) + offset * 86_400_000).toISOString().slice(0, 10)
  const refused = { statusCode: 403, data: { code: 'PLAN_REQUIRED', plan: { feature: 'fullReports' } } }
  const NOW = at(TUE, '12:00')

  beforeEach(async () => {
    await setPlan(db, 'free')
  })

  // The counter's routes call these same functions with their own branch; plan-routes.test.ts asks both.
  it.each([
    ['summary', (query: { branchId: string, from: string, to: string }, now: Date) => reportSummary(db, TEST_TENANT, parseInput(reportPeriodQuerySchema, query), now)],
    ['items', (query: { branchId: string, from: string, to: string }, now: Date) => itemSalesReport(db, TEST_TENANT, parseInput(itemSalesQuerySchema, query), now)],
  ] as const)('%s: the branch\'s own today only', async (_report, readReport) => {
    const read = (from: string, to: string, now = NOW) => readReport({ branchId, from, to }, now)
    await read(TUE, TUE)
    for (const [from, to] of [[MON, MON], [MON, TUE], [day(1), day(1)], [TUE, day(1)]] as const) await expect(read(from, to)).rejects.toMatchObject(refused)
    // 03:59 is still Monday's business day.
    await read(MON, MON, at(TUE, '03:59'))
    await expect(read(TUE, TUE, at(TUE, '03:59'))).rejects.toMatchObject(refused)
    // Their branch's today is another day: New York is still on Monday.
    const newYork = newId()
    await insertBranch(db, { id: newYork, name: 'New York', timezone: 'America/New_York', status: 'active' })
    await readReport({ branchId: newYork, from: MON, to: MON }, NOW)
    await expect(readReport({ branchId: newYork, from: TUE, to: TUE }, NOW)).rejects.toMatchObject(refused)
  })

  it('today keeps its comparison with yesterday', async () => {
    await monday()
    expect((await reportSummary(db, TEST_TENANT, period(TUE), NOW)).previousPaidSalesMinor).toBe(2350)
  })

  it(`the order list goes back ${REFUND_DAYS} days, no further`, async () => {
    const list = (from: string, to = from) => orderHistory(db, TEST_TENANT, parseInput(orderHistoryQuerySchema, { branchId, from, to }), NOW)
    await list(TUE)
    await list(day(-REFUND_DAYS), TUE)
    await expect(list(day(-REFUND_DAYS - 1))).rejects.toMatchObject(refused)
    await expect(list(day(-REFUND_DAYS - 1), TUE)).rejects.toMatchObject(refused)
    await expect(list(day(1))).rejects.toMatchObject(refused)
  })

  it('an old order\'s detail, the branch list and every branch\'s today stay', async () => {
    const { a } = await monday()
    const later = at('2027-06-01', '12:00')
    expect((await orderHistoryDetail(db, TEST_TENANT, a.orderId)).id).toBe(a.orderId)
    expect(await reportBranches(db, TEST_TENANT, later)).toHaveLength(1)
    expect(await reportToday(db, TEST_TENANT, later)).toHaveLength(1)
  })

  it('the CSV and Telegram builders are not stopped by the dates: their routes ask for the feature', async () => {
    await monday()
    await summaryExport(db, TEST_TENANT, period(MON), NOW)
    await reportMessage(db, TEST_TENANT, { kind: 'summary', query: period(MON) }, { attachCsv: true }, NOW)
  })

  it('Regular and Business read any date; another cafe\'s plan changes nothing', async () => {
    for (const plan of ['regular', 'business'] as const) {
      await setPlan(db, plan, { paidUntil: day(-7) })
      // Seven extra days: the last one is today.
      await reportSummary(db, TEST_TENANT, period(MON), NOW)
      await expect(reportSummary(db, TEST_TENANT, period(MON), at(day(1), '12:00'))).rejects.toMatchObject(refused)
    }
    await setPlan(db, 'free')
    await setPlan(db, 'business', { tenantId: 'tenant-2' })
    await expect(reportSummary(db, TEST_TENANT, period(MON), NOW)).rejects.toMatchObject(refused)
  })
})
