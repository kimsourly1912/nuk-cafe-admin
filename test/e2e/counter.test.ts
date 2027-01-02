import type { Locator, Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it, onTestFinished } from 'vitest'
import type { CheckoutQuote, CounterOrder, CounterQueue, Order } from '#shared/contracts/orders'
import type { PublicMenu } from '#shared/contracts/public-menu'
import type { SoldOutList } from '#shared/contracts/menu-sold-out'
import { allowBrowserProblems } from './support/browser-problems'
import type { SeedCustomer } from './support/seed'
import { asNewVisitor, clientHeaders } from './support/client-address'
import { e2eDatabase } from './support/database'
import { setupE2e, toast } from './support/mock-api'

await setupE2e()

// The counter app (step 6.3b, D102) against the e2e server's seeded database: a customer places an
// order over HTTP, the seeded cashier (staff at Riverside) signs in at /counter and takes it through
// payment, ready and complete, or cancels it. The queue refreshes every 10 seconds; tests wait for
// their own order by its number (other test files place orders at Riverside too).

const seed = inject('shopSeed')
const origin = new URL(url('/')).origin
const number = (order: { pickupNumber: number }) => String(order.pickupNumber).padStart(3, '0')

async function signInOverHttp(account: { email: string, password: string }) {
  const response = await fetch(url('/api/auth/sign-in/email'), { method: 'POST', headers: { 'content-type': 'application/json', origin, ...clientHeaders() }, body: JSON.stringify(account) })
  expect(response.status).toBe(200)
  return response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
}

const ALWAYS_OPEN = { openNow: true, closesInMinutes: null, nextOpening: null }
const NOT_PAUSED = { branchId: '', pausedUntil: null, reason: null, pausedByName: null }

/**
 * One Banana Bread ($2.25) at Riverside, placed by `customer`. Still unpaid after the test, its time
 * to pay ends, also when the test failed or timed out: a customer may have two unpaid orders at most,
 * so one left behind would fail the tests after it. Not in a `finally`, which a timed-out test
 * reaches too late.
 */
async function placeOrder(customer: SeedCustomer): Promise<Order> {
  // Two shoppers place this whole file's orders: more than one customer may in a day (D325).
  await sql('delete from usage_daily where scope_id = (select id from user where email = ?)', [customer.email])
  const cookie = await signInOverHttp(customer)
  const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
  const bread = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)]).find(i => i.name === 'Banana Bread')!
  const lines = [{ itemId: bread.id, variationId: bread.variations[0]!.id, quantity: 1, note: 'Warm it up' }]
  const quote = await (await fetch(url('/api/c/nuk/public/checkout/quote'), { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ branchId: seed.openBranchId, lines }) })).json() as CheckoutQuote
  const response = await fetch(url('/api/c/nuk/shop/orders'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, cookie, 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({ branchId: seed.openBranchId, lines, expectedTotalMinor: quote.totalMinor }),
  })
  expect(response.status).toBe(201)
  const order = await response.json() as Order
  onTestFinished(() => sql(`update orders set payment_due_at = ? where tenant_id = ${NUK} and id = ? and status = 'awaiting_payment'`, [Date.now() - 1000, order.id]))
  return order
}

/**
 * Signs the cashier in where the waiting orders are rows: the phone's page, or Orders from a tablet up
 * (D344). `cashierAtMenu` opens the tablet's own screen, with the menu in the middle.
 */
function cashierAtCounter(width = 1180, prepare?: (page: Page) => Promise<void>, account: SeedCustomer = seed.customers.cashier) {
  return signInAt(width < 768 ? '' : '/orders', { width, prepare, account })
}
const cashierAtMenu = (width = 1180, prepare?: (page: Page) => Promise<void>) => signInAt('', { width, prepare, account: seed.customers.cashier })

async function signInAt(path: '' | '/orders', options: { width: number, prepare?: (page: Page) => Promise<void>, account: SeedCustomer }) {
  const { width, prepare, account } = options
  const page = await createPage()
  await asNewVisitor(page)
  await prepare?.(page)
  const problems: string[] = []
  page.on('pageerror', error => problems.push(error.message))
  await page.setViewportSize({ width, height: width < 640 ? 844 : 820 })
  await page.goto(url(path ? `/c/nuk/counter/${seed.openBranchId}${path}` : '/c/nuk/counter'), { waitUntil: 'hydration' })
  await page.waitForURL(u => u.pathname === '/c/nuk/counter/sign-in')
  await page.getByLabel('Email').fill(account.email)
  await page.getByLabel('Password', { exact: true }).fill(account.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.waitForURL(u => u.pathname === `/c/nuk/counter/${seed.openBranchId}${path}`)
  return { page, problems }
}

/** A counter command over HTTP, as the cashier. */
async function command(order: Order, action: 'pay' | 'ready' | 'complete' | 'cancel', body: Record<string, unknown>, cashier = seed.customers.cashier) {
  const cookie = await signInOverHttp(cashier)
  const response = await fetch(url(`/api/c/nuk/counter/${seed.openBranchId}/orders/${order.id}/${action}`), {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, cookie, 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify(body),
  })
  expect(response.status).toBe(200)
}

/** Sold out is in More. */
async function openSoldOut(page: Page) {
  await page.getByRole('button', { name: /^More, account: / }).click()
  await page.getByRole('menuitem', { name: /^Sold out/ }).click()
  await page.waitForURL(u => u.pathname === `/c/nuk/counter/${seed.openBranchId}/sold-out`)
}

const card = (page: Page, order: { pickupNumber: number }) => page.getByRole('article', { name: `Order ${number(order)}` })
/** The order's row, once it says this status. */
const cardAt = (page: Page, order: { pickupNumber: number }, status: 'To pay' | 'Preparing' | 'Ready') => card(page, order).filter({ has: page.getByText(status, { exact: true }) })
/** The open order: beside the list from a tablet up, a dialog over the page on a phone. */
const panel = (page: Page) => page.getByRole('region', { name: /^Order \d+$/ }).or(page.getByRole('dialog', { name: /^Order \d+$/ }))
const orderPanel = (page: Page, order: { pickupNumber: number }) => page.getByRole('region', { name: `Order ${number(order)}`, exact: true }).or(page.getByRole('dialog', { name: `Order ${number(order)}`, exact: true }))
/** The search is behind a button beside the tabs. */
async function openSearch(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).click()
  return page.getByRole('searchbox', { name, exact: true })
}
/** After cash with change: what to give back stays until the cashier says it's given. */
async function changeGiven(page: Page, order: { pickupNumber: number }) {
  await panel(page).getByText(`Order ${number(order)} is paid.`).waitFor()
  await panel(page).getByRole('button', { name: 'Change given' }).click()
}

/**
 * The NUK cafe, for rows these tests write straight to the database. Every write and clean-up names
 * it: e2e files run in parallel on one database, and an unscoped `delete from khqr_settings` wiped
 * the second cafe's settings while payments.test.ts was saving them.
 */
const NUK = '(select id from organization where slug = \'nuk\')'

async function sql(statement: string, args: (string | number)[] = []) {
  const client = e2eDatabase(seed.dbFile)
  try {
    await client.execute({ sql: statement, args })
  }
  finally {
    client.close()
  }
}

/** A queue longer than any screen, so the layout's scrolling shows (mocked: this checks layout only). */
async function longQueue(page: Page) {
  const now = Date.now()
  const orders = Array.from({ length: 12 }, (_, index) => ({
    id: `long-${index}`,
    version: 1,
    pickupNumber: 900 + index,
    businessDate: '2026-11-06',
    status: 'preparing',
    orderType: 'pickup',
    table: null,
    customer: { name: 'Sokha Chan' },
    lines: [{ itemName: 'Banana Bread', quantity: 1 }],
    totalMinor: 225,
    placedAt: new Date(now - 60_000).toISOString(),
    paymentDueAt: new Date(now + 1_800_000).toISOString(),
  }))
  await page.route('**/api/c/nuk/counter/*/orders', route => route.fulfill({
    json: { orders, khrRate: null, timeZone: 'Asia/Phnom_Penh', khqr: null, pause: NOT_PAUSED, opening: ALWAYS_OPEN, branchLocked: false, serverTime: new Date(now).toISOString(), finishedToday: 0 },
  }))
}

/** Tells the stand-in for Bakong that this QR was paid. */
const bakongPaid = (md5: string, amount: number, toAccountId = 'nukcafe@aclb') => fetch(`${inject('fakeBakongUrl')}/__test/transactions`, {
  method: 'POST',
  body: JSON.stringify({ md5, transaction: { hash: `hash-${md5.slice(0, 8)}`, fromAccountId: 'customer@abaa', toAccountId, currency: 'USD', amount, externalRef: `FT${md5.slice(0, 10)}`, createdDateMs: Date.now() } }),
})

