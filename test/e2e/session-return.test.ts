import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import type { AdminSession } from '../../shared/contracts/identity'
import { allowBrowserProblems } from './support/browser-problems'
import type { MockFailure } from './support/mock-api'
import { ADMIN, failures, mockApi, setupE2e } from './support/mock-api'

await setupE2e()

// plugins/session-return.client.ts (D334): an old workspace tab that comes back checks its session.
// Only `/admin/me` says the session ended here, as on a page that asks the server nothing itself.

const PAGE = '/c/nuk/admin/account-security'
const onSignIn = (u: URL) => u.pathname === '/c/nuk/admin/login'
/** A support visit (D193), as `/admin/me` answers it. */
const VISIT: AdminSession = {
  ...ADMIN,
  userId: 'super-1',
  email: 'ops@example.com',
  name: 'Ops',
  role: 'support',
  permissions: ['menu:read', 'branch:read', 'staff:read', 'report:read'],
  support: { tenantId: 'cafe-1', visitExpiresAt: '2030-01-01T00:00:00.000Z', grantExpiresAt: '2030-01-02T00:00:00.000Z' },
}

/** Headless Chrome never hides the tab; fake the Page Visibility API. */
function setVisibility(page: Page, state: 'hidden' | 'visible') {
  return page.evaluate((state) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
    document.dispatchEvent(new Event('visibilitychange'))
  }, state)
}

async function comeBack(page: Page, awayMs: number) {
  await setVisibility(page, 'hidden')
  await page.clock.fastForward(awayMs)
  await setVisibility(page, 'visible')
}

/** What the browser tells a page it brings back from its back/forward cache. */
const restore = (page: Page) => page.evaluate(() => void window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })))

async function open(width: number, path = PAGE, user: AdminSession = ADMIN) {
  const page = await createPage()
  await page.setViewportSize({ width, height: 844 })
  await page.clock.install()
  let ended: MockFailure | undefined
  let checks = 0
  await mockApi(page, {
    'GET /admin/me': () => {
      checks++
      if (ended) throw ended
      return user
    },
  })
  await page.goto(url(path), { waitUntil: 'hydration' })
  return {
    page,
    checks: () => checks,
    end: (failure: MockFailure) => {
      ended = failure
    },
  }
}

describe('a workspace tab that comes back', () => {
  it('checks the session at most once a minute', async () => {
    const { page, checks } = await open(390)
    const before = checks()
    await comeBack(page, 30_000)
    await page.waitForTimeout(300)
    expect(checks()).toBe(before)
    await comeBack(page, 31_000)
    await expect.poll(checks).toBe(before + 1)
    await comeBack(page, 5_000)
    await page.waitForTimeout(300)
    expect(checks()).toBe(before + 1)
  })
  for (const width of [1440, 390]) {
    it(`signed out meanwhile: the page goes to its sign-in, also when restored a moment later (${width} px)`, async () => {
      allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/me → 401/)
      const waited = await open(width)
      waited.end(failures.unauthorized())
      await comeBack(waited.page, 61_000)
      await waited.page.waitForURL(onSignIn)

      const restored = await open(width)
      restored.end(failures.unauthorized())
      await restore(restored.page)
      await restored.page.waitForURL(onSignIn)
    })

    it(`a support view that ended closes (${width} px)`, async () => {
      allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/me → 403/)
      const { page, end } = await open(width, '/c/nuk/admin', VISIT)
      await page.getByTestId('support-banner').waitFor()
      end(failures.forbidden())
      await comeBack(page, 61_000)
      await page.waitForURL(onSignIn)
      expect(await page.getByTestId('support-banner').count()).toBe(0)
    })
  }

  it('no answer signs nobody out, and the next return asks again', async () => {
    allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/me → 5/)
    const { page, checks, end } = await open(1440)
    const before = checks()
    end(failures.server())
    await comeBack(page, 61_000)
    await expect.poll(checks).toBeGreaterThan(before)
    await page.waitForTimeout(500)
    expect(new URL(page.url()).pathname).toBe(PAGE)
    const asked = checks()
    await comeBack(page, 1_000)
    await expect.poll(checks).toBeGreaterThan(asked)
  })
})
