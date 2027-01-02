import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { CheckoutQuote, Order } from '#shared/contracts/orders'
import type { PublicMenu } from '#shared/contracts/public-menu'
import { asNewVisitor, clientHeaders } from './support/client-address'
import { e2eDatabase } from './support/database'
import { setupE2e } from './support/mock-api'

await setupE2e()

// The customer's phone screens (D341), on the built server and its seeded database, no mocks: the
// round button, the sheet, a closed branch, the bottom bar, and the
// account page. Every account here is new, so no other file's orders or sessions are touched.

const seed = inject('shopSeed')
const origin = new URL(url('/')).origin
const PASSWORD = 'a-phone-password-to-keep-81'

const visible = (locator: ReturnType<Page['getByRole']>) => locator.filter({ visible: true })
const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true })
const nav = (page: Page) => page.getByRole('navigation', { name: 'Cafe' })
const tab = (page: Page, name: string) => nav(page).getByRole('link', { name })
const dialog = (page: Page) => page.getByRole('dialog')
const noSidewaysScroll = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

async function phone(path: string, options: { cookie?: string, width?: number, stored?: Record<string, string> } = {}) {
  const page = await createPage()
  await asNewVisitor(page)
  if (options.cookie) {
    await page.context().addCookies(options.cookie.split('; ').map((pair) => {
      const at = pair.indexOf('=')
      return { name: pair.slice(0, at), value: pair.slice(at + 1), url: origin }
    }))
  }
  if (options.stored) await page.addInitScript(entries => Object.entries(entries).forEach(([key, value]) => localStorage.setItem(key, value)), options.stored)
  await page.setViewportSize({ width: options.width ?? 390, height: 844 })
  await page.goto(url(path), { waitUntil: 'hydration' })
  return page
}

/** A new account, signed in. */
async function newAccount(name: string) {
  const email = `phone-${crypto.randomUUID()}@example.com`
  const response = await fetch(url('/api/auth/sign-up/email'), { method: 'POST', headers: { 'content-type': 'application/json', origin, ...clientHeaders() }, body: JSON.stringify({ email, password: PASSWORD, name }) })
  expect(response.status).toBe(200)
  return { email, cookie: response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') }
}

const post = (path: string, cookie: string, body: unknown) =>
  fetch(url(path), { method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body) })

/** One of each item at Riverside, placed as `cookie`. */
async function placeOrder(cookie: string, names: string[]) {
  const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
  const items = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)])
  const lines = names.map((name) => {
    const item = items.find(i => i.name === name)!
    return { itemId: item.id, variationId: item.variations[0]!.id, quantity: 1 }
  })
  const quote = await (await post('/api/c/nuk/public/checkout/quote', cookie, { branchId: seed.openBranchId, lines })).json() as CheckoutQuote
  const response = await post('/api/c/nuk/shop/orders', cookie, { branchId: seed.openBranchId, lines, expectedTotalMinor: quote.totalMinor })
  expect(response.status).toBe(201)
  return await response.json() as Order
}

/** Straight into the database: the counter's own steps are shop-tracking.test.ts's. */
async function sql(statement: string, args: (string | number)[]) {
  const client = e2eDatabase(seed.dbFile)
  try {
    await client.execute({ sql: statement, args })
  }
  finally {
    client.close()
  }
}

