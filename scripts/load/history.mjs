// A year of finished orders, written straight into the database file: the app's own services would
// need hours for a million orders. Every row copies the shape of the one real order `data.ts` took
// from placed to completed, so a changed column shows up here as a failed insert, not a wrong row.
import { randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const DAY = 86_400_000
/** Phnom Penh's offset: the sample branches are all there. */
const OFFSET = 7 * 3_600_000
const TABLES = ['user', 'session', 'orders', 'order_lines', 'order_events', 'khqr_charges', 'counter_payments', 'audit_events', 'outbox_messages', 'idempotency_keys']

/** Always the same history for the same numbers. */
function randomSource(seed) {
  let state = seed
  return () => {
    state = (state + 0x6D2B79F5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

let sequence = 0
let pool = randomBytes(65_536)
let used = 0
/** A UUID v7 for a moment in the past, ordered like the app's own ids (`server/utils/ids.ts`). */
function idAt(ms) {
  if (used + 8 > pool.length) {
    pool = randomBytes(65_536)
    used = 0
  }
  const time = ms.toString(16).padStart(12, '0')
  sequence = (sequence + 1) & 0xFFF
  const tail = pool.toString('hex', used, used += 8)
  return `${time.slice(0, 8)}-${time.slice(8)}-7${sequence.toString(16).padStart(3, '0')}-a${tail.slice(0, 3)}-${tail.slice(3, 15)}`
}

/** One prepared insert per table, naming every column the pattern row has. */
function inserter(db, table, pattern) {
  const columns = Object.keys(pattern)
  const statement = db.prepare(`insert into "${table}" (${columns.map(name => `"${name}"`).join(', ')}) values (${columns.map(() => '?').join(', ')})`)
  return (row) => {
    for (const name in row) if (!(name in pattern)) throw new Error(`${table} has no column ${name}`)
    statement.run(...columns.map(name => (name in row ? row[name] : pattern[name])))
  }
}

/** Orders per cafe on an average day: the first cafe takes `busyShare`, the rest share what's left. */
function dailyOrders(cafes, options) {
  const perDay = options.orders / options.days
  return cafes.map((_, index) => (index === 0 ? perDay * options.busyShare : perDay * (1 - options.busyShare) / (cafes.length - 1)))
}

/**
 * @param {string} dbFile
 * @param {object} seed what `seedCafes` returned
 * @param {{ orders: number, days: number, busyShare: number, guestShare: number, now: number }} options
 */
export function writeHistory(dbFile, seed, options) {
  const db = new DatabaseSync(dbFile)
  db.exec('PRAGMA journal_mode = DELETE; PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA cache_size = -1000000; PRAGMA foreign_keys = OFF')
  const patternOf = (table, where) => db.prepare(`select * from "${table}" where ${where}`).all(seed.patternOrderId)
  const [order] = patternOf('orders', 'id = ?')
  const lines = patternOf('order_lines', 'order_id = ? order by position')
  const events = patternOf('order_events', 'order_id = ? order by to_version')
  const [payment] = patternOf('counter_payments', 'order_id = ?')
  const audits = patternOf('audit_events', 'target_id = ? order by at')
  const outbox = patternOf('outbox_messages', `json_extract(payload, '$.orderId') = ? order by created_at`)
  const keys = db.prepare(`select * from idempotency_keys where response like '%' || ? || '%'`).all(seed.patternOrderId)
  if (!order || events.length !== 4 || audits.length !== 3 || outbox.length !== 3 || keys.length !== 4) throw new Error('The pattern order did not leave the rows this script copies: read what changed in orders first.')
  const person = db.prepare('select * from user where id = ?').get(order.customer_id)
  const session = db.prepare('select * from session where user_id = ?').get(order.customer_id)
  const charge = { id: '', tenant_id: '', order_id: '', branch_id: '', currency: 'USD', amount: 0, khr_per_usd: null, account_id: 'load@test', merchant_name: 'Load Cafe', qr: '0'.repeat(190), md5: '', bill_number: 'Order 001', created_by: '', created_at: 0, expires_at: 0, bakong_check_until: null, recovery_state: 'done', recovery_next_at: null, recovery_attempts: 0, recovery_claim_token: null, recovery_problem: null, recovery_checked_at: null }

  // Indexes and triggers come back after the rows: far quicker than keeping them up to date.
  const extras = db.prepare(`select type, name, sql from sqlite_master where sql is not null and type in ('index', 'trigger') and tbl_name in (${TABLES.map(() => '?').join(', ')})`).all(...TABLES)
  for (const extra of extras) db.exec(`drop ${extra.type} "${extra.name}"`)

  const insert = {
    user: inserter(db, 'user', person),
    session: inserter(db, 'session', session),
    orders: inserter(db, 'orders', order),
    lines: inserter(db, 'order_lines', lines[0]),
    events: inserter(db, 'order_events', events[0]),
    charge: inserter(db, 'khqr_charges', charge),
    payment: inserter(db, 'counter_payments', payment),
    audit: inserter(db, 'audit_events', audits[0]),
    outbox: inserter(db, 'outbox_messages', outbox[0]),
    key: inserter(db, 'idempotency_keys', keys[0]),
  }
  const lineOf = new Map(seed.cafes.map(cafe => [cafe.id, db.prepare(`select i.id as item_id, i.name as item_name, i.category_id, c.name as category_name, v.id as variation_id, v.price_minor
    from menu_items i join menu_item_variations v on v.item_id = i.id join menu_categories c on c.id = i.category_id where i.tenant_id = ? and i.status = 'active'`).all(cafe.id)]))

  const random = randomSource(20_261_225)
  const pick = list => list[Math.floor(random() * list.length)]
  const today = Math.floor((options.now + OFFSET) / DAY)
  const averages = dailyOrders(seed.cafes, options)
  const guests = new Map(seed.cafes.map(cafe => [cafe.id, []]))
  const carry = seed.cafes.map(() => 0)
  let written = 0

  function customerFor(cafe, at) {
    if (random() >= options.guestShare) return pick(seed.customers).id
    const recent = guests.get(cafe.id)
    // A guest comes back about twice before their browser forgets them.
    if (recent.length > 20 && random() < 0.66) return pick(recent)
    const id = randomBytes(16).toString('hex')
    const idle = options.now - at > 90 * DAY
    insert.user({ id, name: 'Guest', email: `temp-${id}@guest.invalid`, email_verified: 0, is_anonymous: 1, created_at: at, updated_at: at, anonymized_at: idle ? at + 90 * DAY : null })
    if (!idle) insert.session({ id: randomBytes(16).toString('hex'), token: randomBytes(16).toString('hex'), user_id: id, created_at: at, updated_at: at, expires_at: at + 90 * DAY })
    recent.push(id)
    if (recent.length > 400) recent.shift()
    return id
  }

  function writeOrder(cafe, branch, businessDate, number, at) {
    const id = idAt(at)
    const own = { tenant_id: cafe.id, order_id: id }
    const cashier = branch.cashier.id
    const customer = customerFor(cafe, at)
    const roll = random()
    // 3% are never paid, 2% are cancelled at the counter before payment; the rest are completed.
    const cancelled = roll < 0.05
    const paidAt = at + 60_000 + Math.floor(random() * 240_000)
    const steps = cancelled ? [at, paidAt] : [at, paidAt, paidAt + 300_000, paidAt + 420_000]
    let total = 0
    const count = 1 + Math.floor(random() * 3)
    const menu = lineOf.get(cafe.id)
    for (let position = 0; position < count; position++) {
      const { price_minor: price, ...item } = pick(menu)
      const quantity = random() < 0.8 ? 1 : 2
      total += price * quantity
      insert.lines({ ...own, id: idAt(at), position, ...item, detail: 'Regular, Hot', unit_price_minor: price, quantity, total_minor: price * quantity, ...(random() < 0.1
        ? { regular_unit_price_minor: price + 50, promotion_id: cafe.promotionId, promotion_name: 'House week', promotion_label: '20% off' }
        : { regular_unit_price_minor: null, promotion_id: null, promotion_name: null, promotion_label: null }) })
    }
    insert.orders({
      id, tenant_id: cafe.id, branch_id: branch.id, customer_id: customer, business_date: businessDate, pickup_number: number, status: cancelled ? 'cancelled' : 'completed',
      subtotal_minor: total, total_minor: total, placed_at: at, payment_due_at: at + 1_800_000, paid_at: cancelled ? null : paidAt, ready_at: cancelled ? null : steps[2], completed_at: cancelled ? null : steps[3], cancelled_at: cancelled ? paidAt : null,
      version: steps.length, created_at: at, updated_at: steps.at(-1),
    })
    steps.forEach((when, step) => {
      const shape = cancelled && step === 1 ? { ...events[1], to_status: 'cancelled', reason: 'other' } : events[step]
      const alert = outbox[step]
      insert.events({ ...shape, ...own, id: idAt(when), actor_id: step ? cashier : customer, at: when })
      if (step) insert.audit({ ...audits[step - 1], id: idAt(when), tenant_id: cafe.id, actor_id: cashier, target_id: id, branch_id: branch.id, request_id: randomBytes(8).toString('hex'), at: when, ...(cancelled ? { action: 'orders.order.cancel' } : {}) })
      if (alert && !(cancelled && step)) insert.outbox({ ...alert, id: idAt(when), tenant_id: cafe.id, payload: JSON.stringify({ orderId: id }), status: 'sent', attempts: 1, next_attempt_at: when, created_at: when, sent_at: when + 200 })
      if (options.now - when < DAY) insert.key({ ...keys[step], id: idAt(when), tenant_id: cafe.id, actor_id: step ? cashier : customer, key: randomUUID(), response: JSON.stringify({ orderId: id }), created_at: when, expires_at: when + DAY })
    })
    if (cancelled) return
    const method = random()
    const khqr = method < 0.3
    const riel = method > 0.9
    const chargeId = khqr ? idAt(paidAt - 30_000) : null
    if (khqr) insert.charge({ ...own, id: chargeId, branch_id: branch.id, amount: Math.max(1, total), md5: randomBytes(16).toString('hex'), bill_number: `Order ${String(number).padStart(3, '0')}`, created_by: cashier, created_at: paidAt - 30_000, expires_at: paidAt + 870_000 })
    insert.payment({ ...own, id: idAt(paidAt), branch_id: branch.id, method: khqr ? 'khqr' : riel ? 'cash_khr' : 'cash_usd', amount_minor: total, amount_khr: riel ? total * 41 : null, khr_per_usd: riel ? 4100 : null, khqr_charge_id: chargeId, collected_by: cashier, collected_at: paidAt })
  }

  db.exec('begin')
  for (let day = today - options.days; day <= today; day++) {
    const start = day * DAY - OFFSET
    // Today's orders are all placed by now, so today's screens carry a full day.
    const open = day === today ? Math.max(3_600_000, options.now - start - 900_000) : 14 * 3_600_000
    const opens = day === today ? 0 : 7 * 3_600_000
    const businessDate = new Date(day * DAY).toISOString().slice(0, 10)
    seed.cafes.forEach((cafe, index) => {
      carry[index] += averages[index] * (0.8 + random() * 0.4)
      const count = Math.floor(carry[index])
      carry[index] -= count
      const numbers = cafe.branches.map(() => 1)
      for (let n = 0; n < count; n++) {
        const at = start + opens + Math.floor((n + random()) / count * open)
        const branch = Math.floor(random() * cafe.branches.length)
        writeOrder(cafe, cafe.branches[branch], businessDate, ++numbers[branch], at)
        written++
      }
    })
  }
  db.exec('commit')
  for (const extra of extras) db.exec(extra.sql)
  const broken = options.check ? db.prepare('pragma foreign_key_check').all().length : 0
  if (broken) throw new Error(`${broken} generated rows break a foreign key`)
  db.exec('PRAGMA journal_mode = WAL')
  db.close()
  return { orders: written }
}

/** What `ANALYZE` (or `PRAGMA optimize` on D1) would tell the planner about this database now. */
export function readStatistics(dbFile) {
  const db = new DatabaseSync(dbFile)
  db.exec('ANALYZE')
  const rows = db.prepare('select tbl, idx, stat from sqlite_stat1').all().map(row => ({ ...row }))
  db.close()
  return rows
}

/** Gives a database these statistics instead of its own; none is a database nobody analyzed. */
export function setStatistics(dbFile, rows) {
  const db = new DatabaseSync(dbFile)
  db.exec('ANALYZE sqlite_schema; BEGIN; DELETE FROM sqlite_stat1')
  const insert = db.prepare('insert into sqlite_stat1 (tbl, idx, stat) values (?, ?, ?)')
  for (const row of rows) insert.run(row.tbl, row.idx, row.stat)
  db.exec('COMMIT; PRAGMA wal_checkpoint(TRUNCATE)')
  db.close()
}
