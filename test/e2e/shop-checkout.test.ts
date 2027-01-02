import type { Page } from 'playwright-core'
import type { NuxtPage } from '@nuxt/test-utils/e2e'
import { createPage, getBrowser, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { CheckoutQuote, Order } from '#shared/contracts/orders'
import type { SeedCustomer } from './support/seed'
import { e2eDatabase } from './support/database'
import { setupE2e } from './support/mock-api'
import { asNewVisitor, clientHeaders } from './support/client-address'
import { allowBrowserProblems } from './support/browser-problems'

await setupE2e()

// Review order and Order placed (step 6.2b, D100) against the e2e server's seeded database
// (support/seed.ts): the real quote, the real order placement, real sessions. Each test places its
// orders as its own customer (a customer may have 2 unpaid orders at a time). Prices and tables are
// changed in the database while a page is open, as the admin would.

const seed = inject('shopSeed')

/** Opens a page; collects errors, and Vue's "Hydration completed but contains mismatches". */
async function open(path: string, width = 1440) {
  const page = await createPage()
  await asNewVisitor(page)
  const problems: string[] = []
  // Hydration is the shared check's (D251, support/browser-problems.ts): it names the element.
  page.on('console', (message) => {
    if (message.type() === 'error' && !/hydration/i.test(message.text())) problems.push(`${message.text()} ${message.location().url}`)
  })
  page.on('pageerror', error => problems.push(error.message))
  await page.setViewportSize({ width, height: width < 640 ? 844 : 900 })
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, problems }
}

const visible = (locator: ReturnType<Page['getByRole']>) => locator.filter({ visible: true })
const button = (page: Page, name: string | RegExp) => visible(page.getByRole('button', { name, exact: typeof name === 'string' }))
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })
const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true })
const at = (path: string) => (u: URL) => u.pathname === path
const onOrderPage = (u: URL) => u.pathname.startsWith('/c/nuk/orders/')

async function addToOrder(page: Page, name: string) {
  await heading(page, 'Coffee').waitFor()
  await visible(card(page, name).getByRole('button', { name: `Add ${name} to order` })).click()
  // The round button carries the count (D343).
  await card(page, name).getByRole('button', { name: `Change quantity of ${name}, 1 in order` }).waitFor()
}

async function signIn(page: Page, customer: Pick<SeedCustomer, 'email' | 'password'>) {
  await page.getByLabel('Email').fill(customer.email)
  await page.getByLabel('Password', { exact: true }).fill(customer.password)
  await button(page, 'Sign in').click()
}

/** Signs in from the sign-in page and comes back to the menu. */
async function signedIn(customer: SeedCustomer, width = 1440) {
  // From the cafe's menu, as customers arrive: the account pages name no cafe of their own (D221).
  const opened = await open('/sign-in?redirect=/c/nuk', width)
  await signIn(opened.page, customer)
  await opened.page.waitForURL(at('/c/nuk'))
  return opened
}

async function reviewOrder(page: NuxtPage) {
  await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
  await heading(page, 'Your order').waitFor()
}

async function sql(statement: string, args: (string | number)[] = []) {
  const client = e2eDatabase(seed.dbFile)
  try {
    await client.execute({ sql: statement, args })
  }
  finally {
    client.close()
  }
}

const storedCarts = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('nuk-cafe:cart') ?? '{}') as Record<string, unknown[]>)

/** This browser's session ends on the server, as an expiry does; the browser isn't told. */
async function endSession(page: Page) {
  const cookie = (await page.context().cookies()).find(c => c.name.endsWith('session_token'))!
  await sql('delete from session where token = ?', [decodeURIComponent(cookie.value).split('.')[0]!])
}

const setMuffinPrice = (price: number) => sql(
  'update menu_item_variations set price_minor = ? where item_id in (select id from menu_items where name = ?)',
  [price, 'Blueberry Muffin'],
)