describe('the menu', () => {
  it('the round button adds a simple item, then counts it; tapping the count opens − n +, and 0 takes it out', async () => {
    const page = await phone('/c/nuk')
    const bread = card(page, 'Banana Bread')
    await visible(bread.getByRole('button', { name: 'Add Banana Bread to order' })).click()
    const count = visible(bread.getByRole('button', { name: 'Change quantity of Banana Bread, 1 in order' }))
    // It pops first (D345).
    await expect.poll(async () => (await count.boundingBox())!.height).toBe(34)
    await count.click()
    await visible(bread.getByRole('button', { name: 'Increase quantity of Banana Bread' })).click()
    await page.getByRole('link', { name: 'View order, 2 items, $4.50' }).waitFor()
    await page.keyboard.press('Escape')
    await visible(bread.getByRole('button', { name: 'Change quantity of Banana Bread, 2 in order' })).click()
    await visible(bread.getByRole('button', { name: 'Decrease quantity of Banana Bread' })).click()
    // At 1 it's a bin.
    await visible(bread.getByRole('button', { name: 'Remove Banana Bread' })).click()
    await visible(bread.getByRole('button', { name: 'Add Banana Bread to order' })).waitFor()
    await expect.poll(() => page.getByRole('toolbar', { name: 'Your order' }).count()).toBe(0)
    await page.close()
  })

  it('an item with choices opens them, and then shows its count', async () => {
    const page = await phone('/c/nuk')
    await visible(card(page, 'Latte').getByRole('button', { name: 'Customize Latte', exact: true })).click()
    const size = dialog(page).getByRole('radiogroup', { name: /^Size/ })
    // Name left, its price right (D343).
    expect(await size.textContent()).toMatch(/Regular\s*\$2\.50.*Large\s*\$3\.00/)
    await size.getByRole('radio', { name: /Large/ }).click()
    await dialog(page).getByRole('button', { name: 'Choose Milk' }).click()
    await dialog(page).getByRole('radio', { name: /Whole milk/ }).click()
    await dialog(page).getByRole('button', { name: /^Add \$3\.00$/ }).click()
    await expect.poll(() => dialog(page).count()).toBe(0)
    await visible(card(page, 'Latte').getByRole('button', { name: 'Customize Latte, 1 in order' })).waitFor()
    await page.close()
  })

  it('the sheet closes by its X and has no handle; dragging it does nothing (D126, D343)', async () => {
    const page = await phone('/c/nuk')
    await card(page, 'Latte').getByRole('button', { name: 'Customize Latte', exact: true }).click()
    const sheet = dialog(page)
    await sheet.getByRole('radiogroup', { name: /^Size/ }).waitFor()
    expect(await sheet.locator('[data-slot="handle"]').count()).toBe(0)
    const title = (await sheet.getByText('Latte', { exact: true }).last().boundingBox())!
    await page.mouse.move(title.x + 10, title.y + 5)
    await page.mouse.down()
    for (let step = 1; step <= 10; step++) await page.mouse.move(title.x + 10, title.y + 5 + step * 40)
    await page.mouse.up()
    await page.waitForTimeout(500)
    expect(await sheet.count()).toBe(1)
    await sheet.getByRole('button', { name: 'Close' }).click()
    await expect.poll(() => sheet.count()).toBe(0)
    await page.close()
  })

  it('a closed branch: no round buttons, and the choices\' button is off, grey, with what to know under it', async () => {
    const page = await phone('/c/nuk', { stored: { 'nuk-cafe:branch': seed.closedBranchId } })
    await visible(page.getByText('Closed now')).first().waitFor()
    expect(await visible(page.getByRole('button', { name: /^(Add|Customize) / })).count()).toBe(0)
    await visible(card(page, 'Latte').getByRole('button', { name: 'Latte', exact: true })).click()
    const main = dialog(page).getByRole('button', { name: 'Closed now' })
    expect(await main.isDisabled()).toBe(true)
    // Not the cafe's color made paler: it would still look pressable.
    const primary = await page.evaluate(() => {
      const probe = document.body.appendChild(Object.assign(document.createElement('div'), { className: 'bg-primary' }))
      const color = getComputedStyle(probe).backgroundColor
      probe.remove()
      return color
    })
    expect(await main.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(primary)
    await page.close()
  })

  it('fits 320 and 360 px, and with large text', async () => {
    for (const width of [320, 360]) {
      const page = await phone('/c/nuk', { width })
      expect(await noSidewaysScroll(page), `${width}px`).toBe(true)
      await page.evaluate(() => (document.documentElement.style.fontSize = '22px'))
      expect(await noSidewaysScroll(page), `${width}px, large text`).toBe(true)
      await page.close()
    }
  })
})

describe('the bottom bar', () => {
  it('is on the menu, Orders, an order and Account, marks the page, and not at checkout, sign-in or a table\'s page', async () => {
    const { cookie } = await newAccount('Bar Person')
    const order = await placeOrder(cookie, ['Banana Bread'])
    for (const [path, name, current] of [['/c/nuk', 'Menu', 'page'], ['/c/nuk/orders', 'Orders', 'page'], [`/c/nuk/orders/${order.id}`, 'Orders', 'true'], ['/c/nuk/account', 'Account', 'page']] as const) {
      const page = await phone(path, { cookie })
      await expect.poll(() => tab(page, name).getAttribute('aria-current'), { message: path }).toBe(current)
      expect(await nav(page).locator('[aria-current]').count(), path).toBe(1)
      const bar = (await nav(page).boundingBox())!
      expect(Math.round(bar.y + bar.height), path).toBe(844)
      // The page ends above it.
      expect(await page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).paddingBottom) + Number.parseFloat(getComputedStyle(document.body).paddingBottom)), path).toBeGreaterThanOrEqual(Math.floor(bar.height))
      await page.close()
    }
    for (const path of ['/c/nuk/checkout', '/sign-in', '/table/not-a-table']) {
      const page = await phone(path)
      await page.getByRole('heading', { level: 1 }).first().waitFor()
      expect(await nav(page).count(), path).toBe(0)
      await page.close()
    }
    // From `sm` nothing changed.
    const wide = await phone('/c/nuk', { width: 768 })
    expect(await nav(wide).isVisible()).toBe(false)
    await wide.close()
  })

  it('says an order is in progress, and steps aside while typing', async () => {
    const { cookie } = await newAccount('Dot Person')
    await placeOrder(cookie, ['Banana Bread'])
    const page = await phone('/c/nuk', { cookie })
    await expect.poll(() => tab(page, 'Orders').textContent()).toContain('an order is in progress')
    await visible(page.getByRole('button', { name: 'Search the menu' })).click()
    await page.getByRole('searchbox', { name: 'Search the menu' }).filter({ visible: true }).fill('tea')
    await expect.poll(() => nav(page).isVisible()).toBe(false)
    await page.close()
  })

  it('Menu, Orders, Menu keeps the place in the menu', async () => {
    const page = await phone('/c/nuk')
    await page.evaluate(() => window.scrollTo({ top: 1800, behavior: 'instant' }))
    await expect.poll(() => page.evaluate(() => Math.round(window.scrollY))).toBe(1800)
    await tab(page, 'Orders').click()
    await page.getByRole('heading', { name: 'No orders yet' }).waitFor()
    await tab(page, 'Menu').click()
    await expect.poll(() => page.evaluate(() => Math.abs(window.scrollY - 1800))).toBeLessThan(20)
    await page.close()
  })
})

