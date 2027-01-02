import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import { asNewVisitor } from './support/client-address'
import { setupE2e } from './support/mock-api'

await setupE2e()

// The platform's public Terms and Privacy pages on the built server, signed out, no mocks. The main
// server has no contact email; the Telegram fixture's server, the same build, has one.

const PAGES = [
  { path: '/terms', title: 'Terms of use', contact: 'You can write to us at' },
  { path: '/privacy', title: 'Privacy', contact: 'write to' },
] as const
const PENDING = 'Our contact email will be added here before the first cafe opens.'

async function open(address: string, width = 1440) {
  const page = await createPage()
  await asNewVisitor(page)
  await page.setViewportSize({ width, height: width < 640 ? 844 : 900 })
  await page.goto(address, { waitUntil: 'hydration' })
  return page
}
const heading = (page: Page, name: string) => page.getByRole('heading', { level: 1, name, exact: true })
const footer = (page: Page) => page.getByRole('navigation', { name: 'Footer' })

describe('Terms and Privacy', () => {
  it.each(PAGES)('$path is server-rendered for a visitor without an account, with every page\'s security headers', async ({ path, title }) => {
    const response = await fetch(url(path), { redirect: 'manual' })
    const html = await response.text()
    expect(response.status).toBe(200)
    expect(response.headers.getSetCookie()).toEqual([])
    expect(html).toContain(`<title>${title} · Angder</title>`)
    expect(html).toMatch(/<meta name="description" content="[^"]{20,}"/)
    expect(html).toContain('9. Ch')
    const home = await fetch(url('/'))
    await home.text()
    for (const name of ['content-security-policy', 'strict-transport-security', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'cross-origin-opener-policy', 'permissions-policy']) {
      expect(response.headers.get(name), name).toBeTruthy()
      expect(response.headers.get(name), name).toBe(home.headers.get(name))
    }
  })

  it.each(PAGES.flatMap(page => [320, 390, 768, 1440].map(width => ({ ...page, width }))))('$path fits $width px, tables included', async ({ path, title, width }) => {
    const page = await open(url(path), width)
    await heading(page, title).waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const cut = await page.locator('th, td').evaluateAll(cells => cells.filter(cell => cell.scrollWidth > cell.clientWidth).map(cell => cell.textContent))
    expect(cut).toEqual([])
    await page.close()
  })

  it.each(PAGES)('$path without a contact email says it will be added; with one, links to it', async ({ path, contact }) => {
    const without = await open(url(path))
    const main = without.getByRole('main')
    await main.getByText(PENDING).waitFor()
    expect(await main.textContent()).not.toMatch(/\[contact email\]|@/)
    expect(await without.locator('a[href^="mailto:"]').count()).toBe(0)
    await without.close()

    const page = await open(`${inject('telegramAppHost')}${path}`)
    const link = page.getByRole('link', { name: 'legal@cafe.test' })
    expect(await link.getAttribute('href')).toBe('mailto:legal@cafe.test')
    expect(await page.getByRole('main').textContent()).toContain(`${contact} legal@cafe.test.`)
    expect(await page.getByText(PENDING).count()).toBe(0)
    await page.close()
  })

  it('the footer links lead from the home page to both, and between them', async () => {
    const page = await open(url('/'), 390)
    expect(await footer(page).getByRole('link').allTextContents()).toEqual(['Terms', 'Privacy'])
    expect(await page.locator('a[href*="example.com"]').count()).toBe(0)
    await footer(page).getByRole('link', { name: 'Terms' }).click()
    await page.waitForURL(url('/terms'))
    await heading(page, 'Terms of use').waitFor()
    await footer(page).getByRole('link', { name: 'Privacy' }).click()
    await page.waitForURL(url('/privacy'))
    await heading(page, 'Privacy').waitFor()
    await page.getByRole('banner').getByRole('link', { name: 'Angder' }).click()
    await page.waitForURL(url('/'))
    await page.close()
  })

  it('sign-up links both in a new tab, keeping what was typed', async () => {
    const page = await open(url('/sign-up'), 320)
    await page.getByLabel('Name').fill('Sokha')
    await page.getByText('By creating an account, you agree to our Terms and Privacy.').waitFor()
    for (const [name, path, title] of [['Terms', '/terms', 'Terms of use'], ['Privacy', '/privacy', 'Privacy']] as const) {
      const opened = page.context().waitForEvent('page')
      await page.getByRole('link', { name, exact: true }).click()
      const tab = await opened
      await tab.waitForURL(url(path))
      await heading(tab as Page, title).waitFor()
      await tab.close()
    }
    expect(await page.getByLabel('Name').inputValue()).toBe('Sokha')
    await page.close()
  })

  it('nothing inside a cafe links to them: a customer who taps one can\'t find the way back (D347)', { timeout: 60_000 }, async () => {
    const legal = (page: Page) => page.locator('a[href*="/terms"], a[href*="/privacy"]').count()
    const visitor = await open(url('/c/nuk/account'), 390)
    await visitor.getByRole('link', { name: 'Create account' }).waitFor()
    expect(await legal(visitor)).toBe(0)
    // Signed out, the header's menu exists below `lg`.
    await visitor.setViewportSize({ width: 768, height: 900 })
    await visitor.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await visitor.getByRole('button', { name: 'Account', exact: true }).click()
    await visitor.getByRole('link', { name: 'Create account' }).waitFor()
    expect(await legal(visitor)).toBe(0)
    await visitor.close()

    const person = inject('shopSeed').customers.verified
    const page = await open(url('/sign-in?redirect=/c/nuk'))
    await page.getByLabel('Email').fill(person.email)
    await page.getByLabel('Password', { exact: true }).fill(person.password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    await page.waitForURL(url('/c/nuk'))
    await page.getByRole('button', { name: /account: Dara Sok/ }).click()
    await page.getByRole('button', { name: 'Delete account' }).waitFor()
    expect(await legal(page)).toBe(0)
    await page.goto(url('/c/nuk/account'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'Delete account' }).waitFor()
    expect(await legal(page)).toBe(0)
    await page.close()
  })
})
