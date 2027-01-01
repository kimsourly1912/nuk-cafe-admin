import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import { MAX_BRANCH_TABLES } from '../../shared/contracts/branches'
import type { DiningTable } from '../../shared/contracts/branches'
import { allowBrowserProblems } from './support/browser-problems'
import type { MockHandler } from './support/mock-api'
import { AIRPORT, failures, mockApi, NUK_PROFILE, RIVERSIDE, setupE2e } from './support/mock-api'
import { showsQrCode } from './support/qr'

await setupE2e()

// The page that prints QR codes (D339), on the admin's surface with a mocked API. The counter's is in
// manager-tools.test.ts, on the real server; the menu's printed address after a move in cafe-moved.test.ts.

const STAMP = '2027-01-01T00:00:00.000Z'
const PATH = `/c/nuk/admin/branches/${RIVERSIDE.id}/print-qr`
const TABLES_READ = 'GET /admin/branches/{id}/tables'
const LONG_CAFE = 'The Coffee House & Bakery of Phnom Penh, by the river on Sisowath Quay, since 99'
const KHMER_CAFE = 'ហាងកាហ្វេព្រះច័ន្ទ'

const tableOf = (n: number, overrides: Partial<DiningTable> = {}): DiningTable => ({
  id: `table-${n}`,
  branchId: RIVERSIDE.id,
  label: `Table ${n}`,
  area: null,
  seats: 2,
  status: 'active',
  qrUrl: `https://angder.app/table/${`t${n}`.padEnd(22, 'x')}`,
  qrRotatedAt: STAMP,
  version: 1,
  createdAt: STAMP,
  updatedAt: STAMP,
  deleteBlocker: null,
  ...overrides,
})
const tables = (count: number) => Array.from({ length: count }, (_, i) => tableOf(i + 1))
const ARCHIVED = tableOf(99, { label: 'Old bar', status: 'archived', qrUrl: null })

async function open(list: DiningTable[], options: { width?: number, path?: string, handlers?: Record<string, MockHandler> } = {}) {
  const { width = 1440, path = PATH, handlers = {} } = options
  const page = await createPage()
  await page.setViewportSize({ width, height: 900 })
  const api = await mockApi(page, {
    'GET /admin/branches/options': () => [RIVERSIDE],
    [TABLES_READ]: () => list,
    ...handlers,
  })
  // The browser's own dialog can't be driven: only that it was asked for.
  await page.addInitScript(() => Object.assign(window, { prints: 0, print: () => (window as unknown as { prints: number }).prints++ }))
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, api }
}

const prints = (page: Page) => page.evaluate(() => (window as unknown as { prints: number }).prints)
const sheets = (page: Page) => page.locator('section.sheet')
const card = (page: Page, name: string) => page.getByRole('article', { name, exact: true })
const printButton = (page: Page) => page.getByRole('button', { name: 'Print', exact: true })
const cardNames = (page: Page) => page.getByRole('article').evaluateAll(cards => cards.map(element => element.getAttribute('aria-label')))
async function choosePerPage(page: Page, label: string) {
  await page.getByRole('combobox', { name: 'Cards to a page' }).click()
  await page.getByRole('option', { name: label, exact: true }).click()
  // While it closes, the open list still hides the rest of the page from assistive tech, and from getByRole.
  await expect.poll(() => page.getByRole('article').count()).toBeGreaterThan(0)
}
/** How many sheets of paper the browser makes of the page. */
async function paperPages(page: Page) {
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1')
  return pdf.match(/\/Type\s*\/Page\b(?!s)/g)?.length ?? 0
}
const MM = 96 / 25.4

