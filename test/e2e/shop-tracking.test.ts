import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { CheckoutQuote, Order } from '#shared/contracts/orders'
import type { PublicMenu } from '#shared/contracts/public-menu'
import { allowBrowserProblems } from './support/browser-problems'
import type { SeedCustomer } from './support/seed'
import { setupE2e } from './support/mock-api'
import { asNewVisitor, clientHeaders } from './support/client-address'
import { e2eDatabase } from './support/database'

await setupE2e()

// Order tracking (step 6.5b, D114) against the e2e server's seeded database (support/seed.ts): the
// customer's order page follows the counter (paid, ready, picked up) by polling, the customer
// cancels while unpaid (and loses a race to a payment), Order again refills the order, Your orders
// lists them and the menu shows the bar. Orders are placed and moved over the real API; each test
// uses its own seeded customer (`followerA`–`followerC`).

const seed = inject('shopSeed')
const origin = new URL(url('/')).origin
/** The page reads again every 10 s while an order is in progress. */
const POLL = { timeout: 20_000 }
const PREPARING = 'We are making your order'

/** Signs in through Better Auth over HTTP; returns the session cookie. */
async function apiSignIn(account: { email: string, password: string }) {
  const response = await fetch(url('/api/auth/sign-in/email'), { method: 'POST', headers: { 'content-type': 'application/json', origin, ...clientHeaders() }, body: JSON.stringify(account) })
  expect(response.status).toBe(200)
  return response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
}

const send = (path: string, cookie: string, body: unknown) =>
  fetch(url(path), { method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body) })

/** Two Banana Breads at Riverside, with a note, placed as `customer`. */
async function placeOrder(customer: SeedCustomer) {
  const cookie = await apiSignIn(customer)
  const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
  const bread = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)]).find(i => i.name === 'Banana Bread')!
  const lines = [{ itemId: bread.id, variationId: bread.variations[0]!.id, quantity: 2, note: 'Warm please' }]
  const quote = await (await fetch(url('/api/c/nuk/public/checkout/quote'), { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ branchId: seed.openBranchId, lines }) })).json() as CheckoutQuote
  const response = await send('/api/c/nuk/shop/orders', cookie, { branchId: seed.openBranchId, lines, expectedTotalMinor: quote.totalMinor })
  expect(response.status).toBe(201)
  return await response.json() as Order
}

/** The cashier moves an order along: pay (cash), ready, complete; or cancels it unpaid. */
async function counter(order: Order, action: 'pay' | 'ready' | 'complete' | 'cancel', version: number) {
  const cashier = await apiSignIn(seed.customers.cashier)
  const body = action === 'pay'
    ? { version, method: 'cash_usd' }
    : action === 'cancel' ? { version, reason: 'customer_changed_mind', note: null, returnMethod: null } : { version }
  const response = await send(`/api/c/nuk/counter/${seed.openBranchId}/orders/${order.id}/${action}`, cashier, body)
  expect(response.status).toBe(200)
}

/** Writes straight to the e2e server's database (the owner's refund is tested in `refund.service.test.ts`). */
async function sql(statement: string, args: (string | number)[] = []) {
  const client = e2eDatabase(seed.dbFile)
  try {
    await client.execute({ sql: statement, args })
  }
  finally {
    client.close()
  }
}

const number = (order: Order) => String(order.pickupNumber).padStart(3, '0')
const visible = (locator: ReturnType<Page['getByRole']>) => locator.filter({ visible: true })
const button = (page: Page, name: string | RegExp) => visible(page.getByRole('button', { name, exact: typeof name === 'string' }))

/** A page signed in as `customer` (through the sign-in page), at `path`. */
async function signedIn(customer: SeedCustomer, path: string, width = 1440, prepare?: (page: Page) => Promise<void>) {
  const page = await createPage()
  await asNewVisitor(page)
  await prepare?.(page)
  const problems: string[] = []
  page.on('pageerror', error => problems.push(error.message))
  await page.setViewportSize({ width, height: width < 640 ? 844 : 900 })
  await page.goto(url(`/sign-in?redirect=${encodeURIComponent(path)}`), { waitUntil: 'hydration' })
  await page.getByLabel('Email').fill(customer.email)
  await page.getByLabel('Password', { exact: true }).fill(customer.password)
  await button(page, 'Sign in').click()
  await page.waitForURL(u => u.pathname === path.split('?')[0])
  return { page, problems }
}