describe('the room above the bars (D348)', () => {
  const order = (page: Page) => page.getByRole('toolbar', { name: 'Your order' })
  const addBread = (page: Page) => visible(card(page, 'Banana Bread').getByRole('button', { name: 'Add Banana Bread to order' })).click()
  /** At the menu's end, how far the last item ends above the order's bar. */
  async function gap(page: Page) {
    await order(page).getByRole('link', { name: /^View order/ }).waitFor()
    return page.evaluate(() => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
      const last = [...document.querySelectorAll('article')].at(-1)!.getBoundingClientRect().bottom
      return document.querySelector('[role=toolbar][aria-label="Your order"]')!.getBoundingClientRect().top - last
    })
  }
  const clear = (page: Page, when: string) => expect.poll(() => gap(page), { message: when }).toBeGreaterThanOrEqual(0)

  it.each([360, 390, 639])('at %ipx the last item ends above the order\'s bar, wherever the customer comes from', { timeout: 60_000 }, async (width) => {
    const page = await phone('/c/nuk', { width })
    await addBread(page)
    await clear(page, 'just added')
    const fresh = await gap(page)
    const same = (when: string) => expect.poll(async () => Math.abs(await gap(page) - fresh), { message: when }).toBeLessThan(2)
    await page.reload({ waitUntil: 'load' })
    await same('reload')

    await order(page).getByRole('link', { name: /^View order/ }).click()
    await visible(page.getByRole('button', { name: 'Place order', exact: true })).waitFor()
    // Your order has its own bar and no navigation: its end is clear of it too.
    await expect.poll(() => page.evaluate(() => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
      const bar = [...document.querySelectorAll('[role=toolbar]')].find(element => element.checkVisibility())!
      return bar.getBoundingClientRect().top - document.querySelector('textarea')!.getBoundingClientRect().bottom
    })).toBeGreaterThanOrEqual(0)
    await page.goBack()
    await same('back from Your order')

    await tab(page, 'Orders').click()
    await page.getByRole('heading', { name: 'No orders yet' }).waitFor()
    await tab(page, 'Menu').click()
    await same('from Orders')

    await visible(card(page, 'Banana Bread').getByRole('button', { name: /^Change quantity/ })).click()
    await visible(card(page, 'Banana Bread').getByRole('button', { name: 'Remove Banana Bread' })).click()
    await expect.poll(() => order(page).count()).toBe(0)
    await addBread(page)
    await same('emptied and filled')
    await page.close()
  })

  it('follows the navigation past 640px and back', async () => {
    const page = await phone('/c/nuk')
    await addBread(page)
    await clear(page, '390px')
    const room = () => page.evaluate(() => Number.parseFloat(getComputedStyle(document.documentElement).paddingBottom))
    const narrow = await room()
    await page.setViewportSize({ width: 700, height: 844 })
    await clear(page, '700px')
    // The navigation's 57px are gone with it.
    await expect.poll(async () => Math.round(narrow - await room())).toBe(57)
    await page.setViewportSize({ width: 390, height: 844 })
    await expect.poll(room).toBe(narrow)
    await clear(page, '390px again')
    await page.close()
  })
})

