import { readFile } from 'node:fs/promises'
import { createPage, url } from '@nuxt/test-utils/e2e'
import type { Page } from 'playwright-core'
import { describe, expect, it } from 'vitest'
import type { ItemSalesReport, ItemSalesRow, OrderHistory, OrderHistoryDetail, OrderHistoryRow, ReportBranch, ReportContext, ReportSummary } from '../../shared/contracts/reports'
import { allowBrowserProblems } from './support/browser-problems'
import type { MockHandler } from './support/mock-api'
import { failures, mockApi, setupE2e, toast } from './support/mock-api'

await setupE2e()

// Reports (step 8.1b, D111): Summary, Sales by item and Order history on a mocked API.

const TODAY = '2026-09-30'
const BRANCH: ReportBranch = { id: 'branch-1', name: 'Riverside', timeZone: 'Asia/Phnom_Penh', today: TODAY }

function context(from = TODAY, to = TODAY): ReportContext {
  return {
    branch: { id: BRANCH.id, name: BRANCH.name, timeZone: BRANCH.timeZone },
    period: { from, to, start: `${from}T21:00:00.000Z`, end: `${to}T21:00:00.000Z` },
    asOf: '2026-09-30T07:35:00.000Z', // 2:35 PM in Phnom Penh
  }
}

const item = (itemId: string, name: string, quantity: number, salesMinor: number, refundedMinor = 0): ItemSalesRow =>
  ({ itemId, name, categoryId: 'cat-2', categoryName: 'Coffee', quantity, salesMinor, refundedMinor })

function summaryOf(from = TODAY, to = TODAY, overrides: Partial<ReportSummary> = {}): ReportSummary {
  const oneDay = from === to
  return {
    ...context(from, to),
    paid: { salesMinor: 128_450, orders: 187, averageMinor: 687 },
    refunds: { amountMinor: 1400, orders: 2, byMethod: [{ method: 'cash', amountMinor: 500, orders: 1 }, { method: 'khqr', amountMinor: 900, orders: 1 }] },
    netSalesMinor: 127_050,
    previousPaidSalesMinor: 114_687,
    trend: oneDay
      ? { unit: 'hour', points: ['04', '05', '06', '07', '08', '09'].map((key, i) => ({ key, salesMinor: [0, 0, 0, 12_000, 25_000, 0][i]!, orders: 3 })) }
      : { unit: 'day', points: [{ key: from, salesMinor: 90_000, orders: 120 }, { key: to, salesMinor: 38_450, orders: 67 }] },
    payments: [
      { method: 'cash_usd', orders: 100, amountMinor: 70_210, amountKhr: null },
      { method: 'cash_khr', orders: 60, amountMinor: 40_240, amountKhr: 1_650_000 },
      { method: 'khqr', orders: 27, amountMinor: 18_000, amountKhr: null },
    ],
    bestSellers: [item('item-1', 'Iced Latte', 42, 18_900), item('item-2', 'Croissant', 31, 9_300)],
    cancelledUnpaid: { customer: 6, cafe: 3, system: 4 },
    ordersPlaced: 1204,
    current: from <= TODAY && TODAY <= to ? { awaitingPayment: 3, preparing: 5, ready: 2 } : null,
    ...overrides,
  }
}

const ITEMS = [item('item-1', 'Iced Latte', 42, 18_900), item('item-3', 'Matcha', 18, 8100, 450)]

function itemsOf(query: URLSearchParams): ItemSalesReport {
  return {
    ...context(query.get('from')!, query.get('to')!),
    items: ITEMS,
    page: 1,
    pageSize: 20,
    total: 2,
    totalPages: 1,
    totals: { items: 2, quantity: 60, salesMinor: 27_000, refundedMinor: 450 },
    categories: [{ id: 'cat-2', name: 'Coffee' }],
  }
}

const ORDERS: OrderHistoryRow[] = [
  { id: 'ord-1', pickupNumber: 42, businessDate: TODAY, placedAt: '2026-09-30T02:02:00.000Z', orderType: 'pickup', tableLabel: null, payment: { state: 'paid', method: 'khqr' }, status: 'completed', totalMinor: 650 },
  { id: 'ord-2', pickupNumber: 43, businessDate: TODAY, placedAt: '2026-09-30T02:10:00.000Z', orderType: 'dine_in', tableLabel: 'T4', payment: { state: 'unpaid', method: null }, status: 'awaiting_payment', totalMinor: 930 },
]

function historyOf(query: URLSearchParams): OrderHistory {
  return { ...context(query.get('from')!, query.get('to')!), orders: ORDERS, page: 1, pageSize: 20, total: 2, totalPages: 1 }
}

const DETAIL: OrderHistoryDetail = {
  id: 'ord-1',
  branch: { id: BRANCH.id, name: BRANCH.name, timeZone: BRANCH.timeZone },
  pickupNumber: 42,
  businessDate: TODAY,
  placedAt: '2026-09-30T02:02:00.000Z',
  orderType: 'pickup',
  tableLabel: null,
  customerFirstName: 'Sokha',
  status: 'completed',
  version: 4,
  totalMinor: 650,
  lines: [{ itemName: 'Iced Latte', categoryName: 'Coffee', detail: 'Large · Oat milk', modifiers: [{ name: 'Oat milk', priceDeltaMinor: 50 }], unitPriceMinor: 650, quantity: 1, totalMinor: 650, note: 'Less sugar please', regularUnitPriceMinor: null, promotion: null }],
  payment: { state: 'paid', method: 'khqr', amountMinor: 650, amountKhr: null, khrPerUsd: null, reference: '8812', collectedAt: '2026-09-30T02:04:00.000Z', collectedBy: 'Dara', returnMethod: null, returnedAt: null, returnedBy: null },
  timeline: [
    { at: '2026-09-30T02:02:00.000Z', fromStatus: null, toStatus: 'awaiting_payment', by: { kind: 'customer', name: 'Sokha' }, reason: null, note: null },
    { at: '2026-09-30T02:04:00.000Z', fromStatus: 'awaiting_payment', toStatus: 'preparing', by: { kind: 'staff', name: 'Dara' }, reason: null, note: null },
    { at: '2026-09-30T02:15:00.000Z', fromStatus: 'ready', toStatus: 'completed', by: { kind: 'staff', name: 'Vanna' }, reason: null, note: null },
  ],
}