describe('placing an order', () => {
  it('rechecks stock on an open review and keeps the guest draft through restocking', { timeout: 60_000 }, async () => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await page.clock.install()
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Stock check')
    const place = button(page, 'Place order $2.25')
    await place.waitFor()
    // Only this tab sees the stock change. Other suites also buy this item.
    await page.route('**/api/c/nuk/public/checkout/quote', async (route) => {
      const response = await route.fetch()
      const quote = await response.json() as CheckoutQuote
      const lines = quote.lines.map(line => ({
        ...line, unitPriceMinor: null, totalMinor: null, problem: { code: 'SOLD_OUT', message: 'Sold out.' },
      }))
      await route.fulfill({ response, json: { ...quote, lines, orderable: false, subtotalMinor: 0, totalMinor: 0 } })
    }, { times: 1 })
    await page.clock.runFor('01:01')
    await page.getByText('Sold out.', { exact: true }).first().waitFor()
    expect(await button(page, /^Place order/).isDisabled()).toBe(true)
    await page.clock.runFor('01:01')
    await expect.poll(() => place.isEnabled()).toBe(true)
    expect(await page.getByLabel('Name (optional)').inputValue()).toBe('Stock check')
  })

  it.each(['guest', 'customer'] as const)('recovers a %s order after a lost reply and reload', async (buyer) => {
    const { page } = buyer === 'guest' ? await open('/c/nuk') : await signedIn(seed.customers.applicant)
    await addToOrder(page, buyer === 'guest' ? 'Banana Bread' : 'Blueberry Muffin')
    await reviewOrder(page)
    if (buyer === 'guest') await page.getByLabel('Name (optional)').fill('Lost reply guest')

    allowBrowserProblems(/POST \/api\/c\/nuk\/shop\/orders → 503/)
    let first: Order | undefined
    let firstKey: string | undefined
    let firstPrices: number[] | undefined
    await page.route('**/api/c/nuk/shop/orders', async (route) => {
      firstKey = route.request().headers()['idempotency-key']
      firstPrices = route.request().postDataJSON().expectedUnitPricesMinor
      const response = await route.fetch()
      expect(response.status()).toBe(201)
      first = await response.json() as Order
      await route.fulfill({ status: 503, json: { statusCode: 503, message: 'Service unavailable' } })
    }, { times: 1 })
    const place = button(page, buyer === 'guest' ? 'Place order $2.25' : 'Place order $2.00')
    await place.click()
    await page.getByText(/couldn't confirm your order/i).waitFor()
    expect(first?.id).toBeTruthy()
    expect(firstPrices).toEqual([buyer === 'guest' ? 225 : 200])

    // Also verify replay after a fresh quote reads a price changed since the real commit.
    if (buyer === 'customer') await setMuffinPrice(250)
    else {
      allowBrowserProblems(/POST \/api\/c\/nuk\/public\/checkout\/quote → 503/)
      await page.route('**/api/c/nuk/public/checkout/quote', route => route.fulfill({
        status: 503, json: { statusCode: 503, message: 'Service unavailable' },
      }), { times: 1 })
    }
    try {
      await page.reload({ waitUntil: 'domcontentloaded' })
      let retryPlace = button(page, buyer === 'guest' ? 'Retry order' : 'Place order $2.50')
      await retryPlace.waitFor()
      if (buyer === 'guest') {
        await expect.poll(() => page.getByLabel('Name (optional)').inputValue()).toBe('Lost reply guest')
        await button(page, 'Add a note').click()
        const note = page.getByLabel('Note for Banana Bread')
        await note.fill('Changed while prices are unavailable')
        await expect.poll(() => retryPlace.count()).toBe(0)
        expect(await button(page, 'Place order').isDisabled()).toBe(true)
        const recovery = page.getByRole('alert').filter({ hasText: 'Check Your orders for your earlier order.' })
        await recovery.getByRole('link', { name: 'Your orders' }).waitFor()
        await button(page, 'Retry prices').click()
        retryPlace = button(page, 'Place order $2.25')
        await retryPlace.waitFor()
        expect(await retryPlace.isDisabled()).toBe(true)

        // Restoring the sent details offers recovery, even after prices returned successfully.
        await note.fill('')
        await expect.poll(() => retryPlace.isEnabled()).toBe(true)
      }
      const retry = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/c/nuk/shop/orders')
      await retryPlace.click()
      const response = await retry
      await page.waitForURL(onOrderPage)

      const client = e2eDatabase(seed.dbFile)
      try {
        const { rows } = await client.execute({
          sql: 'select id from orders where (tenant_id, customer_id) = (select tenant_id, customer_id from orders where id = ?)',
          args: [first!.id],
        })
        expect({ status: response.status(), path: new URL(page.url()).pathname, ids: rows.map(row => row.id) }).toEqual({
          status: 200, path: `/c/nuk/orders/${first!.id}`, ids: [first!.id],
        })
        expect(response.request().headers()['idempotency-key']).toBe(firstKey)
        expect(response.request().postDataJSON().expectedUnitPricesMinor).toEqual(firstPrices)
        expect((await response.json() as Order).totalMinor).toBe(first!.totalMinor)
      }
      finally {
        client.close()
      }
    }
    finally {
      if (buyer === 'customer') await setMuffinPrice(200)
    }

    if (buyer === 'guest') {
      await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
      await addToOrder(page, 'Banana Bread')
      await reviewOrder(page)
      const newOrder = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/c/nuk/shop/orders')
      await place.click()
      const created = await newOrder
      expect(created.status()).toBe(201)
      expect(created.request().headers()['idempotency-key']).not.toBe(firstKey)
      expect((await created.json() as Order).id).not.toBe(first!.id)
      await page.waitForURL(onOrderPage)
    }
  })

  it.each(['same price', 'changed price'] as const)('blocks placement after an expired quote fails to refresh (%s)', async (price) => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Blueberry Muffin')
    const quotePath = '**/api/c/nuk/public/checkout/quote'
    let quotes = 0
    await page.route(quotePath, async (route) => {
      quotes++
      if (quotes === 1) {
        const response = await route.fetch()
        const quote = await response.json()
        await route.fulfill({ response, json: { ...quote, expiresAt: '2000-01-01T00:00:00Z' } })
      }
      else if (quotes === 2) {
        await route.fulfill({ status: 503, json: { statusCode: 503, message: 'Service unavailable' } })
      }
      else {
        await route.continue()
      }
    })
    allowBrowserProblems(/POST \/api\/c\/nuk\/public\/checkout\/quote → 503/)
    const placements: string[] = []
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname === '/api/c/nuk/shop/orders') placements.push(request.url())
    })

    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Fresh quote guest')
    const place = button(page, 'Place order $2.00')
    await place.click()
    await page.getByText(/couldn't check the prices/i).waitFor()
    expect(placements).toHaveLength(0)
    await page.getByRole('listitem', { name: 'Blueberry Muffin' }).waitFor()

    if (price === 'changed price') await setMuffinPrice(250)
    try {
      await place.evaluate((element) => {
        const button = element as HTMLButtonElement
        button.click()
        button.click()
      })
      if (price === 'changed price') {
        await page.getByText('Prices have changed', { exact: true }).waitFor()
        expect(placements).toHaveLength(0)
        await button(page, 'Place order $2.50').click()
      }
      await page.waitForURL(onOrderPage)
      expect(quotes).toBe(3)
      expect(placements).toHaveLength(1)
    }
    finally {
      if (price === 'changed price') await setMuffinPrice(200)
    }
  })

  it('shows the quote rate-limit wait and lets the customer retry prices when it ends', async () => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await page.route('**/api/c/nuk/public/checkout/quote', route => route.fulfill({
      status: 429,
      headers: { 'Retry-After': '3' },
      json: { statusCode: 429, data: { code: 'RATE_LIMITED' } },
    }), { times: 1 })
    await reviewOrder(page)
    await page.getByText(/try again in [123] seconds?\./i).waitFor()
    const retry = button(page, 'Retry prices')
    expect(await retry.isDisabled()).toBe(true)
    await page.getByText('You can try again now.').waitFor()
    await retry.click()
    await button(page, 'Place order $2.25').waitFor()
  })

  it.each([429, 422] as const)('gives a %s placement a distinct recovery action without resubmitting', async (status) => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Recovery guest')
    const keys: string[] = []
    await page.route('**/api/c/nuk/shop/orders', async (route) => {
      keys.push(route.request().headers()['idempotency-key']!)
      if (keys.length > 1) return route.continue()
      await route.fulfill({
        status,
        headers: status === 429 ? { 'Retry-After': '3' } : {},
        json: { statusCode: status, data: { code: status === 429 ? 'RATE_LIMITED' : 'IDEMPOTENCY_MISMATCH' } },
      })
    })
    const place = button(page, 'Place order $2.25')
    await place.click()

    if (status === 429) {
      await page.getByText(/try again in [123] seconds?\./i).waitFor()
      expect(await button(page, 'Try again').isDisabled()).toBe(true)
      await page.getByText('You can try again now.').waitFor()
      expect(keys).toHaveLength(1)
      await button(page, 'Try again').click()
      await page.waitForURL(onOrderPage)
      expect(keys).toEqual([keys[0], keys[0]])
    }
    else {
      const alert = page.getByRole('alert').filter({ hasText: 'Check Your orders' })
      await alert.getByRole('link', { name: 'Your orders' }).waitFor()
      expect(await place.isDisabled()).toBe(true)
      expect(keys).toHaveLength(1)
      const stored = await page.evaluate(() => sessionStorage.getItem('nuk-cafe:checkout-attempt'))
      expect(stored).toContain(keys[0])
      await alert.getByRole('link', { name: 'Your orders' }).click()
      await page.waitForURL(at('/c/nuk/orders'))
      expect(keys).toHaveLength(1)
    }
  })

  it('at the day\'s limit: says when it resets and that the counter can help, and keeps the cart and the name (D325)', async () => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    const name = page.getByLabel('Name (optional)')
    await name.fill('Limit guest')
    // The guest exists once their session does: use up their day just before the order arrives.
    let used = false
    await page.route('**/api/c/nuk/shop/orders', async (route) => {
      if (!used) {
        used = true
        const cookie = (await page.context().cookies()).find(({ name }) => name.endsWith('session_token'))
        await sql(`insert into usage_daily (scope, scope_id, tenant_id, day, kind, count)
          select 'customer', session.user_id, organization.id, date('now', '+7 hours'), 'orders', 20 from session, organization
          where organization.slug = 'nuk' and session.token = ?`, [decodeURIComponent(cookie!.value).split('.')[0]!])
      }
      await route.continue()
    })
    const place = button(page, 'Place order $2.25')
    await place.click()
    await page.getByRole('alert').getByText('You\'ve reached today\'s limit for online orders at this cafe. It resets at midnight. The counter can still help you.').waitFor()
    expect(await button(page, 'Try again').count()).toBe(0)
    expect(await name.inputValue()).toBe('Limit guest')
    await page.getByRole('listitem', { name: 'Banana Bread' }).waitFor()
    // Nothing was placed, so nothing asks about an earlier order after loading the page again.
    await reviewOrder(page)
    await place.waitFor()
    expect(await page.getByText('Check Your orders for your earlier order.').count()).toBe(0)
  })

  it('without a confirmed email at a full branch: says so and offers to confirm it, and keeps the cart (D333)', async () => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Full branch')
    await page.route('**/api/c/nuk/shop/orders', route => route.fulfill({ status: 409, json: { data: { code: 'EMAIL_NOT_CONFIRMED', message: 'This branch has many unpaid orders waiting right now. Confirm your email to place yours, or order at the counter.' } } }))
    await button(page, 'Place order $2.25').click()
    const alert = page.getByRole('alert').filter({ hasText: 'Confirm your email to place yours, or order at the counter.' })
    expect(await alert.getByRole('link', { name: 'Confirm email' }).getAttribute('href')).toMatch(/^\/verify-email\?/)
    await page.getByRole('listitem', { name: 'Banana Bread' }).waitFor()
  })

  it('gives changed guest input a new key, keeps the warning when the buyer signs in, and forgets it at sign-out', async () => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    const place = button(page, 'Place order $2.25')
    const name = page.getByLabel('Name (optional)')
    const stored = () => page.evaluate(() => sessionStorage.getItem('nuk-cafe:checkout-attempt'))
    const keys: string[] = []
    allowBrowserProblems(/POST \/api\/c\/nuk\/shop\/orders → 503/)
    await page.route('**/api/c/nuk/shop/orders', async (route) => {
      keys.push(route.request().headers()['idempotency-key']!)
      await route.fulfill({ status: 503, json: { statusCode: 503, message: 'Service unavailable' } })
    })

    await name.fill('Retry original name')
    await button(page, 'Add a note').click()
    await page.getByLabel('Note for Banana Bread').fill('Keep this note out of recovery storage')
    await place.click()
    await page.getByText(/couldn't confirm your order/i).waitFor()
    expect(await stored()).not.toMatch(/Retry original name|Keep this note/)

    await name.fill('Retry changed name')
    const alert = page.getByRole('alert').filter({ hasText: 'Check Your orders for your earlier order.' })
    await alert.getByRole('link', { name: 'Your orders' }).waitFor()
    expect(await place.isDisabled()).toBe(true)
    expect(keys).toHaveLength(1)

    await alert.getByRole('button', { name: 'Continue with a new order' }).click()
    expect(keys).toHaveLength(1)
    await expect.poll(() => place.isEnabled()).toBe(true)

    // Approval belongs to the details that were reviewed. Editing them asks again.
    await name.fill('Another changed name')
    await alert.getByRole('link', { name: 'Your orders' }).waitFor()
    expect(await place.isDisabled()).toBe(true)
    await alert.getByRole('button', { name: 'Continue with a new order' }).click()
    await place.click()
    await expect.poll(() => keys.length).toBe(2)
    await page.getByText(/couldn't confirm your order/i).waitFor()
    await expect.poll(() => place.isEnabled()).toBe(true)
    expect(keys[1]).not.toBe(keys[0])
    expect(await stored()).toContain(keys[1])

    await page.getByRole('link', { name: 'Have an account? Sign in' }).click()
    await page.waitForURL(at('/sign-in'))
    await signIn(page, seed.customers.applicant)
    await page.waitForURL(at('/c/nuk/checkout'))
    // The guest's order may already be at the counter: the account is asked before a second one.
    await alert.getByRole('link', { name: 'Your orders' }).waitFor()
    expect(await place.isDisabled()).toBe(true)
    expect(await stored()).toContain(keys[1])

    // The next person in this browser sees nothing of it.
    await button(page, /^TN, account/).click()
    await button(page, 'Sign out').click()
    await expect.poll(stored).toBeNull()
    await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
    await page.getByRole('link', { name: 'Sign in' }).first().waitFor()
    expect(await alert.count()).toBe(0)
  })

  it('a guest whose order was saved without an answer signs up: no second order without a warning', async () => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Uncertain guest')
    allowBrowserProblems(/POST \/api\/c\/nuk\/shop\/orders → 503/)
    const keys: string[] = []
    await page.route('**/api/c/nuk/shop/orders', async (route) => {
      keys.push(route.request().headers()['idempotency-key']!)
      if (keys.length > 1) return route.continue()
      expect((await route.fetch()).status()).toBe(201)
      await route.fulfill({ status: 503, json: { statusCode: 503, message: 'Service unavailable' } })
    })
    const place = button(page, 'Place order $2.25')
    await place.click()
    await page.getByText(/couldn't confirm your order/i).waitFor()

    await page.getByRole('link', { name: 'Have an account? Sign in' }).click()
    await page.waitForURL(at('/sign-in'))
    await page.getByRole('link', { name: 'Create an account' }).click()
    await page.waitForURL(at('/sign-up'))
    await page.getByLabel('Name').fill('Uncertain Buyer')
    await page.getByLabel('Email').fill(`uncertain-${crypto.randomUUID()}@example.com`)
    await page.getByLabel('Password', { exact: true }).fill('long-enough-password-90')
    await button(page, 'Create account').click()
    await page.waitForURL(at('/verify-email'))
    // Also after a full page load.
    await reviewOrder(page)

    const alert = page.getByRole('alert').filter({ hasText: 'Check Your orders for your earlier order.' })
    await alert.waitFor()
    await alert.getByText('Add it to your account above to see it in Your orders').waitFor()
    await page.getByText('Add 1 order from this device to your account?').waitFor()
    expect(await place.isDisabled()).toBe(true)
    expect(keys).toHaveLength(1)
    await alert.getByRole('button', { name: 'Continue with a new order' }).click()
    await expect.poll(() => place.isEnabled()).toBe(true)
    await place.click()
    await page.waitForURL(onOrderPage)
    expect(new Set(keys).size).toBe(2)
  })

  it('reveals a note added in another tab while checkout is already open', async () => {
    const { page: menu } = await open('/c/nuk')
    await addToOrder(menu, 'Banana Bread')
    // Nuxt's createPage owns a single-page context. Open both checkout tabs in a shared one.
    const context = await (await getBrowser()).newContext({
      extraHTTPHeaders: clientHeaders(),
      storageState: await menu.context().storageState(),
    })
    try {
      const page = await context.newPage()
      await page.goto(url('/c/nuk/checkout'))
      await button(page, 'Add a note').waitFor()
      const other = await context.newPage()
      await other.goto(url('/c/nuk/checkout'))
      await button(other, 'Add a note').click()
      await other.getByLabel('Note for Banana Bread').fill('Keep cold')
      const note = page.getByLabel('Note for Banana Bread')
      await expect.poll(() => note.isVisible()).toBe(true)
      expect(await note.inputValue()).toBe('Keep cold')
      await note.fill('')
      await note.fill('Toast lightly')
      await expect.poll(() => other.getByLabel('Note for Banana Bread').inputValue()).toBe('Toast lightly')
    }
    finally {
      await context.close()
    }
  })

  it('signed out: Your order asks only for a name, and it\'s optional; Place order places it as a guest with a note, and the order page shows the number (D156)', async () => {
    const { page, problems } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await page.getByRole('complementary', { name: 'Your order' }).getByRole('link', { name: 'Review order' }).click()
    await page.waitForURL(at('/c/nuk/checkout'))
    await heading(page, 'Your order').waitFor({ timeout: 8000 })
    await page.getByText('Pickup at Riverside').waitFor({ timeout: 8000 })
    await page.getByText('No account needed.').waitFor({ timeout: 8000 })

    await page.getByLabel('Name (optional)').fill('Srey Neang')
    await button(page, 'Add a note').click()
    await page.getByLabel('Note for Banana Bread').fill('Warm it up, please')
    await page.getByText('18/140').waitFor({ timeout: 8000 })
    await button(page, 'Place order $2.25').click()

    await page.waitForURL(onOrderPage)
    const orderPath = new URL(page.url()).pathname
    await page.getByRole('heading', { name: /^Your number \d{3}$/ }).waitFor({ timeout: 8000 })
    await page.getByText(/^Pay \$\d+\.\d{2} at the counter$/).waitFor({ timeout: 8000 })
    await page.getByText('Show this number to the cashier to start your order.').waitFor({ timeout: 8000 })
    // Tracking (6.5b, D114): the time to pay and the minutes left.
    await page.getByText(/^Pay at the counter by \d{1,2}:\d{2}\s[AP]M, or the order is cancelled\.$/).waitFor({ timeout: 8000 })
    await page.getByText(/^(29|30) min left to pay$/).waitFor({ timeout: 8000 })
    expect(Number(await page.getByRole('progressbar', { name: 'Time left to pay' }).getAttribute('aria-valuenow', { timeout: 8000 }))).toBeGreaterThanOrEqual(29)
    const summary = page.getByRole('list', { name: 'Order summary' })
    await summary.getByText('1 × Banana Bread').waitFor({ timeout: 8000 })
    await summary.getByText('Warm it up, please').waitFor({ timeout: 8000 })
    expect(await page.getByRole('region', { name: 'Order details' }).textContent()).toMatch(/Order type\s*Pickup.*Branch\s*Riverside/)

    // The order was sent: nothing is left to review, even after a reload of the order page.
    await page.goto(page.url(), { waitUntil: 'hydration' })
    await page.getByText(/^Pay \$\d+\.\d{2} at the counter$/).waitFor({ timeout: 8000 })
    await reviewOrder(page)
    await page.getByText('Your order is empty').waitFor({ timeout: 8000 })

    // The guest's orders are theirs on this device, said so on Your orders.
    await page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' })
    await page.getByText('Your orders are kept on this device').waitFor({ timeout: 8000 })
    await page.locator(`a[href="${orderPath}"]`).first().waitFor({ timeout: 8000 })
    expect(problems).toEqual([])
  })

  it('a guest is asked for their name once: the next order fills it in', async () => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Dina')
    await button(page, 'Place order $2.25').click()
    await page.waitForURL(onOrderPage)

    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await expect.poll(() => page.getByLabel('Name (optional)').inputValue()).toBe('Dina')
  })

  it('an account: "Have an account? Sign in" comes back to Review order, which then asks no name', async () => {
    const { page, problems } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await page.getByRole('link', { name: 'Have an account? Sign in' }).click()
    await page.waitForURL(at('/sign-in'))
    await signIn(page, seed.customers.shopperA)
    await page.waitForURL(at('/c/nuk/checkout'))
    await button(page, 'Place order $2.25').waitFor()
    expect(await page.getByLabel('Name (optional)').count()).toBe(0)
    await button(page, 'Place order $2.25').click()
    await page.waitForURL(onOrderPage)
    await page.getByText(/^Pay \$\d+\.\d{2} at the counter$/).waitFor()
    expect(problems).toEqual([])
  })

  it('a reload shows one skeleton until the account is known: an account never sees "Your name" or an empty order', async () => {
    const { page, problems } = await signedIn(seed.customers.shopperA)
    await addToOrder(page, 'Banana Bread')
    let answer!: () => void
    const held = new Promise<void>(resolve => (answer = resolve))
    await page.route('**/api/c/nuk/shop/me', async (route) => {
      await held
      await route.continue()
    })
    // The prices answer while the account is held: the page still waits for it.
    const priced = page.waitForResponse(response => response.url().includes('/public/checkout/quote'))
    await reviewOrder(page)
    await priced
    await page.getByRole('status', { name: 'Loading your order' }).waitFor()
    expect(await page.getByLabel('Name (optional)').count()).toBe(0)
    expect(await page.getByText('Your order is empty').count()).toBe(0)
    expect(await page.getByText(/^Pickup/).count()).toBe(0)

    answer()
    await button(page, 'Place order $2.25').waitFor()
    await page.getByText('Pickup at Riverside').waitFor()
    expect(await page.getByLabel('Name (optional)').count()).toBe(0)
    expect(problems).toEqual([])
  })

  it('a changed quantity: Place order shows a spinner while the order is priced again, never only greyed out', async () => {
    const { page, problems } = await signedIn(seed.customers.shopperA)
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await button(page, 'Place order $2.25').waitFor()
    let answer!: () => void
    const held = new Promise<void>(resolve => (answer = resolve))
    await page.route('**/checkout/quote', async (route) => {
      await held
      await route.continue()
    })

    await page.getByRole('listitem', { name: 'Banana Bread' }).getByRole('button', { name: 'Increase quantity of Banana Bread' }).click()
    const place = button(page, /^Place order/)
    await expect.poll(() => place.locator('[data-slot="leadingIcon"]').count()).toBe(1)
    expect(await place.isDisabled()).toBe(true)

    answer()
    await expect.poll(() => place.locator('[data-slot="leadingIcon"]').count()).toBe(0)
    expect(await place.isEnabled()).toBe(true)
    expect(await place.textContent()).not.toContain('$2.25')
    expect(problems).toEqual([])
  })

  it('an account whose email isn\'t verified orders straight away (D156)', async () => {
    const { page } = await signedIn(seed.customers.shopperUnverified)
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await button(page, 'Place order $2.25').click()
    await page.waitForURL(onOrderPage)
    await page.getByText(/^Pay \$\d+\.\d{2} at the counter$/).waitFor()
  })

  /** Orders Banana Bread as a guest; resolves to the order's path. */
  async function orderAsGuest(page: NuxtPage, name: string) {
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill(name)
    await button(page, 'Place order $2.25').click()
    await page.waitForURL(onOrderPage)
    return new URL(page.url()).pathname
  }
  const question = (page: Page) => page.getByRole('region', { name: 'Orders from this device' })

  it('a guest who signs in is asked first, and finds their order in the account after a yes (D156, D317)', async () => {
    const { page, problems } = await open('/c/nuk')
    const orderPath = await orderAsGuest(page, 'Dalin')

    await page.goto(url('/sign-in?redirect=/c/nuk'), { waitUntil: 'hydration' })
    await signIn(page, seed.customers.guestLinker)
    await page.waitForURL(at('/c/nuk'), { timeout: 8000 })
    await question(page).getByText('Add 1 order from this device to your account?').waitFor()
    // Not answered: nothing has moved, also after a reload on another page.
    await page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' })
    await question(page).waitFor()
    expect(await page.locator(`a[href="${orderPath}"]`).count()).toBe(0)

    await question(page).getByRole('button', { name: 'Add to my account' }).click()
    await page.locator(`a[href="${orderPath}"]`).first().waitFor({ timeout: 8000 })
    await expect.poll(() => question(page).count()).toBe(0)
    await page.goto(url(orderPath), { waitUntil: 'hydration' })
    await page.getByText(/^Pay \$\d+\.\d{2} at the counter$/).waitFor({ timeout: 8000 })
    expect(await question(page).count()).toBe(0)
    expect(problems).toEqual([])
  })

  it('No leaves the guest\'s order out of the account, and the question doesn\'t come back (D317)', async () => {
    const { page } = await open('/c/nuk')
    const orderPath = await orderAsGuest(page, 'Someone else')
    await page.goto(url('/sign-in?redirect=/c/nuk/orders'), { waitUntil: 'hydration' })
    await signIn(page, seed.customers.guestLinker)
    await page.waitForURL(at('/c/nuk/orders'))
    await question(page).getByRole('button', { name: 'No', exact: true }).click()
    await expect.poll(() => question(page).count()).toBe(0)
    await page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' })
    await heading(page, 'Your orders').waitFor()
    await page.getByRole('button', { name: /account:/ }).waitFor()
    expect(await question(page).count()).toBe(0)
    expect(await page.locator(`a[href="${orderPath}"]`).count()).toBe(0)
  })

  it('signing out empties every cafe\'s cart and every account\'s, in the other tabs too (D317)', async () => {
    const { page } = await signedIn(seed.customers.shopperB)
    await addToOrder(page, 'Banana Bread')
    await page.evaluate(() => {
      const kept = JSON.parse(localStorage.getItem('nuk-cafe:cart')!) as Record<string, unknown>
      const [lines] = Object.values(kept)
      localStorage.setItem('nuk-cafe:cart', JSON.stringify({ ...kept, 'branch-of-another-cafe': lines, 'someone-else/branch': lines }))
    })
    await reviewOrder(page)
    await button(page, 'Place order $2.25').waitFor()
    const [other] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void window.open('/c/nuk/checkout'))])
    await button(other, 'Place order $2.25').waitFor()

    await button(page, /account:/).click()
    await button(page, 'Sign out').click()
    await heading(page, 'Your order is empty').waitFor()
    await heading(other, 'Your order is empty').waitFor()
    expect(await storedCarts(page)).toEqual({})
  })

  it('a sign-in that ended keeps its cart for that account only: not for the next visitor or account (D334)', { timeout: 90_000 }, async () => {
    const { page } = await signedIn(seed.customers.shopperB, 390)
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await button(page, 'Add a note').click()
    await page.getByLabel('Note for Banana Bread').fill('For Chenda')
    await expect.poll(async () => JSON.stringify(await storedCarts(page))).toContain('For Chenda')
    // A reload keeps it.
    await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
    await button(page, 'Place order $2.25').waitFor()

    await endSession(page)
    await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
    await heading(page, 'Your order is empty').waitFor()
    await page.getByText('Items added while signed in are kept for that account.', { exact: false }).waitFor()
    expect(await page.getByText('Banana Bread').count()).toBe(0)
    expect(await page.getByLabel('Note for Banana Bread').count()).toBe(0)

    // The next visitor's own order goes with them into the account they sign in to, alone.
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await addToOrder(page, 'Blueberry Muffin')
    await page.goto(url('/sign-in?redirect=/c/nuk/checkout'), { waitUntil: 'hydration' })
    await signIn(page, seed.customers.shopperA)
    await page.waitForURL(at('/c/nuk/checkout'))
    await page.getByRole('list', { name: 'Your order' }).getByText('Blueberry Muffin', { exact: true }).first().waitFor()
    expect(await page.getByText('Banana Bread').count()).toBe(0)

    // The first customer finds theirs again, and not the other account's.
    await endSession(page)
    await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
    await page.getByRole('main').getByRole('link', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(at('/sign-in'))
    await signIn(page, seed.customers.shopperB)
    await page.waitForURL(at('/c/nuk/checkout'))
    await expect.poll(() => page.getByLabel('Note for Banana Bread').inputValue()).toBe('For Chenda')
    expect(await page.getByText('Blueberry Muffin').count()).toBe(0)
  })

  it('a session that ends while checkout is open: the order waits for its account, and is placed after signing in again', async () => {
    allowBrowserProblems(/\/api\/.* → 401/)
    const { page } = await signedIn(seed.customers.shopperB)
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await button(page, 'Place order $2.25').waitFor()

    await endSession(page)
    await button(page, 'Place order $2.25').click()
    await heading(page, 'Your order is empty').waitFor({ timeout: 10_000 })
    await page.getByRole('main').getByRole('link', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(at('/sign-in'))
    await signIn(page, seed.customers.shopperB)
    await page.waitForURL(at('/c/nuk/checkout'))
    await button(page, 'Place order $2.25').click()
    await page.waitForURL(onOrderPage)
  })

  it('a counter sign-in on the guest\'s device never asks (D317)', async () => {
    const { page } = await open('/c/nuk')
    await orderAsGuest(page, 'Guest at the counter')
    await page.goto(url('/c/nuk/counter/sign-in'), { waitUntil: 'hydration' })
    await signIn(page, seed.customers.cashier)
    await page.waitForURL(at('/c/nuk/counter'))
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: /account:/ }).waitFor()
    expect(await question(page).count()).toBe(0)
  })

  it('"Not you?" clears the guest from this device, in its other tabs too (D317)', async () => {
    const { page } = await open('/c/nuk')
    const orderPath = await orderAsGuest(page, 'Bopha')
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await expect.poll(() => page.getByLabel('Name (optional)').inputValue()).toBe('Bopha')
    const [other] = await Promise.all([page.waitForEvent('popup'), page.evaluate(() => void window.open('/c/nuk/checkout'))])
    await expect.poll(() => other.getByLabel('Name (optional)').inputValue()).toBe('Bopha')

    await button(page, 'Not you?').click()
    await button(page, 'Clear device').click()
    await page.waitForURL(at('/c/nuk'))
    await other.getByText('Your order is empty').waitFor()
    expect(await page.evaluate(() => localStorage.getItem('nuk-cafe:cart'))).toBe('{}')

    // The next person starts with nothing: no name, no order of the earlier guest.
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    expect(await page.getByLabel('Name (optional)').inputValue()).toBe('')
    expect(await button(page, 'Not you?').count()).toBe(0)
    await page.goto(url(orderPath), { waitUntil: 'hydration' })
    await page.getByText('Sign in to see this order').waitFor()
  })

  it('asks the guest to review changed item prices even when the total stays the same', async () => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await addToOrder(page, 'Blueberry Muffin')
    await page.route('**/api/c/nuk/public/checkout/quote', async (route) => {
      const response = await route.fetch()
      const quote = await response.json() as CheckoutQuote
      const lines = quote.lines.map((line) => {
        const unitPriceMinor = line.name === 'Banana Bread' ? 200 : 225
        return { ...line, unitPriceMinor, totalMinor: unitPriceMinor * line.quantity }
      })
      await route.fulfill({ response, json: { ...quote, lines } })
    }, { times: 1 })
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Same total guest')
    const place = button(page, 'Place order $4.25')
    const refused = page.waitForResponse(response => new URL(response.url()).pathname === '/api/c/nuk/shop/orders' && response.request().method() === 'POST')
    await place.click()
    expect((await refused).status()).toBe(409)
    await page.getByText('Prices have changed', { exact: true }).waitFor()
    const bread = page.getByRole('listitem', { name: 'Banana Bread' })
    await bread.getByText('$2.00', { exact: true }).waitFor()
    await bread.getByText('$2.25 each').waitFor({ timeout: 8000 })

    const accepted = page.waitForResponse(response => new URL(response.url()).pathname === '/api/c/nuk/shop/orders' && response.request().method() === 'POST')
    await place.click()
    const response = await accepted
    expect(response.status()).toBe(201)
    expect((await response.json() as Order).totalMinor).toBe(425)
    await page.waitForURL(onOrderPage)
  })

  it('a price changed since the quote: the order is refused, the new price is shown next to the old one, and placing again accepts it', async () => {
    const { page, problems } = await signedIn(seed.customers.shopperB)
    await addToOrder(page, 'Blueberry Muffin')
    await reviewOrder(page)
    await button(page, 'Place order $2.00').waitFor()

    await setMuffinPrice(250)
    try {
      await button(page, 'Place order $2.00').click()
      await page.getByText('Prices have changed', { exact: true }).waitFor()
      expect(await page.getByRole('alert').count()).toBe(0)
      const line = page.getByRole('listitem', { name: 'Blueberry Muffin' })
      await line.getByText('$2.00', { exact: true }).waitFor()
      await line.getByText('$2.50 each').waitFor()
      expect(page.url()).toMatch(/\/checkout$/)

      await button(page, 'Place order $2.50').click()
      await page.waitForURL(onOrderPage)
      await page.getByRole('list', { name: 'Order summary' }).getByText('$2.50').waitFor()
    }
    finally {
      await setMuffinPrice(200)
    }
    // The server's refusal is an answer the page shows, not an error.
    expect(problems.filter(p => !/409/.test(p))).toEqual([])
  })
})

