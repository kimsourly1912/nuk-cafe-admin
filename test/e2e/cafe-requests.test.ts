import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import * as v from 'valibot'
import type { CafeRequestDetail, CafeRequestSummary, MyCafeRequest } from '../../shared/contracts/cafe-requests'
import { createCafeRequestSchema } from '../../shared/contracts/cafe-requests'
import type { PlatformSession, TenantDetail } from '../../shared/contracts/tenants'
import type { MockHandler } from './support/mock-api'
import { failures, MockFailure, mockApi, setupE2e } from './support/mock-api'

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
    await page.getByText('request a cafe of your own', { exact: false }).waitFor()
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
    })
    await page.getByRole('button', { name: 'Withdraw request' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'Withdraw' }).click()
    await page.getByRole('link', { name: 'Request a cafe' }).waitFor()
    expect(body).toEqual({ version: 1 })
    expect(await page.getByText('Waiting for review').count()).toBe(0)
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
  usage: { branches: 1, staff: 1, ordersLast30Days: 0, lastOrderAt: null }, activeOwners: 1,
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
