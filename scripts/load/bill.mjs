// A day of use from the measured costs: requests, D1 rows, D1's busy share, and the monthly bill.

/** Requests one customer makes, by the names `costs.mjs` measures, from the plan's numbers. */
export function visitRequests(plan) {
  const order = plan.orderShare
  const guest = order * plan.guestShare
  return {
    'Menu page (cached)': 1,
    'Session check (nobody)': 1,
    'Menu': plan.menuRefreshes / 2,
    'Branches': plan.menuRefreshes / 2,
    'Quote': plan.quotes + order,
    'Guest sign-in': guest,
    'Session check': guest,
    'Customer profile': order,
    'Place order': order,
    'Order Telegram state': order,
    'Follow order': order * (plan.payAfter + plan.readyAfter) * plan.screenOnShare / 10,
    'Take payment': order,
    'Mark ready': order,
    'Complete order': order,
  }
}

/** Requests one open counter makes per second. */
const counterRequests = { 'Counter queue': 1 / 10, 'Counter sold out': 1 / 15, 'Counter sign-in state': 1 / 30, 'Counter finished': 1 / 30 / 4 }

/** The average cafe's costs: the busy one's and an ordinary one's, weighted by who sends each request. */
export function blend(busy, ordinary, shares) {
  const shareOf = name => name.startsWith('Counter') ? shares.counters : /^(?:Overview|Report|CSV|Promotion)/.test(name) ? shares.cafes : /^(?:Jobs|Platform|Health)/.test(name) ? 1 : shares.orders
  return Object.fromEntries(Object.entries(busy).map(([name, row]) => {
    const share = shareOf(name)
    return [name, Object.fromEntries(Object.entries(row).map(([key, value]) => [key, value * share + ordinary[name][key] * (1 - share)]))]
  }))
}

/** Requests per second at `arrivals` customers per second with `counters` screens open. */
function requestRates(plan, arrivals, counters) {
  const rates = {}
  const add = (name, rate) => rates[name] = (rates[name] ?? 0) + rate
  for (const [name, count] of Object.entries(visitRequests(plan))) add(name, count * arrivals)
  for (const [name, rate] of Object.entries(counterRequests)) add(name, rate * counters)
  add('Overview: other reads', 9 / plan.overviewEvery)
  add('Overview: today', 1 / plan.overviewEvery)
  for (const name of ['Report: 30 days', 'Report: items, 30 days', 'Report: orders, 30 days']) add(name, 1 / plan.reportEvery)
  add('CSV: orders, 30 days', 1 / plan.csvEvery)
  add('Jobs: every minute', 1 / 60)
  add('Health', 1 / 60)
  return rates
}

/**
 * How much of each second D1 works during a rush: it runs one query at a time, so 1 is the end.
 * `perCall` is the time added for every round trip, which D1's own numbers leave out.
 */
export function busyShare(costs, plan, arrivals, counters, perCall) {
  const rates = requestRates(plan, arrivals, counters)
  const parts = Object.entries(rates).map(([name, rate]) => [name, rate * (costs[name].sql + costs[name].calls * perCall) / 1000])
  const total = parts.reduce((sum, [, share]) => sum + share, 0)
  return { total, requests: Object.values(rates).reduce((sum, rate) => sum + rate, 0), parts: parts.sort((a, b) => b[1] - a[1]).slice(0, 5) }
}

const over = (used, included) => Math.max(0, used - included)

/** A month at `users` a day. Cafes, counters and admin work grow with the users. */
export function monthlyBill(costs, options) {
  const { plan, users, prices, assume, bytesPerOrder } = options
  const scale = users / assume.usersPerScale
  const day = {}
  const add = (name, count) => day[name] = (day[name] ?? 0) + count
  for (const [name, count] of Object.entries(visitRequests(plan))) add(name, count * users)
  for (const [name, rate] of Object.entries(counterRequests)) add(name, rate * assume.counters * scale * assume.openHours * 3600)
  add('Overview: other reads', 9 * assume.overviewsPerDay * scale)
  add('Overview: today', assume.overviewsPerDay * scale)
  for (const name of ['Report: 30 days', 'Report: items, 30 days', 'Report: orders, 30 days', 'CSV: orders, 30 days']) add(name, assume.reportsPerDay * scale)
  const requests = Object.values(day).reduce((sum, count) => sum + count, 0) + users * assume.photosPerVisit
  add('Jobs: every minute', 1440)
  add('Health', 1440)
  add('Jobs: hourly', 24)
  add('Jobs: daily', 1)
  const rows = kind => Object.entries(day).reduce((sum, [name, count]) => sum + count * costs[name][kind], 0) * 30
  const month = {
    requests: requests * 30,
    cpuMs: requests * 30 * assume.cpuMs,
    rowsRead: rows('read'),
    rowsWritten: rows('written'),
    logsGb: requests * 30 * assume.logBytes / 1e9,
    gbPerMonth: users * plan.orderShare * 30 * bytesPerOrder / 1e9,
  }
  const lines = {
    plan: prices.plan,
    requests: over(month.requests, prices.requests.included) / 1e6 * prices.requests.perMillion,
    cpu: over(month.cpuMs, prices.cpuMs.included) / 1e6 * prices.cpuMs.perMillion,
    rowsRead: over(month.rowsRead, prices.rowsRead.included) / 1e6 * prices.rowsRead.perMillion,
    rowsWritten: over(month.rowsWritten, prices.rowsWritten.included) / 1e6 * prices.rowsWritten.perMillion,
    storage: over(assume.storedGb, prices.storageGb.included) * prices.storageGb.each,
    logs: over(month.logsGb, prices.logsGb.included) * prices.logsGb.each + over(month.logsGb * 7 / 30, prices.logsStoredGb.included) * prices.logsStoredGb.each,
  }
  const daysTo10Gb = assume.databaseLimitGb * 1e9 / (users * plan.orderShare * bytesPerOrder)
  return { users, month, lines, total: Object.values(lines).reduce((sum, line) => sum + line, 0), daysTo10Gb }
}