describe('following an order', () => {
  // Three real 10-second polls: longer than the default 30 s.
  it('shows waiting for payment with the time to pay, then follows the counter to picked up; Order again refills the order', { timeout: 90_000 }, async () => {
    const order = await placeOrder(seed.customers.followerA)
    // Even a phone ahead of the entire payment window should show the server's time left.
    const { page, problems } = await signedIn(seed.customers.followerA, `/c/nuk/orders/${order.id}`, 1440, page => page.clock.install({ time: new Date(Date.now() + 40 * 60_000) }))

    await page.getByRole('heading', { name: `Your number ${number(order)}` }).waitFor()
    await expect.poll(() => page.getByText(/^Pay \$\d+\.\d{2} at the counter$/).isVisible()).toBe(true)
    await expect.poll(() => page.getByText(/^\s*Pay by \d{1,2}:\d{2} [AP]M$/).isVisible()).toBe(true)
    expect(await page.getByRole('progressbar', { name: 'Time left to pay' }).getAttribute('aria-valuetext')).toMatch(/^(29|30) min$/)
    expect(await page.getByText(/^Updated /).count()).toBe(0)
    await expect.poll(() => page.getByText('“Warm please”').isVisible()).toBe(true)
    expect(await button(page, 'Cancel order').isVisible()).toBe(true)

    await counter(order, 'pay', 1)
    // The status line, not the tracker's "Preparing" label (shown from the start).
    await expect.poll(() => page.getByText(PREPARING).isVisible(), POLL).toBe(true)
    await expect.poll(() => page.getByRole('region', { name: 'Order details' }).textContent()).toMatch(/Paid\s*\$\d+\.\d{2}/)
    expect(await button(page, 'Cancel order').count()).toBe(0)
    expect(await page.getByRole('listitem').filter({ hasText: 'Preparing' }).getAttribute('aria-current')).toBe('step')

    await counter(order, 'ready', 2)
    await expect.poll(() => page.getByText('Ready. Show this number at the counter').isVisible(), POLL).toBe(true)
    await expect.poll(() => page.title()).toBe(`Ready: ${number(order)} · NUK Cafe`)

    await counter(order, 'complete', 3)
    await expect.poll(() => page.getByText(/^Picked up at /).isVisible(), POLL).toBe(true)
    await expect.poll(() => page.title()).toBe('Your order · NUK Cafe')

    await button(page, 'Order again').click()
    await page.waitForURL(u => u.pathname === '/c/nuk/checkout')
    await expect.poll(() => page.getByText('Added 2 items to your order').first().isVisible()).toBe(true)
    await page.getByRole('listitem', { name: 'Banana Bread' }).waitFor()
    expect(problems).toEqual([])
  })

  it('Order again with a table scanned at another branch: the order is for that table, at its branch (D345)', { timeout: 60_000 }, async () => {
    const order = await placeOrder(seed.customers.followerA)
    await counter(order, 'pay', 1)
    await counter(order, 'ready', 2)
    await counter(order, 'complete', 3)
    const { page, problems } = await signedIn(seed.customers.followerA, `/c/nuk/orders/${order.id}`)
    await page.goto(url(`/table/${seed.closedTableToken}`), { waitUntil: 'hydration' })
    await page.getByRole('banner').getByText('Zeta Kiosk', { exact: true }).waitFor()
    await page.goto(url(`/c/nuk/orders/${order.id}`), { waitUntil: 'hydration' })

    await button(page, 'Order again').click()
    await page.waitForURL(u => u.pathname === '/c/nuk/checkout')
    await page.getByRole('main').getByText('Table K01', { exact: true }).waitFor()
    await page.getByRole('listitem', { name: 'Banana Bread' }).waitFor()
    const carts = await page.evaluate(() => Object.keys(JSON.parse(localStorage.getItem('nuk-cafe:cart') ?? '{}')))
    // Kept as this account's (D334).
    expect(carts).toEqual([expect.stringMatching(new RegExp(`^[^/]+/${seed.closedBranchId}$`))])
    expect(await page.getByRole('button', { name: /pickup/i }).count()).toBe(0)
    expect(problems).toEqual([])
  })

  it('Order again with a table scanned at the same branch keeps the table and says nothing more', { timeout: 60_000 }, async () => {
    const order = await placeOrder(seed.customers.followerA)
    await counter(order, 'pay', 1)
    await counter(order, 'ready', 2)
    await counter(order, 'complete', 3)
    const { page } = await signedIn(seed.customers.followerA, `/c/nuk/orders/${order.id}`)
    await page.goto(url(`/table/${seed.openTableToken}`), { waitUntil: 'hydration' })
    await page.getByRole('banner').getByText('Riverside', { exact: true }).waitFor()
    await page.goto(url(`/c/nuk/orders/${order.id}`), { waitUntil: 'hydration' })
    await button(page, 'Order again').click()
    await page.waitForURL(u => u.pathname === '/c/nuk/checkout')
    await page.getByText('Added 2 items to your order', { exact: true }).first().waitFor()
    await page.getByRole('main').getByText('Table T01', { exact: true }).waitFor()
    await page.getByRole('listitem', { name: 'Banana Bread' }).waitFor()
  })

  it('Order again counts only the items that fit in the cart', async () => {
    const order = await placeOrder(seed.customers.followerA)
    await counter(order, 'pay', 1)
    await counter(order, 'ready', 2)
    await counter(order, 'complete', 3)
    const line = order.lines[0]!
    const path = `/c/nuk/orders/${order.id}`
    const { page } = await signedIn(seed.customers.followerA, path, 1440, async (page) => {
      await page.addInitScript(({ branchId, line }) => {
        const key = 'nuk-cafe:cart'
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ [branchId]: [line] }))
      }, {
        branchId: order.branch.id,
        line: { itemId: line.itemId, variationId: line.variationId, modifierIds: [], quantity: 19, name: line.itemName, note: line.note },
      })
    })

    await button(page, 'Order again').click()
    await page.waitForURL(u => u.pathname === '/c/nuk/checkout')
    await page.getByText('Added 1 item to your order', { exact: true }).waitFor()
    await page.getByText('1 item couldn\'t fit in your order.', { exact: true }).waitFor()
    const quantity = page.getByRole('list', { name: 'Items' }).getByRole('textbox', { name: 'Quantity of Banana Bread' })
    await expect.poll(() => quantity.inputValue()).toBe('20')

    await page.goto(url(path), { waitUntil: 'hydration' })
    await button(page, 'Order again').click()
    await page.getByText('No items added to your order', { exact: true }).waitFor()
    await page.getByText('2 items couldn\'t fit in your order.', { exact: true }).waitFor()
    expect(new URL(page.url()).pathname).toBe(path)
  })

  it('Order again copies no note, and joins the same item already in the order with its own note (D345)', async () => {
    const order = await placeOrder(seed.customers.followerA)
    await counter(order, 'pay', 1)
    await counter(order, 'ready', 2)
    await counter(order, 'complete', 3)
    const line = order.lines[0]!
    const { page } = await signedIn(seed.customers.followerA, `/c/nuk/orders/${order.id}`, 1440, async (page) => {
      await page.addInitScript(({ branchId, line }) => {
        const key = 'nuk-cafe:cart'
        if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify({ [branchId]: [line] }))
      }, {
        branchId: order.branch.id,
        line: { itemId: line.itemId, variationId: line.variationId, modifierIds: [], quantity: 1, name: line.itemName, note: 'Keep cold' },
      })
    })
    await button(page, 'Order again').click()
    await page.waitForURL(u => u.pathname === '/c/nuk/checkout')
    const note = page.getByLabel('Note for the cafe')
    await expect.poll(() => note.inputValue()).toBe('Banana Bread: Keep cold')
    const rows = page.getByRole('list', { name: 'Items' }).getByRole('listitem')
    await rows.first().getByText('$6.75', { exact: true }).waitFor()
    expect(await rows.count()).toBe(1)
    const placed = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/c/nuk/shop/orders')
    await button(page, 'Place order').click()
    const saved = await (await placed).json() as Order
    expect([saved.note, saved.lines.map(l => [l.quantity, l.note])]).toEqual(['Banana Bread: Keep cold', [[3, null]]])
    await page.waitForURL(u => u.pathname.startsWith('/c/nuk/orders/'))
    await page.getByRole('region', { name: 'Order details' }).getByText('Banana Bread: Keep cold').waitFor()
    await counter(saved, 'pay', 1)
    await counter(saved, 'ready', 2)
    await counter(saved, 'complete', 3)
  })

  it('Order again asks the customer to choose newly required add-ons before adding an item', async () => {
    const order = await placeOrder(seed.customers.followerA)
    await counter(order, 'pay', 1)
    await counter(order, 'ready', 2)
    await counter(order, 'complete', 3)
    const path = `/c/nuk/orders/${order.id}`
    const { page } = await signedIn(seed.customers.followerA, path)
    const menuUrl = url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`)
    // Change the menu seen by this shopper only. Other tests use the same seeded cafe.
    await page.route(menuUrl, async (route) => {
      const response = await route.fetch()
      const menu = await response.json() as PublicMenu
      const item = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)]).find(i => i.id === order.lines[0]!.itemId)!
      item.modifierGroups = [{
        id: crypto.randomUUID(),
        name: 'Milk',
        minSelect: 1,
        maxSelect: 1,
        modifiers: [{ id: crypto.randomUUID(), name: 'Whole milk', priceDeltaMinor: 0, isDefault: true }],
      }]
      await route.fulfill({ response, json: menu })
    }, { times: 1 })

    await button(page, 'Order again').click()
    await page.getByText('No items added to your order', { exact: true }).waitFor()
    await page.getByText('Choose add-ons again for Banana Bread.', { exact: true }).waitFor()
    expect(new URL(page.url()).pathname).toBe(path)
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await page.getByRole('article', { name: 'Banana Bread', exact: true }).getByRole('button', { name: 'Add Banana Bread to order' }).filter({ visible: true }).waitFor()
  })

  it('a completed order the owner refunded stays completed and says the money went back (D234)', async () => {
    const order = await placeOrder(seed.customers.followerD)
    await counter(order, 'pay', 1)
    await counter(order, 'ready', 2)
    await counter(order, 'complete', 3)
    // What the owner's refund writes on the payment (D233), by the cafe's owner.
    await sql('update counter_payments set return_method = \'khqr\', returned_at = ?, returned_by = (select id from user where email = \'e2e-admin@example.com\') where order_id = ?', [Date.now(), order.id])

    const { page, problems } = await signedIn(seed.customers.followerD, `/c/nuk/orders/${order.id}`, 390)
    await expect.poll(() => page.getByText(/^Picked up at /).isVisible()).toBe(true)
    await expect.poll(() => page.getByText(/^\$\d+\.\d{2} refunded by KHQR$/).isVisible()).toBe(true)
    expect(await page.getByText(/^The cafe returned your payment on \d{1,2} \w{3}, \d{1,2}:\d{2} [AP]M\.$/).isVisible()).toBe(true)
    expect(await page.getByText('Thanks for ordering. Enjoy!').count()).toBe(0)
    expect(problems).toEqual([])
  })

  it('keeps the order on screen while the connection drops, says so, and follows again once it\'s back (D150)', { timeout: 60_000 }, async () => {
    allowBrowserProblems(/request failed: GET \/api\/c\/nuk\/shop\/orders\/[\w-]+ \(net::ERR_FAILED\)/)
    const order = await placeOrder(seed.customers.followerD)
    const { page, problems } = await signedIn(seed.customers.followerD, `/c/nuk/orders/${order.id}`)
    await page.getByRole('heading', { name: `Your number ${number(order)}` }).waitFor()

    // The next reads fail as on a dropped Wi-Fi: the order stays, with why it may be old.
    const orderUrl = `${origin}/api/c/nuk/shop/orders/${order.id}`
    await page.route(orderUrl, route => route.abort())
    await expect.poll(() => page.getByText(/^Can't reach the cafe right now, trying again · Updated /).isVisible(), POLL).toBe(true)
    expect(await page.getByRole('heading', { name: `Your number ${number(order)}` }).isVisible()).toBe(true)
    expect(await page.getByText('Couldn\'t load this order').count()).toBe(0)

    // Back: polling never stopped, so the payment shows up by itself.
    await page.unroute(orderUrl)
    await counter(order, 'pay', 1)
    await expect.poll(() => page.getByText(PREPARING).isVisible(), POLL).toBe(true)
    expect(await page.getByText(/^Can't reach the cafe/).count()).toBe(0)
    expect(problems).toEqual([])
  })

  it('cancels while unpaid, from a dialog on a phone; Order again is offered, and Orders lists it under Earlier', async () => {
    const order = await placeOrder(seed.customers.followerB)
    const { page } = await signedIn(seed.customers.followerB, `/c/nuk/orders/${order.id}`, 390)

    await button(page, 'Cancel order').click()
    const sheet = page.getByRole('dialog', { name: `Cancel order ${number(order)}?` })
    await sheet.waitFor()
    await sheet.getByText('You haven\'t paid, so nothing is charged.').waitFor()
    await sheet.getByRole('button', { name: 'Cancel order' }).click()

    await expect.poll(() => page.getByText('You cancelled this order').isVisible()).toBe(true)
    await button(page, 'Order again').waitFor()
    expect(await page.getByRole('list', { name: 'Progress' }).count()).toBe(0)

    await page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' })
    await page.getByRole('heading', { name: 'Earlier' }).waitFor()
    const row = page.getByRole('link', { name: new RegExp(`^Order ${number(order)}, Cancelled: Banana Bread`) })
    await button(page, /^Order again/).first().waitFor()
    await row.waitFor()
    await row.click()
    await page.waitForURL(u => u.pathname === `/c/nuk/orders/${order.id}`)
  })

  it.each([390, 1440])('at %ipx Cancel order asks in the middle of the screen, and a quick second tap never cancels (D348)', async (width) => {
    const order = await placeOrder(seed.customers.followerB)
    const { page } = await signedIn(seed.customers.followerB, `/c/nuk/orders/${order.id}`, width)
    let sent = 0
    page.on('request', request => void (request.url().endsWith('/cancel') && sent++))
    const dialog = page.getByRole('dialog', { name: `Cancel order ${number(order)}?` })
    const red = dialog.getByRole('button', { name: 'Cancel order', exact: true })

    await button(page, 'Cancel order').click()
    await expect.poll(() => red.isEnabled()).toBe(true)
    const size = page.viewportSize()!
    // Once it has slid in.
    await expect.poll(async () => {
      const box = (await dialog.boundingBox())!
      return Math.max(Math.abs(box.x + box.width / 2 - size.width / 2), Math.abs(box.y + box.height / 2 - size.height / 2))
    }).toBeLessThan(10)
    expect(await dialog.getByRole('button').allInnerTexts()).toEqual(['Keep order', 'Cancel order'])
    const target = (await red.boundingBox())!

    // Back closes it, stays on the page, and the focus is where it was.
    await page.goBack()
    await dialog.waitFor({ state: 'hidden' })
    expect(new URL(page.url()).pathname).toBe(`/c/nuk/orders/${order.id}`)
    await expect.poll(() => button(page, 'Cancel order').evaluate(element => element === document.activeElement)).toBe(true)

    // The page's own button pressed twice: the question stays.
    await button(page, 'Cancel order').dblclick()
    await expect.poll(() => red.isEnabled()).toBe(true)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })

    // The red button lands under the finger that is still tapping. Timed in the page: a slow machine
    // mustn't tap later than a person would.
    const under = await button(page, 'Cancel order').evaluate(async (element: HTMLElement, [x, y]) => {
      element.click()
      await new Promise(resolve => setTimeout(resolve, 300))
      const hit = document.elementFromPoint(x!, y!)?.closest('button')
      hit?.click()
      return hit?.textContent?.trim()
    }, [target.x + target.width / 2, target.y + target.height / 2])
    expect(under).toBe('Cancel order')
    await page.waitForTimeout(300)
    expect(sent).toBe(0)
    await expect.poll(() => red.isEnabled()).toBe(true)
    await dialog.getByRole('button', { name: 'Keep order' }).click()
    await dialog.waitFor({ state: 'hidden' })
    await counter(order, 'cancel', 1)
  })

  it('at the day\'s limit of cancellations: says when it resets and who can still cancel, and the order stays (D325)', async () => {
    const customer = seed.customers.followerB
    const order = await placeOrder(customer)
    await sql(`insert into usage_daily (scope, scope_id, tenant_id, day, kind, count)
      select 'customer', user.id, organization.id, date('now', '+7 hours'), 'order_cancels', 5 from user, organization where user.email = ? and organization.slug = 'nuk'
      on conflict do update set count = 5`, [customer.email])
    try {
      const { page } = await signedIn(customer, `/c/nuk/orders/${order.id}`, 390)
      await button(page, 'Cancel order').click()
      const sheet = page.getByRole('dialog')
      await sheet.getByRole('button', { name: 'Cancel order', exact: true }).click()
      await sheet.getByText('You\'ve reached today\'s limit for cancelling orders at this cafe. It resets at midnight. The counter can still cancel this order for you.').waitFor()
      expect(await sheet.getByRole('button', { name: 'Try again' }).count()).toBe(0)
      await sheet.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: 'Close' }).click()
      await page.getByText(/^\s*Pay by /).waitFor()
      expect(await button(page, 'Cancel order').isVisible()).toBe(true)
    }
    finally {
      await sql('delete from usage_daily where scope_id = (select id from user where email = ?)', [customer.email])
      // The counter still cancels it.
      await counter(order, 'cancel', 1)
    }
  })

  it('a payment at the counter wins over the customer\'s cancel: the sheet says so and the page shows Preparing', async () => {
    const order = await placeOrder(seed.customers.followerB)
    const { page } = await signedIn(seed.customers.followerB, `/c/nuk/orders/${order.id}`)

    await button(page, 'Cancel order').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('heading', { name: `Cancel order ${number(order)}?` }).waitFor()
    await counter(order, 'pay', 1)
    await dialog.getByRole('button', { name: 'Cancel order' }).click()

    await expect.poll(() => dialog.getByText(`Order ${number(order)} is paid now, so it can't be cancelled here. Ask at the counter.`).isVisible()).toBe(true)
    await dialog.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: 'Close' }).click()
    await expect.poll(() => page.getByText(PREPARING).isVisible()).toBe(true)
    expect(await button(page, 'Cancel order').count()).toBe(0)
  })

  it.each(['paid', 'cancelled'] as const)('removes cancellation retry after tracking shows the order is %s', async (status) => {
    allowBrowserProblems(/request failed: POST \/api\/c\/nuk\/shop\/orders\/[\w-]+\/cancel \(net::ERR_FAILED\)/)
    const order = await placeOrder(seed.customers.followerB)
    const { page } = await signedIn(seed.customers.followerB, `/c/nuk/orders/${order.id}`, 390, page => page.clock.install())
    const orderUrl = url(`/api/c/nuk/shop/orders/${order.id}`)
    const sheet = page.getByRole('dialog')
    await button(page, 'Cancel order').click()
    await sheet.getByText('You haven\'t paid, so nothing is charged.').waitFor()

    // Keep the last unpaid read on screen until the client sees the missing cancel response.
    const unpaid = await page.request.get(orderUrl)
    expect(unpaid.ok()).toBe(true)
    await page.route(orderUrl, route => route.fulfill({ response: unpaid }))
    await page.route(`${orderUrl}/cancel`, async (route) => {
      if (status === 'cancelled') expect((await route.fetch()).status()).toBe(200)
      await route.abort()
    }, { times: 1 })
    await sheet.getByRole('button', { name: 'Cancel order', exact: true }).click()
    const retry = sheet.getByRole('button', { name: 'Try again', exact: true })
    await retry.waitFor()

    if (status === 'paid') await counter(order, 'pay', order.version)
    await page.unroute(orderUrl)
    await page.clock.runFor('00:11')
    await sheet.getByText(status === 'paid'
      ? `Order ${number(order)} is paid now, so it can't be cancelled here. Ask at the counter.`
      : `Order ${number(order)} is already cancelled.`).waitFor()
    expect(await retry.count()).toBe(0)
    expect(await sheet.getByRole('button', { name: 'Cancel order', exact: true }).count()).toBe(0)
    expect(await sheet.getByText('You haven\'t paid, so nothing is charged.').count()).toBe(0)
    await sheet.getByRole('button', { name: 'Close', exact: true }).filter({ hasText: 'Close' }).click()
    await page.getByText(status === 'paid' ? PREPARING : 'You cancelled this order').waitFor()
  })

  it('another customer\'s order is not found', async () => {
    const order = await placeOrder(seed.customers.followerA)
    const { page } = await signedIn(seed.customers.followerC, `/c/nuk/orders/${order.id}`)
    await expect.poll(() => page.getByText('We can’t find this order').isVisible()).toBe(true)
    expect(await page.getByRole('link', { name: 'See the menu' }).getAttribute('href')).toBe('/c/nuk')
  })
})

