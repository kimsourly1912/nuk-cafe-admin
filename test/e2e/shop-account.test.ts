import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { CheckoutQuote, Order } from '#shared/contracts/orders'
import type { PublicMenu } from '#shared/contracts/public-menu'
import type { SeedCustomer } from './support/seed'
import { allowBrowserProblems } from './support/browser-problems'
import { e2eDatabase } from './support/database'
import { setupE2e, toast } from './support/mock-api'
import { asNewVisitor, clientHeaders } from './support/client-address'

await setupE2e()

// The customer's account pages (step 5.2, D97) against the e2e server's seeded database
// (support/seed.ts): real Better Auth, real sessions. The emails the server queues are read from its
// outbox, so verification and reset links are the real ones. Only sign-up's error answers are
// mocked. The e2e server's password-range fixture prevents external breach-service calls (D260).

const seed = inject('shopSeed')

/** Opens a page; collects errors, and Vue's "Hydration completed but contains mismatches". */
async function open(path: string, width = 1440) {
  const page = await createPage()
  await asNewVisitor(page)
  const problems: string[] = []
  // Hydration is the shared check's (D251, support/browser-problems.ts): it names the element.
  page.on('console', (message) => {
    if (message.type() === 'error' && !/hydration/i.test(message.text())) problems.push(`${message.text()} ${message.location().url}`)
  })
  page.on('pageerror', error => problems.push(error.message))
  await page.setViewportSize({ width, height: width < 640 ? 844 : 900 })
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, problems }
}

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name, exact: typeof name === 'string' })
const heading = (page: Page, name: string) => page.getByRole('heading', { name, exact: true })

async function signIn(page: Page, customer: Pick<SeedCustomer, 'email' | 'password'>) {
  await page.getByLabel('Email').fill(customer.email)
  await page.getByLabel('Password', { exact: true }).fill(customer.password)
  await button(page, 'Sign in').click()
}

/** The newest email of a kind the server queued for an address: its link. */
async function mailLink(to: string, kind: 'identity.verify-email' | 'identity.reset-password', after = 0) {
  const client = e2eDatabase(seed.dbFile)
  try {
    let link: string | undefined
    await expect.poll(async () => {
      const { rows } = await client.execute({ sql: 'select payload, created_at from outbox_messages where kind = ? order by created_at desc', args: [kind] })
      const row = rows.find(r => JSON.parse(String(r.payload)).to === to && Number(r.created_at) > after)
      link = row ? JSON.parse(String(row.payload)).url : undefined
      return link
    }).toBeDefined()
    return link!
  }
  finally {
    client.close()
  }
}

