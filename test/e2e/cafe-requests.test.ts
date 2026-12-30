import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import * as v from 'valibot'
import type { CafeRequestDetail, CafeRequestSummary, MyCafeRequest } from '../../shared/contracts/cafe-requests'
import { createCafeRequestSchema } from '../../shared/contracts/cafe-requests'
import type { PlatformSession, TenantDetail } from '../../shared/contracts/tenants'
import type { MockHandler } from './support/mock-api'
import { allowBrowserProblems } from './support/browser-problems'
import { failures, loseAnswers, MockFailure, mockApi, setupE2e, toast } from './support/mock-api'
import { FREE_PLAN } from './support/plans'

await setupE2e()

// Cafe requests (D288), against a mocked API: a verified account asks for a cafe from Your cafes,
// sees it waiting and may withdraw it; the platform team approves or rejects it in the console.
// The rules (one at a time, guards, who may) are the server's: cafe-requests.service.test.ts.

const BEA = { id: '0a1b2c3d-0000-4000-8000-0000000000b1', name: 'Bea Brown', email: 'bea@example.com' }

const PENDING: MyCafeRequest = {
  id: 'req-1', cafeName: 'Brown Bean', slug: 'brown-bean', branchName: 'Main branch', timezone: 'Asia/Phnom_Penh',
  contactPhone: '+85512345678', note: null, status: 'pending', message: null, cafe: null,
  createdAt: '2026-11-28T03:00:00.000Z', decidedAt: null, version: 1,
}

async function openYourCafes(handlers: Record<string, MockHandler>, options: { verified?: boolean, path?: string } = {}) {
  const { verified = true, path = '/cafes' } = options
  const page = await createPage()
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width: 390, height: 844 })
  const api = await mockApi(page, {
    'GET /me/cafes': () => [],
    'GET /auth/get-session': () => ({ user: { ...BEA, emailVerified: verified, role: 'user' }, session: { id: 's-1' } }),
    ...handlers,
  })
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, api }
}

async function fillRequest(page: Page) {
  await page.getByLabel('Cafe name').fill('Brown Bean')
  await page.getByText('Address available').waitFor()
  await page.getByRole('textbox', { name: 'Phone' }).fill('012 345 678')
}

