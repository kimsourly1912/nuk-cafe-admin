import type { Page } from 'playwright-core'
import type { NuxtPage } from '@nuxt/test-utils/e2e'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { Order } from '#shared/contracts/orders'
import type { SeedCustomer } from './support/seed'
import { allowBrowserProblems } from './support/browser-problems'
import { asNewVisitor } from './support/client-address'
import { e2eDatabase } from './support/database'
import { signInHttp } from './support/http-auth'
import { setupE2e } from './support/mock-api'

await setupE2e()

// The stamp card (D348) on the built server and its database, in a cafe of its own: a customer collects,
// fills a card, uses the free drink, cancels and is refunded; the cashier takes a $0.00 order. The rules
// themselves are the server tests' (stamps.orders.test.ts); the owner's page is stamp-card-admin.test.ts.

const cafe = inject('shopSeed').stampHouse
const dbFile = inject('shopSeed').dbFile
const origin = new URL(url('/')).origin
const at = (path = '') => `/c/${cafe.slug}${path}`
const api = (path: string) => url(`/api/c/${cafe.slug}${path}`)
const number = (order: { pickupNumber: number }) => String(order.pickupNumber).padStart(3, '0')
const WIDTHS = [390, 768, 1440]

async function sql(statement: string, args: (string | number)[] = []) {
  const client = e2eDatabase(dbFile)
  try {
    await client.execute({ sql: statement, args })
  }
  finally {
    client.close()
  }
}

/** The customer's card as if they had collected before. */
async function give(customer: SeedCustomer, card: { stamps?: number, freeDrinks?: number }) {
  const who = '(select id from user where email = ?)'
  await sql(`insert into stamp_cards (tenant_id, customer_id, stamps, updated_at) values (?, ${who}, ?, ?)
    on conflict (tenant_id, customer_id) do update set stamps = excluded.stamps`, [cafe.id, customer.email, card.stamps ?? 0, Date.now()])
  for (let n = 0; n < (card.freeDrinks ?? 0); n++) {
    await sql(`insert into stamp_rewards (id, tenant_id, customer_id, cost, state, created_at, updated_at) values (?, ?, ${who}, 10, 'available', ?, ?)`, [crypto.randomUUID(), cafe.id, customer.email, Date.now() + n, Date.now() + n])
  }
}

async function visitor(options: { width?: number, calm?: boolean } = {}) {
  const width = options.width ?? 390
  const page = await createPage(undefined, { viewport: { width, height: width < 640 ? 844 : 900 }, reducedMotion: options.calm ? 'reduce' : 'no-preference' })
  await asNewVisitor(page)
  page.setDefaultTimeout(10_000)
  return page
}
const go = (page: NuxtPage, path: string) => page.goto(url(at(path)), { waitUntil: 'hydration' })
const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).filter({ visible: true }).first()
const heading = (page: Page, name: string | RegExp) => page.getByRole('heading', { name })
const stampCard = (page: Page) => page.getByRole('region', { name: 'Stamp card' })
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
const freeDrinkSwitch = (page: Page) => page.getByRole('switch', { name: 'Use my free drink' })

async function fillSignIn(page: Page, customer: SeedCustomer) {
  await page.getByLabel('Email').fill(customer.email)
  await page.getByLabel('Password', { exact: true }).fill(customer.password)
  await button(page, 'Sign in').click()
}
async function signedIn(customer: SeedCustomer, options: { width?: number, calm?: boolean } = {}) {
  const page = await visitor(options)
  await page.goto(url(`/sign-in?redirect=${at()}`), { waitUntil: 'hydration' })
  await fillSignIn(page, customer)
  await page.waitForURL(u => u.pathname === at())
  return page
}

async function add(page: NuxtPage, item: string, quantity = 1) {
  await button(page, `Add ${item} to order`).click()
  const card = page.getByRole('article', { name: item, exact: true })
  await card.getByRole('button', { name: `Change quantity of ${item}, 1 in order` }).waitFor()
  for (let n = 1; n < quantity; n++) {
    await page.evaluate(({ name, n }) => {
      // The cart as it is kept, one more: the stepper has its own tests.
      const carts = JSON.parse(localStorage.getItem('nuk-cafe:cart')!) as Record<string, { name: string, quantity: number }[]>
      for (const lines of Object.values(carts)) for (const line of lines) if (line.name === name) line.quantity = n + 1
      localStorage.setItem('nuk-cafe:cart', JSON.stringify(carts))
    }, { name: item, n })
  }
}