const params = (u: URL) => u.searchParams

async function open(path: string, handlers: Record<string, MockHandler> = {}, width = 1440, prepare?: (page: Page) => Promise<void>) {
  const requests: URLSearchParams[] = []
  const record = (build: (q: URLSearchParams) => unknown): MockHandler => ({ url: u }) => {
    requests.push(params(u))
    return build(params(u))
  }
  const page = await createPage()
  await page.setViewportSize({ width, height: 900 })
  await prepare?.(page)
  const api = await mockApi(page, {
    'GET /admin/reports/branches': () => [BRANCH],
    'GET /admin/reports/summary': record(q => summaryOf(q.get('from')!, q.get('to')!)),
    'GET /admin/reports/items': record(itemsOf),
    'GET /admin/reports/orders': record(historyOf),
    'GET /admin/reports/orders/{id}': () => DETAIL,
    'GET /admin/reports/destinations': () => ({ enabled: false, destinations: [] }),
    ...handlers,
  })
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, requests, api }
}

const lastQuery = (requests: URLSearchParams[]) => Object.fromEntries(requests.at(-1)!.entries())

async function choosePreset(page: Page, name: string) {
  await page.getByRole('button', { name: /period: /i }).click()
  await page.getByRole('button', { name, exact: true }).click()
}

