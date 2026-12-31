import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import type { Promotion } from '#shared/contracts/menu-promotions'
import type { NotificationRule, TelegramOverview } from '#shared/contracts/notifications'
import type { CafePlanOverview } from '#shared/contracts/plans'
import type { MockHandler } from './support/mock-api'
import { ADMIN, AIRPORT, failures, mockApi, PLAN_OVERVIEW, RIVERSIDE, setupE2e } from './support/mock-api'

await setupE2e()

// What a cafe sees of its plan (D328, step 3), with the API mocked: what isn't in the plan is faded and
// opens the plan window, once, with prices for the owner only. The server's own refusals are tested in
// server/tests/plan-routes.test.ts and plan-screens.test.ts.

const FREE_SESSION = { ...ADMIN, plan: { applies: 'free', state: 'active', features: [] } }
const FREE: CafePlanOverview = {
  ...PLAN_OVERVIEW, plan: 'free', applies: 'free', paidUntil: null, extraDaysUntil: null,
  limits: { branches: 1, staff: 2, ordersPerMonth: 300 }, usage: { branches: 1, staff: 1, paidOrdersThisMonth: 212 },
}
const TODAY = '2026-09-30'
const BRANCH = { id: 'branch-1', name: 'Riverside', timeZone: 'Asia/Phnom_Penh', today: TODAY }

const summaryOf = (from: string, to: string) => ({
  branch: BRANCH, period: { from, to, start: `${from}T00:00:00.000Z`, end: `${to}T23:00:00.000Z` }, asOf: `${TODAY}T07:35:00.000Z`,
  paid: { salesMinor: 1000, orders: 2, averageMinor: 500 }, refunds: { amountMinor: 0, orders: 0, byMethod: [] }, netSalesMinor: 1000, previousPaidSalesMinor: 0,
  trend: { unit: 'hour', points: [] }, payments: [], bestSellers: [], cancelledUnpaid: { customer: 0, cafe: 0, system: 0 }, ordersPlaced: 2, current: null,
})

const PROMOTION: Promotion = {
  id: 'promo-1', name: 'Coffee week', description: '', status: 'published', phase: 'live', discount: { kind: 'percent', percent: 20 }, label: '20% off', scope: 'menu',
  items: [], categories: [], branches: [], startsOn: '2026-09-01', endsOn: null, poster: null, endedAt: null, version: 1, createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z',
}

async function openAs(path: string, handlers: Record<string, MockHandler> = {}, width = 1440) {
  const page = await createPage()
  await page.setViewportSize({ width, height: 844 })
  page.setDefaultTimeout(10_000)
  const api = await mockApi(page, {
    'GET /admin/me': () => FREE_SESSION,
    'GET /admin/plan': () => FREE,
    'GET /admin/reports/branches': () => [BRANCH],
    'GET /admin/reports/summary': ({ url: u }) => summaryOf(u.searchParams.get('from')!, u.searchParams.get('to')!),
    ...handlers,
  })
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, api }
}

const CONTACT = 'Contact us on Telegram'
const planWindow = (page: Page) => page.getByRole('dialog').filter({ has: page.getByTestId('plan-window') })
const locked = (page: Page, name: string) => page.getByRole('button', { name: `${name}, not in your plan`, exact: true }).filter({ visible: true })
const toasts = (page: Page) => page.locator('[data-slot="viewport"] li')
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

async function close(page: Page) {
  await planWindow(page).getByRole('button', { name: 'Close' }).last().click()
  await planWindow(page).waitFor({ state: 'hidden' })
}

