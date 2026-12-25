// A rush: customers arrive at random moments, every counter refreshes, staff move the orders and
// admins read reports. Requests per second are the real rush's; only the waiting inside one visit
// is shortened (`squeeze`), so a short run reaches the steady state of a long rush.
import { addressOf, requests, sessionCookie } from './requests.mjs'

const pick = list => list[Math.floor(Math.random() * list.length)]
const cookiesOf = headers => [headers['set-cookie'] ?? headers.getSetCookie?.() ?? []].flat().map(cookie => cookie.split(';')[0]).join('; ')

/** Request times and statuses by request name. */
export function ledger() {
  const rows = new Map()
  return {
    rows,
    add(name, answer) {
      const row = rows.get(name) ?? { times: [], failed: new Map() }
      rows.set(name, row)
      row.times.push(answer.ms)
      if (answer.status === 0 || answer.status >= 400) {
        const what = `${answer.status} ${/"code":"([A-Z_]+)"/.exec(answer.text)?.[1] ?? answer.text.slice(0, 60)}`
        row.failed.set(what, (row.failed.get(what) ?? 0) + 1)
      }
    },
  }
}

export function percentile(times, share) {
  const sorted = [...times].sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))] ?? 0
}

/** The reports an admin opens; `days` back from today. */
export function reportPaths(branchId, days, now = Date.now()) {
  const date = ago => new Date(now + 7 * 3_600_000 - ago * 86_400_000).toISOString().slice(0, 10)
  const period = `branchId=${branchId}&from=${date(days - 1)}&to=${date(0)}`
  return { summary: `reports/summary?${period}`, items: `reports/items?${period}`, orders: `reports/orders?${period}`, csv: `reports/orders.csv?${period}` }
}

const OVERVIEW = ['me', 'branches/counts', 'menu/items/on-menu', 'menu/items/counts', 'exchange-rates', 'khqr', 'telegram', 'staff', 'cafe', 'reports/today']

/**
 * @param {{ send: (request: object) => Promise<object>, seed: object, plan: object, arrivals: number, seconds: number, warmup: number }} options
 *   `arrivals` customers per second
 */
