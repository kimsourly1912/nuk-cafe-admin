import { and, count, eq, gt, gte, inArray, lt, or, sql } from 'drizzle-orm'
import { expect, it } from 'vitest'
import type { OrderStatus, PaymentMethod } from '#shared/contracts/orders'
import { counterPayments, orders } from '#server/features/orders/orders.schema'
import { paymentsCollected, summaryRows } from '#server/features/orders/reports.repository'
import type { Range } from '#server/features/orders/reports.repository'
import { businessDateAt, paymentWindows, periodInstants, previousPeriod } from '#server/features/orders/reports.rules'
import { createTestDb, createUser, insertBranch } from '#server/tests/support/db'
import type { Db } from '#server/utils/batch'
import { insertPieces } from '#server/utils/batch'
import { addDays } from '#server/utils/weekly-windows'

// D322 changed how the reports find their rows, never the answer: the queries as they were before it
// are kept here and must agree with today's on the same data.

/** Every payment of the range compared with every window. */
function paymentsBefore(db: Db, range: Range, windows: { start: number, end: number }[]) {
  return db.select({
    method: counterPayments.method,
    amountMinor: sql<number>`sum(${counterPayments.amountMinor})`,
    amountKhr: sql<number | null>`sum(${counterPayments.amountKhr})`,
    collectedAt: sql<Date>`min(${counterPayments.collectedAt})`.mapWith(value => new Date(Number(value))),
    orders: count(),
  })
    .from(counterPayments)
    .innerJoin(sql`json_each(${JSON.stringify(windows)}) as bucket`, sql`${counterPayments.collectedAt} >= json_extract(bucket.value, '$.start') and ${counterPayments.collectedAt} < json_extract(bucket.value, '$.end')`)
    .where(and(eq(counterPayments.tenantId, range.tenantId), eq(counterPayments.branchId, range.branchId), gte(counterPayments.collectedAt, range.start), lt(counterPayments.collectedAt, range.end)))
    .groupBy(counterPayments.method, sql`bucket.key`)
}

/** Every order of the branch, by its status. */
function inPlayBefore(db: Db, tenantId: string, branchId: string, now: Date) {
  return db.select({ status: orders.status, n: count() }).from(orders)
    .where(and(
      eq(orders.tenantId, tenantId),
      eq(orders.branchId, branchId),
      or(inArray(orders.status, ['preparing', 'ready']), and(eq(orders.status, 'awaiting_payment'), gt(orders.paymentDueAt, now))),
    ))
    .groupBy(orders.status)
}

/** Always the same numbers from 0 to 1. */
function randomSource(seed: number) {
  let state = seed
  return () => {
    state = (state * 1103515245 + 12345) % 2147483648
    return state / 2147483648
  }
}

const BRANCHES = [
  { id: 'phnom-penh', tenantId: 'a', timezone: 'Asia/Phnom_Penh' },
  { id: 'kathmandu', tenantId: 'a', timezone: 'Asia/Kathmandu' },
  // Its clocks go back on 1 November 2026.
  { id: 'new-york', tenantId: 'a', timezone: 'America/New_York' },
  { id: 'elsewhere', tenantId: 'b', timezone: 'Asia/Phnom_Penh' },
]
const FROM = '2026-10-20'
const DAYS = 21
/** Days on which nobody bought anything. */
const CLOSED = new Set([3, 4, 12])

