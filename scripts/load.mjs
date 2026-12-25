// Can the app serve a day of real use? A local load test with sample data only: it sends nothing to
// staging, production or any other service, and needs no Cloudflare account.
//
//   pnpm build && cp -r .output /tmp/node-build
//   pnpm nuxt build --envName prod && cp -r .output /tmp/worker-build && pnpm nuxt prepare
//   node scripts/load.mjs --build /tmp/node-build --worker-build /tmp/worker-build
//
//   --small                              a tiny history and one short rush (about 90 s): proves the script still works
//   --only costs,limits,rush             some parts
//   --on year --stats old --levels 1,3   one database's rush, at these multiples of the normal one
//   --keep                               keep this run's folder (about 7 GB); --data <folder> uses it again
//
// Two servers, because no local one shows everything:
//   costs, limits   the production Worker in workerd on local D1: queries, rows read and written, SQL time
//   rush            the built Node server: request times, errors, and whether every order is right
// Not in CI. Each run works in a new folder under .data/load and removes only that folder; the
// numbers stay in .data/load/result.json.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { blend, busyShare, monthlyBill } from './load/bill.mjs'
import { checkOrders } from './load/checks.mjs'
import { growingQueries, measureCosts } from './load/costs.mjs'
import { readStatistics, setStatistics, writeHistory } from './load/history.mjs'
import { checkLimits } from './load/limits.mjs'
import { startServer } from './load/server.mjs'
import { percentile, rush } from './load/traffic.mjs'
import { startWorker } from './load/worker.mjs'
import { withModule } from './speed/serve.mjs'

const { values: options } = parseArgs({
  options: {
    'build': { type: 'string', default: '.output' },
    'worker-build': { type: 'string' },
    'small': { type: 'boolean', default: false },
    'only': { type: 'string', default: 'costs,limits,rush' },
    'on': { type: 'string', default: 'year' },
    'stats': { type: 'string' },
    'levels': { type: 'string' },
    'keep': { type: 'boolean', default: false },
    'data': { type: 'string' },
  },
})

// --- The numbers to change ---

const SMALL = options.small
/** 20 cafes with 1 to 3 branches (the first cafe is the busy one) and a year of orders. */
const SIZE = SMALL ? { cafes: 2, itemsPerCafe: 45, accounts: 20 } : { cafes: 20, itemsPerCafe: 80, accounts: 400 }
const HISTORY = SMALL ? { orders: 3000, days: 60 } : { orders: 1_000_000, days: 365 }
const MONTH_DAYS = SMALL ? 6 : 36
/** The cafes' first week. */
const EARLY = { orders: 300, days: 7 }
/** The busy cafe's share of all orders, and how many orders guests place. */
const SHARES = { busyShare: 0.25, guestShare: 0.7 }

/** A normal day. */
const CUSTOMERS_PER_DAY = 5000
/** Share of the day's customers in the two rushes (7:00 to 9:00, 11:30 to 13:00). */
const RUSH_SHARE = 0.7
const RUSH_SECONDS = 3.5 * 3600
/** The busiest minutes of a rush against its average. */
const PEAK = 2
/** Times the normal rush. */
const LEVELS = options.levels ? options.levels.split(',').map(Number) : SMALL ? [1] : [1, 3, 10]
const SECONDS = SMALL ? { warmup: 5, seconds: 15 } : { warmup: 35, seconds: 60 }

/** One visit, in real seconds; `squeeze` shortens only its waits. */
const PLAN = {
  ...SHARES,
  squeeze: SMALL ? 100 : 20,
  /** Menu refreshes while choosing: one every 30 s. */
  menuRefreshes: 8,
  quotes: 2,
  checkoutSeconds: 60,
  orderShare: 0.85,
  payAfter: 180,
  readyAfter: 300,
  collectAfter: 120,
  /** How much of the wait the phone's screen shows the order (it refreshes only then, every 10 s). */
  screenOnShare: 0.5,
  /** Double taps on Place order and on Take payment. */
  doubleTapShare: 0.05,
  /** Seconds between admins opening Overview, a 30-day report, a 30-day CSV. */
  overviewEvery: 15,
  reportEvery: 20,
  csvEvery: 30,
}

