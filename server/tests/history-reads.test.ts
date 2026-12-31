import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { drizzle } from 'drizzle-orm/d1'
import { expect, it, vi } from 'vitest'
import { getPlatformProxy } from 'wrangler'
import { countBannedAccounts } from '#server/features/identity'
import { listAccounts } from '#server/features/identity/accounts.repository'
import { idleGuests } from '#server/features/identity/guests.repository'
import { counterQueueRows, countWaitingForBuyer, customerOrderRows, finishedOrderRows, paidOrderCountsQuery } from '#server/features/orders/orders.repository'
import { summaryRows } from '#server/features/orders/reports.repository'
import { listTenants } from '#server/features/tenants/tenants.repository'
import { accountsCreatedFor, listAuditEvents, outboxHealth } from '#server/features/platform'
import { createUser, insertBranch, migrationFiles } from '#server/tests/support/db'
import type { Db } from '#server/utils/batch'
import { databaseSize } from '#server/utils/database-size'
import { PLATFORM_ACTIONS } from '#shared/contracts/platform-activity'

// The screens and jobs that must cost the same after a year as on the first day (D322), on local D1:
// what matters is how many rows each one reads there, whatever SQLite's planner knows of the tables.

interface Query { sql: string, params: unknown[] }
interface Result { results: Record<string, unknown>[], meta: { rows_read: number } }
interface Prepared { bind: (...params: unknown[]) => Prepared, all: () => Promise<Result>, run: () => Promise<unknown> }
interface D1 { prepare: (sql: string) => Prepared, batch: (statements: Prepared[]) => Promise<unknown> }

const DAY = 86_400_000
const NOW = new Date('2026-12-20T05:00:00Z')
const TODAY = '2026-12-20'
const HISTORY = 6000
const series = (rows: number) => `WITH RECURSIVE series(i) AS (VALUES(0) UNION ALL SELECT i + 1 FROM series WHERE i < ${rows - 1})`

