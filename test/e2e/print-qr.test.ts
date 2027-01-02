import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Locator, Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import { MAX_BRANCH_TABLES } from '../../shared/contracts/branches'
import type { DiningTable } from '../../shared/contracts/branches'
import { allowBrowserProblems } from './support/browser-problems'
import type { MockHandler } from './support/mock-api'
import { AIRPORT, failures, mockApi, NUK_PROFILE, RIVERSIDE, setupE2e } from './support/mock-api'
import { showsQrCode } from './support/qr'

await setupE2e()

// The page that prints QR codes (D339, D347), on the admin's surface with a mocked API. The counter's is in
// manager-tools.test.ts, on the real server; the menu's printed address after a move in cafe-moved.test.ts.

const STAMP = '2027-01-01T00:00:00.000Z'
const PATH = `/c/nuk/admin/branches/${RIVERSIDE.id}/print-qr`
const TABLES_READ = 'GET /admin/branches/{id}/tables'
const LONG_CAFE = 'The Coffee House & Bakery of Phnom Penh, by the river on Sisowath Quay, since 99'
const KHMER_CAFE = 'ហាងកាហ្វេព្រះច័ន្ទ'
/** A wide logo (4:1). */
const WIDE_LOGO = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"><rect width="400" height="100" fill="#0a7"/></svg>')}`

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
  // Two pixels to one: the smallest codes' modules are under 3 pixels wide otherwise.
  const page = await createPage(undefined, { deviceScaleFactor: 2, viewport: { width, height: 900 } })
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
/** The one Print button that shows: in the title row with room, at the bottom without. */
const printButton = (page: Page) => page.getByRole('button', { name: /^Print( \d+ pages?)?$/ })
const cardNames = (page: Page) => page.getByRole('article').evaluateAll(cards => cards.map(element => element.getAttribute('aria-label')))
/** A choice's radio is a picture with its name: a person taps the picture. */
const option = (page: Page, group: string, name: string) => page.getByRole('group', { name: group }).getByRole('radio', { name, exact: true })
const pick = (page: Page, group: string, name: string) => page.getByRole('group', { name: group }).getByText(name, { exact: true }).click()
const tableButton = (within: Page | Locator, name: string) => within.getByRole('button', { name, exact: true })
/** How many sheets of paper the browser makes of the page. */
async function paperPages(page: Page) {
  const pdf = (await page.pdf({ preferCSSPageSize: true })).toString('latin1')
  return pdf.match(/\/Type\s*\/Page\b(?!s)/g)?.length ?? 0
}
const MM = 96 / 25.4
/** Each card as it lies on the page: whether its parts stay inside it and apart from the code, and the code's size. */
const measureCards = (page: Page) => page.getByRole('article').evaluateAll(elements => elements.map((element) => {
  const box = element.getBoundingClientRect()
  const sheet = element.closest('.sheet')!.getBoundingClientRect()
  const code = element.querySelector('svg')!.getBoundingClientRect()
  const parts = [...element.querySelectorAll('p, h3, img')]
  const inside = [...parts, element.querySelector('svg')!].every((part) => {
    const inner = part.getBoundingClientRect()
    return inner.top >= box.top - 1 && inner.bottom <= box.bottom + 1 && inner.left >= box.left - 1 && inner.right <= box.right + 1 && part.scrollWidth <= part.clientWidth + 1
  })
  const clear = parts.every((part) => {
    const inner = part.getBoundingClientRect()
    return inner.bottom <= code.top + 0.5 || inner.top >= code.bottom - 0.5
  })
  return { inside, clear, onSheet: box.top >= sheet.top - 1 && box.bottom <= sheet.bottom + 1, code: Math.min(code.width, code.height) }
}))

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
    for (const text of ['NUK Cafe', 'Table 1', 'Scan to order', 'ស្កេនដើម្បីកម្ម៉ង់']) await card(page, 'Table 1').getByText(text, { exact: true }).waitFor()
    expect(await card(page, 'Table 1').getByRole('img', { name: 'QR code for Table 1' }).count()).toBe(1)
    // Once for the tab and once more, fresh, for the paper.
    expect(api.calls.filter(call => /\/tables/.test(call))).toHaveLength(2)
    expect(await printButton(page).textContent()).toContain('Print 2 pages')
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

  it('prints one new table alone; with none chosen the desk says so and Print is off', async () => {
    const { page } = await open(tables(7))
    await card(page, 'Table 7').waitFor()
    await tableButton(page, 'Table 2').click()
    await expect.poll(() => cardNames(page)).toEqual(['Table 1', 'Table 3', 'Table 4', 'Table 5', 'Table 6', 'Table 7'])
    expect(await tableButton(page, 'Table 2').getAttribute('aria-pressed')).toBe('false')
    expect(await sheets(page).count()).toBe(1)
    await page.getByRole('button', { name: 'Select all' }).click()
    await expect.poll(() => sheets(page).count()).toBe(2)
    await page.getByRole('button', { name: 'Clear all' }).click()
    await page.getByText('No table chosen', { exact: true }).waitFor()
    expect(await printButton(page).isDisabled()).toBe(true)
    await tableButton(page, 'Table 7').click()
    await expect.poll(() => cardNames(page)).toEqual(['Table 7'])
    await page.getByText('1 of 7', { exact: true }).waitFor()
    expect(await printButton(page).isEnabled()).toBe(true)
    await page.emulateMedia({ media: 'print' })
    expect(await paperPages(page)).toBe(1)
  })

  it('tables are grouped by area, those without one last; an area is chosen or cleared at once', async () => {
    const { page } = await open([tableOf(1), tableOf(2, { area: 'Patio' }), tableOf(3, { area: 'Main room' }), tableOf(4, { area: 'Patio' })])
    await card(page, 'Table 4').waitFor()
    expect(await page.getByRole('group').getByRole('heading', { level: 3 }).allTextContents().then(all => all.map(text => text.trim()))).toEqual(['Patio', 'Main room', 'Other tables'])
    expect(await page.getByRole('group', { name: 'Patio' }).getByRole('button').allTextContents()).toEqual(['Clear', 'Table 2', 'Table 4'])
    await page.getByRole('button', { name: 'Clear Patio' }).click()
    await expect.poll(() => cardNames(page)).toEqual(['Table 1', 'Table 3'])
    await page.getByRole('button', { name: 'Select all in Patio' }).click()
    await expect.poll(() => cardNames(page)).toEqual(['Table 1', 'Table 2', 'Table 3', 'Table 4'])
  })

  it('without areas there are no group titles', async () => {
    const { page } = await open(tables(3))
    await card(page, 'Table 3').waitFor()
    expect(await page.getByText('Other tables').count()).toBe(0)
  })

  it('on a phone a row says what is chosen and opens a sheet; pages are turned with arrows, the next one showing', async () => {
    const { page } = await open([tableOf(1, { label: 'T01' }), ...tables(8).slice(1)], { width: 390 })
    await card(page, 'T01').waitFor()
    await page.getByText('Page 1 of 2', { exact: true }).waitFor()
    const left = (index: number) => sheets(page).nth(index).evaluate(element => element.getBoundingClientRect().left)
    expect(await left(1)).toBeLessThan(390 - 20)
    expect(await page.getByRole('button', { name: 'Previous page' }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Next page' }).click()
    await page.getByText('Page 2 of 2', { exact: true }).waitFor()
    await expect.poll(async () => Math.round(await left(1))).toBe((390 - 256) / 2)
    expect(await page.getByRole('button', { name: 'Next page' }).isDisabled()).toBe(true)

    const row = page.getByRole('button', { name: /^Choose tables:/ })
    expect(await row.textContent()).toContain('All tables')
    await row.click()
    const sheet = page.getByRole('dialog', { name: 'Choose tables' })
    await tableButton(sheet, 'Table 7').click()
    await tableButton(sheet, 'Table 8').click()
    await sheet.getByRole('button', { name: 'Done, 6 tables' }).click()
    await sheet.waitFor({ state: 'detached' })
    await page.getByRole('button', { name: 'Choose tables: T01, Table 2 and 4 more' }).waitFor()
    // One page left: the count says so, and Print with it.
    await page.getByText('1 page, A4', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Print 1 page' }).click()
    await expect.poll(() => prints(page)).toBe(1)
  })

  it.each([360, 390, 768, 1024, 1440])('at %ipx one Print button shows, nothing runs off the screen, and every choice can be reached', async (width) => {
    const { page } = await open(tables(8), { width })
    await card(page, 'Table 1').waitFor()
    expect(await printButton(page).count()).toBe(1)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await page.getByRole('switch', { name: 'Khmer words' }).scrollIntoViewIfNeeded()
    await page.getByRole('switch', { name: 'Khmer words' }).click()
    await expect.poll(() => page.locator('[lang=km]').count()).toBe(0)
    expect(await printButton(page).evaluate((button) => {
      const box = button.getBoundingClientRect()
      return box.top >= 0 && box.bottom <= window.innerHeight && button.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
    })).toBe(true)
  })

  it('with room, the choices and the pages each scroll on their own', async () => {
    const { page } = await open(tables(60))
    await card(page, 'Table 60').waitFor()
    const desk = page.getByRole('region', { name: 'Pages to print' })
    const heading = page.getByRole('heading', { name: 'Tables', exact: true })
    const before = (await heading.boundingBox())!.y
    await desk.focus()
    await page.keyboard.press('End')
    await expect.poll(() => desk.evaluate(element => element.scrollTop)).toBeGreaterThan(500)
    expect((await heading.boundingBox())!.y).toBe(before)
    expect((await desk.boundingBox())!.x).toBeGreaterThan((await heading.boundingBox())!.x + 300)
  })

  it('the keyboard chooses the number, the look and the Khmer words', async () => {
    const { page } = await open(tables(8))
    await card(page, 'Table 8').waitFor()
    await option(page, 'Cards on a page', '6').focus()
    await page.keyboard.press('ArrowRight', { delay: 50 })
    await expect.poll(() => sheets(page).count()).toBe(1)
    expect(await option(page, 'Cards on a page', '12').isChecked()).toBe(true)
    await page.keyboard.press('Tab')
    await page.keyboard.press('ArrowRight', { delay: 50 })
    await expect.poll(() => option(page, 'Look', 'Simple').isChecked()).toBe(true)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Space')
    await expect.poll(() => page.locator('[lang=km]').count()).toBe(0)
  })

  it('the device remembers the look, the numbers and the Khmer choice, but not the tables', async () => {
    const { page } = await open(tables(8))
    await card(page, 'Table 8').waitFor()
    // At first: 6 to a page, in color, with Khmer words.
    expect(await option(page, 'Cards on a page', '6').isChecked()).toBe(true)
    expect(await option(page, 'Look', 'Color').isChecked()).toBe(true)
    await pick(page, 'Cards on a page', '4')
    await pick(page, 'Look', 'Frame')
    await page.getByRole('switch', { name: 'Khmer words' }).click()
    await tableButton(page, 'Table 8').click()
    await page.getByRole('tab', { name: 'Menu' }).click()
    // The menu's own number: one copy, until chosen otherwise.
    expect(await option(page, 'Copies on a page', '1').isChecked()).toBe(true)
    await pick(page, 'Copies on a page', '12')
    await expect.poll(() => page.getByRole('article').count()).toBe(12)
    await page.goto(url(PATH), { waitUntil: 'hydration' })
    await card(page, 'Table 8').waitFor()
    expect(await page.getByRole('article').count()).toBe(8)
    expect(await option(page, 'Cards on a page', '4').isChecked()).toBe(true)
    expect(await option(page, 'Look', 'Frame').isChecked()).toBe(true)
    expect(await page.getByRole('switch', { name: 'Khmer words' }).isChecked()).toBe(false)
    await page.getByRole('tab', { name: 'Menu' }).click()
    expect(await option(page, 'Copies on a page', '12').isChecked()).toBe(true)
  })

  const NUMBERS = [
    { perPage: '1', pages: 13, code: 120 },
    { perPage: '4', pages: 4, code: 60 },
    { perPage: '6', pages: 3, code: 35 },
    { perPage: '12', pages: 2, code: 26 },
  ]
  const LOOKS = ['Color', 'Simple', 'Frame']
  // No logo and short names; a wide logo and the longest names.
  it.each(LOOKS.flatMap(look => NUMBERS.map(number => ({ look, ...number }))))('$look, $perPage to a page: 13 tables are $pages A4 pages, nothing leaves its card, and every code is its table\'s', async ({ look, perPage, pages, code }) => {
    for (const long of [false, true]) {
      const list = tables(13).map((table, i) => (long ? { ...table, label: `${String(i + 10)}${'W'.repeat(18)}` } : table))
      const { page } = await open(list, { handlers: { 'GET /cafes/nuk': () => ({ ...NUK_PROFILE, ...(long ? { name: LONG_CAFE, logoUrl: WIDE_LOGO } : {}) }) } })
      await card(page, list[12]!.label).waitFor()
      await pick(page, 'Cards on a page', perPage)
      await pick(page, 'Look', look)
      await expect.poll(() => sheets(page).count()).toBe(pages)
      await page.emulateMedia({ media: 'print' })
      expect(await paperPages(page)).toBe(pages)
      const cards = await measureCards(page)
      expect(cards).toHaveLength(13)
      for (const printed of cards) {
        expect(printed).toMatchObject({ inside: true, clear: true, onSheet: true })
        expect(printed.code / MM).toBeGreaterThanOrEqual(code)
      }
      for (const table of list) expect(await showsQrCode(page, card(page, table.label).getByRole('img', { name: `QR code for ${table.label}` }), table.qrUrl!), table.label).toBe(true)
      await page.close()
    }
  })

  it(`prints ${MAX_BRANCH_TABLES} tables from one read`, async () => {
    const { page, api } = await open(tables(MAX_BRANCH_TABLES))
    await card(page, `Table ${MAX_BRANCH_TABLES}`).waitFor()
    expect(await page.getByRole('article').count()).toBe(MAX_BRANCH_TABLES)
    expect(api.calls.filter(call => /\/tables/.test(call))).toHaveLength(1)
    await page.emulateMedia({ media: 'print' })
    expect(await paperPages(page)).toBe(34)
    // The last one too, far off the screen until now.
    expect(await showsQrCode(page, card(page, `Table ${MAX_BRANCH_TABLES}`).getByRole('img'), tableOf(MAX_BRANCH_TABLES).qrUrl!)).toBe(true)
  })

  it('100 tables: pages far off the screen aren\'t drawn, and all of them are on paper', async () => {
    const { page } = await open(tables(100), { width: 390 })
    await card(page, 'Table 1').waitFor()
    // By class: an open sheet hides the rest of the page from roles.
    const drawn = () => page.locator('.card').evaluateAll(cards => cards.filter(element => element.checkVisibility({ contentVisibilityAuto: true })).length)
    await expect.poll(drawn).toBeLessThanOrEqual(24)
    expect(await drawn()).toBeGreaterThanOrEqual(6)
    await page.getByRole('button', { name: /^Choose tables:/ }).click()
    const sheet = page.getByRole('dialog', { name: 'Choose tables' })
    await tableButton(sheet, 'Table 100').click()
    await sheet.getByRole('button', { name: 'Done, 99 tables' }).waitFor()
    await page.emulateMedia({ media: 'print' })
    expect(await drawn()).toBe(99)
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
    // The brown band prints as it looks: browsers leave backgrounds out unless told.
    const band = await card(page, label).locator('.head').evaluate(element => [getComputedStyle(element).backgroundColor, getComputedStyle(element).printColorAdjust])
    expect(band).toEqual(['rgb(146, 64, 14)', 'exact'])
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
  it.each([1440, 768, 390, 360])('meets the accessibility rules in light and dark at %ipx', async (width) => {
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
    await card(page, 'NUK Cafe').getByText('ស្កេនដើម្បីមើលម៉ឺនុយ').waitFor()
    for (const type of ['PNG', 'SVG']) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: `Download ${type}` }).click()])
      expect(download.suggestedFilename()).toBe(`menu-qr.${type.toLowerCase()}`)
    }
    await page.emulateMedia({ media: 'print' })
    expect(await paperPages(page)).toBe(1)
    expect(await showsQrCode(page, card(page, 'NUK Cafe').getByRole('img'), url('/c/nuk'))).toBe(true)
  })

  it.each(['Color', 'Simple', 'Frame'])('%s: copies fill one page, with the longest cafe name and a wide logo', async (look) => {
    const { page } = await open([], { path: `${PATH}?show=menu`, handlers: { 'GET /cafes/nuk': () => ({ ...NUK_PROFILE, name: LONG_CAFE, logoUrl: WIDE_LOGO }) } })
    await card(page, LONG_CAFE).waitFor()
    await pick(page, 'Look', look)
    for (const copies of [1, 4, 6, 12]) {
      await pick(page, 'Copies on a page', String(copies))
      await expect.poll(() => card(page, LONG_CAFE).count()).toBe(copies)
      await page.emulateMedia({ media: 'print' })
      expect(await paperPages(page)).toBe(1)
      for (const printed of await measureCards(page)) expect(printed).toMatchObject({ inside: true, clear: true, onSheet: true })
      expect(await showsQrCode(page, card(page, LONG_CAFE).last().getByRole('img', { name: /^QR code/ }), url('/c/nuk'))).toBe(true)
      await page.emulateMedia({ media: 'screen' })
    }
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
