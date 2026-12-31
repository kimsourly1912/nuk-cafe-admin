import type { NuxtPage } from '@nuxt/test-utils/e2e'
import type { Page, Route } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import { asNewVisitor } from './support/client-address'
import { ADMIN, gotoHydrated, mockApi, MockFailure, setupE2e } from './support/mock-api'

await setupE2e()

// Who is signed in has a request limit per address (D327), shared by everyone on the cafe's Wi-Fi.
// A refusal means "ask again later": it never signs anyone out, empties a cart or makes a second guest.

const seed = inject('shopSeed')
const SESSION = '**/api/auth/get-session'
const LIMITED = { statusCode: 429, message: 'Too many requests', data: { code: 'RATE_LIMITED', message: 'Too many requests from your connection. Wait a minute and try again.' } }
const refuse = (route: Route) => route.fulfill({ status: 429, headers: { 'Retry-After': '1' }, json: LIMITED })
const refusal = () => new MockFailure(429, 'RATE_LIMITED', LIMITED.data.message)

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).filter({ visible: true })
const place = (page: Page) => button(page, 'Place order · $2.25')

/** What another tab says after an account change: this one asks who is signed in again. */
async function askAgain(page: Page) {
  const asked = page.waitForResponse(response => response.url().includes('/api/auth/get-session'))
  await page.evaluate(() => {
    const channel = new BroadcastChannel('nuk-cafe-admin:data-changed')
    channel.postMessage({ features: ['account'] })
    setTimeout(() => channel.close(), 100)
  })
  expect((await asked).status()).toBe(429)
}

/** Review order with one Banana Bread. */
async function reviewOrder(page: NuxtPage) {
  await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
  await button(page, 'Add Banana Bread to order').click()
  await expect.poll(() => page.getByRole('article', { name: 'Banana Bread', exact: true }).getByRole('textbox', { name: 'Quantity of Banana Bread' }).filter({ visible: true }).inputValue()).toBe('1')
  await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
  await place(page).waitFor()
}

describe('the session check is refused for too many requests (D327)', () => {
  it('sign-in offers Retry, not a signed-out form', async () => {
    const page = await createPage()
    let limited = true
    await mockApi(page, { 'GET /auth/get-session': () => {
      if (limited) throw refusal()
      return null
    } })
    await page.goto(url('/sign-in'), { waitUntil: 'hydration' })
    await page.getByRole('heading', { name: 'Could not check your session', exact: true }).waitFor()
    expect(await page.getByLabel('Email', { exact: true }).count()).toBe(0)
    limited = false
    await button(page, 'Retry').click()
    await page.getByLabel('Email', { exact: true }).waitFor()
  })

  it('a signed-in customer stays signed in with their cart, ready to order', async () => {
    const page = await createPage()
    await asNewVisitor(page)
    await page.goto(url('/sign-in?redirect=/c/nuk'), { waitUntil: 'hydration' })
    await page.getByLabel('Email').fill(seed.customers.shopperB.email)
    await page.getByLabel('Password', { exact: true }).fill(seed.customers.shopperB.password)
    await button(page, 'Sign in').click()
    await page.waitForURL(address => address.pathname === '/c/nuk')
    await reviewOrder(page)
    await page.route(SESSION, refuse)
    await askAgain(page)
    // An account is asked no name; signed out, the field would be back.
    await page.waitForTimeout(300)
    expect(await page.getByLabel('Your name').count()).toBe(0)
    expect(await place(page).isEnabled()).toBe(true)
  })

  it('a new guest is told to wait, keeps the items and name, and trying again makes no second guest', async () => {
    const page = await createPage()
    await asNewVisitor(page)
    let guests = 0
    page.on('request', (request) => {
      if (request.url().endsWith('/api/auth/sign-in/anonymous')) guests++
    })
    await reviewOrder(page)
    await page.getByLabel('Your name').fill('Srey Neang')
    // The check before a guest is made passes; the ones after it are refused.
    await page.route('**/api/auth/sign-in/anonymous', async (route) => {
      await page.route(SESSION, refuse)
      await route.continue()
    })
    await place(page).click()
    const wait = page.getByRole('alert').filter({ hasText: /Too many requests|You can try again now/ })
    await wait.waitFor()
    expect(await page.getByText('Your session ended').count()).toBe(0)
    expect(await page.getByLabel('Your name').inputValue()).toBe('Srey Neang')
    expect(guests).toBe(1)

    // Still refused: no other guest either.
    await expect.poll(() => button(page, 'Try again').isEnabled()).toBe(true)
    const refused = page.waitForResponse(response => response.url().includes('/api/auth/get-session'))
    await button(page, 'Try again').click()
    await refused
    await expect.poll(() => button(page, 'Try again').isEnabled()).toBe(true)
    expect(guests).toBe(1)

    await page.unroute(SESSION)
    await button(page, 'Try again').click()
    await page.waitForURL(address => address.pathname.startsWith('/c/nuk/orders/'))
    expect(guests).toBe(1)
  })

  it.each([
    ['/c/nuk/admin/categories', 'GET /admin/me', ADMIN],
    ['/c/nuk/counter', 'GET /counter/me', { userId: ADMIN.userId, name: ADMIN.name, email: ADMIN.email, mustChangePassword: false, twoFactorEnabled: false, plan: { features: [] }, branches: [{ id: 'branch-1', name: 'Main', role: 'staff', permissions: [], locked: false }, { id: 'branch-2', name: 'Second', role: 'staff', permissions: [], locked: false }] }],
  ])('%s stays open', async (path, me, session) => {
    const page = await createPage()
    await mockApi(page, { [me]: () => session, 'GET /auth/get-session': () => Promise.reject(refusal()) })
    await gotoHydrated(page, path)
    const shown = path.endsWith('counter') ? page.getByRole('list', { name: 'Branches' }) : page.getByRole('heading', { name: 'Categories', exact: true })
    await shown.first().waitFor()
    await page.evaluate(() => {
      const channel = new BroadcastChannel('nuk-cafe-admin:data-changed')
      channel.postMessage({ features: ['account'] })
      setTimeout(() => channel.close(), 100)
    })
    await page.waitForTimeout(500)
    await shown.first().waitFor()
    expect(new URL(page.url()).pathname).toBe(path)
  })
})