describe('a refusal and the next quote', () => {
  it('sold out at Place order: the refusal goes once the item is removed and the new quote is good', async () => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await addToOrder(page, 'Blueberry Muffin')
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Sold out guest')
    await button(page, 'Place order $4.25').waitFor()
    const muffin = '(select v.id from menu_item_variations v join menu_items i on i.id = v.item_id where i.name = \'Blueberry Muffin\' and i.tenant_id = b.tenant_id limit 1)'
    await sql(`insert or replace into branch_item_states (tenant_id, branch_id, variation_id, sold_out, updated_by, updated_at) select b.tenant_id, b.id, ${muffin}, 1, 'e2e', ? from branches b where b.id = ?`, [Date.now(), seed.openBranchId])
    try {
      await button(page, 'Place order $4.25').click()
      const refusal = page.getByRole('alert').filter({ hasText: 'Something in your order can\'t be ordered right now.' })
      await refusal.waitFor()
      // The quote asked for after the refusal still has the problem: the refusal stays with it.
      const line = page.getByRole('listitem', { name: 'Blueberry Muffin' })
      await line.getByRole('button', { name: /^Remove/ }).first().click()
      await expect.poll(() => button(page, 'Place order $2.25').isEnabled()).toBe(true)
      await refusal.waitFor({ state: 'hidden', timeout: 5000 })
    }
    finally {
      await sql('update branch_item_states set sold_out = 0 where updated_by = \'e2e\' and branch_id = ?', [seed.openBranchId])
    }
  })

  it.each([
    { status: 503, code: 'INTERNAL', message: /couldn't confirm your order/i },
    { status: 422, code: 'IDEMPOTENCY_MISMATCH', message: /Check Your orders for your earlier order before placing another/ },
  ])('$code stays after a good quote: the quote can\'t say what happened to the order', async ({ status, code, message }) => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Banana Bread')
    await page.clock.install()
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Unknown reply guest')
    allowBrowserProblems(/POST \/api\/c\/nuk\/shop\/orders → (503|422)/)
    const keys: (string | undefined)[] = []
    await page.route('**/api/c/nuk/shop/orders', async (route) => {
      keys.push(route.request().headers()['idempotency-key'])
      await route.fulfill({ status, json: { statusCode: status, data: { code } } })
    })
    await button(page, 'Place order $2.25').click()
    const notice = page.getByRole('alert').filter({ hasText: message })
    await notice.waitFor()

    const quoted = page.waitForResponse(response => response.url().endsWith('/public/checkout/quote'))
    await page.clock.runFor('01:01')
    expect((await (await quoted).json() as CheckoutQuote).orderable).toBe(true)
    await page.waitForTimeout(300)
    expect(await notice.isVisible()).toBe(true)
    if (status === 503) {
      await notice.getByRole('button', { name: 'Try again' }).click()
      await expect.poll(() => keys.length).toBe(2)
      expect(keys[1]).toBe(keys[0])
    }
  })

  it('the crossed-out total is for the quantities on the page, not the ones when the price changed', async () => {
    const { page } = await open('/c/nuk')
    await addToOrder(page, 'Blueberry Muffin')
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Old total guest')
    await button(page, 'Place order $2.00').waitFor()
    await setMuffinPrice(250)
    try {
      await button(page, 'Place order $2.00').click()
      const summary = page.getByText('Total', { exact: true }).locator('..')
      await expect.poll(() => summary.locator('s').allTextContents()).toEqual(['was $2.00'])
      const add = button(page, 'Increase quantity of Blueberry Muffin')
      await add.click()
      await add.click()
      await button(page, 'Place order $7.50').waitFor()
      expect(await summary.locator('s').allTextContents()).toEqual(['was $6.00'])
    }
    finally {
      await setMuffinPrice(200)
    }
  })
})