describe('Orders', () => {
  it('a completed order says what it was, and Order again fills the order from the list', async () => {
    const { cookie } = await newAccount('Again Person')
    const order = await placeOrder(cookie, ['Banana Bread', 'Blueberry Muffin'])
    await sql('update orders set status = ?, paid_at = placed_at, ready_at = placed_at, completed_at = placed_at where id = ?', ['completed', order.id])
    const page = await phone('/c/nuk/orders', { cookie })
    await page.getByRole('link', { name: /, Completed: Banana Bread, Blueberry Muffin, \$4\.25/ }).waitFor()
    await page.getByRole('button', { name: 'Order again: Banana Bread, Blueberry Muffin' }).click()
    await page.waitForURL(u => u.pathname === '/c/nuk/checkout')
    await page.getByRole('toolbar', { name: 'Place your order' }).getByText('$4.25', { exact: true }).waitFor()
    await page.close()
  })

  it('the menu offers the last finished order again, and not while an order is in progress, closed, or for a visitor (D343)', async () => {
    const { cookie } = await newAccount('Usual Person')
    const order = await placeOrder(cookie, ['Banana Bread', 'Blueberry Muffin'])
    const row = (page: Page) => page.getByRole('region', { name: 'Your last order' })
    let page = await phone('/c/nuk', { cookie })
    await page.getByRole('link', { name: /^Order \d{3} · / }).waitFor()
    expect(await row(page).count()).toBe(0)
    await page.close()

    await sql('update orders set status = ?, paid_at = placed_at, ready_at = placed_at, completed_at = placed_at where id = ?', ['completed', order.id])
    page = await phone('/c/nuk', { cookie, stored: { 'nuk-cafe:branch': seed.closedBranchId } })
    await page.getByText('Closed now').first().waitFor()
    expect(await row(page).count()).toBe(0)
    await page.close()

    page = await phone('/c/nuk', { cookie })
    await row(page).getByText('Banana Bread, Blueberry Muffin').waitFor()
    await row(page).getByRole('button', { name: /^Order again/ }).click()
    await page.waitForURL(u => u.pathname === '/c/nuk/checkout')
    await page.getByRole('toolbar', { name: 'Place your order' }).getByText('$4.25', { exact: true }).waitFor()
    await page.close()

    // A visitor without a session asks for no orders at all.
    page = await createPage()
    await asNewVisitor(page)
    const asked: string[] = []
    page.on('request', request => /\/shop\/orders/.test(request.url()) && asked.push(request.url()))
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await card(page, 'Latte').waitFor()
    await page.waitForTimeout(500)
    expect(asked).toEqual([])
    await page.close()
  })
})