/** Cloudflare's prices for Workers Paid, read on 2026-12-25 (developers.cloudflare.com: Workers, D1 and Observability pricing). */
const PRICES = {
  plan: 5,
  requests: { included: 10e6, perMillion: 0.3 },
  cpuMs: { included: 30e6, perMillion: 0.02 },
  rowsRead: { included: 25e9, perMillion: 0.001 },
  rowsWritten: { included: 50e6, perMillion: 1 },
  storageGb: { included: 5, each: 0.75 },
  logsGb: { included: 50, each: 0.25 },
  logsStoredGb: { included: 10, each: 0.1 },
}
/** Guesses, not measurements: check them on Cloudflare. `usersPerScale` users have `counters` screens; more users bring more cafes. */
const ASSUME = { usersPerScale: 5000, counters: 39, openHours: 14, overviewsPerDay: 100, reportsPerDay: 20, photosPerVisit: 15, cpuMs: 25, logBytes: 2000, storedGb: 10, databaseLimitGb: 10 }

// --- The run ---

/**
 * What SQLite's planner knows of the database (`sqlite_stat1`), which decides the index it picks:
 * nothing (a database only the migrations touched), what `PRAGMA optimize` saw when the cafes were
 * new (migration 0056 runs it once), or the database as it is.
 */
const STATISTICS = ['none', 'old', 'fresh']
const HOME = resolve('.data/load')
const RESULT = join(HOME, 'result.json')
const parts = options.only.split(',')
for (const part of parts) if (!['costs', 'rush', 'limits'].includes(part)) throw new Error(`--only knows costs, rush and limits, not ${part}`)
if (options.stats && !STATISTICS.includes(options.stats)) throw new Error(`--stats knows ${STATISTICS.join(', ')}, not ${options.stats}`)
if (!options['worker-build'] && parts.some(part => part !== 'rush')) throw new Error('costs and limits need --worker-build: see the top of this file')
mkdirSync(HOME, { recursive: true })
const DATA = options.data ? resolve(options.data) : mkdtempSync(join(HOME, 'run-'))
/** Copies of the builds. The databases aren't copied: the few orders a part adds stay in them. */
const WORK = mkdtempSync(join(DATA, 'work-'))
const result = options.data && existsSync(RESULT) ? JSON.parse(readFileSync(RESULT, 'utf8')) : {}
const problems = []
const say = text => process.stdout.write(`${text}\n`)
const round = (number, digits = 0) => Number(number).toFixed(digits)
const arrivals = level => CUSTOMERS_PER_DAY * RUSH_SHARE / RUSH_SECONDS * PEAK * level
const file = name => join(DATA, `${name}.db`)
const save = () => writeFileSync(RESULT, JSON.stringify(result, null, 2))

/** The same cafes with no orders, a week of them, a month and a year. */
async function prepare() {
  if (existsSync(join(DATA, 'seed.json'))) return JSON.parse(readFileSync(join(DATA, 'seed.json'), 'utf8'))
  say('Making the sample cafes and their history…')
  const seed = await withModule('/scripts/load/data.ts', ({ seedCafes }) => seedCafes({ dbFile: file('empty'), size: SIZE }))
  const now = Date.now()
  const histories = { early: EARLY, month: { orders: Math.round(HISTORY.orders * MONTH_DAYS / HISTORY.days), days: MONTH_DAYS }, year: HISTORY }
  result.history = {}
  seed.statistics = {}
  for (const [name, history] of Object.entries(histories)) {
    copyFileSync(file('empty'), file(name))
    const { orders } = writeHistory(file(name), seed, { ...history, ...SHARES, now, check: SMALL })
    const bytes = statSync(file(name)).size - statSync(file('empty')).size
    result.history[name] = { orders, bytes, perOrder: bytes / orders }
    seed.statistics[name] = readStatistics(file(name))
    say(`  ${name}: ${orders} orders, ${round(bytes / 1e6)} MB, ${round(bytes / orders)} bytes an order`)
  }
  writeFileSync(join(DATA, 'seed.json'), JSON.stringify(seed))
  save()
  return seed
}

