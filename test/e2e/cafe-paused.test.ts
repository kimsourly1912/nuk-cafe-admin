import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { expect, inject, it } from 'vitest'
import type { Order } from '#shared/contracts/orders'
import { allowBrowserProblems } from './support/browser-problems'
import { asNewVisitor, clientHeaders } from './support/client-address'
import { e2eDatabase } from './support/database'
import { setupE2e } from './support/mock-api'

await setupE2e()

// The platform pauses a cafe that has orders (D142, D323), on the built server and its seeded
// database, no mocks: no new orders, and the ones it has are finished. Resting Cafe is only this
// file's; its owner also works at the counter.

const cafe = inject('shopSeed').restingCafe
const { dbFile } = inject('shopSeed')
const at = (path = '') => url(`/c/${cafe.slug}${path}`)
const BAR = 'This cafe is paused: no new orders. You can finish the ones below'

async function setStatus(status: 'active' | 'suspended') {
  const client = e2eDatabase(dbFile)
  try {
    await client.execute({ sql: 'update organization set status = ? where id = ?', args: [status, cafe.id] })
  }
  finally {
    client.close()
  }
}

/** Runs `body` with the cafe paused, and always leaves it open for the next test. */
async function whilePaused(body: () => Promise<unknown>) {
  await setStatus('suspended')
  try {
    await body()
  }
  finally {
    await setStatus('active')
  }
}

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: true }).filter({ visible: true })
const link = (page: Page, name: string) => page.getByRole('link', { name, exact: true }).filter({ visible: true })
const visible = (page: Page, text: string | RegExp) => page.getByText(text).filter({ visible: true }).first()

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

async function newPage() {
  const page = await createPage()
  await asNewVisitor(page)
  await page.setViewportSize({ width: 1180, height: 820 })
  return page
}

/** A customer without an account orders one coffee; the page then follows the order. */
async function orderAsGuest() {
  const page = await newPage()
  await page.goto(at(), { waitUntil: 'hydration' })
  await button(page, `Add ${cafe.itemName} to order`).first().click()
  await page.getByRole('complementary', { name: 'Your order' }).getByRole('link', { name: 'Review order' }).click()
  await page.getByLabel('Name (optional)').fill('Patient guest')
  await button(page, 'Place order $3.00').click()
  const heading = page.getByRole('heading', { name: /^Your number \d{3}$/ })
  await heading.waitFor()
  const id = new URL(page.url()).pathname.split('/').pop()!
  return { page, heading, id, number: (await heading.innerText()).slice(-3) }
}

/** The owner signs in at the counter, or at the admin. */
async function signIn(page: Awaited<ReturnType<typeof createPage>>, workspace: 'counter' | 'admin') {
  await page.goto(at(workspace === 'counter' ? '/counter/sign-in' : '/admin/login'), { waitUntil: 'hydration' })
  await page.getByLabel('Email').fill(cafe.owner.email)
  await page.getByLabel('Password', { exact: true }).fill(cafe.owner.password)
  await button(page, 'Sign in').click()
}

async function pay(orderId: string) {
  const signedIn = await fetch(url('/api/auth/sign-in/email'), { method: 'POST', headers: { 'content-type': 'application/json', 'origin': new URL(url('/')).origin, ...clientHeaders() }, body: JSON.stringify({ email: cafe.owner.email, password: cafe.owner.password }) })
  const cookie = signedIn.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
  const response = await fetch(url(`/api/c/${cafe.slug}/counter/${cafe.branchId}/orders/${orderId}/pay`), {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'origin': new URL(url('/')).origin, cookie, 'idempotency-key': crypto.randomUUID() },
    body: JSON.stringify({ version: 1, method: 'cash_usd' }),
  })
  expect(response.status, await response.clone().text()).toBe(200)
  return await response.json() as Order
}

it('a customer keeps following their order, without a way to a new one, and gets the page back after Resume', { timeout: 120_000 }, async () => {
  allowBrowserProblems(/403/)
  const { page, heading } = await orderAsGuest()
  await whilePaused(async () => {
    await visible(page, 'Resting Cafe is paused right now').waitFor({ timeout: 25_000 })
    await visible(page, 'It takes no new orders, but yours goes on: the counter will finish it.').waitFor()
    expect(await heading.isVisible()).toBe(true)
    expect(await link(page, 'Back to the menu').count()).toBe(0)

    // Your orders works too; the menu says that ordering is paused, with the way back to them.
    await page.goto(at('/orders'), { waitUntil: 'hydration' })
    await visible(page, 'Resting Cafe is paused right now').waitFor()
    expect(await link(page, 'Back to menu').count()).toBe(0)
    await page.goto(at(), { waitUntil: 'hydration' })
    await page.getByRole('heading', { name: 'Ordering is paused' }).waitFor()
    await link(page, 'See your orders').click()
    await page.waitForURL(address => address.pathname === `/c/${cafe.slug}/orders`)
    await visible(page, 'Resting Cafe is paused right now').waitFor()
  })
  // Nobody touches the page: its own check finds the cafe open again.
  await expect.poll(() => page.getByText('is paused right now').count(), { timeout: 45_000 }).toBe(0)
})