it('reads few rows however long the history, with no, old, sampled and fresh planner statistics', { tags: ['slow'], timeout: 120_000 }, async () => {
  const proxy = await getPlatformProxy({ configPath: fileURLToPath(new URL('./support/d1-wrangler.json', import.meta.url)), persist: false })
  const d1 = proxy.env.DB as unknown as D1
  try {
    for (const file of migrationFiles()) {
      const source = readFileSync(fileURLToPath(new URL(`../db/migrations/sqlite/${file}`, import.meta.url)), 'utf8')
      await d1.batch(source.split('--> statement-breakpoint').filter(statement => statement.trim()).map(statement => d1.prepare(statement)))
    }
    const queries: Query[] = []
    const db = drizzle(d1 as never, { casing: 'snake_case', logger: { logQuery: (sql, params) => queries.push({ sql, params }) } }) as unknown as Db
    const batch = db.batch.bind(db)
    vi.spyOn(db, 'batch').mockImplementation((items) => {
      for (const item of items) queries.push((item as unknown as { toSQL: () => Query }).toSQL())
      return batch(items)
    })

    const customer = await createUser(db, 'regular@example.com', 'Regular')
    const staff = await createUser(db, 'staff@example.com', 'Staff')
    await insertBranch(db, { id: 'busy', tenantId: 'busy', name: 'Busy', timezone: 'Asia/Phnom_Penh' })
    await insertBranch(db, { id: 'quiet', tenantId: 'quiet', name: 'Quiet', timezone: 'Asia/Phnom_Penh' })

    /** `rows` of everything a cafe's days leave behind, spread over the year before today; ids start with `prefix`. */
    const live = async (prefix: string, rows: number) => {
      const at = `(${NOW.getTime()} - ${DAY} - i * ${Math.floor(300 * DAY / rows)})`
      const day = `date(${at} / 1000, 'unixepoch')`
      await d1.batch([
        d1.prepare(`${series(rows)} INSERT INTO user (id, name, email, email_verified, is_anonymous, anonymized_at, created_at, updated_at)
          SELECT '${prefix}guest-' || i, 'Guest', '${prefix}guest-' || i || '@example.com', 0, 1, CASE WHEN i % 2 THEN ${at} END, ${at}, ${NOW.getTime()} - i FROM series`),
        d1.prepare(`${series(rows)} INSERT INTO orders (id, tenant_id, branch_id, customer_id, business_date, pickup_number, order_type, subtotal_minor, total_minor, placed_at, payment_due_at, paid_at, completed_at, status)
          SELECT '${prefix}order-' || i, 'busy', 'busy', '${prefix}guest-' || i, ${day}, i + ${prefix ? 100_000 : 1000}, 'pickup', 100, 100, ${at}, ${at}, ${at}, ${at}, CASE WHEN i % 10 THEN 'completed' ELSE 'cancelled' END FROM series`),
        d1.prepare(`${series(rows)} INSERT INTO counter_payments (id, tenant_id, branch_id, order_id, method, amount_minor, collected_by, collected_at)
          SELECT '${prefix}payment-' || i, 'busy', 'busy', '${prefix}order-' || i, 'cash_usd', 100, '${staff.id}', ${at} FROM series`),
        d1.prepare(`${series(rows)} INSERT INTO audit_events (id, tenant_id, actor_id, action, target_type, target_id, at)
          SELECT '${prefix}audit-' || i, 'busy', '${staff.id}', 'orders.pay', 'order', '${prefix}order-' || i, ${at} FROM series`),
        d1.prepare(`${series(rows)} INSERT INTO outbox_messages (id, tenant_id, kind, payload, status, attempts, sent_at, created_at)
          SELECT '${prefix}sent-' || i, 'busy', 'orders.event', '{}', 'sent', 1, ${at}, ${at} FROM series`),
      ])
    }
    // What the reads are for: three finished orders today, two of them the regular's, one waiting message,
    // one platform entry of the cafe and one account made for it.
    await d1.batch([0, 1, 2].map(i => d1.prepare(`INSERT INTO orders (id, tenant_id, branch_id, customer_id, business_date, pickup_number, order_type, subtotal_minor, total_minor, placed_at, payment_due_at, completed_at, status)
      VALUES (?, 'busy', 'busy', ?, ?, ?, 'pickup', 100, 100, ?, ?, ?, 'completed')`).bind(`today-${i}`, i ? customer.id : staff.id, TODAY, i + 1, NOW.getTime() + i, NOW.getTime(), NOW.getTime() + i)))
    await d1.batch([
      d1.prepare(`INSERT INTO outbox_messages (id, tenant_id, kind, payload, status, attempts) VALUES ('waiting', 'busy', 'orders.event', '{}', 'pending', 0)`),
      d1.prepare(`INSERT INTO audit_events (id, tenant_id, actor_id, action, target_type, target_id, at) VALUES ('platform', 'busy', ?, 'tenant.suspend', 'tenant', 'busy', 1)`).bind(staff.id),
      d1.prepare(`INSERT INTO audit_events (id, tenant_id, actor_id, action, target_type, target_id, metadata, at) VALUES ('made', 'busy', ?, 'staff.create', 'user', ?, '{"existingAccount":false}', 1)`).bind(customer.id, staff.id),
      d1.prepare(`INSERT INTO user (id, name, email, email_verified, is_anonymous, created_at, updated_at) VALUES ('idle', 'Idle', 'idle@example.com', 0, 1, 1, 1)`),
    ])

    // A paid plan in its extra days: D1 takes the table's date check too.
    await d1.prepare(`UPDATE tenant_plans SET plan = 'business', paid_until = '2026-12-18', extra_branches = 7 WHERE tenant_id = 'quiet'`).run()

    const page = { page: 1, pageSize: 20 }
    const month = { tenantId: 'busy', branchId: 'busy', start: new Date(NOW.getTime() - 30 * DAY), end: NOW }
    const windows = Array.from({ length: 30 }, (_, i) => ({ start: month.start.getTime() + i * DAY, end: month.start.getTime() + (i + 1) * DAY }))
    const dates = { tenantId: 'busy', branchId: 'busy', from: '2026-11-20', to: TODAY }
    const activity = { actions: PLATFORM_ACTIONS, limit: 20, offset: 0 }
    // The Activity reads include its list of 20 actions, twice.
    const reads: { name: string, most: number, run: () => Promise<unknown>, only?: string }[] = [
      { name: 'counter queue', most: 20, run: () => counterQueueRows(db, 'busy', 'busy', TODAY, NOW) },
      { name: 'waiting guest orders', most: 5, run: () => countWaitingForBuyer(db, 'busy', 'busy', 'idle', NOW) },
      { name: 'finished today', most: 50, run: () => finishedOrderRows(db, 'busy', 'busy', TODAY) },
      { name: 'your orders', most: 40, run: () => customerOrderRows(db, 'busy', customer.id, 20, page) },
      { name: 'staff list', most: 10, run: () => accountsCreatedFor(db, 'busy', [staff.id, customer.id]) },
      { name: 'activity', most: 50, run: () => listAuditEvents(db, activity) },
      { name: 'activity of a cafe', most: 50, run: () => listAuditEvents(db, { ...activity, tenantId: 'busy' }) },
      { name: 'activity of a person', most: 50, run: () => listAuditEvents(db, { ...activity, actorId: staff.id }) },
      { name: 'one action since a day', most: 50, run: () => listAuditEvents(db, { ...activity, actions: ['tenant.suspend'], since: new Date(0) }) },
      { name: 'system health outbox', most: 10, run: () => outboxHealth(db) },
      // Every registered account once (about 300), and no guest.
      { name: 'accounts', most: 400, run: () => listAccounts(db, { ...page, kind: 'all' } as never) },
      { name: 'banned accounts', most: 400, run: () => countBannedAccounts(db) },
      { name: 'idle guests', most: 10, run: () => idleGuests(db, new Date(NOW.getTime() - 300 * DAY), null, 100) },
      // The month's paid orders of the busy cafe (about 380), never its history or the orders' own rows.
      { name: 'orders paid this month', most: 420, run: () => paidOrderCountsQuery(db, ['busy', 'quiet'], new Date('2026-11-30T17:00:00Z')) },
      // At most 301 a cafe, for the page and its count.
      { name: 'cafes over 300 orders', most: 640, run: () => listTenants(db, { ...page, plan: 'over_orders' }, NOW) },
      { name: 'cafes ending soon', most: 20, run: () => listTenants(db, { ...page, plan: 'ending' }, NOW) },
      // A month's payments once each (about 600), not once per day of the report.
      { name: 'report days', most: 1500, only: 'json_each', run: () => summaryRows(db, month, windows, month, dates, NOW) },
      { name: 'orders in play', most: 10, only: '"payment_due_at" >', run: () => summaryRows(db, month, windows, month, dates, NOW) },
    ]
    expect((await listTenants(db, { ...page, plan: 'ending' }, NOW)).rows.map(cafe => cafe.id)).toEqual(['quiet'])
    const measure = async (statistics: string) => {
      for (const read of reads) {
        queries.length = 0
        await read.run()
        const measured = queries.filter(query => !read.only || query.sql.includes(read.only))
        expect(measured.length, read.name).toBeGreaterThan(0)
        let rows = 0
        const plans: string[] = []
        for (const { sql, params } of [...measured]) {
          rows += (await d1.prepare(sql).bind(...params).all()).meta.rows_read
          plans.push(...(await d1.prepare(`EXPLAIN QUERY PLAN ${sql}`).bind(...params).all()).results.map(step => String(step.detail)))
        }
        expect.soft(rows, `${read.name}, ${statistics} statistics: ${plans.join(' | ')}`).toBeLessThanOrEqual(read.most)
      }
    }

    // More registered accounts than guests at first, as when the first cafes are set up.
    await d1.prepare(`${series(300)} INSERT INTO user (id, name, email, email_verified, is_anonymous, created_at, updated_at)
      SELECT 'person-' || i, 'Person', 'person-' || i || '@example.com', 1, 0, i + 1, i + 1 FROM series`).run()

    // Old: counted when the cafe was new. Nothing: a database only the migrations touched.
    await live('early-', 100)
    await d1.prepare('ANALYZE').run()
    await live('', HISTORY)
    await measure('old')
    await d1.batch([d1.prepare('DELETE FROM sqlite_stat1'), d1.prepare('ANALYZE sqlite_schema')])
    await measure('no')
    // What a migration's `PRAGMA optimize` leaves on a database with history.
    await d1.prepare('PRAGMA optimize').run()
    expect((await d1.prepare('select count(*) as n from sqlite_stat1').all()).results[0]!.n).toBeGreaterThan(0)
    await measure('sampled')
    await d1.prepare('ANALYZE').run()
    await measure('fresh')

    // D1 tells its size with every answer (the warning at 6 and 8 GB).
    expect(await databaseSize(db)).toBeGreaterThan(HISTORY * 1000)
  }
  finally {
    await proxy.dispose()
  }
})