function useStatistics(seed, name, statistics) {
  if (name !== 'empty') setStatistics(file(name), { none: [], old: seed.statistics.early, fresh: seed.statistics[name] }[statistics])
}

function printCosts(statistics) {
  const { empty, month, year } = result.costs
  say(`\nD1 cost per request on the busy cafe, from the Worker on local D1, planner statistics: ${statistics} (rows read: empty / month / year)`)
  for (const [name, row] of Object.entries(year[statistics])) {
    const read = [empty[name], month[statistics][name], row].map(one => round(one.read)).join(' / ')
    say(`  ${name.padEnd(28)} trips ${round(row.calls).padStart(3)}  queries ${round(row.queries).padStart(3)}  read ${read.padEnd(24)} written ${round(row.written).padStart(3)}  SQL ${round(row.sql, 1)} ms`)
  }
  say(`\nQueries that read more as history grows, planner statistics: ${statistics}`)
  for (const one of result.growing[statistics]) say(`  ${one.request}: ${round(one.readMonth)} rows after a month, ${round(one.readYear)} after a year (${round(one.ms)} ms)\n    ${one.plan.join('\n    ')}`)
}

async function costs(seed) {
  const [busy, ordinary] = seed.cafes

  async function measure(name, statistics) {
    useStatistics(seed, name, statistics)
    const worker = await startWorker({ build: resolve(options['worker-build']), dir: join(WORK, `worker-${name}-${statistics}`), dbFile: file(name) })
    return { worker, measured: await measureCosts(worker, seed, { rounds: SMALL ? 2 : 5, cafe: busy }) }
  }
  const empty = await measure('empty', 'none')
  await empty.worker.close()
  result.costs = { empty: empty.measured.costs, month: {}, year: {}, ordinary: {} }
  result.growing = {}
  for (const statistics of STATISTICS) {
    // Counting rows doesn't depend on speed, so the two run side by side.
    const [month, year] = await Promise.all([measure('month', statistics), measure('year', statistics)])
    try {
      result.growing[statistics] = await growingQueries(year.worker, month.measured, year.measured)
      result.costs.ordinary[statistics] = (await measureCosts(year.worker, seed, { rounds: 2, cafe: ordinary })).costs
    }
    finally {
      await Promise.all([month.worker.close(), year.worker.close()])
    }
    result.costs.month[statistics] = month.measured.costs
    result.costs.year[statistics] = year.measured.costs
    save()
    printCosts(statistics)
  }
}

async function limits(seed) {
  const worker = await startWorker({ build: resolve(options['worker-build']), dir: join(WORK, 'worker-limits'), dbFile: file('empty') })
  try {
    result.limits = await checkLimits(worker, seed)
  }
  finally {
    await worker.close()
  }
  save()
  say('\nRequest limits per address, with stand-in limiters')
  for (const one of result.limits) {
    say(`  ${one.name.padEnd(16)} limit ${one.limit}: ${one.allowed} of ${one.sent} allowed, another address got ${one.otherAddress}`)
    if (!one.ok) problems.push(`The ${one.name} limit did not hold: ${JSON.stringify(one)}`)
  }
}

function printRush(name, run, cpu) {
  say(`\n${name}: ${round(run.perSecond)} requests a second, ${run.seen.visits} visits, ${run.seen.orders.size} orders, CPU ${round(cpu * 100)}% of one core`)
  for (const [request, row] of [...run.times].sort()) say(`  ${request.padEnd(26)} ${String(row.times.length).padStart(5)}  p50 ${round(percentile(row.times, 0.5)).padStart(5)}  p95 ${round(percentile(row.times, 0.95)).padStart(5)}  p99 ${round(percentile(row.times, 0.99)).padStart(5)} ms  ${[...row.failed].map(([what, count]) => `${count} × ${what}`).join(', ')}`)
}