describe('the account page', () => {
  it('signed in: the account, its settings, and Delete account apart at the end', async () => {
    const { cookie, email } = await newAccount('Account Person')
    const page = await phone('/c/nuk/account', { cookie })
    await page.getByText(email).waitFor()
    expect(await page.getByText('Account Person').first().isVisible()).toBe(true)
    const signOut = (await page.getByRole('button', { name: 'Sign out' }).boundingBox())!
    const remove = (await page.getByRole('button', { name: 'Delete account' }).boundingBox())!
    expect(remove.y).toBeGreaterThan(signOut.y + signOut.height + 20)
    await page.getByRole('button', { name: 'Sign out' }).click()
    await page.getByRole('link', { name: 'Create account' }).waitFor()
    expect(await page.getByText(email).count()).toBe(0)
    await page.close()
  })

  it('signed out: sign in (coming back here), create account, appearance, and no "Not you?"; the page itself says nothing about anyone', async () => {
    const page = await phone('/c/nuk/account')
    const signIn = page.getByRole('main').getByRole('link', { name: 'Sign in' })
    expect(await signIn.getAttribute('href')).toContain(`redirect=${encodeURIComponent('/c/nuk/account')}`.replaceAll('%2F', '/'))
    await page.getByRole('link', { name: 'Create account' }).waitFor()
    await page.getByRole('button', { name: 'Dark' }).waitFor()
    expect(await page.getByRole('button', { name: /Not you/ }).count()).toBe(0)
    await page.close()

    const { cookie, email } = await newAccount('Never Cached')
    const html = await (await fetch(url('/c/nuk/account'), { headers: { cookie } })).text()
    expect(html).not.toContain(email)
    expect(html).not.toContain('Never Cached')
  })

  it('a guest: "Not you?" clears this device', async () => {
    const page = await phone('/c/nuk')
    await visible(card(page, 'Banana Bread').getByRole('button', { name: 'Add Banana Bread to order' })).click()
    await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
    await page.getByLabel('Note for the cafe').fill('Less ice')
    // The bar steps aside for the keyboard: done typing brings the button back.
    await page.getByLabel('Note for the cafe').blur()
    await page.getByRole('button', { name: 'Place order', exact: true }).click()
    await page.getByRole('heading', { name: /^Your number \d{3}$/ }).waitFor()
    await tab(page, 'Account').click()
    await page.getByRole('button', { name: 'Not you? Clear this device' }).click()
    await dialog(page).getByRole('button', { name: /Clear/ }).click()
    await page.waitForURL(u => u.pathname === '/c/nuk')
    await tab(page, 'Account').click()
    await page.getByRole('link', { name: 'Create account' }).waitFor()
    expect(await page.getByRole('button', { name: /Not you/ }).count()).toBe(0)
    await page.close()
  })
})