describe('a Free cafe\'s owner', () => {
  it('opens the plan window from the faded navigation with the keyboard, and still reaches the saved promotions', async () => {
    const { page, api } = await openAs('/c/nuk/admin', { 'GET /admin/menu/promotions': () => [PROMOTION] })
    await locked(page, 'Channels').waitFor()
    await locked(page, 'Promotions').focus()
    await page.keyboard.press('Enter')
    const opened = planWindow(page)
    await opened.getByText('Promotions are in Regular and Business.').waitFor()
    for (const price of ['$0.00', '$2.99', '$4.99', '$1.99']) await opened.getByText(price).first().waitFor()
    await opened.getByTestId('plan-free').getByText('Current plan').waitFor()
    expect(await opened.getByText('Current plan').count()).toBe(1)
    // The setting for the contact is empty: no button, and no link to Telegram anywhere.
    expect(await page.locator('a[href*="t.me"]').count()).toBe(0)
    expect(await opened.getByText(CONTACT).count()).toBe(0)

    await opened.getByRole('link', { name: 'Saved promotions' }).click()
    await page.waitForURL(u => u.pathname === '/c/nuk/admin/promotions')
    await opened.waitFor({ state: 'hidden' })
    await locked(page, 'New promotion').waitFor()
    await page.getByRole('button', { name: /Actions for Coffee week|More actions/ }).first().click()
    await page.getByRole('menuitem', { name: 'End now' }).waitFor()
    await page.getByRole('menuitem', { name: /^Edit/ }).click()
    await planWindow(page).waitFor()
    expect(api.calls.filter(call => call.includes('/results'))).toEqual([])
    await page.close()
  })

  it('reads a saved promotion without its results, and can end it', async () => {
    const { page, api } = await openAs('/c/nuk/admin/promotions/promo-1', { 'GET /admin/menu/promotions/{id}': () => PROMOTION, 'GET /admin/menu/promotions/{id}/posts': () => [] })
    await page.getByText('Results are not in your plan.').waitFor()
    await locked(page, 'Edit').waitFor()
    await locked(page, 'Post to channels').waitFor()
    await page.getByRole('button', { name: 'More actions' }).click()
    await page.getByRole('menuitem', { name: 'End now' }).waitFor()
    expect(api.calls.filter(call => call.includes('/results'))).toEqual([])
    expect(await planWindow(page).count()).toBe(0)
    await page.close()
  })

  it.each([1440, 390])('at %ipx: today\'s report opens; other days, CSV and Telegram explain instead', async (width) => {
    // An old link to other days shows today, without asking for them.
    const { page, api } = await openAs('/c/nuk/admin/reports/summary?from=2026-09-01&to=2026-09-10', {}, width)
    await page.getByText('Paid sales').first().waitFor()
    await page.waitForURL(u => u.searchParams.get('from') === TODAY && u.searchParams.get('to') === TODAY)
    expect(await fits(page)).toBe(true)
    if (width >= 640) await locked(page, 'Download CSV').click()
    else {
      await page.getByRole('button', { name: 'Actions', exact: true }).click()
      await page.getByRole('menuitem', { name: /Send to Telegram.*Not in your plan/ }).waitFor()
      await page.getByRole('menuitem', { name: /Download CSV.*Not in your plan/ }).click()
    }
    await planWindow(page).getByText('Reports for other days, CSV files and Send to Telegram are in Regular and Business.').waitFor()
    expect(await fits(page)).toBe(true)
    await close(page)
    await page.getByRole('button', { name: /^Today, period/ }).click()
    await page.getByRole('button', { name: 'Yesterday, not in your plan' }).click()
    await planWindow(page).waitFor()
    expect(api.calls.filter(call => /destinations|csv/.test(call))).toEqual([])
    expect(new URL(page.url()).searchParams.get('from')).toBe(TODAY)
    await page.close()
  })

  it('turns a Telegram alert off, never on; the safety messages stay', async () => {
    const chat = { id: 'dest-1', kind: 'group', title: 'Team', status: 'connected', connectedAt: '2026-09-01T00:00:00.000Z', connectedBy: 'alice', lastDeliveredAt: null }
    let rules: NotificationRule[] = [{ kind: 'payment', destinationId: 'dest-1', attachCsv: false }]
    const saved: unknown[] = []
    const { page } = await openAs('/c/nuk/admin/telegram', {
      'GET /admin/telegram': () => ({ enabled: true, botUsername: 'nuk_cafe_bot', destinations: [chat], lostChats: [], rules }) as unknown as TelegramOverview,
      'GET /admin/telegram/deliveries': () => ({ deliveries: [] }),
      'PUT /admin/telegram/rules': ({ body }) => {
        const change = body as NotificationRule & { enabled: boolean }
        saved.push([change.kind, change.enabled])
        rules = [...rules.filter(rule => rule.kind !== change.kind), ...(change.enabled ? [change] : [])]
        return rules
      },
    })
    const toggle = (group: RegExp) => page.getByRole('group', { name: group }).getByRole('switch')
    await toggle(/new orders/).click()
    await planWindow(page).getByText('Telegram alerts for orders, payments and the closing summary are in Regular and Business.').waitFor()
    await close(page)
    expect(await toggle(/new orders/).getAttribute('aria-checked')).toBe('false')
    await toggle(/payment/).click()
    await expect.poll(() => saved).toEqual([['payment', false]])
    await toggle(/server errors/).click()
    await expect.poll(() => saved).toEqual([['payment', false], ['server_error', true]])
    expect(await planWindow(page).count()).toBe(0)
    await page.close()
  })

  it('at the limit, Add branch and Add staff member open the window, and so does the shortcut', async () => {
    const full = { ...FREE, usage: { ...FREE.usage, staff: 2 } }
    const { page } = await openAs('/c/nuk/admin/staff', { 'GET /admin/plan': () => full })
    const add = page.getByRole('button', { name: 'Add staff member, at your plan\'s limit' }).first()
    await add.click()
    await planWindow(page).getByText('Your plan allows 2 staff, not counting the owner.').waitFor()
    await close(page)
    await page.keyboard.press('n')
    await planWindow(page).waitFor()
    await close(page)
    await page.close()

    const { page: branches } = await openAs('/c/nuk/admin/branches', {
      'GET /admin/me': () => ADMIN,
      'GET /admin/plan': () => ({ ...PLAN_OVERVIEW, usage: { ...PLAN_OVERVIEW.usage, branches: 3 } }),
      'GET /admin/branches/options': () => [RIVERSIDE, AIRPORT, { id: 'branch-3', name: 'Old market', locked: false }],
    })
    await branches.getByRole('button', { name: 'Add branch, at your plan\'s limit' }).click()
    await planWindow(branches).getByText('Your plan allows 3 branches.').waitFor()
    await branches.close()
  })
})

