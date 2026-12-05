import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import { setupE2e } from './support/mock-api'

await setupE2e()

// The tester docs (D295): a layer of the e2e build as of staging, with its security headers. Nuxt
// Content answers every query in the browser with WebAssembly SQLite, which only the `/docs` CSP
// allows; a refused WebAssembly compile is a console error, which fails the test (D251).

describe('tester docs', () => {
  it('opens the start page, moves through the tree and the search, all in the browser', async () => {
    const page = await createPage()
    const response = await page.goto(url('/docs'), { waitUntil: 'hydration' })
    expect(response?.headers()['content-security-policy']).toContain(`'wasm-unsafe-eval'`)

    await page.getByRole('heading', { level: 1, name: 'Start here' }).waitFor()
    await page.getByText('Draft: rules not reviewed yet').waitFor()
    await page.getByText(/Checked against the code on \d{4}-\d{2}-\d{2} at commit/).waitFor()
    expect(await page.title()).toBe('Start here · Tester docs')

    // A link in the page: client-side navigation, the next page queried in the browser.
    await page.getByRole('main').getByRole('link', { name: 'Roles and permissions' }).first().click()
    await page.getByRole('heading', { level: 1, name: 'Roles and permissions' }).waitFor()
    expect(new URL(page.url()).pathname).toBe('/docs/concepts/roles-and-permissions')
    await page.getByRole('cell', { name: 'ROLE-T1', exact: true }).waitFor()

    // The search (Ctrl/⌘+K) finds a section of another page and opens it.
    await page.keyboard.press('ControlOrMeta+k')
    await page.getByPlaceholder(/^Type a command or search/).fill('Refunds (Admin)')
    await page.getByRole('option', { name: /Refunds \(Admin\)/ }).first().click()
    await page.getByRole('heading', { level: 1, name: 'Order to payment' }).waitFor()

    // A `mermaid` block is drawn as a diagram under the docs CSP (DocsPre), not left as code.
    await page.locator('[data-slot="docs-diagram"] svg').first().waitFor()
    await page.getByText('Waiting for payment', { exact: true }).first().waitFor()
  })

  it('answers an unknown docs address with the not-found page', async () => {
    const page = await createPage()
    await page.goto(url('/docs/no-such-page'), { waitUntil: 'hydration' })
    await page.getByText('Page not found').first().waitFor()
  })

  it('keeps WebAssembly out of every other page\'s CSP', async () => {
    const page = await createPage()
    const response = await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    expect(response?.headers()['content-security-policy']).not.toContain('wasm')
  })
})
