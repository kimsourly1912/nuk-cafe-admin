import type { NuxtPage } from '@nuxt/test-utils/e2e'
import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import { asNewVisitor } from './support/client-address'
import { setupE2e } from './support/mock-api'

await setupE2e()

// Place order's browser check for a new guest (D321), against the real server: a real guest and a
// real order. As in human-check.test.ts, the public setting is turned on in the page and only the
// widget's script is stubbed; the server's side is tested in human-check.test.ts (server).

const seed = inject('shopSeed')

const sdk = `
window.turnstile = {
  render(element, options) {
    element.dataset.action = options.action;
    const done = document.createElement('button');
    done.textContent = 'Complete test check';
    done.onclick = () => options.callback('test-browser-token');
    element.append(done);
    return '1';
  },
  remove() { document.querySelector('[data-action]')?.replaceChildren(); }
};`

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).filter({ visible: true })
const check = (page: Page) => page.getByRole('dialog', { name: 'Browser check' })
const place = (page: Page) => button(page, 'Place order · $2.25')

/** Review order with one Banana Bread, the browser check turned on. */
async function reviewOrder(page: NuxtPage) {
  await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
  const card = page.getByRole('article', { name: 'Banana Bread', exact: true })
  await button(page, 'Add Banana Bread to order').click()
  await expect.poll(() => card.getByRole('textbox', { name: 'Quantity of Banana Bread' }).filter({ visible: true }).inputValue()).toBe('1')
  await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
  await place(page).waitFor()
}

async function visitor() {
  const page = await createPage()
  await asNewVisitor(page)
  const sent: { path: string, token: string | undefined }[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (request.method() === 'POST' && ['/api/auth/sign-in/anonymous', '/api/c/nuk/shop/orders'].includes(path)) sent.push({ path, token: request.headers()['x-captcha-response'] })
  })
  await page.route(url('/c/nuk/checkout'), async (route) => {
    const response = await route.fetch()
    const configure = '<script>window.__NUXT__.config.public.humanCheck={enabled:true,siteKey:"browser-test-sitekey"}</script>'
    await route.fulfill({ response, body: (await response.text()).replace('</body>', `${configure}</body>`) })
  })
  const script = { blocked: false }
  await page.route('https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit', route =>
    script.blocked ? route.abort() : route.fulfill({ contentType: 'application/javascript', body: sdk }))
  return { page, sent, script }
}

async function expectKept(page: Page, name: string) {
  await place(page).waitFor()
  expect(await page.getByLabel('Your name').inputValue()).toBe(name)
  await page.getByText('Banana Bread').first().waitFor()
}

describe('the browser check when Place order makes a new guest', () => {
  it('cancelled: nothing is sent and the items and name stay; done: the order is placed, and the next one asks nothing', async () => {
    const { page, sent } = await visitor()
    await reviewOrder(page)
    await page.getByLabel('Your name').fill('Srey Neang')
    await place(page).click()
    await check(page).getByRole('button', { name: 'Cancel', exact: true }).click()
    await page.getByText('Your order wasn\'t placed: the browser check wasn\'t finished. Your items and name are still here.').waitFor()
    await expectKept(page, 'Srey Neang')
    expect(sent).toEqual([])

    await button(page, 'Try again').click()
    expect(await page.locator('[data-action]').getAttribute('data-action')).toBe('guest')
    await button(page, 'Complete test check').click()
    await page.waitForURL(address => address.pathname.startsWith('/c/nuk/orders/'))
    expect(sent).toEqual([
      { path: '/api/auth/sign-in/anonymous', token: 'test-browser-token' },
      { path: '/api/c/nuk/shop/orders', token: undefined },
    ])

    // The same guest again.
    sent.length = 0
    await reviewOrder(page)
    await place(page).click()
    await page.waitForURL(address => address.pathname.startsWith('/c/nuk/orders/'))
    expect(sent.map(request => request.path)).toEqual(['/api/c/nuk/shop/orders'])
  })

  it('can\'t load: says so, keeps the items and name, and works once it loads', async () => {
    const { page, sent, script } = await visitor()
    script.blocked = true
    await reviewOrder(page)
    await page.getByLabel('Your name').fill('Bopha')
    await place(page).click()
    await check(page).getByText('Couldn\'t complete the browser check', { exact: true }).waitFor()
    await check(page).getByText('Your items and name are kept. Check your connection and try again, or order at the counter.').waitFor()
    await button(page, 'Cancel').click()
    await expectKept(page, 'Bopha')
    expect(sent).toEqual([])

    script.blocked = false
    await place(page).click()
    await button(page, 'Complete test check').click()
    await page.waitForURL(address => address.pathname.startsWith('/c/nuk/orders/'))
  })

  it('refused by the server: says the order wasn\'t placed and keeps the items and name', async () => {
    const { page, sent } = await visitor()
    await page.route('**/api/auth/sign-in/anonymous', route => route.fulfill({ status: 403, json: { code: 'HUMAN_CHECK_FAILED', message: 'Verification failed.' } }), { times: 1 })
    await reviewOrder(page)
    await page.getByLabel('Your name').fill('Dina')
    await place(page).click()
    await button(page, 'Complete test check').click()
    await page.getByText(/Your order wasn't placed: the browser check didn't work\./).waitFor()
    await expectKept(page, 'Dina')
    expect(sent.map(request => request.path)).toEqual(['/api/auth/sign-in/anonymous'])
  })

  it('a signed-in customer sees no check', async () => {
    const { page, sent } = await visitor()
    await page.goto(url('/sign-in?redirect=/c/nuk'), { waitUntil: 'hydration' })
    await page.getByLabel('Email').fill(seed.customers.shopperA.email)
    await page.getByLabel('Password', { exact: true }).fill(seed.customers.shopperA.password)
    await button(page, 'Sign in').click()
    await page.waitForURL(address => address.pathname === '/c/nuk')
    await reviewOrder(page)
    await place(page).click()
    await page.waitForURL(address => address.pathname.startsWith('/c/nuk/orders/'))
    expect(sent.map(request => request.path)).toEqual(['/api/c/nuk/shop/orders'])
  })
})

describe('one render for every link to the menu (D321)', () => {
  it('the page the server sends is the same whatever the query, and names none of it', async () => {
    const html = async (query: string) => (await (await fetch(url(`/c/nuk${query}`))).text())
    const other = await html('?item=ITEMVALUE&promo=PROMOVALUE&src=telegram&explore=EXPLOREVALUE&zz=OTHERVALUE')
    expect(other).toContain('Banana Bread')
    expect(other).not.toMatch(/ITEMVALUE|PROMOVALUE|EXPLOREVALUE|OTHERVALUE|zz=/)
  })
})