describe('asking for a cafe', () => {
  it('Your cafes offers it; the form sends the cafe, its address from the name and the phone as E.164, then shows it waiting', async () => {
    let requests: MyCafeRequest[] = []
    let sent: unknown
    const { page, api } = await openYourCafes({
      'GET /me/cafe-requests': () => requests,
      'GET /me/cafe-requests/slug-availability': ({ url: asked }) => ({ slug: asked.searchParams.get('slug'), available: true }),
      'POST /me/cafe-requests': ({ body }) => {
        sent = body
        requests = [PENDING]
        return PENDING
      },
    })
    await page.getByRole('heading', { name: 'You don\'t have access to a cafe yet' }).waitFor()
    await page.getByRole('link', { name: 'Request a cafe' }).click()
    await page.getByRole('heading', { name: 'Request a cafe' }).waitFor()
    await page.getByLabel('Cafe name').fill('Brown Bean')
    await page.getByText('Address available').waitFor()
    await page.getByRole('textbox', { name: 'Phone' }).fill('012 345 678')
    await page.getByRole('button', { name: 'Send request' }).click()

    await expect.poll(() => new URL(page.url()).pathname).toBe('/cafes')
    expect(sent).toEqual({ cafeName: 'Brown Bean', slug: 'brown-bean', branchName: 'Main branch', timezone: 'Asia/Phnom_Penh', contactPhone: '+85512345678', note: null })
    // The real server takes it: a blank note goes as `null`.
    expect(v.safeParse(createCafeRequestSchema, sent).success).toBe(true)
    await page.getByText('Waiting for review').waitFor()
    await page.getByRole('heading', { name: 'Brown Bean' }).waitFor()
    // One at a time: no second request while this one waits.
    expect(await page.getByRole('link', { name: 'Request a cafe' }).count()).toBe(0)
    expect(api.unhandled).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })

  it('a lost answer: finds the request it sent and shows it waiting, sending the same one', async () => {
    allowBrowserProblems(/POST \/api\/me\/cafe-requests /)
    let again: unknown
    const { page } = await openYourCafes({
      'GET /me/cafe-requests': () => (again ? [PENDING] : []),
      'GET /me/cafe-requests/slug-availability': ({ url: asked }) => ({ slug: asked.searchParams.get('slug'), available: true }),
      'POST /me/cafe-requests': ({ body, headers }) => {
        again = { body, key: headers['idempotency-key'] }
        return PENDING
      },
    }, { path: '/cafes/request' })
    const lost = await loseAnswers(page, '/api/me/cafe-requests', 1)
    await fillRequest(page)
    await page.getByRole('button', { name: 'Send request' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/cafes')
    await page.getByText('Waiting for review').waitFor()
    expect(again).toEqual(lost[0])
  })

  it('no answer twice: says it may have been sent, and the next press finds it; another waiting one keeps its message', async () => {
    allowBrowserProblems(/POST \/api\/me\/cafe-requests /)
    const keys = new Set<string | undefined>()
    let open = true
    const { page } = await openYourCafes({
      'GET /me/cafe-requests': () => [],
      'GET /me/cafe-requests/slug-availability': ({ url: asked }) => ({ slug: asked.searchParams.get('slug'), available: true }),
      'POST /me/cafe-requests': ({ headers }) => {
        keys.add(headers['idempotency-key'])
        if (open) throw new MockFailure(409, 'CAFE_REQUEST_OPEN', 'You already have a request waiting. Withdraw it first to ask again.')
        return PENDING
      },
    }, { path: '/cafes/request' })
    const lost = await loseAnswers(page, '/api/me/cafe-requests', 2)
    await fillRequest(page)
    await page.getByRole('button', { name: 'Send request' }).click()
    await page.getByText('No answer from the server').waitFor()
    await page.getByRole('button', { name: 'Send request' }).click()
    await page.getByText('Withdraw it first to ask again', { exact: false }).first().waitFor()
    open = false
    await page.getByRole('button', { name: 'Send request' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/cafes')
    expect([...keys]).toEqual([lost[0]!.key])
  })

  it('a missing phone is refused on the field, nothing is sent', async () => {
    const { page, api } = await openYourCafes({
      'GET /me/cafe-requests': () => [],
      'GET /me/cafe-requests/slug-availability': ({ url: asked }) => ({ slug: asked.searchParams.get('slug'), available: true }),
    }, { path: '/cafes/request' })
    await page.getByLabel('Cafe name').fill('Brown Bean')
    await page.getByRole('button', { name: 'Send request' }).click()
    await page.getByText('Phone is required').waitFor()
    expect(api.calls).not.toContain('POST /me/cafe-requests')
  })

  it('an unverified email is asked to confirm it first, with no form', async () => {
    const { page } = await openYourCafes({ 'GET /me/cafe-requests': () => [] }, { verified: false, path: '/cafes/request' })
    await page.getByText('Confirm your email first').waitFor()
    expect(await page.getByRole('button', { name: 'Send request' }).count()).toBe(0)
  })

  it('sends the confirmation email again, coming back here, then waits a minute; a failure can be tried again', async () => {
    allowBrowserProblems(/POST \/api\/auth\/send-verification-email → 500/)
    const sent: unknown[] = []
    const { page, api } = await openYourCafes({
      'GET /me/cafe-requests': () => [],
      'POST /auth/send-verification-email': ({ body }) => {
        sent.push(body)
        if (sent.length === 1) throw failures.server()
        return { status: true }
      },
    }, { verified: false, path: '/cafes/request' })
    await page.getByRole('button', { name: 'Resend email' }).click()
    await toast(page, 'Couldn\'t send the email').waitFor()
    await page.getByRole('button', { name: 'Resend email' }).click()
    await toast(page, 'Verification email sent').waitFor()
    expect(sent.at(-1)).toEqual({ email: BEA.email, callbackURL: `/email-verified?${new URLSearchParams({ redirect: '/cafes/request' })}` })
    expect(await page.getByRole('button', { name: /^Resend email in \d+ s$/ }).isDisabled()).toBe(true)
    // A platform page: it never opens a cafe's own account (D221).
    expect(api.calls.filter(call => call.includes('/shop/me'))).toEqual([])
  })

  it('withdraws the waiting request after asking, and may then ask again', async () => {
    let requests: MyCafeRequest[] = [PENDING]
    let body: unknown
    const { page } = await openYourCafes({
      'GET /me/cafe-requests': () => requests,
      'POST /me/cafe-requests/{id}/withdraw': ({ body: sent }) => {
        body = sent
        requests = [{ ...PENDING, status: 'withdrawn', version: 2 }]
        return requests[0]
      },
    }, { path: '/cafes/request' })
    await page.getByRole('link', { name: 'View your request' }).click()
    await page.waitForURL(url('/cafes'))
    await page.getByRole('button', { name: 'Withdraw request' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Withdraw' }).click()
    await page.getByRole('link', { name: 'Request a cafe' }).waitFor()
    expect(body).toEqual({ version: 1 })
    expect(await page.getByText('Waiting for review').count()).toBe(0)
  })

  it('an approved request points the owner to the cafe’s Admin workspace', async () => {
    const cafe = { id: 'cafe-9', name: 'Brown Bean', slug: 'brown-bean' }
    const { page } = await openYourCafes({
      'GET /me/cafes': () => [{ ...cafe, logoUrl: null, status: 'active', workspaces: ['admin', 'counter'] }],
      'GET /me/cafe-requests': () => [{ ...PENDING, status: 'approved', cafe, decidedAt: '2026-11-29T03:00:00.000Z', version: 2 }],
    })
    await page.getByText('Brown Bean was approved').waitFor()
    expect(await page.getByRole('link', { name: 'Admin, Brown Bean' }).getAttribute('href')).toBe('/c/brown-bean/admin')
  })

  it('a rejected request shows the platform team\'s message', async () => {
    const { page } = await openYourCafes({ 'GET /me/cafe-requests': () => [{ ...PENDING, status: 'rejected', message: 'Please send a photo of the shop.', decidedAt: '2026-11-29T03:00:00.000Z', version: 2 }] })
    await page.getByText('Not approved').waitFor()
    await page.getByText('Please send a photo of the shop.').waitFor()
    await page.getByRole('link', { name: 'Request a cafe' }).waitFor()
  })

  it('a signed-out visitor goes to sign in and back to the form', async () => {
    const page = await createPage()
    await mockApi(page, {
      'GET /me/cafe-requests': () => {
        throw failures.unauthorized()
      },
      'GET /auth/get-session': () => null,
    })
    await page.goto(url('/cafes/request'), { waitUntil: 'hydration' })
    await expect.poll(() => new URL(page.url()).pathname).toBe('/sign-in')
    expect(new URL(page.url()).searchParams.get('redirect')).toBe('/cafes/request')
  })
})

// --- The console ---

const SUPERADMIN: PlatformSession = { userId: '0a1b2c3d-0000-4000-8000-0000000000a1', email: 'ops@example.com', name: 'Ops', mustChangePassword: false, twoFactorEnabled: true }

const SUMMARY: CafeRequestSummary = {
  id: 'req-1', cafeName: 'Brown Bean', slug: 'brown-bean', branchName: 'Main branch', timezone: 'Asia/Phnom_Penh',
  status: 'pending', applicant: BEA, createdAt: '2026-11-28T03:00:00.000Z', decidedAt: null, version: 1,
}
const DETAIL: CafeRequestDetail = {
  ...SUMMARY, contactPhone: '+85512345678', note: 'Near the market', decisionReason: null, applicantMessage: null, decidedBy: null,
  cafe: null, applicantEligible: true, applicantCafes: [], slugAvailable: true,
}
const CAFE: TenantDetail = {
  id: 'cafe-9', name: 'Brown Bean', slug: 'brown-bean', status: 'active', suspendedReason: null, createdAt: '2026-11-28T04:00:00.000Z', version: 1,
  usage: { branches: 1, staff: 1, ordersLast30Days: 0, lastOrderAt: null, paidOrdersThisMonth: 0 }, plan: FREE_PLAN, activeOwners: 1,
  owners: [{ ...BEA, banned: false, staffAccess: false }], formerSlugs: [],
  notes: { contactName: 'Bea Brown', contactPhone: '+85512345678', notes: null, version: 1, updatedAt: null }, support: null,
}

async function openConsole(path: string, handlers: Record<string, MockHandler> = {}, width = 1440) {
  const page = await createPage()
  page.setDefaultTimeout(8000)
  await page.setViewportSize({ width, height: 900 })
  const api = await mockApi(page, {
    'GET /platform/me': () => SUPERADMIN,
    'GET /platform/cafe-requests': () => ({ items: [SUMMARY, { ...SUMMARY, id: 'req-2', cafeName: 'Old Tea', slug: 'old-tea', status: 'rejected' }], page: 1, pageSize: 20, total: 2, totalPages: 1 }),
    'GET /platform/cafe-requests/counts': () => ({ pending: 1 }),
    'GET /platform/cafe-requests/{id}': () => DETAIL,
    'GET /platform/tenants/{id}': () => CAFE,
    'GET /platform/activity': () => ({ items: [], page: 1, pageSize: 5, total: 0, totalPages: 1 }),
    ...handlers,
  })
  await page.goto(url(path), { waitUntil: 'hydration' })
  return { page, api }
}

describe('the console\'s requests', () => {
  it('lists them, the waiting count in the navigation, and opens one', async () => {
    const { page } = await openConsole('/platform/requests')
    await page.getByRole('link', { name: /Requests/ }).first().waitFor()
    await page.getByRole('button', { name: /Brown Bean/ }).or(page.getByRole('link', { name: /Brown Bean/ })).first().click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/platform/requests/req-1')
    await page.getByText('Bea Brown (bea@example.com)').waitFor()
    await page.getByText('Near the market').waitFor()
  })

  it('approves after asking, then opens the new cafe', async () => {
    const { page, api } = await openConsole('/platform/requests/req-1', {
      'POST /platform/cafe-requests/{id}/approve': () => ({ request: { ...DETAIL, status: 'approved', version: 2, cafe: { id: CAFE.id, name: CAFE.name, slug: CAFE.slug } }, tenant: CAFE }),
    })
    await page.getByRole('button', { name: 'Approve' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Approve and create cafe' }).click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/platform/cafes/cafe-9')
    expect(api.calls).toContain('POST /platform/cafe-requests/req-1/approve')
  })

  it('says why it can\'t approve while the applicant\'s email is unconfirmed (D316)', async () => {
    const message = 'This person already has an account, but hasn\'t confirmed its email. They must confirm their email first.'
    const { page } = await openConsole('/platform/requests/req-1', {
      'POST /platform/cafe-requests/{id}/approve': () => {
        throw new MockFailure(409, 'EMAIL_NOT_VERIFIED', message, { 'owner.userId': ['They must confirm their email first'] })
      },
    })
    await page.getByRole('button', { name: 'Approve' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Approve and create cafe' }).click()
    await page.getByText(message).first().waitFor()
    expect(new URL(page.url()).pathname).toBe('/platform/requests/req-1')
  })

  it('rejects with a reason and a message to the applicant', async () => {
    let body: unknown
    const { page } = await openConsole('/platform/requests/req-1', {
      'POST /platform/cafe-requests/{id}/reject': ({ body: sent }) => {
        body = sent
        return { ...DETAIL, status: 'rejected', version: 2 }
      },
    })
    await page.getByRole('button', { name: 'Reject' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Reason').fill('Looks like a test')
    await dialog.getByLabel('Message to the applicant').fill('Please add your shop\'s address.')
    await dialog.getByRole('button', { name: 'Reject request' }).click()
    await expect.poll(() => body).toEqual({ version: 1, reason: 'Looks like a test', message: 'Please add your shop\'s address.' })
  })

  describe('a request that changed, or whose answer was lost', () => {
    const OPS = { id: SUPERADMIN.userId, name: SUPERADMIN.name, email: SUPERADMIN.email }
    const ZED = { id: 'ops-2', name: 'Zed', email: 'zed@example.com' }
    const DECIDED = { ...DETAIL, version: 2, decidedAt: '2026-11-29T03:00:00.000Z', slugAvailable: null }
    const APPROVED: CafeRequestDetail = { ...DECIDED, status: 'approved', decidedBy: OPS, cafe: { id: CAFE.id, name: CAFE.name, slug: CAFE.slug } }
    const REJECTED: CafeRequestDetail = { ...DECIDED, status: 'rejected', decidedBy: ZED, decisionReason: 'Spam' }
    const stale = () => new MockFailure(409, 'VERSION_CONFLICT', 'This request was changed by someone else. Reload it and try again.')
    const decided = () => new MockFailure(409, 'INVALID_STATE', 'This request isn\'t waiting any more. Reload it to see what happened.')

    async function approve(page: Page) {
      await page.getByRole('button', { name: 'Approve' }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Approve and create cafe' }).click()
    }

    it('a lost Approve answer: finds its own approval and opens the cafe, sending it once', async () => {
      allowBrowserProblems(/POST \/api\/platform\/cafe-requests\/req-1\/approve /)
      let current: CafeRequestDetail = DETAIL
      const { page, api } = await openConsole('/platform/requests/req-1', { 'GET /platform/cafe-requests/{id}': () => current })
      const lost = await loseAnswers(page, '/api/platform/cafe-requests/req-1/approve', 1)
      await page.getByRole('button', { name: 'Approve' }).waitFor()
      current = APPROVED
      await approve(page)
      await expect.poll(() => new URL(page.url()).pathname).toBe('/platform/cafes/cafe-9')
      expect(lost).toHaveLength(1)
      expect(api.calls).not.toContain('POST /platform/cafe-requests/req-1/approve')
    })

    it('a lost Approve answer while another admin rejected it: says so and shows it rejected', async () => {
      allowBrowserProblems(/POST \/api\/platform\/cafe-requests\/req-1\/approve /)
      let current: CafeRequestDetail = DETAIL
      const { page } = await openConsole('/platform/requests/req-1', { 'GET /platform/cafe-requests/{id}': () => current })
      await loseAnswers(page, '/api/platform/cafe-requests/req-1/approve', 1)
      await page.getByRole('button', { name: 'Approve' }).waitFor()
      current = REJECTED
      await approve(page)
      await page.locator('li', { has: toast(page, 'Could not approve Brown Bean') }).getByText('Zed (zed@example.com) already rejected this request.').waitFor()
      await page.getByText('Rejected', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Approve', exact: true }).waitFor({ state: 'detached' })
    })

    it('withdrawn meanwhile: a refused Approve shows it withdrawn', async () => {
      let current: CafeRequestDetail = DETAIL
      const { page } = await openConsole('/platform/requests/req-1', {
        'GET /platform/cafe-requests/{id}': () => current,
        'POST /platform/cafe-requests/{id}/approve': () => {
          throw decided()
        },
      })
      await page.getByRole('button', { name: 'Approve' }).waitFor()
      current = { ...DETAIL, status: 'withdrawn', version: 2, slugAvailable: null }
      await approve(page)
      await page.getByText('Withdrawn', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Approve', exact: true }).waitFor({ state: 'detached' })
    })

    it('Edit after another admin\'s edit: Reload takes theirs, keeps what was typed, and saves at the new version', async () => {
      let current: CafeRequestDetail = DETAIL
      const sent: unknown[] = []
      const { page } = await openConsole('/platform/requests/req-1', {
        'GET /platform/cafe-requests/{id}': () => current,
        'GET /platform/slug-availability': ({ url: asked }) => ({ slug: asked.searchParams.get('slug'), available: true }),
        'PATCH /platform/cafe-requests/{id}': ({ body }) => {
          sent.push(body)
          if ((body as { version: number }).version !== current.version) throw stale()
          return { ...current, version: current.version + 1 }
        },
      })
      await page.getByRole('button', { name: 'Edit' }).click()
      const dialog = page.getByRole('dialog', { name: 'Edit request' })
      await dialog.getByLabel('Cafe name').fill('Brown Bean Coffee')
      current = { ...DETAIL, branchName: 'Riverside', version: 2 }
      await dialog.getByRole('button', { name: 'Save' }).click()
      await dialog.getByText('Someone else changed this request').waitFor()
      expect(await dialog.getByRole('button', { name: 'Save' }).isDisabled()).toBe(true)
      // The page behind already shows their change.
      await page.getByText('Riverside').first().waitFor({ state: 'attached' })

      await dialog.getByRole('button', { name: 'Reload' }).click()
      await dialog.getByText('Loaded the latest version').waitFor()
      expect(await dialog.getByLabel('Cafe name').inputValue()).toBe('Brown Bean Coffee')
      expect(await dialog.getByLabel('First branch').inputValue()).toBe('Riverside')
      await dialog.getByRole('button', { name: 'Save' }).click()
      await dialog.waitFor({ state: 'detached' })
      expect(sent.at(-1)).toEqual({ version: 2, cafeName: 'Brown Bean Coffee', slug: 'brown-bean', branchName: 'Riverside', timezone: 'Asia/Phnom_Penh' })
    })

    it('Edit after the decision: says who decided and saves nothing more', async () => {
      let current: CafeRequestDetail = DETAIL
      const { page } = await openConsole('/platform/requests/req-1', {
        'GET /platform/cafe-requests/{id}': () => current,
        'GET /platform/slug-availability': ({ url: asked }) => ({ slug: asked.searchParams.get('slug'), available: true }),
        'PATCH /platform/cafe-requests/{id}': () => {
          throw decided()
        },
      })
      await page.getByRole('button', { name: 'Edit' }).click()
      const dialog = page.getByRole('dialog', { name: 'Edit request' })
      await dialog.getByLabel('Cafe name').fill('Brown Bean Coffee')
      current = REJECTED
      await dialog.getByRole('button', { name: 'Save' }).click()
      await dialog.getByText('Zed (zed@example.com) already rejected this request. Your changes can\'t be saved.').waitFor()
      expect(await dialog.getByLabel('Cafe name').inputValue()).toBe('Brown Bean Coffee')
      expect(await dialog.getByRole('button', { name: 'Save' }).isDisabled()).toBe(true)
    })

    it('Reject after an edit: Reload keeps the reason and rejects the new version', async () => {
      let current: CafeRequestDetail = DETAIL
      const sent: unknown[] = []
      const { page } = await openConsole('/platform/requests/req-1', {
        'GET /platform/cafe-requests/{id}': () => current,
        'POST /platform/cafe-requests/{id}/reject': ({ body }) => {
          sent.push(body)
          if ((body as { version: number }).version !== current.version) throw stale()
          return { ...REJECTED, version: 3 }
        },
      })
      await page.getByRole('button', { name: 'Reject' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByLabel('Reason').fill('Looks like a test')
      current = { ...DETAIL, slug: 'bean-two', version: 2 }
      await dialog.getByRole('button', { name: 'Reject request' }).click()
      await dialog.getByRole('button', { name: 'Reload' }).click()
      await dialog.getByText('/c/bean-two', { exact: false }).waitFor()
      await dialog.getByRole('button', { name: 'Reject request' }).click()
      await dialog.waitFor({ state: 'detached' })
      expect(sent).toEqual([1, 2].map(version => ({ version, reason: 'Looks like a test', message: null })))
    })
  })

  it('a taken address: Approve is off and says to edit the request', async () => {
    const { page } = await openConsole('/platform/requests/req-1', { 'GET /platform/cafe-requests/{id}': () => ({ ...DETAIL, slugAvailable: false }) })
    await page.getByText('Edit the request to choose another', { exact: false }).waitFor()
    expect(await page.getByRole('button', { name: 'Approve' }).isDisabled()).toBe(true)
  })

  it('one\'s own request can\'t be decided here', async () => {
    const { page } = await openConsole('/platform/requests/req-1', { 'GET /platform/cafe-requests/{id}': () => ({ ...DETAIL, applicant: { id: SUPERADMIN.userId, name: 'Ops', email: 'ops@example.com' } }) })
    await page.getByText('You can\'t decide your own request', { exact: false }).waitFor()
    for (const name of ['Approve', 'Reject', 'Edit']) expect(await page.getByRole('button', { name }).isDisabled()).toBe(true)
  })
})
