import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import { allowBrowserProblems, OFFLINE_MANIFEST_FETCH } from './support/browser-problems'
import { ADMIN, beforeUnloadPrevented, categoryItem, menuCategoryOf, deferred, failures, gotoHydrated, MockFailure, mockApi, openTabs, setupE2e, MENU_TEA, toast } from './support/mock-api'

// The session-transition contract (plugins/session-boundary.client.ts, useAuth generation,
// createApiFetch). Cases: docs/reference/app-behavior.md → "Session loss".
await setupE2e()

const ALICE = { ...ADMIN, userId: 'user-alice', email: 'alice@nukcafe.test', name: 'alice' }
const BOB = { ...ADMIN, userId: 'user-bob', email: 'bob@nukcafe.test', name: 'bob' }
const ALICE_ONLY = menuCategoryOf('cat-11', 'Alice-only draft')
const BOB_ONLY = menuCategoryOf('cat-12', 'Bob-only menu')
/** The Categories tree loads the whole list. */
const LIST = 'GET /admin/menu/categories'
const listOf = (...rows: object[]) => rows

const form = (page: Page) => page.getByRole('dialog', { name: /New category|Edit category/ })
const discardDialog = (page: Page) => page.getByText('Discard unsaved changes?')
const path = (page: Page) => new URL(page.url()).pathname

async function openNewForm(page: Page, name: string) {
  await page.getByRole('button', { name: 'New category' }).first().click()
  await form(page).locator('input').first().fill(name)
}

async function logout(page: Page, username: string) {
  await page.getByRole('button', { name: username, exact: true }).click()
  await page.getByRole('menuitem', { name: 'Log out' }).click()
}

async function login(page: Page, username: string) {
  await page.getByLabel('Email').fill(`${username}@nukcafe.test`)
  await page.getByLabel('Password', { exact: true }).fill('secret')
  await page.getByRole('button', { name: 'Sign in' }).click()
}

describe('session expiry', () => {
  it('expiring during a save goes to login: no discard dialog, no form left over, no error toast', async () => {
    const page = await createPage()
    await mockApi(page, {
      'POST /admin/menu/categories': () => {
        throw failures.unauthorized()
      },
    })
    await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    await categoryItem(page, 'Tea').waitFor()
    await openNewForm(page, 'Latte')
    await form(page).getByRole('button', { name: 'Create' }).click()

    await expect.poll(() => path(page)).toBe('/c/nuk/admin/login')
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/c/nuk/admin/categories')
    await page.waitForTimeout(300)
    expect(await discardDialog(page).count()).toBe(0)
    expect(await form(page).count()).toBe(0)
    expect(await toast(page, /Could not create/).count()).toBe(0)
    expect(await beforeUnloadPrevented(page)).toBe(false)
  })

  // D299: the sign-in page says why the person is there again; a later plain sign-out says nothing.
  it('a workspace sign-in ending mid-use (SESSION_EXPIRED) says so on login, once', async () => {
    const ended = 'Your sign-in has ended. For security, sign in again to continue.'
    const page = await createPage()
    const api = await mockApi(page, {
      'POST /admin/menu/categories': () => {
        throw new MockFailure(401, 'SESSION_EXPIRED', ended)
      },
    })
    await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    await categoryItem(page, 'Tea').waitFor()
    api.set({ 'GET /admin/me': () => {
      throw failures.unauthorized()
    } })
    await openNewForm(page, 'Latte')
    await form(page).getByRole('button', { name: 'Create' }).click()
    await expect.poll(() => path(page)).toBe('/c/nuk/admin/login')
    await page.getByRole('status').filter({ hasText: ended }).waitFor()

    api.set({
      'POST /auth/sign-in/email': () => ({ redirect: false, token: 't', user: { id: ALICE.userId, email: ALICE.email } }),
      'GET /admin/me': () => ALICE,
    })
    await login(page, 'alice')
    await expect.poll(() => path(page)).toBe('/c/nuk/admin/categories')
    await categoryItem(page, 'Tea').waitFor()
    await logout(page, 'alice')
    await expect.poll(() => path(page)).toBe('/c/nuk/admin/login')
    await page.getByLabel('Email').waitFor()
    expect(await page.getByText('Your sign-in has ended').count()).toBe(0)
  })

  it('a 401 ends the session once: no refresh, no retry loop', async () => {
    const page = await createPage()
    const api = await mockApi(page, {
      [LIST]: () => {
        throw failures.unauthorized()
      },
    })
    await page.goto(url('/c/nuk/admin/categories'))
    await expect.poll(() => path(page)).toBe('/c/nuk/admin/login')
    await page.waitForTimeout(500)
    expect(api.calls.filter(c => c === LIST)).toHaveLength(1)
  })

  it('admin access removed mid-session (403 NOT_ADMIN) also goes to login', async () => {
    const page = await createPage()
    const api = await mockApi(page)
    await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    await categoryItem(page, 'Tea').waitFor()
    api.set({
      'POST /admin/menu/categories': () => {
        throw failures.notAdmin()
      },
    })
    await openNewForm(page, 'Latte')
    await form(page).getByRole('button', { name: 'Create' }).click()
    await expect.poll(() => path(page)).toBe('/c/nuk/admin/login')
  })
})

