import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import { allowBrowserProblems } from './support/browser-problems'
import type { SeedCustomer } from './support/seed'
import { asNewVisitor, clientHeaders } from './support/client-address'
import { setupE2e, toast } from './support/mock-api'
import { showsQrCode } from './support/qr'

await setupE2e()

// A manager's tools on the counter (D198) against the e2e server's seeded database: Riverside's
// manager opens Manage → Dining tables and Reports, on the counter's API; the cashier (staff at
// Riverside) gets neither, in the header or by address.

const seed = inject('shopSeed')
const origin = new URL(url('/')).origin
const counterHome = `/c/nuk/counter/${seed.openBranchId}`

/** Signs in at /counter; with one branch, the queue opens. Collects the API paths the page asks. */
async function atCounter(account: SeedCustomer, width = 1180) {
  const page = await createPage()
  await asNewVisitor(page)
  const api: string[] = []
  page.on('request', (request) => {
    const path = new URL(request.url()).pathname
    if (path.startsWith('/api/c/nuk/')) api.push(path.slice('/api/c/nuk'.length))
  })
  await page.setViewportSize({ width, height: width < 640 ? 844 : 820 })
  await page.goto(url('/c/nuk/counter'), { waitUntil: 'hydration' })
  await page.waitForURL(u => u.pathname === '/c/nuk/counter/sign-in')
  await page.getByLabel('Email').fill(account.email)
  await page.getByLabel('Password', { exact: true }).fill(account.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.waitForURL(u => u.pathname === counterHome)
  return { page, api }
}

async function openMore(page: Page, item: string) {
  await page.getByRole('button', { name: /^More/ }).click()
  // A menu from 768px, a sheet of links on phones (D344).
  await page.getByRole('menuitem', { name: item }).or(page.getByRole('dialog', { name: 'More' }).getByRole('link', { name: item })).click()
}

async function cookieOf(account: SeedCustomer) {
  const response = await fetch(url('/api/auth/sign-in/email'), { method: 'POST', headers: { 'content-type': 'application/json', origin, ...clientHeaders() }, body: JSON.stringify(account) })
  expect(response.status).toBe(200)
  return response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
}

describe('manager tools on the counter (D198)', () => {
  it('a manager adds a table with its QR code from More → Dining tables, on the counter\'s API', async () => {
    const { page, api } = await atCounter(seed.customers.manager)
    await openMore(page, 'Dining tables')
    await page.waitForURL(u => u.pathname === `${counterHome}/tables`)
    await page.getByRole('article', { name: 'T01', exact: true }).waitFor()

    const label = `M${crypto.randomUUID().slice(0, 4)}`
    await page.getByRole('button', { name: 'New table' }).click()
    const dialog = page.getByRole('dialog', { name: 'New table' })
    await dialog.getByLabel('Name', { exact: true }).fill(label)
    await dialog.getByRole('button', { name: 'Add table' }).click()
    await toast(page, `Table "${label}" added`).waitFor()
    const card = page.getByRole('article', { name: label, exact: true })
    await card.waitFor()
    // The server's default: two seats (D273).
    await card.getByText('2 seats').waitFor()
    // Archived again, so no other file sees an extra table at Riverside.
    await card.getByRole('button', { name: `Actions for ${label}` }).click()
    await page.getByRole('menuitem', { name: 'Archive' }).click()
    await toast(page, `Table "${label}" archived`).waitFor()
    // Delete permanently is the owners' (D200): a manager's archived table offers Restore only.
    await page.getByRole('tab', { name: /Archived/ }).click()
    await page.getByRole('article', { name: label, exact: true }).getByRole('button', { name: `Actions for ${label}` }).click()
    await page.getByRole('menuitem', { name: 'Restore' }).waitFor()
    expect(await page.getByRole('menuitem', { name: /Delete/ }).count()).toBe(0)
    await page.keyboard.press('Escape')

    expect(api.filter(path => path.includes('/tables'))).not.toEqual([])
    expect(api.filter(path => path.startsWith('/admin/'))).toEqual([])
    await page.getByRole('link', { name: 'Back to queue' }).click()
    await page.waitForURL(u => u.pathname === counterHome)
  })

  it('a manager prints the branch\'s codes from Dining tables, on the counter\'s API; only the cards print (D339)', async () => {
    const { page, api } = await atCounter(seed.customers.manager)
    await openMore(page, 'Dining tables')
    await page.getByRole('link', { name: 'Print QR codes' }).click()
    await page.waitForURL(u => u.pathname === `${counterHome}/print-qr`)
    const card = page.getByRole('article', { name: 'T01', exact: true })
    await card.getByText('Scan to order').waitFor()
    await page.getByRole('button', { name: /^Print \d+ pages?$/ }).waitFor()
    await bothModes(page)
    expect(api.filter(path => path.startsWith('/admin/'))).toEqual([])
    const tables = await (await fetch(url(`/api/c/nuk/counter/${seed.openBranchId}/tables`), { headers: { cookie: await cookieOf(seed.customers.manager) } })).json() as { label: string, qrUrl: string }[]
    await page.emulateMedia({ media: 'print' })
    expect(await showsQrCode(page, card.getByRole('img'), tables.find(table => table.label === 'T01')!.qrUrl)).toBe(true)
    expect(await page.getByRole('link', { name: 'Back to dining tables' }).isVisible()).toBe(false)
    expect(await page.getByRole('tab', { name: 'Menu', exact: true }).isVisible()).toBe(false)
    await page.emulateMedia({ media: 'screen' })
    await page.getByRole('link', { name: 'Back to dining tables' }).click()
    await page.waitForURL(u => u.pathname === `${counterHome}/tables`)
  })

  it('another cafe\'s branch has nothing to print on the counter (D339)', async () => {
    const { page } = await atCounter(seed.customers.manager)
    await page.goto(url(`/c/nuk/counter/${seed.secondCafe.branchId}/print-qr`), { waitUntil: 'hydration' })
    await page.getByText('The branch was not found.').waitFor()
    expect(await page.getByRole('article').count()).toBe(0)
    expect(await page.getByRole('button', { name: /^Print/ }).count()).toBe(0)
  })

  it('a manager\'s new QR code whose reply was lost shows the working one, and the next try works', async () => {
    allowBrowserProblems(/POST \/api\/c\/nuk\/counter\/.*\/rotate-qr → 503/)
    const { page } = await atCounter(seed.customers.manager)
    await openMore(page, 'Dining tables')
    const label = `R${crypto.randomUUID().slice(0, 4)}`
    await page.getByRole('button', { name: 'New table' }).click()
    const dialog = page.getByRole('dialog', { name: 'New table' })
    await dialog.getByLabel('Name', { exact: true }).fill(label)
    await dialog.getByRole('button', { name: 'Add table' }).click()
    const card = page.getByRole('article', { name: label, exact: true })
    const link = page.getByRole('dialog', { name: `QR code: ${label}` }).getByLabel('QR link')
    const askNewQr = async () => {
      await card.getByRole('button', { name: `New QR code for ${label}` }).click()
      await page.getByRole('button', { name: 'New QR code', exact: true }).click()
    }
    const scan = async () => (await fetch(url(`/api/tables/${(await link.inputValue()).split('/').pop()}`), { headers: clientHeaders() })).status

    // The server makes the new code; its answer never arrives.
    await page.route('**/rotate-qr', async (route) => {
      expect((await route.fetch()).status()).toBe(200)
      await route.fulfill({ status: 503, json: { statusCode: 503, message: 'Service unavailable' } })
    }, { times: 1 })
    await askNewQr()
    await toast(page, `Could not change the QR code of "${label}"`).waitFor()
    await card.getByLabel('Working…').waitFor({ state: 'detached' })
    await card.getByRole('button', { name: `View QR for ${label}` }).click()
    expect(await scan()).toBe(200)
    const second = await link.inputValue()
    await page.keyboard.press('Escape')
    await askNewQr()
    await link.waitFor()
    expect(await link.inputValue()).not.toBe(second)
    expect(await scan()).toBe(200)
    await page.keyboard.press('Escape')
    await card.getByRole('button', { name: `Actions for ${label}` }).click()
    await page.getByRole('menuitem', { name: 'Archive' }).click()
    await toast(page, `Table "${label}" archived`).waitFor()
  })

  it('a manager reads the branch\'s reports to view and print, without CSV or Telegram', async () => {
    const { page, api } = await atCounter(seed.customers.manager)
    // The server's own answer, with two refunds put in: the seed has none.
    await page.route(u => u.pathname.endsWith(`/counter/${seed.openBranchId}/reports/summary`), async (route) => {
      const response = await route.fetch()
      const summary = await response.json()
      expect(summary.refunds.byMethod.map((r: { method: string }) => r.method)).toEqual(['cash', 'khqr'])
      await route.fulfill({ response, json: { ...summary, refunds: { amountMinor: 1400, orders: 2, byMethod: [{ method: 'cash', amountMinor: 500, orders: 1 }, { method: 'khqr', amountMinor: 900, orders: 1 }] } } })
    })
    await openMore(page, 'Reports')
    await page.waitForURL(u => u.pathname === `${counterHome}/reports/summary`)
    await page.getByRole('button', { name: 'Print' }).waitFor()
    // How refunds went back, the same as the owner's Summary.
    const givenBack = page.getByRole('table', { name: 'Refunds given back' })
    await givenBack.getByRole('row', { name: 'Cash 1 order −$5.00' }).waitFor()
    await givenBack.getByRole('row', { name: 'KHQR 1 order −$9.00' }).waitFor()
    await page.getByText('Riverside ·', { exact: false }).first().waitFor()
    expect(await page.getByRole('button', { name: 'Download CSV' }).count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Send to Telegram' }).count()).toBe(0)

    await page.getByRole('tab', { name: 'Order history' }).click()
    await page.waitForURL(u => u.pathname === `${counterHome}/reports/orders`)
    await page.getByRole('button', { name: 'Print' }).waitFor()

    expect(api.some(path => path === `/counter/${seed.openBranchId}/reports/summary`)).toBe(true)
    expect(api.filter(path => path.startsWith('/admin/'))).toEqual([])
  })

  it('staff see no manager tools under More, and a manager\'s page by address says No access before any request (D240)', async () => {
    // Opening an error page by its address: Nuxt logs the error it raises while starting (NUXT_E1005).
    allowBrowserProblems(/\[NUXT_E1005\]/)
    const { page, api } = await atCounter(seed.customers.cashier)
    await page.getByRole('button', { name: /^More/ }).click()
    await page.getByRole('menuitem', { name: 'Sign out' }).waitFor()
    await page.getByRole('menuitem', { name: /^Sold out/ }).waitFor()
    expect(await page.getByRole('menuitem', { name: /Reports|Dining tables|online orders/ }).count()).toBe(0)
    for (const path of ['tables', 'print-qr', 'reports/summary']) {
      await page.goto(url(`${counterHome}/${path}`), { waitUntil: 'hydration' })
      await page.getByRole('heading', { name: 'No access to this page' }).waitFor()
    }
    expect(api.filter(path => path.includes('/tables') || path.includes('/reports'))).toEqual([])
    await page.getByRole('button', { name: 'Back to the counter' }).click()
    await page.waitForURL(u => u.pathname === counterHome)
  })

  it('the server: staff 403, another branch 404, and a report reads the path\'s branch whatever the query says', async () => {
    const staff = await cookieOf(seed.customers.cashier)
    const manager = await cookieOf(seed.customers.manager)
    const get = (path: string, cookie: string) => fetch(url(`/api/c/nuk/counter/${path}`), { headers: { cookie } })

    expect((await get(`${seed.openBranchId}/tables`, staff)).status).toBe(403)
    expect((await get(`${seed.openBranchId}/reports/branches`, staff)).status).toBe(403)
    expect((await get(`${seed.closedBranchId}/tables`, manager)).status).toBe(404)
    // Another cafe's branch, under this cafe's address and under its own (D339).
    expect((await get(`${seed.secondCafe.branchId}/tables`, manager)).status).toBe(404)
    expect((await fetch(url(`/api/c/${seed.secondCafe.slug}/counter/${seed.secondCafe.branchId}/tables`), { headers: { cookie: manager } })).status).toBe(404)
    const owner = await cookieOf(seed.owner)
    expect((await fetch(url(`/api/c/nuk/admin/branches/${seed.openBranchId}/tables`), { headers: { cookie: owner } })).status).toBe(200)
    expect((await fetch(url(`/api/c/nuk/admin/branches/${seed.secondCafe.branchId}/tables`), { headers: { cookie: owner } })).status).toBe(404)
    expect((await get(`${seed.openBranchId}/tables`, manager)).status).toBe(200)

    const today = await (await get(`${seed.openBranchId}/reports/branches`, manager)).json() as { id: string, today: string }[]
    expect(today.map(b => b.id)).toEqual([seed.openBranchId])
    const summary = await get(`${seed.openBranchId}/reports/summary?branchId=${seed.closedBranchId}&from=${today[0]!.today}&to=${today[0]!.today}`, manager)
    expect(summary.status).toBe(200)
    expect((await summary.json() as { branch: { id: string } }).branch.id).toBe(seed.openBranchId)
  })

  const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
  async function axeFindings(page: Page): Promise<string[]> {
    await page.evaluate(axeSource)
    return page.evaluate(async () => {
      const axe = (window as unknown as { axe: { run: (context: Document, options: unknown) => Promise<{ violations: { id: string, nodes: { target: string[] }[] }[] }> } }).axe
      // Entrance fades (D263) would be measured half-transparent: let finite animations finish.
      await Promise.all(document.getAnimations().filter(a => Number.isFinite(Number(a.effect?.getComputedTiming().endTime))).map(a => a.finished.catch(() => {})))
      const result = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
      return result.violations.map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).slice(0, 4).join(', ')}`)
    })
  }
  async function bothModes(page: Page) {
    // The pointer rests where the last click was: a hovered control isn't what's measured.
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await page.waitForTimeout(500)
    expect(await axeFindings(page)).toEqual([])
    // Colours ease between the modes: measure once they have settled.
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.waitForTimeout(500)
    expect(await axeFindings(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }

  it.each([1180, 390])('The queue, Dining tables and the Summary meet the rules in light and dark and fit at %ipx', { timeout: 60_000 }, async (width) => {
    const { page } = await atCounter(seed.customers.manager, width)
    await page.getByRole('button', { name: /^More/ }).waitFor()
    await bothModes(page)
    await openMore(page, 'Dining tables')
    await page.getByRole('article', { name: 'T01', exact: true }).waitFor()
    await bothModes(page)
    await page.goto(url(`${counterHome}/reports/summary`), { waitUntil: 'hydration' })
    await page.getByRole('tab', { name: 'Summary' }).waitFor()
    await page.getByText('Riverside ·', { exact: false }).first().waitFor()
    await bothModes(page)
  })
})