describe('table QR codes to print (D339)', () => {
  it('opens from the Tables tab and shows a card for each active table, in the list\'s order, from one read', async () => {
    const list = [tableOf(1, { area: 'Terrace' }), tableOf(2), ARCHIVED, ...tables(8).slice(2)]
    const { page, api } = await open(list, {
      path: `/c/nuk/admin/branches/${RIVERSIDE.id}?tab=tables`,
      handlers: { 'GET /admin/branches/{id}': () => ({ id: RIVERSIDE.id, name: 'Riverside', timezone: 'Asia/Phnom_Penh', timezoneLocked: false, address: null, phone: null, latitude: null, longitude: null, status: 'active', hours: [], openNow: false, today: 1, pause: { branchId: RIVERSIDE.id, pausedUntil: null, reason: null, pausedByName: null }, version: 1 }) },
    })
    await page.getByRole('link', { name: 'Print QR codes' }).click()
    await page.waitForURL(u => u.pathname === PATH)
    await card(page, 'Table 1').waitFor()
    expect(await cardNames(page)).toEqual(tables(8).map(table => table.label))
    expect(await sheets(page).count()).toBe(2)
    for (const text of ['NUK Cafe', 'Table 1', 'Terrace', 'Scan to order']) await card(page, 'Table 1').getByText(text, { exact: true }).waitFor()
    expect(await card(page, 'Table 1').getByRole('img', { name: 'QR code for Table 1' }).count()).toBe(1)
    // Once for the tab and once more, fresh, for the paper.
    expect(api.calls.filter(call => /\/tables/.test(call))).toHaveLength(2)
    await printButton(page).click()
    await expect.poll(() => prints(page)).toBe(1)
  })

  it('a code replaced after the list was read is printed as it is now', async () => {
    let list = [tableOf(1)]
    const { page } = await open([], { handlers: { [TABLES_READ]: () => list } })
    await card(page, 'Table 1').waitFor()
    await page.getByRole('link', { name: 'Back to dining tables' }).waitFor()
    const renewed = 'https://angder.app/table/renewedrenewedrenewed1'
    list = [tableOf(1, { qrUrl: renewed, version: 2 })]
    await page.goto(url(PATH), { waitUntil: 'hydration' })
    await card(page, 'Table 1').waitFor()
    expect(await showsQrCode(page, card(page, 'Table 1').getByRole('img'), renewed)).toBe(true)
  })

  it('offers no Print while the tables are read or when that failed; Retry brings them', async () => {
    allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/branches\/.*\/tables\?status=all → 500/)
    let fail!: () => void
    const { page, api } = await open([], { handlers: { [TABLES_READ]: () => new Promise((_, reject) => (fail = () => reject(failures.server()))) } })
    await page.getByLabel('Loading QR codes…').waitFor()
    await expect.poll(() => typeof fail).toBe('function')
    expect(await printButton(page).count()).toBe(0)
    api.set({
      [TABLES_READ]: () => {
        throw failures.server()
      },
    })
    fail()
    await page.getByText('Could not read the latest QR codes, so nothing can be printed').waitFor()
    expect(await printButton(page).count()).toBe(0)
    expect(await sheets(page).count()).toBe(0)
    api.set({ [TABLES_READ]: () => tables(1) })
    await page.getByRole('button', { name: 'Retry' }).click()
    await card(page, 'Table 1').waitFor()
    await printButton(page).waitFor()
  })

  it('prints one new table alone', async () => {
    const { page } = await open(tables(7))
    await card(page, 'Table 7').waitFor()
    await page.getByRole('checkbox', { name: 'Table 2', exact: true }).click()
    await expect.poll(() => cardNames(page)).toEqual(['Table 1', 'Table 3', 'Table 4', 'Table 5', 'Table 6', 'Table 7'])
    expect(await sheets(page).count()).toBe(1)
    await page.getByRole('button', { name: 'Clear selection' }).click()
    await page.getByText('Choose at least one table to print.').waitFor()
    expect(await printButton(page).count()).toBe(0)
    await page.getByRole('checkbox', { name: 'Table 7', exact: true }).click()
    await expect.poll(() => cardNames(page)).toEqual(['Table 7'])
    await page.getByRole('heading', { name: '1 of 7 tables' }).waitFor()
    await page.emulateMedia({ media: 'print' })
    expect(await paperPages(page)).toBe(1)
  })

  it.each([
    { perPage: '1 card to a page', pages: 13, code: 120 },
    { perPage: '4 cards to a page', pages: 4, code: 60 },
    { perPage: undefined, pages: 3, code: 35 },
    { perPage: '12 cards to a page', pages: 2, code: 26 },
  ])('$pages A4 pages for 13 tables with the longest names ($perPage): no card is cut, and every code is at least $code mm', async ({ perPage, pages, code }) => {
    const list = tables(13).map((table, i) => ({ ...table, label: `${String(i + 10)}${'W'.repeat(18)}`, area: 'The quiet garden behind the old fountain' }))
    const { page } = await open(list, { handlers: { 'GET /cafes/nuk': () => ({ ...NUK_PROFILE, name: LONG_CAFE }) } })
    await card(page, list[12]!.label).waitFor()
    if (perPage) await choosePerPage(page, perPage)
    await expect.poll(() => sheets(page).count()).toBe(pages)
    await page.emulateMedia({ media: 'print' })
    expect(await paperPages(page)).toBe(pages)
    const cards = await page.getByRole('article').evaluateAll(elements => elements.map((element) => {
      const box = element.getBoundingClientRect()
      const sheet = element.closest('.sheet')!.getBoundingClientRect()
      const svg = element.querySelector('svg')!.getBoundingClientRect()
      const inside = [...element.querySelectorAll('p, h3, svg')].every((part) => {
        const inner = part.getBoundingClientRect()
        return inner.top >= box.top - 1 && inner.bottom <= box.bottom + 1 && inner.left >= box.left - 1 && inner.right <= box.right + 1 && part.scrollWidth <= part.clientWidth + 1
      })
      return { inside, onSheet: box.top >= sheet.top - 1 && box.bottom <= sheet.bottom + 1, code: Math.min(svg.width, svg.height) }
    }))
    expect(cards).toHaveLength(13)
    for (const printed of cards) {
      expect(printed.inside).toBe(true)
      expect(printed.onSheet).toBe(true)
      expect(printed.code / MM).toBeGreaterThanOrEqual(code)
    }
  })

  it(`prints ${MAX_BRANCH_TABLES} tables from one read`, async () => {
    const { page, api } = await open(tables(MAX_BRANCH_TABLES))
    await card(page, `Table ${MAX_BRANCH_TABLES}`).waitFor()
    expect(await page.getByRole('article').count()).toBe(MAX_BRANCH_TABLES)
    expect(api.calls.filter(call => /\/tables/.test(call))).toHaveLength(1)
    await page.emulateMedia({ media: 'print' })
    expect(await paperPages(page)).toBe(34)
  })

  it.each([[1440, 'light'], [1440, 'dark'], [390, 'light'], [390, 'dark']] as const)('at %ipx in %s mode: only the cards print, black on white, with codes that match', async (width, mode) => {
    const label = 'តុខាងក្រៅ ១'
    const { page } = await open([tableOf(1, { label }), tableOf(2)], { width, handlers: { 'GET /cafes/nuk': () => ({ ...NUK_PROFILE, name: KHMER_CAFE }) } })
    await card(page, label).waitFor()
    await page.evaluate(dark => document.documentElement.classList.toggle('dark', dark), mode === 'dark')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.emulateMedia({ media: 'print' })
    // Everything with a box of its own on paper is a card's, or holds the cards.
    const others = await page.evaluate(() => [...document.body.querySelectorAll('*')].filter((element) => {
      const box = element.getBoundingClientRect()
      const isPaper = element.closest('.sheet') || element.querySelector('.sheet')
      return !isPaper && box.width > 1 && box.height > 1 && element.checkVisibility({ visibilityProperty: true, opacityProperty: true })
    }).map(element => element.outerHTML.slice(0, 120)))
    expect(others).toEqual([])
    expect(await paperPages(page)).toBe(1)
    const colors = await sheets(page).first().evaluate(element => [getComputedStyle(element).color, getComputedStyle(element).backgroundColor])
    expect(colors).toEqual(['rgb(0, 0, 0)', 'rgb(255, 255, 255)'])
    await card(page, label).getByText(KHMER_CAFE, { exact: true }).waitFor()
    expect(await showsQrCode(page, card(page, label).getByRole('img'), tableOf(1).qrUrl!)).toBe(true)
    expect(await showsQrCode(page, card(page, 'Table 2').getByRole('img'), tableOf(1).qrUrl!)).toBe(false)
  })

  it('shows the cafe\'s logo on every card', async () => {
    const { page } = await open(tables(2), { handlers: { 'GET /cafes/nuk': () => ({ ...NUK_PROFILE, logoUrl: '/pwa/icon-192.png' }) } })
    await card(page, 'Table 2').waitFor()
    expect(await page.locator('.card img[src="/pwa/icon-192.png"]').count()).toBe(2)
    await printButton(page).click()
    await expect.poll(() => prints(page)).toBe(1)
  })

  it('a branch locked by the plan still prints its codes (D328)', async () => {
    const { page } = await open(tables(1), { handlers: { 'GET /admin/branches/options': () => [{ ...RIVERSIDE, locked: true }, AIRPORT] } })
    await card(page, 'Table 1').waitFor()
    await printButton(page).waitFor()
  })

  const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
  it.each([1440, 390])('meets the accessibility rules in light and dark at %ipx', async (width) => {
    const { page } = await open(tables(3), { width })
    await card(page, 'Table 3').waitFor()
    await page.evaluate(axeSource)
    for (const dark of [false, true]) {
      await page.evaluate(on => document.documentElement.classList.toggle('dark', on), dark)
      await page.waitForTimeout(500)
      const findings = await page.evaluate(async () => {
        const axe = (window as unknown as { axe: { run: (context: Document, options: unknown) => Promise<{ violations: { id: string, nodes: { target: string[] }[] }[] }> } }).axe
        const result = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
        return result.violations.map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`)
      })
      expect(findings).toEqual([])
    }
  })
})

describe('the menu\'s QR code (D339)', () => {
  it('without a table, the tab leads to it: a card for the cafe\'s public menu, to print or download', async () => {
    const { page } = await open([ARCHIVED], {
      path: `/c/nuk/admin/branches/${RIVERSIDE.id}?tab=tables`,
      handlers: { 'GET /admin/branches/{id}': () => ({ id: RIVERSIDE.id, name: 'Riverside', timezone: 'Asia/Phnom_Penh', timezoneLocked: false, address: null, phone: null, latitude: null, longitude: null, status: 'active', hours: [], openNow: false, today: 1, pause: { branchId: RIVERSIDE.id, pausedUntil: null, reason: null, pausedByName: null }, version: 1 }) },
    })
    expect(await page.getByRole('link', { name: 'Print QR codes' }).count()).toBe(0)
    await page.getByRole('link', { name: 'Print menu QR' }).click()
    await card(page, 'NUK Cafe').getByText('Scan to see our menu').waitFor()
    for (const type of ['PNG', 'SVG']) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `Download ${type}` }).click()])
      expect(download.suggestedFilename()).toBe(`menu-qr.${type.toLowerCase()}`)
    }
    await page.emulateMedia({ media: 'print' })
    expect(await paperPages(page)).toBe(1)
    expect(await showsQrCode(page, card(page, 'NUK Cafe').getByRole('img'), url('/c/nuk'))).toBe(true)
  })

  it('names the public address from the settings, not the address bar\'s', async () => {
    const page = await createPage()
    await mockApi(page, { [TABLES_READ]: () => [], 'GET /admin/branches/options': () => [RIVERSIDE] })
    // The same page, sent with the address a real site has in its settings.
    const html = await (await fetch(url(`${PATH}?show=menu`))).text()
    const address = new URL(url('/')).origin
    expect(html).toContain(`siteUrl:"${address}"`)
    await page.route(target => target.pathname === PATH, route => route.fulfill({ contentType: 'text/html', body: html.replace(`siteUrl:"${address}"`, 'siteUrl:"https://angder.app"') }))
    await page.goto(url(`${PATH}?show=menu`), { waitUntil: 'hydration' })
    await card(page, 'NUK Cafe').waitFor()
    await page.emulateMedia({ media: 'print' })
    expect(await showsQrCode(page, card(page, 'NUK Cafe').getByRole('img'), 'https://angder.app/c/nuk')).toBe(true)
  })
})
