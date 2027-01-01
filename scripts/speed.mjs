// How fast the real screens are on a phone (D313): a production build with a busy sample cafe, in
// Chrome at 390 px with the CPU slowed 4 times and a slow 4G network (1.6 Mbps, 150 ms), each visit
// with an empty cache. Prints the median of the runs per screen and per tap.
//
//   pnpm build
//   node scripts/speed.mjs                                  # every screen, 5 runs (several minutes)
//   node scripts/speed.mjs menu counter --runs 3            # some screens
//   node scripts/speed.mjs --out /tmp/before.json           # keep the numbers
//   node scripts/speed.mjs --compare /tmp/before.json       # and compare with them
//   --build <dir>   another build than .output (one of this checkout: it seeds with this checkout's code)
//
// Nothing real is touched: the build is copied to .data/speed with its own database and photos.
// Chrome: the installed Google Chrome, or E2E_BROWSER_PATH. Needs `openssl` (Git for Windows has it).
/* global visibleButton, visibleElement -- defined in the page by speed/browser.mjs */
import { readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { chromium } from 'playwright-core'
import { drawPhotos, installProbe } from './speed/browser.mjs'
import { gzipOf, trackFiles } from './speed/files.mjs'
import { copyBuild, fileSources, seedCafe, serve } from './speed/serve.mjs'

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: { runs: { type: 'string', default: '5' }, out: { type: 'string' }, compare: { type: 'string' }, build: { type: 'string', default: '.output' }, port: { type: 'string', default: '4310' }, detail: { type: 'boolean', default: false } },
})
const RUNS = Number(options.runs)
const DIR = resolve(`.data/speed/${options.port}`)
const PUBLIC = join(DIR, 'output/public')
const NETWORK = { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 }
const CPU_SLOWDOWN = 4

/**
 * The screens. `ready`: its content shows; `target`: what a person taps first (it "works" once Vue
 * has put its click handler on it). Both, like a tap's `target` and `done`, run in the page.
 */
const screens = {
  'menu': {
    path: () => '/c/nuk',
    ready: () => document.querySelector('[id^=section-] article'),
    target: () => document.querySelector('[id^=section-] article h3 button'),
    // The first thing a customer does, as soon as the page can: open an item.
    first: { done: () => document.querySelector('[role=dialog] legend, [role=dialog] [data-slot=footer] button') },
    taps: [
      { name: 'switch category', target: () => document.querySelectorAll('nav[aria-label=Categories] button')[2], done: before => Math.abs(scrollY - before.scroll) > 4, screen: true, rest: 500 },
      { name: 'open item', target: () => visibleButton(/^Customize /), done: () => document.querySelector('[role=dialog] legend'), photo: true, rest: 1200 },
      { name: 'choose add-on', optional: true, target: () => document.querySelector('[role=dialog] fieldset[id] [role=radio]:not([data-state=checked])'), done: before => before.element.dataset.state === 'checked' },
      { name: 'add to cart', target: () => visibleButton(/^Add (to order )?·/, document.querySelector('[role=dialog]')), done: () => document.querySelector('[role=toolbar][aria-label="Your order"]'), rest: 1200 },
      { name: 'add simple item', target: () => visibleButton(/^Add .* to order$/), done: before => !before.element.isConnected || !/^Add /.test(before.element.getAttribute('aria-label') ?? ''), rest: 500 },
      { name: 'open cart', target: () => visibleButton(/View order/), done: () => document.querySelector('[role=dialog] ul[aria-label="Items in your order"] li'), rest: 1200 },
      { name: 'go to checkout', target: () => visibleElement('a, button', /Review order/, document.querySelector('[role=dialog]')), done: () => visibleButton(/^Place order/), rest: 0 },
    ],
  },
  'checkout': {
    path: () => '/c/nuk/checkout',
    storage: cafe => ({ 'nuk-cafe:cart': JSON.stringify({ [cafe.branchId]: cafe.cart.map(line => ({ ...line, key: `${line.variationId}:` })) }) }),
    ready: () => visibleButton(/^Place order/),
    target: () => visibleButton(/^Place order/),
  },
  'order': {
    path: cafe => `/c/nuk/orders/${cafe.orderId}`,
    person: 'customer',
    ready: () => document.querySelector('[aria-label="Order status"]'),
    target: () => document.querySelector('main a, main button'),
  },
  'counter': {
    path: cafe => `/c/nuk/counter/${cafe.branchId}`,
    person: 'cashier',
    ready: () => document.querySelector('main article, article'),
    target: () => document.querySelector('article button'),
    taps: [
      { name: 'show preparing', target: () => visibleElement('[role=tab]', /^Preparing/), done: () => visibleButton(/^Mark ready/), rest: 500 },
      { name: 'mark ready', target: () => visibleButton(/^Mark ready/), done: before => !before.element.isConnected || before.element.disabled, rest: 2000 },
      { name: 'open order', target: () => visibleButton(/^Open order/), done: () => document.querySelector('[role=dialog] h2'), rest: 0 },
    ],
  },
  'admin sign-in': {
    path: () => '/c/nuk/admin/login?redirect=/c/nuk/admin/products',
    ready: () => document.querySelector('input[type=password]'),
    target: () => visibleButton(/^Sign in$/),
    prepare: async (page, cafe) => {
      await page.getByLabel('Email').fill(cafe.owner.email)
      await page.getByLabel('Password', { exact: true }).fill(cafe.owner.password)
    },
    taps: [{ name: 'sign in to item list', target: () => visibleButton(/^Sign in$/), done: () => document.querySelector('article[aria-label]'), rest: 0 }],
  },
  'admin items': {
    path: () => '/c/nuk/admin/products',
    person: 'owner',
    ready: () => document.querySelector('article[aria-label]'),
    target: () => document.querySelector('article[aria-label] button'),
  },
  'admin item editor': {
    path: cafe => `/c/nuk/admin/products/${cafe.itemId}`,
    person: 'owner',
    ready: () => [...document.querySelectorAll('input')].some(input => input.value === 'Latte'),
    target: () => document.querySelector('form button'),
  },
  'admin reports': {
    path: () => '/c/nuk/admin/reports/summary',
    person: 'owner',
    ready: () => document.querySelector('[aria-label="Summary report"] section[aria-label=Sales]'),
    target: () => visibleElement('button', /period:/i),
  },
}
const chosen = positionals.length ? positionals : Object.keys(screens)
for (const name of chosen) if (!screens[name]) throw new Error(`No screen "${name}". Screens: ${Object.keys(screens).join(', ')}`)