it('gives the same daily totals and orders in play as the queries before D322', async () => {
  const db = await createTestDb()
  const person = await createUser(db)
  const random = randomSource(322)
  const orderRows: (typeof orders.$inferInsert)[] = []
  const paymentRows: (typeof counterPayments.$inferInsert)[] = []
  const now = new Date('2026-11-09T09:00:00Z')

  for (const branch of BRANCHES) {
    await insertBranch(db, { ...branch, name: branch.id })
    const pay = (id: string, at: Date) => {
      const status: OrderStatus = (['completed', 'completed', 'completed', 'cancelled', 'preparing', 'ready', 'awaiting_payment'] as const)[Math.floor(random() * 7)]!
      const total = 100 + Math.floor(random() * 900)
      const paid = status !== 'awaiting_payment' && !(status === 'cancelled' && random() < 0.5)
      const method = (['cash_usd', 'cash_khr', 'khqr'] as const)[Math.floor(random() * 3)] as PaymentMethod
      // Refunded: a cancelled order that was paid, and some completed ones, up to four days later.
      const returned = paid && (status === 'cancelled' || random() < 0.15)
      orderRows.push({
        id, tenantId: branch.tenantId, branchId: branch.id, customerId: person.id, businessDate: businessDateAt(at, branch.timezone), pickupNumber: orderRows.length + 1,
        orderType: 'pickup', subtotalMinor: total, totalMinor: total, placedAt: at, status,
        // Around `now`: before it, exactly at it and after it.
        paymentDueAt: new Date(now.getTime() + (Math.floor(random() * 3) - 1) * 60_000),
      })
      if (paid) {
        paymentRows.push({
          id: `payment-${id}`, tenantId: branch.tenantId, branchId: branch.id, orderId: id, method, amountMinor: total, collectedBy: person.id, collectedAt: at,
          ...(method === 'cash_khr' ? { amountKhr: total * 41, khrPerUsd: 4100 } : {}),
          ...(returned ? { returnMethod: random() < 0.5 ? 'cash' as const : 'khqr' as const, returnedBy: person.id, returnedAt: new Date(at.getTime() + Math.floor(random() * 4 * 86_400_000)) } : {}),
        })
      }
    }
    for (let day = 0; day < DAYS; day++) {
      if (CLOSED.has(day)) continue
      const { start, end } = periodInstants({ from: addDays(FROM, day), to: addDays(FROM, day) }, branch.timezone)
      for (let n = 0; n < 12; n++) pay(`${branch.id}-${day}-${n}`, new Date(start.getTime() + Math.floor(random() * (end.getTime() - start.getTime()))))
      // Each day's first and last instant, and each hour's.
      pay(`${branch.id}-${day}-first`, start)
      pay(`${branch.id}-${day}-last`, new Date(end.getTime() - 1))
      pay(`${branch.id}-${day}-hour`, new Date(start.getTime() + 3_600_000 * (1 + Math.floor(random() * 22))))
    }
  }
  for (const piece of insertPieces(orders, orderRows)) await db.insert(orders).values(piece)
  for (const piece of insertPieces(counterPayments, paymentRows)) await db.insert(counterPayments).values(piece)
  expect(paymentRows.filter(row => row.returnedAt).length).toBeGreaterThan(50)

  const periods = [
    { from: FROM, to: addDays(FROM, DAYS - 1) },
    { from: addDays(FROM, 3), to: addDays(FROM, 4) }, // both without sales
    { from: addDays(FROM, 2), to: addDays(FROM, 5) }, // days without sales between
    ...Array.from({ length: DAYS }, (_, day) => ({ from: addDays(FROM, day), to: addDays(FROM, day) })), // hours
    { from: '2026-01-01', to: '2026-03-31' }, // before the first order
  ]
  let filled = 0
  for (const branch of BRANCHES) {
    for (const tenantId of ['a', 'b']) {
      for (const period of periods) {
        const range = { tenantId, branchId: branch.id, ...periodInstants(period, branch.timezone) }
        const windows = paymentWindows(period, branch.timezone)
        const before = await paymentsBefore(db, range, windows)
        expect(await paymentsCollected(db, range, windows)).toEqual(before)
        const previous = { tenantId, branchId: branch.id, ...periodInstants(previousPeriod(period), branch.timezone) }
        const summary = await summaryRows(db, range, windows, previous, { tenantId, branchId: branch.id, ...period }, now)
        expect(summary.payments).toEqual(before)
        expect(summary.current).toEqual(await inPlayBefore(db, tenantId, branch.id, now))
        if (branch.tenantId !== tenantId) expect([before, summary.current]).toEqual([[], []])
        else filled += before.length
      }
    }
  }
  expect(filled).toBeGreaterThan(1000)
})