describe('the counter', () => {
  it('shows a customer\'s whole name, cut when there\'s no room and whole for a screen reader (D338)', async () => {
    const name = 'Sok Chanthavisouth Ratanakmonyneath Kanharoth Visalsotheara'
    const { page } = await cashierAtCounter(390, async (page) => {
      await page.route('**/api/c/nuk/counter/*/orders', async (route) => {
        const now = new Date().toISOString()
        await route.fulfill({ json: {
          orders: [{
            id: 'long-name', version: 1, pickupNumber: 51, businessDate: now.slice(0, 10), status: 'awaiting_payment', orderType: 'pickup', table: null,
            customer: { name }, lines: [{ itemName: 'Tea', detail: '', modifiers: [], quantity: 1, totalMinor: 100, unitPriceMinor: 100, regularUnitPriceMinor: null, promotion: null }],
            totalMinor: 100, placedAt: now, paymentDueAt: new Date(Date.now() + 1_800_000).toISOString(), payment: null,
          }],
          khrRate: null, timeZone: 'Asia/Phnom_Penh', khqr: null, pause: NOT_PAUSED, opening: ALWAYS_OPEN, branchLocked: false, serverTime: now, finishedToday: 0,
        } })
      })
    })
    const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    const shown = page.getByRole('article', { name: 'Order 051' }).getByText(name, { exact: true })
    await shown.waitFor()
    expect(await shown.evaluate(el => el.scrollWidth > el.clientWidth && getComputedStyle(el).textOverflow === 'ellipsis')).toBe(true)
    expect(await fits()).toBe(true)
    await page.getByRole('button', { name: 'Take payment: order 051' }).click()
    const inPanel = panel(page).getByText(name, { exact: true })
    await inPanel.waitFor()
    // The open order has room: the whole name, on more lines.
    expect(await inPanel.evaluate((el) => {
      const line = el.parentElement!
      return line.scrollWidth <= line.clientWidth && getComputedStyle(line).textOverflow !== 'ellipsis' && el.getBoundingClientRect().right <= window.innerWidth
    })).toBe(true)
  })

  it('distinguishes repeated numbers across business days even after a numeric name search', async () => {
    const now = new Date().toISOString()
    const orders = ['2026-12-17', '2026-12-18'].map((businessDate, i) => ({
      id: `overnight-${i}`,
      version: 2,
      pickupNumber: 42,
      businessDate,
      status: i ? 'preparing' : 'ready',
      orderType: 'pickup',
      table: null,
      customer: { name: i ? '123' : 'Dara' },
      lines: [{ itemName: 'Tea', quantity: 1, totalMinor: 100, unitPriceMinor: 100, regularUnitPriceMinor: null, promotion: null }],
      totalMinor: 100,
      placedAt: now,
      paymentDueAt: now,
      payment: null,
    }))
    const { page } = await cashierAtCounter(1180, async (page) => {
      await page.route('**/api/c/nuk/counter/*/orders', route => route.fulfill({
        json: { orders, khrRate: null, timeZone: 'Asia/Phnom_Penh', khqr: null, pause: NOT_PAUSED, opening: ALWAYS_OPEN, branchLocked: false, serverTime: now, finishedToday: 2 },
      }))
    })
    const search = await openSearch(page, 'Search orders by number or name')
    await search.fill('042')
    for (const day of ['2026-12-17', '2026-12-18']) await page.getByRole('article', { name: `Order 042, business day ${day}` }).getByText(`Business day · ${day}`).waitFor()
    await search.fill('123')
    await expect.poll(() => page.getByRole('article').count()).toBe(1)
    await page.getByRole('button', { name: 'Open order 042, business day 2026-12-18' }).click()
    await panel(page).getByText(/Business day · 2026-12-18/).first().waitFor()
  })

  it.each([768, 1024, 1180, 1440])('from a tablet up the screen is filled at %ipx: the rows, the menu and the open order each scroll by themselves (D344)', async (width) => {
    const { page } = await cashierAtCounter(width, longQueue)
    const last = page.getByRole('article', { name: 'Order 911' })
    await last.waitFor()
    const still = () => page.evaluate(() => {
      const root = document.documentElement
      return root.scrollHeight <= window.innerHeight && root.scrollWidth <= window.innerWidth && window.scrollY === 0
    })
    expect(await still()).toBe(true)
    // Scrolling the long list leaves its tabs, the rail and the open order where they were.
    const fixed = [page.getByRole('tab', { name: /^Preparing/ }), page.getByRole('navigation', { name: 'Counter' }), panel(page).getByRole('button', { name: 'Mark ready' })]
    const places = () => Promise.all(fixed.map(async part => (await part.boundingBox())!.y))
    const before = await places()
    await last.scrollIntoViewIfNeeded()
    expect(await last.isVisible()).toBe(true)
    expect(await places()).toEqual(before)
    expect(await still()).toBe(true)
    // The menu in the same place, under the strip.
    await page.getByRole('navigation', { name: 'Counter' }).getByRole('link', { name: /^Counter/ }).click()
    const tile = page.getByRole('button', { name: /^(Add|Customize) / }).last()
    await tile.scrollIntoViewIfNeeded()
    await expect.poll(() => tile.isVisible()).toBe(true)
    await page.getByRole('region', { name: 'Waiting orders' }).getByRole('button', { name: /^Open order 900/ }).waitFor()
    expect(await still()).toBe(true)
  })

  it('on a phone the tabs stay in sight below the header while the list scrolls, with nothing wider than the screen (D269)', async () => {
    const { page } = await cashierAtCounter(320, longQueue)
    await page.getByRole('tab', { name: /^Preparing/ }).click()
    await page.getByRole('article', { name: 'Order 911' }).scrollIntoViewIfNeeded()
    const place = await page.evaluate(() => ({
      scrolled: window.scrollY,
      header: document.querySelector('header')!.getBoundingClientRect().bottom,
      tabs: document.querySelector('[role=tablist]')!.getBoundingClientRect().top,
      fits: document.documentElement.scrollWidth <= window.innerWidth,
    }))
    expect(place.scrolled).toBeGreaterThan(0)
    expect(place.tabs).toBeGreaterThanOrEqual(place.header - 1)
    expect(place.fits).toBe(true)
  })

  it('keeps the screen on, counts the orders to pay in the tab, and says when the queue last loaded while it can\'t refresh (D149); asks for a tap to turn sound on and warns louder after 2 minutes (D150)', async () => {
    allowBrowserProblems(/request failed: GET \/api\/c\/nuk\/counter\/[\w-]+\/orders \(net::ERR_FAILED\)/)
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page, problems } = await cashierAtCounter(1180, async (page) => {
      await page.clock.install()
      // Headless Chrome refuses wake locks: record what the page asks for instead.
      await page.addInitScript(() => {
        const requested: string[] = []
        Object.assign(window, { e2eWakeLocks: requested })
        Object.defineProperty(navigator, 'wakeLock', {
          configurable: true,
          value: {
            request: async (type: string) => {
              requested.push(type)
              return Object.assign(new EventTarget(), { type, released: false, release: async () => {} })
            },
          },
        })
        // A browser that holds sound back until a tap: record the tones the page plays.
        const tones: number[] = []
        class HeldAudio extends EventTarget {
          state = 'suspended'
          currentTime = 0
          destination = {}
          async resume() {
            this.state = 'running'
            this.dispatchEvent(new Event('statechange'))
          }

          async close() {}
          createOscillator() {
            const oscillator = { frequency: { value: 0 }, connect: (next: unknown) => next, start: () => void tones.push(oscillator.frequency.value), stop: () => {} }
            return oscillator
          }

          createGain() {
            return { gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: (next: unknown) => next }
          }
        }
        Object.assign(window, { AudioContext: HeldAudio, e2eTones: tones })
      })
    })
    await card(page, order).waitFor({ timeout: 8000 })
    await expect.poll(() => page.evaluate(() => (window as unknown as { e2eWakeLocks: string[] }).e2eWakeLocks)).toEqual(['screen'])
    await expect.poll(() => page.title()).toMatch(/^\(\d+\) Queue · /)
    // No pull-to-refresh or swipe-back on the counter's tablet.
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY)).toBe('none')

    // Sound is held back until a tap: the counter says so, and Turn on sound unlocks it.
    const soundOff = page.getByText('Sound is off until you tap the screen')
    await soundOff.waitFor({ timeout: 8000 })
    await page.getByRole('button', { name: 'Turn on sound' }).click()
    await soundOff.waitFor({ state: 'hidden', timeout: 8000 })

    // The connection to the queue drops: the cards stay, and the queue says since when.
    const queueUrl = `${origin}/api/c/nuk/counter/${seed.openBranchId}/orders`
    await page.route(queueUrl, route => route.abort())
    await page.clock.runFor('00:11')
    const alert = page.getByText('The queue may be out of date')
    await alert.waitFor({ timeout: 8000 })
    await page.getByText(/Last updated \d{1,2}:\d{2} [AP]M \(just now\)/).waitFor({ timeout: 2000 })
    await page.clock.runFor('03:00')
    await page.getByText(/Last updated \d{1,2}:\d{2} [AP]M \(3 min ago\)/).waitFor({ timeout: 8000 })
    expect(await card(page, order).count()).toBe(1)
    // Past 2 minutes: louder, in the tab, and a warning sound (three low notes, not the chime).
    await page.getByText('The queue isn\'t updating: check the connection').waitFor({ timeout: 8000 })
    await expect.poll(() => page.title()).toMatch(/^⚠ \(\d+\) Queue · /)
    await expect.poll(() => page.evaluate(() => (window as unknown as { e2eTones: number[] }).e2eTones.join(','))).toContain('440,330,440')

    // Back: the next refresh clears it.
    await page.unroute(queueUrl)
    await page.clock.runFor('00:11')
    await page.getByText('The queue isn\'t updating: check the connection').waitFor({ state: 'hidden', timeout: 8000 })
    expect(await alert.count()).toBe(0)
    await expect.poll(() => page.title()).toMatch(/^\(\d+\) Queue · /)
    expect(problems).toEqual([])
  })

  it('signs in, takes a cash payment with change, marks the order ready and completes it', async () => {
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page, problems } = await cashierAtCounter()
    await cardAt(page, order, 'To pay').waitFor()
    await expect.poll(() => card(page, order).textContent()).toContain('Banana Bread')

    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const sheet = panel(page)
    await sheet.getByText('1 × Banana Bread').waitFor()
    await sheet.getByText('Warm it up').waitFor()
    // One cent short still blocks confirmation.
    const received = sheet.getByRole('textbox', { name: 'Gives dollars' })
    await received.fill('2.24')
    await sheet.getByText('Still to pay', { exact: true }).waitFor()
    await sheet.getByText('$0.01', { exact: true }).waitFor()
    expect(await sheet.getByRole('button', { name: 'Confirm payment · $2.25' }).isDisabled()).toBe(true)
    // A quick amount: the change to give.
    await sheet.getByRole('button', { name: '$5.00' }).click()
    await sheet.getByText('Give back', { exact: true }).waitFor()
    await sheet.getByText('$2.75', { exact: true }).waitFor()
    // A typed amount keeps the cents when the field loses focus.
    await received.fill('5.10')
    await received.blur()
    await sheet.getByText('$2.85', { exact: true }).waitFor()
    await sheet.getByRole('button', { name: 'Confirm payment · $2.25' }).click()
    // What to give back stays on screen, with what the customer gave, until the cashier is done.
    await sheet.getByText('$5.10', { exact: true }).waitFor()
    await changeGiven(page, order)

    await cardAt(page, order, 'Preparing').waitFor()
    await page.getByRole('button', { name: `Mark ready: order ${number(order)}` }).click()
    await cardAt(page, order, 'Ready').waitFor()
    await page.getByRole('button', { name: `Complete: order ${number(order)}` }).click()
    await toast(page, `Order ${number(order)} completed`).waitFor()
    await expect.poll(() => card(page, order).count()).toBe(0)
    expect(problems).toEqual([])
  })

  it('keeps successful card and panel actions disabled through slow and failed queue refreshes', { timeout: 60_000 }, async () => {
    allowBrowserProblems(/request failed: GET \/api\/c\/nuk\/counter\/[\w-]+\/orders \(net::ERR_FAILED\)/)
    const order = await placeOrder(seed.customers.counterShopperA)
    const other = await placeOrder(seed.customers.counterShopperB)
    for (const item of [order, other]) await command(item, 'pay', { version: 1, method: 'cash_usd' })
    const { page } = await cashierAtCounter(1180, page => page.clock.install())
    const queueUrl = url(`/api/c/nuk/counter/${seed.openBranchId}/orders`)
    const ready = page.getByRole('button', { name: `Mark ready: order ${number(order)}` })
    const independent = page.getByRole('button', { name: `Mark ready: order ${number(other)}` })
    await ready.waitFor()
    // An unsuccessful POST must leave the original action available.
    await page.route(`${queueUrl}/${order.id}/ready`, route => route.fulfill({
      status: 409,
      json: { statusCode: 409, message: 'Order changed' },
    }), { times: 1 })
    await ready.click()
    await toast(page, `Couldn't mark order ${number(order)} ready`).waitFor()
    expect(await ready.isEnabled()).toBe(true)

    const release = Promise.withResolvers<undefined>()
    await page.route(queueUrl, async (route) => {
      await release.promise
      await route.abort()
    })
    try {
      const refreshing = page.waitForRequest(queueUrl)
      await ready.click()
      await refreshing
      expect(await ready.isDisabled()).toBe(true)
      expect(await independent.isEnabled()).toBe(true)
    }
    finally {
      release.resolve(undefined)
    }
    await page.getByText('The queue may be out of date').waitFor()
    expect(await ready.isDisabled()).toBe(true)
    await page.getByRole('button', { name: `Open order ${number(order)}` }).click()
    expect(await orderPanel(page, order).getByRole('button', { name: 'Mark ready' }).isDisabled()).toBe(true)

    await page.unroute(queueUrl)
    await page.clock.runFor('00:11')
    const complete = page.getByRole('button', { name: `Complete: order ${number(order)}` })
    await complete.waitFor()
    expect(await complete.isEnabled()).toBe(true)
    await page.getByRole('button', { name: `Open order ${number(order)}` }).click()
    const finish = Promise.withResolvers<undefined>()
    await page.route(queueUrl, async (route) => {
      await finish.promise
      await route.continue()
    })
    try {
      await panel(page).getByRole('button', { name: 'Complete' }).click()
      await toast(page, `Order ${number(order)} completed`).waitFor()
      await orderPanel(page, order).waitFor({ state: 'hidden' })
      expect(await complete.isDisabled()).toBe(true)
      expect(await independent.isEnabled()).toBe(true)
    }
    finally {
      finish.resolve(undefined)
    }
    await card(page, order).waitFor({ state: 'hidden' })
    await command(other, 'cancel', { version: 2, reason: 'item_unavailable', note: null, returnMethod: 'cash' })
  })

  it('cash in riel at the rate an admin set, rounded up to ៛100; then cancelling the paid order records the money returned', async () => {
    await sql(`insert into exchange_rates (id, tenant_id, currency, per_usd, effective_from, set_by) values (?, ${NUK}, 'KHR', 4100, ?, (select id from user where email = 'e2e-admin@example.com'))`, [crypto.randomUUID(), Date.now() - 60_000])
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter()
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const sheet = panel(page)
    await sheet.getByRole('textbox', { name: 'Gives riel' }).click()
    // $2.25 × 4,100 = ៛9,225 → ៛9,300.
    await sheet.getByText('៛9,300').first().waitFor()
    await sheet.getByRole('button', { name: '៛10,000' }).click()
    await sheet.getByText('Give back', { exact: true }).waitFor()
    await sheet.getByText('៛700', { exact: true }).waitFor()
    await sheet.getByRole('button', { name: 'Confirm payment · ៛9,300' }).click()
    await changeGiven(page, order)

    await cardAt(page, order, 'Preparing').getByRole('button', { name: `Open order ${number(order)}` }).click()
    await panel(page).getByText(/Paid .* by Sophea Keo · Cash riel ៛9,300/).waitFor()
    await panel(page).getByRole('button', { name: 'Cancel order' }).click()
    const dialog = page.getByRole('dialog', { name: `Cancel order ${number(order)}?` })
    await dialog.getByText('Money returned').waitFor()
    await dialog.getByText('An item isn\'t available').click()
    await dialog.getByRole('button', { name: 'Cancel and return ៛9,300' }).click()
    await toast(page, `Order ${number(order)} cancelled`).waitFor()
    await expect.poll(() => card(page, order).count()).toBe(0)
    await sql(`delete from exchange_rates where tenant_id = ${NUK}`)
  })

  it('cash in dollars with a riel rate: change without US coins, and riel on top of dollars (D338)', async () => {
    await sql(`insert into exchange_rates (id, tenant_id, currency, per_usd, effective_from, set_by) values (?, ${NUK}, 'KHR', 4100, ?, (select id from user where email = 'e2e-admin@example.com'))`, [crypto.randomUUID(), Date.now() - 3 * 86_400_000])
    onTestFinished(() => sql(`delete from exchange_rates where tenant_id = ${NUK}`))
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter()
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const sheet = panel(page)
    const confirm = sheet.getByRole('button', { name: 'Confirm payment · $2.25' })
    const change = sheet.getByTestId('change')
    // Set three days ago: its date is said.
    await sheet.getByText(/rate set [^·]*\d{1,2}[^·]*\d{1,2}:\d{2}\s?[AP]M by /).waitFor()

    // $2.75 back: $2 and $0.75 × 4,100 = ៛3,075 → ៛3,100.
    await sheet.getByRole('button', { name: '$5.00' }).click()
    await expect.poll(() => change.innerText()).toMatch(/^Give back · \$2\.75\s+\$2 \+ ៛3,100$/)

    const dollars = sheet.getByRole('textbox', { name: 'Gives dollars' })
    const riel = sheet.getByRole('textbox', { name: 'Gives riel' })
    // $1.25 is still due: ៛5,125 → ៛5,200.
    await dollars.fill('1.00')
    await riel.fill('5000')
    await riel.blur()
    await expect.poll(() => change.innerText()).toMatch(/^Still to pay\s+៛200$/)
    expect(await confirm.isDisabled()).toBe(true)
    await riel.fill('6000')
    await riel.blur()
    await expect.poll(() => change.innerText()).toMatch(/^Give back · \$0\.19\s+៛800$/)

    // Saved as before: the full total in dollars.
    const sent = page.waitForRequest(request => request.url().endsWith(`/orders/${order.id}/pay`))
    await confirm.click()
    expect((await sent).postDataJSON()).toEqual({ version: 1, method: 'cash_usd' })
    await changeGiven(page, order)
    await cardAt(page, order, 'Preparing').getByRole('button', { name: `Open order ${number(order)}` }).click()
    await panel(page).getByText(/Paid .* by Sophea Keo · Cash USD \$2\.25/).waitFor()
    await command(order, 'cancel', { version: 2, reason: 'item_unavailable', note: null, returnMethod: 'cash' })
  })

  it('KHQR at the counter (D130): a QR for this order in dollars or riel, with its number and minutes left; the payment names it', { timeout: 60_000 }, async () => {
    const admin = '(select id from user where email = \'e2e-admin@example.com\')'
    await sql(`insert into khqr_settings (tenant_id, enabled, account_id, merchant_name, merchant_city, currencies, version, updated_by, updated_at) values (${NUK}, 1, 'nukcafe@aclb', 'NUK Cafe', 'Phnom Penh', 'USD,KHR', 1, ${admin}, ?)`, [Date.now()])
    await sql(`insert into exchange_rates (id, tenant_id, currency, per_usd, effective_from, set_by) values (?, ${NUK}, 'KHR', 4100, ?, ${admin})`, [crypto.randomUUID(), Date.now() - 60_000])
    try {
      const order = await placeOrder(seed.customers.counterShopperA)
      const other = await placeOrder(seed.customers.counterShopperB)
      const { page, problems } = await cashierAtCounter()
      await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
      const sheet = panel(page)
      await sheet.getByRole('tab', { name: 'KHQR' }).click()
      await sheet.getByRole('img', { name: `KHQR for order ${number(order)}, $2.25` }).waitFor()
      await sheet.getByText(`Order ${number(order)} · to NUK Cafe`).waitFor()
      expect(await sheet.getByText(/^Works for 1[45]:\d\d$/).count()).toBe(1)

      const qrPath = `**/api/c/nuk/counter/${seed.openBranchId}/orders/${order.id}/khqr`
      const qrRequest = (request: { url: () => string }) => new URL(request.url()).pathname.endsWith(`/${order.id}/khqr`)
      const paymentPath = `/${order.id}/pay`
      const payments: string[] = []
      page.on('request', (request) => {
        if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith(paymentPath)) payments.push(request.url())
      })
      const confirm = sheet.getByRole('button', { name: /^Confirm/ })
      const switchToRiel = () => sheet.getByRole('button', { name: 'Riel' }).click()
      async function expectBlocked() {
        expect(await sheet.getByRole('img', { name: /^KHQR for order/ }).count()).toBe(0)
        expect(await confirm.isDisabled()).toBe(true)
        await confirm.evaluate(element => (element as HTMLButtonElement).click())
        expect(payments).toHaveLength(0)
      }

      const fail = Promise.withResolvers<undefined>()
      await page.route(qrPath, async (route) => {
        await fail.promise
        await route.fulfill({ status: 409, json: { statusCode: 409, message: 'QR temporarily unavailable' } })
      }, { times: 1 })
      const failed = page.waitForResponse(response => qrRequest(response) && response.status() === 409)
      await switchToRiel()
      await expectBlocked()
      fail.resolve(undefined)
      await failed
      await sheet.getByText('QR temporarily unavailable').waitFor()
      await expectBlocked()

      // Leave while a real riel response is held, then reopen the order on its USD default.
      const late = Promise.withResolvers<undefined>()
      await page.route(qrPath, async (route) => {
        const response = await route.fetch()
        await late.promise
        await route.fulfill({ response })
      }, { times: 1 })
      const retrying = page.waitForRequest(qrRequest)
      await sheet.getByRole('button', { name: 'Try again' }).click()
      await retrying
      await expectBlocked()
      await page.getByRole('button', { name: `Take payment: order ${number(other)}` }).click()
      await orderPanel(page, other).waitFor()
      await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
      await sheet.getByRole('tab', { name: 'KHQR' }).click()
      const dollars = sheet.getByRole('img', { name: `KHQR for order ${number(order)}, $2.25` })
      await dollars.waitFor()
      const lateResponse = page.waitForResponse(qrRequest)
      late.resolve(undefined)
      await (await lateResponse).finished()
      expect(await dollars.isVisible()).toBe(true)

      const release = Promise.withResolvers<undefined>()
      await page.route(qrPath, async (route) => {
        const response = await route.fetch()
        await release.promise
        await route.fulfill({ response })
      }, { times: 1 })
      await switchToRiel()
      await expectBlocked()
      release.resolve(undefined)
      // $2.25 at ៛4,100 = ៛9,225, rounded up to ៛9,300.
      await sheet.getByRole('img', { name: `KHQR for order ${number(order)}, ៛9,300` }).waitFor()
      await sheet.getByRole('button', { name: 'Confirm KHQR payment · ៛9,300' }).click()
      await toast(page, `Order ${number(order)} paid`).waitFor()

      const client = e2eDatabase(seed.dbFile)
      try {
        const { rows } = await client.execute({ sql: 'select p.method, c.currency, c.amount from counter_payments p join khqr_charges c on c.id = p.khqr_charge_id where p.order_id = ?', args: [order.id] })
        expect(rows.map(row => [row.method, row.currency, row.amount])).toEqual([['khqr', 'KHR', 9300]])
      }
      finally {
        client.close()
      }
      await sql(`update exchange_rates set per_usd = 5000 where tenant_id = ${NUK}`)
      await cardAt(page, order, 'Preparing').getByRole('button', { name: `Open order ${number(order)}` }).click()
      await panel(page).getByText(/by Sophea Keo · KHQR ៛9,300/).waitFor()
      await panel(page).getByRole('button', { name: 'Cancel order' }).click()
      const cancellation = page.getByRole('dialog', { name: `Cancel order ${number(order)}?` })
      await cancellation.getByText(/Give back ៛9,300/).waitFor()
      await cancellation.getByText('An item isn\'t available').click()
      await cancellation.getByRole('button', { name: 'Cancel and return ៛9,300' }).click()
      await toast(page, `Order ${number(order)} cancelled`).waitFor()

      const customer = seed.customers.counterShopperA
      const cookie = await signInOverHttp(customer)
      const returned = await fetch(url(`/api/c/nuk/shop/orders/${order.id}`), { headers: { cookie } })
      expect(returned.status).toBe(200)
      expect(await returned.json()).toMatchObject({
        status: 'cancelled',
        totalMinor: 225,
        payment: { method: 'khqr', amountMinor: 225, khqrPaid: { currency: 'KHR', amount: 9300 }, returnMethod: 'khqr' },
      })
      expect(problems).toEqual([])
    }
    finally {
      await sql(`delete from khqr_settings where tenant_id = ${NUK}`)
      await sql(`delete from exchange_rates where tenant_id = ${NUK}`)
    }
  })

  it('KHQR checked with Bakong (D131): the payment is recorded as soon as Bakong confirms it; something else arriving is said and records nothing', async () => {
    const admin = '(select id from user where email = \'e2e-admin@example.com\')'
    await sql(`insert into khqr_settings (tenant_id, enabled, account_id, merchant_name, merchant_city, currencies, version, updated_by, updated_at) values (${NUK}, 1, 'nukcafe@aclb', 'NUK Cafe', 'Phnom Penh', 'USD', 1, ${admin}, ?)`, [Date.now()])
    const client = e2eDatabase(seed.dbFile)
    /** The QR the counter made for the order (its MD5 is what the server asks Bakong about). */
    async function chargeOf(order: Order) {
      let charge: { id: string, md5: string } | undefined
      await expect.poll(async () => {
        const { rows } = await client.execute({ sql: 'select id, md5 from khqr_charges where order_id = ?', args: [order.id] })
        charge = rows[0] as unknown as typeof charge
        return charge
      }).toBeTruthy()
      return charge!
    }
    try {
      const order = await placeOrder(seed.customers.counterShopperA)
      const odd = await placeOrder(seed.customers.counterShopperB)
      const { page, problems } = await cashierAtCounter()

      await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
      const sheet = panel(page)
      await sheet.getByRole('tab', { name: 'KHQR' }).click()
      await sheet.getByRole('img', { name: `KHQR for order ${number(order)}, $2.25` }).waitFor()
      await sheet.getByText('Waiting for the payment: it\'s recorded as soon as Bakong confirms it.').waitFor()
      // Above the QR, so a tablet's panel shows it without scrolling (820 px tall here).
      const status = await sheet.getByText('Waiting for the payment: it\'s recorded as soon as Bakong confirms it.').boundingBox()
      expect(status!.y + status!.height).toBeLessThan(820)
      const charge = await chargeOf(order)
      await bakongPaid(charge.md5, 2.25)
      // Nobody presses Confirm: the next check (every 5 s) records it and closes the panel.
      await toast(page, `Order ${number(order)} paid`).waitFor({ timeout: 15_000 })
      await expect.poll(() => orderPanel(page, order).count()).toBe(0)
      const { rows } = await client.execute({ sql: 'select method, khqr_charge_id, reference from counter_payments where order_id = ?', args: [order.id] })
      expect(rows.map(row => [row.method, row.khqr_charge_id, row.reference])).toEqual([['khqr', charge.id, `FT${charge.md5.slice(0, 10)}`]])

      await page.getByRole('button', { name: `Take payment: order ${number(odd)}` }).click()
      await sheet.getByRole('tab', { name: 'KHQR' }).click()
      await sheet.getByRole('img', { name: `KHQR for order ${number(odd)}, $2.25` }).waitFor()
      const oddCharge = await chargeOf(odd)
      await bakongPaid(oddCharge.md5, 2)
      await sheet.getByText('A payment arrived on this QR that doesn\'t match it').waitFor({ timeout: 15_000 })
      await sheet.getByText(/Bakong says \$2\.00 to nukcafe@aclb\. Nothing was recorded/).waitFor()
      expect((await client.execute({ sql: 'select count(*) as n from counter_payments where order_id = ?', args: [odd.id] })).rows[0]!.n).toBe(0)
      expect(problems).toEqual([])
    }
    finally {
      client.close()
      await sql(`delete from khqr_settings where tenant_id = ${NUK}`)
    }
  })

  it.each([
    ['refund_needed', 'same'],
    ['refund_recorded', 'same'],
    ['refund_needed', 'switch'],
    ['refund_recorded', 'switch'],
    ['refund_needed', 'leave'],
  ])('handles a delayed KHQR response (%s, %s) without directing a payout', async (status, action) => {
    const admin = '(select id from user where email = \'e2e-admin@example.com\')'
    const order = await placeOrder(seed.customers.counterShopperA)
    const next = action === 'leave' ? await placeOrder(seed.customers.counterShopperB) : null
    const rateId = crypto.randomUUID()
    let paidVersion: number | undefined
    try {
      await sql(`insert into khqr_settings (tenant_id, enabled, account_id, merchant_name, merchant_city, currencies, version, updated_by, updated_at) values (${NUK}, 1, 'nukcafe@aclb', 'NUK Cafe', 'Phnom Penh', 'USD,KHR', 1, ${admin}, ?)`, [Date.now()])
      await sql(`insert into exchange_rates (id, tenant_id, currency, per_usd, effective_from, set_by) values (?, ${NUK}, 'KHR', 4100, ?, ${admin})`, [rateId, Date.now() - 60_000])
      const { page } = await cashierAtCounter()
      const queueUrl = url(`/api/c/nuk/counter/${seed.openBranchId}/orders`)
      const unpaid = await page.request.get(queueUrl)
      await page.route(queueUrl, route => route.fulfill({ response: unpaid }))
      const checkUrl = `${queueUrl}/${order.id}/khqr/*/check`
      const reply = Promise.withResolvers<CounterOrder>()
      await page.route(checkUrl, async route => route.fulfill({
        json: { status, order: await reply.promise, received: { currency: 'USD', amount: 2.25, toAccountId: 'nukcafe@aclb' } },
      }), { times: 1 })
      await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
      const pending = page.waitForRequest(checkUrl)
      await panel(page).getByRole('tab', { name: 'KHQR' }).click()
      const request = await pending
      const sheet = panel(page)
      const riel = sheet.getByRole('img', { name: `KHQR for order ${number(order)}, ៛9,300` })
      if (action === 'switch') {
        await sheet.getByRole('button', { name: 'Riel' }).click()
        await riel.waitFor()
      }
      if (next) {
        await page.getByRole('button', { name: `Take payment: order ${number(next)}` }).click()
        await orderPanel(page, next).waitFor()
      }
      await command(order, 'pay', { version: 1, method: 'cash_usd' })
      const response = await page.request.get(queueUrl)
      const queue = await response.json() as CounterQueue
      const paid = queue.orders.find(current => current.id === order.id)
      expect(paid?.status).toBe('preparing')
      paidVersion = paid?.version
      reply.resolve(paid!)
      if (next) {
        const result = await request.response()
        await result?.finished()
        await sheet.getByRole('tab', { name: 'KHQR' }).click()
        await sheet.getByRole('img', { name: `KHQR for order ${number(next)}, $2.25` }).waitFor()
        expect(await toast(page, /a KHQR payment arrived/).count()).toBe(0)
        return
      }
      await page.getByText(status === 'refund_recorded'
        ? /Return already recorded\. Do not pay again/
        : /Ask the owner to check Payments before returning any money/).first().waitFor()
      if (action === 'switch') {
        expect(await riel.isVisible()).toBe(true)
        expect(await sheet.getByRole('button', { name: 'Confirm KHQR payment · ៛9,300' }).count()).toBe(1)
        await page.getByText(/Bakong says \$2\.25 to nukcafe@aclb/).first().waitFor()
      }
      expect(await page.getByText(/Give it back to the customer/).count()).toBe(0)
    }
    finally {
      await sql(`delete from exchange_rates where tenant_id = ${NUK} and id = ?`, [rateId])
      await sql(`delete from khqr_settings where tenant_id = ${NUK}`)
      // Keep the shared queue clear for later tests, including the manager's accessibility checks.
      if (paidVersion !== undefined) await command(order, 'cancel', { version: paidVersion, reason: 'item_unavailable', note: null, returnMethod: 'cash' })
      if (next) await command(next, 'cancel', { version: 1, reason: 'customer_changed_mind', note: null, returnMethod: null })
    }
  })

  it('pauses counter polling until the Bakong retry time and resumes automatically', async () => {
    const admin = '(select id from user where email = \'e2e-admin@example.com\')'
    const order = await placeOrder(seed.customers.counterShopperA)
    try {
      await sql(`insert into khqr_settings (tenant_id, enabled, account_id, merchant_name, merchant_city, currencies, version, updated_by, updated_at) values (${NUK}, 1, 'nukcafe@aclb', 'NUK Cafe', 'Phnom Penh', 'USD', 1, ${admin}, ?)`, [Date.now()])
      let retryAt = 0
      const checks: number[] = []
      const { page } = await cashierAtCounter(1180, async (page) => {
        await page.route(`**/api/c/nuk/counter/*/orders/${order.id}/khqr/*/check`, (route) => {
          const now = Date.now()
          checks.push(now)
          if (checks.length > 1) return route.fulfill({ json: { status: 'waiting' } })
          // Cover one full five-second polling interval and resume on the following one.
          retryAt = now + 8_000
          return route.fulfill({ json: { status: 'unavailable', problem: 'rate_limited', retryAt: new Date(retryAt).toISOString() } })
        })
      })

      await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
      const sheet = panel(page)
      await sheet.getByRole('tab', { name: 'KHQR' }).click()
      await sheet.getByText(/Bakong is limiting requests/).waitFor()
      expect(await sheet.getByRole('button', { name: 'Try again' }).count()).toBe(0)

      await sheet.getByText(/Waiting for the payment/).waitFor({ timeout: 15_000 })
      expect(checks).toHaveLength(2)
      expect(checks[1]).toBeGreaterThanOrEqual(retryAt)
    }
    finally {
      await sql(`delete from khqr_settings where tenant_id = ${NUK}`)
      await command(order, 'cancel', { version: 1, reason: 'customer_changed_mind', note: null, returnMethod: null })
    }
  })

  it('a payment someone else recorded first: says so, and Reload shows the order as it is', async () => {
    const order = await placeOrder(seed.customers.counterShopperB)
    const { page } = await cashierAtCounter()
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    await panel(page).getByRole('button', { name: 'Confirm payment · $2.25' }).waitFor()

    // Another cashier takes it at the same moment.
    const cookie = await signInOverHttp(seed.customers.cashier)
    const paid = await fetch(url(`/api/c/nuk/counter/${seed.openBranchId}/orders/${order.id}/pay`), {
      method: 'POST',
      headers: { 'content-type': 'application/json', origin, cookie, 'idempotency-key': crypto.randomUUID() },
      body: JSON.stringify({ version: 1, method: 'khqr' }),
    })
    expect(((await paid.json()) as CounterOrder).status).toBe('preparing')

    await panel(page).getByRole('button', { name: 'Confirm payment · $2.25' }).click()
    await panel(page).getByText(`Order ${number(order)} changed meanwhile: it's paid and being prepared now.`).waitFor()
    await panel(page).getByRole('button', { name: 'Reload' }).click()
    await panel(page).getByRole('button', { name: 'Mark ready' }).waitFor()
    await panel(page).getByText(/by Sophea Keo · KHQR \$2\.25/).waitFor()
  })

  it('paid by someone else while the panel is open: the refresh says so, and Mark ready waits for OK (release check 10.5)', { timeout: 60_000 }, async () => {
    const order = await placeOrder(seed.customers.counterShopperB)
    const { page } = await cashierAtCounter()
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    await panel(page).getByRole('button', { name: 'Confirm payment · $2.25' }).waitFor()

    // Another cashier takes it; this panel learns it from the queue's next refresh (every 10 s).
    await command(order, 'pay', { version: 1, method: 'cash_usd' })
    await panel(page).getByText('Paid meanwhile by Sophea Keo: it\'s being prepared.').waitFor({ timeout: 20_000 })
    // The button under the cashier's finger isn't silently swapped for Mark ready.
    expect(await panel(page).getByRole('button', { name: /^Confirm payment/ }).count()).toBe(0)
    expect(await panel(page).getByRole('button', { name: 'Mark ready' }).count()).toBe(0)

    await panel(page).getByRole('button', { name: 'OK', exact: true }).click()
    await panel(page).getByRole('button', { name: 'Mark ready' }).waitFor()
    await panel(page).getByText(/by Sophea Keo · Cash USD \$2\.25/).waitFor()
  })

  it('a reload that leaves the order unpaid still warns about a later payment', { timeout: 60_000 }, async () => {
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter(1180, page => page.clock.install())
    const queueUrl = url(`/api/c/nuk/counter/${seed.openBranchId}/orders`)
    const message = 'The riel rate changed. Check the new amount and confirm again.'
    // Keep the real queue and order. Simulate a payment refusal that leaves the status unchanged.
    await page.route(`${queueUrl}/${order.id}/pay`, route => route.fulfill({
      status: 409,
      json: { statusCode: 409, message, data: { code: 'EXCHANGE_RATE_CHANGED', message } },
    }), { times: 1 })

    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const sheet = panel(page)
    await sheet.getByRole('button', { name: 'Confirm payment · $2.25' }).click()
    await sheet.getByText(message).waitFor()

    const refreshed = page.waitForResponse(queueUrl)
    await sheet.getByRole('button', { name: 'Reload', exact: true }).click()
    const response = await refreshed
    const queue = await response.json() as CounterQueue
    expect(queue.orders.find(current => current.id === order.id)?.status).toBe('awaiting_payment')

    await command(order, 'pay', { version: 1, method: 'cash_usd' })
    await page.clock.runFor('00:11')
    await sheet.getByText('Paid meanwhile by Sophea Keo: it\'s being prepared.').waitFor()
    expect(await sheet.getByRole('button', { name: 'Mark ready' }).count()).toBe(0)
    await sheet.getByRole('button', { name: 'OK', exact: true }).click()
    await sheet.getByRole('button', { name: 'Mark ready' }).waitFor()
  })

  it('offers a same-key payment retry only until the queue shows the order as paid', { timeout: 60_000 }, async () => {
    allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/pay \(net::ERR_FAILED\)/)
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter(1180, page => page.clock.install())
    const queueUrl = url(`/api/c/nuk/counter/${seed.openBranchId}/orders`)
    const payUrl = `${queueUrl}/${order.id}/pay`
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const sheet = panel(page)
    const confirm = sheet.getByRole('button', { name: 'Confirm payment · $2.25' })
    const retry = sheet.getByRole('button', { name: 'Try again', exact: true })

    // Keep the queue on the last unpaid snapshot until the cashier has seen the lost response.
    const unpaidQueue = await page.request.get(queueUrl)
    expect(unpaidQueue.ok()).toBe(true)
    await page.route(queueUrl, route => route.fulfill({ response: unpaidQueue }))
    const paymentKeys: (string | undefined)[] = []
    await page.route(payUrl, async (route) => {
      paymentKeys.push(route.request().headers()['idempotency-key'])
      if (paymentKeys.length === 2) {
        const paid = await route.fetch()
        expect(paid.status()).toBe(200)
      }
      // The first request never reaches the server. The second commits and loses its response.
      await route.abort()
    })

    await confirm.click()
    await retry.click()
    await retry.waitFor()
    expect(paymentKeys[0]).toBeTruthy()
    expect(paymentKeys).toEqual([paymentKeys[0], paymentKeys[0]])

    await page.unroute(queueUrl)
    await page.clock.runFor('00:11')
    await sheet.getByText('Paid meanwhile by Sophea Keo: it\'s being prepared.').waitFor()
    expect(await retry.count()).toBe(0)
    expect(await sheet.getByRole('button', { name: 'Mark ready' }).count()).toBe(0)
    await sheet.getByRole('button', { name: 'OK', exact: true }).click()
    await sheet.getByRole('button', { name: 'Mark ready' }).waitFor()
  })

  it('shows the cash return when a lost payment reply is retried after cancellation', { timeout: 60_000 }, async () => {
    allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/pay \(net::ERR_FAILED\)/)
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter()
    const queueUrl = url(`/api/c/nuk/counter/${seed.openBranchId}/orders`)
    const payUrl = `${queueUrl}/${order.id}/pay`
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const sheet = panel(page)
    const unpaid = await page.request.get(queueUrl)
    await page.route(queueUrl, route => route.fulfill({ response: unpaid }))
    await page.route(payUrl, async (route) => {
      const paid = await route.fetch()
      expect(paid.status()).toBe(200)
      await route.abort()
    }, { times: 1 })
    await sheet.getByRole('button', { name: 'Confirm payment · $2.25' }).click()
    const retry = sheet.getByRole('button', { name: 'Try again', exact: true })
    await retry.waitFor()
    await command(order, 'cancel', { version: 2, reason: 'item_unavailable', note: null, returnMethod: 'cash' })
    await retry.click()
    await toast(page, `Order ${number(order)} cancelled`).waitFor()
    await page.getByText('Payment already returned in cash. Do not return it again.').first().waitFor()
    expect(await page.getByText('It\'s now being prepared.', { exact: true }).count()).toBe(0)
  })

  it('keeps manual confirmation after QR expiry but stops it at order pay-by on a stale queue', async () => {
    const admin = '(select id from user where email = \'e2e-admin@example.com\')'
    const order = await placeOrder(seed.customers.counterShopperA)
    const release = Promise.withResolvers<undefined>()
    try {
      await sql(`insert into khqr_settings (tenant_id, enabled, account_id, merchant_name, merchant_city, currencies, version, updated_by, updated_at) values (${NUK}, 1, 'nukcafe@aclb', 'NUK Cafe', 'Phnom Penh', 'USD', 1, ${admin}, ?)`, [Date.now()])
      const { page } = await cashierAtCounter(1180, page => page.clock.install())
      const sheet = panel(page)
      await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
      await sheet.getByRole('tab', { name: 'KHQR' }).click()
      const confirm = sheet.getByRole('button', { name: 'Confirm KHQR payment · $2.25' })
      await confirm.waitFor()
      await page.route(`**/api/c/nuk/counter/${seed.openBranchId}/orders`, async (route) => {
        await release.promise
        await route.continue()
      })
      await page.clock.fastForward(16 * 60_000)
      const renew = sheet.getByRole('button', { name: 'New QR' })
      await renew.waitFor()
      expect(await confirm.isEnabled()).toBe(true)
      await page.clock.fastForward(15 * 60_000)
      await sheet.getByText('The 30 minutes to pay are over').waitFor()
      expect(await confirm.isDisabled()).toBe(true)
      expect(await renew.count()).toBe(0)
      expect(await sheet.getByRole('textbox').isDisabled()).toBe(true)
    }
    finally {
      release.resolve(undefined)
      await sql(`delete from khqr_settings where tenant_id = ${NUK}`)
      await command(order, 'cancel', { version: 1, reason: 'customer_changed_mind' })
    }
  })

  it('only replays the original printed KHQR payment after pay-by when its reply was lost', async () => {
    allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/pay \(net::ERR_FAILED\)/)
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter(1180, page => page.clock.install())
    const sheet = panel(page)
    const queueUrl = url(`/api/c/nuk/counter/${seed.openBranchId}/orders`)
    const unpaid = await page.request.get(queueUrl)
    await page.route(queueUrl, route => route.fulfill({ response: unpaid }))
    const sent: { key: string | undefined, body: string | null }[] = []
    await page.route(`${queueUrl}/${order.id}/pay`, async (route) => {
      const request = route.request()
      sent.push({ key: request.headers()['idempotency-key'], body: request.postData() })
      if (sent.length > 1) return route.continue()
      const paid = await route.fetch()
      expect(paid.status()).toBe(200)
      await route.abort()
    })
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    await sheet.getByRole('tab', { name: 'KHQR' }).click()
    await sheet.getByRole('textbox').fill('original')
    const confirm = sheet.getByRole('button', { name: 'Confirm payment · $2.25' })
    await confirm.click()
    await sheet.getByRole('button', { name: 'Try again' }).waitFor()
    await sheet.getByRole('textbox').fill('edited')
    // The late queue snapshot carries its original serverTime. It must not reopen pay-by.
    const stale = page.waitForResponse(queueUrl)
    await page.clock.fastForward(31 * 60_000)
    await (await stale).finished()
    const retry = sheet.getByRole('button', { name: 'Check payment', exact: true })
    await retry.waitFor()
    expect(await confirm.isDisabled()).toBe(true)
    expect(sent).toHaveLength(1)
    await page.unroute(queueUrl)
    await retry.click()
    await toast(page, `Order ${number(order)} paid`).waitFor()
    expect(sent[0]?.key).toBeTruthy()
    expect(sent).toEqual([sent[0], sent[0]])
    await command(order, 'cancel', { version: 2, reason: 'item_unavailable', note: null, returnMethod: 'cash' })
  })

  it.each(['cash_usd', 'cash_khr'])('checks the original %s payment after pay-by despite a lost reply and a method change', async (method) => {
    allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/pay \(net::ERR_FAILED\)/)
    const rateId = crypto.randomUUID()
    const committed = method === 'cash_khr'
    if (committed) {
      await sql(`insert into exchange_rates (id, tenant_id, currency, per_usd, effective_from, set_by) values (?, ${NUK}, 'KHR', 4100, ?, (select id from user where email = 'e2e-admin@example.com'))`, [rateId, Date.now() - 60_000])
    }
    try {
      const order = await placeOrder(seed.customers.counterShopperA)
      const { page } = await cashierAtCounter(1180, page => page.clock.install())
      const sheet = panel(page)
      const queueUrl = url(`/api/c/nuk/counter/${seed.openBranchId}/orders`)
      const unpaid = await page.request.get(queueUrl)
      await page.route(queueUrl, route => route.fulfill({ response: unpaid }))
      const payUrl = `${queueUrl}/${order.id}/pay`
      const sent: { key: string | undefined, body: string | null }[] = []
      await page.route(payUrl, async (route) => {
        const request = route.request()
        sent.push({ key: request.headers()['idempotency-key'], body: request.postData() })
        if (sent.length > 1) return route.continue()
        if (committed) expect((await route.fetch()).status()).toBe(200)
        await route.abort()
      })
      await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
      if (committed) {
        await sheet.getByRole('textbox', { name: 'Gives riel' }).click()
        await sheet.getByRole('button', { name: 'Exact', exact: true }).click()
      }
      await sheet.getByRole('button', { name: committed ? 'Confirm payment · ៛9,300' : 'Confirm payment · $2.25' }).click()
      await sheet.getByRole('button', { name: 'Try again' }).waitFor()
      if (committed) {
        await sheet.getByRole('textbox', { name: 'Gives dollars' }).click()
        await sheet.getByRole('button', { name: 'Exact', exact: true }).click()
        await sheet.getByRole('button', { name: 'Confirm payment · $2.25' }).waitFor()
      }
      else {
        await sheet.getByRole('tab', { name: 'KHQR' }).click()
      }
      // Advance the actual database deadline too, so a dropped request cannot become a new payment.
      await sql(`update orders set payment_due_at = ? where tenant_id = ${NUK} and id = ?`, [Date.now() - 1000, order.id])
      await page.clock.fastForward(31 * 60_000)
      await sheet.getByText(/Check the original cash payment/).waitFor()
      const check = sheet.getByRole('button', { name: 'Check payment', exact: true })
      expect(await sheet.getByRole('button', { name: /Confirm payment/ }).isDisabled()).toBe(true)
      expect(sent).toHaveLength(1)
      const reply = page.waitForResponse(payUrl)
      await check.click()
      expect((await reply).status()).toBe(committed ? 200 : 409)
      expect(sent[0]?.key).toBeTruthy()
      expect(sent).toEqual([sent[0], sent[0]])
      if (committed) {
        await toast(page, `Order ${number(order)} paid`).waitFor()
        await command(order, 'cancel', { version: 2, reason: 'item_unavailable', note: null, returnMethod: 'cash' })
      }
      else {
        await check.waitFor({ state: 'hidden' })
        expect(await sheet.getByRole('button', { name: /Confirm payment/ }).isDisabled()).toBe(true)
      }
    }
    finally {
      if (committed) await sql(`delete from exchange_rates where tenant_id = ${NUK} and id = ?`, [rateId])
    }
  })

  it('stops taking cash at pay-by while the queue still shows the unpaid order', async () => {
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter(1180, page => page.clock.install())
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const confirm = panel(page).getByRole('button', { name: 'Confirm payment · $2.25' })
    expect(await confirm.isEnabled()).toBe(true)

    const release = Promise.withResolvers<undefined>()
    await page.route(`**/api/c/nuk/counter/${seed.openBranchId}/orders`, async (route) => {
      await release.promise
      await route.continue()
    })
    try {
      const now = await page.evaluate(() => Date.now())
      await page.clock.fastForward(Date.parse(order.paymentDueAt) - now + 1_000)
      await panel(page).getByRole('alert').getByText('The 30 minutes to pay are over').waitFor()
      expect(await confirm.isDisabled()).toBe(true)
      expect(await panel(page).getByRole('textbox', { name: 'Gives dollars' }).isDisabled()).toBe(true)
    }
    finally {
      release.resolve(undefined)
    }
    await command(order, 'cancel', { version: 1, reason: 'customer_changed_mind' })
  })

  it('a delayed payment response leaves the next order panel open and usable', async () => {
    const first = await placeOrder(seed.customers.counterShopperA)
    const second = await placeOrder(seed.customers.counterShopperB)
    const { page } = await cashierAtCounter()
    const paid = Promise.withResolvers<number>()
    const release = Promise.withResolvers<undefined>()
    await page.route(`**/orders/${first.id}/pay`, async (route) => {
      const response = await route.fetch()
      paid.resolve(response.status())
      await release.promise
      await route.fulfill({ response })
    })
    try {
      await page.getByRole('button', { name: `Take payment: order ${number(first)}` }).click()
      await panel(page).getByRole('button', { name: 'Confirm payment · $2.25' }).click()
      expect(await paid.promise).toBe(200)
      await page.getByRole('button', { name: `Take payment: order ${number(second)}` }).click()
      const nextPanel = orderPanel(page, second)
      const confirm = nextPanel.getByRole('button', { name: 'Confirm payment · $2.25' })
      expect(await confirm.isEnabled()).toBe(true)
      release.resolve(undefined)
      await toast(page, `Order ${number(first)} paid`).waitFor()
      expect(await nextPanel.isVisible()).toBe(true)
      await confirm.click()
      await toast(page, `Order ${number(second)} paid`).waitFor()
    }
    finally {
      release.resolve(undefined)
    }
  })

  it.each([
    ['desktop', 1280],
    ['tablet', 820],
    ['phone', 390],
  ])('pays two orders in a row while the first "paid" message is still there, on a %s', { timeout: 60_000 }, async (_, width) => {
    const first = await placeOrder(seed.customers.counterShopperA)
    const second = await placeOrder(seed.customers.counterShopperB)
    const { page } = await cashierAtCounter(width)
    const message = page.locator('li', { has: toast(page, `Order ${number(first)} paid`) })

    await page.getByRole('button', { name: `Take payment: order ${number(first)}` }).click()
    await panel(page).getByRole('button', { name: 'Confirm payment · $2.25' }).click()
    await message.waitFor()
    await orderPanel(page, first).waitFor({ state: 'hidden' })
    await page.getByRole('button', { name: `Take payment: order ${number(second)}` }).click()
    const nextPanel = orderPanel(page, second)
    const confirm = nextPanel.getByRole('button', { name: 'Confirm payment · $2.25' })
    await confirm.waitFor()
    // The panel has slid in: its button is where it stays.
    await nextPanel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)))

    const [above, button] = [await message.boundingBox(), await confirm.boundingBox()]
    expect(above!.y + above!.height).toBeLessThanOrEqual(button!.y)
    await confirm.click({ timeout: 3000 })
    await toast(page, `Order ${number(second)} paid`).waitFor()
  })

  it('asks the cashier to review the payment when an unpaid cancellation is open', { timeout: 30_000 }, async () => {
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter()
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    await panel(page).getByRole('button', { name: 'Cancel order', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: `Cancel order ${number(order)}?` })
    await dialog.getByRole('button', { name: 'Cancel order', exact: true }).waitFor()

    await command(order, 'pay', { version: 1, method: 'cash_usd' }, seed.customers.manager)
    await dialog.getByText('This order was paid. Review the payment before cancelling.').waitFor({ timeout: 20_000 })
    expect(await dialog.getByRole('button', { name: /Cancel order|Cancel and return/ }).count()).toBe(0)
    await dialog.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: 'Close' }).click()
    await panel(page).getByRole('button', { name: 'OK', exact: true }).click()
    await panel(page).getByRole('button', { name: 'Cancel order', exact: true }).click()
    await dialog.getByRole('button', { name: 'Cancel and return $2.25' }).click()
    await toast(page, `Order ${number(order)} cancelled`).waitFor()
  })

  it('opens a missing Telegram order at pay-by and follows late KHQR recovery back to the queue', { timeout: 60_000 }, async () => {
    const admin = '(select id from user where email = \'e2e-admin@example.com\')'
    const order = await placeOrder(seed.customers.counterShopperA)
    const client = e2eDatabase(seed.dbFile)
    const cookie = await signInOverHttp(seed.customers.cashier)
    const headers = { 'content-type': 'application/json', origin, cookie }
    const queue = `/c/nuk/counter/${seed.openBranchId}`
    const qr = url(`/api${queue}/orders/${order.id}/khqr`)
    try {
      await sql(`insert into khqr_settings (tenant_id, enabled, account_id, merchant_name, merchant_city, currencies, version, updated_by, updated_at) values (${NUK}, 1, 'nukcafe@aclb', 'NUK Cafe', 'Phnom Penh', 'USD', 1, ${admin}, ?)`, [Date.now()])
      const { page } = await cashierAtCounter()
      const created = await fetch(qr, { method: 'POST', headers, body: JSON.stringify({ currency: 'USD' }) })
      expect(created.ok).toBe(true)
      const { rows } = await client.execute({ sql: 'select id, md5 from khqr_charges where order_id = ?', args: [order.id] })
      const charge = rows[0]!
      // The queue excludes this unpaid order immediately, before the expiry task runs.
      await sql(`update orders set payment_due_at = ? where tenant_id = ${NUK} and id = ?`, [Date.now() - 1000, order.id])
      await page.goto(url(`${queue}?order=${order.id}`), { waitUntil: 'hydration' })
      const aside = page.getByRole('complementary', { name: 'Order' })
      await aside.getByText('Awaiting payment', { exact: true }).waitFor()
      expect(await aside.getByText('Cancelled', { exact: true }).count()).toBe(0)
      expect(await aside.getByRole('link', { name: 'Back to queue' }).getAttribute('href')).toBe(queue)

      await bakongPaid(String(charge.md5), 2.25)
      const checked = await fetch(`${qr}/${charge.id}/check`, { method: 'POST', headers, body: '{}' })
      expect(await checked.json()).toMatchObject({ status: 'paid', order: { status: 'preparing' } })
      await aside.getByRole('button', { name: 'Refresh status' }).click()
      await aside.getByText('Preparing', { exact: true }).waitFor()
      await aside.getByRole('link', { name: 'Open in queue' }).click()
      await panel(page).getByRole('button', { name: 'Mark ready' }).waitFor()
      await expect.poll(() => new URL(page.url()).pathname).toBe(queue)
      await command(order, 'cancel', { version: 2, reason: 'item_unavailable', note: null, returnMethod: 'cash' })
    }
    finally {
      client.close()
      await sql(`delete from khqr_settings where tenant_id = ${NUK}`)
      await sql(`update orders set status = 'cancelled' where tenant_id = ${NUK} and id = ? and status = 'awaiting_payment'`, [order.id])
    }
  })

  it('`?order=` (Telegram\'s Open order, D113) opens that order, then leaves the URL', async () => {
    const order = await placeOrder(seed.customers.counterShopperA)
    try {
      const { page } = await cashierAtMenu()
      await page.goto(url(`/c/nuk/counter/${seed.openBranchId}?order=${order.id}`), { waitUntil: 'hydration' })
      await panel(page).getByText('1 × Banana Bread').waitFor()
      await expect.poll(() => new URL(page.url()).search).toBe('')
      // Once it has left the queue, the link opens it on Finished today (step 10.2).
      await command(order, 'cancel', { version: 1, reason: 'customer_changed_mind', note: null, returnMethod: null })
      await page.goto(url(`/c/nuk/counter/${seed.openBranchId}?order=${order.id}`), { waitUntil: 'hydration' })
      await page.waitForURL(u => u.pathname === `/c/nuk/counter/${seed.openBranchId}/finished`)
      await page.getByRole('heading', { name: `Order ${number(order)}` }).waitFor()
      await page.getByText('Cancelled by Sophea Keo: customer changed their mind').waitFor()
      await expect.poll(() => new URL(page.url()).search).toBe('')
    }
    finally {
      // Not left unpaid: the customer may have two at most.
      await sql('update orders set status = \'cancelled\' where id = ? and status = \'awaiting_payment\'', [order.id])
    }
  })

  describe('an answer lost or refused while the cashier looks at another order', { timeout: 60_000 }, () => {
    interface Sent { key: string | undefined, body: unknown }
    const openToPay = (page: Page, order: Order) => page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const cancelDialog = (page: Page, order: Order) => page.getByRole('dialog', { name: `Cancel order ${number(order)}?`, exact: true })
    async function openToCancel(page: Page, order: Order) {
      await cardAt(page, order, 'Preparing').getByRole('button', { name: `Open order ${number(order)}` }).click()
      await panel(page).getByRole('button', { name: 'Cancel order' }).click()
      await cancelDialog(page, order).waitFor()
    }
    /** Closes what lies over the page: the cancel dialog. The order beside the list stays. */
    async function closeAll(page: Page) {
      const dialogs = page.locator('[role="dialog"]')
      for (let open = await dialogs.count(); open > 0; open--) {
        await page.keyboard.press('Escape')
        await expect.poll(() => dialogs.count()).toBeLessThan(open)
      }
    }

    /** Holds the first `action` on `order` until `answer` is called with how it ends. Later ones reach the server. */
    async function holdFirst(page: Page, order: Order, action: 'pay' | 'cancel') {
      const sent: Sent[] = []
      const arrived = Promise.withResolvers<undefined>()
      const ending = Promise.withResolvers<'lost' | 'refused'>()
      onTestFinished(() => ending.resolve('lost'))
      await page.route(`**/orders/${order.id}/${action}`, async (route) => {
        sent.push({ key: route.request().headers()['idempotency-key'], body: route.request().postDataJSON() })
        if (sent.length > 1) return route.continue()
        arrived.resolve(undefined)
        if (await ending.promise === 'lost') return route.abort()
        const message = 'This order changed. Reload it and try again.'
        await route.fulfill({ status: 409, json: { statusCode: 409, message, data: { code: 'ORDER_CHANGED', message } } })
      })
      return { sent, arrived: arrived.promise, answer: ending.resolve }
    }

    it('a lost payment: a message names the order, and its panel offers the same payment again with the same key', async () => {
      allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/pay \(net::ERR_FAILED\)/)
      const first = await placeOrder(seed.customers.counterShopperA)
      const second = await placeOrder(seed.customers.counterShopperB)
      const { page } = await cashierAtCounter()
      const pay = await holdFirst(page, first, 'pay')
      await openToPay(page, first)
      await panel(page).getByRole('tab', { name: 'KHQR' }).click()
      await panel(page).getByRole('textbox').fill('REF-77')
      await panel(page).getByRole('button', { name: /^Confirm/ }).click()
      await pay.arrived
      await closeAll(page)
      await openToPay(page, second)
      await orderPanel(page, second).waitFor()

      pay.answer('lost')
      await toast(page, `Order ${number(first)}: payment not confirmed`).waitFor()
      // The order on screen has nothing to do with it.
      expect(await orderPanel(page, second).getByRole('button', { name: 'Try again' }).count()).toBe(0)
      await closeAll(page)

      // Back on the first order, twice: the alert and the payment as it was sent are still there.
      for (let visit = 0; visit < 2; visit++) {
        await openToPay(page, first)
        await panel(page).getByText('We couldn\'t confirm the payment.', { exact: false }).waitFor()
        await expect.poll(() => panel(page).getByRole('textbox').inputValue()).toBe('REF-77')
        if (visit === 0) await openToPay(page, second)
      }
      await panel(page).getByRole('button', { name: 'Try again', exact: true }).click()
      await toast(page, `Order ${number(first)} paid`).waitFor()
      await expect.poll(() => toast(page, `Order ${number(first)}: payment not confirmed`).count()).toBe(0)
      expect(pay.sent).toHaveLength(2)
      expect(pay.sent[0]!.key).toBeTruthy()
      expect(pay.sent[1]).toEqual(pay.sent[0])
    })

    it('Confirm payment pressed again on the reopened order is the same payment, not a second one', async () => {
      allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/pay \(net::ERR_FAILED\)/)
      const order = await placeOrder(seed.customers.counterShopperA)
      const other = await placeOrder(seed.customers.counterShopperB)
      const { page } = await cashierAtCounter()
      const pay = await holdFirst(page, order, 'pay')
      await openToPay(page, order)
      await panel(page).getByRole('button', { name: 'Confirm payment · $2.25' }).click()
      await pay.arrived
      await openToPay(page, other)
      pay.answer('lost')
      await toast(page, `Order ${number(order)}: payment not confirmed`).waitFor()
      await openToPay(page, order)
      await panel(page).getByRole('button', { name: 'Confirm payment · $2.25' }).click()
      await toast(page, `Order ${number(order)} paid`).waitFor()
      expect(pay.sent[1]).toEqual(pay.sent[0])
    })

    it('a refused payment: a message names the order, and its panel starts a new payment', async () => {
      allowBrowserProblems(/POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/pay → 409/)
      const first = await placeOrder(seed.customers.counterShopperA)
      const second = await placeOrder(seed.customers.counterShopperB)
      const { page } = await cashierAtCounter()
      const pay = await holdFirst(page, first, 'pay')
      await openToPay(page, first)
      await panel(page).getByRole('button', { name: 'Confirm payment · $2.25' }).click()
      await pay.arrived
      await closeAll(page)
      await openToPay(page, second)
      pay.answer('refused')
      await toast(page, `Order ${number(first)}: payment not recorded`).waitFor()
      await closeAll(page)

      await openToPay(page, first)
      const confirm = panel(page).getByRole('button', { name: 'Confirm payment · $2.25' })
      await confirm.waitFor()
      expect(await panel(page).getByRole('button', { name: 'Try again' }).count()).toBe(0)
      await confirm.click()
      await toast(page, `Order ${number(first)} paid`).waitFor()
      expect(pay.sent).toHaveLength(2)
      expect(pay.sent[1]!.key).not.toBe(pay.sent[0]!.key)
    })

    it('a lost cancellation: reopened, it says the first try may have worked and sends the same one again', async () => {
      allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/cancel \(net::ERR_FAILED\)/)
      const first = await placeOrder(seed.customers.counterShopperA)
      const second = await placeOrder(seed.customers.counterShopperB)
      await command(first, 'pay', { version: 1, method: 'cash_usd' })
      await command(second, 'pay', { version: 1, method: 'cash_usd' })
      const { page } = await cashierAtCounter()
      const cancel = await holdFirst(page, first, 'cancel')
      await openToCancel(page, first)
      await cancelDialog(page, first).getByRole('tab', { name: 'KHQR' }).click()
      await cancelDialog(page, first).getByRole('button', { name: 'Cancel and return $2.25' }).click()
      await cancel.arrived
      cancel.answer('lost')
      await cancelDialog(page, first).getByRole('button', { name: 'Try again', exact: true }).waitFor()
      await closeAll(page)

      // Another order's cancellation is its own.
      await openToCancel(page, second)
      await cancelDialog(page, second).getByRole('button', { name: 'Cancel and return $2.25' }).waitFor()
      expect(await cancelDialog(page, second).getByText('The first try may have worked.', { exact: false }).count()).toBe(0)
      await closeAll(page)

      await openToCancel(page, first)
      const dialog = cancelDialog(page, first)
      await dialog.getByText('The first try may have worked. Don\'t give the money back a second time.').waitFor()
      expect(await dialog.getByText('Give back', { exact: false }).count()).toBe(0)
      expect(await dialog.getByRole('button', { name: /^Cancel and return/ }).count()).toBe(0)
      // As it was sent, and it can't be changed.
      const khqr = dialog.getByRole('tab', { name: 'KHQR' })
      expect(await khqr.getAttribute('aria-selected')).toBe('true')
      expect(await dialog.getByRole('tab', { name: 'Cash' }).isDisabled()).toBe(true)
      await dialog.getByRole('button', { name: 'Try again', exact: true }).click()
      await toast(page, `Order ${number(first)} cancelled`).waitFor()
      expect(cancel.sent).toHaveLength(2)
      expect(cancel.sent[0]!.key).toBeTruthy()
      expect(cancel.sent[0]!.body).toMatchObject({ returnMethod: 'khqr' })
      expect(cancel.sent[1]).toEqual(cancel.sent[0])
    })

    it.each([
      ['lost', 'cancellation not confirmed', /request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/cancel \(net::ERR_FAILED\)/],
      ['refused', 'not cancelled', /POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/cancel → 409/],
    ] as const)('a cancellation %s after the cashier left the queue: a message names the order', async (ending, title, problem) => {
      allowBrowserProblems(problem)
      const order = await placeOrder(seed.customers.counterShopperB)
      await command(order, 'pay', { version: 1, method: 'cash_usd' })
      const { page } = await cashierAtCounter(1180, async (page) => {
        // Nuxt UI takes a removed message away 200 ms later, by its id. Here later still: pressing Cancel
        // must not take away the message its own answer brings.
        await page.addInitScript(() => {
          const original = window.setTimeout
          window.setTimeout = ((run: TimerHandler, delay?: number, ...args: unknown[]) => original(run, delay === 200 ? 1500 : delay, ...args)) as typeof window.setTimeout
        })
      })
      // Sold out first, to go back to it: the dialog can't be closed before its answer, but the page can be left.
      await openSoldOut(page)
      const queue = page.getByRole('link', { name: 'Orders', exact: true })
      await queue.click()
      await page.waitForURL(u => u.pathname === `/c/nuk/counter/${seed.openBranchId}/orders`)
      const cancel = await holdFirst(page, order, 'cancel')
      await openToCancel(page, order)
      await cancelDialog(page, order).getByRole('button', { name: 'Cancel and return $2.25' }).click()
      await cancel.arrived
      // A long press on Back: past the dialog, an entry of its own (D201).
      await page.evaluate(() => history.go(-2))
      await page.getByRole('heading', { name: 'Sold out', exact: true }).waitFor()
      cancel.answer(ending)
      await toast(page, `Order ${number(order)}: ${title}`).waitFor()
      await page.waitForTimeout(1600)
      expect(await toast(page, `Order ${number(order)}: ${title}`).count()).toBe(1)

      await queue.click()
      await openToCancel(page, order)
      // Lost: the same request. Refused: nothing was saved, so it starts again with its own key.
      await cancelDialog(page, order).getByRole('button', { name: ending === 'lost' ? 'Try again' : 'Cancel and return $2.25', exact: true }).click()
      await toast(page, `Order ${number(order)} cancelled`).waitFor()
      expect(cancel.sent).toHaveLength(2)
      expect(cancel.sent[1]!.key === cancel.sent[0]!.key).toBe(ending === 'lost')
    })
  })

  it.each(['reply lost after commit', 'request dropped before commit'])('retries the original paid cancellation after a %s', async (scenario) => {
    allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/cancel \(net::ERR_FAILED\)/)
    const order = await placeOrder(seed.customers.counterShopperB)
    await command(order, 'pay', { version: 1, method: 'cash_usd' })
    const { page, problems } = await cashierAtCounter(1180, page => page.clock.install())
    const cancellationUrl = url(`/api/c/nuk/counter/${seed.openBranchId}/orders/${order.id}/cancel`)
    const first = Promise.withResolvers<undefined>()
    const release = Promise.withResolvers<undefined>()
    const requests: { key: string | undefined, body: unknown }[] = []
    await page.route(cancellationUrl, async (route) => {
      requests.push({ key: route.request().headers()['idempotency-key'], body: route.request().postDataJSON() })
      if (requests.length > 1) return route.continue()
      if (scenario === 'reply lost after commit') {
        const response = await route.fetch()
        expect(response.status()).toBe(200)
      }
      first.resolve(undefined)
      await release.promise
      await route.abort()
    })

    const heading = `Cancel order ${number(order)}?`
    try {
      await cardAt(page, order, 'Preparing').getByRole('button', { name: `Open order ${number(order)}` }).click()
      await panel(page).getByRole('button', { name: 'Cancel order' }).click()
      const dialog = page.getByRole('dialog', { name: heading, exact: true })
      await dialog.getByRole('button', { name: 'Cancel and return $2.25' }).click()
      await first.promise
      expect(await dialog.getByRole('tab', { name: 'KHQR' }).isDisabled()).toBe(true)
      release.resolve(undefined)
      const retry = dialog.getByRole('button', { name: 'Try again', exact: true })
      await retry.waitFor()
      if (scenario === 'reply lost after commit') {
        await page.clock.runFor('00:11')
        await card(page, order).waitFor({ state: 'detached' })
      }
      expect(await dialog.getByRole('tab', { name: 'KHQR' }).isDisabled()).toBe(true)
      await retry.click()
      await toast(page, `Order ${number(order)} cancelled`).waitFor()
      await page.getByText('$2.25 returned in cash.', { exact: true }).waitFor()
      expect(requests).toHaveLength(2)
      expect(requests[0]?.key).toBeTruthy()
      expect(requests[0]?.body).toMatchObject({ version: 2, returnMethod: 'cash' })
      expect(requests[1]).toEqual(requests[0])

      const cookie = await signInOverHttp(seed.customers.counterShopperB)
      const response = await fetch(url(`/api/c/nuk/shop/orders/${order.id}`), { headers: { cookie } })
      expect(response.status).toBe(200)
      expect(await response.json()).toMatchObject({ status: 'cancelled', version: 3, payment: { returnMethod: 'cash' } })
      expect(problems).toEqual([])
    }
    finally {
      release.resolve(undefined)
    }
  })

  it('Finished today (step 10.2): a completed order is listed with its payment; its panel shows each step and who took it; the tabs and search filter', async () => {
    const order = await placeOrder(seed.customers.counterShopperB)
    await command(order, 'pay', { version: 1, method: 'khqr' })
    await command(order, 'ready', { version: 2 })
    await command(order, 'complete', { version: 3 })
    const { page, problems } = await cashierAtCounter()

    await page.getByRole('link', { name: /^Finished today \(\d+\)$/ }).click()
    await page.waitForURL(u => u.pathname === `/c/nuk/counter/${seed.openBranchId}/finished`)
    const row = page.getByRole('article', { name: `Order ${number(order)}`, exact: true })
    await row.getByText('KHQR', { exact: true }).waitFor()
    await row.getByText('Completed', { exact: true }).waitFor()

    await row.getByRole('button', { name: new RegExp(`^Order ${number(order)}, .*, Completed$`) }).click()
    const aside = page.getByRole('complementary', { name: 'Order' })
    await aside.getByRole('heading', { name: `Order ${number(order)}` }).waitFor()
    await aside.getByText(/KHQR \$2\.25 · by Sophea Keo$/).waitFor()
    await aside.getByText('Completed', { exact: true }).last().waitFor()
    await aside.getByRole('button', { name: 'Close' }).click()
    await aside.getByText('Choose an order to see it here.').waitFor()

    await page.getByRole('tab', { name: /^Cancelled/ }).click()
    await expect.poll(() => row.count()).toBe(0)
    await page.getByRole('tab', { name: /^All/ }).click()
    await row.waitFor()
    await (await openSearch(page, 'Search number or name')).fill('no such customer')
    await page.getByText('No matching orders').waitFor()
    expect(problems).toEqual([])
  })

  it('searches older finished pages by numeric guest name', async () => {
    const { page } = await cashierAtCounter(1180)
    const branchPath = `/c/nuk/counter/${seed.openBranchId}`
    const now = new Date().toISOString()
    await page.route('**/orders/finished*', (route) => {
      const older = new URL(route.request().url()).searchParams.get('cursor') === '1000:new'
      const order = {
        id: older ? 'old' : 'new',
        pickupNumber: older ? 7 : 8,
        customer: { name: older ? '123' : 'Sokha' },
        status: 'completed',
        orderType: 'pickup',
        completedAt: now,
        lines: [{ itemName: 'Tea', quantity: 1 }],
        payment: null,
        totalMinor: 100,
      }
      return route.fulfill({ json: { businessDate: '2026-12-18', orders: [order], nextCursor: older ? null : '1000:new' } })
    })
    await page.goto(url(`${branchPath}/finished`), { waitUntil: 'hydration' })
    await page.getByRole('article', { name: 'Order 008', exact: true }).waitFor()
    await (await openSearch(page, 'Search number or name')).fill('123')
    await expect.poll(() => page.getByRole('article', { name: 'Order 008', exact: true }).count()).toBe(0)
    await page.getByRole('article', { name: 'Order 007', exact: true }).waitFor()
  })

  it('refreshes Finished today for another cashier and keeps the list during a connection failure', async () => {
    allowBrowserProblems(/request failed: GET \/api\/c\/nuk\/counter\/[\w-]+\/orders\/finished \(net::ERR_FAILED\)/)
    const order = await placeOrder(seed.customers.counterShopperB)
    await command(order, 'pay', { version: 1, method: 'cash_usd' })
    await command(order, 'ready', { version: 2 })
    const { page, problems } = await cashierAtCounter(1180, page => page.clock.install())
    const branchPath = `/c/nuk/counter/${seed.openBranchId}`
    const finishedUrl = url(`/api${branchPath}/orders/finished`)
    await page.goto(url(`${branchPath}/finished`), { waitUntil: 'hydration' })
    const search = await openSearch(page, 'Search number or name')
    await search.fill(number(order))
    const completed = page.getByRole('tab', { name: /^Completed/ })
    await completed.click()
    await page.getByText(/^(No matching orders|No finished orders yet today)$/).waitFor()

    const orderButton = page.getByRole('article', { name: `Order ${number(order)}`, exact: true })
    await command(order, 'complete', { version: 3 }, seed.customers.manager)
    await page.clock.runFor('00:31')
    await orderButton.waitFor({ timeout: 8_000 })
    expect(await search.inputValue()).toBe(number(order))
    expect(await completed.getAttribute('aria-selected')).toBe('true')

    await page.route(finishedUrl, route => route.abort(), { times: 1 })
    await page.clock.runFor('00:31')
    const warning = page.getByRole('status').filter({ hasText: 'Finished orders may be out of date' })
    await warning.waitFor({ timeout: 8_000 })
    expect(await orderButton.isVisible()).toBe(true)
    await warning.getByRole('button', { name: 'Retry' }).click()
    await warning.waitFor({ state: 'hidden', timeout: 8_000 })
    expect(await orderButton.isVisible()).toBe(true)
    expect(problems).toEqual([])
  })

  it('Finished today on a phone: rows, and the order in a sheet', async () => {
    const order = await placeOrder(seed.customers.counterShopperA)
    await command(order, 'pay', { version: 1, method: 'cash_usd' })
    await command(order, 'ready', { version: 2 })
    await command(order, 'complete', { version: 3 })
    const { page } = await cashierAtCounter(390)
    await page.goto(url(`/c/nuk/counter/${seed.openBranchId}/finished`), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: `Order ${number(order)}, ${seed.customers.counterShopperA.name}, Completed` }).click()
    const sheet = page.getByRole('dialog', { name: 'Order' })
    await sheet.getByRole('heading', { name: `Order ${number(order)}` }).waitFor()
    await sheet.getByText(/Cash USD \$2\.25 · by Sophea Keo$/).waitFor()
  })

  it('a search hides the cards at once: filtering is not an order leaving (D263)', async () => {
    const order = await placeOrder(seed.customers.counterShopperB)
    try {
      const { page } = await cashierAtCounter()
      await card(page, order).waitFor()
      // Typed in the page, read on the next task: an animated leave would keep the cards 200 ms.
      const search = await openSearch(page, 'Search orders by number or name')
      const left = await search.evaluate(async (input: HTMLInputElement) => {
        input.value = 'no such customer'
        input.dispatchEvent(new Event('input', { bubbles: true }))
        await new Promise(resolve => setTimeout(resolve))
        return document.querySelectorAll('article[aria-label^="Order "]').length
      })
      expect(left).toBe(0)
    }
    finally {
      // An open order blocks the shopper's next one (the phone test below orders as them too).
      await command(order, 'cancel', { version: 1, reason: 'customer_changed_mind', note: null, returnMethod: null })
    }
  })

  it('on a phone: one list at a time, as tabs with counts', async () => {
    const order = await placeOrder(seed.customers.counterShopperB)
    const { page } = await cashierAtCounter(390)
    await page.getByRole('tab', { name: /^To pay/ }).waitFor()
    await card(page, order).waitFor()
    // All of them first; a tab shows its own.
    await page.getByRole('tab', { name: /^Preparing/ }).click()
    await expect.poll(() => card(page, order).count()).toBe(0)
    await page.getByRole('tab', { name: /^To pay/ }).click()
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const sheet = panel(page)
    await sheet.getByRole('button', { name: 'Confirm payment · $2.25' }).waitFor()
    // Full screen on phones, once its opening animation has settled.
    await expect.poll(async () => Math.round((await sheet.boundingBox())!.width)).toBe(390)
  })

  it('refuses an account that works at no branch, on the sign-in page', async () => {
    const page = await createPage()
    await asNewVisitor(page)
    await page.goto(url('/c/nuk/counter/sign-in'), { waitUntil: 'hydration' })
    await page.getByLabel('Email').fill(seed.customers.verified.email)
    await page.getByLabel('Password', { exact: true }).fill(seed.customers.verified.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.getByRole('alert').filter({ hasText: 'This account doesn\'t work at any branch, so it can\'t use the counter.' }).waitFor()
    expect(new URL(page.url()).pathname).toBe('/c/nuk/counter/sign-in')
  })

  it('the customer site\'s account menu links staff to the counter, and only them (D124)', async () => {
    const me = async (account: SeedCustomer) => (await (await fetch(url('/api/c/nuk/shop/me'), { headers: { cookie: await signInOverHttp(account) } })).json()).workspaces
    expect(await me(seed.customers.cashier)).toEqual(['counter'])
    expect(await me(seed.customers.verified)).toEqual([])

    const { page } = await cashierAtCounter(1440)
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: `Account: ${seed.customers.cashier.name}` }).click()
    const counter = page.getByRole('link', { name: 'Counter' })
    expect(await counter.getAttribute('href')).toBe('/c/nuk/counter')
    expect(await page.getByRole('link', { name: 'Admin workspace' }).count()).toBe(0)
    await counter.click()
    await page.waitForURL(u => u.pathname === `/c/nuk/counter/${seed.openBranchId}`)
  })

  it('opening the counter from the menu and coming back never shows the menu\'s header signed out', async () => {
    const { page } = await cashierAtCounter(1440)
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    const account = page.getByRole('button', { name: `Account: ${seed.customers.cashier.name}` })
    await account.waitFor()
    // Watches the header from here on: "Sign in" must never appear, even for a frame.
    await page.evaluate(() => {
      const state = window as unknown as { signInShown: boolean }
      state.signInShown = false
      new MutationObserver(() => {
        if ([...document.querySelectorAll('header a')].some(link => link.textContent?.trim() === 'Sign in')) state.signInShown = true
      }).observe(document.body, { childList: true, subtree: true, characterData: true })
    })
    const reads: string[] = []
    page.on('request', (request) => {
      const path = new URL(request.url()).pathname
      if (path === '/api/c/nuk/shop/me' || path === '/api/c/nuk/public/menu') reads.push(path)
    })

    await account.click()
    await page.getByRole('link', { name: 'Counter' }).click()
    await page.waitForURL(u => u.pathname === `/c/nuk/counter/${seed.openBranchId}`)
    // The counter's first session check isn't an identity change: the page being left isn't
    // cleared and read again (D29).
    expect(reads).toEqual([])

    await page.goBack()
    await page.waitForURL(u => u.pathname === '/c/nuk')
    await account.waitFor()
    expect(await page.evaluate(() => (window as unknown as { signInShown: boolean }).signInShown)).toBe(false)
  })
})

