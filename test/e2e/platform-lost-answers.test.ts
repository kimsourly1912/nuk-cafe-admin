import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, it } from 'vitest'
import type { PlatformAccountDetail } from '../../shared/contracts/accounts'
import type { TenantDetail } from '../../shared/contracts/tenants'
import { allowBrowserProblems } from './support/browser-problems'
import type { MockHandler } from './support/mock-api'
import { failures, mockApi, setupE2e, toast } from './support/mock-api'
import { FREE_PLAN } from './support/plans'

await setupE2e()

// The console's changes to a cafe and an account when the answer is lost, or refused because the
// record changed meanwhile (the D318 follow-up): the record is read again and the page says what
// happened, the next try is accepted, and nothing is ever sent again by itself. Mocked API.

const ACCOUNT: PlatformAccountDetail = {
  id: 'acc-1', name: 'Sokha Lead', email: 'sokha@example.com', emailVerified: true, isSuperadmin: false, ownerOf: 0, staffOf: 1, ban: null, endedBan: null,
  createdAt: '2026-10-01T03:00:00.000Z', cafes: [], mustChangePassword: false, twoFactorEnabled: true, activeSessions: 2, lastActiveAt: null, version: 10,
}
const owner = (id: string, name: string) => ({ id, name, email: `${id}@example.com`, banned: false, staffAccess: false })
const CAFE: TenantDetail = {
  id: 'cafe-1', name: 'Brown Bean', slug: 'brown-bean', status: 'active', suspendedReason: null, createdAt: '2026-10-01T03:00:00.000Z', version: 10,
  usage: { branches: 1, staff: 3, ordersLast30Days: 12, lastOrderAt: null, paidOrdersThisMonth: 0 }, plan: FREE_PLAN, formerSlugs: [], notes: { contactName: null, contactPhone: null, notes: null, version: 0, updatedAt: null },
  support: null, owners: [owner('bea', 'Bea Brown'), owner('sok', 'Sok Dara')], activeOwners: 2,
}

const dialog = (page: Page) => page.getByRole('dialog')
/** Opens the dialog with `button`, fills its field, and returns its submit button. */
async function fill(page: Page, button: string, label: string, value: string, submit = button) {
  await page.getByRole('button', { name: button, exact: true }).click()
  await dialog(page).getByLabel(label).fill(value)
  return dialog(page).getByRole('button', { name: submit, exact: true })
}

interface Action<T> {
  name: string
  path: string
  before: T
  /** The record once the change is there. */
  after: Partial<T>
  /** Opens the action up to its last button. */
  open: (page: Page) => Promise<ReturnType<Page['getByRole']>>
  worked: string
  failed: string
  already: string
  notDone: string
  /** The dialog stays open after a failure: the next press is the next try. */
  staysOpen?: boolean
  /** Sends no version: the server never refuses it as out of date. */
  noVersion?: boolean
}

const ACCOUNT_ACTIONS: Action<PlatformAccountDetail>[] = [
  {
    name: 'ban', path: 'ban', before: ACCOUNT, after: { ban: { reason: 'Checked', until: null } }, staysOpen: true,
    open: page => fill(page, 'Ban account', 'Reason', 'Checked'),
    worked: 'Sokha Lead is banned', failed: 'Could not ban Sokha Lead', already: 'Sokha Lead is banned already', notDone: 'Sokha Lead isn\'t banned now',
  },
  {
    name: 'unban', path: 'unban', before: { ...ACCOUNT, ban: { reason: 'Checked', until: null } }, after: { ban: null },
    open: async (page) => {
      await page.getByRole('button', { name: 'Unban', exact: true }).click()
      return dialog(page).getByRole('button', { name: 'Unban', exact: true })
    },
    worked: 'Sokha Lead can sign in again', failed: 'Could not unban Sokha Lead', already: 'Sokha Lead isn\'t banned already', notDone: 'Sokha Lead is still banned now',
  },
  {
    name: 'sign out everywhere', path: 'sign-out', before: ACCOUNT, after: { activeSessions: 0 }, noVersion: true,
    open: async (page) => {
      await page.getByRole('button', { name: 'Sign out everywhere' }).click()
      return dialog(page).getByRole('button', { name: 'Sign out everywhere' })
    },
    worked: 'Sokha Lead is signed out everywhere', failed: 'Could not sign Sokha Lead out', already: '', notDone: 'Sokha Lead is still signed in somewhere now',
  },
  {
    name: 'turn off two-step sign-in', path: 'two-factor-off', before: ACCOUNT, after: { twoFactorEnabled: false }, staysOpen: true,
    open: page => fill(page, 'Turn off two-step sign-in', 'Reason', 'Checked'),
    worked: 'Two-step sign-in is off for Sokha Lead', failed: 'Could not turn off two-step sign-in for Sokha Lead', already: 'Two-step sign-in is off for Sokha Lead already', notDone: 'two-step sign-in is still on for Sokha Lead now',
  },
]
const CAFE_ACTIONS: Action<TenantDetail>[] = [
  {
    name: 'pause', path: 'suspend', before: CAFE, after: { status: 'suspended', suspendedReason: 'Checked' }, staysOpen: true,
    open: page => fill(page, 'Pause cafe', 'Reason', 'Checked'),
    worked: 'Brown Bean is paused', failed: 'Could not pause Brown Bean', already: 'Brown Bean is paused already', notDone: 'Brown Bean isn\'t paused now',
  },
  {
    name: 'resume', path: 'resume', before: { ...CAFE, status: 'suspended', suspendedReason: 'Checked' }, after: { status: 'active', suspendedReason: null },
    open: async (page) => {
      await page.getByRole('button', { name: 'Resume cafe' }).click()
      return dialog(page).getByRole('button', { name: 'Resume', exact: true })
    },
    worked: 'Brown Bean is open again', failed: 'Could not resume Brown Bean', already: 'Brown Bean is open already', notDone: 'Brown Bean is still paused now',
  },
  {
    name: 'change the address', path: 'slug', before: CAFE, after: { slug: 'bean-house', formerSlugs: ['brown-bean'] }, staysOpen: true,
    open: page => fill(page, 'Change', 'New address', 'bean-house', 'Change address'),
    worked: 'Brown Bean moved to /c/bean-house', failed: 'Could not change Brown Bean\'s address', already: 'Brown Bean is at /c/bean-house already', notDone: 'Brown Bean isn\'t at /c/bean-house now',
  },
  {
    name: 'remove an owner', path: 'owners/sok/remove', before: CAFE, after: { owners: [CAFE.owners[0]!], activeOwners: 1 }, staysOpen: true,
    open: async (page) => {
      await page.getByRole('button', { name: 'Actions for Sok Dara' }).click()
      await page.getByRole('menuitem', { name: /Remove owner/ }).click()
      await dialog(page).getByLabel('Reason').fill('Checked')
      return dialog(page).getByRole('button', { name: 'Remove owner', exact: true })
    },
    worked: 'Sok Dara no longer owns Brown Bean', failed: 'Could not remove Sok Dara', already: 'Sok Dara no longer owns Brown Bean already', notDone: 'Sok Dara still owns Brown Bean now',
  },
]

