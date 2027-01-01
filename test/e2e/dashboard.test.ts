import { createPage, url } from '@nuxt/test-utils/e2e'
import type { Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import type { ReportBranch, ReportSummary, ReportToday } from '../../shared/contracts/reports'
import { allowBrowserProblems } from './support/browser-problems'
import type { MockHandler } from './support/mock-api'
import { ADMIN, failures, goOffline, menuItemSummaryOf, mockApi, pageOf, RIVERSIDE, setupE2e, staffOf } from './support/mock-api'

await setupE2e()

// The admin's home (D155): today in each branch, "Set up your cafe", shortcuts. Mocked API; the
// harness's defaults are a new cafe with nothing set up.

const TODAY = '2026-10-10'
const BRANCH: ReportBranch = { id: RIVERSIDE.id, name: 'Riverside', timeZone: 'Asia/Phnom_Penh', today: TODAY }

const summary = (branch: ReportBranch, overrides: Partial<ReportSummary> = {}): ReportSummary => ({
  branch: { id: branch.id, name: branch.name, timeZone: branch.timeZone },
  period: { from: TODAY, to: TODAY, start: '2026-10-09T21:00:00.000Z', end: '2026-10-10T21:00:00.000Z' },
  asOf: '2026-10-10T03:00:00.000Z',
  paid: { salesMinor: 12_050, orders: 25, averageMinor: 482 },
  refunds: { amountMinor: 0, orders: 0, byMethod: [] },
  netSalesMinor: 12_050,
  previousPaidSalesMinor: 10_000,
  trend: { unit: 'hour', points: [] },
  payments: [],
  bestSellers: [],
  cancelledUnpaid: { customer: 0, cafe: 0, system: 0 },
  ordersPlaced: 30,
  current: { awaitingPayment: 2, preparing: 1, ready: 2 },
  ...overrides,
})

/** A cafe that takes orders: hours, a published item, the riel rate; KHQR, staff and a logo left. */
const RUNNING: Record<string, MockHandler> = {
  'GET /admin/reports/today': (): ReportToday[] => [{ branch: BRANCH, summary: summary(BRANCH) }],
  'GET /admin/branches/counts': () => ({ active: 1, withHours: 1, activeTables: 0 }),
  'GET /admin/menu/items': () => pageOf([menuItemSummaryOf('item-1', 'Latte', { status: 'active' })]),
  'GET /admin/exchange-rates': () => ({ version: 1, current: { khrPerUsd: 4100, effectiveFrom: '2026-10-01T00:00:00.000Z', setBy: { name: 'Alice' } }, history: [] }),
  'GET /admin/staff': () => pageOf([staffOf(ADMIN.userId, 'alice')]),
}

async function open(handlers: Record<string, MockHandler> = {}, width = 1440) {
  const page = await createPage()
  await page.setViewportSize({ width, height: 900 })
  const api = await mockApi(page, handlers)
  await page.goto(url('/c/nuk/admin'), { waitUntil: 'hydration' })
  return { page, api }
}

const checklist = (page: Page) => page.getByRole('region', { name: 'Set up your cafe' })
const stepRow = (page: Page, label: string) => checklist(page).getByRole('listitem').filter({ hasText: label })

describe('dashboard', () => {
  it('a new cafe sees what to do, required steps first, each opening its page; nothing to hide yet', async () => {
    const { page } = await open()
    await checklist(page).waitFor()
    await checklist(page).getByText('0 of 8 done').waitFor()
    const rows = checklist(page).getByRole('listitem')
    expect(await rows.nth(0).textContent()).toContain('Set your opening hours')
    expect(await rows.nth(1).textContent()).toContain('Publish your first menu item')
    expect(await stepRow(page, 'Set your opening hours').getByRole('link', { name: 'Open: Set your opening hours' }).getAttribute('href')).toBe('/c/nuk/admin/branches')
    // Photos (D160): the published items without one, from the step.
    expect(await stepRow(page, 'Add a photo to each published item').getByRole('link').getAttribute('href')).toBe('/c/nuk/admin/products?status=active&photo=missing')
    // Optional: a pickup-only cafe has no tables.
    await stepRow(page, 'Add tables and print their QR codes').getByText('Optional', { exact: true }).waitFor()
    expect(await stepRow(page, 'Add tables and print their QR codes').getByRole('link').getAttribute('href')).toBe('/c/nuk/admin/branches?tab=tables')
    // Telegram isn't set up on this server: not offered.
    expect(await stepRow(page, 'Telegram').count()).toBe(0)
    expect(await checklist(page).getByRole('button', { name: 'Hide' }).count()).toBe(0)
    // No branch to report on yet.
    expect(await page.getByRole('heading', { name: /^Today/ }).count()).toBe(0)
  })

  it('a running cafe sees today: paid sales against yesterday, orders, waiting and in progress, with links', async () => {
    const { page } = await open(RUNNING)
    const today = page.getByRole('region', { name: 'Today' })
    await today.getByText('$120.50').waitFor()
    await today.getByText('+21%').waitFor()
    await today.getByText('vs yesterday up to the same time', { exact: true }).waitFor()
    await today.getByText('30', { exact: true }).waitFor()
    expect(await today.getByText('Waiting for payment').locator('..').getByText('2', { exact: true }).count()).toBe(1)
    expect(await today.getByText('Preparing or ready').locator('..').getByText('3', { exact: true }).count()).toBe(1)
    expect(await today.getByRole('link', { name: 'Summary' }).getAttribute('href')).toBe(`/c/nuk/admin/reports/summary?branch=${BRANCH.id}&from=${TODAY}&to=${TODAY}`)
    expect(await today.getByRole('link', { name: 'Counter' }).getAttribute('href')).toBe(`/c/nuk/counter/${BRANCH.id}`)
  })

  it('only optional steps left: they come after today and can be hidden, for good on this browser', async () => {
    const { page } = await open(RUNNING)
    await checklist(page).getByText('3 of 8 done').waitFor()
    await checklist(page).getByRole('button', { name: 'Hide' }).click()
    await expect.poll(() => checklist(page).count()).toBe(0)
    await page.goto(url('/c/nuk/admin'), { waitUntil: 'hydration' })
    await page.getByRole('region', { name: 'Today' }).getByText('$120.50').waitFor()
    expect(await checklist(page).count()).toBe(0)
  })

  it('hidden, only the required steps are checked; one left to do again shows the whole checklist', async () => {
    const { page, api } = await open(RUNNING)
    await checklist(page).getByRole('button', { name: 'Hide' }).click()
    await expect.poll(() => checklist(page).count()).toBe(0)

    const from = api.calls.length
    await page.goto(url('/c/nuk/admin'), { waitUntil: 'hydration' })
    await page.getByRole('region', { name: 'Today' }).getByText('$120.50').waitFor()
    await expect.poll(() => api.calls.slice(from).filter(call => call === 'GET /admin/exchange-rates').length).toBe(1)
    const reads = api.calls.slice(from)
    for (const required of ['/admin/branches/counts', '/admin/menu/items/on-menu', '/admin/exchange-rates']) expect(reads).toContain(`GET ${required}`)
    for (const optional of ['/admin/khqr', '/admin/telegram', '/admin/staff', '/admin/cafe']) expect(reads).not.toContain(`GET ${optional}`)
    expect(await checklist(page).count()).toBe(0)

    // The last branch's hours were cleared elsewhere: setup comes first again, with every step.
    api.set({ 'GET /admin/branches/counts': () => ({ active: 1, withHours: 0, activeTables: 0 }) })
    await page.goto(url('/c/nuk/admin'), { waitUntil: 'hydration' })
    await checklist(page).getByText('2 of 8 done').waitFor()
    await stepRow(page, 'Set your opening hours').getByText('To do:', { exact: false }).waitFor()
    await stepRow(page, 'Take KHQR payments').waitFor()
  })

  it('an active table does the tables step', async () => {
    const { page } = await open({ ...RUNNING, 'GET /admin/branches/counts': () => ({ active: 1, withHours: 1, activeTables: 1 }) })
    await checklist(page).getByText('4 of 8 done').waitFor()
    await stepRow(page, 'Add tables and print their QR codes').getByText('Done:', { exact: false }).waitFor()
  })

  it('a published item customers can\'t see leaves the menu step to do', async () => {
    const { page } = await open({ ...RUNNING, 'GET /admin/menu/items/on-menu': () => ({ any: false }) })
    await stepRow(page, 'Publish your first menu item').getByText('To do:', { exact: false }).waitFor()
    await stepRow(page, 'Publish your first menu item').getByText('Customers see a published item when its category is active too.').waitFor()
  })

  it('a check that fails says so; the others still answer', async () => {
    allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/menu\/items\/(counts|on-menu) → 500/)
    const { page } = await open({
      ...RUNNING,
      'GET /admin/menu/items': () => {
        throw failures.server()
      },
    })
    await stepRow(page, 'Publish your first menu item').getByText('Couldn\'t check this one. Open it to see.').waitFor()
    await stepRow(page, 'Set your opening hours').getByText('Done:', { exact: false }).waitFor()
  })

  it('a refresh that fails says so and gives the time of the numbers still shown; Retry brings new ones', async () => {
    allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/reports\/today → 500/)
    const tokyo: ReportBranch = { ...BRANCH, id: 'branch-2', name: 'Tokyo', timeZone: 'Asia/Tokyo' }
    const at = (asOf: string, salesMinor: number): ReportToday[] => [BRANCH, tokyo].map(branch => ({ branch, summary: summary(branch, { asOf, paid: { salesMinor, orders: 25, averageMinor: 482 } }) }))
    const { page, api } = await open({ ...RUNNING, 'GET /admin/reports/today': () => at('2026-10-10T03:00:00.000Z', 12_050) })
    const riverside = page.getByRole('region', { name: 'Today at Riverside' })
    await riverside.getByText('$120.50').waitFor()
    expect(await page.getByText(/Numbers from/).count()).toBe(0)

    api.set({
      'GET /admin/reports/today': () => {
        throw failures.server()
      },
    })
    // The connection comes back: every query on screen is read again.
    await goOffline(page)
    await page.context().setOffline(false)
    await page.getByText('Couldn\'t update today\'s numbers').waitFor()
    await riverside.getByText('$120.50').waitFor()
    // Each branch's own clock.
    await riverside.getByText('Numbers from Sat 10 Oct, 10:00 AM').waitFor()
    await page.getByRole('region', { name: 'Today at Tokyo' }).getByText('Numbers from Sat 10 Oct, 12:00 PM').waitFor()

    api.set({ 'GET /admin/reports/today': () => at('2026-10-10T04:00:00.000Z', 20_000) })
    await page.getByRole('button', { name: 'Retry' }).click()
    await riverside.getByText('$200.00').waitFor()
    await expect.poll(() => page.getByText('Couldn\'t update today\'s numbers').count()).toBe(0)
    expect(await page.getByText(/Numbers from/).count()).toBe(0)
  })

  it('several branches: today for each, by name', async () => {
    const other: ReportBranch = { ...BRANCH, id: 'branch-2', name: 'Airport' }
    const { page } = await open({
      ...RUNNING,
      'GET /admin/reports/today': (): ReportToday[] => [{ branch: BRANCH, summary: summary(BRANCH) }, { branch: other, summary: summary(other) }],
    })
    await page.getByRole('heading', { name: 'Today at Riverside' }).waitFor()
    await page.getByRole('heading', { name: 'Today at Airport' }).waitFor()
  })

  it('fits a phone without scrolling sideways', async () => {
    const { page } = await open(RUNNING, 390)
    await page.getByRole('region', { name: 'Today' }).getByText('$120.50').waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})