describe('signing in and out', () => {
  it('the menu offers "Sign in", which comes back to the menu signed in; the account menu shows the member code; sign out', async () => {
    const { page, problems } = await open('/c/nuk')
    await page.getByRole('link', { name: 'Sign in' }).click()
    await page.waitForURL(/\/sign-in/)
    await heading(page, 'Sign in').waitFor()
    await signIn(page, seed.customers.verified)
    await page.waitForURL(url('/c/nuk'))
    await button(page, 'DS, account: Dara Sok').click()
    const menu = page.getByRole('dialog')
    await menu.getByText('Email verified').waitFor()
    expect(await menu.getByText(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/).isVisible()).toBe(true)
    // Signed in and verified: no banner.
    expect(await page.getByText('Verify your email address').count()).toBe(0)
    await menu.getByRole('button', { name: 'Sign out' }).click()
    await page.getByRole('link', { name: 'Sign in' }).waitFor()
    expect(problems).toEqual([])
  })

  it('keeps the customer after a failed sign-out and confirms a lost reply on retry', async () => {
    allowBrowserProblems(/POST \/api\/auth\/sign-out → 500/)
    const { page } = await open('/c/nuk')
    await page.getByRole('link', { name: 'Sign in' }).click()
    await heading(page, 'Sign in').waitFor()
    await signIn(page, seed.customers.verified)
    await page.waitForURL(url('/c/nuk'))
    let attempts = 0
    let committed = false
    await page.route('**/api/auth/sign-out', async (route) => {
      // First request never reaches Better Auth. The explicit retry commits but loses its reply.
      if (++attempts === 2) committed = (await route.fetch()).ok()
      await route.fulfill({ status: 500, json: { message: 'Missing response' } })
    })
    const account = button(page, 'DS, account: Dara Sok')
    await account.click()
    await button(page, 'Sign out').click()
    await toast(page, 'Sign-out not confirmed').waitFor()
    expect(attempts).toBe(1)
    await account.click()
    await button(page, 'Sign out').click()
    await toast(page, 'Signed out').waitFor()
    await page.getByRole('link', { name: 'Sign in' }).waitFor()
    expect(committed).toBe(true)
    expect(attempts).toBe(2)
  })

  it('a wrong password says so above the fields, and moves focus there', async () => {
    const { page } = await open('/sign-in')
    await signIn(page, { email: seed.customers.verified.email, password: 'not-the-password' })
    const alert = page.getByRole('alert').filter({ hasText: 'Wrong email or password.' })
    await alert.waitFor()
    await expect.poll(() => alert.evaluate(el => el === document.activeElement)).toBe(true)
  })

  it('checks the fields before asking the server', async () => {
    const { page } = await open('/sign-in')
    await button(page, 'Sign in').click()
    await page.getByText('Email is required').waitFor()
    await page.getByText('Password is required').waitFor()
    await expect.poll(() => page.getByLabel('Email').evaluate(el => el === document.activeElement)).toBe(true)
    await page.getByLabel('Email').fill('sokha@')
    await page.getByLabel('Email').press('Tab')
    await page.getByText('Enter a valid email address').waitFor()
  })

  it('returns to the page it was sent from, never to another site or the admin', async () => {
    const { page } = await open('/sign-in?redirect=//evil.example')
    await signIn(page, seed.customers.verified)
    // A refused target goes to the platform's page, never a guessed cafe (D221).
    await page.waitForURL(u => u.origin === new URL(url('/')).origin && u.pathname === '/')
    await page.getByRole('heading', { level: 1, name: 'A better way to order from your cafe' }).waitFor()
    // Already signed in: the sign-in page moves on by itself. A refused admin target still names its
    // cafe: that cafe's menu.
    await page.goto(url('/sign-in?redirect=/c/nuk/admin'), { waitUntil: 'hydration' })
    await page.waitForURL(url('/c/nuk'))
  })

  it.each([
    ['/sign-in', 'Sign in'],
    ['/sign-up', 'Create an account'],
  ])('signed in, %s opened directly shows a skeleton and moves on, never the form (D238)', async (path, title) => {
    const { page, problems } = await open('/sign-in')
    await signIn(page, seed.customers.verified)
    await page.waitForURL(u => u.pathname === '/')
    // Remembers whether the form ever showed, from the first byte of the next page.
    await page.addInitScript(() => {
      const state = window as unknown as { formShown: boolean }
      state.formShown = false
      new MutationObserver(() => {
        if (document.querySelector('input[type="email"]')) state.formShown = true
      }).observe(document, { childList: true, subtree: true })
    })
    let answer!: () => void
    const held = new Promise<void>(resolve => (answer = resolve))
    await page.route('**/api/auth/get-session', async (route) => {
      await held
      await route.continue()
    })
    await page.goto(url(`${path}?redirect=/c/nuk`), { waitUntil: 'hydration' })
    await page.getByRole('status', { name: 'Loading' }).waitFor()
    expect(await page.getByLabel('Email').count()).toBe(0)
    expect(await heading(page, title).count()).toBe(0)

    answer()
    await page.waitForURL(url('/c/nuk'))
    expect(await page.evaluate(() => (window as unknown as { formShown: boolean }).formShown)).toBe(false)
    expect(problems).toEqual([])
  })

  it('retries an unconfirmed temporary-password sign-out without submitting the password again', async () => {
    allowBrowserProblems(/POST \/api\/auth\/sign-out → 500/)
    const { page } = await open('/sign-in')
    await page.route('**/api/me/cafes', route => route.fulfill({ json: [] }))
    await page.route('**/api/auth/sign-out', route => route.fulfill({ status: 500, json: {} }), { times: 1 })
    const session = () => page.evaluate(() => fetch('/api/auth/get-session').then(r => r.json()))
    await signIn(page, seed.customers.temporaryStaff)
    const retry = button(page, 'Retry sign-out')
    await retry.waitFor()
    expect(await session()).not.toBeNull()
    expect(await page.getByLabel('Password', { exact: true }).inputValue()).toBe('')
    await retry.click()
    await retry.waitFor({ state: 'hidden' })
    expect(await session()).toBeNull()
    const requests = await page.requests()
    expect(requests.filter(r => r.url().endsWith('/api/auth/sign-in/email'))).toHaveLength(1)
  })

  it('a staff account on its temporary password stays signed in with a link to its counter\'s change-password page; the menu shows it signed out (Q3)', async () => {
    const staff = seed.customers.temporaryStaff
    const { page, problems } = await open('/sign-in')
    await signIn(page, staff)
    await page.getByRole('alert').filter({ hasText: 'This account still has a temporary password. Choose a new one in NUK Cafe\'s counter' }).waitFor()
    expect(new URL(page.url()).pathname).toBe('/sign-in')
    const session = () => page.evaluate(() => fetch('/api/auth/get-session').then(r => r.json()))
    expect(await session()).not.toBeNull()
    const link = page.getByRole('link', { name: 'Change password' })
    expect(await link.getAttribute('href')).toBe('/c/nuk/counter/change-password')

    // On the menu: no account, no error (the store counts it as signed out).
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await page.getByRole('link', { name: 'Sign in' }).waitFor()
    expect(await session()).not.toBeNull()
    expect(problems).toEqual([])
    // Still refused everywhere else until the password is changed (the server's rule, D52); after the
    // check above, since a refused request logs to the console.
    expect(await page.evaluate(() => fetch('/api/c/nuk/shop/me').then(r => r.status))).toBe(403)

    // The link's page asks for the new password on the same session (not changed here: other tests use it).
    await page.goto(url('/c/nuk/counter/change-password'), { waitUntil: 'hydration' })
    await page.getByLabel('Temporary password').waitFor()
  })

  it('the password can be shown', async () => {
    const { page } = await open('/sign-in')
    const password = page.getByLabel('Password', { exact: true })
    expect(await password.getAttribute('type')).toBe('password')
    await button(page, 'Show password').click()
    expect(await password.getAttribute('type')).toBe('text')
  })
})

