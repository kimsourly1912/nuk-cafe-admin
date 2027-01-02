import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import type { MyCafeRequest } from '#shared/contracts/cafe-requests'
import { describe, expect, inject, it } from 'vitest'
import { setupE2e } from './support/mock-api'
import { asNewVisitor, clientHeaders } from './support/client-address'
import { sharedAs } from './support/share'

await setupE2e()

// The platform's page at the site's root (D221): the same static page for everyone, on the built
// server, no mocks. The server render names no cafe and links into none; signed out, Sign in leads
// to Your cafes. The browser then reads who is signed in and shows where the account works.

const seed = inject('shopSeed')
const origin = new URL(url('/')).origin

async function signInCookie(person: { email: string, password: string }) {
  const response = await fetch(url('/api/auth/sign-in/email'), { method: 'POST', headers: { 'content-type': 'application/json', origin, ...clientHeaders() }, body: JSON.stringify(person) })
  expect(response.status).toBe(200)
  return response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
}

/** Every link's address on the page as it is now. */
const linksOf = (page: Page) => page.locator('a[href]').evaluateAll(links => links.map(link => link.getAttribute('href') ?? ''))

describe('the platform\'s page (D221)', () => {
  it('sends a picture and its address for a shared link (D339)', async () => {
    expect(await sharedAs(url('/'))).toMatchObject({
      'og:title': 'Angder',
      'og:type': 'website',
      'og:url': url('/'),
      'og:image': url('/pwa/icon-512.png'),
      'twitter:card': 'summary',
    })
  })

  it('is one server-rendered page for everyone: no cafe, no session, nothing set', async () => {
    const cashier = seed.customers.cashier
    for (const cookie of [undefined, await signInCookie(cashier)]) {
      const response = await fetch(url('/'), { redirect: 'manual', headers: cookie ? { cookie } : {} })
      const html = await response.text()
      expect(response.status).toBe(200)
      expect(response.headers.getSetCookie()).toEqual([])
      expect(html).toContain('Angder')
      expect(html).toContain('href="/cafes/request"')
      expect(html).toContain('scan the QR code shared by your cafe')
      // The account is the browser's to read: the server renders a loading button, never a session.
      expect(html).not.toContain('Sign in')
      expect(html).toContain('Loading…')
      // No address of any cafe, and nothing of the account that sent the cookie.
      expect(html).not.toMatch(/href="\/c\//)
      expect(html).not.toContain(cashier.email)
      expect(html).not.toContain('Brown Bean')
    }
  })

  it('signed out, Sign in goes to sign-in for Your cafes, whose Back is home', async () => {
    const page = await createPage()
    await asNewVisitor(page)
    await page.goto(url('/'), { waitUntil: 'hydration' })
    expect(await page.title()).toBe('Angder')
    await page.getByRole('heading', { level: 1, name: 'A better way to order from your cafe' }).waitFor()
    expect((await linksOf(page)).filter(href => href.startsWith('/c/'))).toEqual([])

    await page.getByRole('link', { name: 'Sign in' }).click()
    await page.waitForURL(u => u.pathname === '/sign-in' && u.searchParams.get('redirect') === '/cafes')
    await page.getByRole('link', { name: 'Back to home' }).first().click()
    await page.waitForURL(u => u.pathname === '/')
    await page.getByRole('heading', { level: 1, name: 'A better way to order from your cafe' }).waitFor()
    await page.close()
  })

  async function signedInHome(person: { email: string, password: string }) {
    const page = await createPage()
    await asNewVisitor(page)
    await page.goto(url('/sign-in?redirect=/cafes'), { waitUntil: 'hydration' })
    await page.getByLabel('Email').fill(person.email)
    await page.getByLabel('Password', { exact: true }).fill(person.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(u => u.pathname === '/cafes')
    await page.goto(url('/'), { waitUntil: 'hydration' })
    await page.getByRole('heading', { level: 1, name: 'A better way to order from your cafe' }).waitFor()
    return page
  }

  it('signed in at one cafe\'s counter, opens it directly; the menu signs out back to Sign in', async () => {
    const cashier = seed.customers.cashier
    const page = await signedInHome(cashier)
    const open = page.getByRole('link', { name: /^Open counter, / })
    await open.waitFor()
    expect(await open.getAttribute('href')).toMatch(/^\/c\/[\w-]+\/counter$/)
    expect(await page.getByRole('link', { name: 'Sign in' }).count()).toBe(0)

    await page.getByRole('button', { name: /account: Sophea Keo/ }).click()
    await page.getByRole('menuitem', { name: 'Your cafes' }).waitFor()
    await page.getByRole('menuitem', { name: 'Sign out' }).click()
    await page.getByRole('link', { name: 'Sign in' }).waitFor()
    expect(await page.getByRole('link', { name: /^Open counter/ }).count()).toBe(0)
    await page.close()
  })

  it('a signed-in customer can request a cafe from the header', async () => {
    const page = await signedInHome(seed.customers.verified)
    await page.getByRole('link', { name: 'Request a cafe' }).waitFor()
    await page.getByRole('button', { name: /account: Dara Sok/ }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).waitFor()
    expect(await page.getByRole('menuitem', { name: 'Your cafes' }).count()).toBe(0)
    expect((await linksOf(page)).filter(href => href.startsWith('/c/') || href === '/cafes')).toEqual([])
    await page.close()
  })

  it('opens a cafe request from the phone header, signs in, submits it and tracks it from home', async () => {
    const page = await createPage()
    await asNewVisitor(page)
    await page.setViewportSize({ width: 320, height: 640 })
    await page.goto(url('/'), { waitUntil: 'hydration' })
    await page.getByRole('link', { name: 'Request a cafe' }).click()
    await page.waitForURL(u => u.pathname === '/sign-in' && u.searchParams.get('redirect') === '/cafes/request')
    await page.getByText('Sign in to continue to your cafe request.').waitFor()
    const applicant = seed.customers.applicant
    await page.getByLabel('Email').fill(applicant.email)
    await page.getByLabel('Password', { exact: true }).fill(applicant.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(url('/cafes/request'))
    await page.getByLabel('Cafe name').fill('Thida Tea')
    await page.getByText('Address available').waitFor()
    await page.getByRole('textbox', { name: 'Phone' }).fill('012 345 678')
    const sent = page.waitForResponse(response => response.url() === url('/api/me/cafe-requests') && response.request().method() === 'POST')
    await page.getByRole('button', { name: 'Send request' }).click()
    const response = await sent
    expect(response.status()).toBe(201)
    const { id, version } = await response.json() as MyCafeRequest
    await page.waitForURL(url('/cafes'))
    await page.getByText('Your request has been sent.', { exact: false }).waitFor()

    await page.goto(url('/'), { waitUntil: 'hydration' })
    const yourRequest = page.getByRole('link', { name: 'Your request' })
    await yourRequest.waitFor()
    expect(await yourRequest.getAttribute('href')).toBe('/cafes')
    await yourRequest.click()
    await page.getByRole('heading', { name: 'Thida Tea' }).waitFor()

    await page.goto(url('/'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: /account: Thida Nhem/ }).click()
    await page.getByRole('menuitem', { name: /Your cafes.*Waiting for review/ }).click()
    await page.waitForURL(u => u.pathname === '/cafes')
    await page.getByRole('heading', { name: 'Thida Tea' }).waitFor()

    // At a cafe, the customer's account menu leads there too; on a phone, the account page (D341).
    await page.goto(url('/c/nuk/account'), { waitUntil: 'hydration' })
    const onPhone = page.getByRole('link', { name: 'Your cafe request Waiting for review' })
    await onPhone.waitFor()
    expect(await onPhone.getAttribute('href')).toBe('/cafes')
    await page.setViewportSize({ width: 768, height: 900 })
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: /account: Thida Nhem/ }).click()
    const inCafe = page.getByRole('link', { name: 'Your cafe request: Waiting for review' })
    await inCafe.waitFor()
    expect(await inCafe.getAttribute('href')).toBe('/cafes')
    // Nothing cut: the label and the status fit the menu's width.
    expect(await inCafe.evaluate(link => [...link.querySelectorAll('span')].every(span => span.scrollWidth <= span.clientWidth))).toBe(true)

    // Withdrawn: the next visit offers a new request.
    expect(await page.evaluate(async ({ requestId, requestVersion }) => (await fetch(`/api/me/cafe-requests/${requestId}/withdraw`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ version: requestVersion }),
    })).status, { requestId: id, requestVersion: version })).toBe(200)
    await page.goto(url('/'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: /account: Thida Nhem/ }).waitFor()
    await page.getByRole('link', { name: 'Request a cafe' }).waitFor()
    expect(await page.getByRole('link', { name: 'Your request' }).count()).toBe(0)
    await page.close()
  })

  it.each([[320, 640], [390, 844], [768, 900], [1024, 900], [1440, 900], [844, 390]])('fits the header actions at %s × %s', async (width, height) => {
    const page = await createPage()
    await page.setViewportSize({ width, height })
    await page.goto(url('/'), { waitUntil: 'hydration' })
    for (const label of ['Request a cafe', 'Sign in']) {
      const link = page.getByRole('link', { name: label })
      await link.waitFor()
      const box = (await link.boundingBox())!
      expect(box.x).toBeGreaterThanOrEqual(0)
      expect(box.x + box.width).toBeLessThanOrEqual(width)
      expect(box.y + box.height).toBeLessThanOrEqual(height)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.close()
  })

  it('signed in, still fits a 320px phone: the place to work and light/dark move into the account menu', async () => {
    const page = await createPage()
    await page.setViewportSize({ width: 320, height: 640 })
    // The longest button: a platform team account (the seed has none; the browser's reads are faked).
    await page.route('**/api/auth/get-session', route => route.fulfill({ json: { session: {}, user: { name: 'Ops Team', email: 'ops@example.com', role: 'superadmin', emailVerified: true } } }))
    await page.route('**/api/me/cafes', route => route.fulfill({ json: [] }))
    await page.route('**/api/me/cafe-requests', route => route.fulfill({ json: [] }))
    await page.goto(url('/'), { waitUntil: 'hydration' })
    const account = page.getByRole('button', { name: /account: Ops Team/ })
    await account.waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
    expect(await page.getByRole('link', { name: 'Platform console' }).isVisible()).toBe(false)
    const header = page.getByRole('banner')
    await header.getByRole('link', { name: 'Request a cafe' }).waitFor({ state: 'detached' })
    expect(await header.getByRole('button', { name: /^Switch to (dark|light) mode$/ }).isVisible()).toBe(false)

    await account.click()
    expect(await page.getByRole('menuitem', { name: 'Platform console' }).getAttribute('href')).toBe('/platform')
    await page.getByRole('menuitemcheckbox', { name: 'Dark' }).click()
    await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
    await page.close()
  })
})
