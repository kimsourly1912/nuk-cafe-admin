import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import type { TenantPlan, UpdateTenantPlanInput } from '../../shared/contracts/plans'
import type { TenantDetail } from '../../shared/contracts/tenants'
import { allowBrowserProblems } from './support/browser-problems'
import type { MockHandler } from './support/mock-api'
import { failures, MockFailure, mockApi, setupE2e, toast } from './support/mock-api'
import { FREE_PLAN } from './support/plans'

await setupE2e()

// Cafe plans in the platform console (D328): the Plan card, its form and the list's plan filter,
// against a mocked API. The rules and the numbers are the server's (`server/features/plans`).

const BUSINESS: TenantPlan = { plan: 'business', paidUntil: '2027-12-31', extraBranches: 2, state: 'active', applies: 'business', extraDaysUntil: '2028-01-07', renewUntil: '2028-01-31', version: 4 }
const CAFE: TenantDetail = {
  id: 'cafe-1', name: 'Brown Bean', slug: 'brown-bean', status: 'active', suspendedReason: null, createdAt: '2026-10-01T03:00:00.000Z', version: 10,
  usage: { branches: 2, staff: 7, ordersLast30Days: 260, lastOrderAt: null, paidOrdersThisMonth: 212 }, plan: FREE_PLAN, formerSlugs: [],
  notes: { contactName: null, contactPhone: null, notes: null, version: 0, updatedAt: null }, support: null, activeOwners: 1,
  owners: [{ id: 'bea', name: 'Bea Brown', email: 'bea@example.com', banned: false, staffAccess: false }],
}
const PUT = 'PUT /platform/tenants/{id}/plan'
const PREVIEW = 'GET /platform/tenants/{id}/plan/preview'

async function open(path: string, handlers: Record<string, MockHandler>, width = 1440) {
  const page = await createPage()
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width, height: 844 })
  const api = await mockApi(page, {
    'GET /platform/me': () => ({ userId: 'super-1', email: 'ops@example.com', name: 'Ops', mustChangePassword: false, twoFactorEnabled: true }),
    'GET /platform/activity': () => ({ items: [], page: 1, pageSize: 20, total: 0, totalPages: 1 }),
    'GET /platform/tenants/counts': () => ({ active: 1, suspended: 0 }),
    ...handlers,
  })
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, api }
}

/** The cafe's page with a server that saves the plan at the version it was read at. */
async function openCafe(plan: TenantPlan, options: { width?: number, answers?: boolean, preview?: MockHandler, refuse?: () => void, confirm?: MockHandler } = {}) {
  let cafe: TenantDetail = { ...CAFE, plan }
  const sent: UpdateTenantPlanInput[] = []
  const opened = await open('/platform/cafes/cafe-1', {
    'GET /platform/tenants/{id}': () => cafe,
    ...(options.confirm && { 'POST /me/confirm': options.confirm }),
    [PREVIEW]: options.preview ?? (() => ({ branches: [], staff: [] })),
    [PUT]: ({ body }) => {
      options.refuse?.()
      const input = body as UpdateTenantPlanInput
      sent.push(input)
      if (input.version !== cafe.plan.version) throw failures.conflict('VERSION_CONFLICT', 'Someone else changed this cafe\'s plan.')
      cafe = { ...cafe, plan: { ...BUSINESS, plan: input.plan, applies: input.plan, paidUntil: input.paidUntil, extraBranches: input.extraBranches, version: input.version + 1 } }
      if (options.answers === false) throw failures.server()
      return cafe
    },
  }, options.width)
  return { ...opened, sent, change: (next: Partial<TenantPlan>) => (cafe = { ...cafe, plan: { ...cafe.plan, ...next, version: cafe.plan.version + 1 } }) }
}

const names = (...list: string[]) => list.map(name => ({ id: name, name }))
const card = (page: Page) => page.getByTestId('plan-card')
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Change plan' })
const save = (page: Page) => dialog(page).getByRole('button', { name: 'Save plan' })
async function openForm(page: Page) {
  await card(page).getByRole('button', { name: 'Change plan' }).click()
  await dialog(page).waitFor()
}