describe('Your order is one page (D343)', () => {
  /** Two lattes as added: a Regular Hot with whole milk, and a Banana Bread. */
  async function withLatte(width = 1440) {
    const opened = await open('/c/nuk', width)
    const { page } = opened
    await heading(page, 'Coffee').waitFor()
    await card(page, 'Latte').getByRole('button', { name: 'Customize Latte', exact: true }).click()
    await choose(page, 'Whole milk')
    await page.getByRole('dialog').getByRole('button', { name: 'Add $2.50' }).click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await addToOrder(page, 'Banana Bread')
    return opened
  }
  const choose = (page: Page, name: string) => page.getByRole('dialog').getByRole('radio', { name: new RegExp(name) }).click()
  const rows = (page: Page) => page.getByRole('list', { name: 'Your order' }).getByRole('listitem')
  const names = (page: Page) => rows(page).evaluateAll(items => items.map(item => item.getAttribute('aria-label')))

  it('View order opens it directly on a phone; no name needed, and the order page opens', async () => {
    const { page, problems } = await withLatte(390)
    await page.getByRole('toolbar', { name: 'Your order' }).getByRole('link', { name: /View order/ }).click()
    await page.waitForURL(at('/c/nuk/checkout'))
    await button(page, 'Place order $4.75').click()
    await page.waitForURL(onOrderPage)
    await page.getByRole('heading', { name: /^Your number \d{3}$/ }).waitFor()
    // The next order doesn't offer "Guest" as a name.
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await button(page, 'Place order $2.25').waitFor()
    expect(await page.getByLabel('Name (optional)').inputValue()).toBe('')
    expect(problems).toEqual([])
  })

  it('Edit opens the line\'s own choices; Save keeps its place and note, and the menu is read only then', async () => {
    const { page, problems } = await withLatte()
    const menuReads: string[] = []
    await reviewOrder(page)
    page.on('request', request => /\/public\/menu\?/.test(request.url()) && menuReads.push(request.url()))
    const latte = rows(page).first()
    await latte.getByRole('button', { name: 'Add a note' }).click()
    await page.getByLabel('Note for Latte').fill('Extra hot')
    await button(page, 'Place order $4.75').waitFor()
    expect(menuReads).toEqual([])

    await latte.getByRole('button', { name: 'Edit Latte' }).click()
    const sheet = page.getByRole('dialog')
    await expect.poll(() => sheet.getByRole('radio', { name: /Whole milk/ }).getAttribute('aria-checked')).toBe('true')
    expect(menuReads).toHaveLength(1)
    await choose(page, 'Large')
    await sheet.getByRole('button', { name: 'Increase quantity of Latte' }).click()
    await sheet.getByRole('button', { name: 'Save' }).click()
    await expect.poll(() => sheet.count()).toBe(0)
    await button(page, 'Place order $8.25').waitFor()
    await expect.poll(() => names(page)).toEqual(['Latte', 'Banana Bread'])
    await latte.getByText('Large, Hot · Whole milk').waitFor()
    expect(await page.getByLabel('Note for Latte').inputValue()).toBe('Extra hot')
    expect(problems).toEqual([])
  })

  it('Edit to what another line already is joins them', async () => {
    const { page } = await withLatte()
    await card(page, 'Latte').getByRole('button', { name: /^Customize Latte/ }).click()
    await choose(page, 'Large')
    await choose(page, 'Whole milk')
    await page.getByRole('dialog').getByRole('button', { name: 'Add $3.00' }).click()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await reviewOrder(page)
    await expect.poll(() => names(page)).toEqual(['Latte', 'Banana Bread', 'Latte'])
    await rows(page).first().getByRole('button', { name: 'Edit Latte' }).click()
    await choose(page, 'Large')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await button(page, 'Place order $8.25').waitFor()
    await expect.poll(() => names(page)).toEqual(['Latte', 'Banana Bread'])
  })

  it('a size sold out since offers Edit beside Remove, and another size fixes the line', async () => {
    const { page } = await withLatte()
    const regular = '(select v.id from menu_item_variations v join menu_items i on i.id = v.item_id where i.name = \'Latte\' and i.tenant_id = b.tenant_id order by v.price_minor limit 1)'
    await sql(`insert or replace into branch_item_states (tenant_id, branch_id, variation_id, sold_out, updated_by, updated_at) select b.tenant_id, b.id, ${regular}, 1, 'e2e-edit', ? from branches b where b.id = ?`, [Date.now(), seed.openBranchId])
    try {
      await reviewOrder(page)
      const latte = rows(page).first()
      await latte.getByRole('button', { name: /^Remove/ }).waitFor()
      await latte.getByRole('button', { name: 'Edit Latte' }).click()
      await choose(page, 'Large')
      await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
      await button(page, 'Place order $5.25').waitFor()
      expect(await latte.getByRole('button', { name: /^Remove/ }).count()).toBe(0)
    }
    finally {
      await sql('update branch_item_states set sold_out = 0 where updated_by = \'e2e-edit\' and branch_id = ?', [seed.openBranchId])
    }
  })

  it('− to none takes the line out with Undo; Clear order asks first; Add more items goes back to the menu', async () => {
    const { page } = await withLatte(390)
    await reviewOrder(page)
    await rows(page).last().getByRole('button', { name: 'Decrease quantity of Banana Bread' }).click()
    await button(page, 'Place order $2.50').waitFor()
    await button(page, 'Undo').click()
    await button(page, 'Place order $4.75').waitFor()
    await expect.poll(() => names(page)).toEqual(['Latte', 'Banana Bread'])
    await button(page, 'Clear order').click()
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Cancel' }).click()
    await expect.poll(() => rows(page).count()).toBe(2)
    await page.getByRole('link', { name: 'Add more items' }).click()
    await page.waitForURL(at('/c/nuk'))
  })

  it.each([320, 390, 640, 768, 1024, 1440])('%ipx: one column, nothing sideways, one Place order', async (width) => {
    const { page } = await withLatte(width)
    await reviewOrder(page)
    await button(page, 'Place order $4.75').waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(await page.getByRole('button', { name: /^Place order/ }).count()).toBe(1)
    expect((await page.getByRole('list', { name: 'Your order' }).boundingBox())!.width).toBeLessThanOrEqual(576)
  })
})