describe('a Telegram message when it\'s ready (D157)', () => {
  it('without a bot on the server, the order page offers nothing and a link is refused', async () => {
    const order = await placeOrder(seed.customers.followerB)
    const cookie = await apiSignIn(seed.customers.followerB)
    const status = await fetch(url(`/api/c/nuk/shop/orders/${order.id}/telegram`), { headers: { cookie } })
    expect(await status.json()).toEqual({ available: false, status: 'off' })
    expect((await send(`/api/c/nuk/shop/orders/${order.id}/telegram`, cookie, {})).status).toBe(404)

    const { page } = await signedIn(seed.customers.followerB, `/c/nuk/orders/${order.id}`)
    await page.getByRole('heading', { name: `Your number ${number(order)}` }).waitFor()
    await page.getByText(/^Pay \$\d+\.\d{2} at the counter$/).waitFor()
    expect(await page.getByText('Get a message when it\'s ready').count()).toBe(0)
  })

  it('with a bot: Message me on Telegram, Open Telegram, and the page says so once Start was tapped', { timeout: 60_000 }, async () => {
    const order = await placeOrder(seed.customers.followerB)
    // The e2e server has no bot: the browser's two requests are answered here, as a server with one would.
    let state: 'off' | 'waiting' | 'on' | 'sent' = 'off'
    const botUrl = 'https://t.me/nuk_cafe_bot?start=o_test-code'
    const { page, problems } = await signedIn(seed.customers.followerB, `/c/nuk/orders/${order.id}`, 390, async (page) => {
      await page.route(`**/api/c/nuk/shop/orders/${order.id}/telegram`, async (route) => {
        if (route.request().method() === 'POST') {
          state = 'waiting'
          await route.fulfill({ json: { available: true, status: 'waiting', url: botUrl } })
          return
        }
        await route.fulfill({ json: { available: true, status: state } })
      })
    })

    await page.getByText('Get a message when it\'s ready').waitFor()
    await button(page, 'Message me on Telegram').click()
    const open = page.getByRole('link', { name: 'Open Telegram' })
    await open.waitFor()
    expect(await open.getAttribute('href')).toBe(botUrl)
    expect(await open.getAttribute('target')).toBe('_blank')
    await page.getByText('Open Telegram, then tap Start').waitFor()

    // The customer taps Start in Telegram: the page reads it within a few seconds.
    state = 'on'
    await page.getByText('We\'ll message you on Telegram when it\'s ready.').waitFor({ timeout: 10_000 })
    expect(await open.count()).toBe(0)

    await counter(order, 'pay', 1)
    await counter(order, 'ready', 2)
    await page.getByText('Ready. Show this number at the counter').waitFor(POLL)
    expect(await page.getByText('We\'ll message you on Telegram when it\'s ready.').count()).toBe(0)
    // Delivery finishes after the order changed. The same visible tab must pick it up.
    state = 'sent'
    await page.getByText('Sent to your Telegram.').waitFor(POLL)
    expect(problems).toEqual([])
  })
})