it('two tablets left open through Pause, Resume and Pause: the order is finished and the counter comes back', { timeout: 180_000 }, async () => {
  allowBrowserProblems(/403/)
  const customer = await orderAsGuest()
  const [first, second] = [await newPage(), await newPage()]
  for (const page of [first, second]) {
    await signIn(page, 'counter')
    await page.waitForURL(address => address.pathname === `/c/${cafe.slug}/counter/${cafe.branchId}`)
    await visible(page, customer.number).waitFor()
    await link(page, 'Sold out').waitFor()
  }

  await whilePaused(async () => {
    for (const page of [first, second]) {
      await visible(page, BAR).waitFor({ timeout: 25_000 })
      expect(await link(page, 'Sold out').count()).toBe(0)
      await onlyFinishes(page)
      expect(await page.getByText(/New orders (show up|appear)/).filter({ visible: true }).count()).toBe(0)
      await visible(page, customer.number).waitFor()
    }
  })
  // Open again: each tablet notices by itself.
  for (const page of [first, second]) {
    await expect.poll(() => page.getByText(BAR).count(), { timeout: 45_000 }).toBe(0)
    await link(page, 'Sold out').waitFor()
  }

  await whilePaused(async () => {
    await visible(first, BAR).waitFor({ timeout: 25_000 })
    await pay(customer.id)
    // The first tablet finishes it; the second sees it leave.
    await button(first, `Mark ready: order ${customer.number}`).click({ timeout: 25_000 })
    await button(first, `Complete: order ${customer.number}`).click({ timeout: 25_000 })
    await expect.poll(() => second.getByText(customer.number, { exact: true }).filter({ visible: true }).count(), { timeout: 25_000 }).toBe(0)
    await visible(customer.page, 'Resting Cafe is paused right now').waitFor()
    expect(await link(customer.page, 'Order again').count()).toBe(0)
  })
})

it('a sign-in at the counter works in a pause; the admin says it is paused and leads to the counter and to refunds', { timeout: 120_000 }, async () => {
  allowBrowserProblems(/403/)
  const { id, number } = await orderAsGuest()
  await pay(id)
  // An admin page left open, with the pause starting under it.
  const admin = await newPage()
  await signIn(admin, 'admin')
  await admin.waitForURL(address => address.pathname === `/c/${cafe.slug}/admin`)

  await whilePaused(async () => {
    const counter = await newPage()
    await signIn(counter, 'counter')
    await counter.waitForURL(address => address.pathname === `/c/${cafe.slug}/counter/${cafe.branchId}`)
    await visible(counter, BAR).waitFor()
    await visible(counter, number).waitFor()

    // Any page of the admin: the paused page, by the server and by a link inside the app.
    await link(admin, 'Categories').first().click()
    await admin.getByRole('heading', { name: 'This cafe is paused' }).waitFor({ timeout: 25_000 })
    expect((await admin.goto(at('/admin/products'), { waitUntil: 'hydration' }))?.status()).toBe(403)
    await admin.getByRole('heading', { name: 'This cafe is paused' }).waitFor()
    expect(await link(admin, 'Open the counter').getAttribute('href')).toBe(`/c/${cafe.slug}/counter`)

    await link(admin, 'Refund an order').click()
    await admin.waitForURL(address => address.pathname === `/c/${cafe.slug}/admin/reports/orders`)
    await visible(admin, 'This cafe is paused by the platform team.').waitFor()
    await visible(admin, number).waitFor()
    expect(await button(admin, /Download CSV/).count()).toBe(0)

    await admin.goto(at('/admin'), { waitUntil: 'hydration' })
    await admin.getByRole('heading', { name: 'This cafe is paused' }).waitFor()
  })
  // The paused page loads the admin again by itself.
  await admin.getByRole('heading', { name: 'This cafe is paused' }).waitFor({ state: 'detached', timeout: 45_000 })
  await link(admin, 'Categories').first().waitFor()
  expect(new URL(admin.url()).pathname).toBe(`/c/${cafe.slug}/admin`)
})

it('an order sent while the cafe pauses is refused in words, and goes through with the same try after Resume', { timeout: 120_000 }, async () => {
  allowBrowserProblems(/403/)
  const page = await newPage()
  await page.goto(at(), { waitUntil: 'hydration' })
  await button(page, `Add ${cafe.itemName} to order`).first().click()
  await page.getByRole('complementary', { name: 'Your order' }).getByRole('link', { name: 'Review order' }).click()
  await page.getByLabel('Name (optional)').fill('Late guest')
  const place = button(page, 'Place order $3.00')
  await place.waitFor()
  await whilePaused(async () => {
    await place.click()
    await visible(page, 'This cafe is paused right now, so it takes no new orders.').waitFor()
  })
  await button(page, 'Try again').first().click()
  await page.getByRole('heading', { name: /^Your number \d{3}$/ }).waitFor()
})