describe('deleting the account (D237)', () => {
  const origin = new URL(url('/')).origin

  /** Signs in over HTTP: the session cookie, or `null` when refused. */
  async function apiSignIn(account: Pick<SeedCustomer, 'email' | 'password'>) {
    const response = await fetch(url('/api/auth/sign-in/email'), { method: 'POST', headers: { 'content-type': 'application/json', origin, ...clientHeaders() }, body: JSON.stringify(account) })
    return response.ok ? response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ') : null
  }
  const send = (path: string, cookie: string, body: unknown) =>
    fetch(url(path), { method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body) })

  /** One Banana Bread at Riverside, placed and left unpaid. */
  async function placeOrder(cookie: string) {
    const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${seed.openBranchId}`))).json() as PublicMenu
    const bread = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)]).find(i => i.name === 'Banana Bread')!
    const lines = [{ itemId: bread.id, variationId: bread.variations[0]!.id, quantity: 1 }]
    const quote = await (await fetch(url('/api/c/nuk/public/checkout/quote'), { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ branchId: seed.openBranchId, lines }) })).json() as CheckoutQuote
    const response = await send('/api/c/nuk/shop/orders', cookie, { branchId: seed.openBranchId, lines, expectedTotalMinor: quote.totalMinor })
    expect(response.status).toBe(201)
    return await response.json() as Order
  }

  async function sql<T>(statement: string, args: (string | number)[]): Promise<T[]> {
    const client = e2eDatabase(seed.dbFile)
    try {
      return (await client.execute({ sql: statement, args })).rows as unknown as T[]
    }
    finally {
      client.close()
    }
  }

  it('asks for the password, waits for an order in progress, then deletes: signed out, the order kept without the name, one email', async () => {
    const leaver = seed.customers.leaver
    const cookie = (await apiSignIn(leaver))!
    const order = await placeOrder(cookie)

    const { page, problems } = await open('/sign-in?redirect=/c/nuk', 390)
    await signIn(page, leaver)
    await page.waitForURL(url('/c/nuk'))
    await page.evaluate(() => localStorage.setItem('nuk-cafe:cart', JSON.stringify({ 'branch-of-another-cafe': [{ itemId: 'i', variationId: 'v', modifierIds: [], quantity: 1, name: 'Latte', note: 'For Kanha' }] })))
    // On a phone the account is a page of its own, from the bottom bar (D341).
    await page.getByRole('navigation', { name: 'Cafe' }).getByRole('link', { name: 'Account' }).click()
    await button(page, 'Delete account').click()
    const dialog = page.getByRole('dialog', { name: 'Delete your account?' })
    await dialog.getByText('The cafes keep your past orders for their records, without your name.').waitFor()

    // A wrong password stays on its field.
    await dialog.getByLabel('Your password').fill('not-the-password-at-all')
    await dialog.getByRole('button', { name: 'Delete account' }).click()
    await dialog.getByText('That password isn\'t right').waitFor()

    // The unpaid order is still in progress: refused, in the dialog.
    await dialog.getByLabel('Your password').fill(leaver.password)
    await dialog.getByRole('button', { name: 'Delete account' }).click()
    await dialog.getByText(/^You have an order in progress at .+\. Delete your account once it's picked up or cancelled\.$/).waitFor()

    expect((await send(`/api/c/nuk/shop/orders/${order.id}/cancel`, cookie, { version: order.version })).status).toBe(200)
    // Linked records the route's batch covers too: who placed the order, and its message.
    const guestId = crypto.randomUUID()
    await sql('insert into user (id, name, email, email_verified, is_anonymous, created_at, updated_at) values (?, ?, ?, 0, 1, ?, ?) returning id', [guestId, 'Kanha', `${guestId}@guest.invalid`, Date.now(), Date.now()])
    await sql('update order_events set actor_id = ? where order_id = ? and from_status is null returning id', [guestId, order.id])
    await sql('insert into order_ready_alerts (tenant_id, order_id, chat_id, link_expires_at, created_at) select tenant_id, id, ?, ?, ? from orders where id = ? returning order_id', ['777', Date.now(), Date.now(), order.id])
    await dialog.getByRole('button', { name: 'Delete account' }).click()
    await toast(page, 'Your account was deleted').waitFor()
    expect(await sql('select name from user where id = ?', [guestId])).toEqual([{ name: 'Guest' }])
    expect(await sql('select chat_id from order_ready_alerts where order_id = ?', [order.id])).toEqual([{ chat_id: null }])
    // Signed out, on the menu; the account page offers Sign in, without the name.
    await page.waitForURL(url('/c/nuk'))
    await page.getByRole('navigation', { name: 'Cafe' }).getByRole('link', { name: 'Account' }).click()
    await page.getByRole('link', { name: 'Create account' }).waitFor()
    expect(await page.getByText('Kanha Leav').count()).toBe(0)
    // The carts and their notes left this browser with the account (D317).
    expect(await page.evaluate(() => localStorage.getItem('nuk-cafe:cart'))).toBe('{}')

    // Signed out everywhere: the other session too, and the password no longer works.
    expect((await fetch(url('/api/c/nuk/shop/me'), { headers: { cookie } })).status).toBe(401)
    expect(await apiSignIn(leaver)).toBeNull()
    const [account] = await sql<{ id: string, name: string, email: string }>('select id, name, email from user where id = (select customer_id from orders where id = ?)', [order.id])
    expect(account).toMatchObject({ name: 'Deleted account', email: `deleted-${account!.id}@anonymous.invalid` })
    const mails = await sql<{ payload: string }>('select payload from outbox_messages where kind = ?', ['identity.account-deleted'])
    expect(mails.map(m => JSON.parse(m.payload)).filter(p => p.to === leaver.email || JSON.stringify(p) === '{}')).toHaveLength(1)
    // The browser logs the two refusals this test asked for, and nothing else.
    const refusals = problems.filter(p => /status of (400|409) .*\/api\/me\/delete-account/.test(p))
    expect(refusals).toHaveLength(2)
    expect(problems.filter(p => !refusals.includes(p))).toEqual([])
  })

  /** A new account of its own, signed in on the menu, with the dialog open. */
  async function openDialog(prepare?: (userId: string) => Promise<unknown>) {
    const email = `delete-${crypto.randomUUID()}@example.com`
    const password = 'a-password-to-delete-81'
    const signUp = await fetch(url('/api/auth/sign-up/email'), { method: 'POST', headers: { 'content-type': 'application/json', origin, ...clientHeaders() }, body: JSON.stringify({ email, password, name: 'Leaving Soon' }) })
    expect(signUp.status).toBe(200)
    const { user } = await signUp.json() as { user: { id: string } }
    const { page, problems } = await open('/sign-in?redirect=/c/nuk')
    await signIn(page, { email, password })
    await page.waitForURL(url('/c/nuk'))
    if (prepare) {
      await prepare(user.id)
      await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    }
    await button(page, 'LS, account: Leaving Soon').click()
    await button(page, 'Delete account').click()
    const dialog = page.getByRole('dialog', { name: 'Delete your account?' })
    await dialog.waitFor()
    return { page, problems, dialog, email, userId: user.id }
  }

  it('a lost answer: checks, and confirms a deletion that was saved', async () => {
    const { page, dialog, userId } = await openDialog()
    allowBrowserProblems(/POST \/api\/me\/delete-account → 503/)
    await page.route('**/api/me/delete-account', async (route) => {
      expect((await route.fetch()).status()).toBe(204)
      await route.fulfill({ status: 503, json: { statusCode: 503, message: 'Service unavailable' } })
    })
    let answer!: () => void
    const held = new Promise<void>(resolve => (answer = resolve))
    await page.route('**/api/auth/get-session', async (route) => {
      await held
      await route.continue()
    })
    await dialog.getByLabel('Your password').fill('a-password-to-delete-81')
    await dialog.getByRole('button', { name: 'Delete account' }).click()
    await dialog.getByText('Checking if your account was deleted…').waitFor()
    expect(await dialog.getByText('Not deleted').count()).toBe(0)
    answer()
    await toast(page, 'Your account was deleted').waitFor()
    await page.getByRole('link', { name: 'Sign in' }).waitFor()
    expect(await sql('select name from user where id = ?', [userId])).toEqual([{ name: 'Deleted account' }])
  })

  it('a deletion that never arrived, and one that can\'t be checked: says it isn\'t known, and trying again finishes it', async () => {
    const { page, dialog, userId } = await openDialog()
    allowBrowserProblems(/POST \/api\/me\/delete-account/, /GET \/api\/auth\/get-session/)
    let lost: 'before' | 'after' = 'before'
    let sent = 0
    await page.route('**/api/me/delete-account', async (route) => {
      sent++
      if (lost === 'after') await route.fetch()
      await route.abort()
    })
    await dialog.getByLabel('Your password').fill('a-password-to-delete-81')
    const remove = dialog.getByRole('button', { name: 'Delete account' })
    await remove.click()
    const unknown = dialog.getByRole('alert').filter({ hasText: 'We don\'t know if your account was deleted' })
    await unknown.getByText('Your account is still here.').waitFor()
    expect(await sql('select name from user where id = ?', [userId])).toEqual([{ name: 'Leaving Soon' }])

    // Now it's saved, but neither its answer nor the check gets through.
    lost = 'after'
    let online = false
    await page.route('**/api/auth/get-session', route => online || sent < 2 ? route.continue() : route.abort())
    await remove.click()
    await unknown.getByText('Your account may already be deleted.').waitFor()
    expect(await sql('select name from user where id = ?', [userId])).toEqual([{ name: 'Deleted account' }])

    // Back online: trying again finds it done, without sending it twice.
    online = true
    await remove.click()
    await toast(page, 'Your account was deleted').waitFor()
    expect(sent).toBe(2)
  })

  it('an account that signs in with Google only is told to set a password first, never asked for one (D317)', async () => {
    const { page, dialog, email, userId } = await openDialog(id => sql('update account set provider_id = ?, password = null where user_id = ?', ['google', id]))
    await dialog.getByText('Set a password first').waitFor()
    expect(await dialog.getByLabel('Your password').count()).toBe(0)
    expect(await dialog.getByRole('button', { name: 'Delete account' }).count()).toBe(0)

    // The way there works to the end: a password, then the deletion.
    await dialog.getByRole('link', { name: 'Forgot password' }).click()
    await page.waitForURL(u => u.pathname === '/forgot-password')
    await page.getByLabel('Email').fill(email)
    await button(page, 'Send reset link').click()
    await heading(page, 'Check your email').waitFor()
    await page.goto(await mailLink(email, 'identity.reset-password'), { waitUntil: 'hydration' })
    const password = 'my-first-password-here-72'
    await page.getByLabel('New password').fill(password)
    await page.getByLabel('New password').press('Enter')
    await page.waitForURL(u => u.pathname === '/sign-in')
    await signIn(page, { email, password })
    await page.waitForURL(url('/c/nuk'))
    await button(page, 'LS, account: Leaving Soon').click()
    await button(page, 'Delete account').click()
    await dialog.getByLabel('Your password').fill(password)
    await dialog.getByRole('button', { name: 'Delete account' }).click()
    await toast(page, 'Your account was deleted').waitFor()
    expect(await sql('select name from user where id = ?', [userId])).toEqual([{ name: 'Deleted account' }])
  })
})

describe('verifying the email', () => {
  it('a new cafe applicant signs up and returns to the request form from the verification email', async () => {
    const { page } = await open('/', 390)
    await page.getByRole('link', { name: 'Request a cafe' }).click()
    await page.getByRole('link', { name: 'Create an account' }).click()
    await page.waitForURL(u => u.pathname === '/sign-up' && u.searchParams.get('redirect') === '/cafes/request')
    const email = `cafe-applicant-${Date.now()}@example.com`
    await page.getByLabel('Name', { exact: true }).fill('New cafe applicant')
    await page.getByLabel('Email', { exact: true }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill('long-enough-password-9')
    await button(page, 'Create account').click()
    await heading(page, 'Check your email').waitFor()

    await page.goto(await mailLink(email, 'identity.verify-email'), { waitUntil: 'hydration' })
    await heading(page, 'Email verified').waitFor()
    await page.getByRole('link', { name: 'Continue to cafe request' }).click()
    await page.waitForURL(url('/cafes/request'))
    await page.getByLabel('Cafe name').waitFor()
  })

  it('an unverified account sees the banner, resends the email, opens the link and is verified', async () => {
    const customer = seed.customers.unverified
    // From the cafe's menu: the email's link comes back to it (D221), not to a guessed cafe.
    const { page } = await open('/sign-in?redirect=/c/nuk')
    await signIn(page, customer)
    await page.waitForURL(url('/c/nuk'))
    const banner = page.getByText('Verify your email address')
    await banner.waitFor()
    const sentAt = Date.now() - 1000
    await button(page, 'Resend email').click()
    await toast(page, 'Verification email sent').waitFor()
    // One wait for every place that offers it.
    await button(page, /^Resend email in \d+ s$/).waitFor()
    expect(await button(page, /^Resend email in \d+ s$/).isDisabled()).toBe(true)

    await page.goto(await mailLink(customer.email, 'identity.verify-email', sentAt), { waitUntil: 'hydration' })
    // The link carries the menu it was sent from (D221).
    await page.waitForURL(u => u.pathname === '/email-verified' && u.searchParams.get('redirect') === '/c/nuk')
    await heading(page, 'Email verified').waitFor()
    await page.getByText(`You're signed in as ${customer.name}.`).waitFor()
    await page.getByRole('link', { name: 'Back to the menu' }).last().click()
    await page.waitForURL(url('/c/nuk'))
    await page.getByRole('button', { name: new RegExp(`, account: ${customer.name}$`) }).waitFor()
    expect(await banner.count()).toBe(0)
  })

  // Both need an account of their own: signed up here, through the real sign-up (D316).
  async function signUpElsewhere(name: string) {
    const customer = { name, email: `${name.toLowerCase()}-${Date.now()}@example.com`, password: 'long-enough-password-9' }
    const response = await fetch(url('/api/auth/sign-up/email'), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'origin': new URL(url('/')).origin, ...clientHeaders() },
      body: JSON.stringify({ ...customer, callbackURL: '/email-verified?redirect=%2Fc%2Fnuk' }),
    })
    expect(response.status).toBe(200)
    return customer
  }

  it('opened in another browser, the link asks for a sign-in first, then confirms (D316)', async () => {
    const customer = await signUpElsewhere('Kunthea')
    const { page } = await open('/sign-in')
    await page.goto(await mailLink(customer.email, 'identity.verify-email'), { waitUntil: 'hydration' })
    await heading(page, 'Sign in to confirm your email').waitFor()
    expect(await heading(page, 'Email verified').count()).toBe(0)
    await page.getByRole('link', { name: 'Reset the password' }).waitFor()
    await page.getByRole('link', { name: 'Sign in', exact: true }).click()
    await signIn(page, customer)
    await heading(page, 'Email verified').waitFor()
    await page.getByText(`You're signed in as ${customer.name}.`).waitFor()
    const address = new URL(page.url())
    expect(address.pathname).toBe('/email-verified')
    expect(address.searchParams.get('token')).toBeNull()
    expect(address.searchParams.get('redirect')).toBe('/c/nuk')
  })

  it('signed in to another account, the link says so and offers to switch (D316)', async () => {
    allowBrowserProblems(/GET \/api\/auth\/verify-email.* → 403/)
    const customer = await signUpElsewhere('Rithy')
    const { page } = await open('/sign-in?redirect=/c/nuk')
    await signIn(page, seed.customers.verified)
    await page.waitForURL(url('/c/nuk'))
    await page.goto(await mailLink(customer.email, 'identity.verify-email'), { waitUntil: 'hydration' })
    await heading(page, 'This link is for another account').waitFor()
    await button(page, 'Sign out and use the other account').click()
    await page.waitForURL(u => u.pathname === '/sign-in')
    await signIn(page, customer)
    await heading(page, 'Email verified').waitFor()
    await page.getByText(`You're signed in as ${customer.name}.`).waitFor()
  })

  it('a link that doesn\'t work says so; signed out, a new one comes after signing in', async () => {
    const { page, problems } = await open('/email-verified?error=TOKEN_EXPIRED')
    await heading(page, 'This link doesn\'t work anymore').waitFor()
    await page.getByRole('link', { name: 'Sign in to get a new link' }).click()
    await page.waitForURL(u => u.pathname === '/sign-in' && u.searchParams.get('redirect') === '/verify-email')
    await signIn(page, seed.customers.verified)
    await page.waitForURL(/\/verify-email$/)
    await heading(page, 'Your email is verified').waitFor()
    expect(problems).toEqual([])
  })
})