describe('over the plan\'s limits', () => {
  const OVER: CafePlanOverview = {
    ...FREE, plan: 'business', state: 'ended', paidUntil: '2027-01-31', extraDaysUntil: '2027-02-07', usage: { branches: 2, staff: 3, paidOrdersThisMonth: 12 },
    locked: { branches: [{ id: AIRPORT.id, name: 'Airport' }], staff: [{ id: 'sok', name: 'Sok Late' }] },
  }

  it.each([1440, 390])('at %ipx: the plan page names what is locked, and the lists mark it', async (width) => {
    const person = (id: string, name: string, isLocked: boolean) => ({ id, name, email: `${id}@example.com`, admin: false, mustChangePassword: false, twoFactorEnabled: false, lastActiveAt: null, createdHere: true, awaitingConfirmation: true, version: 1, memberships: [{ branchId: RIVERSIDE.id, branchName: 'Riverside', role: 'staff' }], locked: isLocked })
    const handlers: Record<string, MockHandler> = {
      'GET /admin/plan': () => OVER,
      'GET /admin/branches/options': () => [RIVERSIDE, { ...AIRPORT, locked: true }],
      'GET /admin/staff': () => ({ items: [person('dara', 'Dara Early', false), person('sok', 'Sok Late', true)], page: 1, pageSize: 20, total: 2, totalPages: 1 }),
    }
    const { page } = await openAs('/c/nuk/admin/plan', handlers, width)
    const note = page.getByTestId('plan-locked')
    await note.getByText('Locked now: 1 branch and 1 staff').waitFor()
    await note.getByText('Branches: Airport.').waitFor()
    await note.getByText('Staff: Sok Late.').waitFor()
    await page.getByTestId('plan-reminder').getByText('Locked now: 1 branch and 1 staff. Orders never stop at an open branch.').waitFor()
    expect(await fits(page)).toBe(true)

    await page.goto(url('/c/nuk/admin/staff'), { waitUntil: 'hydration' })
    await page.getByTestId('staff-locked').getByText('1 person is locked').waitFor()
    const row = (name: string) => page.getByRole(width >= 640 ? 'row' : 'listitem').filter({ hasText: name })
    await row('Sok Late').getByText('Locked', { exact: true }).waitFor()
    expect(await row('Dara Early').getByText('Locked', { exact: true }).count()).toBe(0)
    expect(await fits(page)).toBe(true)

    await page.goto(url('/c/nuk/admin/branches'), { waitUntil: 'hydration' })
    await page.getByTestId('branch-locked').getByText('The cafe\'s plan has 1 branch').waitFor()
    const list = page.getByRole('list', { name: 'Branches' })
    await list.getByRole('link', { name: 'Airport Locked' }).waitFor()
    await list.getByRole('link', { name: 'Riverside', exact: true }).waitFor()
    expect(await fits(page)).toBe(true)
    await page.close()
  })
})

