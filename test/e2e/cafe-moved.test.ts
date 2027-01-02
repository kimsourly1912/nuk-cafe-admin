import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import { allowBrowserProblems } from './support/browser-problems'
import { asNewVisitor } from './support/client-address'
import { e2eDatabase } from './support/database'
import { signInHttp } from './support/http-auth'
import { setupE2e } from './support/mock-api'
import { sharedAs } from './support/share'

await setupE2e()

// A cafe's web address changes while its pages are open (D142, D319), on the built server and its
// seeded database, no mocks: the pages move to the new address by themselves, or say so first when
// something typed could be lost. Moving Cafe is only this file's; each test changes its address again.

const seed = inject('shopSeed')
const cafe = seed.movingCafe
/** An open page asks the server again every 10 s. */
const POLL = { timeout: 25_000 }

async function rows(statement: string, args: (string | number)[] = []) {
  const client = e2eDatabase(seed.dbFile)
  try {
    return (await client.execute({ sql: statement, args })).rows
  }
  finally {
    client.close()
  }
}

let slug = cafe.slug
let moves = 0
/** Gives the cafe a new address as the platform console does: the earlier ones stay the cafe's. */
async function changeAddress() {
  const next = `moved-cafe-${++moves}`
  await rows('insert or ignore into tenant_slugs (slug, tenant_id) values (?, ?)', [slug, cafe.id])
  await rows('insert into tenant_slugs (slug, tenant_id) values (?, ?)', [next, cafe.id])
  await rows('update organization set slug = ? where id = ?', [next, cafe.id])
  slug = next
}

const ordersOf = async (guestName: string) =>
  Number((await rows('select count(*) as n from orders join user on user.id = orders.customer_id where orders.tenant_id = ? and user.name = ?', [cafe.id, guestName]))[0]!.n)

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' }).filter({ visible: true })
const pathOf = (page: Page) => new URL(page.url()).pathname
const moved = (page: Page) => page.getByText('This cafe has moved')

async function open(path: string) {
  const page = await createPage()
  await asNewVisitor(page)
  await page.setViewportSize({ width: 1180, height: 820 })
  await page.goto(url(path), { waitUntil: 'hydration' })
  return page
}

/** A guest with one latte in the order, on Review order. */
async function atCheckout() {
  const page = await open(`/c/${slug}`)
  await button(page, `Add ${cafe.itemName} to order`).first().click()
  await page.getByRole('complementary', { name: 'Your order' }).getByRole('link', { name: 'View order' }).click()
  await page.waitForURL(address => address.pathname === `/c/${slug}/checkout`)
  await button(page, 'Place order $3.00').waitFor()
  return page
}

async function ownerAt(path: string) {
  const page = await open(`/c/${slug}${path}`)
  await page.getByLabel('Email').fill(cafe.owner.email)
  await page.getByLabel('Password', { exact: true }).fill(cafe.owner.password)
  await button(page, 'Sign in').click()
  return page
}

describe('a link or code made before the cafe moved (D339)', { timeout: 90_000 }, () => {
  it('a printed menu code opens the menu at the newest address', async () => {
    const printed = `/c/${slug}`
    await changeAddress()
    await changeAddress()
    const response = await fetch(url(printed), { redirect: 'manual' })
    expect([response.status, response.headers.get('location')]).toEqual([302, `/c/${slug}`])
    const page = await open(printed)
    expect(pathOf(page)).toBe(`/c/${slug}`)
    await button(page, `Add ${cafe.itemName} to order`).first().waitFor()
  })

  it('a shared link shows a PNG logo, open to anyone; a WebP one leaves the app\'s picture', async () => {
    const earlier = `/c/${slug}`
    await changeAddress()
    const page = await open(`/c/${slug}`)
    const cookie = await signInHttp(cafe.owner)
    const api = (path: string, init: RequestInit = {}) => fetch(url(`/api/c/${slug}${path}`), { ...init, headers: { origin: new URL(url('/')).origin, cookie, ...init.headers } })
    async function saveLogo(type: 'image/png' | 'image/webp') {
      const bytes = await page.evaluate(async (type) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 256, height: 256 })
        canvas.getContext('2d')!.fillRect(0, 0, 200, 200)
        const blob = await new Promise<Blob>(resolve => canvas.toBlob(made => resolve(made!), type))
        return [...new Uint8Array(await blob.arrayBuffer())]
      }, type)
      const body = new FormData()
      body.append('file', new Blob([new Uint8Array(bytes)], { type }), 'logo')
      const uploaded = await api('/admin/media', { method: 'POST', body })
      expect(uploaded.status).toBe(201)
      const logo = await uploaded.json() as { id: string, url: string }
      const { version, name } = await (await api('/admin/cafe')).json() as { version: number, name: string }
      const saved = await api('/admin/cafe', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ version, name, logoAssetId: logo.id }) })
      expect(saved.status).toBe(200)
      return logo.url
    }

    const logo = await saveLogo('image/png')
    // Shared by its earlier address, it's followed to the newest.
    expect(await sharedAs(url(earlier))).toMatchObject({ 'og:url': url(`/c/${slug}`), 'og:image': url(logo) })
    const signedOut = await fetch(url(logo))
    expect([signedOut.status, signedOut.headers.get('content-type')]).toEqual([200, 'image/png'])

    await saveLogo('image/webp')
    expect(await sharedAs(url(`/c/${slug}`))).toMatchObject({ 'og:image': url('/pwa/icon-512.png') })
  })
})

