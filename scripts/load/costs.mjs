// What each request costs in D1 (queries, rows read, rows written, SQL time), from the Worker build
// on local D1. The same tour runs on an empty, a one-month and a one-year database: a query that
// reads more on the year than on the month grows with history.
import { addressOf, requests, sessionCookie } from './requests.mjs'
import { reportPaths } from './traffic.mjs'

const cookiesOf = headers => headers.getSetCookie().map(cookie => cookie.split(';')[0]).join('; ')
const json = answer => JSON.parse(answer.text)
/** A statement without its numbers of placeholders, so one query with 2 ids and with 3 is one row. */
const shapeOf = sql => sql.replace(/\s+/g, ' ').replace(/\?(?:, \?)+/g, '?…').replace(/(?:\(\?…?\), )+/g, '')

/** `rounds` full tours of one cafe: a customer's order, the counter, the admin and the platform; then every job. */
export async function measureCosts(worker, seed, options) {
  const { rounds, cafe } = options
  const totals = new Map()
  const statements = new Map()
  let visitor = 7_000_000

  function note(name, { calls, queries }, ms) {
    const row = totals.get(name) ?? { runs: 0, calls: 0, queries: 0, read: 0, written: 0, sql: 0, ms: 0 }
    totals.set(name, row)
    row.runs++
    row.calls += calls
    row.queries += queries.length
    row.ms += ms
    for (const query of queries) {
      row.read += query.read
      row.written += query.written
      row.sql += query.ms
      const key = `${name}\n${shapeOf(query.sql)}`
      const one = statements.get(key) ?? { name, sql: query.sql, params: query.params, runs: 0, read: 0, ms: 0 }
      statements.set(key, one)
      one.runs++
      one.read += query.read
      one.ms += query.ms
    }
  }
  async function ask(request, name = request.name, refusal = undefined) {
    const answer = await worker.send({ ...request, measure: true })
    if (answer.status >= 400 && answer.status !== refusal) throw new Error(`${name} answered ${answer.status}: ${answer.text.slice(0, 300)}`)
    note(name, answer.cost, answer.ms)
    return answer
  }

  const { slug } = cafe
  const branch = cafe.branches[0]
  const cashier = { address: addressOf(9_000_001), cookie: sessionCookie(branch.cashier.token) }
  const owner = { address: addressOf(9_000_002), cookie: sessionCookie(cafe.owner.token) }
  const platform = { address: addressOf(9_000_003), cookie: sessionCookie(seed.platform.token) }
  const items = cafe.items.filter(item => !/brunch|breakfast/i.test(item.name))

  for (let round = 0; round < rounds; round++) {
    const from = { address: addressOf(++visitor) }
    await ask(requests.menuPage(from, slug), round ? 'Menu page (cached)' : 'Menu page (first)')
    await ask(requests.session(from), 'Session check (nobody)')
    await ask(requests.menu(from, slug, branch.id))
    await ask(requests.branches(from, slug))
    let lines = [0, 1, 2].map(n => items[(round * 3 + n) % items.length]).map(item => ({ itemId: item.itemId, variationId: item.variationIds[0], modifierIds: [], quantity: 1, note: null }))
    let quote = json(await ask(requests.quote(from, slug, branch.id, lines)))
    lines = lines.filter((_, index) => !quote.lines[index].problems?.length)
    if (!lines.length) continue
    quote = json(await ask(requests.quote(from, slug, branch.id, lines)))
    from.cookie = cookiesOf((await ask(requests.guest(from))).headers)
    await ask(requests.session(from))
    await ask(requests.me(from, slug))
    const order = json(await ask(requests.place(from, slug, { branchId: branch.id, lines, tableToken: null, expectedTotalMinor: quote.totalMinor, guestName: 'Load Guest' })))
    await ask(requests.orderTelegram(from, slug, order.id))
    await ask(requests.order(from, slug, order.id))
    await ask(requests.myOrders(from, slug))
    const regular = { address: addressOf(++visitor), cookie: sessionCookie(seed.customers[round % seed.customers.length].token) }
    await ask(requests.myOrders(regular, slug), 'Your orders (regular)')

    await ask(requests.counterMe(cashier, slug))
    await ask(requests.queue(cashier, slug, branch.id))
    await ask(requests.soldOut(cashier, slug, branch.id))
    await ask(requests.khqr(cashier, slug, branch.id, order.id))
    await ask(requests.pay(cashier, slug, branch.id, order.id, 1))
    await ask(requests.ready(cashier, slug, branch.id, order.id, 2))
    await ask(requests.complete(cashier, slug, branch.id, order.id, 3))
    await ask(requests.finished(cashier, slug, branch.id))
    if (round >= 3) continue

    for (const path of ['me', 'branches/counts', 'menu/items/on-menu', 'menu/items/counts', 'exchange-rates', 'khqr', 'telegram', 'staff', 'cafe']) await ask(requests.admin(owner, slug, path, 'Overview: other reads'))
    await ask(requests.admin(owner, slug, 'reports/today', 'Overview: today'))
    await ask(requests.admin(owner, slug, 'menu/promotions', 'Promotions'))
    await ask(requests.admin(owner, slug, `menu/promotions/${cafe.promotionId}/results`, 'Promotion results'))
    for (const days of [30, 93]) {
      const paths = reportPaths(branch.id, days)
      await ask(requests.admin(owner, slug, paths.summary, `Report: ${days} days`))
      await ask(requests.admin(owner, slug, paths.items, `Report: items, ${days} days`))
      await ask(requests.admin(owner, slug, paths.orders, `Report: orders, ${days} days`))
      if (round < 2) await ask(requests.admin(owner, slug, paths.csv, `CSV: orders, ${days} days`), undefined, 422) // over 20,000 orders is refused
    }
    for (const path of ['overview', 'health', 'tenants', 'accounts', 'activity']) await ask({ ...requests.admin(platform, slug, '', `Platform: ${path}`), path: `/api/platform/${path}` })
  }
  for (const [name, expression] of [['Jobs: every minute', '* * * * *'], ['Jobs: hourly', '5 * * * *'], ['Jobs: daily', '15 3 * * *']]) {
    const run = await worker.cron(expression)
    note(name, run.cost, run.ms)
  }
  // After the jobs: it answers 503 while one has no recent success, for the same reads.
  await ask(requests.health(platform), 'Health', 503)

  const costs = Object.fromEntries([...totals].map(([name, row]) => [name, Object.fromEntries(Object.entries(row).map(([key, value]) => [key, key === 'runs' ? value : value / row.runs]))]))
  return { costs, statements }
}

/** The statements that read clearly more on a year than on a month, most rows first, with their plans on the year. */
export async function growingQueries(worker, month, year) {
  const found = []
  for (const [key, row] of year.statements) {
    const before = month.statements.get(key)
    const read = row.read / row.runs
    const readMonth = before ? before.read / before.runs : 0
    if (read < 200 || read < readMonth * 1.5) continue
    const plan = await worker.sql(`explain query plan ${row.sql}`, row.params)
    found.push({ request: row.name, readMonth, readYear: read, ms: row.ms / row.runs, sql: row.sql, plan: plan.results.map(step => step.detail) })
  }
  return found.sort((a, b) => b.readYear - a.readYear)
}
