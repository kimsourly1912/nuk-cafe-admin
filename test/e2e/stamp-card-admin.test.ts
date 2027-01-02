import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import type { StampCardSettings } from '#shared/contracts/stamps'
import { allowBrowserProblems } from './support/browser-problems'
import type { MockHandler } from './support/mock-api'
import { ADMIN, failures, menuCategoryOf, MENU_COFFEE, MENU_TEA, mockApi, setupE2e } from './support/mock-api'

await setupE2e()

// The owner's Stamp card page (D346), with the API mocked: the draft, its preview, saving, someone
// else's save and a plan without it. What the server accepts is tested in server/features/stamps.

const ICED = menuCategoryOf('cat-4', 'Iced coffee', { parentId: MENU_COFFEE.id })
const CARD: StampCardSettings = { version: 3, enabled: false, goal: 10, categoryIds: [], maxValueMinor: 350, totals: { customers: 1204, freeDrinksWaiting: 31, freeDrinksUsed: 87 } }

async function open(width: number, handlers: Record<string, MockHandler> = {}) {
  const page = await createPage()
  await page.setViewportSize({ width, height: width < 640 ? 844 : 900 })
  page.setDefaultTimeout(10_000)
  const api = await mockApi(page, {
    'GET /admin/stamps': () => CARD,
    'GET /admin/menu/categories': () => [MENU_TEA, MENU_COFFEE, ICED],
    ...handlers,
  })
  await page.goto(url('/c/nuk/admin/stamp-card'), { waitUntil: 'hydration' })
  await page.getByText('Customers with a card').waitFor()
  return { page, api }
}
const save = (page: Page) => page.getByRole('button', { name: 'Save', exact: true }).filter({ visible: true })
const preview = (page: Page) => page.getByRole('group', { name: 'Preview' })
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)

describe('the owner\'s stamp card', () => {
  it.each([390, 768, 1440])('at %ipx: needs a category, previews the number, saves the whole card', async (width) => {
    const sent: unknown[] = []
    const { page } = await open(width, {
      'PUT /admin/stamps': ({ body }) => {
        sent.push(body)
        const { version, ...rest } = body as StampCardSettings
        return { ...CARD, ...rest, version: version + 1 }
      },
    })
    for (const value of ['1,204', '31', '87']) await page.getByText(value, { exact: true }).waitFor()
    await page.getByRole('switch', { name: 'Stamp card' }).click()
    await save(page).click()
    await page.getByText('Choose at least one category').waitFor()
    expect(sent).toEqual([])

    await page.getByRole('checkbox', { name: 'Coffee', exact: true }).click()
    // A main category covers its own: no second tick.
    const iced = page.getByRole('checkbox', { name: 'Iced coffee' })
    expect(await iced.isChecked()).toBe(true)
    expect(await iced.isDisabled()).toBe(true)
    await page.getByRole('radio', { name: '8' }).click()
    await preview(page).getByText('6 of 8 stamps').waitFor({ state: 'attached' })
    await preview(page).getByText('2 more for a free drink').waitFor()
    expect(await fits(page)).toBe(true)
    await save(page).click()
    await expect.poll(() => sent).toEqual([{ version: 3, enabled: true, goal: 8, categoryIds: [MENU_COFFEE.id], maxValueMinor: 350 }])
    await page.getByText('Stamp card is on').waitFor()
    expect(await page.getByRole('switch', { name: 'Stamp card' }).isChecked()).toBe(true)
    await page.close()
  })

  it('someone else saved first: Reload takes theirs and keeps this person\'s change', async () => {
    allowBrowserProblems(/stamps/)
    const theirs = { ...CARD, version: 4, goal: 12 as const, categoryIds: [MENU_TEA.id] }
    const sent: { version: number, goal: number }[] = []
    let saved: StampCardSettings = CARD
    const { page } = await open(1440, {
      'GET /admin/stamps': () => saved,
      'PUT /admin/stamps': ({ body }) => {
        sent.push(body as typeof sent[number])
        if (sent.length > 1) return { ...theirs, ...(body as object), version: 5 }
        saved = theirs
        throw failures.conflict()
      },
    })
    await page.getByRole('spinbutton').fill('4')
    await page.keyboard.press('Tab')
    await save(page).click()
    await page.getByText('Someone else changed the stamp card').waitFor()
    await page.getByRole('button', { name: 'Reload' }).click()
    await expect.poll(() => page.getByRole('radio', { name: '12' }).isChecked()).toBe(true)
    await save(page).click()
    await expect.poll(() => sent.at(-1)).toEqual({ version: 4, enabled: false, goal: 12, categoryIds: [MENU_TEA.id], maxValueMinor: 400 })
    await page.close()
  })

  it.each([390, 768, 1440])('at %ipx without it in the plan: read only, and Save opens the plan window', async (width) => {
    const { page, api } = await open(width, { 'GET /admin/me': () => ({ ...ADMIN, plan: { applies: 'free', state: 'active', features: [] } }) })
    expect(await page.getByRole('switch', { name: 'Stamp card' }).isDisabled()).toBe(true)
    expect(await page.getByRole('checkbox', { name: 'Coffee', exact: true }).isDisabled()).toBe(true)
    await page.getByRole('button', { name: 'Save, not in your plan' }).filter({ visible: true }).click()
    await page.getByRole('dialog').filter({ has: page.getByTestId('plan-window') }).getByText(/in Regular and Business\./).first().waitFor()
    expect(api.calls.filter(call => call.startsWith('PUT'))).toEqual([])
    expect(await fits(page)).toBe(true)
    await page.close()
  })

  it('a manager without menu rights is sent away', async () => {
    const page = await createPage()
    const api = await mockApi(page, { 'GET /admin/me': () => ({ ...ADMIN, permissions: ['report:read'] }) })
    await page.goto(url('/c/nuk/admin/stamp-card'), { waitUntil: 'hydration' })
    await expect.poll(() => page.getByText('Customers with a card').count()).toBe(0)
    expect(api.calls.filter(call => call.includes('/stamps'))).toEqual([])
    await page.close()
  })
})