describe('resetting the password', () => {
  // Saving the new password asks Have I Been Pwned (an external API), so only that answer is mocked;
  // the link, the page and the token handling are real.
  it('sends a link that opens the page (token out of the address bar); saving goes to sign-in, which says so', async () => {
    const customer = seed.customers.reset
    const { page, problems } = await open('/sign-in')
    await page.getByRole('link', { name: 'Forgot password?' }).click()
    await heading(page, 'Forgot your password?').waitFor()
    const sentAt = Date.now() - 1000
    await page.getByLabel('Email').fill(customer.email)
    await button(page, 'Send reset link').click()
    await heading(page, 'Check your email').waitFor()
    await page.getByText(/If an account exists for vanna@example\.com/).waitFor()
    expect(await button(page, /^Send again in \d+ s$/).isDisabled()).toBe(true)

    await page.goto(await mailLink(customer.email, 'identity.reset-password', sentAt), { waitUntil: 'hydration' })
    await heading(page, 'Choose a new password').waitFor()
    await expect.poll(() => new URL(page.url()).search).toBe('')
    const sent: unknown[] = []
    await page.route('**/api/auth/reset-password', (route) => {
      sent.push(route.request().postDataJSON())
      return route.fulfill({ json: { status: true } })
    })
    await page.getByLabel('New password').fill('short')
    await page.getByLabel('New password').press('Enter')
    await page.getByText('At least 8 characters').first().waitFor()
    expect(sent).toEqual([])
    await page.getByLabel('New password').fill('a-brand-new-password-9')
    await page.getByLabel('New password').press('Enter')
    await page.waitForURL(u => u.pathname === '/sign-in' && u.searchParams.get('reset') === '1')
    await page.getByText('Password changed. Sign in with your new password.').waitFor()
    expect(sent).toEqual([{ token: expect.stringMatching(/^\w{20,}$/), newPassword: 'a-brand-new-password-9' }])
    expect(problems).toEqual([])
  })

  it.each([
    ['admin', '/c/nuk/admin/login?redirect=/c/nuk/admin/orders'],
    ['counter', '/c/nuk/counter/sign-in'],
  ])('from the %s sign-in: back to it, and after the emailed link to it again', async (_, signInPage) => {
    const customer = seed.customers.reset
    const { page, problems } = await open(signInPage)
    const here = () => {
      const { pathname, search } = new URL(page.url())
      return decodeURIComponent(pathname + search)
    }
    await page.getByRole('link', { name: 'Forgot password?' }).click()
    await heading(page, 'Forgot your password?').waitFor()
    await page.getByRole('link', { name: 'Back to sign in' }).click()
    await page.getByRole('link', { name: 'Forgot password?' }).waitFor()
    expect(here()).toBe(signInPage)

    await page.getByRole('link', { name: 'Forgot password?' }).click()
    // The sign-in page has an Email field too.
    await heading(page, 'Forgot your password?').waitFor()
    const sentAt = Date.now() - 1000
    await page.getByLabel('Email').fill(customer.email)
    await button(page, 'Send reset link').click()
    await heading(page, 'Check your email').waitFor()
    await page.goto(await mailLink(customer.email, 'identity.reset-password', sentAt), { waitUntil: 'hydration' })
    await heading(page, 'Choose a new password').waitFor()
    await page.route('**/api/auth/reset-password', route => route.fulfill({ json: { status: true } }))
    await page.getByLabel('New password').fill('a-brand-new-password-9')
    await page.getByLabel('New password').press('Enter')
    await page.getByText('Password changed. Sign in with your new password.').waitFor()
    expect(here()).toBe(signInPage)
    // A workspace's sign-in page asks who is signed in: 401 for nobody, which the browser logs.
    expect(problems.filter(problem => !/ 401 .*\/(?:admin|counter)\/me$/.test(problem))).toEqual([])
  })

  it('a link that doesn\'t work, on opening it or on saving, offers a new one', async () => {
    const { page } = await open('/reset-password?error=INVALID_TOKEN')
    await heading(page, 'This link doesn\'t work anymore').waitFor()
    await page.getByRole('link', { name: 'Send a new link' }).click()
    await heading(page, 'Forgot your password?').waitFor()

    await page.goto(url('/reset-password?token=abcdefghijklmnopqrstuvwx'), { waitUntil: 'hydration' })
    await page.route('**/api/auth/reset-password', route => route.fulfill({ status: 400, json: { code: 'INVALID_TOKEN', message: 'Invalid token' } }))
    await page.getByLabel('New password').fill('a-brand-new-password-9')
    await page.getByLabel('New password').press('Enter')
    await heading(page, 'This link doesn\'t work anymore').waitFor()
  })

  it('a temporary password can\'t be kept: the field says so, and the link still takes another one', async () => {
    allowBrowserProblems(/POST \/api\/auth\/reset-password → 400/)
    const staff = seed.customers.temporaryStaff
    const { page } = await open('/forgot-password')
    const sentAt = Date.now() - 1000
    await page.getByLabel('Email').fill(staff.email)
    await button(page, 'Send reset link').click()
    await heading(page, 'Check your email').waitFor()
    await page.goto(await mailLink(staff.email, 'identity.reset-password', sentAt), { waitUntil: 'hydration' })
    const field = page.getByLabel('New password')
    await field.fill(staff.password)
    await field.press('Enter')
    await page.getByText('Choose a password different from the current one').waitFor()
    expect(await field.getAttribute('aria-invalid')).toBe('true')
    await expect.poll(() => field.evaluate(input => input === document.activeElement)).toBe(true)

    // The account stays on its temporary password (other tests use it): only the last answer is mocked.
    let sent: unknown
    await page.route('**/api/auth/reset-password', (route) => {
      sent = route.request().postDataJSON()
      return route.fulfill({ json: { status: true } })
    })
    await field.fill('a-brand-new-password-9')
    await field.press('Enter')
    await page.getByText('Password changed. Sign in with your new password.').waitFor()
    expect(sent).toEqual({ token: expect.stringMatching(/^\w{20,}$/), newPassword: 'a-brand-new-password-9' })
  })

  it('answers the same for an email without an account', async () => {
    const { page } = await open('/forgot-password')
    await page.getByLabel('Email').fill('nobody@example.com')
    await button(page, 'Send reset link').click()
    await page.getByText(/If an account exists for nobody@example\.com/).waitFor()
  })
})