describe('dine-in', () => {
  /** The order's page names the table and the branch. */
  const atTable = (page: Page) => page.getByRole('region', { name: 'Order details' }).filter({ hasText: /Dine-in\s*Table T01\s*Branch\s*Riverside/ }).waitFor()

  it('an invalid QR clears the earlier table and keeps the cart for pickup', async () => {
    const { page } = await open(`/table/${seed.openTableToken}`)
    await button(page, /^Table T01 · /).waitFor()
    await addToOrder(page, 'Banana Bread')

    await page.goto(url(`/table/${seed.openTableToken.slice(0, -1)}`), { waitUntil: 'hydration' })
    await heading(page, 'This table\'s QR code doesn\'t work').waitFor()
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('nuk-cafe:table'))).toBeNull()

    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await reviewOrder(page)
    await page.getByText('Pickup at Riverside', { exact: true }).waitFor()
    await page.getByText('Banana Bread', { exact: true }).waitFor()
  })

  it('a temporary scan failure keeps the earlier table and retry opens the newly scanned table', async () => {
    const { page } = await open(`/table/${seed.openTableToken}`)
    await button(page, /^Table T01 · /).waitFor()

    allowBrowserProblems(/GET \/api\/tables\/[\w-]+ → 503/)
    await page.route(url(`/api/tables/${seed.closedTableToken}`), route => route.fulfill({
      status: 503,
      json: { statusCode: 503, message: 'Service unavailable' },
    }), { times: 1 })
    await page.goto(url(`/table/${seed.closedTableToken}`), { waitUntil: 'hydration' })
    await page.getByText('Could not open your table', { exact: true }).waitFor()
    expect(await page.evaluate(() => JSON.parse(sessionStorage.getItem('nuk-cafe:table') ?? 'null')?.label)).toBe('T01')

    await button(page, 'Retry').click()
    await button(page, /^Table K01 · /).waitFor()
  })

  it('a table scanned 4 hours ago is asked about before an order; the cart stays either way (D338)', async () => {
    const { page } = await open(`/table/${seed.openTableToken}`)
    await addToOrder(page, 'Banana Bread')
    /** As if the tab had stayed open: the saved scan, without its time or older. */
    const scanned = (hoursAgo: number | null) => page.evaluate((hours) => {
      const { scannedAt: _, ...table } = JSON.parse(sessionStorage.getItem('nuk-cafe:table')!) as Record<string, unknown>
      sessionStorage.setItem('nuk-cafe:table', JSON.stringify(hours === null ? table : { ...table, scannedAt: Date.now() - hours * 3_600_000 }))
    }, hoursAgo)
    const question = page.getByRole('alert').filter({ hasText: 'Are you still at Table T01?' })
    const place = button(page, 'Place order $2.25')

    // Two hours: nothing is asked.
    await scanned(2)
    await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
    await page.getByLabel('Name (optional)').fill('Long lunch guest')
    await expect.poll(() => place.isEnabled()).toBe(true)
    expect(await question.count()).toBe(0)

    // Saved by an earlier version, without a time: old.
    await scanned(null)
    await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
    await question.waitFor()
    await page.getByText('Banana Bread', { exact: true }).waitFor()
    await expect.poll(() => place.isDisabled()).toBe(true)
    await question.getByRole('button', { name: 'Yes', exact: true }).click()
    await question.waitFor({ state: 'hidden' })
    await expect.poll(() => place.isEnabled()).toBe(true)
    expect(await page.evaluate(() => Date.now() - JSON.parse(sessionStorage.getItem('nuk-cafe:table')!).scannedAt)).toBeLessThan(60_000)

    await scanned(5)
    await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
    await question.getByRole('button', { name: 'Switch to pickup' }).click()
    await page.getByText('Pickup at Riverside', { exact: true }).waitFor()
    await question.waitFor({ state: 'hidden' })
    await page.getByText('Banana Bread', { exact: true }).waitFor()
    await expect.poll(() => place.isEnabled()).toBe(true)
  })

  it('offers retry on a temporary placement failure and keeps the scanned table', async () => {
    const { page } = await open(`/table/${seed.openTableToken}`)
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await page.getByLabel('Name (optional)').fill('Dine-in retry guest')

    allowBrowserProblems(/POST \/api\/c\/nuk\/shop\/orders → 500/)
    await page.route('**/api/c/nuk/shop/orders', route => route.fulfill({
      status: 500,
      json: { statusCode: 500, data: { code: 'INTERNAL' } },
    }), { times: 1 })
    await button(page, 'Place order $2.25').click()
    const notice = page.getByRole('alert').filter({ hasText: /couldn't confirm your order/i })
    await notice.getByRole('button', { name: 'Try again' }).waitFor()
    expect(await notice.getByRole('button', { name: 'Switch to pickup' }).count()).toBe(0)
    await page.getByText('Dine-in · Table T01').waitFor()

    await notice.getByRole('button', { name: 'Try again' }).click()
    await page.waitForURL(onOrderPage)
    await atTable(page)
  })

  it('keeps the scanned table on the order and gives counter collection instructions at checkout', async () => {
    const { page } = await signedIn(seed.customers.shopperC)
    await page.goto(url(`/table/${seed.openTableToken}`), { waitUntil: 'hydration' })
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await page.getByText('Dine-in · Table T01').waitFor()
    await page.getByText('Collect your order at the counter when ready.', { exact: true }).waitFor()
    await button(page, 'Place order $2.25').click()
    await page.waitForURL(onOrderPage)
    // No table service (D106): a table order is collected at the counter too.
    await atTable(page)
    await page.getByText('Show this number to the cashier to start your order.').waitFor()
  })

  it('signed out at a table: signing in from Review order keeps the table (release check 10.5)', async () => {
    const { page, problems } = await open(`/table/${seed.openTableToken}`)
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await page.getByText('Dine-in · Table T01').waitFor()

    await page.getByRole('link', { name: 'Have an account? Sign in' }).click()
    await page.waitForURL(at('/sign-in'))
    await signIn(page, seed.customers.tableGuest)
    await page.waitForURL(at('/c/nuk/checkout'))

    // The table came back with the order: still dine-in at T01, never pickup instead.
    await page.getByText('Dine-in · Table T01').waitFor()
    await button(page, 'Place order $2.25').click()
    await page.waitForURL(onOrderPage)
    await atTable(page)
    expect(problems).toEqual([])
  })

  it('a table that stopped taking orders is refused, never switched silently; "Switch to pickup" then places it', async () => {
    const { page } = await signedIn(seed.customers.shopperC)
    await page.goto(url(`/table/${seed.spareTableToken}`), { waitUntil: 'hydration' })
    await addToOrder(page, 'Banana Bread')
    await reviewOrder(page)
    await page.getByText('Dine-in · Table T02').waitFor()

    await sql('update dining_tables set status = \'archived\' where label = \'T02\'')
    await button(page, 'Place order $2.25').click()
    const alert = page.getByRole('alert')
    await alert.getByRole('button', { name: 'Switch to pickup' }).click()
    await page.getByText('Pickup at Riverside').waitFor()
    await button(page, 'Place order $2.25').click()
    await page.waitForURL(onOrderPage)
    expect(await page.getByRole('region', { name: 'Order details' }).textContent()).toMatch(/Order type\s*Pickup.*Branch\s*Riverside/)
  })
})

