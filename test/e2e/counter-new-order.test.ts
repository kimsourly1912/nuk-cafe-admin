import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { afterAll, describe, expect, inject, it } from 'vitest'
import type { CounterQueue } from '#shared/contracts/orders'
import type { CounterSession } from '#shared/contracts/identity'
import type { PublicMenu } from '#shared/contracts/public-menu'
import { allowBrowserProblems } from './support/browser-problems'
import { asNewVisitor } from './support/client-address'
import { e2eDatabase } from './support/database'
import { setupE2e, toast } from './support/mock-api'

await setupE2e()

// New order at the counter (D340) against the e2e server's seeded database: the seeded cashier makes
// orders at Riverside for a customer without a phone, and takes their money.

const seed = inject('shopSeed')
const counter = `/c/nuk/counter/${seed.openBranchId}`
const ordersPath = `/api${counter}/orders`

// Whatever a test left unpaid ends, so the queue other files read stays short.
afterAll(async () => {
  const client = e2eDatabase(seed.dbFile)
  try {
    await client.execute({ sql: 'update orders set payment_due_at = ? where branch_id = ? and placed_by is not null and status = \'awaiting_payment\'', args: [Date.now() - 1000, seed.openBranchId] })
  }
  finally {
    client.close()
  }
})

/** The cashier on New order, opened from the queue's button. */
async function onNewOrder(size = { width: 1180, height: 820 }) {
  const page = await onQueue(size)
  await page.getByRole('link', { name: 'New order' }).click()
  await page.waitForURL(u => u.pathname === `${counter}/new`)
  await page.getByRole('heading', { name: 'New order' }).waitFor()
  return page
}