describe('the server\'s refusal', () => {
  it('opens the window once, with no second message, and keeps the form as typed', async () => {
    let session: unknown = ADMIN
    const { page, api } = await openAs('/c/nuk/admin/branches', {
      'GET /admin/me': () => session,
      'GET /admin/plan': () => PLAN_OVERVIEW,
      'GET /admin/branches/options': () => [RIVERSIDE, AIRPORT],
      // Someone else added the last one meanwhile.
      'POST /admin/branches': () => {
        session = FREE_SESSION
        throw failures.planRequired({ limit: 'branches', max: 3 })
      },
    })
    await page.getByRole('button', { name: 'Add branch' }).click()
    const form = page.getByRole('dialog', { name: 'Add branch' })
    await form.getByLabel('Name', { exact: true }).fill('Night market')
    await form.getByRole('button', { name: 'Add branch' }).click()
    await planWindow(page).getByText('Your plan allows 3 branches.').waitFor()
    expect(await planWindow(page).count()).toBe(1)
    expect(await toasts(page).count()).toBe(0)
    await close(page)
    expect(await form.getByLabel('Name', { exact: true }).inputValue()).toBe('Night market')
    expect(await form.getByText('Not added').count()).toBe(0)
    expect(await toasts(page).count()).toBe(0)
    // What the screens believed of the plan is read again.
    expect(api.calls.filter(call => call === 'GET /admin/me').length).toBeGreaterThan(1)
    // Behind the open form, so by its attribute: to a screen reader only the form is there.
    await page.locator('button[aria-label="Promotions, not in your plan"]').first().waitFor({ state: 'attached' })
    await page.close()
  })

  it('several refusals at once share one window', async () => {
    const refused = () => {
      throw failures.planRequired({ feature: 'fullReports' })
    }
    const { page, api } = await openAs('/c/nuk/admin/reports/summary?from=2026-09-01&to=2026-09-10', { 'GET /admin/me': () => ADMIN, 'GET /admin/reports/summary': refused, 'GET /admin/reports/destinations': refused })
    await planWindow(page).waitFor()
    await expect.poll(() => api.calls.filter(call => /summary|destinations/.test(call)).length).toBeGreaterThan(1)
    expect(await planWindow(page).count()).toBe(1)
    expect(await toasts(page).count()).toBe(0)
    await close(page)
    expect(await planWindow(page).count()).toBe(0)
    await page.close()
  })

  it('at the counter: the reason and who to ask, never a price', async () => {
    const { page } = await openAs('/c/nuk/counter/branch-1/reports/summary', {
      'GET /counter/me': () => ({ userId: 'manager-1', name: 'Dara', email: 'dara@example.com', mustChangePassword: false, twoFactorEnabled: false, plan: { features: [] }, branches: [{ id: 'branch-1', name: 'Riverside', role: 'manager', permissions: ['report:read'], locked: false }] }),
      'GET /counter/{id}/reports/branches': () => [BRANCH],
      'GET /counter/{id}/reports/summary': ({ url: u }) => summaryOf(u.searchParams.get('from')!, u.searchParams.get('to')!),
    }, 1024)
    await page.getByRole('button', { name: /^Today, period/ }).click()
    await page.getByRole('button', { name: 'Yesterday, not in your plan' }).click()
    const opened = planWindow(page)
    await opened.getByText('Ask the cafe\'s owner.').waitFor()
    const text = await opened.innerText()
    expect(text).toContain('are in Regular and Business.')
    expect(text).not.toMatch(/\$|a month/)
    expect(await opened.getByRole('link').count()).toBe(0)
    expect(await page.getByTestId('plan-reminder').count()).toBe(0)
    await page.close()
  })

  it('a support visit sees the reason, no prices, no plan page and no reminder', async () => {
    const { page, api } = await openAs('/c/nuk/admin/promotions', {
      'GET /admin/me': () => ({ ...FREE_SESSION, role: 'support', permissions: ['menu:read', 'report:read'], support: { tenantId: 'cafe-1', visitExpiresAt: '2030-01-01T00:00:00.000Z', grantExpiresAt: '2030-01-02T00:00:00.000Z' }, supportAllowedUntil: '2030-01-02T00:00:00.000Z' }),
      'GET /admin/menu/promotions': () => [PROMOTION],
    })
    await locked(page, 'New promotion').click()
    await planWindow(page).getByText('Ask the cafe\'s owner.').waitFor()
    expect(await planWindow(page).innerText()).not.toMatch(/\$/)
    expect(await page.getByRole('link', { name: 'Plan', exact: true }).count()).toBe(0)
    expect(api.calls).not.toContain('GET /admin/plan')
    await page.close()
  })
})