export async function rush(options) {
  const { seed, plan, arrivals, seconds, warmup } = options
  const times = ledger()
  /** What the servers answered, for `checks.mjs`. */
  const seen = { orders: new Map(), uncertain: 0, queues: new Map(), wrongCafe: 0, crossCafeReads: 0, doubleTaps: 0, notOrdered: 0, visits: 0, stuck: 0 }
  const started = performance.now()
  const end = started + (warmup + seconds) * 1000
  const measuring = () => performance.now() >= started + warmup * 1000 && performance.now() < end
  const running = () => performance.now() < end
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  /** A wait inside a visit, shortened. */
  const pause = realSeconds => wait(realSeconds * 1000 / plan.squeeze)
  let visitors = Math.floor(Math.random() * 1_000_000)
  let account = 0
  let sent = 0

  async function ask(request, name = request.name) {
    const counted = measuring()
    if (counted) sent++
    const answer = await options.send(request)
    if (counted) times.add(name, answer)
    return answer
  }
  const read = (answer) => {
    try {
      return JSON.parse(answer.text)
    }
    catch {
      return undefined
    }
  }

  function linesFrom(cafe) {
    const count = 1 + Math.floor(Math.random() * 3)
    return Array.from({ length: count }, () => {
      const item = pick(cafe.items)
      return { itemId: item.itemId, variationId: pick(item.variationIds), modifierIds: [], quantity: Math.random() < 0.8 ? 1 : 2, note: null }
    })
  }

  /** Retries and double taps, as real phones make them: the same key twice at once. */
  async function place(from, cafe, body) {
    const request = requests.place(from, cafe.slug, body)
    if (Math.random() >= plan.doubleTapShare) return ask(request)
    seen.doubleTaps++
    const [first, second] = await Promise.all([ask(request), ask(request)])
    const ids = [first, second].filter(answer => answer.status < 300).map(answer => read(answer).id)
    if (ids.length === 2 && ids[0] !== ids[1]) throw new Error(`One order key made two orders: ${ids.join(', ')}`)
    return first.status < 300 ? first : second
  }

  async function serve(cafe, branch, id) {
    const cashier = { address: addressOf(9_000_000 + seed.cafes.indexOf(cafe)), cookie: sessionCookie(branch.cashier.token) }
    await pause(plan.payAfter)
    for (const [step, version] of [['pay', 1], ['ready', 2], ['complete', 3]]) {
      if (step === 'ready') await pause(plan.readyAfter)
      if (step === 'complete') await pause(plan.collectAfter)
      const request = () => requests[step](cashier, cafe.slug, branch.id, id, version)
      let answer
      // Two taps with keys of their own, as two cashiers at once: only one may win.
      if (step === 'pay' && Math.random() < plan.doubleTapShare) {
        const [first, second] = await Promise.all([options.send(request()), options.send(request())])
        if (first.status < 300 && second.status < 300) throw new Error(`Order ${id} was paid twice`)
        answer = first.status < 300 ? first : second
      }
      else {
        answer = await ask(request())
      }
      if (answer.status >= 300 || !answer.status) return void seen.stuck++
    }
  }

  async function visit() {
    seen.visits++
    const cafe = Math.random() < plan.busyShare ? seed.cafes[0] : pick(seed.cafes.slice(1))
    const branch = pick(cafe.branches)
    const from = { address: addressOf(++visitors) }
    const guest = Math.random() < plan.guestShare
    if (!guest) from.cookie = sessionCookie(seed.customers[account++ % seed.customers.length].token)

    await ask(requests.menuPage(from, cafe.slug))
    await ask(requests.session(from))
    for (let refresh = 0; refresh < plan.menuRefreshes; refresh++) {
      await pause(30)
      await ask(refresh % 2 ? requests.menu(from, cafe.slug, branch.id) : requests.branches(from, cafe.slug))
    }
    let lines = linesFrom(cafe)
    let quote
    for (let n = 0; n < plan.quotes; n++) {
      quote = read(await ask(requests.quote(from, cafe.slug, branch.id, lines)))
      const good = quote?.lines?.map((line, index) => (line.problems?.length ? undefined : lines[index])).filter(Boolean)
      // An item outside its serving hours leaves the cart.
      if (good && good.length < lines.length) lines = good.length ? good : linesFrom(cafe)
      await pause(plan.checkoutSeconds / plan.quotes)
    }
    if (Math.random() >= plan.orderShare) return
    if (guest) {
      const answer = await ask(requests.guest(from))
      if (answer.status !== 200) return void seen.notOrdered++
      from.cookie = cookiesOf(answer.headers)
      await ask(requests.session(from))
    }
    await ask(requests.me(from, cafe.slug))
    quote = read(await ask(requests.quote(from, cafe.slug, branch.id, lines)))
    if (!quote?.lines || quote.problems.length || quote.lines.some(line => line.problems?.length)) return void seen.notOrdered++
    const answer = await place(from, cafe, { branchId: branch.id, lines, tableToken: null, expectedTotalMinor: quote.totalMinor, ...(guest && { guestName: 'Load Guest' }) })
    if (answer.status >= 300 || !answer.status) {
      if (!answer.status || answer.status >= 500) seen.uncertain++
      return void seen.notOrdered++
    }
    const order = read(answer)
    seen.orders.set(order.id, { cafe: cafe.id, branch: branch.id, total: quote.totalMinor, number: order.pickupNumber, quantity: lines.reduce((sum, line) => sum + line.quantity, 0) })
    const staff = serve(cafe, branch, order.id)
    await ask(requests.orderTelegram(from, cafe.slug, order.id))
    // Another cafe's address must not show it.
    const other = seed.cafes[(seed.cafes.indexOf(cafe) + 1) % seed.cafes.length]
    if (other !== cafe && Math.random() < 0.1) {
      seen.crossCafeReads++
      if ((await options.send(requests.order(from, other.slug, order.id))).status === 200) seen.wrongCafe++
    }
    const follow = (plan.payAfter + plan.readyAfter) * plan.screenOnShare / 10
    for (let poll = 0; poll < follow; poll++) {
      await pause(10 / plan.screenOnShare)
      await ask(requests.order(from, cafe.slug, order.id))
    }
    await staff
  }

  async function every(realSeconds, work) {
    await wait(Math.random() * realSeconds * 1000)
    while (running()) {
      const next = performance.now() + realSeconds * 1000
      await work()
      await wait(Math.max(0, next - performance.now()))
    }
  }

  const loops = []
  seed.cafes.forEach((cafe, index) => cafe.branches.forEach((branch, position) => {
    const from = { address: addressOf(9_000_000 + index), cookie: sessionCookie(branch.cashier.token) }
    loops.push(every(10, async () => {
      const queue = read(await ask(requests.queue(from, cafe.slug, branch.id)))
      for (const order of queue?.orders ?? []) seen.queues.set(order.id, `${cafe.id}/${branch.id}`)
    }))
    loops.push(every(15, () => ask(requests.soldOut(from, cafe.slug, branch.id))))
    loops.push(every(30, () => ask(requests.counterMe(from, cafe.slug))))
    if ((index + position) % 4 === 0) loops.push(every(30, () => ask(requests.finished(from, cafe.slug, branch.id))))
  }))
  let turn = 0
  const admin = () => {
    const cafe = turn % 3 ? seed.cafes[turn % seed.cafes.length] : seed.cafes[0]
    turn++
    return { cafe, from: { address: addressOf(9_500_000 + turn), cookie: sessionCookie(cafe.owner.token) } }
  }
  loops.push(every(plan.overviewEvery, async () => {
    const { cafe, from } = admin()
    await Promise.all(OVERVIEW.map(path => ask(requests.admin(from, cafe.slug, path, path === 'reports/today' ? 'Overview: today' : 'Overview: other reads'))))
  }))
  loops.push(every(plan.reportEvery, async () => {
    const { cafe, from } = admin()
    const paths = reportPaths(cafe.branches[0].id, 30)
    await Promise.all([ask(requests.admin(from, cafe.slug, paths.summary, 'Report: 30 days')), ask(requests.admin(from, cafe.slug, paths.items, 'Report: items, 30 days'))])
    await ask(requests.admin(from, cafe.slug, paths.orders, 'Report: orders, 30 days'))
  }))
  loops.push(every(plan.csvEvery, async () => {
    const { cafe, from } = admin()
    await ask(requests.admin(from, cafe.slug, reportPaths(cafe.branches[0].id, 30).csv, 'CSV: orders, 30 days'))
  }))

  const visits = []
  const errors = []
  while (running()) {
    visits.push(visit().catch(error => errors.push(error.message)))
    await wait(-Math.log(1 - Math.random()) * 1000 / arrivals)
  }
  await Promise.all([...loops, ...visits])
  return { times: times.rows, seen, errors, sent, perSecond: sent / seconds }
}