const median = (list) => {
  const sorted = list.filter(value => typeof value === 'number').sort((a, b) => a - b)
  if (!sorted.length) return undefined
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const sum = list => list.reduce((total, value) => total + value, 0)

const launch = args => chromium.launch({ args, ...(process.env.E2E_BROWSER_PATH ? { executablePath: process.env.E2E_BROWSER_PATH } : { channel: 'chrome' }) })

/** The most API calls that each started after the one before had answered: the length of the wait. */
function apiChain(calls) {
  const chain = []
  for (const call of [...calls].sort((a, b) => a.end - b.end)) {
    if (!chain.length || call.start >= chain.at(-1).end) chain.push(call)
  }
  return chain.map(call => call.name)
}

async function visit(browser, site, cafe, name, options) {
  const { state, coverage = false } = options
  const screen = screens[name]
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, storageState: state })
  await context.addInitScript(installProbe, { ready: String(screen.ready), target: String(screen.target), storage: screen.storage?.(cafe) ?? {} })
  const page = await context.newPage()
  const cdp = await context.newCDPSession(page)
  await cdp.send('Network.enable')
  await cdp.send('Network.emulateNetworkConditions', NETWORK)
  if (coverage) await page.coverage.startJSCoverage({ resetOnNavigation: false })
  else await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_SLOWDOWN })

  const files = trackFiles(page, site.origin)
  const calls = []
  let requests = 0
  page.on('request', () => requests++)
  page.on('requestfinished', (request) => {
    const { pathname } = new URL(request.url())
    if (!pathname.startsWith('/api/')) return
    const timing = request.timing()
    calls.push({ name: `${request.method()} ${pathname.replace(/^\/api\/(?:c\/nuk\/)?/, '').replace(/[0-9a-f-]{36}/g, ':id')}`, start: timing.startTime, end: timing.startTime + timing.responseEnd })
  })
  const problems = []
  page.on('pageerror', error => problems.push(error.message))
  page.on('console', message => /hydration/i.test(message.text()) && problems.push(message.text()))

  await page.goto(site.origin + screen.path(cafe), { waitUntil: 'commit' })
  await page.waitForFunction(() => window.__speed.targetAt !== undefined, undefined, { timeout: 30_000, polling: 50 }).catch(error => failed(page, `${name}: its first tap target never worked`, error))
  // One visit that taps at the first possible moment, apart from the undisturbed one.
  if (options.early) {
    const { at } = await tap(page, { target: screen.target, done: screen.first.done })
    await context.close()
    return { at }
  }
  await page.waitForFunction(() => window.__speed.quiet(), undefined, { timeout: 60_000, polling: 100 })

  if (coverage) {
    const js = await page.coverage.stopJSCoverage()
    const css = await page.evaluate(() => window.__speed.unusedCss())
    await context.close()
    const size = sum(js.map(entry => entry.source?.length ?? 0))
    return { css, js: size ? 1 - sum(js.map(usedJs)) / size : 0 }
  }

  files.settle()
  const weigh = (list, extension) => sum([...list].filter(file => file.endsWith(extension)).map(file => gzipOf(PUBLIC, file) ?? 0)) / 1024
  const load = await page.evaluate(() => window.__speed.report())
  const result = {
    fcp: load.fcp, lcp: load.lcp, lcpElement: load.lcpElement, cls: load.cls, tbt: load.tbt, ready: load.readyAt, tapWorks: load.targetAt,
    js: weigh(files.needed, '.js'), css: weigh(files.needed, '.css'), prefetched: weigh(files.prefetched, '.js'), requests,
    api: calls.length, apiChain: apiChain(calls), longTasks: load.longTasks, scripts: load.scripts, taps: {}, tapTasks: {}, problems,
    photos: load.photos, largest: load.largest,
  }
  await screen.prepare?.(page, cafe)
  for (const step of screen.taps ?? []) {
    if (step.optional && !await page.evaluate(`Boolean((${step.target})())`)) continue
    const measured = await tap(page, step).catch((error) => {
      throw new Error(`${name} → ${step.name}: ${error.message}`)
    })
    result.taps[step.name] = measured.took
    result.tapTasks[step.name] = measured.blocked
    if (step.screen) result.jump = await screenPhotos(page, measured.start)
    if (step.photo) result.tapPhoto = await dialogPhoto(page, measured.start)
    if (step.rest) await page.waitForTimeout(step.rest)
  }
  await context.close()
  return result
}