describe('the plan page and the reminder', () => {
  const EXTRA: CafePlanOverview = { ...PLAN_OVERVIEW, paidUntil: '2027-01-31', extraDaysUntil: '2027-02-07', state: 'extra_days', usage: { branches: 2, staff: 11, paidOrdersThisMonth: 512 } }

  it.each([1440, 390])('at %ipx: says the plan, its days and what is used', async (width) => {
    const { page } = await openAs('/c/nuk/admin/plan', { 'GET /admin/me': () => ({ ...ADMIN, plan: { ...ADMIN.plan, state: 'extra_days' } }), 'GET /admin/plan': () => EXTRA }, width)
    const card = page.getByTestId('cafe-plan')
    await card.getByText('Sun 31 Jan 2027').waitFor()
    await card.getByText('Sun 7 Feb 2027').waitFor()
    for (const used of ['2 of 3', '11 of 30', '512']) await page.getByText(used, { exact: true }).waitFor()
    const strip = page.getByTestId('plan-reminder')
    expect(await strip.innerText()).toContain('the last is Sun 7 Feb 2027. Orders never stop.')
    // It leads to this page from the others only.
    expect(await strip.getByRole('link').count()).toBe(0)
    expect(await fits(page)).toBe(true)
    await page.getByRole('button', { name: 'Compare plans' }).click()
    await planWindow(page).getByTestId('plan-business').getByText('Current plan').waitFor()
    expect(await fits(page)).toBe(true)
    await page.close()
  })

  it('counts a Free cafe\'s orders, and reminds from 240', async () => {
    let orders = 212
    const { page } = await openAs('/c/nuk/admin/plan', { 'GET /admin/plan': () => ({ ...FREE, usage: { ...FREE.usage, paidOrdersThisMonth: orders } }) })
    await page.getByText('212 of 300', { exact: true }).waitFor()
    expect(await page.getByText(CONTACT).count()).toBe(0)
    expect(await page.getByTestId('plan-reminder').count()).toBe(0)
    orders = 240
    await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    const strip = page.getByTestId('plan-reminder')
    await strip.getByText('240 of 300 paid orders this month on the Free plan. Orders never stop.').waitFor()
    expect(await strip.getByText(CONTACT).count()).toBe(0)
    await strip.getByRole('link', { name: 'See your plan' }).click()
    await page.waitForURL(u => u.pathname === '/c/nuk/admin/plan')
    await page.close()
  })
})

describe('the home page', () => {
  it('is served with the three plans\' prices, the same for everyone, and no contact while there is none', async () => {
    const html = await (await fetch(url('/'))).text()
    for (const text of ['Plans for cafes', '$2.99', '$4.99', '$1.99 a month each', '300 paid orders a month']) expect(html).toContain(text)
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'))
    expect(main).not.toMatch(/Current plan|t\.me|Contact us|studio|assistant/i)
  })

  it.each([320, 768, 1440])('fits at %ipx', async (width) => {
    const page = await createPage()
    await page.setViewportSize({ width, height: 844 })
    await mockApi(page)
    await page.goto(url('/'), { waitUntil: 'hydration' })
    await page.getByRole('heading', { name: 'Plans for cafes' }).scrollIntoViewIfNeeded()
    expect(await fits(page)).toBe(true)
    await page.close()
  })
})