describe('creating an account', () => {
  it('shows the server\'s answer on its field: a breached password, an email already used', async () => {
    const { page, problems } = await open('/sign-up')
    const answers = [
      { status: 400, body: { code: 'PASSWORD_COMPROMISED', message: 'Password is compromised' } },
      { status: 422, body: { code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL', message: 'User already exists' } },
    ]
    await page.route('**/api/auth/sign-up/email', route => route.fulfill({ status: answers[0]!.status, json: answers.shift()!.body }))
    await page.getByLabel('Name').fill('Sokha Chan')
    await page.getByLabel('Email').fill('new@example.com')
    await page.getByLabel('Password', { exact: true }).fill('password123')
    await button(page, 'Create account').click()
    await page.getByText('This password is too common. Choose another one.').waitFor({ timeout: 10000 })
    // The rules' checklist (D210) shows the refusal on its breach line.
    const breachLine = page.getByRole('list', { name: 'Password requirements' }).getByRole('listitem').last()
    await expect.poll(() => breachLine.getAttribute('data-state')).toBe('failed')
    await expect.poll(() => page.getByLabel('Password', { exact: true }).evaluate(el => el === document.activeElement)).toBe(true)
    // Generate (D210) fills the field like typing: shown, ticked, and the refusal cleared.
    await button(page, 'Generate a strong password').click()
    expect(await page.getByLabel('Password', { exact: true }).inputValue()).toMatch(/^[a-km-zA-HJ-NP-Z2-9]{5}(-[a-km-zA-HJ-NP-Z2-9]{5}){3}$/)
    expect(await page.getByLabel('Password', { exact: true }).getAttribute('type')).toBe('text')
    // A generated password is ticked without a lookup.
    await expect.poll(() => breachLine.getAttribute('data-state')).toBe('met')
    // Typing clears the field's error after UForm's debounce; the button moves up then, so wait first.
    await page.getByText('This password is too common. Choose another one.').waitFor({ state: 'hidden', timeout: 5000 })
    await button(page, 'Create account').click()
    await page.getByText('An account with this email already exists. Sign in instead.').waitFor({ timeout: 10000 })
    expect(problems.filter(p => !/status of 4\d\d/.test(p))).toEqual([])
  })

  it('links sign-in and sign-up both ways, keeping where to come back to', async () => {
    const { page } = await open('/sign-in?redirect=/table/abc')
    await page.getByRole('link', { name: 'Create an account' }).click()
    await page.waitForURL(u => u.pathname === '/sign-up' && u.searchParams.get('redirect') === '/table/abc')
    await page.getByRole('link', { name: 'Sign in' }).click()
    await page.waitForURL(u => u.pathname === '/sign-in' && u.searchParams.get('redirect') === '/table/abc')
  })
})

describe('on a phone', () => {
  it('the account pages fill the screen with the action at the bottom; the bottom bar\'s Account opens Sign in (D124, D341)', async () => {
    const { page, problems } = await open('/sign-in', 390)
    const submit = button(page, 'Sign in')
    const box = (await submit.boundingBox())!
    expect(box.y + box.height).toBeGreaterThan(844 - 120)
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await page.getByRole('navigation', { name: 'Cafe' }).getByRole('link', { name: 'Account' }).click()
    await page.getByRole('link', { name: 'Create account' }).waitFor()
    await page.getByRole('link', { name: 'Sign in' }).click()
    await heading(page, 'Sign in').waitFor()
    expect(problems).toEqual([])
  })
})