async function place(page: NuxtPage): Promise<Order> {
  const answer = page.waitForResponse(response => response.request().method() === 'POST' && new URL(response.url()).pathname === `/api/c/${cafe.slug}/shop/orders`)
  await expect.poll(() => button(page, 'Place order').isEnabled()).toBe(true)
  await button(page, 'Place order').click()
  const order = await (await answer).json() as Order
  await heading(page, /^Your number \d{3}$/).waitFor()
  return order
}

let ownerCookie: string | undefined
async function send(path: string, body: unknown) {
  ownerCookie ??= await signInHttp(cafe.owner)
  const response = await fetch(api(path), { method: 'POST', headers: { 'content-type': 'application/json', origin, 'cookie': ownerCookie, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body) })
  expect(response.status, await response.clone().text()).toBe(200)
  return await response.json() as { version: number }
}
const command = (order: Order, action: 'pay' | 'ready' | 'complete', version: number) =>
  send(`/counter/${cafe.branchId}/orders/${order.id}/${action}`, { version, ...(action === 'pay' ? { method: 'cash_usd' } : {}) })
async function handOver(order: Order) {
  await command(order, 'pay', 1)
  await command(order, 'ready', 2)
  await command(order, 'complete', 3)
}
/** The stamps that drop in on this load. */
const dropping = (page: Page) => stampCard(page).locator('.card-stamp.is-new').count()

describe('the card on Orders', () => {
  it.each(WIDTHS)('at %ipx a guest sees the offer, signs in and comes back to Orders with an empty card', async (width) => {
    const page = await visitor({ width })
    await go(page, '/orders')
    await stampCard(page).getByText('Buy 10 drinks, get 1 free').waitFor()
    expect(await fits(page)).toBe(true)
    await stampCard(page).getByRole('link', { name: 'Sign in to start' }).click()
    await page.waitForURL(u => u.pathname === '/sign-in')
    await fillSignIn(page, cafe.collectors[0]!)
    await page.waitForURL(u => u.pathname === at('/orders'))
    await stampCard(page).getByText('10 stamps, 1 free drink').waitFor()
    await stampCard(page).getByText('0 of 10 stamps').waitFor({ state: 'attached' })
    expect(await stampCard(page).getByRole('link').count()).toBe(0)
    await page.context().close()
  })

  it('is not there in a cafe that has none', async () => {
    const page = await visitor()
    const answer = page.waitForResponse(response => new URL(response.url()).pathname === '/api/c/nuk/public/stamps')
    await page.goto(url('/c/nuk/orders'), { waitUntil: 'hydration' })
    const response = await answer
    expect(await response.json()).toBeNull()
    await page.getByText('Orders on this device.').or(heading(page, 'No orders yet')).first().waitFor()
    expect(await stampCard(page).count()).toBe(0)
    await page.context().close()
  })

  it('that can\'t be read leaves the orders, the menu and the order as they are', async () => {
    allowBrowserProblems(/stamps/)
    const page = await signedIn(cafe.collectors[0]!)
    await page.route('**/stamps**', route => route.fulfill({ status: 500, json: { code: 'INTERNAL', message: 'no' } }))
    await add(page, cafe.itemName)
    await go(page, '/orders')
    await heading(page, 'Orders').first().waitFor()
    await go(page, '/checkout')
    await expect.poll(() => button(page, 'Place order').isEnabled()).toBe(true)
    expect(await freeDrinkSwitch(page).count()).toBe(0)
    expect(await stampCard(page).count()).toBe(0)
    await page.context().close()
  })
})