async function failed(page, message, cause) {
  const picture = join(DIR, 'failed.png')
  await page.screenshot({ path: picture })
  throw new Error(`${message} (${picture})`, { cause })
}

/** From the finger touching the target to the first frame that shows the result. */
async function tap(page, step) {
  const point = await page.evaluate(({ target, done }) => window.__speed.arm(target, done), { target: String(step.target), done: String(step.done) })
  if (!point) throw new Error('nothing to tap')
  await page.touchscreen.tap(point.x, point.y)
  await page.waitForFunction(() => window.__speed.tapped, undefined, { timeout: 15_000, polling: 50 }).catch(error => failed(page, 'the tap showed nothing', error))
  return page.evaluate(() => window.__speed.tapped)
}

/** From the tap to every item on the new screen showing its photo, and the photos asked for on the way. */
async function screenPhotos(page, start) {
  const shown = await page.waitForFunction(() => window.__speed.screenShown() && performance.now(), undefined, { timeout: 30_000, polling: 50 })
    .then(handle => handle.jsonValue()).catch(error => failed(page, 'the new screen never showed all its photos', error))
  await page.waitForFunction(() => window.__speed.quiet(), undefined, { timeout: 60_000, polling: 100 })
  const sizes = await page.evaluate(since => performance.getEntriesByType('resource').filter(entry => entry.startTime > since && new URL(entry.name).pathname.startsWith('/media/')).map(entry => entry.transferSize / 1024), start)
  return { shown: shown - start, count: sizes.length, kb: sum(sizes) }
}

/** From the tap to the opened dialog's photo, fully seen, and its size. */
async function dialogPhoto(page, start) {
  const photo = await page.waitForFunction(() => window.__speed.photos.find(photo => photo.dialog && photo.seen), undefined, { timeout: 15_000, polling: 50 })
    .then(handle => handle.jsonValue()).catch(error => failed(page, 'the opened item showed no photo', error))
  const kb = await page.evaluate(file => performance.getEntriesByType('resource').find(entry => entry.name.endsWith(file)).encodedBodySize / 1024, photo.file)
  return { loaded: photo.at - start, seen: photo.seen - start, kb }
}

/** Characters of a script that ran, from V8's nested ranges (an inner range overrides its outer one). */
function usedJs(entry) {
  const used = new Uint8Array(entry.source?.length ?? 0)
  for (const range of entry.functions.flatMap(fn => fn.ranges).sort((a, b) => (b.endOffset - b.startOffset) - (a.endOffset - a.startOffset))) used.fill(range.count ? 1 : 0, range.startOffset, range.endOffset)
  return used.reduce((total, ran) => total + ran, 0)
}