/** The page of the record, whose change the server applies or not, and whose first answer is lost or not. */
async function open<T extends { id: string, version: number }>(kind: 'accounts' | 'tenants', action: Action<T>) {
  let record = action.before
  const sent: number[] = []
  const page = await createPage()
  page.setDefaultTimeout(8000)
  const read: MockHandler = () => record
  await mockApi(page, {
    'GET /platform/me': () => ({ userId: 'super-1', email: 'ops@example.com', name: 'Ops', mustChangePassword: false, twoFactorEnabled: true }),
    'GET /platform/activity': () => ({ items: [], page: 1, pageSize: 20, total: 0, totalPages: 1 }),
    [`GET /platform/${kind}/{id}`]: read,
  })
  const next = { applies: true, answers: true }
  await page.route(address => address.pathname === `/api/platform/${kind}/${record.id}/${action.path}`, async (route) => {
    const { version } = (route.request().postDataJSON() ?? {}) as { version?: number }
    sent.push(version ?? record.version)
    if (version !== undefined && version !== record.version) {
      const refusal = failures.conflict('VERSION_CONFLICT', 'This was changed by someone else. Reload it and try again.')
      return route.fulfill({ status: refusal.status, json: { statusCode: refusal.status, message: refusal.message, data: { code: 'VERSION_CONFLICT', message: refusal.message } } })
    }
    if (next.applies) record = { ...record, ...action.after, version: record.version + 1 }
    if (!next.answers) return route.abort('connectionfailed')
    return route.fulfill({ json: action.path.endsWith('/remove') ? { tenant: record, temporaryPassword: null } : record })
  })
  await page.goto(url(`/platform/${kind === 'accounts' ? 'accounts' : 'cafes'}/${record.id}`), { waitUntil: 'hydration' })
  return { page, sent, next, change: (values: Partial<T>) => (record = { ...record, ...values, version: record.version + 1 }) }
}

const said = (page: Page, title: string, text: string) => page.locator('li', { has: toast(page, title) }).getByText(text).first().waitFor()

function describeActions<T extends { id: string, version: number }>(kind: 'accounts' | 'tenants', actions: Action<T>[]) {
  describe.each(actions)(`${kind}: $name`, (action) => {
    it('the answer was lost but the change is there: says it worked, sent once', async () => {
      allowBrowserProblems(/POST \/api\/platform\//)
      const { page, sent, next } = await open(kind, action)
      next.answers = false
      await (await action.open(page)).click()
      await toast(page, action.worked).waitFor()
      await dialog(page).waitFor({ state: 'detached' })
      expect(sent).toEqual([10])
    })

    it('refused as out of date, or lost on the way: says it isn\'t there, and the next try is accepted', async () => {
      allowBrowserProblems(/POST \/api\/platform\//)
      const { page, sent, next, change } = await open(kind, action)
      Object.assign(next, { applies: false, answers: false })
      const submit = await action.open(page)
      // Something else about the record changed since this page read it.
      change({})
      await submit.click()
      await said(page, action.failed, action.noVersion ? `No answer came, and ${action.notDone}` : `Something else changed meanwhile, and ${action.notDone}`)
      expect(sent).toHaveLength(1)

      Object.assign(next, { applies: true, answers: true })
      await (action.staysOpen ? submit : await action.open(page)).click()
      await toast(page, action.worked).waitFor()
      expect(sent).toEqual([action.noVersion ? 11 : 10, 11])
    })

    it.skipIf(action.noVersion)('refused because it was done already: says so and shows the record as it is', async () => {
      const { page, sent, change } = await open(kind, action)
      const submit = await action.open(page)
      change(action.after)
      await submit.click()
      await said(page, action.failed, action.already)
      expect(sent).toEqual([10])
    })
  })
}

describeActions('accounts', ACCOUNT_ACTIONS)
describeActions('tenants', CAFE_ACTIONS)