// Coconut Coffee: published, sizes, no time rule, and no other test orders it (switching it off
// here can't change another file's menu).
describe('signing out of the counter', () => {
  it('goes straight to sign-in: the counter\'s home isn\'t opened and nothing is read after the sign-out', async () => {
    const { page } = await cashierAtMenu()
    const after: string[] = []
    page.on('request', (request) => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith('/api/')) after.push(`${request.method()} ${pathname}`)
    })
    await page.getByRole('button', { name: /, account: / }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await expect.poll(() => page.url()).toBe(url('/c/nuk/counter/sign-in'))
    await page.waitForTimeout(500)
    // The queue polls on its own: only what comes after the sign-out counts.
    const signOut = after.indexOf('POST /api/auth/sign-out')
    expect(signOut).toBeGreaterThanOrEqual(0)
    expect(after.slice(signOut + 1).filter(call => call.includes('/counter/'))).toEqual([])
  })
})

describe('switching person at the counter (account security step 5)', () => {
  it('signs out to the sign-in, empty, and the next person lands back on the same branch', async () => {
    const { page, problems } = await cashierAtMenu()
    await page.getByRole('button', { name: /, account: Sophea Keo/ }).click()
    await page.getByRole('menuitem', { name: 'Switch person' }).click()
    await page.waitForURL(u => u.pathname === '/c/nuk/counter/sign-in')
    expect(new URL(page.url()).searchParams.get('redirect')).toBe(`/c/nuk/counter/${seed.openBranchId}`)
    // The cashier is signed out: nothing of theirs is kept for the next person.
    expect(await page.getByLabel('Email').inputValue()).toBe('')
    expect((await (await page.request.get(url('/api/c/nuk/counter/me'))).status())).toBe(401)

    await page.getByLabel('Email').fill(seed.customers.manager.email)
    await page.getByLabel('Password', { exact: true }).fill(seed.customers.manager.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(u => u.pathname === `/c/nuk/counter/${seed.openBranchId}`)
    await page.getByRole('button', { name: /, account: Mony Chan/ }).waitFor()
    expect(problems).toEqual([])
  })
})

describe('sold out at the counter (D105)', () => {
  const coconut = async () => {
    const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
    return menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)]).find(i => i.name === 'Coconut Coffee')!
  }

  it('switches one version off from More; the customer menu shows it; "Sold out now" lists it first; switching back restores it', async () => {
    const { page, problems } = await cashierAtCounter()
    await openSoldOut(page)
    await page.getByRole('heading', { name: 'Sold out', exact: true }).waitFor()

    // Enter applies the search at once. Without it the search lands 300 ms after typing, and a late
    // one (clearing the box below) would land after the switch back on: the row then leaves the
    // sold-out list (seen on slow CI runners).
    const search = page.getByRole('searchbox', { name: 'Find an item' })
    await search.fill('coconut')
    await search.press('Enter')
    const [first] = (await coconut()).variations
    const name = `Coconut Coffee · ${first!.label}`
    const row = page.getByRole('listitem', { name, exact: true })
    const available = row.getByRole('switch', { name: `${name}: available` })
    await expect.poll(() => page.getByRole('listitem').filter({ hasText: 'Latte' }).count()).toBe(0)
    expect(await available.isChecked()).toBe(true)

    await available.click()
    await row.getByText('Sold out', { exact: true }).first().waitFor()
    await expect.poll(() => row.innerText()).toMatch(/Since \d{1,2}:\d{2}\s[AP]M by Sophea Keo/)
    // The customer's menu shows it sold out.
    await expect.poll(async () => (await coconut()).variations.find(v => v.id === first!.id)!.soldOut).toBe(true)

    // Nothing searched: first on the page, before the categories.
    await search.fill('')
    await search.press('Enter')
    const now = page.getByRole('region', { name: /^Sold out now, \d+$/ })
    await now.getByRole('listitem', { name, exact: true }).waitFor()
    expect(await now.getByRole('listitem').filter({ hasText: 'Coconut Coffee' }).count()).toBe(1)

    // Switched back on: it stays there (a slip can be undone) until the search changes.
    await available.click()
    await expect.poll(() => available.isChecked()).toBe(true)
    await expect.poll(() => row.getByText('Available', { exact: true }).isVisible()).toBe(true)
    await expect.poll(async () => (await coconut()).variations.find(v => v.id === first!.id)!.soldOut).toBe(false)
    // Another search: it's back among the others.
    await search.fill('coconut')
    await search.press('Enter')
    await expect.poll(() => now.getByRole('listitem', { name, exact: true }).count()).toBe(0)
    await available.waitFor()
    expect(problems).toEqual([])
  })

  it('an item with one of its versions sold out says how many, folded, and never "All sold out"', async () => {
    const { page } = await cashierAtCounter()
    const item = await coconut()
    expect(item.variations.length).toBeGreaterThan(1)
    const list: SoldOutList = { branchId: seed.openBranchId, variations: [{ variationId: item.variations[0]!.id, itemId: item.id, itemName: item.name, label: item.variations[0]!.label, updatedAt: new Date().toISOString(), updatedBy: 'u1', updatedByName: 'Sophea Keo' }] }
    await page.route('**/api/c/nuk/counter/*/sold-out', route => route.fulfill({ json: list }))
    await page.goto(url(`/c/nuk/counter/${seed.openBranchId}/sold-out`), { waitUntil: 'hydration' })
    await page.getByRole('region', { name: 'Sold out now, 1' }).getByText(/^\s*Since .* by Sophea Keo$/).waitFor()
    const folded = page.getByRole('button', { name: `Coconut Coffee 1 of ${item.variations.length} sold out`, exact: true })
    expect(await folded.getAttribute('aria-expanded')).toBe('false')
    await folded.click()
    // The one sold out is in the list above.
    await expect.poll(() => page.getByRole('list', { name: 'Coconut Coffee' }).getByRole('switch').count()).toBe(item.variations.length - 1)
    expect(await page.getByText('All sold out').count()).toBe(0)
  })

  it('a switch moves at once, and goes back with the reason when the server refuses (D152)', async () => {
    allowBrowserProblems(/PUT \/api\/c\/nuk\/counter\/[\w-]+\/sold-out → 500/)
    const { page, problems } = await cashierAtCounter()
    await page.goto(url(`/c/nuk/counter/${seed.openBranchId}/sold-out`), { waitUntil: 'hydration' })
    await page.getByRole('searchbox', { name: 'Find an item' }).fill('coconut')
    const [first] = (await coconut()).variations
    const name = `Coconut Coffee · ${first!.label}`
    const row = page.getByRole('listitem', { name, exact: true })
    const available = row.getByRole('switch', { name: `${name}: available` })
    await expect.poll(() => available.isChecked()).toBe(true)

    // The server holds its answer, then refuses.
    let answer!: () => void
    const held = new Promise<void>((resolve) => {
      answer = resolve
    })
    await page.route('**/api/c/nuk/counter/*/sold-out', async (route) => {
      if (route.request().method() !== 'PUT') return route.continue()
      await held
      await route.fulfill({ status: 500, json: { error: true, statusCode: 500, message: 'Server error', data: { code: 'INTERNAL', message: 'Something went wrong on our side.' } } })
    })
    await available.click()
    // Moved before any answer.
    await row.getByText('Sold out', { exact: true }).first().waitFor({ timeout: 2000 })
    expect(await available.isChecked()).toBe(false)
    answer()
    await toast(page, `Couldn't mark ${name} sold out`).waitFor()
    await expect.poll(() => available.isChecked()).toBe(true)
    expect(await row.getByText('Sold out', { exact: true }).count()).toBe(0)
    // Nothing changed on the server.
    expect((await coconut()).variations.find(v => v.id === first!.id)!.soldOut).toBe(false)
    expect(problems.filter(p => !p.includes('500'))).toEqual([])
  })

  it('checks a lost PUT reply and follows another device restocking the same version', { timeout: 60_000 }, async () => {
    allowBrowserProblems(/request failed: PUT \/api\/c\/nuk\/counter\/[\w-]+\/sold-out \(net::ERR_FAILED\)/)
    const { page } = await cashierAtCounter(1180, page => page.clock.install())
    await page.goto(url(`/c/nuk/counter/${seed.openBranchId}/sold-out`), { waitUntil: 'hydration' })
    const search = page.getByRole('searchbox', { name: 'Find an item' })
    await search.fill('coconut')
    await search.press('Enter')
    const item = await coconut()
    const first = item.variations[0]!
    const name = `Coconut Coffee · ${first.label}`
    const row = page.getByRole('listitem', { name, exact: true })
    const available = row.getByRole('switch')
    await expect.poll(() => available.isChecked()).toBe(true)
    const stock = url(`/api/c/nuk/counter/${seed.openBranchId}/sold-out`)
    let writes = 0
    let committed = false
    let readBack = false
    await page.route(stock, async (route) => {
      if (route.request().method() !== 'PUT') {
        if (committed) readBack = true
        return route.continue()
      }
      writes++
      const response = await route.fetch()
      expect(response.status()).toBe(200)
      committed = true
      await route.abort()
    })

    const customer = await createPage()
    await asNewVisitor(customer)
    await customer.clock.install()
    await customer.goto(url(`/c/nuk?item=${item.id}`), { waitUntil: 'hydration' })
    const dialog = customer.getByRole('dialog')
    await dialog.getByRole('heading', { name: item.name }).waitFor()
    const quantity = dialog.getByRole('textbox', { name: 'Quantity of Coconut Coffee' })
    await dialog.getByRole('button', { name: 'Increase quantity of Coconut Coffee' }).click()
    await expect.poll(() => quantity.inputValue()).toBe('2')
    const unavailable = dialog.getByRole('button', { name: 'Choose another option' })
    try {
      await available.click()
      await expect.poll(() => committed).toBe(true)
      await expect.poll(() => readBack).toBe(true)
      await expect.poll(() => row.innerText()).toMatch(/Since .*by Sophea Keo/)
      await expect.poll(() => available.isEnabled()).toBe(true)
      expect(await available.isChecked()).toBe(false)
      expect(writes).toBe(1)
      await customer.clock.runFor('01:01')
      await unavailable.waitFor()
      await unavailable.click()
      await dialog.getByText('This option is sold out.').waitFor()
      expect(await quantity.inputValue()).toBe('2')
    }
    finally {
      // An independent API write sends no browser invalidation to the open counter.
      const response = await page.request.put(stock, {
        headers: { origin },
        data: { variationIds: [first.id], soldOut: false },
      })
      expect(response.status()).toBe(200)
    }
    await page.clock.runFor('00:16')
    await expect.poll(() => available.isChecked()).toBe(true)
    await customer.clock.runFor('01:01')
    await unavailable.waitFor({ state: 'hidden' })
    expect(await quantity.inputValue()).toBe('2')
  })

  it('keeps both switches sold out when their responses arrive out of order', { timeout: 60_000 }, async () => {
    const { page } = await cashierAtCounter()
    await page.goto(url(`/c/nuk/counter/${seed.openBranchId}/sold-out`), { waitUntil: 'hydration' })
    const versions = (await coconut()).variations.slice(0, 2)
    expect(versions).toHaveLength(2)
    expect(versions.every(version => !version.soldOut)).toBe(true)
    const variationIds = versions.map(version => version.id)
    await page.getByRole('button', { name: /^Coconut Coffee/ }).click()
    const switches = versions.map(version => page.getByRole('switch', { name: `Coconut Coffee · ${version.label}: available` }))
    const stock = url(`/api/c/nuk/counter/${seed.openBranchId}/sold-out`)
    const firstSaved = Promise.withResolvers<undefined>()
    const deliverFirst = Promise.withResolvers<undefined>()
    const refreshStarted = Promise.withResolvers<undefined>()
    const finishRefresh = Promise.withResolvers<undefined>()
    let holdRefresh = false
    await page.route(stock, async (route) => {
      if (route.request().method() === 'GET' && holdRefresh) {
        refreshStarted.resolve(undefined)
        await finishRefresh.promise
        return route.continue()
      }
      if (route.request().method() === 'PUT' && route.request().postDataJSON().variationIds[0] === variationIds[0]) {
        const response = await route.fetch()
        expect(response.status()).toBe(200)
        firstSaved.resolve(undefined)
        await deliverFirst.promise
        return route.fulfill({ response })
      }
      return route.continue()
    })

    try {
      await switches[0]!.click()
      await firstSaved.promise
      const secondSaved = page.waitForResponse(response => response.url() === stock && response.request().method() === 'PUT')
      const refreshed = page.waitForResponse(response => response.url() === stock && response.request().method() === 'GET')
      await switches[1]!.click()
      expect((await secondSaved).ok()).toBe(true)
      await expect.poll(() => switches[1]!.isEnabled()).toBe(true)
      expect((await refreshed).ok()).toBe(true)

      // Hold the refresh after the older response to check that the response itself preserves both rows.
      holdRefresh = true
      deliverFirst.resolve(undefined)
      await refreshStarted.promise
      expect(await switches[0]!.isChecked()).toBe(false)
      expect(await switches[1]!.isChecked()).toBe(false)
    }
    finally {
      deliverFirst.resolve(undefined)
      finishRefresh.resolve(undefined)
      const restored = await page.request.put(stock, {
        headers: { origin },
        data: { variationIds, soldOut: false },
      })
      expect(restored.status()).toBe(200)
    }
  })

  it('on a phone: an unfolded item keeps its switches in sight', async () => {
    const { page } = await cashierAtCounter(390)
    await page.goto(url(`/c/nuk/counter/${seed.openBranchId}/sold-out`), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: /^Coconut Coffee/ }).click()
    const [first] = (await coconut()).variations
    const row = page.getByRole('listitem', { name: `Coconut Coffee · ${first!.label}`, exact: true })
    await row.scrollIntoViewIfNeeded()
    expect(await row.getByRole('switch').isVisible()).toBe(true)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})

