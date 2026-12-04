import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import type { ClientErrorReport } from '#shared/contracts/client-errors'
import { allowBrowserProblems } from './support/browser-problems'
import { categoryItem, mockApi, setupE2e } from './support/mock-api'

// The reliability pack (D149): a new build deployed while a tab is open, and browser errors reported
// to the server. The counter's parts (the screen kept on, the tab's count, the queue's last update)
// are in counter.test.ts. Cases: docs/reference/app-behavior.md.
await setupE2e()

const origin = new URL(url('/')).origin

it('shows a support request ID with safe copy when an API read fails', async () => {
  allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/menu\/categories\?status=all → 500/)
  const page = await createPage()
  await mockApi(page)
  const categoriesUrl = url('/api/c/nuk/admin/menu/categories?status=all')
  const requestId = '0193bfe0-36ec-7000-8000-c90852ed9b65'
  const detail = 'D1_ERROR: no such table'
  await page.route(categoriesUrl, route => route.fulfill({
    status: 500,
    headers: { 'X-Request-Id': requestId },
    json: { statusCode: 500, message: detail, data: { code: 'INTERNAL', message: detail, requestId } },
  }))

  await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
  const reference = page.getByText(`Request ID ${requestId}`, { exact: true })
  await reference.waitFor()
  expect(await page.getByText('Something went wrong on the server. Please try again.', { exact: true }).isVisible()).toBe(true)
  expect(await page.getByText(detail).count()).toBe(0)

  await page.unroute(categoriesUrl)
  await page.getByRole('button', { name: 'Retry', exact: true }).click()
  await categoryItem(page, 'Tea').waitFor()
  expect(await reference.count()).toBe(0)
})

/**
 * What Nuxt does when its check finds a newer deployed build (`app:manifest:update`). The check
 * itself (every 5 minutes, `checkOutdatedBuildInterval`) is compiled out of a test build
 * (`import.meta.test`), so the tests call the hook as the check would.
 */
function newBuildDeployed(page: Page) {
  return page.evaluate(() => {
    const app = (document.querySelector('#__nuxt') as unknown as { __vue_app__: { $nuxt: { hooks: { callHook: (name: string, meta: unknown) => Promise<void> } } } }).__vue_app__
    return app.$nuxt.hooks.callHook('app:manifest:update', { id: 'a-newer-build', timestamp: Date.now() })
  })
}

async function adminWithNewBuild() {
  const page = await createPage()
  await mockApi(page)
  await page.goto(url('/c/nuk/admin'), { waitUntil: 'hydration' })
  await newBuildDeployed(page)
  return page
}

/** A mark on `window` that a full page load clears and an in-app route change keeps. */
const mark = (page: Page) => page.evaluate(() => {
  (window as { e2eMark?: boolean }).e2eMark = true
})
const marked = (page: Page) => page.evaluate(() => Boolean((window as { e2eMark?: boolean }).e2eMark))

describe('a new version deployed while the tab is open', () => {
  it('offers Reload, which loads the page again', async () => {
    const page = await adminWithNewBuild()
    const banner = page.getByRole('status').filter({ hasText: 'A new version of the app is ready' })
    await banner.waitFor({ timeout: 8000 })
    await mark(page)
    await Promise.all([page.waitForEvent('load'), banner.getByRole('button', { name: 'Reload' }).click()])
    await page.waitForLoadState('domcontentloaded')
    expect(await marked(page)).toBe(false)
    expect(new URL(page.url()).pathname).toBe('/c/nuk/admin')
  })

  it('Later hides it; the next move to another page is a full page load at that page', async () => {
    const page = await adminWithNewBuild()
    const banner = page.getByText('A new version of the app is ready')
    await banner.waitFor({ timeout: 8000 })
    await page.getByRole('button', { name: 'Later' }).click()
    await banner.waitFor({ state: 'hidden' })
    await mark(page)
    await Promise.all([page.waitForEvent('load'), page.getByRole('link', { name: 'Categories' }).first().click()])
    await page.waitForURL(address => address.pathname === '/c/nuk/admin/categories')
    expect(await marked(page)).toBe(false)
  })

  it('the customer site says nothing (a visit is short; the next page loads the new build)', async () => {
    const page = await createPage()
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await newBuildDeployed(page)
    await page.waitForTimeout(300)
    expect(await page.getByText('A new version of the app is ready').count()).toBe(0)
  })

  it('without a new build, moving between pages stays in the app', async () => {
    const page = await createPage()
    await mockApi(page)
    await page.goto(url('/c/nuk/admin'), { waitUntil: 'hydration' })
    await mark(page)
    await page.getByRole('link', { name: 'Categories' }).first().click()
    await page.waitForURL(address => address.pathname === '/c/nuk/admin/categories')
    expect(await marked(page)).toBe(true)
  })
})