async function onQueue(size = { width: 1180, height: 820 }, prepare?: (page: Page) => Promise<void>) {
  const page = await createPage()
  await asNewVisitor(page)
  await prepare?.(page)
  await page.setViewportSize(size)
  await page.goto(url('/c/nuk/counter/sign-in'), { waitUntil: 'hydration' })
  await page.getByLabel('Email').fill(seed.customers.cashier.email)
  await page.getByLabel('Password', { exact: true }).fill(seed.customers.cashier.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.waitForURL(u => u.pathname === counter)
  return page
}

const thisOrder = (page: Page) => page.getByRole('complementary', { name: 'This order' })
const addBread = (page: Page) => page.getByRole('button', { name: /^Add Banana Bread/ }).click()
const createButton = (page: Page) => page.getByRole('button', { name: /^Create order/ })

/** The payment opened on the order just made; its number. */
async function paymentOpen(page: Page) {
  await page.waitForURL(u => u.pathname === counter && !u.search)
  const title = page.getByRole('dialog').getByRole('heading').first()
  await title.waitFor()
  return (await title.textContent())!.match(/\d{3,}/)![0]
}

const fitsTheScreen = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

describe('New order at the counter (D340)', () => {
  it('an item with add-ons and a note, paid in cash and marked ready; it isn\'t announced as new here', { timeout: 60_000 }, async () => {
    const page = await onNewOrder()
    expect(await createButton(page).isDisabled()).toBe(true)

    // Search, then the customer menu's own dialog: the size and an add-on.
    await page.getByPlaceholder('Search the menu').fill('khmer iced')
    await page.getByRole('button', { name: 'Customize Khmer Iced Coffee' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Extra shot').click()
    await dialog.getByRole('button', { name: /^Add to order/ }).click()
    await dialog.waitFor({ state: 'hidden' })
    const order = thisOrder(page)
    await order.getByText(/Extra shot/).waitFor()
    await order.getByRole('button', { name: 'Add a note' }).click()
    await order.getByLabel('Note for Khmer Iced Coffee').fill('No straw')
    await createButton(page).click()

    const number = await paymentOpen(page)
    const panel = page.getByRole('dialog')
    await panel.getByText('Counter order').first().waitFor()
    await panel.getByText(/Extra shot/).waitFor()
    await panel.getByText('No straw').waitFor()
    await panel.getByRole('button', { name: /^Confirm payment/ }).click()
    await toast(page, `Order ${number} paid`).waitFor()

    const card = page.getByRole('article', { name: `Order ${number}` })
    await card.getByText('Counter order · Pickup').waitFor()
    await card.getByText('Customer', { exact: true }).waitFor()
    expect(await card.getByText('New', { exact: true }).count()).toBe(0)
    await page.getByRole('button', { name: `Mark ready: order ${number}` }).click()
    await page.getByRole('region', { name: /^Ready/ }).getByRole('article', { name: `Order ${number}` }).waitFor()
    // Back doesn't return to the order already made.
    await page.goBack()
    expect(new URL(page.url()).pathname).not.toBe(`${counter}/new`)
  })

  it('on a phone: a table and a name, from the bottom bar\'s sheet, nothing wider than the screen', async () => {
    const page = await onNewOrder({ width: 320, height: 700 })
    await addBread(page)
    expect(await fitsTheScreen(page)).toBe(true)
    await page.getByRole('button', { name: 'View order' }).click()
    const sheet = page.getByRole('dialog', { name: 'This order' })
    await sheet.getByRole('combobox', { name: 'Pickup or table' }).click()
    await page.getByRole('option', { name: 'T01 · Main floor' }).click()
    await sheet.getByLabel('Customer\'s name').fill('Dara')
    expect(await fitsTheScreen(page)).toBe(true)
    await createButton(page).click()
    await paymentOpen(page)
    await page.getByRole('dialog').getByText('Dine-in · Table T01').waitFor()
    await page.getByRole('dialog').getByText('Dara', { exact: true }).waitFor()
  })

  it('on a phone: the counter\'s own rows and item dialog, not the customer\'s phone style (D341)', async () => {
    const page = await onNewOrder({ width: 390, height: 844 })
    const bread = page.getByRole('article', { name: 'Banana Bread', exact: true })
    await bread.getByRole('button', { name: /^Add Banana Bread/ }).filter({ visible: true }).click()
    // The stepper stays in the row; a customer's round button would show the count alone.
    await bread.getByRole('textbox', { name: 'Quantity of Banana Bread' }).filter({ visible: true }).waitFor()
    await page.getByRole('article', { name: 'Khmer Iced Coffee', exact: true }).getByRole('button', { name: 'Customize Khmer Iced Coffee' }).filter({ visible: true }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: /^Add to order · / }).waitFor()
    expect(await dialog.locator('[data-slot="handle"]').count()).toBe(0)
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: 'View order' }).click()
    await dialog.getByRole('button', { name: 'Remove Banana Bread' }).waitFor()
    await page.close()
  })

  it('no connection, then a lost answer: the order stays, can\'t be edited, and trying again makes one order', { timeout: 60_000 }, async () => {
    allowBrowserProblems(/request failed: (GET|POST) \/api\//)
    const page = await onNewOrder()
    await addBread(page)
    const sent: { key: string | undefined, body: string | null }[] = []
    const made: string[] = []
    let attempt = 0
    await page.route(`**${ordersPath}`, async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      sent.push({ key: route.request().headers()['idempotency-key'], body: route.request().postData() })
      attempt++
      // First it never leaves the tablet, then it's saved but the answer is lost.
      if (attempt === 1) return route.abort('internetdisconnected')
      const response = await route.fetch()
      made.push((await response.json() as { id: string }).id)
      if (attempt === 2) return route.abort('connectionreset')
      await route.fulfill({ response })
    })
    await createButton(page).click()
    await page.getByRole('alert').getByText(/No connection\. The order is still here/).waitFor()
    await thisOrder(page).getByText('Banana Bread').first().waitFor()
    expect(await thisOrder(page).getByRole('button', { name: 'Remove Banana Bread' }).isDisabled()).toBe(true)
    expect(await thisOrder(page).getByLabel('Customer\'s name').isDisabled()).toBe(true)

    const again = page.getByRole('button', { name: 'Try again' })
    await again.click()
    await expect.poll(() => made.length).toBe(1)
    await again.click()
    await paymentOpen(page)
    expect(sent).toHaveLength(3)
    expect(new Set(sent.map(request => request.key)).size).toBe(1)
    expect(new Set(sent.map(request => request.body)).size).toBe(1)
    expect(new Set(made).size).toBe(1)
  })

  it('a price that changed is refused and shown with the old one, then the order goes through', async () => {
    const page = await onQueue()
    // The tablet read the menu while Banana Bread was $1.00; the server asks $2.25.
    let old = true
    await page.route('**/api/c/nuk/public/menu?*', async (route) => {
      const response = await route.fetch()
      const menu = await response.json() as PublicMenu
      if (old) {
        for (const item of menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)])) {
          if (item.name === 'Banana Bread') item.variations[0]!.priceMinor = 100
        }
      }
      await route.fulfill({ response, json: menu })
    })
    await page.getByRole('link', { name: 'New order' }).click()
    await addBread(page)
    await page.getByRole('button', { name: 'Create order · $1.00' }).waitFor()
    old = false
    await page.getByRole('button', { name: 'Create order · $1.00' }).click()
    await page.getByRole('alert').getByText(/Prices have changed/).waitFor()
    await thisOrder(page).getByText('Prices changed', { exact: true }).waitFor()
    await thisOrder(page).getByRole('listitem').filter({ hasText: /Banana Bread:\s*was \$1\.00\s*\$2\.25/ }).waitFor()
    await page.getByRole('button', { name: 'Create order · $2.25' }).click()
    await paymentOpen(page)
  })

  it('asks before leaving with items, starts empty next time, and never touches the customer\'s cart', async () => {
    const page = await onNewOrder()
    await addBread(page)
    await page.getByRole('link', { name: 'Back to queue' }).click()
    const question = page.getByRole('dialog', { name: 'Discard unsaved changes?' })
    await question.getByRole('button', { name: 'Keep editing' }).click()
    await question.waitFor({ state: 'hidden' })
    expect(new URL(page.url()).pathname).toBe(`${counter}/new`)
    await thisOrder(page).getByText('Banana Bread').first().waitFor()

    // Signing out asks too.
    await page.getByRole('button', { name: /account: Sophea Keo/ }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await question.getByRole('button', { name: 'Keep editing' }).click()
    await question.waitFor({ state: 'hidden' })

    await page.getByRole('link', { name: 'Back to queue' }).click()
    await question.getByRole('button', { name: 'Discard' }).click()
    await page.waitForURL(u => u.pathname === counter)
    expect(await page.evaluate(() => localStorage.getItem('nuk-cafe:cart') ?? '{}')).toBe('{}')
    await page.getByRole('link', { name: 'New order' }).click()
    await thisOrder(page).getByText('Nothing in this order yet').waitFor()
  })

  it('with the keyboard alone: an item, a table, and the order made', async () => {
    const page = await onNewOrder()
    await page.keyboard.press('/')
    await page.keyboard.type('banana bread')
    await page.keyboard.press('Enter')
    const add = page.getByRole('button', { name: /^Add Banana Bread/ })
    await expect.poll(() => add.count()).toBe(1)
    /** Tabs until the control has focus: reachable, in the page's order. */
    async function tabTo(name: RegExp) {
      for (let presses = 0; presses < 40; presses++) {
        await page.keyboard.press('Tab')
        const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim() ?? '')
        if (name.test(focused)) return
      }
      throw new Error(`Tab never reached ${name}`)
    }
    await tabTo(/^Add Banana Bread/)
    await page.keyboard.press('Enter')
    await tabTo(/^Pickup or table/)
    await page.keyboard.press('Enter')
    await page.getByRole('option', { name: 'T01 · Main floor' }).waitFor()
    await page.keyboard.type('T01')
    const highlighted = page.locator('[role=option][data-highlighted]')
    for (let presses = 0; presses < 3 && !/T01/.test((await highlighted.allTextContents()).join()); presses++) await page.keyboard.press('ArrowDown')
    await expect.poll(() => highlighted.textContent()).toContain('T01')
    await page.keyboard.press('Enter')
    await expect.poll(() => page.getByRole('combobox', { name: 'Pickup or table' }).textContent()).toContain('T01')
    await tabTo(/^Create order/)
    await page.keyboard.press('Enter')
    await paymentOpen(page)
    await page.getByRole('dialog').getByText('Dine-in · Table T01').waitFor()
  })

  it('the button: on while online orders are paused; off with the reason while closed; gone without the permission', async () => {
    let change: (queue: CounterQueue) => void = (queue) => {
      queue.pause = { ...queue.pause, pausedUntil: new Date(Date.now() + 1_800_000).toISOString(), reason: null, pausedByName: 'Dara' }
    }
    const page = await onQueue(undefined, async (page) => {
      await page.route(`**${ordersPath}`, async (route) => {
        const response = await route.fetch()
        const queue = await response.json() as CounterQueue
        change(queue)
        await route.fulfill({ response, json: queue })
      })
    })
    await page.getByText(/Online orders paused until/).waitFor()
    expect(await page.getByRole('link', { name: 'New order' }).count()).toBe(1)

    change = (queue) => {
      queue.opening = { openNow: false, closesInMinutes: null, nextOpening: { inDays: 1, weekday: 1, startMinute: 420 } }
    }
    await page.reload()
    await page.getByText('Closed now · Opens tomorrow at 7:00 AM').waitFor()
    const button = page.getByRole('button', { name: 'New order' })
    expect(await button.isDisabled()).toBe(true)
    // The notice under it is the button's reason, for a screen reader too.
    const reason = await button.getAttribute('aria-describedby')
    expect(await page.locator(`#${reason}`).textContent()).toContain('Closed now · Opens tomorrow at 7:00 AM')

    await page.route('**/api/c/nuk/counter/me', async (route) => {
      const response = await route.fetch()
      const session = await response.json() as CounterSession
      for (const branch of session.branches) branch.permissions = branch.permissions.filter(permission => permission !== 'order:create')
      await route.fulfill({ response, json: session })
    })
    await page.reload()
    await page.getByRole('link', { name: 'Finished today' }).waitFor()
    expect(await page.getByText('New order', { exact: true }).count()).toBe(0)
    // Opening an error page by its address: Nuxt logs the error it raises while starting (NUXT_E1005).
    allowBrowserProblems(/\[NUXT_E1005\]/)
    await page.goto(url(`${counter}/new`))
    await page.getByText('No access to this page').first().waitFor()
  })
})