async function rushes(seed) {
  result.rush ??= {}
  const plans = SMALL ? [['year', 'fresh', LEVELS]] : [['empty', 'none', [1]], ...STATISTICS.map(statistics => ['year', statistics, LEVELS])]
  for (const [database, statistics, levels] of options.stats ? [[options.on, options.stats, LEVELS]] : plans) {
    const name = `${database} (statistics: ${statistics})`
    useStatistics(seed, database, statistics)
    const server = await startServer({ build: resolve(options.build), dir: join(WORK, `node-${database}-${statistics}`), dbFile: file(database), port: 4320 })
    const since = Date.now()
    const runs = []
    try {
      for (const level of levels) {
        server.cpu()
        const run = await rush({ send: server.send, seed, plan: PLAN, arrivals: arrivals(level), ...SECONDS })
        const cpu = server.cpu()
        runs.push(run)
        printRush(`Rush ×${level} on ${name}`, run, cpu)
        const { visits, stuck, doubleTaps, notOrdered, crossCafeReads, wrongCafe, uncertain } = run.seen
        const requests = Object.fromEntries([...run.times].map(([request, row]) => [request, { count: row.times.length, p50: percentile(row.times, 0.5), p95: percentile(row.times, 0.95), p99: percentile(row.times, 0.99), failed: Object.fromEntries(row.failed) }]))
        result.rush[`${name} ×${level}`] = { perSecond: run.perSecond, cpu, orders: run.seen.orders.size, visits, stuck, doubleTaps, notOrdered, crossCafeReads, wrongCafe, uncertain, errors: run.errors, requests }
        save()
      }
    }
    finally {
      await server.close()
      writeFileSync(join(HOME, `server-${database}-${statistics}.log`), server.log())
    }
    const checked = checkOrders(file(database), runs, since)
    result.rush[`${name} check`] = checked
    save()
    say(`\n${checked.orders} orders checked on ${name}: ${checked.problems.length ? checked.problems.slice(0, 10).join('\n  ') : 'none lost, doubled, mispriced, renumbered or in another cafe'}`)
    problems.push(...checked.problems)
  }
}

function summary(seed) {
  if (!result.costs?.year?.fresh) return
  const branches = seed.cafes.map(cafe => cafe.branches.length)
  const shares = { orders: SHARES.busyShare, cafes: 1 / branches.length, counters: branches[0] / branches.reduce((sum, count) => sum + count, 0) }
  result.busy = {}
  result.bills = {}
  for (const statistics of STATISTICS) {
    const average = blend(result.costs.year[statistics], result.costs.ordinary[statistics], shares)
    say(`\nD1's busy share in a rush after a year, planner statistics: ${statistics} (1 = it can do no more), from SQL time alone and with 1 ms added per round trip`)
    result.busy[statistics] = [1, 3, 10].map((level) => {
      const [least, most] = [0, 1].map(perCall => busyShare(average, PLAN, arrivals(level), ASSUME.counters, perCall))
      say(`  ×${level}: ${round(least.requests)} requests a second, ${round(least.total, 2)} to ${round(most.total, 2)}; most from ${least.parts.slice(0, 3).map(([request, share]) => `${request} ${round(share, 3)}`).join(', ')}`)
      return { level, requests: least.requests, least: least.total, most: most.total, parts: least.parts }
    })
    result.bills[statistics] = [5000, 15_000, 50_000].map((users) => {
      const bill = monthlyBill(average, { plan: PLAN, users, prices: PRICES, assume: ASSUME, bytesPerOrder: result.history.year.perOrder })
      say(`  ${users} users a day: $${round(bill.total)} a month (${Object.entries(bill.lines).map(([line, cost]) => `${line} $${round(cost)}`).join(', ')}); ${round(bill.month.requests / 1e6)} M requests, ${round(bill.month.rowsRead / 1e9, 1)} billion rows read, ${round(bill.month.rowsWritten / 1e6)} M written; 10 GB after ${round(bill.daysTo10Gb)} days`)
      return bill
    })
  }
}

try {
  const seed = await prepare()
  if (parts.includes('costs')) await costs(seed)
  if (parts.includes('limits')) await limits(seed)
  if (parts.includes('rush')) await rushes(seed)
  summary(seed)
  save()
}
finally {
  if (options.keep || options.data) say(`\nKept in ${DATA}: use it again with --data, and delete the folder when you're done.`)
  else rmSync(DATA, { recursive: true, force: true })
}
if (problems.length) {
  say(`\n${problems.length} problems: see above.`)
  process.exitCode = 1
}
