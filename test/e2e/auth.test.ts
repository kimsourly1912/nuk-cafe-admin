import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import { asNewVisitor } from './support/client-address'
import { e2eDatabase } from './support/database'
import { ADMIN, failures, gotoHydrated, MockFailure, mockApi, openTabs, setupE2e, SIGNED_OUT, toast } from './support/mock-api'

await setupE2e()

/** Better Auth accepts the credentials, and the account is staff. */
const SIGN_IN_OK = {
  'POST /auth/sign-in/email': () => ({ redirect: false, token: 't', user: { id: ADMIN.userId, email: ADMIN.email } }),
}

async function signIn(page: Page, email = 'admin@nukcafe.test', password = 'secret') {
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Sign in' }).click()
}

describe('auth', () => {
  it('sends a logged-out user to login, keeping where they wanted to go', async () => {
    const page = await createPage()
    await mockApi(page, SIGNED_OUT)
    await page.goto(url('/c/nuk/admin/categories'))
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/login')
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/c/nuk/admin/categories')
  })

  describe('an ended sign-in says why (D299)', () => {
    const ENDED = 'Your sign-in has ended. For security, sign in again to continue.'
    /** The server ends a day-old workspace session once (D243), then the cookie is gone. */
    function endsOnce() {
      let ended = false
      return () => {
        if (ended) throw failures.unauthorized()
        ended = true
        throw new MockFailure(401, 'SESSION_EXPIRED', ENDED)
      }
    }

    it('on the first visit to the admin, e.g. from the menu\'s account menu', async () => {
      const page = await createPage()
      await mockApi(page, { 'GET /admin/me': endsOnce() })
      await page.goto(url('/c/nuk/admin/categories'))
      await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/login')
      await page.getByRole('status').filter({ hasText: ENDED }).waitFor()
      expect(new URL(page.url()).searchParams.get('redirect')).toBe('/c/nuk/admin/categories')
    })

    it('not when the browser simply wasn\'t signed in', async () => {
      const page = await createPage()
      await mockApi(page, SIGNED_OUT)
      await page.goto(url('/c/nuk/admin/categories'))
      await page.getByLabel('Email').waitFor()
      expect(await page.getByText('Your sign-in has ended').count()).toBe(0)
    })

    it('at the counter too', async () => {
      const page = await createPage()
      await mockApi(page, { 'GET /counter/me': endsOnce() })
      await page.goto(url('/c/nuk/counter'))
      await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/counter/sign-in')
      await page.getByRole('status').filter({ hasText: ENDED }).waitFor()
    })
  })

  it('says so on a wrong email or password (Better Auth answers 401)', async () => {
    const page = await createPage()
    await mockApi(page, {
      ...SIGNED_OUT,
      'POST /auth/sign-in/email': () => {
        throw new MockFailure(401, 'INVALID_EMAIL_OR_PASSWORD', 'Invalid email or password')
      },
    })
    await page.goto(url('/c/nuk/admin/login'), { waitUntil: 'hydration' })
    await signIn(page, 'admin@nukcafe.test', 'wrong')
    await page.getByText('Incorrect email or password.').waitFor()
    expect(new URL(page.url()).pathname).toBe('/c/nuk/admin/login')
  })

  it.each([
    ['a customer or branch staff (NOT_ADMIN)', () => failures.notAdmin()],
    ['refused by the route gate (FORBIDDEN)', () => failures.forbidden()],
  ])('refuses an account without admin access that works nowhere, %s, and signs it out again', async (_, failure) => {
    const page = await createPage()
    const api = await mockApi(page, {
      ...SIGNED_OUT,
      ...SIGN_IN_OK,
    })
    api.set({
      'GET /admin/me': () => {
        throw failure()
      },
      // A customer: no cafe to offer instead (D239).
      'GET /me/cafes': () => [],
    })
    await page.goto(url('/c/nuk/admin/login'), { waitUntil: 'hydration' })
    await signIn(page, 'customer@example.com')
    await page.getByText('This account doesn\'t have access to the admin app.').waitFor()
    await expect.poll(() => api.calls).toContain('POST /auth/sign-out')
    expect(new URL(page.url()).pathname).toBe('/c/nuk/admin/login')
  })

  it('logs in and continues to the redirect target', async () => {
    const page = await createPage()
    const api = await mockApi(page, SIGNED_OUT)
    await page.goto(url('/c/nuk/admin/login?redirect=/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    // Once signed in, the session cookie makes /admin/me succeed.
    api.set({ ...SIGN_IN_OK, 'GET /admin/me': () => ADMIN })
    await signIn(page)
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/categories')
  })

  it('keeps a percent-encoded query through the sign-in round trip', async () => {
    // vue-router writes a space in a query as `+` (same in 5.3 and 5.4): the values must survive, not the spelling.
    const target = '/c/nuk/admin/categories?q=caf%C3%A9%20au%20lait&tag=a%26b'
    const values = (address: string) => Object.fromEntries(new URL(address, 'http://x').searchParams)
    const expected = { q: 'café au lait', tag: 'a&b' }
    const page = await createPage()
    const api = await mockApi(page, SIGNED_OUT)
    await page.goto(url(target))
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/login')
    const redirect = new URL(page.url()).searchParams.get('redirect') ?? ''
    expect(new URL(redirect, 'http://x').pathname).toBe('/c/nuk/admin/categories')
    expect(values(redirect)).toEqual(expected)
    await page.getByLabel('Email').waitFor()
    api.set({ ...SIGN_IN_OK, 'GET /admin/me': () => ADMIN })
    await signIn(page)
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/categories')
    expect(values(page.url())).toEqual(expected)
  })

  it('validates the email before sending anything', async () => {
    const page = await createPage()
    const api = await mockApi(page, SIGNED_OUT)
    await page.goto(url('/c/nuk/admin/login'), { waitUntil: 'hydration' })
    await signIn(page, 'not-an-email')
    await page.getByText('Enter an email address').waitFor()
    expect(api.calls.filter(c => c.startsWith('POST'))).toEqual([])
    // Fixed, the error eases out (the patched UFormField's transition, D264) rather than vanishing.
    await page.evaluate(() => {
      const seen = new Set<string>()
      Object.assign(window, { seenClasses: seen })
      new MutationObserver(records => records.forEach(r => (r.target as Element).classList?.forEach(c => seen.add(c))))
        .observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class'] })
    })
    await page.getByLabel('Email').fill('admin@nukcafe.test')
    await expect.poll(() => page.getByText('Enter an email address').count()).toBe(0)
    expect(await page.evaluate(() => (window as unknown as { seenClasses: Set<string> }).seenClasses.has('field-message-leave-active'))).toBe(true)
  })
})

// Keep me signed in on this device (D286): asked after the sign-in succeeded; the server decides.
describe('keep me signed in', () => {
  const KEPT = { keptUntil: '2026-12-25T01:00:00.000Z' }

  it('off by default: signing in never asks for it', async () => {
    const page = await createPage()
    const api = await mockApi(page, SIGNED_OUT)
    await page.goto(url('/c/nuk/admin/login?redirect=/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    expect(await page.getByLabel('Keep me signed in on this device').isChecked()).toBe(false)
    api.set({ ...SIGN_IN_OK, 'GET /admin/me': () => ADMIN })
    await signIn(page)
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/categories')
    expect(api.calls).not.toContain('POST /me/keep-signed-in')
  })

  it('ticked: asked once the admin let the account in, then on to the admin', async () => {
    const page = await createPage()
    const api = await mockApi(page, SIGNED_OUT)
    await page.goto(url('/c/nuk/admin/login?redirect=/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    api.set({ ...SIGN_IN_OK, 'GET /admin/me': () => ADMIN, 'POST /me/keep-signed-in': () => KEPT })
    await page.getByLabel('Keep me signed in on this device').check()
    await signIn(page)
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/categories')
    const writes = api.calls.filter(call => call.startsWith('POST'))
    expect(writes).toEqual(['POST /auth/sign-in/email', 'POST /me/keep-signed-in'])
    expect(api.calls.indexOf('POST /me/keep-signed-in')).toBeGreaterThan(api.calls.indexOf('GET /admin/me'))
  })

  it('refused by the server: says the sign-in lasts a day, and still opens the admin', async () => {
    const page = await createPage()
    const api = await mockApi(page, SIGNED_OUT)
    await page.goto(url('/c/nuk/admin/login?redirect=/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    api.set({
      ...SIGN_IN_OK,
      'GET /admin/me': () => ADMIN,
      'POST /me/keep-signed-in': () => {
        throw new MockFailure(403, 'KEEP_SIGNED_IN_NOT_ALLOWED', 'Only a cafe\'s owners can stay signed in. This sign-in lasts a day.')
      },
    })
    await page.getByLabel('Keep me signed in on this device').check()
    await signIn(page)
    await toast(page, 'You\'re signed in for today only').waitFor()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/categories')
  })

  it('on the real server: an owner who ticks it gets a kept session; unticked, a day\'s', async () => {
    const seed = inject('shopSeed')
    const { email, password } = seed.customers.beanOwner
    const keptSessions = async () => {
      const client = e2eDatabase(seed.dbFile)
      try {
        const result = await client.execute({ sql: 'select count(*) as n from session s join user u on u.id = s.user_id where u.email = ? and s.keep_signed_in = 1', args: [email] })
        return Number(result.rows[0]!.n)
      }
      finally {
        client.close()
      }
    }
    const signInAsOwner = async (keep: boolean) => {
      const page = await createPage()
      page.setDefaultTimeout(10_000)
      await asNewVisitor(page)
      await page.goto(url(`/c/${seed.secondCafe.slug}/admin/login`), { waitUntil: 'hydration' })
      await page.getByLabel('Email').fill(email)
      await page.getByLabel('Password', { exact: true }).fill(password)
      if (keep) await page.getByLabel('Keep me signed in on this device').check()
      await page.getByRole('button', { name: 'Sign in', exact: true }).click()
      await page.waitForURL(u => u.pathname === `/c/${seed.secondCafe.slug}/admin`)
      return page
    }
    const before = await keptSessions()
    await (await signInAsOwner(false)).close()
    expect(await keptSessions()).toBe(before)
    const page = await signInAsOwner(true)
    await expect.poll(keptSessions).toBe(before + 1)
    // Asking again is harmless: the same session, still one kept.
    expect(await page.evaluate(async () => (await fetch('/api/me/keep-signed-in', { method: 'POST' })).status)).toBe(200)
    expect(await keptSessions()).toBe(before + 1)
    await page.close()
  })
})

describe('Better Auth session vs staff session', () => {
  it('Better Auth refetching its own session never replaces the staff session', async () => {
    const page = await createPage()
    await mockApi(page, {
      // What Better Auth's client reads at startup: a user without staff fields.
      'GET /auth/get-session': () => ({
        session: { id: 's1', userId: ADMIN.userId, expiresAt: '2099-01-01T00:00:00.000Z' },
        user: { id: ADMIN.userId, email: ADMIN.email, name: 'Better Auth name' },
      }),
    })
    await page.goto(url('/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'alice', exact: true }).waitFor()
    // Return to the tab: Better Auth refetches, the staff session stays.
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
    await page.waitForTimeout(300)
    expect(new URL(page.url()).pathname).toBe('/c/nuk/admin/categories')
    await page.getByRole('button', { name: 'alice', exact: true }).waitFor()
  })
})

describe('login form', () => {
  it('hides the password, with a show/hide toggle', async () => {
    const page = await createPage()
    await mockApi(page, SIGNED_OUT)
    await page.goto(url('/c/nuk/admin/login'), { waitUntil: 'hydration' })
    await expect.poll(() => page.title()).toBe('Sign in · NUK Cafe Admin')
    const password = page.getByLabel('Password', { exact: true })
    await password.fill('secret')
    expect(await password.getAttribute('type')).toBe('password')
    await page.getByRole('button', { name: 'Show password' }).click()
    expect(await password.getAttribute('type')).toBe('text')
    await page.getByRole('button', { name: 'Hide password' }).click()
    expect(await password.getAttribute('type')).toBe('password')
  })
})

describe('login redirect', () => {
  it('never leaves the site (a //host redirect goes to the dashboard)', async () => {
    const page = await createPage()
    const api = await mockApi(page, SIGNED_OUT)
    await page.goto(url('/c/nuk/admin/login?redirect=//evil.example'), { waitUntil: 'hydration' })
    // After the page's own session check (the form shows once it answered), like your-cafes' refusedAt.
    await page.getByLabel('Email').waitFor()
    api.set({ ...SIGN_IN_OK, 'GET /admin/me': () => ADMIN })
    await signIn(page)
    await expect.poll(() => page.url()).toBe(url('/c/nuk/admin'))
  })
})

describe('auth across tabs', () => {
  it('logging out in one tab sends the other tabs to login', async () => {
    const [tab1, tab2] = await openTabs(2)
    await mockApi(tab1!)
    await mockApi(tab2!)
    await gotoHydrated(tab1!, '/c/nuk/admin/categories')
    await gotoHydrated(tab2!, '/c/nuk/admin/categories')

    await tab1!.getByRole('button', { name: 'alice', exact: true }).click()
    await tab1!.getByRole('menuitem', { name: 'Log out' }).click()

    await expect.poll(() => new URL(tab2!.url()).pathname).toBe('/c/nuk/admin/login')
    expect(new URL(tab2!.url()).searchParams.get('redirect')).toBe('/c/nuk/admin/categories')
  })

  it('logging in in one tab continues the tabs waiting on login', async () => {
    const [tab1, tab2] = await openTabs(2)
    const api1 = await mockApi(tab1!, SIGNED_OUT)
    const api2 = await mockApi(tab2!, SIGNED_OUT)
    await gotoHydrated(tab1!, '/c/nuk/admin/login')
    await gotoHydrated(tab2!, '/c/nuk/admin/login?redirect=/c/nuk/admin/categories')

    // The session cookie is shared by the whole browser.
    api1.set({ ...SIGN_IN_OK, 'GET /admin/me': () => ADMIN })
    api2.set({ 'GET /admin/me': () => ADMIN })
    await signIn(tab1!)

    await expect.poll(() => new URL(tab2!.url()).pathname).toBe('/c/nuk/admin/categories')
  })
})

describe('login as a task flow (D84)', () => {
  const focused = (page: Page) => page.evaluate(() => {
    const el = document.activeElement
    return el?.getAttribute('role') === 'alert' ? `alert: ${el.textContent?.trim()}` : `${el?.tagName} ${el?.getAttribute('type') ?? ''}`.trim()
  })

  it('fills a phone screen, with Sign in at the bottom in thumb reach', async () => {
    const page = await createPage()
    await page.setViewportSize({ width: 390, height: 844 })
    await mockApi(page, SIGNED_OUT)
    await page.goto(url('/c/nuk/admin/login'), { waitUntil: 'hydration' })
    await page.getByRole('heading', { name: 'NUK Cafe Admin' }).waitFor()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    const button = (await page.getByRole('button', { name: 'Sign in' }).boundingBox())!
    expect(button.y + button.height).toBeGreaterThan(844 - 80)
    expect(Math.round(button.width)).toBe(390 - 32)
  })

  it('submits with Enter although the button is outside the form', async () => {
    const page = await createPage()
    const api = await mockApi(page, SIGNED_OUT)
    await page.goto(url('/c/nuk/admin/login?redirect=/c/nuk/admin/categories'), { waitUntil: 'hydration' })
    // After the page's own session check (the form shows once it answered), like your-cafes' refusedAt.
    await page.getByLabel('Email').waitFor()
    api.set({ ...SIGN_IN_OK, 'GET /admin/me': () => ADMIN })
    await page.getByLabel('Email').fill('admin@nukcafe.test')
    await page.getByLabel('Password', { exact: true }).fill('secret')
    await page.keyboard.press('Enter')
    await expect.poll(() => new URL(page.url()).pathname).toBe('/c/nuk/admin/categories')
  })

  it('moves focus to the first invalid field, or to the error the server gave', async () => {
    const page = await createPage()
    await mockApi(page, {
      ...SIGNED_OUT,
      'POST /auth/sign-in/email': () => {
        throw new MockFailure(401, 'INVALID_EMAIL_OR_PASSWORD', 'Invalid email or password')
      },
    })
    await page.goto(url('/c/nuk/admin/login'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'Sign in' }).click()
    await expect.poll(() => focused(page)).toBe('INPUT email')
    await signIn(page, 'admin@nukcafe.test', 'wrong')
    await expect.poll(() => focused(page)).toBe('alert: Incorrect email or password.')
  })
})
