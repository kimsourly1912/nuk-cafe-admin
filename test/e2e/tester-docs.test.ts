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

    await page.getByRole('heading', { level: 1, name: 'Overview' }).waitFor()
    await page.getByText('These pages are frozen since 2026-12-25 and may not match the app.').waitFor()
    await page.getByText('Draft: rules not reviewed yet').waitFor()
    await page.getByText(/Checked against the code on \d{4}-\d{2}-\d{2} at commit/).waitFor()
    expect(await page.title()).toBe('Overview · Angder docs')

    // A card in the page: client-side navigation, the next page queried in the browser. The card's
    // link is an empty overlay (named by aria-label, no box of its own), so it is opened from the
    // keyboard. Before D301 this clicked the left column's link, which now lists only Start.
    const card = page.getByRole('main').getByRole('link', { name: 'Roles and permissions' }).first()
    await card.focus()
    await page.keyboard.press('Enter')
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

  // D301: the sections are header tabs; the left column lists only the current section's pages.
  it('opens a section from its tab and lists only that section beside the page', async () => {
    const page = await createPage()
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url('/docs'), { waitUntil: 'hydration' })
    await page.getByRole('heading', { level: 1, name: 'Overview' }).waitFor()

    const aside = page.locator('aside')
    await aside.getByRole('link', { name: 'Demo script' }).waitFor()
    expect(await aside.getByRole('link', { name: 'Cafes and branches' }).count()).toBe(0)

    // A folder has no page of its own: its tab opens the section's first page.
    await page.getByRole('navigation', { name: 'Docs sections' }).getByRole('link', { name: 'Screens' }).click()
    await page.getByRole('heading', { level: 1, name: 'Site home' }).waitFor()
    expect(new URL(page.url()).pathname).toBe('/docs/screens/accounts/site-home')
    await aside.getByRole('link', { name: 'Menu items' }).waitFor()
    expect(await aside.getByRole('link', { name: 'Demo script' }).count()).toBe(0)
  })

  it('puts the sections and the current section\'s pages in the menu on a phone', async () => {
    const page = await createPage()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(url('/docs/screens/admin/menu-items'), { waitUntil: 'hydration' })
    await page.getByRole('heading', { level: 1, name: 'Menu items' }).waitFor()

    await page.getByRole('button', { name: /open menu/i }).click()
    const menu = page.getByRole('dialog')
    await menu.getByRole('link', { name: 'Concepts' }).waitFor()
    await menu.getByRole('link', { name: 'Queue' }).click()
    await page.getByRole('heading', { level: 1, name: 'Queue' }).waitFor()
    expect(new URL(page.url()).pathname).toBe('/docs/screens/counter/queue')
  })

  // D303: a diagram opens large to zoom and move; code is coloured; a step's term explains itself.
  it('opens a diagram large, colours code, and explains a term in place', async () => {
    const page = await createPage()
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url('/docs/screens/customer-site/table-qr'), { waitUntil: 'hydration' })
    await page.getByRole('heading', { level: 1, name: 'Table QR' }).waitFor()

    await page.getByRole('button', { name: 'Open The scan large' }).click()
    const dialog = page.getByRole('dialog', { name: 'The scan' })
    await dialog.getByRole('img', { name: 'The scan' }).locator('svg').waitFor()
    const before = await dialog.getByText(/^\d+%$/).textContent()
    await dialog.getByRole('button', { name: 'Zoom in' }).click()
    expect(await dialog.getByText(/^\d+%$/).textContent()).not.toBe(before)
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'hidden' })

    // A flow page doesn't show its journey: a step is read in the map's panel (D304), which opens
    // its source excerpt on demand, with Shiki's colours intact.
    expect(await page.locator('[data-slot="docs-steps"]').count()).toBe(0)
    // Step 1 has no pin in the drawing (it happens before the scan), so it opens from its box.
    await page.locator('[data-slot="docs-flow-map"] button[data-step="0"]').click()
    const firstStep = page.getByRole('dialog', { name: 'The table gets its code' })
    const excerpt = firstStep.locator('pre.shiki').first()
    await excerpt.waitFor({ state: 'hidden' })
    await firstStep.getByRole('button', { name: 'Show code', exact: true }).click()
    await excerpt.waitFor()
    await page.keyboard.press('Escape')
    await firstStep.waitFor({ state: 'hidden' })

    // A link to a step (from Every outcome) opens it in the panel. A term there shows its meaning in
    // a popover: the same words are on the term's card further down, so count them.
    await page.getByRole('link', { name: 'step 6', exact: true }).click()
    const shapeStep = page.getByRole('dialog', { name: 'The server checks the code\'s shape' })
    const meaning = page.getByText('A pattern that text must match, written in a short notation.')
    const cards = await meaning.count()
    await shapeStep.getByRole('button', { name: 'Regular expression' }).click()
    await expect.poll(() => meaning.count()).toBe(cards + 1)
    // A closing popover still takes Escape, so the panel's Escape waits until it is gone.
    await page.keyboard.press('Escape')
    await expect.poll(() => meaning.count()).toBe(cards)
    await page.keyboard.press('Escape')
    await shapeStep.waitFor({ state: 'hidden' })
    await page.getByRole('link', { name: 'CUSTOMER-T23', exact: true }).click()
    await expect.poll(() => new URL(page.url()).hash).toBe('#customer-t23')
    const caseAnchor = page.locator('#customer-t23')
    await expect.poll(() => caseAnchor.evaluate((el) => {
      const top = el.getBoundingClientRect().top
      return top >= 112 && top < window.innerHeight
    })).toBe(true)
  })

  // The flow map (D304): a step opens with the page's own words for it, walks to the next one,
  // and a phase shows its part of the flow alone.
  it('opens a flow map step in a side panel, and filters the map by phase', async () => {
    const page = await createPage()
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(url('/docs/screens/customer-site/table-qr'), { waitUntil: 'hydration' })

    await page.getByRole('button', { name: 'Step 6: The server checks the code\'s shape' }).click()
    const panel = page.getByRole('dialog', { name: 'The server checks the code\'s shape' })
    await panel.getByText('Step 6 of 14 · Server').waitFor()
    await panel.getByText('a mistyped or cut-off link can\'t be a real code').waitFor()
    await panel.getByRole('button', { name: 'Next' }).click()
    await page.getByRole('dialog', { name: 'The server hashes the code' }).getByText('Step 7 of 14 · Server').waitFor()
    await page.keyboard.press('Escape')

    const map = page.locator('[data-slot="docs-flow-map"]')
    const steps = map.locator('button[data-step]')
    expect(await steps.count()).toBe(14)
    await page.getByRole('button', { name: 'Adding a table (steps 1–2)' }).click()
    await expect.poll(() => steps.count()).toBe(2)

    await page.setViewportSize({ width: 320, height: 780 })
    const firstStep = steps.first()
    await firstStep.getByText('Server', { exact: true }).waitFor()
    expect(await map.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
    const testTable = page.getByRole('table').filter({ has: page.getByRole('columnheader', { name: 'Test file', exact: true }) })
    expect(await testTable.locator('tbody code').first().evaluate(el => getComputedStyle(el).whiteSpace)).toBe('nowrap')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
    await firstStep.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('dialog', { name: 'The table gets its code' }).getByText('Step 1 of 14 · Server').waitFor()

    // A page without a map still shows its steps; on a phone each number sits beside its heading.
    await page.goto(url('/docs/journeys/order-to-payment'), { waitUntil: 'hydration' })
    const firstHeading = page.locator('[data-slot="docs-steps"] > h3').first()
    expect(await firstHeading.evaluate(el => getComputedStyle(el, '::before').position)).toBe('static')
  })

  it('lists every term on Terms, and a link opens at its card', async () => {
    const page = await createPage()
    await page.goto(url('/docs/concepts/terms#join'), { waitUntil: 'hydration' })
    await page.getByRole('heading', { level: 1, name: 'Terms' }).waitFor()
    await page.locator('#join').getByText('Reading rows from several tables in one query, matched by a shared column.').waitFor()
    expect(await page.locator('#hmac').count()).toBe(1)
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