async function signIn(browser, site, person) {
  const context = await browser.newContext()
  const response = await context.request.post(`${site.origin}/api/auth/sign-in/email`, { data: { email: person.email, password: person.password }, headers: { origin: site.origin }, ignoreHTTPSErrors: true })
  if (!response.ok()) throw new Error(`Sign-in as ${person.email}: ${response.status()} ${await response.text()}`)
  const state = await context.storageState()
  await context.close()
  return state
}

const setup = await launch([])
const photoPage = await setup.newPage()
const photos = await photoPage.evaluate(drawPhotos, 8)
await setup.close()
copyBuild(resolve(options.build), DIR)
const cafe = await seedCafe(DIR, photos)
const site = await serve(DIR, Number(options.port))
const browser = await launch([`--ignore-certificate-errors-spki-list=${site.spki}`])
const results = {}
try {
  const states = {}
  for (const role of new Set(chosen.map(name => screens[name].person).filter(Boolean))) states[role] = await signIn(browser, site, cafe[role])
  console.log(`${cafe.published} items on the menu. ${browser.version()}, ${RUNS} runs, median.`)
  for (const name of chosen) {
    const state = states[screens[name].person]
    // The page cache, V8 and the server's first render are warm for every measured run alike.
    const unused = await visit(browser, site, cafe, name, { state, coverage: true })
    const runs = []
    const early = []
    for (let run = 0; run < RUNS; run++) {
      runs.push(await visit(browser, site, cafe, name, { state }))
      if (screens[name].first) early.push((await visit(browser, site, cafe, name, { state, early: true })).at)
    }
    results[name] = summary(runs, early, unused)
    print(name, results[name])
  }
}
finally {
  await browser.close()
  site.close()
}
if (options.out) writeFileSync(options.out, JSON.stringify(results, null, 2))
if (options.compare) compare(JSON.parse(readFileSync(options.compare, 'utf8')), results)

function summary(runs, early, unused) {
  const of = pick => median(runs.map(pick))
  const spread = pick => [Math.min(...runs.map(pick)), Math.max(...runs.map(pick))]
  const typical = [...runs].sort((a, b) => a.tbt - b.tbt)[runs.length >> 1]
  return {
    fcp: of(r => r.fcp), lcp: of(r => r.lcp), lcpElement: typical.lcpElement, ready: of(r => r.ready), tapWorks: of(r => r.tapWorks), firstTap: median(early),
    cls: of(r => r.cls), tbt: of(r => r.tbt), js: of(r => r.js), css: of(r => r.css), prefetched: of(r => r.prefetched), unusedJs: unused.js, unusedCss: unused.css,
    requests: of(r => r.requests), api: of(r => r.api), apiChain: typical.apiChain, longTasks: typical.longTasks, scripts: typical.scripts,
    taps: Object.fromEntries(Object.keys(typical.taps).map(tapName => [tapName, of(r => r.taps[tapName])])),
    tapTasks: Object.fromEntries(Object.keys(typical.taps).map(tapName => [tapName, of(r => r.tapTasks[tapName])])),
    spread: { lcp: spread(r => r.lcp), tbt: spread(r => r.tbt), ready: spread(r => r.ready), taps: Object.fromEntries(Object.keys(typical.taps).map(tapName => [tapName, spread(r => r.taps[tapName])])) },
    photos: typical.photos && Object.fromEntries(Object.keys(typical.photos).map(key => [key, of(r => r.photos?.[key])])),
    firstPhotoSpread: typical.photos && spread(r => r.photos.first),
    jump: typical.jump && { shown: of(r => r.jump.shown), count: of(r => r.jump.count), kb: of(r => r.jump.kb) },
    largest: typical.largest, tapPhoto: typical.tapPhoto && { loaded: of(r => r.tapPhoto.loaded), seen: of(r => r.tapPhoto.seen), kb: of(r => r.tapPhoto.kb) },
    problems: [...new Set(runs.flatMap(r => r.problems))],
  }
}

