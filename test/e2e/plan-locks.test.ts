import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { expect, inject, it } from 'vitest'
import { allowBrowserProblems } from './support/browser-problems'
import { asNewVisitor, clientHeaders } from './support/client-address'
import { e2eDatabase } from './support/database'
import { setupE2e } from './support/mock-api'

await setupE2e()

// A plan that ends and is renewed (D328, step 4), on the built server and its seeded database, no
// mocks. Plan Lab is only this file's: on Free its second branch and the person added last are locked.
// The rules themselves are tested in server/tests/plan-locks.test.ts and plan-lock-routes.test.ts.

const cafe = inject('shopSeed').planLab
const { dbFile } = inject('shopSeed')
const at = (path = '') => url(`/c/${cafe.slug}${path}`)
const PHONE = { width: 390, height: 844 }
const TABLET = { width: 1180, height: 820 }
const REFUSED = 'You can\'t use this counter at the moment'

async function setPlan(plan: 'free' | 'business') {
  const client = e2eDatabase(dbFile)
  try {
    await client.execute({ sql: 'update tenant_plans set plan = ?, paid_until = ?, version = version + 1 where tenant_id = ?', args: [plan, plan === 'free' ? null : '2099-12-31', cafe.id] })
  }
  finally {
    client.close()
  }
}

/** Runs `body` on the Free plan, and always renews for the next test. */
async function whileFree(body: () => Promise<unknown>) {
  await setPlan('free')
  try {
    await body()
  }
  finally {
    await setPlan('business')
  }
}

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).filter({ visible: true })
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true }).filter({ visible: true })
const visible = (page: Page, text: string | RegExp) => page.getByText(text).filter({ visible: true }).first()
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

/** What the counter offers while no new order can be made: the queue and Finished, on a phone's bar too (D342). */
async function onlyFinishes(page: Page) {
  await button(page, /^More/).click()
  await page.getByRole('menuitem', { name: 'Sign out' }).waitFor()
  expect(await page.getByRole('menuitem', { name: /Reports|Dining tables|online orders/ }).count()).toBe(0)
  await page.keyboard.press('Escape')
  const size = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  const bar = page.getByRole('navigation', { name: 'Counter' })
  await bar.getByRole('button', { name: /^More/ }).waitFor()
  expect(await bar.getByRole('link', { name: 'Sold out' }).count()).toBe(0)
  expect(await bar.getByRole('button', { name: 'New order' }).isDisabled()).toBe(true)
  await bar.getByRole('link', { name: 'Finished today' }).waitFor()
  await page.setViewportSize(size)
  await link(page, 'New order').or(button(page, 'New order')).waitFor()
}

async function newPage(size = TABLET) {
  const page = await createPage()
  await asNewVisitor(page)
  await page.setViewportSize(size)
  return page
}

async function signIn(page: Awaited<ReturnType<typeof newPage>>, path: '/counter/sign-in' | '/admin/login', person: { email: string, password: string }) {
  await page.goto(at(path), { waitUntil: 'hydration' })
  await page.getByLabel('Email').fill(person.email)
  await page.getByLabel('Password', { exact: true }).fill(person.password)
  await button(page, 'Sign in').click()
}

/** A guest on a phone scans the second branch's table and orders one coffee. */
async function orderAtSecondTable() {
  const page = await newPage(PHONE)
  await page.goto(url(`/table/${cafe.secondTableToken}`), { waitUntil: 'hydration' })
  await button(page, `Add ${cafe.itemName} to order`).first().click()
  await page.goto(at('/checkout'), { waitUntil: 'hydration' })
  await page.getByLabel('Name (optional)').fill('Early guest')
  // The bar with Place order steps aside while someone types on a phone.
  await page.getByLabel('Name (optional)').blur()
  await button(page, /^Place order/).click()
  const heading = page.getByRole('heading', { name: /^Your number \d{3}$/ })
  await heading.waitFor()
  return { page, id: new URL(page.url()).pathname.split('/').pop()!, number: (await heading.innerText()).slice(-3) }
}