describe('collecting', () => {
  it.each(WIDTHS)('at %ipx: picked up, the new stamp drops in under the voucher, once', async (width) => {
    const customer = cafe.collectors[1]!
    await give(customer, { stamps: 5 })
    const page = await signedIn(customer, { width })
    await add(page, cafe.itemName)
    await go(page, '/checkout')
    const order = await place(page)
    expect(await stampCard(page).count()).toBe(0)
    await handOver(order)
    await page.reload()
    await stampCard(page).getByText('1 new stamp').waitFor()
    expect(await stampCard(page).getByText('6 of 10 stamps').count()).toBe(1)
    expect(await dropping(page)).toBe(1)
    await stampCard(page).scrollIntoViewIfNeeded()
    await expect.poll(() => page.evaluate(() => localStorage.getItem('nuk-cafe:stamps-shown'))).toContain(order.id)
    expect(await fits(page)).toBe(true)

    await page.reload()
    await stampCard(page).getByText('4 more for a free drink').waitFor()
    expect(await dropping(page)).toBe(0)
    await go(page, '/orders')
    await stampCard(page).getByText('6 of 10 stamps').waitFor({ state: 'attached' })
    await page.context().close()
  })

  it('9 + 3: the card turns green with one free drink, and the next one has 2', async () => {
    const customer = cafe.collectors[2]!
    await give(customer, { stamps: 9 })
    const page = await signedIn(customer)
    await add(page, cafe.itemName, 3)
    await go(page, '/checkout')
    const order = await place(page)
    expect(order.totalMinor).toBe(900)
    await handOver(order)
    await page.reload()
    await stampCard(page).getByText('Your next drink is free').waitFor()
    await stampCard(page).getByText('Up to $3.50 · 2 stamps on your next card').waitFor()
    // Only its tenth is new on the full card.
    expect(await dropping(page)).toBe(1)
    await stampCard(page).getByRole('link', { name: 'Order now' }).click()
    await page.waitForURL(u => u.pathname === at())
    await page.context().close()
  })
})

describe('the free drink', () => {
  it.each(WIDTHS)('at %ipx: off at first, takes the dearest drink off, shows on the voucher, and comes back with Cancel', async (width) => {
    const customer = cafe.collectors[3]!
    await sql('delete from stamp_rewards where tenant_id = ? and customer_id = (select id from user where email = ?) and order_id is null', [cafe.id, customer.email])
    await give(customer, { freeDrinks: 2 })
    const page = await signedIn(customer, { width })
    await go(page, '/orders')
    await stampCard(page).getByText('2 free drinks').waitFor()
    await stampCard(page).getByText('Up to $3.50 each').waitFor()

    // Nothing here gives a stamp: nothing to use it on.
    await go(page, '')
    await add(page, 'Plain Bun')
    await go(page, '/checkout')
    await expect.poll(() => button(page, 'Place order').isEnabled()).toBe(true)
    expect(await freeDrinkSwitch(page).count()).toBe(0)

    await go(page, '')
    await add(page, cafe.itemName)
    await add(page, 'Big Mocha')
    await go(page, '/checkout')
    await freeDrinkSwitch(page).waitFor()
    expect(await freeDrinkSwitch(page).isChecked()).toBe(false)
    const total = page.getByText('Total', { exact: true }).locator('xpath=..').filter({ visible: true })
    await expect.poll(() => total.first().textContent()).toContain('$9.50')
    await freeDrinkSwitch(page).click()
    await page.getByText('−$3.50').filter({ visible: true }).first().waitFor()
    await expect.poll(() => total.first().textContent()).toContain('$6.00')
    expect(await fits(page)).toBe(true)

    const order = await place(page)
    expect(order).toMatchObject({ totalMinor: 600, freeDrinkMinor: 350 })
    await page.getByText('Free drink', { exact: true }).waitFor()
    await page.getByText('−$3.50').waitFor()
    // One is held by this order.
    await go(page, '/orders')
    await stampCard(page).getByText('Your next drink is free').waitFor()

    await go(page, `/orders/${order.id}`)
    await button(page, /^Cancel order/).click()
    await page.getByRole('dialog').getByRole('button', { name: /^(Cancel order|Yes, cancel)/ }).click()
    await page.getByText(/cancelled/i).first().waitFor()
    await go(page, '/orders')
    await stampCard(page).getByText('2 free drinks').waitFor()
    await page.context().close()
  })

  it('gone meanwhile: says so, turns the switch off and keeps the cart', async () => {
    allowBrowserProblems(/shop\/orders/, /409/)
    const customer = cafe.collectors[4]!
    await give(customer, { freeDrinks: 1 })
    const page = await signedIn(customer)
    await add(page, cafe.itemName)
    await go(page, '/checkout')
    await freeDrinkSwitch(page).click()
    await page.getByText('−$3.00').filter({ visible: true }).first().waitFor()
    // Another phone used it between the price and Place order.
    await sql('update stamp_rewards set state = \'taken_back\' where tenant_id = ? and customer_id = (select id from user where email = ?)', [cafe.id, customer.email])
    await button(page, 'Place order').click()
    await page.getByText('Your free drink can\'t be used in this order now. Your cart is still here.').waitFor()
    await expect.poll(async () => await freeDrinkSwitch(page).count() === 0 || !(await freeDrinkSwitch(page).isChecked())).toBe(true)
    await page.getByText(cafe.itemName).first().waitFor()
    const order = await place(page)
    expect(order).toMatchObject({ totalMinor: 300, freeDrinkMinor: null })
    await page.context().close()
  })

  it.each([390, 1440])('at %ipx a $0.00 order is confirmed at the counter as cash, with nothing to type and no KHQR', async (width) => {
    const customer = cafe.collectors[width === 390 ? 5 : 6]!
    await give(customer, { freeDrinks: 1 })
    const page = await signedIn(customer)
    await add(page, cafe.itemName)
    await go(page, '/checkout')
    await freeDrinkSwitch(page).click()
    await page.getByText('−$3.00').filter({ visible: true }).first().waitFor()
    const order = await place(page)
    expect(order.totalMinor).toBe(0)
    await page.getByText('Nothing to pay. Show this number at the counter').waitFor()

    const counter = await visitor({ width })
    await counter.goto(url(at('/counter')), { waitUntil: 'hydration' })
    await counter.waitForURL(u => u.pathname === at('/counter/sign-in'))
    await fillSignIn(counter, cafe.owner)
    await counter.waitForURL(u => u.pathname.startsWith(at(`/counter/${cafe.branchId}`)))
    if (width >= 768) await counter.goto(url(at(`/counter/${cafe.branchId}/orders`)), { waitUntil: 'hydration' })
    const row = counter.getByRole('article', { name: `Order ${number(order)}` })
    await row.getByRole('button').first().click()
    const name = `Order ${number(order)}`
    const panel = counter.getByRole('region', { name, exact: true }).or(counter.getByRole('dialog', { name, exact: true }))
    await panel.getByText(/Free drink/).first().waitFor()
    await panel.getByText('−$3.00').first().waitFor()
    await panel.getByText('Nothing to pay: the free drink covers this order.').waitFor()
    expect(await panel.getByRole('tab').count()).toBe(0)
    expect(await panel.getByRole('textbox').or(panel.getByRole('spinbutton')).count()).toBe(0)
    expect(await fits(counter)).toBe(true)
    await panel.getByRole('button', { name: 'Confirm payment · $0.00' }).click()
    // The next order to pay opens by itself where there is one: the row says it.
    await row.or(panel).getByText('Preparing', { exact: true }).or(panel.getByRole('button', { name: 'Mark ready' })).first().waitFor()
    await counter.context().close()
    await page.context().close()
  })
})