function print(name, r) {
  const ms = value => `${Math.round(value)} ms`
  const range = ([low, high]) => `(${Math.round(low)}–${Math.round(high)})`
  console.log(`\n${name}`)
  console.log(`  first content ${ms(r.fcp)} · largest ${ms(r.lcp)} ${range(r.spread.lcp)} ${r.lcpElement} · content ready ${ms(r.ready)} · layout shift ${r.cls.toFixed(3)}`)
  console.log(`  blocking ${ms(r.tbt)} ${range(r.spread.tbt)} · first tap works ${ms(r.tapWorks)}${r.firstTap ? ` · and shows its result ${ms(r.firstTap)}` : ''}`)
  console.log(`  JS ${r.js.toFixed(1)} kB (${Math.round(r.unusedJs * 100)}% unused) · CSS ${r.css.toFixed(1)} kB (${Math.round(r.unusedCss * 100)}% unused) gzip · prefetched JS ${r.prefetched.toFixed(1)} kB · ${r.requests} requests`)
  if (r.photos) {
    const p = r.photos
    console.log(`  photos: first there ${ms(p.loaded)}, seen ${ms(p.first)} ${range(r.firstPhotoSpread)}, all on screen seen ${ms(p.all)} · ${p.visible} on screen, ${p.visibleKb.toFixed(1)} kB · ${p.hidden} below it, ${p.hiddenKb.toFixed(1)} kB`)
  }
  if (r.largest) {
    const beside = Object.entries(r.largest.beside).map(([kind, { files, kb }]) => `${files} ${kind} (${kb.toFixed(0)} kB)`).join(', ')
    console.log(`  largest's file: asked ${ms(r.largest.start)}, first byte ${ms(r.largest.firstByte)}, there ${ms(r.largest.end)}, ${(r.largest.bytes / 1024).toFixed(1)} kB; sharing the line: ${beside || 'nothing'}`)
  }
  if (r.jump) console.log(`  after "switch category": photos on screen ${ms(r.jump.shown)} after the tap · asked for ${r.jump.count} photos, ${r.jump.kb.toFixed(0)} kB`)
  if (r.tapPhoto) console.log(`  opened item's photo: ${r.tapPhoto.kb.toFixed(1)} kB, there ${ms(r.tapPhoto.loaded)} after the tap, seen ${ms(r.tapPhoto.seen)}`)
  console.log(`  ${r.api} API calls; longest wait: ${r.apiChain.join(' → ') || 'none'}`)
  for (const [tapName, took] of Object.entries(r.taps)) console.log(`  tap: ${tapName} ${ms(took)} ${range(r.spread.taps[tapName])}, blocked ${ms(r.tapTasks[tapName])}`)
  if (r.longTasks.length) console.log(`  long tasks: ${r.longTasks.map(task => `${Math.round(task.duration)} ms at ${Math.round(task.start)}`).join(', ')}`)
  const sources = fileSources(DIR)
  for (const script of r.scripts.slice(0, options.detail ? 20 : 5)) {
    const file = script.file.split('/').pop()
    console.log(`    ${ms(script.duration).padStart(8)}  ${sources.get(file) ?? file} · ${script.invoker}${script.fn ? ` · ${script.fn}` : ''}${script.layout > 5 ? ` (${ms(script.layout)} forced layout)` : ''}`)
  }
  for (const problem of r.problems) console.log(`  PROBLEM: ${problem}`)
}

function compare(before, after) {
  const change = (a, b, unit = ' ms') => (a === undefined || b === undefined ? '–' : `${Math.round(a)} → ${Math.round(b)}${unit} (${b >= a ? '+' : ''}${a ? Math.round((b - a) / a * 100) : 0}%)`)
  const slowest = r => Math.max(0, ...Object.values(r.taps))
  console.log('\n| Screen | Largest content | Content ready | First tap works | Blocking | JavaScript | Slowest tap |\n|---|---|---|---|---|---|---|')
  for (const name of Object.keys(after).filter(key => before[key])) {
    const [a, b] = [before[name], after[name]]
    console.log(`| ${name} | ${change(a.lcp, b.lcp)} | ${change(a.ready, b.ready)} | ${change(a.tapWorks, b.tapWorks)} | ${change(a.tbt, b.tbt)} | ${change(a.js, b.js, ' kB')} | ${slowest(b) ? change(slowest(a), slowest(b)) : '–'} |`)
    if (a.photos && b.photos) {
      console.log(`  ${name}: first photo seen ${change(a.photos.first, b.photos.first)}, all on screen ${change(a.photos.all, b.photos.all)}`)
      console.log(`  ${name}: photos on screen ${change(a.photos.visibleKb, b.photos.visibleKb, ' kB')}, below it ${change(a.photos.hiddenKb, b.photos.hiddenKb, ' kB')}`)
    }
    if (a.jump && b.jump) console.log(`  ${name}: photos after "switch category" ${change(a.jump.shown, b.jump.shown)}, ${change(a.jump.kb, b.jump.kb, ' kB')}`)
    if (a.tapPhoto && b.tapPhoto) console.log(`  ${name}: opened item's photo seen ${change(a.tapPhoto.seen, b.tapPhoto.seen)}`)
    if (b.firstTap) console.log(`  ${name}: first tap shows its result ${change(a.firstTap, b.firstTap)}`)
    for (const tapName of Object.keys(b.taps)) console.log(`  ${name}: ${tapName} ${change(a.taps[tapName], b.taps[tapName])}`)
  }
}