describe('the Plan card and its form', () => {
  it('shows Free with this month\'s orders, and gives a paid plan with the suggested date', async () => {
    const { page, sent } = await openCafe(FREE_PLAN)
    await card(page).getByText('212 of 300').waitFor()
    await card(page).getByText('No end').waitFor()

    await openForm(page)
    expect(await save(page).isDisabled()).toBe(true)
    await dialog(page).getByRole('radio', { name: /Business/ }).click()
    await dialog(page).getByRole('button', { name: 'Paid until: Sat 30 Jan 2027' }).waitFor()
    await dialog(page).getByRole('button', { name: 'Increase quantity of extra branches' }).click()
    await dialog(page).getByText('This plan comes to $6.98 a month.').waitFor()
    await dialog(page).getByLabel('Note').fill('$6.98 by KHQR')
    await save(page).click()
    await toast(page, 'Brown Bean is on Business until 30 Jan 2027 with 1 extra branch').waitFor()
    await dialog(page).waitFor({ state: 'detached' })
    await card(page).getByText('Sat 30 Jan 2027').waitFor()
    expect(sent).toEqual([{ version: 1, plan: 'business', paidUntil: '2027-01-30', extraBranches: 1, note: '$6.98 by KHQR' }])
  })

  it('says when the paid days are over, and renews by one month', async () => {
    const { page, sent } = await openCafe({ ...BUSINESS, paidUntil: '2026-12-28', extraBranches: 0, state: 'extra_days', extraDaysUntil: '2027-01-04', renewUntil: '2027-01-28' })
    await card(page).getByText('In the 7 extra days').waitFor()
    await card(page).getByText('Business still applies until 4 Jan 2027.').waitFor()
    await openForm(page)
    await dialog(page).getByRole('button', { name: 'One more month: Thu 28 Jan 2027' }).click()
    await save(page).click()
    await dialog(page).waitFor({ state: 'detached' })
    expect(sent).toEqual([{ version: 4, plan: 'business', paidUntil: '2027-01-28', extraBranches: 0, note: null }])
  })

  it('says an ended plan is over, and what stops', async () => {
    const { page } = await openCafe({ ...BUSINESS, paidUntil: '2026-11-30', state: 'ended', applies: 'free', extraDaysUntil: '2026-12-07', renewUntil: '2027-01-30' })
    await card(page).getByText('Ended', { exact: true }).waitFor()
    await card(page).getByText('paid features have stopped').waitFor()
    await card(page).getByText('212 of 300').waitFor()
  })

  it.each([1440, 390])('shows what a smaller plan locks, with the names, before saving it, at %ipx', async (width) => {
    const asked: string[] = []
    const { page, sent } = await openCafe(BUSINESS, {
      width,
      preview: ({ url: request }) => {
        asked.push(request.search)
        return request.searchParams.get('plan') === 'free' ? { branches: names('Airport'), staff: names('Dara', 'Sok', 'Bopha', 'Vanna') } : { branches: [], staff: [] }
      },
    })
    await openForm(page)
    expect(await dialog(page).getByTestId('plan-over').count()).toBe(0)
    await dialog(page).getByRole('radio', { name: /Free/ }).click()
    await dialog(page).getByTestId('plan-over').getByText('2 branches (1 allowed), 6 staff (2 allowed).').waitFor()
    await dialog(page).getByTestId('plan-over').getByText('This plan locks 1 branch, 4 staff').waitFor()
    await dialog(page).getByTestId('plan-over').getByText('Branches: Airport. Staff: Dara, Sok, Bopha, Vanna. They stay locked until the plan has room again.').waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
    expect(asked.at(-1)).toBe('?plan=free&extraBranches=0')
    await save(page).click()
    await toast(page, 'Brown Bean is on Free').waitFor()
    expect(sent).toEqual([{ version: 4, plan: 'free', paidUntil: null, extraBranches: 0, note: null }])
  })

  it('a preview that fails holds back a smaller plan until Try again worked, never a bigger one', async () => {
    allowBrowserProblems(/plan\/preview/)
    let down = true
    const { page, sent } = await openCafe(BUSINESS, {
      preview: () => {
        if (down) throw failures.server()
        return { branches: names('Airport'), staff: [] }
      },
    })
    await openForm(page)
    const warning = dialog(page).getByTestId('plan-over')
    await dialog(page).getByRole('button', { name: 'Increase quantity of extra branches' }).click()
    await warning.getByText('Could not check which branches and staff this locks.', { exact: true }).waitFor()
    await expect.poll(() => save(page).isEnabled()).toBe(true)

    await dialog(page).getByRole('radio', { name: /Free/ }).click()
    await warning.getByText('Try again before you save this smaller plan.').waitFor()
    expect(await save(page).isDisabled()).toBe(true)
    down = false
    await warning.getByRole('button', { name: 'Try again' }).click()
    await warning.getByText('Branches: Airport.').waitFor()
    await save(page).click()
    await toast(page, 'Brown Bean is on Free').waitFor()
    expect(sent.map(input => input.plan)).toEqual(['free'])
  })

  it('asks for the password again, then saves what was chosen', async () => {
    let confirmed = false
    const { page, sent } = await openCafe(FREE_PLAN, {
      refuse: () => {
        if (!confirmed) throw new MockFailure(403, 'CONFIRMATION_REQUIRED', 'Confirm it\'s you: enter your password to make this change.')
      },
      confirm: ({ body }) => {
        expect(body).toEqual({ password: 'ops password' })
        confirmed = true
        return { confirmedUntil: new Date(Date.now() + 15 * 60_000).toISOString() }
      },
    })
    await openForm(page)
    await dialog(page).getByRole('radio', { name: /Regular/ }).click()
    await save(page).click()
    const confirm = page.getByRole('dialog', { name: 'Confirm it\'s you' })
    await confirm.getByLabel('Your password').fill('ops password')
    await confirm.getByRole('button', { name: 'Confirm' }).click()
    await toast(page, 'Brown Bean is on Regular until 30 Jan 2027').waitFor()
    expect(sent.map(input => input.plan)).toEqual(['regular'])
  })

  it('refused because someone else changed it: says so, keeps the choice, and the next try is accepted', async () => {
    const { page, sent, change } = await openCafe(BUSINESS)
    await openForm(page)
    await dialog(page).getByRole('radio', { name: /Regular/ }).click()
    change({ extraBranches: 5 })
    await save(page).click()
    await page.getByText(/Something else changed meanwhile, and Brown Bean isn't on Regular until 31 Dec 2027 now/).first().waitFor()
    await dialog(page).getByText('Brown Bean is on Business until 31 Dec 2027 with 5 extra branches.').waitFor()
    await save(page).click()
    await toast(page, 'Brown Bean is on Regular until 31 Dec 2027').waitFor()
    expect(sent.map(input => input.version)).toEqual([4, 5])
  })

  it('the answer was lost but the plan is saved: says it worked, sent once', async () => {
    allowBrowserProblems(/PUT \/api\/platform\//)
    const { page, sent } = await openCafe(BUSINESS, { answers: false })
    await openForm(page)
    await dialog(page).getByRole('radio', { name: /Regular/ }).click()
    await save(page).click()
    await toast(page, 'Brown Bean is on Regular until 31 Dec 2027').waitFor()
    expect(sent).toHaveLength(1)
  })

  it.each([1440, 320])('fits and meets the accessibility rules at %ipx, light and dark', async (width) => {
    const { page } = await openCafe(BUSINESS, { width })
    await card(page).waitFor()
    const wide = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
    expect(await wide()).toBe(0)
    await openForm(page)
    await dialog(page).getByRole('radio', { name: /Free/ }).click()
    await dialog(page).getByRole('radio', { name: /Business/ }).click()
    expect(await wide()).toBe(0)
    await page.addScriptTag({ content: readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8') })
    for (const mode of ['light', 'dark']) {
      await page.evaluate(name => document.documentElement.classList.toggle('dark', name === 'dark'), mode)
      await page.waitForTimeout(500)
      const findings = await page.evaluate(async () => {
        const { axe } = globalThis as unknown as { axe: { run: (scope: Document, options: unknown) => Promise<{ violations: { id: string, nodes: { target: string[] }[] }[] }> } }
        const result = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
        return result.violations.map(({ id, nodes }) => `${id}: ${nodes.map(node => node.target.join(' ')).join(', ')}`)
      })
      expect(findings, mode).toEqual([])
    }
  })
})

describe('plans in the cafes list', () => {
  it.each([1440, 390])('shows each plan and filters by it, kept in the address, at %ipx', async (width) => {
    const ended = { ...CAFE, id: 'cafe-2', name: 'Old Mill', slug: 'old-mill', plan: { ...BUSINESS, state: 'ended', applies: 'free' } as TenantPlan, usage: { ...CAFE.usage, paidOrdersThisMonth: 340 } }
    const asked: (string | null)[] = []
    const { page } = await open('/platform/cafes', {
      'GET /platform/tenants': ({ url: request }) => {
        const plan = request.searchParams.get('plan')
        asked.push(plan)
        const items = plan === 'ending' ? [] : plan === 'ended' ? [ended] : [CAFE, ended]
        return { items, page: 1, pageSize: 20, total: items.length, totalPages: 1 }
      },
    }, width)
    await page.getByText('Ended 7 Jan 2028').waitFor()
    await page.getByText('340 paid orders this month').waitFor()
    const filter = page.getByRole('combobox', { name: 'Plan' })
    await filter.click()
    await page.getByRole('option', { name: 'Ended' }).click()
    await page.getByText('Brown Bean').waitFor({ state: 'detached' })
    expect(new URL(page.url()).searchParams.get('plan')).toBe('ended')
    await filter.click()
    expect(await page.getByRole('option').allInnerTexts()).toEqual(['Any plan', 'Ending soon', 'Ended', 'Over 300 orders'])
    await page.getByRole('option', { name: 'Ending soon' }).click()
    await page.getByText('No cafes match your filters').waitFor()
    expect(asked).toEqual([null, 'ended', 'ending'])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0)
  })
})