/** A riel rate, and KHQR when asked, for one test. */
async function takesRiel(khqr = false) {
  const admin = '(select id from user where email = \'e2e-admin@example.com\')'
  onTestFinished(async () => {
    await sql(`delete from exchange_rates where tenant_id = ${NUK}`)
    await sql(`delete from khqr_settings where tenant_id = ${NUK}`)
  })
  await sql(`insert into exchange_rates (id, tenant_id, currency, per_usd, effective_from, set_by) values (?, ${NUK}, 'KHR', 4100, ?, ${admin})`, [crypto.randomUUID(), Date.now() - 60_000])
  if (khqr) await sql(`insert into khqr_settings (tenant_id, enabled, account_id, merchant_name, merchant_city, currencies, version, updated_by, updated_at) values (${NUK}, 1, 'nukcafe@aclb', 'NUK Cafe', 'Phnom Penh', 'USD', 1, ${admin}, ?)`, [Date.now()])
}

describe('the counter on a tablet and a phone (D342, D344)', () => {
  const inView = (locator: Locator) => locator.evaluate((element) => {
    const box = element.getBoundingClientRect()
    return box.width > 0 && box.top >= 0 && box.left >= 0 && box.bottom <= window.innerHeight && box.right <= window.innerWidth
  })
  const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
  /** The smallest space between any two of them, rounded; negative when two overlap. */
  const closestGap = (all: Locator) => all.evaluateAll((elements) => {
    const boxes = elements.map(element => element.getBoundingClientRect())
    const gaps = boxes.flatMap((a, i) => boxes.slice(i + 1).map(b => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom)))
    return Math.round(Math.min(...gaps))
  })

  it.each([
    { money: 'dollars', box: 'Gives dollars', keys: ['5', '00'], shown: '$5.00', change: /^Give back · \$2\.75\s+\$2 \+ ៛3,100$/, sent: { version: 1, method: 'cash_usd' }, saved: ['cash_usd', 225, null] },
    { money: 'riel', box: 'Gives riel', keys: ['1', '0', '00', '0'], shown: '៛10,000', change: /^Give back\s+៛700$/, sent: { version: 1, method: 'cash_khr', khrPerUsd: 4100 }, saved: ['cash_khr', 225, 9300] },
    { money: 'dollars with riel', box: 'Gives riel', first: '2', keys: ['2', '00', '0'], shown: '៛2,000', change: /^Give back · \$0\.21\s+៛900$/, sent: { version: 1, method: 'cash_usd' }, saved: ['cash_usd', 225, null] },
  ])('takes $money with the keypad: the change in sight, and saved as before', async ({ box, first, keys, shown, change, sent, saved }) => {
    await takesRiel()
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page, problems } = await cashierAtCounter(390)
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const sheet = panel(page)
    const keypad = sheet.getByRole('group', { name: 'Keypad' })
    const press = (key: string) => keypad.getByRole('button', { name: key, exact: true }).click()
    const field = sheet.getByRole('textbox', { name: box })
    // The chosen box is ready for a real keyboard; the phone's own never opens.
    await expect.poll(() => sheet.getByRole('textbox', { name: 'Gives dollars' }).evaluate(element => element === document.activeElement && element.getAttribute('inputmode'))).toBe('none')
    if (first) {
      await press(first)
      await press('00')
      // Too little: said, and nothing can be confirmed.
      await press('Delete the last digit')
      await expect.poll(() => sheet.getByTestId('change').innerText()).toMatch(/^Still to pay/)
      expect(await sheet.getByRole('button', { name: /^Confirm payment/ }).isDisabled()).toBe(true)
      await press('0')
    }
    if (box === 'Gives riel') await field.click()
    for (const key of keys) await press(key)
    expect(await field.inputValue()).toBe(shown)
    await expect.poll(() => sheet.getByTestId('change').innerText()).toMatch(change)
    await expect.poll(() => sheet.getByRole('status').filter({ hasText: /^\s*Give back / }).count()).toBe(1)

    const request = page.waitForRequest(request => request.url().endsWith(`/orders/${order.id}/pay`))
    await sheet.getByRole('button', { name: /^Confirm payment/ }).click()
    expect((await request).postDataJSON()).toEqual(sent)
    await changeGiven(page, order)
    await panel(page).waitFor({ state: 'hidden' })
    const client = e2eDatabase(seed.dbFile)
    try {
      const { rows } = await client.execute({ sql: 'select method, amount_minor, amount_khr from counter_payments where order_id = ?', args: [order.id] })
      expect(rows.map(row => [row.method, row.amount_minor, row.amount_khr])).toEqual([saved])
    }
    finally {
      client.close()
    }
    expect(problems).toEqual([])
    await command(order, 'cancel', { version: 2, reason: 'item_unavailable', note: null, returnMethod: 'cash' })
  })

  it('with a real keyboard alone: digits, Backspace, Tab, Exact in riel, and Enter on Confirm; a lost answer then Try again sends the same', async () => {
    allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/pay \(net::ERR_FAILED\)/)
    await takesRiel()
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter()
    const sent: { key: string | undefined, body: unknown }[] = []
    await page.route(`**/orders/${order.id}/pay`, async (route) => {
      sent.push({ key: route.request().headers()['idempotency-key'], body: route.request().postDataJSON() })
      if (sent.length > 1) return route.continue()
      await route.fetch()
      await route.abort()
    })
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).focus()
    await page.keyboard.press('Enter')
    const sheet = panel(page)
    const dollars = sheet.getByRole('textbox', { name: 'Gives dollars' })
    const riel = sheet.getByRole('textbox', { name: 'Gives riel' })
    await expect.poll(() => dollars.evaluate(element => element === document.activeElement)).toBe(true)
    await page.keyboard.type('5x50')
    expect(await dollars.inputValue()).toBe('$5.50')
    for (let i = 0; i < 4; i++) await page.keyboard.press('Backspace')
    expect(await dollars.inputValue()).toBe('')
    await page.keyboard.press('Tab')
    expect(await riel.evaluate(element => element === document.activeElement)).toBe(true)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    expect(await riel.inputValue()).toBe('៛9,300')
    const confirm = sheet.getByRole('button', { name: 'Confirm payment · ៛9,300' })
    for (let presses = 0; presses < 30 && !await confirm.evaluate(element => element === document.activeElement); presses++) await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await sheet.getByRole('button', { name: 'Try again' }).click()
    await toast(page, `Order ${number(order)} paid`).waitFor()
    expect(sent[0]).toEqual({ key: expect.any(String), body: { version: 1, method: 'cash_khr', khrPerUsd: 4100 } })
    expect(sent).toEqual([sent[0], sent[0]])
    await command(order, 'cancel', { version: 2, reason: 'item_unavailable', note: null, returnMethod: 'cash' })
  })

  it('a riel payment without an answer, reopened after the rate is gone, is never offered as dollars', async () => {
    allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/counter\/[\w-]+\/orders\/[\w-]+\/pay \(net::ERR_FAILED\)/)
    await takesRiel()
    const order = await placeOrder(seed.customers.counterShopperA)
    const other = await placeOrder(seed.customers.counterShopperB)
    const { page } = await cashierAtCounter()
    const sent: unknown[] = []
    await page.route(`**/orders/${order.id}/pay`, async (route) => {
      sent.push(route.request().postDataJSON())
      await route.abort()
    })
    const take = page.getByRole('button', { name: `Take payment: order ${number(order)}` })
    const sheet = panel(page)
    await take.click()
    await sheet.getByRole('textbox', { name: 'Gives riel' }).click()
    await sheet.getByRole('button', { name: 'Exact', exact: true }).click()
    await sheet.getByRole('button', { name: 'Confirm payment · ៛9,300' }).click()
    await sheet.getByRole('button', { name: 'Try again' }).waitFor()

    await sql(`delete from exchange_rates where tenant_id = ${NUK}`)
    await page.waitForResponse(async response => response.url().endsWith(`/counter/${seed.openBranchId}/orders`) && (await response.json() as CounterQueue).khrRate === null)
    // Another order in between: the form is made again from what was sent.
    await page.getByRole('button', { name: `Take payment: order ${number(other)}` }).click()
    await orderPanel(page, other).getByText(/No riel rate is set/).waitFor()
    await take.click()
    await sheet.getByRole('button', { name: 'Try again' }).waitFor()
    expect(await sheet.getByRole('button', { name: /^Confirm payment/ }).isDisabled()).toBe(true)
    // Try again sends the riel payment as it was.
    await sheet.getByRole('button', { name: 'Try again' }).click()
    await expect.poll(() => sent.length).toBe(2)
    expect(sent).toEqual([sent[0], sent[0]])
    expect(sent[0]).toEqual({ version: 1, method: 'cash_khr', khrPerUsd: 4100 })
    // Dollars only once the cashier says so.
    await sheet.getByRole('button', { name: 'Exact', exact: true }).click()
    await expect.poll(() => sheet.getByRole('button', { name: 'Confirm payment · $2.25' }).isEnabled()).toBe(true)
  })

  it('the total, the change and Confirm stay in sight at every size, and the keys are large and 8px apart', { timeout: 90_000 }, async () => {
    await takesRiel()
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter()
    for (const [width, height] of [[320, 568], [390, 664], [390, 844], [640, 900], [768, 1024], [820, 1180], [1024, 768], [1180, 820], [1180, 700], [1440, 900]] as const) {
      // A sheet still open from the size before would go back in the history when it closes.
      await page.goto('about:blank')
      await page.setViewportSize({ width, height })
      const phone = width < 768
      await page.goto(url(`/c/nuk/counter/${seed.openBranchId}${phone ? '' : '/orders'}`), { waitUntil: 'hydration' })
      await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
      const sheet = panel(page)
      // A phone shows the keypad; beside the menu it comes when asked.
      if (!phone) await sheet.getByRole('button', { name: 'Type an amount' }).click()
      const keypad = sheet.getByRole('group', { name: 'Keypad' })
      await keypad.getByRole('button', { name: '9', exact: true }).click()
      await sheet.getByText('Still to pay', { exact: true }).waitFor()
      for (const shown of [sheet.getByTestId('change'), sheet.getByText('$2.25', { exact: true }).last(), sheet.getByRole('button', { name: /^Confirm payment/ })]) await expect.poll(() => inView(shown), { message: `${width}x${height}` }).toBe(true)
      const keys = await keypad.getByRole('button').evaluateAll(all => all.map((button) => {
        const { width, height } = button.getBoundingClientRect()
        return Math.min(width, height)
      }))
      expect(Math.min(...keys), `${width}x${height}`).toBeGreaterThanOrEqual(44)
      for (const name of ['Keypad', 'Quick amounts']) expect(await closestGap(sheet.getByRole('group', { name }).getByRole('button')), `${name} ${width}x${height}`).toBeGreaterThanOrEqual(8)
      // Once the keypad is used, all of it is in sight.
      if (height > 568) await expect.poll(() => inView(keypad)).toBe(true)
      // On a phone the items are one line that says a note is there, and opens them.
      if (phone) {
        expect(await sheet.getByText('Warm it up').count()).toBe(0)
        await sheet.getByRole('button', { name: /^1 item · 1 note/ }).click()
      }
      await panel(page).getByText('Warm it up').waitFor()
      expect(await fits(page)).toBe(true)
    }
  })

  it('KHQR for the customer fills the screen with nothing of the counter\'s, and closes with a tap and by itself', { timeout: 60_000 }, async () => {
    await takesRiel(true)
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page, problems } = await cashierAtCounter(820, page => page.clock.install())
    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    await panel(page).getByRole('tab', { name: 'KHQR' }).click()
    const show = page.getByRole('button', { name: 'Show to customer' })
    const shown = page.getByRole('dialog', { name: 'Scan to pay' })
    await show.click()
    await shown.getByRole('img', { name: `KHQR for order ${number(order)}, $2.25` }).waitFor()
    await shown.getByText('NUK Cafe', { exact: true }).waitFor()
    await shown.getByText('$2.25', { exact: true }).waitFor()
    await expect.poll(() => shown.evaluate((element) => {
      const box = element.getBoundingClientRect()
      return [box.left, box.top, box.width, box.height, getComputedStyle(element).backgroundColor].join()
    })).toMatch(new RegExp(`^0,0,820,${page.viewportSize()!.height},`))
    expect(await shown.getByRole('button').count()).toBe(1)
    await shown.getByRole('button', { name: 'Close' }).click()
    await shown.waitFor({ state: 'hidden' })

    // The queue's next answers are held: they would set the page's clock back to the server's.
    await page.route(`**/api/c/nuk/counter/${seed.openBranchId}/orders`, () => {})
    // The code ends: the customer's screen closes, and the cashier can make a new one.
    await show.click()
    await shown.waitFor()
    await page.clock.fastForward(16 * 60_000)
    await shown.waitFor({ state: 'hidden' })
    await panel(page).getByRole('button', { name: 'New QR' }).waitFor()
    expect(await show.count()).toBe(0)

    // Bakong confirms: both screens close.
    const { page: other } = await cashierAtCounter(390)
    await other.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    const made = other.waitForResponse(response => response.url().endsWith(`/${order.id}/khqr`))
    await panel(other).getByRole('tab', { name: 'KHQR' }).click()
    const charge = await (await made).json() as { id: string }
    await other.getByRole('button', { name: 'Show to customer' }).click()
    await other.getByRole('dialog', { name: 'Scan to pay' }).waitFor()
    const client = e2eDatabase(seed.dbFile)
    try {
      const { rows } = await client.execute({ sql: 'select md5 from khqr_charges where id = ?', args: [charge.id] })
      await bakongPaid(String(rows[0]!.md5), 2.25)
    }
    finally {
      client.close()
    }
    await toast(other, `Order ${number(order)} paid`).waitFor({ timeout: 15_000 })
    await expect.poll(() => other.getByRole('dialog').count()).toBe(0)
    expect(problems).toEqual([])
  })

  it('a phone\'s queue: four short rows in sight, one button each, and the rest of the row opens the order', async () => {
    const { page } = await cashierAtCounter(390, longQueue)
    await page.getByRole('tab', { name: /^Preparing/ }).click()
    const rows = page.getByRole('article')
    await rows.first().waitFor()
    await expect.poll(() => page.evaluate(() => {
      const bar = document.querySelector('nav[aria-label=Counter]')!.getBoundingClientRect().top
      return [...document.querySelectorAll('article')].filter(row => row.getBoundingClientRect().bottom <= bar).length
    })).toBeGreaterThanOrEqual(4)
    const ready = page.getByRole('button', { name: 'Mark ready: order 900' })
    expect(await ready.innerText()).toBe('Mark ready')
    // The last row ends above the bar.
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await expect.poll(async () => {
      const bar = (await page.getByRole('navigation', { name: 'Counter' }).boundingBox())!
      const last = (await rows.last().boundingBox())!
      return last.y + last.height <= bar.y
    }).toBe(true)
    await rows.last().click({ position: { x: 20, y: 20 } })
    await panel(page).getByRole('heading', { name: /911/ }).waitFor()
  })

  it.each([360, 390, 767])('at %ipx the four tabs with two-digit counts are whole, and the search button is at the end of the branch\'s row (D348)', { timeout: 60_000 }, async (width) => {
    const { page } = await cashierAtCounter(width, async (page) => {
      await longQueue(page)
      await page.route('**/api/c/nuk/counter/*/orders', async (route) => {
        const now = Date.now()
        const orders = ['awaiting_payment', 'preparing', 'ready'].flatMap((status, part) => Array.from({ length: 28 }, (_, index) => ({
          id: `full-${part}-${index}`, version: 1, pickupNumber: 100 + part * 30 + index, businessDate: '2026-11-06', status, orderType: 'pickup', table: null, customer: { name: 'Sokha Chan' },
          lines: [{ itemName: 'Banana Bread', quantity: 1 }], totalMinor: 225, placedAt: new Date(now - 60_000).toISOString(), paymentDueAt: new Date(now + 1_800_000).toISOString(),
        })))
        await route.fulfill({ json: { orders, khrRate: null, timeZone: 'Asia/Phnom_Penh', khqr: null, pause: NOT_PAUSED, opening: ALWAYS_OPEN, branchLocked: false, serverTime: new Date(now).toISOString(), finishedToday: 0 } })
      })
    })
    const whole = async () => {
      const tabs = page.getByRole('tab')
      for (const one of await tabs.all()) expect(await inView(one), await one.innerText()).toBe(true)
      expect(await page.getByRole('tablist').evaluate(list => list.scrollWidth - list.clientWidth)).toBeLessThanOrEqual(0)
      expect(await fits(page)).toBe(true)
    }
    await page.getByRole('tab', { name: /^Ready\s*28$/ }).waitFor()
    expect((await page.getByRole('tab').allInnerTexts()).map(text => text.replace(/\s+/g, ' '))).toEqual(['All 84', 'To pay 28', 'Preparing 28', 'Ready 28'])
    await whole()

    const inBranchRow = async (name: string) => {
      const search = page.getByRole('button', { name, exact: true })
      expect(await search.count()).toBe(1)
      const [at, row] = [(await search.boundingBox())!, (await page.locator('header').first().boundingBox())!]
      expect(at.y).toBeGreaterThanOrEqual(row.y)
      expect(at.y + at.height).toBeLessThanOrEqual(row.y + row.height)
      expect(width - at.x - at.width).toBeLessThanOrEqual(16)
    }
    await inBranchRow('Search orders by number or name')
    await page.keyboard.press('/')
    const field = page.getByRole('searchbox', { name: 'Search orders by number or name' })
    await expect.poll(() => field.evaluate(element => element === document.activeElement)).toBe(true)
    expect((await field.boundingBox())!.y).toBeGreaterThan((await page.getByRole('tablist').boundingBox())!.y)
    await page.getByRole('button', { name: 'Close search' }).click()
    await expect.poll(() => field.count()).toBe(0)

    await page.getByRole('navigation', { name: 'Counter' }).getByRole('link', { name: /^Finished today/ }).click()
    await page.getByRole('tab', { name: /^Cancelled/ }).waitFor()
    await inBranchRow('Search number or name')
    await whole()
  })

  it.each([390, 700])('at %ipx the last item of New order ends above the order\'s bar (D348)', { timeout: 60_000 }, async (width) => {
    const { page } = await cashierAtCounter(width)
    await page.getByRole('navigation', { name: 'Counter' }).getByRole('link', { name: 'New order' }).click()
    await page.getByRole('button', { name: /^Add Banana Bread/ }).first().click()
    await page.getByRole('toolbar', { name: 'This order' }).waitFor()
    await expect.poll(() => page.evaluate(() => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
      const tiles = [...document.querySelectorAll('button')].filter(element => /^(Add|Customize) /.test(element.getAttribute('aria-label') ?? ''))
      return document.querySelector('[role=toolbar][aria-label="This order"]')!.getBoundingClientRect().top - tiles.at(-1)!.getBoundingClientRect().bottom
    })).toBeGreaterThanOrEqual(0)
  })

  it('New order past 768px: the list scrolls by itself there, and its last item still ends above the bar (D348)', { timeout: 60_000 }, async () => {
    const { page } = await cashierAtCounter(700)
    await page.getByRole('navigation', { name: 'Counter' }).getByRole('link', { name: 'New order' }).click()
    await page.getByRole('button', { name: /^Add Banana Bread/ }).first().click()
    await page.getByRole('toolbar', { name: 'This order' }).waitFor()
    const gap = () => page.evaluate(() => {
      const last = [...document.querySelectorAll('button')].filter(element => /^(Add|Customize) /.test(element.getAttribute('aria-label') ?? '')).at(-1)!
      for (let node = last.parentElement; node; node = node.parentElement) node.scrollTo({ top: node.scrollHeight, behavior: 'instant' })
      return document.querySelector('[role=toolbar][aria-label="This order"]')!.getBoundingClientRect().top - last.getBoundingClientRect().bottom
    })
    for (const width of [800, 700]) {
      await page.setViewportSize({ width, height: 600 })
      await expect.poll(gap).toBeGreaterThanOrEqual(0)
      // The room is in the list, not left on a page that doesn't scroll there.
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollHeight > window.innerHeight)).toBe(width < 768)
    }
  })

  it.each(['cashier', 'manager'] as const)('the bar at the bottom for a %s: the same words on every page, More by permission, and away while a payment is open', { timeout: 60_000 }, async (who) => {
    const order = await placeOrder(seed.customers.counterShopperA)
    const { page } = await cashierAtCounter(390, undefined, seed.customers[who])
    const bar = page.getByRole('navigation', { name: 'Counter' })
    expect((await bar.locator('a, button').allInnerTexts()).map(text => text.replace(/\d+\s*to pay|\d+/g, '').trim())).toEqual(['Orders', 'Finished', 'New order', 'More'])
    await bar.getByRole('link', { name: /^Orders \d+ to pay$/ }).waitFor()

    await page.getByRole('button', { name: `Take payment: order ${number(order)}` }).click()
    await panel(page).getByRole('button', { name: /^Confirm payment/ }).waitFor()
    await expect.poll(() => page.locator('nav[aria-label=Counter]').filter({ visible: true }).count()).toBe(0)
    await page.goBack()
    await panel(page).waitFor({ state: 'hidden' })
    await bar.waitFor()

    await bar.getByRole('button', { name: /^More, account: / }).click()
    const more = page.getByRole('dialog', { name: 'More' })
    await more.getByRole('button', { name: 'Switch person' }).waitFor()
    await more.getByRole('button', { name: 'Sign out' }).waitFor()
    await more.getByRole('button', { name: /new-order sound/ }).waitFor()
    await more.getByRole('link', { name: /^Sold out/ }).waitFor()
    expect(await more.getByRole('link', { name: /^(Reports|Dining tables)$/ }).count()).toBe(who === 'manager' ? 2 : 0)
    expect(await more.getByRole('button', { name: /(Pause|Resume) online orders/ }).count()).toBe(who === 'manager' ? 1 : 0)
    // Back closes only the sheet.
    await page.goBack()
    await more.waitFor({ state: 'hidden' })
    expect(new URL(page.url()).pathname).toBe(`/c/nuk/counter/${seed.openBranchId}`)

    await bar.getByRole('link', { name: 'Finished today' }).click()
    await page.waitForURL(address => address.pathname.endsWith('/finished'))
    await expect.poll(() => bar.locator('[aria-current=page]').innerText()).toBe('Finished')
    await bar.getByRole('button', { name: /^More, account: / }).click()
    await more.getByRole('link', { name: /^Sold out/ }).click()
    await page.waitForURL(address => address.pathname.endsWith('/sold-out'))
    await more.waitFor({ state: 'hidden' })
    expect(await fits(page)).toBe(true)
    await bar.getByRole('link', { name: 'New order' }).click()
    await page.waitForURL(address => address.pathname.endsWith('/new'))
    await page.getByRole('heading', { name: 'New order' }).waitFor()
    await expect.poll(() => bar.locator('[aria-current=page]').innerText()).toBe('New order')
  })

  it('at 768px the rail is there, and a phone\'s page one pixel below; Orders and New order lead where the width has them', { timeout: 60_000 }, async () => {
    const { page } = await cashierAtCounter(768, longQueue)
    const home = `/c/nuk/counter/${seed.openBranchId}`
    const words = async () => (await page.getByRole('navigation', { name: 'Counter' }).locator('a, button').allInnerTexts()).map(text => text.trim())
    await expect.poll(words).toEqual(['Counter', 'Orders', 'Finished', 'More'])
    await page.setViewportSize({ width: 767, height: 900 })
    await page.waitForURL(address => address.pathname === home)
    await expect.poll(words).toEqual(['Orders', 'Finished', 'New order', 'More'])
    await page.goto(url(`${home}/new`), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: /^(Add|Customize) / }).first().waitFor()
    await page.setViewportSize({ width: 768, height: 900 })
    await page.waitForURL(address => address.pathname === home)
    await page.getByRole('region', { name: 'Waiting orders' }).waitFor()
  })

  it.each([320, 390, 640, 768, 1024, 1180, 1440])('at %ipx every page fits, the links are apart, and the search of Sold out stays in sight', { timeout: 60_000 }, async (width) => {
    const { page } = await cashierAtCounter(width, longQueue)
    for (const path of ['', width < 768 ? '/new' : '/orders', '/finished', '/sold-out']) {
      await page.goto(url(`/c/nuk/counter/${seed.openBranchId}${path}`), { waitUntil: 'hydration' })
      const nav = page.getByRole('navigation', { name: 'Counter' })
      await nav.waitFor()
      // The bar's links share its width; the rail's have space between.
      await expect.poll(() => closestGap(nav.locator('a, button')), { message: path }).toBeGreaterThanOrEqual(width < 768 ? 0 : 8)
      expect(await fits(page), path).toBe(true)
    }
    await page.getByRole('switch').first().waitFor()
    await page.getByRole('switch').last().scrollIntoViewIfNeeded()
    await expect.poll(() => inView(page.getByPlaceholder('Find an item'))).toBe(true)
  })
})