describe('its motion', () => {
  const animations = (page: Page) => page.evaluate(() => document.getAnimations().flatMap((animation) => {
    const target = (animation.effect as KeyframeEffect).target
    if (!target?.closest('.stamp-card')) return []
    const { duration, delay } = animation.effect!.getTiming()
    const [first] = (animation.effect as KeyframeEffect).getKeyframes()
    return [{ name: (animation as CSSAnimation).animationName.replace(/-[0-9a-f]{8}$/, ''), duration, delay, from: first!.transform }]
  }))

  it('drops each new stamp from 2.4 times its size in 360 ms, one every 380 ms; less motion plays none', async () => {
    const customer = cafe.collectors[7]!
    await give(customer, { stamps: 2 })
    for (const calm of [false, true]) {
      const page = await signedIn(customer, { calm })
      await add(page, cafe.itemName, 2)
      await go(page, '/checkout')
      await handOver(await place(page))
      await page.reload()
      await stampCard(page).getByText('2 new stamps').waitFor()
      const played = await animations(page)
      if (calm) {
        expect(played).toEqual([])
      }
      else {
        const stamps = played.filter(one => one.name.startsWith('stamp-in')).sort((a, b) => a.delay! - b.delay!)
        expect(stamps.map(one => [one.duration, one.from])).toEqual([[360, 'scale(2.4)'], [360, 'scale(2.4)']])
        expect(stamps[1]!.delay! - stamps[0]!.delay!).toBe(380)
        expect(played.some(one => one.name.startsWith('stamp-hit'))).toBe(true)
      }
      await page.context().close()
    }
  })
})
