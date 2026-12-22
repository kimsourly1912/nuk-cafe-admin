import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import { builtChunk, builtFile } from './support/built-files'
import { ADMIN, deferred, failures, menuItemSummaryOf, mockApi, paginatedHandler, setupE2e } from './support/mock-api'

await setupE2e()

// A workspace page's code and its layout's start to load while the sign-in check waits for the
// session (D310), and nothing else about that check changes. The session's answer is held, so
// whatever is asked for before `release` or `fail` was asked for without it.

/** The scripts the page has asked for, by path. */
function scriptsOf(page: Page) {
  const scripts = new Set<string>()
  page.on('request', (request) => {
    if (request.resourceType() === 'script') scripts.add(new URL(request.url()).pathname)
  })
  return scripts
}

describe('loading a page\'s code during the sign-in check (D310)', () => {
  it.each([
    { workspace: 'admin', path: '/c/nuk/admin/products', page: 'pages/c/[slug]/admin/products/index.vue', layout: 'layouts/default.vue', session: 'GET /admin/me', signIn: '/c/nuk/admin/login' },
    { workspace: 'counter', path: '/c/nuk/counter/branch-1', page: 'pages/c/[slug]/counter/[branchId]/index.vue', layout: 'layouts/counter.vue', session: 'GET /counter/me', signIn: '/c/nuk/counter/sign-in' },
    { workspace: 'platform', path: '/platform/cafes', page: 'pages/platform/cafes/index.vue', layout: 'layouts/platform.vue', session: 'GET /platform/me', signIn: '/platform/sign-in' },
  ])('$workspace: the page and its layout start before the answer, nothing shows, and a refusal still goes to sign-in', async (workspace) => {
    const page = await createPage()
    const session = deferred()
    const api = await mockApi(page, { [workspace.session]: session.handler })
    const scripts = scriptsOf(page)
    await page.goto(url(workspace.path), { waitUntil: 'commit' })
    await session.started()

    await expect.poll(() => [...scripts]).toEqual(expect.arrayContaining([builtFile(workspace.page), builtFile(workspace.layout)]))
    await page.waitForLoadState('load')
    await page.waitForTimeout(300)
    expect(session.calls).toBe(1)
    expect((await page.locator('body').innerText()).trim()).toBe('')
    expect(new URL(page.url()).pathname).toBe(workspace.path)
    const before = api.calls.filter(call => call.startsWith('GET /admin/menu') || call.startsWith('GET /platform/cafes') || call.includes('/orders'))
    expect(before, 'the page asked for its data before the check ended').toEqual([])

    session.fail(failures.unauthorized())
    await page.waitForURL(address => address.pathname === workspace.signIn)
    await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
  })

  it('opens the page once the session answers', async () => {
    const page = await createPage()
    const session = deferred()
    await mockApi(page, { 'GET /admin/me': session.handler, 'GET /admin/menu/items': paginatedHandler([menuItemSummaryOf('item-1', 'Latte')]) })
    await page.goto(url('/c/nuk/admin/products'), { waitUntil: 'commit' })
    await session.started()
    session.release(ADMIN)
    await page.getByRole('article', { name: 'Latte', exact: true }).waitFor()
    expect(await page.title()).toMatch(/^Menu items · .+ Admin$/)
  })

  it('starts both when someone moves into the workspace from inside the app', async () => {
    const page = await createPage()
    const session = deferred()
    await mockApi(page, {
      'GET /counter/me': () => { throw failures.unauthorized() },
      'GET /admin/me': session.handler,
      'GET /admin/menu/items': paginatedHandler([menuItemSummaryOf('item-1', 'Latte')]),
    })
    const scripts = scriptsOf(page)
    await page.goto(url('/c/nuk/counter/sign-in'), { waitUntil: 'hydration' })
    const files = [builtFile('pages/c/[slug]/admin/products/index.vue'), builtFile('layouts/default.vue')]
    expect(files.filter(file => scripts.has(file))).toEqual([])

    await page.evaluate(() => {
      void (window as unknown as { useNuxtApp: () => { $router: { push: (to: string) => Promise<unknown> } } }).useNuxtApp().$router.push('/c/nuk/admin/products')
    })
    await session.started()
    await expect.poll(() => [...scripts]).toEqual(expect.arrayContaining(files))
    expect(new URL(page.url()).pathname).toBe('/c/nuk/counter/sign-in')
    session.release(ADMIN)
    await page.getByRole('article', { name: 'Latte', exact: true }).waitFor()
  })

  it('leaves a public page alone: sign-in may send someone signed in elsewhere', async () => {
    const page = await createPage()
    const session = deferred()
    await mockApi(page, { 'GET /admin/me': session.handler })
    const scripts = scriptsOf(page)
    await page.goto(url('/c/nuk/admin/login'), { waitUntil: 'commit' })
    await session.started()
    await page.waitForLoadState('load')
    await page.waitForTimeout(300)
    expect([...scripts]).not.toContain(builtFile('layouts/auth.vue'))
    session.fail(failures.unauthorized())
    await page.getByRole('button', { name: 'Sign in', exact: true }).waitFor()
    expect([...scripts]).toContain(builtFile('layouts/auth.vue'))
  })
})

describe('files fetched ahead (D314)', () => {
  it('fetches the item editor only once the list and its photos on screen are there', async () => {
    const page = await createPage()
    const photo = '/media/t/tenant-1/menu/latte.webp'
    const list = deferred()
    let asked = 0
    let answer = () => {}
    const held = new Promise<void>(resolve => answer = resolve)
    await mockApi(page, { 'GET /admin/me': () => ADMIN, 'GET /admin/menu/items': list.handler })
    await page.route('**/media/**', async (route) => {
      asked++
      await held
      await route.fulfill({ contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="360"/>' })
    })
    const scripts = scriptsOf(page)
    const editor = builtChunk('ProductFormSlideover')
    await page.goto(url('/c/nuk/admin/products'), { waitUntil: 'load' })
    await list.started()
    await page.waitForTimeout(1500)
    expect([...scripts], 'before the list').not.toContain(editor)

    list.release({ items: [menuItemSummaryOf('item-1', 'Latte', { imageUrl: photo })], page: 1, pageSize: 20, total: 1, totalPages: 1 })
    await expect.poll(() => asked).toBeGreaterThan(0)
    await page.waitForTimeout(1500)
    expect([...scripts], 'before the photo').not.toContain(editor)

    answer()
    await expect.poll(() => [...scripts]).toContain(editor)
  })
})