describe('Reports: Summary', () => {
  it('shows today in the branch\'s zone: sales, payments, current orders, best sellers, cancelled', async () => {
    const { page, requests } = await open('/c/nuk/admin/reports/summary')
    await page.getByText('$1,284.50').first().waitFor()
    expect(lastQuery(requests)).toEqual({ branchId: 'branch-1', from: TODAY, to: TODAY })
    await page.getByText('Riverside · Asia/Phnom_Penh · business day 4:00 AM – 4:00 AM · Updated 2:35 PM').waitFor()
    await page.getByText('+12%').waitFor()
    await page.getByText('vs yesterday up to the same time', { exact: true }).waitFor()
    await page.getByText('−$14.00').waitFor()
    await page.getByText('$1,270.50').waitFor()
    await page.getByText('៛1,650,000').waitFor()
    const givenBack = page.getByRole('table', { name: 'Refunds given back' })
    await givenBack.getByRole('row', { name: 'Cash 1 order −$5.00' }).waitFor()
    await givenBack.getByRole('row', { name: 'KHQR 1 order −$9.00' }).waitFor()
    expect(await givenBack.getByText('Not recorded').count()).toBe(0)
    await page.getByRole('heading', { name: 'Current orders' }).waitFor()
    await page.getByRole('row', { name: /Iced Latte/ }).waitFor()
    await page.getByText('Expired unpaid').waitFor()
    // The hour chart is trimmed to the hours with sales (7 AM, 8 AM), as the screen-reader table says.
    expect(await page.locator('table.sr-only tbody tr').count()).toBe(2)
    // UChart (D207): the chart is named for screen readers, and a bar's tooltip adds its orders.
    const chart = page.getByRole('img', { name: 'Paid sales by hour' })
    await chart.hover()
    await page.getByText(/· \d+ orders?$/).waitFor()
    await expect.poll(() => page.url()).toContain(`from=${TODAY}&to=${TODAY}`)
  })

  it('a finished period compares in full, and has no current orders', async () => {
    const { page } = await open('/c/nuk/admin/reports/summary?from=2026-09-20&to=2026-09-26')
    await page.getByText('vs the 7 days before', { exact: true }).waitFor()
    await page.getByRole('heading', { name: 'Orders placed in this period' }).waitFor()
    expect(await page.getByRole('heading', { name: 'Current orders' }).count()).toBe(0)
  })

  it('a preset changes the period in the URL, and the next report keeps it', async () => {
    const { page, requests } = await open('/c/nuk/admin/reports/summary')
    await page.getByText('$1,284.50').first().waitFor()
    await choosePreset(page, 'Last 7 days')
    await expect.poll(() => lastQuery(requests).from).toBe('2026-09-24')
    await page.getByRole('heading', { name: 'Paid sales by day' }).waitFor()
    await page.getByRole('heading', { name: 'Current orders' }).waitFor()
    // Today is one of the seven, so the days before count up to the same time too.
    await page.getByText('vs the 7 days before, up to the same time', { exact: true }).waitFor()

    // The sidebar's link has no dates: the period this tab last looked at is kept.
    await page.locator('a[href="/c/nuk/admin/reports/items"]').click()
    await page.waitForURL(/\/admin\/reports\/items/)
    await page.getByText('Iced Latte').first().waitFor()
    expect(lastQuery(requests)).toMatchObject({ from: '2026-09-24', to: TODAY })
    expect(await page.getByRole('button', { name: /period: /i }).textContent()).toContain('Last 7 days')
  })

  it('a period in the URL is used; one no report can show falls back to today', async () => {
    const { page, requests } = await open('/c/nuk/admin/reports/summary?from=2026-09-01&to=2026-09-30')
    await page.getByText('$1,284.50').first().waitFor()
    expect(lastQuery(requests)).toMatchObject({ from: '2026-09-01', to: TODAY })
    await page.goto(url('/c/nuk/admin/reports/summary?from=2026-01-01&to=2026-09-30'), { waitUntil: 'hydration' })
    await expect.poll(() => lastQuery(requests)).toMatchObject({ from: TODAY, to: TODAY })
  })

  it('an empty period says so; a failed load offers Try again', async () => {
    allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/reports\/summary\?\S+ → 500/)
    let fail = true
    const { page } = await open('/c/nuk/admin/reports/summary', {
      'GET /admin/reports/summary': ({ url: u }) => {
        if (fail) throw failures.server()
        return summaryOf(params(u).get('from')!, params(u).get('to')!, { paid: { salesMinor: 0, orders: 0, averageMinor: null }, bestSellers: [] })
      },
    })
    await page.getByText('Couldn\'t load the report').waitFor()
    fail = false
    await page.getByRole('button', { name: /Try again|Retry/ }).click()
    await page.getByText('No paid orders in this period.').waitFor()
    await page.getByText('Nothing sold in this period.').waitFor()

    // An empty day has no link or button in the scrolling body (no Sales by item): the report itself
    // is in the tab order, and focused, the keyboard scrolls the page (axe `scrollable-region-focusable`): on a phone the panel (D347).
    await page.setViewportSize({ width: 390, height: 700 })
    const report = page.getByRole('region', { name: 'Summary report' })
    expect(await report.getAttribute('tabindex')).toBe('0')
    await report.focus()
    await page.keyboard.press('End')
    await expect.poll(() => report.evaluate(el => el.closest('[id$="-panel-report-summary"]')!.scrollTop)).toBeGreaterThan(0)
  })

  it('a day with only $0 orders says so instead of an empty chart', async () => {
    const { page } = await open('/c/nuk/admin/reports/summary', {
      'GET /admin/reports/summary': () => summaryOf(TODAY, TODAY, {
        paid: { salesMinor: 0, orders: 2, averageMinor: 0 },
        trend: { unit: 'hour', points: ['08', '09', '10', '11'].map((key, i) => ({ key, salesMinor: 0, orders: [0, 1, 0, 1][i]! })) },
      }),
    })
    await page.getByText('2 paid orders in this period, for $0.00 in total.').waitFor()
    expect(await page.getByRole('img', { name: 'Paid sales by hour' }).count()).toBe(0)
  })

  it('Download CSV saves the server\'s file with its byte-order mark and the page\'s period', async () => {
    const csvQueries: URLSearchParams[] = []
    const { page } = await open('/c/nuk/admin/reports/summary', {
      'GET /admin/reports/summary.csv': ({ url: u }) => {
        csvQueries.push(params(u))
        return '﻿Section,Measure\r\nSales,Paid sales\r\n'
      },
    })
    await page.getByText('$1,284.50').first().waitFor()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download CSV' }).click(),
    ])
    expect(download.suggestedFilename()).toBe(`riverside-${TODAY}-summary.csv`)
    const bytes = await readFile((await download.path())!)
    expect([...bytes.subarray(0, 3)]).toEqual([0xEF, 0xBB, 0xBF])
    expect(bytes.subarray(3).toString('utf8')).toBe('Section,Measure\r\nSales,Paid sales\r\n')
    expect(Object.fromEntries(csvQueries[0]!.entries())).toEqual({ branchId: 'branch-1', from: TODAY, to: TODAY })
    await toast(page, `Downloaded riverside-${TODAY}-summary.csv`).waitFor()
  })

  it('Download CSV names the file after a Khmer branch', async () => {
    const { page } = await open('/c/nuk/admin/reports/summary', {
      'GET /admin/reports/branches': () => [{ ...BRANCH, name: 'សាខាភ្នំពេញ' }],
      'GET /admin/reports/summary.csv': () => 'Section\r\n',
    })
    await page.getByText('$1,284.50').first().waitFor()
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Download CSV' }).click(),
    ])
    // Chromium on Linux needs a UTF-8 locale for this (`LANG=C.UTF-8`, as on CI): without one it says "download".
    expect(download.suggestedFilename()).toBe(`សាខាភ្នំពេញ-${TODAY}-summary.csv`)
  })

  it('a refused download shows the server\'s reason', async () => {
    const { page } = await open('/c/nuk/admin/reports/orders', {
      'GET /admin/reports/orders.csv': () => {
        throw failures.validation('More than 20,000 orders match. Choose a shorter period or narrow the filters.')
      },
    })
    await page.getByRole('button', { name: 'Order #042' }).waitFor()
    await page.getByRole('button', { name: 'Download CSV' }).click()
    await toast(page, 'Could not download the CSV').waitFor()
    await page.getByText('More than 20,000 orders match.', { exact: false }).first().waitFor()
  })

  it('prints only the report, with its print header', async () => {
    const { page } = await open('/c/nuk/admin/reports/summary')
    await page.getByText('$1,284.50').first().waitFor()
    expect(await page.getByText('NUK Cafe · Riverside · Summary').isVisible()).toBe(false)
    await page.emulateMedia({ media: 'print' })
    await page.getByText('NUK Cafe · Riverside · Summary').waitFor()
    await page.getByText(/Printed .* by /).waitFor()
    expect(await page.getByRole('button', { name: 'Download CSV' }).isVisible()).toBe(false)
    expect(await page.getByRole('link', { name: 'Summary' }).isVisible()).toBe(false)
    await page.getByRole('heading', { name: 'How these are counted' }).waitFor()
  })

  it('is in the sidebar under Reports', async () => {
    const { page } = await open('/c/nuk/admin/reports')
    await page.waitForURL(/\/admin\/reports\/summary/)
    expect(await page.getByRole('link', { name: 'Order history' }).getAttribute('href')).toBe('/c/nuk/admin/reports/orders')
  })
})