describe('on a phone', () => {
  it('the one button says the total, in the bottom bar; the name comes after the lines (D341)', async () => {
    const { page, problems } = await open('/c/nuk', 1440)
    await addToOrder(page, 'Banana Bread')
    await page.setViewportSize({ width: 390, height: 844 })
    await reviewOrder(page)
    const bar = page.getByRole('toolbar', { name: 'Place your order' })
    await bar.getByRole('button', { name: 'Place order $2.25' }).waitFor()
    const lines = (await page.getByRole('list', { name: 'Your order' }).boundingBox())!
    expect((await page.getByLabel('Name (optional)').boundingBox())!.y).toBeGreaterThan(lines.y + lines.height)
    // Checkout is a step of its own: no Menu, Orders, Account.
    expect(await page.getByRole('navigation', { name: 'Cafe' }).count()).toBe(0)
    const box = (await bar.boundingBox())!
    expect(Math.round(box.y + box.height)).toBe(844)

    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    expect(problems).toEqual([])
  })
})

// D315: the default branch is the server's choice, and an order never leaves its branch by itself.
it('a new branch before this one by name moves neither an open order nor its reload; an archived branch is refused, not swapped', { timeout: 90_000 }, async () => {
  const { id: tenantId, slug, branchId, itemName } = seed.twoDoors
  const airport = 'two-doors-airport'
  const status = (page: Page) => page.getByText(/Pickup at /)

  const { page } = await open(`/c/${slug}`)
  await addToOrder(page, itemName)
  await page.clock.install()
  await page.goto(url(`/c/${slug}/checkout`), { waitUntil: 'hydration' })
  await status(page).filter({ hasText: 'Bean Street' }).waitFor()

  // Added without hours: a new visitor's page, as the server sends it, is still the open branch.
  await sql('insert into branches (id, tenant_id, name, timezone, created_at) values (?, ?, ?, ?, ?)', [airport, tenantId, 'Airport', 'Asia/Phnom_Penh', Date.now()])
  const html = await (await fetch(url(`/c/${slug}`), { headers: clientHeaders() })).text()
  expect(html).toContain('Bean Street')
  expect(html).not.toContain('Closed now')

  // Open now, so it is the default: the checkout reads the branches again and stays.
  await sql('insert into branch_hours (tenant_id, branch_id, weekday, start_minute, end_minute) select ?, ?, weekday, start_minute, end_minute from branch_hours where branch_id = ?', [tenantId, airport, branchId])
  // The read starts at 30 seconds. The clock stops there until its answer is in: the request's own
  // 30-second limit runs on the same clock, so jumping past 60 cancelled an answer still arriving.
  const branchesRead = page.waitForResponse(/public\/branches$/)
  await page.clock.runFor('00:31')
  expect((await (await branchesRead).json() as { name: string, isDefault: boolean }[]).find(b => b.isDefault)?.name).toBe('Airport')
  await page.clock.runFor('00:31')
  expect(await status(page).textContent()).toContain('Bean Street')
  expect(await heading(page, 'Your order is empty').count()).toBe(0)

  // A reload of either page finds the order at its branch; a new visitor gets the default.
  await page.goto(page.url(), { waitUntil: 'hydration' })
  await status(page).filter({ hasText: 'Bean Street' }).waitFor()
  await page.goto(url(`/c/${slug}`), { waitUntil: 'hydration' })
  await card(page, itemName).getByRole('button', { name: `Change quantity of ${itemName}, 1 in order` }).waitFor()
  expect(await (await fetch(url(`/c/${slug}`), { headers: clientHeaders() })).text()).toContain('Airport')

  await page.goto(url(`/c/${slug}/checkout`), { waitUntil: 'hydration' })
  await status(page).filter({ hasText: 'Bean Street' }).waitFor()
  await sql('update branches set status = ? where id = ?', ['archived', branchId])
  await page.clock.runFor('02:02')
  await page.getByText('Couldn\'t check the prices').waitFor()
  expect(await heading(page, 'Your order is empty').count()).toBe(0)
})