/** The owner takes cash at the second branch's counter, through the API. */
async function pay(orderId: string) {
  const headers = { 'content-type': 'application/json', 'origin': new URL(url('/')).origin }
  const signedIn = await fetch(url('/api/auth/sign-in/email'), { method: 'POST', headers: { ...headers, ...clientHeaders() }, body: JSON.stringify({ email: cafe.owner.email, password: cafe.owner.password }) })
  const cookie = signedIn.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
  const response = await fetch(url(`/api/c/${cafe.slug}/counter/${cafe.secondBranchId}/orders/${orderId}/pay`), { method: 'POST', headers: { ...headers, cookie, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify({ version: 1, method: 'cash_usd' }) })
  expect(response.status, await response.text()).toBe(200)
}

it('a customer at a locked branch, on a phone: the menu from the table\'s code still opens and takes no order; another branch does', { timeout: 120_000 }, async () => {
  allowBrowserProblems(/409/)
  const page = await newPage(PHONE)
  await page.goto(url(`/table/${cafe.secondTableToken}`), { waitUntil: 'hydration' })
  await button(page, `Add ${cafe.itemName} to order`).first().click()
  await page.goto(at('/checkout'), { waitUntil: 'hydration' })
  await page.getByLabel('Name (optional)').fill('Late guest')
  // The bar with Place order steps aside while someone types on a phone.
  await page.getByLabel('Name (optional)').blur()
  await button(page, 'Place order $3.00').waitFor()

  await whileFree(async () => {
    // Priced before the plan ended: the order itself is refused, in words, and stays in the browser.
    await button(page, 'Place order $3.00').click()
    await visible(page, 'Second Street isn\'t taking online orders.').waitFor()
    await visible(page, 'Your items are kept here.').waitFor()
    await expect.poll(() => button(page, /^Place order/).isDisabled()).toBe(true)
    expect(await fits(page)).toBe(true)

    await page.goto(url(`/table/${cafe.secondTableToken}`), { waitUntil: 'hydration' })
    await visible(page, 'This branch isn\'t taking online orders').waitFor()
    await visible(page, cafe.itemName).waitFor()
    // The order from before is still in this browser; its item has no button to add more here (D341).
    await page.getByRole('link', { name: /View order/ }).waitFor()
    const item = page.getByRole('article', { name: cafe.itemName, exact: true })
    expect(await item.getByRole('button').filter({ visible: true }).allTextContents()).toEqual([expect.stringContaining(cafe.itemName)])
    expect(await fits(page)).toBe(true)

    // Someone who chose nothing gets the open branch.
    const other = await newPage(PHONE)
    await other.goto(at(), { waitUntil: 'hydration' })
    await visible(other, 'Bean Street').waitFor()
    await button(other, `Add ${cafe.itemName} to order`).first().click()
    await other.goto(at('/checkout'), { waitUntil: 'hydration' })
    await button(other, 'Place order $3.00').waitFor()
  })
})

it('an order placed before the end is finished at the locked branch, and its customer keeps following it', { timeout: 150_000 }, async () => {
  allowBrowserProblems(/403/)
  const { page: customer, id, number } = await orderAtSecondTable()
  const counter = await newPage()
  await signIn(counter, '/counter/sign-in', cafe.owner)
  await link(counter, 'Second Street').click()
  await visible(counter, number).waitFor()
  await link(counter, 'Sold out').waitFor()

  await whileFree(async () => {
    // The tablet left open notices by itself.
    await visible(counter, 'This branch is locked by the cafe\'s plan: no new orders. You can finish the ones below').waitFor({ timeout: 25_000 })
    expect(await link(counter, 'Sold out').count()).toBe(0)
    await onlyFinishes(counter)
    // Any other counter page there leads back to the queue.
    await counter.goto(at(`/counter/${cafe.secondBranchId}/sold-out`), { waitUntil: 'hydration' })
    await counter.waitForURL(address => address.pathname === `/c/${cafe.slug}/counter/${cafe.secondBranchId}`)
    await button(counter, `Take payment: order ${number}`).waitFor()
    await pay(id)
    await button(counter, `Mark ready: order ${number}`).click({ timeout: 25_000 })
    await button(counter, `Complete: order ${number}`).click({ timeout: 25_000 })
    await expect.poll(() => counter.getByText(number, { exact: true }).filter({ visible: true }).count(), { timeout: 25_000 }).toBe(0)
    // The customer's page followed it to the end.
    await visible(customer, /picked up|completed|enjoy/i).waitFor({ timeout: 25_000 })
  })
  await link(counter, 'Sold out').waitFor({ timeout: 25_000 })
})

it('a locked person reads whom to ask, stays signed in, and is let in again by the owner making room', { timeout: 150_000 }, async () => {
  allowBrowserProblems(/403/)
  // At the counter when the plan ends.
  const tablet = await newPage()
  await signIn(tablet, '/counter/sign-in', cafe.last)
  await link(tablet, 'Bean Street').click()
  await link(tablet, 'Sold out').waitFor()

  await whileFree(async () => {
    await tablet.getByRole('heading', { name: REFUSED }).waitFor({ timeout: 25_000 })
    await visible(tablet, 'Ask the cafe\'s owner.').waitFor()
    expect(await tablet.locator('body').innerText()).not.toMatch(/\$|wrong|incorrect/i)

    // Signing in on a phone: the same answer, not "wrong password".
    const phone = await newPage(PHONE)
    await signIn(phone, '/counter/sign-in', cafe.last)
    await phone.getByRole('heading', { name: REFUSED }).waitFor()
    expect(await phone.getByLabel('Password', { exact: true }).count()).toBe(0)
    expect(await fits(phone)).toBe(true)
    await button(phone, 'Check again').click()
    await phone.getByRole('heading', { name: REFUSED }).waitFor()

    // The person added first keeps working.
    const first = await newPage()
    await signIn(first, '/counter/sign-in', cafe.first)
    await link(first, 'Sold out').waitFor()

    // The owner sees who and which, and why; a locked branch's settings can be read, not changed.
    const owner = await newPage(PHONE)
    await signIn(owner, '/admin/login', cafe.owner)
    await owner.waitForURL(address => address.pathname === `/c/${cafe.slug}/admin`)
    await owner.goto(at('/admin/plan'), { waitUntil: 'hydration' })
    await visible(owner, 'Locked now: 1 branch and 1 staff').waitFor()
    await visible(owner, 'Branches: Second Street.').waitFor()
    await visible(owner, 'Staff: Borey Late.').waitFor()
    expect(await fits(owner)).toBe(true)
    await owner.goto(at('/admin/branches'), { waitUntil: 'hydration' })
    await visible(owner, 'Some branches are locked').waitFor()
    expect(await fits(owner)).toBe(true)
    await owner.getByRole('link', { name: /Second Street/ }).click()
    await visible(owner, 'This branch is locked').waitFor()
    expect(await owner.getByLabel('Branch name').isDisabled()).toBe(true)
    expect(await fits(owner)).toBe(true)

    await owner.goto(at('/admin/staff'), { waitUntil: 'hydration' })
    await owner.getByTestId('staff-locked').getByText('1 person is locked').waitFor()
    await owner.getByRole('button', { name: `Actions for ${cafe.first.name}` }).click()
    await owner.getByRole('menuitem', { name: 'Disable' }).click()
    await owner.getByRole('dialog').getByRole('button', { name: /Disable/ }).click()
    await owner.getByTestId('staff-locked').waitFor({ state: 'detached' })

    // The next person opens by itself.
    await button(phone, 'Check again').click()
    await visible(phone, 'Bean Street').waitFor()
  })
})