describe('finding an order again', () => {
  it('the menu shows a bar for an order in progress, green when it\'s ready; the bottom bar says so too and opens Orders', { timeout: 60_000 }, async () => {
    const order = await placeOrder(seed.customers.followerC)
    const { page } = await signedIn(seed.customers.followerC, '/c/nuk', 390)

    const bar = page.getByRole('link', { name: new RegExp(`^Order ${number(order)} · Pay at the counter`) })
    await bar.waitFor()
    await counter(order, 'pay', 1)
    await counter(order, 'ready', 2)
    const ready = page.getByRole('link', { name: new RegExp(`^Order ${number(order)} is ready`) })
    await ready.waitFor(POLL)
    // The bottom bar's dot, in words (D341).
    const orders = page.getByRole('navigation', { name: 'Cafe' }).getByRole('link', { name: 'Orders' })
    expect(await orders.textContent()).toContain('an order is ready')
    await ready.click()
    await page.waitForURL(u => u.pathname === `/c/nuk/orders/${order.id}`)
    await page.getByText('Ready. Show this number at the counter').waitFor()

    await orders.click()
    await page.waitForURL(u => u.pathname === '/c/nuk/orders')
    await page.getByRole('heading', { name: 'In progress' }).waitFor()
    await page.getByRole('link', { name: `Order ${number(order)}, Ready` }).waitFor()
    await counter(order, 'complete', 3)
    await page.getByRole('link', { name: new RegExp(`^Order ${number(order)}, Completed: Banana Bread`) }).waitFor(POLL)
  })

  it('retries the same history pages after a failure and reconciles a completion between reads', async () => {
    const requested: number[] = []
    let offline = false
    let shifted = false
    let retrying = false
    const rows = Array.from({ length: 22 }, (_, index) => ({
      id: crypto.randomUUID(), pickupNumber: index + 1, branch: { id: seed.openBranchId, name: 'Cafe' },
      businessDate: '2026-12-18', status: 'completed', orderType: 'pickup', table: null, itemCount: 1,
      totalMinor: 350, placedAt: new Date().toISOString(), paymentDueAt: new Date().toISOString(),
    }))
    allowBrowserProblems(/request failed: GET \/api\/c\/nuk\/shop\/orders\?.* \(net::ERR_FAILED\)/)
    const { page } = await signedIn(seed.customers.followerC, '/c/nuk/orders', 390, async (browser) => {
      await browser.route(address => address.pathname === '/api/c/nuk/shop/orders', async (route) => {
        const pageNumber = Number(new URL(route.request().url()).searchParams.get('page'))
        requested.push(pageNumber)
        if (offline && pageNumber === 2) return route.abort()
        // Page two sees the older snapshot once. The new first row shifted every offset.
        const old = !retrying || (!shifted && pageNumber === 2)
        if (pageNumber === 2) shifted = true
        const history = old ? rows.slice(1) : rows
        const items = history.slice((pageNumber - 1) * 20, pageNumber * 20)
        await route.fulfill({ json: { inProgress: [], past: { items, page: pageNumber, pageSize: 20, total: history.length, totalPages: 2 } } })
      })
    })
    const more = button(page, 'Load more')
    await more.waitFor()
    offline = true
    await more.click()
    await page.getByText('Couldn\'t update your orders').waitFor()
    expect(await more.count()).toBe(0)
    const completed = page.getByRole('link', { name: /^Order \d+, Completed: 1 item,/ })
    expect(await completed.count()).toBe(20)
    offline = false
    retrying = true
    requested.length = 0
    await button(page, 'Retry').click()
    await expect.poll(() => completed.count()).toBe(22)
    expect(requested.sort((a, b) => a - b)).toEqual([1, 1, 2, 2])
    expect(await more.count()).toBe(0)
  })

  it('a signed-out visitor gets no bar and no orders request', async () => {
    const page = await createPage()
    await asNewVisitor(page)
    const requests: string[] = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname.startsWith('/api/c/nuk/shop/orders')) requests.push(request.url())
    })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await page.getByRole('heading', { name: 'Coffee', exact: true }).waitFor()
    await page.getByRole('link', { name: 'Sign in' }).first().waitFor()
    expect(requests).toEqual([])
  })

  it('signed out, Orders is empty, offers Sign in (coming back here) and goes back to the menu', async () => {
    const page = await createPage()
    await asNewVisitor(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' })

    // The same page at every width (D343).
    for (const width of [390, 1180]) {
      await page.setViewportSize({ width, height: 844 })
      await page.getByRole('heading', { level: 1, name: 'Orders', exact: true }).waitFor()
      await page.getByRole('heading', { level: 2, name: 'No orders yet' }).waitFor()
      expect(await page.getByRole('link', { name: 'See the menu' }).getAttribute('href')).toBe('/c/nuk')
    }

    await page.getByRole('main').getByRole('link', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(u => u.pathname === '/sign-in' && u.searchParams.get('redirect') === '/c/nuk/orders')
  })
})