describe('a page left open when the cafe\'s address changes', { timeout: 90_000 }, () => {
  it('the customer\'s order page goes on at the new address and keeps following the order', async () => {
    const page = await atCheckout()
    await page.getByLabel('Name (optional)').fill('Order follower')
    await button(page, 'Place order $3.00').click()
    await page.getByRole('heading', { name: /^Your number \d{3}$/ }).waitFor()
    const orderPath = pathOf(page).slice(`/c/${slug}`.length)

    await changeAddress()
    await expect.poll(() => pathOf(page), POLL).toBe(`/c/${slug}${orderPath}`)
    await page.getByRole('heading', { name: /^Your number \d{3}$/ }).waitFor()
    expect(await page.getByText('Couldn\'t load this order').count()).toBe(0)
  })

  it('the counter\'s queue goes on at the new address, signed in, and shows the next order', async () => {
    const counter = await ownerAt('/counter')
    await counter.waitForURL(address => address.pathname === `/c/${slug}/counter/${cafe.branchId}`)
    const customer = await atCheckout()
    await customer.getByLabel('Name (optional)').fill('Next in line')

    await changeAddress()
    await expect.poll(() => pathOf(counter), POLL).toBe(`/c/${slug}/counter/${cafe.branchId}`)
    await button(customer, 'Place order $3.00').click()
    const number = await customer.getByRole('heading', { name: /^Your number \d{3}$/ }).textContent()
    await counter.getByRole('region', { name: 'Waiting orders' }).getByRole('button', { name: new RegExp(`^Open order ${number!.match(/\d{3}$/)![0]}`) }).waitFor(POLL)
  })

  it('an installed counter app opens at the new address, with the new address\'s manifest', async () => {
    const page = await ownerAt('/counter')
    await page.waitForURL(address => address.pathname === `/c/${slug}/counter/${cafe.branchId}`)
    const startUrl = `/c/${slug}/counter`
    await changeAddress()
    // What the icon on the tablet opens (`start_url`): the old address.
    await page.goto(url(startUrl), { waitUntil: 'hydration' })
    await page.waitForURL(address => address.pathname === `/c/${slug}/counter/${cafe.branchId}`)
    expect(await page.locator('link[rel="manifest"]').getAttribute('href')).toBe(`/c/${slug}/counter.webmanifest`)
  })

  it('checkout keeps the order and the name, says the cafe has moved, and places one order', async () => {
    const page = await atCheckout()
    await page.getByLabel('Name (optional)').fill('Typed name')
    const before = pathOf(page)

    await changeAddress()
    // Something typed: the page stays and says so, with the way to the new address.
    await expect.poll(() => moved(page).isVisible(), { timeout: 45_000 }).toBe(true)
    expect(pathOf(page)).toBe(before)
    expect(await page.getByLabel('Name (optional)').inputValue()).toBe('Typed name')

    await button(page, 'Place order $3.00').click()
    await page.waitForURL(address => address.pathname.startsWith(`/c/${slug}/orders/`))
    await page.getByRole('heading', { name: /^Your number \d{3}$/ }).waitFor()
    expect(await ordersOf('Typed name')).toBe(1)
  })

  it('an order whose answer was lost before the move is found by Try again, never placed twice', async () => {
    allowBrowserProblems(/request failed: POST \/api\/c\/[\w-]+\/shop\/orders \(net::ERR_FAILED\)/)
    const page = await atCheckout()
    await page.getByLabel('Name (optional)').fill('Lost answer')
    await page.route('**/api/c/*/shop/orders', async (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      await route.fetch()
      await route.abort()
    }, { times: 1 })
    await button(page, 'Place order $3.00').click()
    await button(page, /^(Place order|Retry order|Try again)/).first().waitFor()
    await expect.poll(() => ordersOf('Lost answer')).toBe(1)

    await changeAddress()
    // Reloaded at the new address: the attempt is still the same one.
    await page.goto(page.url(), { waitUntil: 'hydration' })
    expect(pathOf(page)).toBe(`/c/${slug}/checkout`)
    await button(page, /^(Place order|Retry order)/).click()
    await page.waitForURL(address => address.pathname.startsWith(`/c/${slug}/orders/`))
    expect(await ordersOf('Lost answer')).toBe(1)
  })

  it('a form being filled in stays, can still be saved, and the page moves once it is', async () => {
    const page = await ownerAt(`/admin/login?redirect=${encodeURIComponent(`/c/${slug}/admin/cafe`)}`)
    await page.waitForURL(address => address.pathname === `/c/${slug}/admin/cafe`)
    const name = page.getByRole('textbox', { name: 'Cafe name' })
    await name.fill('Moving Cafe and Sons')
    const before = pathOf(page)

    await changeAddress()
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await button(page, 'Save changes').first().click()
    await expect.poll(async () => (await rows('select name from organization where id = ?', [cafe.id]))[0]!.name).toBe('Moving Cafe and Sons')
    await expect.poll(() => pathOf(page), POLL).toBe(before.replace(/^\/c\/[^/]+/, `/c/${slug}`))
  })
})