/** Types in a search box and presses a button in one browser task: always inside the 300 ms search delay. */
async function searchThenPress(page: Page, placeholder: string, text: string, buttonName: string) {
  await page.getByRole('button', { name: buttonName, exact: true }).evaluate((button, [placeholder, text]) => {
    const input = document.querySelector<HTMLInputElement>(`input[placeholder="${placeholder}"]`)!
    input.value = text!
    input.dispatchEvent(new Event('input', { bubbles: true }))
    if (!(button instanceof HTMLButtonElement)) throw new Error('Expected a button')
    button.click()
  }, [placeholder, text])
}

describe('Reports: Order history', () => {
  it('exports the order number just typed, before the search delay ends, keeping the filters', async () => {
    const csvQueries: URLSearchParams[] = []
    const { page } = await open('/c/nuk/admin/reports/orders?payment=paid', {
      'GET /admin/reports/orders.csv': ({ url: u }) => {
        csvQueries.push(params(u))
        return 'Order\r\n042\r\n'
      },
    })
    await page.getByRole('button', { name: 'Order #042' }).waitFor()
    const download = page.waitForEvent('download')
    await searchThenPress(page, 'Order number', ' 042 ', 'Download CSV')
    await download
    expect(csvQueries).toHaveLength(1)
    expect(lastQuery(csvQueries)).toEqual({ branchId: 'branch-1', from: TODAY, to: TODAY, search: '042', payment: 'paid', sort: 'placed', direction: 'desc' })
    await expect.poll(() => new URL(page.url()).searchParams.get('search')).toBe('042')
  })

  it('says on paper which orders are printed out of how many', async () => {
    const { page } = await open('/c/nuk/admin/reports/orders', {
      'GET /admin/reports/orders': ({ url: u }) => ({ ...historyOf(params(u)), total: 1045, totalPages: 523, pageSize: 2 }),
    })
    await page.getByRole('button', { name: 'Order #042' }).waitFor()
    await page.emulateMedia({ media: 'print' })
    await page.getByText('Printed: orders 1–2 of 1,045').waitFor()
    expect(await page.getByText('The CSV includes all matching orders.', { exact: false }).isVisible()).toBe(false)
  })
})

describe('Reports: Sales by item', () => {
  it('sends the search just typed to Telegram, before the search delay ends', async () => {
    const previews: unknown[] = []
    const { page } = await open('/c/nuk/admin/reports/items?categoryId=cat-2', {
      'GET /admin/reports/destinations': () => ({ enabled: true, destinations: [] }),
      'POST /admin/reports/telegram-preview': ({ body }) => {
        previews.push(body)
        return { text: 'Sales by item', receipt: { asOf: '2026-09-30T07:35:00.000Z', fingerprint: 'a'.repeat(64) } }
      },
    })
    await page.getByText('Totals for 2 items').waitFor()
    await searchThenPress(page, 'Find an item…', '  Latte  ', 'Send to Telegram')
    await expect.poll(() => previews.length).toBeGreaterThan(0)
    expect(previews[0]).toMatchObject({ kind: 'items', query: { branchId: 'branch-1', from: TODAY, to: TODAY, search: 'Latte', categoryId: 'cat-2' } })
  })

  it('says on paper which items are printed out of how many; the screen keeps its line', async () => {
    const { page } = await open('/c/nuk/admin/reports/items?page=2', {
      'GET /admin/reports/items': ({ url: u }) => ({ ...itemsOf(params(u)), page: 2, total: 45, totalPages: 3, totals: { items: 45, quantity: 60, salesMinor: 27_000, refundedMinor: 450 } }),
    })
    await page.getByText('21–22 of 45 · The CSV includes all matching items.').waitFor()
    expect(await page.getByText('Printed:', { exact: false }).isVisible()).toBe(false)
    await page.emulateMedia({ media: 'print' })
    await page.getByText('Totals for 45 items').waitFor()
    await page.getByText('Printed: items 21–22 of 45').waitFor()
    expect(await page.getByText('The CSV includes all matching items.', { exact: false }).isVisible()).toBe(false)
  })

  it('exports the visible search before the debounce fires, keeping the category and sort', async () => {
    const csvQueries: URLSearchParams[] = []
    const { page } = await open('/c/nuk/admin/reports/items?categoryId=cat-2&sort=sales&direction=asc', {
      'GET /admin/reports/items.csv': ({ url: u }) => {
        csvQueries.push(params(u))
        return 'Item,Quantity sold\r\nLatte,1\r\n'
      },
    })
    await page.getByText('Totals for 2 items').waitFor()
    const download = page.waitForEvent('download')
    await searchThenPress(page, 'Find an item…', '  Latte  ', 'Download CSV')
    await download
    expect(csvQueries).toHaveLength(1)
    expect(lastQuery(csvQueries)).toMatchObject({ search: 'Latte', categoryId: 'cat-2', sort: 'sales', direction: 'asc' })
    expect(csvQueries[0]!.has('page')).toBe(false)
    expect(csvQueries[0]!.has('pageSize')).toBe(false)
    await expect.poll(() => new URL(page.url()).searchParams.get('search')).toBe('Latte')
  })

  it('sorts on the server by a column, filters by category, and shows the totals row', async () => {
    const { page, requests } = await open('/c/nuk/admin/reports/items')
    await page.getByText('Totals for 2 items').waitFor()
    await page.getByText('−$4.50').first().waitFor()
    await page.getByRole('button', { name: 'Sort by paid sales' }).click()
    await expect.poll(() => lastQuery(requests)).toMatchObject({ sort: 'sales', direction: 'desc' })
    await page.getByRole('button', { name: 'Paid sales, sorted descending' }).click()
    await expect.poll(() => lastQuery(requests)).toMatchObject({ sort: 'sales', direction: 'asc' })

    await page.getByRole('combobox', { name: 'Category', exact: true }).click()
    await page.getByRole('option', { name: 'Coffee' }).click()
    await expect.poll(() => lastQuery(requests).categoryId).toBe('cat-2')
    await expect.poll(() => page.url()).toContain('categoryId=cat-2')
    await page.getByText('The CSV includes all matching items.', { exact: false }).waitFor()
  })

  it('on a phone, a slow search shows the header\'s bar and dims the rows; nothing moves (D206)', async () => {
    let release = () => {}
    let held = false
    const { page } = await open('/c/nuk/admin/reports/items', {
      'GET /admin/reports/items': async ({ url: u }) => {
        if (held) await new Promise<void>(resolve => (release = resolve))
        return itemsOf(params(u))
      },
    }, 390)
    await page.getByText('Totals for 2 items').waitFor()
    const search = page.getByRole('searchbox', { name: 'Find an item…' })
    const top = (await search.boundingBox())!.y
    const bodyOpacity = () => page.locator('[id$="-panel-report-items"] > [data-slot="body"]').evaluate(el => getComputedStyle(el).opacity)

    held = true
    await search.fill('latte')
    // The bar's box has no height (its progress overlays the header's edge): attached, not visible.
    await page.locator('[data-slot="refresh-bar"][data-active] [role="progressbar"]').waitFor({ state: 'attached' })
    await page.getByRole('status').filter({ hasText: 'Updating…' }).waitFor({ state: 'attached' })
    await page.getByText('· Updating…').waitFor()
    await expect.poll(bodyOpacity).toBe('0.6')
    expect((await search.boundingBox())!.y).toBe(top)

    held = false
    release()
    await page.locator('[data-slot="refresh-bar"]:not([data-active])').waitFor({ state: 'attached' })
    await expect.poll(bodyOpacity).toBe('1')
    await page.getByText('· Updated', { exact: false }).waitFor()
  })
})

