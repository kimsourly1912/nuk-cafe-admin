import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import { allowBrowserProblems } from './support/browser-problems'
import { builtFile } from './support/built-files'
import { failures, mockApi, RIVERSIDE, setupE2e } from './support/mock-api'

await setupE2e()

// Studio and its furniture looks where the environment switches them off (D324, production): no link
// leads there, their pages are not found and load none of Studio's code. The e2e server has Studio
// on, so "off" changes the one public setting in the page it sends. The server's own 404s are in
// `server/tests/switched-off.test.ts`; Studio on is `shop-designer.test.ts`.

const BRANCH = `/c/nuk/admin/branches/${RIVERSIDE.id}`
const STUDIO_ADDRESSES = ['/c/nuk/admin/studio', `/c/nuk/admin/studio/${RIVERSIDE.id}`, '/c/nuk/admin/branches/looks']
const STUDIO_FILES = ['studio/index.vue', 'studio/[id].vue', 'branches/looks.vue'].map(file => `pages/c/[slug]/admin/${file}`)
const STUDIO_API = /\/(layout|furniture-looks|item-looks|layout-groups)(\/|$)/

async function open(path: string, options: { studio: boolean, assistant?: boolean }) {
  const page = await createPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const loaded: string[] = []
  page.on('request', (request) => {
    if (request.resourceType() === 'script') loaded.push(new URL(request.url()).pathname)
  })
  const api = await mockApi(page, {
    'GET /admin/branches/options': () => [RIVERSIDE],
    'GET /admin/branches/{id}/tables': () => [],
    'GET /admin/assistant': () => {
      if (options.assistant) return { dailyLimit: 100, usedToday: 0 }
      throw failures.notFound('This page was not found.')
    },
  })
  if (!options.studio) {
    await page.route(address => address.pathname.startsWith('/c/nuk/admin'), async (route) => {
      const response = await route.fetch()
      await route.fulfill({ response, body: (await response.text()).replace('</body>', '<script>window.__NUXT__.config.public.studio=false</script></body>') })
    })
  }
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, api, loaded }
}

const sidebar = (page: Page) => page.getByRole('navigation').first()

const palette = (page: Page) => page.getByRole('dialog', { name: 'Search' })
const pages = (page: Page) => palette(page).getByRole('group', { name: 'Go to' })

async function search(page: Page, text: string) {
  await page.keyboard.press('ControlOrMeta+k')
  await palette(page).getByRole('textbox').fill(text)
}

describe('Studio switched off', () => {
  it('has no sidebar item and no search result, and the rest of the sidebar stays', async () => {
    const { page } = await open('/c/nuk/admin', { studio: false })
    await sidebar(page).getByRole('link', { name: 'Branches' }).waitFor()
    expect(await sidebar(page).getByRole('link', { name: 'Studio', exact: true }).count()).toBe(0)
    // "st" finds Staff among the pages, and would find Studio.
    await search(page, 'st')
    await pages(page).getByRole('option', { name: 'Staff' }).waitFor()
    expect(await pages(page).getByRole('option', { name: 'Studio', exact: true }).count()).toBe(0)
  })

  it('leaves Dining tables without Open Studio and Looks, and its form without the designer', async () => {
    const { page } = await open(`${BRANCH}?tab=tables`, { studio: false })
    await page.getByRole('button', { name: 'New table' }).first().click()
    await page.getByRole('dialog').getByText('How many people sit here.', { exact: true }).waitFor()
    expect(await page.getByRole('link', { name: 'Open Studio' }).count()).toBe(0)
    expect(await page.getByRole('link', { name: 'Looks' }).count()).toBe(0)
  })

  it.each(STUDIO_ADDRESSES)('%s is not found, and loads nothing of Studio', async (path) => {
    // Opening an error page by its address: Nuxt logs the error it raises while starting (NUXT_E1005).
    allowBrowserProblems(/\[NUXT_E1005\]/)
    const { page, api, loaded } = await open(path, { studio: false })
    await page.getByRole('heading', { name: 'Page not found' }).waitFor()
    await page.waitForLoadState('networkidle')
    for (const file of STUDIO_FILES) expect(loaded, file).not.toContain(builtFile(file))
    expect(api.calls.filter(call => STUDIO_API.test(call))).toEqual([])
  })

  it.each(['design', '3d'])('an old %s link opens the branch\'s tables', async (view) => {
    const { page, api } = await open(`${BRANCH}?tab=tables&view=${view}`, { studio: false })
    await page.getByRole('button', { name: 'New table' }).first().waitFor()
    expect(new URL(page.url()).pathname).toBe(BRANCH)
    expect(api.calls.filter(call => STUDIO_API.test(call))).toEqual([])
  })
})

describe('Studio switched on', () => {
  it('is in the sidebar, the search and Dining tables, and its pages open', async () => {
    const { page, loaded } = await open(`${BRANCH}?tab=tables`, { studio: true })
    await sidebar(page).getByRole('link', { name: 'Studio', exact: true }).waitFor()
    await page.getByRole('link', { name: 'Open Studio' }).waitFor()
    await search(page, 'st')
    await pages(page).getByRole('option', { name: 'Studio', exact: true }).waitFor()
    await page.keyboard.press('Escape')
    await page.getByRole('link', { name: 'Looks' }).click()
    await page.getByRole('heading', { name: 'Table looks' }).waitFor()
    expect(loaded).toContain(builtFile(STUDIO_FILES[2]!))
  })
})

describe('the keyboard shortcut list', () => {
  it.each([[true, 1], [false, 0]])('names the assistant only where it is on (%s)', async (assistant, count) => {
    const { page } = await open('/c/nuk/admin', { studio: true, assistant })
    await sidebar(page).getByRole('link', { name: 'Studio', exact: true }).waitFor()
    if (assistant) await page.getByRole('button', { name: /^Assistant/ }).waitFor()
    await page.keyboard.press('?')
    const list = page.getByRole('dialog', { name: 'Keyboard shortcuts' })
    await list.getByText('Collapse or expand the sidebar').waitFor()
    expect(await list.getByText('Open or close the assistant').count()).toBe(count)
  })
})