describe('browser errors reported to the server', () => {
  async function adminRecordingReports() {
    const reports: ClientErrorReport[] = []
    const page = await createPage()
    await mockApi(page, { 'POST /client-errors': ({ body }) => void reports.push(body as ClientErrorReport) })
    await page.goto(url('/c/nuk/admin?q=private'), { waitUntil: 'hydration' })
    return { page, reports }
  }

  it('the real server accepts a browser report without error text, paths or credentials', async () => {
    allowBrowserProblems(/^pageerror: timer error for person@example\.test$/)
    const page = await createPage()
    await mockApi(page)
    await page.route(url('/api/client-errors'), route => route.continue())
    await page.context().addCookies([{ name: 'report-test', value: 'private-cookie', url: origin }])
    await page.goto(url('/c/nuk/admin?q=private-query'), { waitUntil: 'hydration' })
    const reported = page.waitForResponse(url('/api/client-errors'))
    await page.evaluate(() => setTimeout(() => {
      throw new TypeError('timer error for person@example.test')
    }))
    const response = await reported
    expect(response.status()).toBe(204)
    const request = response.request()
    expect(request.postDataJSON()).toEqual({ kind: 'error', code: 'TypeError', area: 'admin', build: expect.any(String) })
    expect(await request.headerValue('cookie')).toBeNull()
    expect(await request.headerValue('referer')).toBe(`${origin}/`)
  })

  it('an unhandled rejection; the same error twice is sent once', async () => {
    allowBrowserProblems(/^pageerror: a promise nobody caught$/)
    const { page, reports } = await adminRecordingReports()
    await page.evaluate(() => {
      for (let i = 0; i < 2; i++) setTimeout(() => void Promise.reject(new TypeError('a promise nobody caught')))
    })
    await expect.poll(() => reports.length).toBe(1)
    await page.waitForTimeout(300)
    expect(reports).toHaveLength(1)
    expect(reports[0]).toEqual({ kind: 'rejection', code: 'TypeError', area: 'admin', build: expect.any(String) })
  })

  it('the server takes a report from this site only, and checks it', async () => {
    const report = { kind: 'error', code: 'Error', area: 'shop', build: '7ab563ac-0d0f-4115-b9e3-7fe93cc68d19' } satisfies ClientErrorReport
    const post = (body: unknown, headers: Record<string, string> = { origin }) =>
      fetch(url('/api/client-errors'), { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    expect((await post(report)).status).toBe(204)
    expect((await post(report, { origin: 'https://elsewhere.example' })).status).toBe(403)
    expect((await post({ ...report, kind: 'other' })).status).toBe(400)
    expect((await post({ ...report, code: 'person@example.test' })).status).toBe(400)
    expect((await post({ ...report, area: '/table/private-qr-value' })).status).toBe(400)
    expect((await post({ ...report, build: 'private-identifier' })).status).toBe(400)
    expect((await post({ ...report, message: 'private text', stack: 'private stack', page: '/c/private-cafe' })).status).toBe(400)
  })
})