/** DETAIL paid `ago` before now: the browser decides whether to offer a refund from its own clock (D233). */
const paidAgo = (ms: number, over: Partial<OrderHistoryDetail> = {}): OrderHistoryDetail =>
  ({ ...DETAIL, payment: { ...DETAIL.payment, collectedAt: new Date(Date.now() - ms).toISOString() }, ...over })
const HOUR = 60 * 60 * 1000

describe('Reports: an owner\'s refund (D233)', () => {
  it('asks how and why, sends the version with a key, and the panel shows the money returned', async () => {
    const paid = paidAgo(HOUR)
    let current: OrderHistoryDetail = { ...paid, totalMinor: 225, payment: { ...paid.payment, amountMinor: 225, khqrPaid: { currency: 'KHR', amount: 9300 } } }
    const posts: { body: unknown, key: string | undefined }[] = []
    const { page } = await open('/c/nuk/admin/reports/orders?order=ord-1', {
      'GET /admin/reports/orders/{id}': () => current,
      'POST /admin/branches/{id}/orders/{id}/refund': ({ body, headers }) => {
        posts.push({ body, key: headers['idempotency-key'] })
        current = {
          ...current,
          version: 5,
          payment: { ...current.payment, state: 'refunded', returnMethod: 'khqr', returnedAt: new Date().toISOString(), returnedBy: 'Kim' },
          timeline: [...current.timeline, { at: new Date().toISOString(), fromStatus: 'completed', toStatus: 'completed', by: { kind: 'staff', name: 'Kim' }, reason: 'other', note: 'Wrong drink' }],
        }
        return current
      },
    })
    const panel = page.getByRole('dialog')
    await panel.getByRole('button', { name: 'Refund order' }).click()
    const dialog = page.getByRole('dialog', { name: 'Refund order #042?' })
    await dialog.getByText('The order stays completed.').waitFor()
    await dialog.getByText('៛9,300', { exact: true }).waitFor()

    // Why is required; nothing is sent without it. It was paid by KHQR, so KHQR is chosen.
    await dialog.getByRole('button', { name: 'Refund ៛9,300' }).click()
    await dialog.getByText('Say why the money went back').waitFor()
    expect(posts).toEqual([])
    await expect.poll(() => dialog.getByRole('tab', { name: 'KHQR' }).getAttribute('aria-selected')).toBe('true')

    await dialog.getByRole('textbox', { name: 'Why' }).fill('Wrong drink')
    await dialog.getByRole('button', { name: 'Refund ៛9,300' }).click()
    await toast(page, 'Order #042 refunded').waitFor()
    expect(posts).toHaveLength(1)
    expect(posts[0]!.body).toEqual({ version: 4, returnMethod: 'khqr', note: 'Wrong drink' })
    expect(posts[0]!.key).toMatch(/^[0-9a-f-]{36}$/)

    // Each step says its day: a refund can be days after the order.
    await panel.getByText('Placed · Wed 30 Sep, 9:02 AM', { exact: true }).waitFor()
    await panel.getByText(/^Refunded · (?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) \d+ [A-Z][a-z]{2}, \d+:\d\d [AP]M$/).waitFor()
    await panel.getByText(/Money returned \(KHQR\) by Kim/).waitFor()
    await panel.getByText('Refunded', { exact: true }).first().waitFor()
    await panel.getByText('Wrong drink').waitFor()
    await expect.poll(() => panel.getByRole('button', { name: 'Refund order' }).count()).toBe(0)
  })

  it('a refusal stays in the dialog; an order changed meanwhile offers Reload', async () => {
    const { page } = await open('/c/nuk/admin/reports/orders?order=ord-1', {
      'GET /admin/reports/orders/{id}': () => paidAgo(HOUR),
      'POST /admin/branches/{id}/orders/{id}/refund': () => {
        throw failures.conflict('ORDER_CHANGED', 'Order 042 changed meanwhile: it\'s completed now.')
      },
    })
    await page.getByRole('dialog').getByRole('button', { name: 'Refund order' }).click()
    const dialog = page.getByRole('dialog', { name: 'Refund order #042?' })
    await dialog.getByRole('textbox', { name: 'Why' }).fill('Wrong drink')
    await dialog.getByRole('button', { name: 'Refund $6.50' }).click()
    await dialog.getByText('Order 042 changed meanwhile: it\'s completed now.').waitFor()
    await dialog.getByRole('textbox', { name: 'Why' }).waitFor()
    await dialog.getByRole('button', { name: 'Reload' }).click()
    await expect.poll(() => page.getByRole('dialog', { name: 'Refund order #042?' }).count()).toBe(0)
  })

  it('checks a refund with its original request and key after a lost reply, even after the cutoff', async () => {
    allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/branches\/branch-1\/orders\/ord-1\/refund → 500/)
    let detail = paidAgo(30 * 24 * HOUR - 60_000)
    const calls: { body: unknown, key: string | undefined }[] = []
    const { page } = await open('/c/nuk/admin/reports/orders?order=ord-1', {
      'GET /admin/reports/orders/{id}': () => detail,
      'POST /admin/branches/{id}/orders/{id}/refund': ({ body, headers }) => {
        calls.push({ body, key: headers['idempotency-key'] })
        if (calls.length === 1) {
          detail = { ...detail, version: 5, payment: { ...detail.payment, state: 'refunded', returnMethod: 'khqr', returnedAt: new Date().toISOString(), returnedBy: 'Kim' } }
          throw failures.server()
        }
        return detail
      },
    }, 1440, page => page.clock.install())
    await page.getByRole('button', { name: 'Refund order', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Refund order #042?' })
    await dialog.getByRole('textbox', { name: 'Why' }).fill('Wrong drink')
    await dialog.getByRole('button', { name: 'Refund $6.50' }).click()
    await dialog.getByText('Couldn’t confirm the refund', { exact: true }).waitFor()
    expect(await dialog.getByRole('textbox', { name: 'Why' }).isDisabled()).toBe(true)
    expect(await dialog.getByText(/Give back/).count()).toBe(0)
    await page.clock.fastForward(61_000)
    await dialog.getByRole('button', { name: 'Check refund' }).click()
    await toast(page, 'Order #042 refunded').waitFor()
    expect(calls[0]).toMatchObject({ key: expect.any(String), body: { version: 4, returnMethod: 'khqr', note: 'Wrong drink' } })
    expect(calls).toEqual([calls[0], calls[0]])
  })

  it('removes the instruction to return cash when the refund window closes in an open dialog', async () => {
    let posts = 0
    const detail = paidAgo(30 * 24 * HOUR - 60_000)
    const { page } = await open('/c/nuk/admin/reports/orders?order=ord-1', {
      'GET /admin/reports/orders/{id}': () => detail,
      'POST /admin/branches/{id}/orders/{id}/refund': () => {
        posts++
        return detail
      },
    }, 1440, page => page.clock.install())
    await page.getByRole('button', { name: 'Refund order', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Refund order #042?' })
    const submit = dialog.getByRole('button', { name: 'Refund $6.50' })
    await dialog.getByText(/Give back/).waitFor()
    await page.clock.fastForward(61_000)
    await dialog.getByText('Refund window closed').waitFor()
    expect(await submit.isDisabled()).toBe(true)
    expect(await dialog.getByText(/Give back/).count()).toBe(0)
    expect(posts).toBe(0)
  })

  it('isn\'t offered for an order that isn\'t ready or completed, already refunded, or paid more than 30 days ago', async () => {
    const cases: OrderHistoryDetail[] = [
      paidAgo(HOUR, { status: 'preparing' }),
      { ...paidAgo(HOUR), payment: { ...paidAgo(HOUR).payment, state: 'refunded', returnMethod: 'cash', returnedAt: new Date().toISOString(), returnedBy: 'Kim' } },
      paidAgo(31 * 24 * HOUR),
    ]
    for (const detail of cases) {
      const { page } = await open('/c/nuk/admin/reports/orders?order=ord-1', { 'GET /admin/reports/orders/{id}': () => detail })
      await page.getByRole('dialog').getByText('Reference 8812').waitFor()
      expect(await page.getByRole('dialog').getByRole('button', { name: 'Refund order' }).count()).toBe(0)
      await page.close()
    }
  })
})

describe('Reports: Order history', () => {
  it('filters, then opens an order with its payment and timeline; Back closes it', async () => {
    const { page, requests } = await open('/c/nuk/admin/reports/orders')
    await page.getByRole('button', { name: 'Order #042' }).waitFor()
    await page.getByText('Paid · KHQR').waitFor()
    await page.getByText('Dine-in · T4').waitFor()

    await page.getByRole('combobox', { name: 'Payment' }).click()
    await page.getByRole('option', { name: 'Refunded' }).click()
    await expect.poll(() => lastQuery(requests).payment).toBe('refunded')

    await page.getByRole('button', { name: 'Order #042' }).click()
    const panel = page.getByRole('dialog')
    await panel.getByText('Pickup · Sokha').waitFor()
    await panel.getByText('Large · Oat milk +$0.50').waitFor()
    await panel.getByText('“Less sugar please”').waitFor()
    await panel.getByText('Reference 8812').waitFor()
    await panel.getByText('By Vanna').waitFor()
    await panel.getByText('By the customer').waitFor()
    await expect.poll(() => page.url()).toContain('order=ord-1')

    await page.goBack()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await expect.poll(() => page.url()).not.toContain('order=')
    await expect.poll(() => page.url()).toContain('payment=refunded')
  })

  it('`?order=` opens the order from a link; closing it keeps the list', async () => {
    const { page } = await open('/c/nuk/admin/reports/orders?order=ord-1')
    await page.getByRole('dialog').getByText('Reference 8812').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await expect.poll(() => page.url()).not.toContain('order=')
    await page.getByRole('button', { name: 'Order #042' }).waitFor()
  })

  it('ignores letters in the order number search', async () => {
    const { page, requests } = await open('/c/nuk/admin/reports/orders')
    await page.getByRole('button', { name: 'Order #042' }).waitFor()
    await page.getByPlaceholder('Order number').fill('#42')
    await expect.poll(() => lastQuery(requests).search).toBe('42')
  })

  it('on a phone: filters in a sheet applied together, shown as removable chips, the order full screen', async () => {
    const { page, requests } = await open('/c/nuk/admin/reports/orders', {}, 390)
    await page.getByRole('button', { name: 'Order #042' }).waitFor()
    const before = requests.length
    await page.getByRole('button', { name: 'Filters', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Filters' })
    await sheet.getByRole('combobox').nth(0).click()
    await page.getByRole('option', { name: 'Dine-in' }).click()
    await sheet.getByRole('combobox').nth(2).click()
    await page.getByRole('option', { name: 'Completed' }).click()
    // Nothing is asked for until Apply.
    expect(requests.length).toBe(before)
    await sheet.getByRole('button', { name: 'Apply filters' }).click()
    await expect.poll(() => lastQuery(requests)).toMatchObject({ type: 'dine_in', progress: 'completed' })
    await page.getByRole('button', { name: 'Filters (2)' }).waitFor()

    await page.getByRole('button', { name: 'Remove filter: Type' }).click()
    await expect.poll(() => lastQuery(requests).type).toBeUndefined()
    await page.getByRole('button', { name: 'Filters (1)' }).waitFor()

    await page.getByRole('button', { name: 'Actions' }).waitFor()
    await page.getByRole('button', { name: 'Order #042' }).click()
    const panel = page.getByRole('dialog')
    await panel.getByText('Reference 8812').waitFor()
    const box = await panel.boundingBox()
    expect(box?.width).toBeGreaterThan(370) // the whole width, less a scrollbar
  })
})

describe('Reports on a phone: only the title stays (D347)', () => {
  const LONG = Array.from({ length: 20 }, (_, index) => ({ ...ORDERS[0]!, id: `long-${index}`, pickupNumber: 100 + index }))
  const MANY = Array.from({ length: 20 }, (_, index) => item(`many-${index}`, `Item ${index}`, 5, 500))
  const long: Record<string, MockHandler> = {
    'GET /admin/reports/orders': ({ url: u }) => ({ ...historyOf(params(u)), orders: LONG, page: Number(params(u).get('page') ?? 1), total: 60, totalPages: 3 }),
    'GET /admin/reports/items': ({ url: u }) => ({ ...itemsOf(params(u)), items: MANY, page: Number(params(u).get('page') ?? 1), total: 60, totalPages: 3 }),
  }
  /** Where the title row and the list start, and what scrolls how far. */
  const places = (page: Page, report: string) => page.locator(`[id$="-panel-report-${report}"]`).evaluate((panel) => {
    const title = panel.firstElementChild!.getBoundingClientRect()
    const body = panel.querySelector(':scope > [data-slot="body"]')!
    return { title: title.top, list: Math.round(body.getBoundingClientRect().top - title.bottom), panel: panel.scrollTop, body: body.scrollTop, fits: document.documentElement.scrollWidth <= innerWidth }
  })
  const wheel = async (page: Page, by: number) => {
    await page.mouse.move(page.viewportSize()!.width / 2, 600)
    await page.mouse.wheel(0, by)
  }

  it.each(['summary', 'items', 'orders'])('%s: the rest scrolls away, and the top brings it back', async (report) => {
    for (const width of [360, 390]) {
      const { page } = await open(`/c/nuk/admin/reports/${report}`, long, width)
      const period = page.getByRole('button', { name: /period: /i })
      await period.waitFor()
      await page.getByText('· Updated', { exact: false }).waitFor()
      await wheel(page, 500)
      await expect.poll(async () => (await places(page, report)).list).toBeLessThan(0)
      expect(await places(page, report)).toMatchObject({ title: 0, body: 0, fits: true })
      expect((await period.boundingBox())!.y).toBeLessThan(0)
      await wheel(page, -3000)
      await expect.poll(async () => (await period.boundingBox())!.y).toBeGreaterThan(0)
      await page.close()
    }
  })

  it.each([['orders', 'Order number'], ['items', 'Find an item…']] as const)('%s: another page starts at the top of the list; typing above it moves nothing', async (report, search) => {
    const { page } = await open(`/c/nuk/admin/reports/${report}`, long, 390)
    await page.getByText(/1–20 of 60/).waitFor()
    await wheel(page, 10_000)
    await page.getByRole('button', { name: 'Next page' }).filter({ visible: true }).click()
    await page.getByText(/21–40 of 60/).waitFor()
    await expect.poll(async () => (await places(page, report)).list).toBe(0)
    await wheel(page, -10_000)
    await expect.poll(async () => (await places(page, report)).panel).toBe(0)
    await page.getByRole('searchbox', { name: search }).fill('1')
    await expect.poll(() => page.url()).toContain('search=1')
    expect((await places(page, report)).panel).toBe(0)
    await page.close()
  })

  it('from 640px the header stays and the list scrolls in the body, as before; on paper nothing scrolls', async () => {
    for (const width of [640, 768, 1440]) {
      const { page } = await open('/c/nuk/admin/reports/orders', long, width)
      await page.getByText(/1–20 of 60/).waitFor()
      const before = (await places(page, 'orders')).list
      await wheel(page, 500)
      await expect.poll(async () => (await places(page, 'orders')).body).toBeGreaterThan(0)
      expect(await places(page, 'orders')).toMatchObject({ panel: 0, list: before })
      await page.close()
    }
    const { page } = await open('/c/nuk/admin/reports/orders', long, 390)
    await page.getByText(/1–20 of 60/).waitFor()
    await page.emulateMedia({ media: 'print' })
    expect(await page.locator('[id$="-panel-report-orders"]').evaluate(panel => [panel, panel.querySelector('[data-slot="body"]')!].map(element => getComputedStyle(element).overflowY))).toEqual(['visible', 'visible'])
    await page.close()
  })
})

// The period picker and sheets (D126).
describe('Reports: choosing a period', () => {
  /** A day of its own month (a month's grid also shows the neighbours' days). */
  const day = (page: Page, name: string) => page.getByRole('button', { name }).and(page.locator(':not([data-outside-view])'))

  it('from sm: two months ending with today\'s; the hover lights the days from the first click to the pointer, the second click applies', async () => {
    const { page, requests } = await open('/c/nuk/admin/reports/summary')
    await page.getByText('$1,284.50').first().waitFor()
    await page.getByRole('button', { name: /period: /i }).click()
    await page.getByText('August - September 2026').first().waitFor()

    await day(page, 'Thursday, September 3, 2026').click()
    await day(page, 'Monday, September 7, 2026').hover()
    // Sep 3 to 7, not the whole 93-day window Reka's own limit would light.
    await expect.poll(() => page.locator('[data-highlighted]:not([data-outside-view])').count()).toBe(5)
    // Too far from the first day to end the range: disabled while choosing.
    expect(await page.locator('[data-reka-calendar-cell-trigger][data-disabled]').count()).toBeGreaterThan(0)

    await day(page, 'Monday, September 7, 2026').click()
    await expect.poll(() => lastQuery(requests)).toMatchObject({ from: '2026-09-03', to: '2026-09-07' })
    await page.getByRole('dialog').waitFor({ state: 'hidden' })
  })

  it('on a phone: a sheet of presets; Custom range applies only on Apply', async () => {
    const { page, requests } = await open('/c/nuk/admin/reports/summary', {}, 390)
    await page.getByText('$1,284.50').first().waitFor()
    await page.getByRole('button', { name: /period: /i }).click()
    const sheet = page.getByRole('dialog', { name: 'Period' })
    await sheet.getByRole('button', { name: 'Custom range' }).click()
    const custom = page.getByRole('dialog', { name: 'Custom range' })
    await custom.getByText('From choose a day').waitFor()
    const apply = custom.getByRole('button', { name: 'Apply' })
    expect(await apply.isDisabled()).toBe(true)

    await day(page, 'Thursday, September 10, 2026').click()
    await day(page, 'Saturday, September 12, 2026').click()
    await custom.getByText('To Sat 12 Sep 2026').waitFor()
    const before = requests.length
    await page.waitForTimeout(300)
    expect(requests.length).toBe(before)
    await apply.click()
    await expect.poll(() => lastQuery(requests)).toMatchObject({ from: '2026-09-10', to: '2026-09-12' })
    await custom.waitFor({ state: 'hidden' })
  })

  it('sheets have no drag handle and don\'t move when dragged; X closes them', async () => {
    const { page } = await open('/c/nuk/admin/reports/orders', {}, 390)
    await page.getByRole('button', { name: 'Order #042' }).waitFor()
    await page.getByRole('button', { name: 'Filters', exact: true }).click()
    const sheet = page.getByRole('dialog', { name: 'Filters' })
    await sheet.getByRole('button', { name: 'Apply filters' }).waitFor()
    await page.waitForTimeout(600) // the sheet's opening animation
    expect(await sheet.locator('[data-slot="handle"]').count()).toBe(0)

    // Drag the sheet's title down, as a finger would: it stays where it is.
    const title = sheet.getByRole('heading', { name: 'Filters' })
    const before = (await title.boundingBox())!
    await page.mouse.move(before.x + 10, before.y + 5)
    await page.mouse.down()
    for (let y = 1; y <= 10; y++) await page.mouse.move(before.x + 10, before.y + 5 + y * 30)
    await page.mouse.up()
    await page.waitForTimeout(500)
    expect((await title.boundingBox())!.y).toBeCloseTo(before.y, 0)
    expect(await sheet.isVisible()).toBe(true)

    await sheet.getByRole('button', { name: 'Close' }).click()
    await sheet.waitFor({ state: 'hidden' })
  })
})