describe('logout in another tab', () => {
  it('sends a tab with unsaved input to login without trapping it behind a dialog', async () => {
    const [tab1, tab2] = await openTabs(2)
    await mockApi(tab1!)
    await mockApi(tab2!)
    await gotoHydrated(tab1!, '/c/nuk/admin/categories')
    await gotoHydrated(tab2!, '/c/nuk/admin/categories')
    await openNewForm(tab2!, 'Unsaved latte')

    await logout(tab1!, 'alice')

    await expect.poll(() => path(tab2!)).toBe('/c/nuk/admin/login')
    await tab2!.waitForTimeout(300)
    expect(await discardDialog(tab2!).count()).toBe(0)
    expect(await form(tab2!).count()).toBe(0)
    expect(await beforeUnloadPrevented(tab2!)).toBe(false)
  })
})

describe('switching users in the same browser', () => {
  it('keeps the workspace available for another sign-out attempt until confirmed', async () => {
    allowBrowserProblems(/POST \/api\/auth\/sign-out → 503/)
    const page = await createPage()
    const api = await mockApi(page, {
      'POST /auth/sign-out': () => {
        throw new MockFailure(503, 'UNAVAILABLE', 'Try again')
      },
      'GET /auth/get-session': () => ({ user: ALICE }),
    })
    await gotoHydrated(page, '/c/nuk/admin/categories')
    await logout(page, 'alice')
    await toast(page, 'Sign-out not confirmed').waitFor()
    expect(path(page)).toBe('/c/nuk/admin/categories')
    api.set({ 'POST /auth/sign-out': () => ({ success: true }) })
    await logout(page, 'alice')
    await expect.poll(() => path(page)).toBe('/c/nuk/admin/login')
  })

  it('logging out goes straight to login: the dashboard isn\'t opened and nothing is read after the sign-out', async () => {
    const page = await createPage()
    const api = await mockApi(page, {})
    await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    await categoryItem(page, 'Tea').waitFor()
    const visited: string[] = []
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) visited.push(new URL(frame.url()).pathname)
    })
    const before = api.calls.length
    // Every render until login: the categories page must never show without its list (it showed its
    // empty state for a moment when the sign-out cleared the data before moving to login).
    await page.evaluate(() => {
      const seen: string[] = []
      ;(window as unknown as { emptiedBeforeLogin: string[] }).emptiedBeforeLogin = seen
      new MutationObserver(() => {
        if (location.pathname.endsWith('/admin/categories') && !document.body.innerText.includes('Tea')) seen.push(document.body.innerText.slice(0, 200))
      }).observe(document.body, { childList: true, subtree: true, characterData: true })
    })

    await logout(page, 'alice')
    await expect.poll(() => page.url()).toBe(url('/c/nuk/admin/login'))
    await page.waitForTimeout(500)
    expect(await page.evaluate(() => (window as unknown as { emptiedBeforeLogin: string[] }).emptiedBeforeLogin)).toEqual([])
    expect(visited).not.toContain('/c/nuk/admin')
    // The login page reads only the cafe's public name and logo; no admin data after the sign-out.
    expect(api.calls.slice(before).filter(call => call.includes('/admin/'))).toEqual([])
    expect(api.calls.slice(before)[0]).toBe('POST /auth/sign-out')
  })

  it('nothing from the previous user reaches the next one: data, late responses, toasts', async () => {
    const page = await createPage()
    const aliceSave = deferred()
    const api = await mockApi(page, {
      'GET /admin/me': () => ALICE,
      [LIST]: () => listOf(MENU_TEA, ALICE_ONLY),
      'PATCH /admin/menu/categories/{id}': aliceSave.handler,
      'POST /admin/menu/categories/{id}/archive': () => {
        throw failures.conflict('VERSION_CONFLICT', 'Alice cannot archive this')
      },
    })
    await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    await categoryItem(page, 'Alice-only draft').waitFor()

    // Alice leaves a batch result with "Retry failed" (it stays 10 s) and a save in flight.
    await page.getByRole('button', { name: 'Select', exact: true }).click()
    await page.getByRole('checkbox', { name: 'Select Alice-only draft' }).click()
    await page.getByRole('toolbar', { name: 'Bulk actions' }).getByRole('button', { name: 'Archive selected' }).click()
    await page.getByRole('button', { name: 'Archive' }).last().click()
    await toast(page, '0 categories archived, 1 failed').waitFor()
    await page.getByRole('button', { name: 'Actions for Tea' }).click()
    await page.getByRole('menuitem', { name: 'Edit' }).click()
    await form(page).locator('input').first().fill('Tea by Alice')
    await form(page).getByRole('button', { name: 'Save' }).click()
    await aliceSave.started()
    // The button, not Escape: Escape would also dismiss the toast this test is about.
    await form(page).getByRole('button', { name: 'Close' }).first().click()
    await form(page).waitFor({ state: 'hidden' })

    expect(await toast(page, '0 categories archived, 1 failed').count()).toBe(1)
    await logout(page, 'alice')
    await expect.poll(() => path(page)).toBe('/c/nuk/admin/login')
    expect(await toast(page, '0 categories archived, 1 failed').count()).toBe(0)
    expect(await page.getByRole('button', { name: 'Retry failed' }).count()).toBe(0)

    // Bob signs in; the backend now answers as Bob.
    api.set({
      'POST /auth/sign-in/email': () => ({ token: 't' }),
      'GET /admin/me': () => BOB,
      [LIST]: () => listOf(BOB_ONLY),
    })
    await login(page, 'bob')
    await expect.poll(() => path(page)).toBe('/c/nuk/admin')
    await page.getByRole('link', { name: /Categories/ }).first().click()
    await categoryItem(page, 'Bob-only menu').waitFor()

    // Alice's save finally answers: it must not toast or refresh anything in Bob's session.
    const loadsBefore = api.calls.filter(c => c === LIST).length
    aliceSave.release({ ...MENU_TEA, name: 'Tea by Alice', version: 2 })
    await page.waitForTimeout(500)
    expect(await toast(page, /updated/).count()).toBe(0)
    expect(api.calls.filter(c => c === LIST).length).toBe(loadsBefore)
    expect(await page.getByText('Alice-only draft').count()).toBe(0)
  })

  it('a list kept after a failed refresh is never shown to the next person (D150)', async () => {
    allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/menu\/categories\?status=all → 500/, OFFLINE_MANIFEST_FETCH)
    const page = await createPage()
    let aliceSignedIn = true
    let failing = false
    const bobList = deferred()
    const api = await mockApi(page, {
      'GET /admin/me': () => (aliceSignedIn ? ALICE : BOB),
      [LIST]: (request) => {
        if (!aliceSignedIn) return bobList.handler(request)
        if (failing) throw failures.server()
        return listOf(MENU_TEA, ALICE_ONLY)
      },
      'POST /auth/sign-in/email': () => ({ token: 't' }),
    })
    await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    await categoryItem(page, 'Alice-only draft').waitFor()

    // The server fails from now on; the connection coming back refetches, and that refresh fails:
    // Alice's list is kept for her.
    failing = true
    const loads = api.calls.filter(c => c === LIST).length
    await page.context().setOffline(true)
    await page.context().setOffline(false)
    await expect.poll(() => api.calls.filter(c => c === LIST).length).toBeGreaterThan(loads)
    await page.waitForTimeout(300)

    await logout(page, 'alice')
    await expect.poll(() => path(page)).toBe('/c/nuk/admin/login')
    aliceSignedIn = false
    await login(page, 'bob')
    await expect.poll(() => path(page)).toBe('/c/nuk/admin')
    await page.getByRole('link', { name: /Categories/ }).first().click()
    // While Bob's own list is still loading, nothing of Alice's shows; nor once it fails.
    await bobList.started()
    await page.waitForTimeout(500)
    expect(await page.getByText('Alice-only draft').count()).toBe(0)
    bobList.fail(failures.server())
    await page.getByText('Something went wrong on the server').first().waitFor({ timeout: 10_000 })
    expect(await page.getByText('Alice-only draft').count()).toBe(0)
  })

  it('an open page whose refresh failed shows nothing of the previous person when another signs in elsewhere (D150)', async () => {
    allowBrowserProblems(/GET \/api\/c\/nuk\/admin\/menu\/categories\?status=all → 500/, OFFLINE_MANIFEST_FETCH)
    const [aliceTab, bobTab] = await openTabs(2)
    let who: 'alice' | 'bob' = 'alice'
    let failing = false
    const bobList = deferred()
    const api = await mockApi(aliceTab!, {
      'GET /admin/me': () => (who === 'alice' ? ALICE : BOB),
      [LIST]: (request) => {
        if (who === 'bob') return bobList.handler(request)
        if (failing) throw failures.server()
        return listOf(MENU_TEA, ALICE_ONLY)
      },
    })
    await mockApi(bobTab!, {
      'GET /admin/me': () => {
        if (who === 'alice') throw failures.unauthorized()
        return BOB
      },
      'POST /auth/sign-in/email': () => {
        who = 'bob'
        return { token: 't' }
      },
    })
    await gotoHydrated(aliceTab!, '/c/nuk/admin/categories')
    await categoryItem(aliceTab!, 'Alice-only draft').waitFor()
    await gotoHydrated(bobTab!, '/c/nuk/admin/login')

    // Alice's refresh fails (the server, on the connection coming back): her list is kept for her.
    failing = true
    const loads = api.calls.filter(c => c === LIST).length
    await aliceTab!.context().setOffline(true)
    await aliceTab!.context().setOffline(false)
    await expect.poll(() => api.calls.filter(c => c === LIST).length).toBeGreaterThan(loads)
    await aliceTab!.waitForTimeout(300)

    // Bob signs in in the other tab: Alice's tab stays on Categories and reloads it for Bob.
    await login(bobTab!, 'bob')
    await bobList.started()
    await aliceTab!.waitForTimeout(500)
    expect(await aliceTab!.getByText('Alice-only draft').count()).toBe(0)
    bobList.release(listOf(BOB_ONLY))
    await categoryItem(aliceTab!, 'Bob-only menu').waitFor({ timeout: 10_000 })
    expect(await aliceTab!.getByText('Alice-only draft').count()).toBe(0)
  })

  it('cancels the previous user’s in-flight first load before showing the next user’s list', async () => {
    const page = await createPage()
    const aliceList = deferred()
    let aliceSignedIn = true
    const cancelled: string[] = []
    page.on('requestfailed', (request) => {
      if (request.failure()?.errorText === 'net::ERR_ABORTED') cancelled.push(new URL(request.url()).pathname)
    })
    const api = await mockApi(page, {
      'GET /admin/me': () => (aliceSignedIn ? ALICE : BOB),
      [LIST]: request => (aliceSignedIn ? aliceList.handler(request) : listOf(BOB_ONLY)),
      'POST /auth/sign-in/email': () => ({ token: 't' }),
    })
    await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    await aliceList.started()

    await logout(page, 'alice')
    await expect.poll(() => path(page)).toBe('/c/nuk/admin/login')
    await expect.poll(() => cancelled).toContain('/api/c/nuk/admin/menu/categories')
    aliceSignedIn = false
    await login(page, 'bob')
    await expect.poll(() => path(page)).toBe('/c/nuk/admin')
    await page.getByRole('link', { name: /Categories/ }).first().click()
    await categoryItem(page, 'Bob-only menu').waitFor()

    aliceList.release(listOf(ALICE_ONLY))
    await page.waitForTimeout(500)
    expect(await page.getByText('Alice-only draft').count()).toBe(0)
    await categoryItem(page, 'Bob-only menu').waitFor()
    expect(api.unhandled).toEqual([])
  })
})
