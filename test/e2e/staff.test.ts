import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { CreatedStaff, StaffMember, StaffPasswordReset } from '../../shared/contracts/staff'
import { expectHttpError } from './support/api-errors'
import { allowBrowserProblems } from './support/browser-problems'
import { ADMIN, AIRPORT, failures, goOffline, loseAnswers, MockFailure, mockApi, paginatedHandler, RIVERSIDE, setupE2e, staffOf, stretchedTarget, toast } from './support/mock-api'
import { asNewVisitor } from './support/client-address'
import { e2eDatabase } from './support/database'
import { authPost, signInHttp } from './support/http-auth'

await setupE2e()

const SELF = staffOf(ADMIN.userId, 'alice', { email: ADMIN.email, admin: true, memberships: [] })
// Sophea opened this cafe's counter 2 hours ago (D248); Vanna hasn't since it's recorded.
const SOPHEA = staffOf('staff-2', 'Sophea', { lastActiveAt: new Date(Date.now() - 2 * 3_600_000).toISOString() })
const VANNA = staffOf('staff-3', 'Vanna', {
  memberships: [{ branchId: AIRPORT.id, branchName: AIRPORT.name, role: 'manager' }],
  mustChangePassword: true,
  twoFactorEnabled: true,
})

async function open(rows: StaffMember[] = [SELF, SOPHEA, VANNA], extra: Parameters<typeof mockApi>[1] = {}, width?: number) {
  const page = await createPage()
  if (width) await page.setViewportSize({ width, height: 844 })
  const api = await mockApi(page, {
    'GET /admin/staff': paginatedHandler(rows),
    'GET /admin/branches/options': () => [AIRPORT, RIVERSIDE],
    ...extra,
  })
  await page.goto(url('/c/nuk/admin/staff'), { waitUntil: 'hydration' })
  await page.getByRole('button', { name: 'Sophea', exact: true }).waitFor()
  return { page, api }
}

const row = (page: Page, name: string) => page.getByRole('row').filter({ hasText: name })
/** Opens a person from the table: their name is the record's button (not the whole row, D79). */
const openMember = (page: Page, name: string) => page.getByRole('table').getByRole('button', { name, exact: true }).click()
const writes = (calls: string[]) => calls.filter(c => !c.startsWith('GET'))

async function rowAction(page: Page, name: string, action: string) {
  await page.getByRole('button', { name: `Actions for ${name}`, exact: true }).click()
  return page.getByRole('menuitem', { name: action })
}

describe('staff list', () => {
  it('shows who has which access, marks you and temporary passwords', async () => {
    const { page } = await open()
    await row(page, 'alice').getByText('(you)').waitFor()
    await row(page, 'alice').getByText('Admin', { exact: true }).waitFor()
    await row(page, 'Sophea').getByText('Staff at Riverside').waitFor()
    await row(page, 'Vanna').getByText('Manager at Airport').waitFor()
    await row(page, 'Vanna').getByText('Temporary password').waitFor()
    expect(await row(page, 'Sophea').getByText('Temporary password').count()).toBe(0)
  })

  it('shows who signs in with two-step sign-in (D242)', async () => {
    const { page } = await open()
    await page.getByRole('columnheader', { name: 'Two-step' }).waitFor()
    await row(page, 'Vanna').getByText('On', { exact: true }).waitFor()
    await row(page, 'Sophea').getByText('Off', { exact: true }).waitFor()
  })

  it('shows when each person last opened this cafe\'s admin or counter (D248)', async () => {
    const { page } = await open()
    await page.getByRole('columnheader', { name: 'Last active here' }).waitFor()
    await row(page, 'Sophea').getByText('2 hours ago', { exact: true }).waitFor()
    await row(page, 'Vanna').getByText('Not yet', { exact: true }).waitFor()
  })

  it('filters by role and branch through the URL and the API', async () => {
    const { page, api } = await open()
    await page.getByRole('combobox', { name: 'Role' }).click()
    await page.getByRole('option', { name: 'Manager' }).click()
    await expect.poll(() => api.calls.filter(c => c === 'GET /admin/staff').length).toBeGreaterThan(1)
    await expect.poll(() => new URL(page.url()).searchParams.get('role')).toBe('manager')
  })

  it('won\'t let you disable yourself', async () => {
    const { page } = await open()
    const item = await rowAction(page, 'alice', 'Disable')
    await expect.poll(() => item.getAttribute('data-disabled')).not.toBeNull()
  })
})

describe('adding staff', () => {
  it('creates an account with a branch role and shows the temporary password once', async () => {
    let sent: unknown
    const { page, api } = await open(undefined, {
      'POST /admin/staff': ({ body }) => {
        sent = body
        return { staff: staffOf('staff-9', 'Dara', { email: 'dara@example.com', mustChangePassword: true }), temporaryPassword: 'Hq7x-3mPa-kR9t-Wz2c', passwordLost: false }
      },
    })
    await page.getByRole('button', { name: 'Add staff member' }).first().click()
    const form = page.getByRole('dialog', { name: 'Add staff member' })
    await form.getByLabel('Name', { exact: true }).fill('Dara')
    await form.getByLabel(/^Email/).fill(' Dara@Example.com ')
    // Nuxt UI names each role card with its title and description.
    // Staff by default; one role for the ticked branches.
    await expect.poll(() => form.getByRole('radio', { name: /^Staff\b/ }).isChecked()).toBe(true)
    await form.getByRole('radio', { name: /^Manager\b/ }).click()
    await form.getByRole('checkbox', { name: AIRPORT.name }).check()
    await form.getByRole('button', { name: 'Add', exact: true }).click()

    const passwordModal = page.getByRole('dialog', { name: 'Temporary password' })
    await passwordModal.getByTestId('temporary-password').filter({ hasText: 'Hq7x-3mPa-kR9t-Wz2c' }).waitFor()
    await toast(page, 'Account for Dara created').waitFor()
    expect(sent).toEqual({ name: 'Dara', email: 'dara@example.com', admin: false, memberships: [{ branchId: AIRPORT.id, role: 'manager' }] })
    await passwordModal.getByRole('button', { name: 'Done' }).click()
    await passwordModal.waitFor({ state: 'hidden' })
    expect(writes(api.calls)).toEqual(['POST /admin/staff'])
  })

  it('says an existing account must confirm its email first, and keeps the form (D316)', async () => {
    const message = 'This person already has an account, but hasn\'t confirmed its email. They must confirm their email first: “Forgot password?” on the customer sign-in page does it.'
    const { page, api } = await open(undefined, {
      'POST /admin/staff': () => {
        throw new MockFailure(409, 'EMAIL_NOT_VERIFIED', message, { email: ['They must confirm their email first'] })
      },
    })
    await page.getByRole('button', { name: 'Add staff member' }).first().click()
    const form = page.getByRole('dialog', { name: 'Add staff member' })
    await form.getByText('They must have confirmed the email first.').waitFor()
    await form.getByLabel('Name', { exact: true }).fill('Dara')
    await form.getByLabel(/^Email/).fill('dara@example.com')
    await form.getByRole('checkbox', { name: AIRPORT.name }).check()
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    await page.locator('li', { has: toast(page, 'Could not add dara@example.com') }).getByText(message).waitFor()
    expect(await form.getByLabel(/^Email/).inputValue()).toBe('dara@example.com')
    expect(writes(api.calls)).toEqual(['POST /admin/staff'])
  })

  async function fillDara(page: Page) {
    await page.getByRole('button', { name: 'Add staff member' }).first().click()
    const form = page.getByRole('dialog', { name: 'Add staff member' })
    await form.getByLabel('Name', { exact: true }).fill('Dara')
    await form.getByLabel(/^Email/).fill('dara@example.com')
    await form.getByRole('checkbox', { name: AIRPORT.name }).check()
    return form
  }

  it('a lost answer: checks what was saved, shows the person in the list and leads to a new password', async () => {
    allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/staff /)
    const dara = staffOf('staff-9', 'Dara', { email: 'dara@example.com', mustChangePassword: true })
    let lost: Awaited<ReturnType<typeof loseAnswers>> = []
    let again: unknown
    const { page } = await open(undefined, {
      'GET /admin/staff': paginatedHandler(() => (lost.length ? [SELF, SOPHEA, VANNA, dara] : [SELF, SOPHEA, VANNA])),
      'POST /admin/staff': ({ body, headers }) => {
        again = { body, key: headers['idempotency-key'] }
        return { staff: dara, temporaryPassword: null, passwordLost: true } satisfies CreatedStaff
      },
      'POST /admin/staff/{id}/reset-password': () => ({ staff: { ...dara, version: dara.version + 1 }, temporaryPassword: 'Rt4k-9pQx-M2wz-7hNc' }) satisfies StaffPasswordReset,
    })
    lost = await loseAnswers(page, '/api/c/nuk/admin/staff', 1)
    const form = await fillDara(page)
    await form.getByRole('button', { name: 'Add', exact: true }).click()

    const added = page.getByRole('dialog', { name: 'Dara was added' })
    await added.getByText('The temporary password can\'t be shown').waitFor()
    expect(again).toEqual(lost[0])
    await form.waitFor({ state: 'detached' })
    // Not by role: the page behind an open modal is hidden from it.
    await page.locator('tr', { hasText: 'dara@example.com' }).waitFor()
    await added.getByRole('button', { name: 'Reset password' }).click()
    await page.getByRole('dialog', { name: 'Reset Dara\'s password?' }).or(page.getByRole('alertdialog')).getByRole('button', { name: 'Reset password' }).click()
    await page.getByTestId('temporary-password').filter({ hasText: 'Rt4k-9pQx-M2wz-7hNc' }).waitFor()
    await added.waitFor({ state: 'detached' })
  })

  it('no answer at all: says so, reads the list again, and finds an earlier try saved with other values', async () => {
    allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/staff /)
    const dara = staffOf('staff-9', 'Dara', { email: 'dara@example.com', mustChangePassword: true })
    let lost: Awaited<ReturnType<typeof loseAnswers>> = []
    const { page, api } = await open(undefined, {
      'POST /admin/staff': ({ body, headers }) => {
        // As the server: the key belongs to the request it was first saved with.
        if (headers['idempotency-key'] !== lost[0]!.key || JSON.stringify(body) !== JSON.stringify(lost[0]!.body)) throw new MockFailure(422, 'IDEMPOTENCY_MISMATCH', 'This request reuses the key of a different request. Start the action again.')
        return { staff: dara, temporaryPassword: null, passwordLost: true } satisfies CreatedStaff
      },
    })
    lost = await loseAnswers(page, '/api/c/nuk/admin/staff', 2)
    const reads = () => api.calls.filter(call => call === 'GET /admin/staff').length
    const before = reads()
    const form = await fillDara(page)
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    await form.getByText('No answer from the server').waitFor()
    await expect.poll(reads).toBeGreaterThan(before)
    expect(lost).toEqual([lost[0], lost[0]])

    await form.getByLabel('Name', { exact: true }).fill('Dara Sok')
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    const added = page.getByRole('dialog', { name: 'Your first try was saved' })
    await added.getByText('dara@example.com').waitFor()
    await added.getByText('nobody else was added', { exact: false }).waitFor()
  })

  it('needs a branch before sending anything', async () => {
    const { page, api } = await open()
    await page.getByRole('button', { name: 'Add staff member' }).first().click()
    const form = page.getByRole('dialog', { name: 'Add staff member' })
    await form.getByLabel('Name', { exact: true }).fill('Dara')
    await form.getByLabel(/^Email/).fill('dara@example.com')
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    await form.getByText('Pick at least one branch').waitFor()
    expect(writes(api.calls)).toEqual([])
  })

  it('hides the branches for an admin, and offers a role per branch', async () => {
    let sent: unknown
    const { page } = await open(undefined, {
      'POST /admin/staff': ({ body }) => {
        sent = body
        return { staff: staffOf('staff-9', 'Dara'), temporaryPassword: null, passwordLost: false }
      },
    })
    await page.getByRole('button', { name: 'Add staff member' }).first().click()
    const form = page.getByRole('dialog', { name: 'Add staff member' })
    await form.getByLabel('Name', { exact: true }).fill('Dara')
    await form.getByLabel(/^Email/).fill('dara@example.com')
    await form.getByRole('checkbox', { name: RIVERSIDE.name }).check()
    await form.getByRole('radio', { name: /^Admin\b/ }).click()
    await form.getByText('Branches', { exact: true }).waitFor({ state: 'hidden' })
    // Into "different per branch": the ticked branch is its first row, at the role it had.
    await form.getByRole('radio', { name: 'Different per branch' }).click()
    await form.getByRole('button', { name: 'Add branch' }).click()
    await form.getByRole('combobox', { name: 'Role at branch 2' }).click()
    await page.getByRole('option', { name: 'Manager' }).click()
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    await toast(page, 'Dara already had an account and now has staff access').waitFor()
    expect(sent).toEqual({
      name: 'Dara',
      email: 'dara@example.com',
      admin: false,
      memberships: [{ branchId: RIVERSIDE.id, role: 'staff' }, { branchId: AIRPORT.id, role: 'manager' }],
    })
  })

  it('says when an existing account got the access (no temporary password)', async () => {
    const { page } = await open(undefined, {
      'POST /admin/staff': () => ({ staff: staffOf('staff-9', 'Dara', { admin: true, memberships: [] }), temporaryPassword: null, passwordLost: false }),
    })
    await page.getByRole('button', { name: 'Add staff member' }).first().click()
    const form = page.getByRole('dialog', { name: 'Add staff member' })
    await form.getByLabel('Name', { exact: true }).fill('Dara')
    await form.getByLabel(/^Email/).fill('dara@example.com')
    await form.getByRole('radio', { name: /^Admin\b/ }).click()
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    await toast(page, 'Dara already had an account and now has staff access').waitFor()
    expect(await page.getByRole('dialog', { name: 'Temporary password' }).count()).toBe(0)
  })
})

describe('changing access', () => {
  it('checks a lost save reply by person and refreshes without a second write', async () => {
    allowBrowserProblems(/PATCH \/api\/c\/nuk\/admin\/staff\/staff-2 → 500/)
    const saved = { ...SOPHEA, version: SOPHEA.version + 1, admin: true, memberships: [] }
    let current: StaffMember = SOPHEA
    const { page, api } = await open(undefined, {
      'GET /admin/staff': paginatedHandler(() => [current]),
      'GET /admin/staff/{id}': () => current,
      'PATCH /admin/staff/{id}': () => {
        current = saved
        throw failures.server()
      },
    })
    await openMember(page, 'Sophea')
    const form = page.getByRole('dialog', { name: 'Access of Sophea' })
    await form.getByRole('radio', { name: /^Admin\b/ }).click()
    await form.getByRole('button', { name: 'Save' }).click()
    await form.waitFor({ state: 'detached' })
    await row(page, 'Sophea').getByText('Admin', { exact: true }).waitFor()
    expect(writes(api.calls)).toEqual(['PATCH /admin/staff/staff-2'])
  })

  it('keeps the draft and requires review before using a newer version', async () => {
    const other = { ...VANNA, id: SOPHEA.id, name: SOPHEA.name, version: SOPHEA.version + 1 }
    const versions: number[] = []
    const { page } = await open(undefined, {
      'GET /admin/staff/{id}': () => other,
      'PATCH /admin/staff/{id}': ({ body }) => {
        versions.push((body as { version: number }).version)
        if (versions.length === 1) throw failures.conflict('VERSION_CONFLICT', 'Access changed')
        return { ...other, admin: true, memberships: [] }
      },
    })
    await openMember(page, 'Sophea')
    const form = page.getByRole('dialog', { name: 'Access of Sophea' })
    const admin = form.getByRole('radio', { name: /^Admin\b/ })
    await admin.click()
    const save = form.getByRole('button', { name: 'Save', exact: true })
    await save.click()
    const reload = form.getByRole('button', { name: 'Reload saved access' })
    await reload.waitFor()
    expect(await save.isDisabled()).toBe(true)
    await reload.click()
    await form.getByText(/Saved access: Manager at Airport/).waitFor()
    expect(await admin.isChecked()).toBe(true)
    await save.click()
    await form.waitFor({ state: 'detached' })
    expect(versions).toEqual([SOPHEA.version, other.version])
  })

  it('keeps Save disabled when only the choice of controls changes', async () => {
    const { page, api } = await open()
    await openMember(page, 'Sophea')
    const form = page.getByRole('dialog', { name: 'Access of Sophea' })
    await form.getByRole('radio', { name: 'Different per branch' }).click()
    const save = form.getByRole('button', { name: 'Save', exact: true })
    expect(await save.isDisabled()).toBe(true)
    await page.keyboard.press('Control+Enter')
    await form.getByRole('radio', { name: /^Manager\b/ }).click()
    expect(await save.isEnabled()).toBe(true)
    expect(writes(api.calls)).toEqual([])
  })

  it('replaces the roles, with the version the form opened', async () => {
    let sent: unknown
    const { page } = await open(undefined, {
      'PATCH /admin/staff/{id}': ({ body }) => {
        sent = body
        return { ...SOPHEA, admin: true }
      },
    })
    await openMember(page, 'Sophea')
    const form = page.getByRole('dialog', { name: 'Access of Sophea' })
    // Each branch named by its own label, ticked or not.
    await expect.poll(() => form.getByRole('checkbox', { name: RIVERSIDE.name }).isChecked()).toBe(true)
    expect(await form.getByRole('checkbox', { name: AIRPORT.name }).isChecked()).toBe(false)
    await form.getByRole('radio', { name: /^Admin\b/ }).click()
    await form.getByRole('button', { name: 'Save' }).click()
    await toast(page, 'Access of Sophea updated').waitFor()
    expect(sent).toEqual({ version: SOPHEA.version, admin: true, memberships: [] })
  })

  it('won\'t let you remove your own admin role', async () => {
    const { page } = await open()
    await openMember(page, 'alice')
    const form = page.getByRole('dialog', { name: 'Access of alice' })
    await expect.poll(() => form.getByRole('radio', { name: /^Staff\b/ }).isDisabled()).toBe(true)
    await form.getByText('You can\'t remove your own admin role.').waitFor()
  })
})

describe('disabling', () => {
  it('keeps the row and reports failure when disable and its check both fail', async () => {
    allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/staff\/staff-2\/disable → 500/, /GET \/api\/c\/nuk\/admin\/staff\/staff-2 → 500/)
    const { page, api } = await open(undefined, {
      'GET /admin/staff/{id}': () => {
        throw failures.server()
      },
      'POST /admin/staff/{id}/disable': () => {
        throw failures.server()
      },
    })
    await (await rowAction(page, 'Sophea', 'Disable')).click()
    await page.getByRole('button', { name: 'Disable', exact: true }).click()
    await toast(page, 'Could not disable Sophea').waitFor()
    await expect.poll(() => api.calls.filter(call => call === 'GET /admin/staff').length).toBeGreaterThan(1)
    // The request starts while the confirmation dialog is still closing. Wait for the
    // refreshed table to be accessible again, then check the actual role on the row.
    await row(page, 'Sophea').getByText('Staff at Riverside', { exact: true }).waitFor()
    expect(api.calls.filter(call => call === 'GET /admin/staff/staff-2')).toHaveLength(1)
    expect(writes(api.calls)).toEqual(['POST /admin/staff/staff-2/disable'])
  })

  it('confirms a lost disable reply only when the person is gone', async () => {
    allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/staff\/staff-2\/disable → 500/)
    let disabled = false
    const { page, api } = await open(undefined, {
      'GET /admin/staff': paginatedHandler(() => disabled ? [SELF] : [SELF, SOPHEA]),
      'GET /admin/staff/{id}': () => {
        if (disabled) throw failures.notFound('This staff member was not found.')
        return SOPHEA
      },
      'POST /admin/staff/{id}/disable': () => {
        disabled = true
        throw failures.server()
      },
    })
    await (await rowAction(page, 'Sophea', 'Disable')).click()
    await page.getByRole('button', { name: 'Disable', exact: true }).click()
    await toast(page, 'Sophea no longer has staff access').waitFor()
    await row(page, 'Sophea').waitFor({ state: 'detached' })
    expect(writes(api.calls)).toEqual(['POST /admin/staff/staff-2/disable'])
  })

  it('asks first, then takes the person off the list', async () => {
    // Like the server: a disabled person has no access, so the list no longer includes them.
    const disabled = new Set<string>()
    const { page, api } = await open(undefined, {
      'GET /admin/staff': paginatedHandler(() => [SELF, SOPHEA, VANNA].filter(m => !disabled.has(m.id))),
      'POST /admin/staff/{id}/disable': ({ url }) => {
        disabled.add(url.pathname.split('/').at(-2)!)
        return null
      },
    })
    await (await rowAction(page, 'Sophea', 'Disable')).click()
    const dialog = page.getByRole('alertdialog').or(page.getByRole('dialog'))
    await dialog.getByText('Their account keeps working as a customer', { exact: false }).waitFor()
    await dialog.getByRole('button', { name: 'Disable' }).click()

    await toast(page, 'Sophea no longer has staff access').waitFor()
    expect(writes(api.calls)).toEqual(['POST /admin/staff/staff-2/disable'])
    await row(page, 'Sophea').waitFor({ state: 'detached' })
  })
})

describe('resetting a password (step 10.1, D115)', () => {
  it('asks first, sends the version, then shows the new temporary password once', async () => {
    let sent: unknown
    const { page, api } = await open(undefined, {
      'POST /admin/staff/{id}/reset-password': ({ body }) => {
        sent = body
        return { staff: { ...SOPHEA, mustChangePassword: true, version: SOPHEA.version + 1 }, temporaryPassword: 'Rt4k-9pQx-M2wz-7hNc' }
      },
    })
    await (await rowAction(page, 'Sophea', 'Reset password')).click()
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'))
    await confirm.getByText('Their current password stops working', { exact: false }).waitFor()
    await confirm.getByRole('button', { name: 'Reset password' }).click()

    const shown = page.getByRole('dialog', { name: 'Temporary password' })
    await shown.getByTestId('temporary-password').filter({ hasText: 'Rt4k-9pQx-M2wz-7hNc' }).waitFor()
    await shown.getByText('Their old password no longer works', { exact: false }).waitFor()
    expect(sent).toEqual({ version: SOPHEA.version })
    expect(writes(api.calls)).toEqual(['POST /admin/staff/staff-2/reset-password'])
    await shown.getByRole('button', { name: 'Done' }).click()
    await shown.waitFor({ state: 'detached' })
  })

  it('a lost answer: says the password may have changed, reads the list again, and another reset is accepted', async () => {
    allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/staff\/staff-2\/reset-password /)
    let sophea: StaffMember = SOPHEA
    const sent: unknown[] = []
    const { page } = await open(undefined, {
      'GET /admin/staff': paginatedHandler(() => [SELF, sophea, VANNA]),
      'POST /admin/staff/{id}/reset-password': ({ body }) => {
        sent.push(body)
        // As the server: only at the version saved last.
        if ((body as { version: number }).version !== sophea.version) throw failures.conflict('VERSION_CONFLICT', 'This staff member was changed by someone else.')
        sophea = { ...sophea, version: sophea.version + 1 }
        return { staff: sophea, temporaryPassword: 'Rt4k-9pQx-M2wz-7hNc' } satisfies StaffPasswordReset
      },
    })
    const reset = async () => {
      await (await rowAction(page, 'Sophea', 'Reset password')).click()
      await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Reset password' }).click()
    }
    const lost = await loseAnswers(page, '/api/c/nuk/admin/staff/staff-2/reset-password', 1)
    await row(page, 'Sophea').waitFor()
    // Saved, though the answer is lost.
    sophea = { ...SOPHEA, mustChangePassword: true, version: SOPHEA.version + 1 }
    await reset()
    await page.locator('li', { has: toast(page, 'Could not reset Sophea\'s password') }).getByText('The password may have been changed. Resetting it again gives a new one.').waitFor()
    await row(page, 'Sophea').getByText('Temporary password').waitFor()
    expect(lost.map(request => request.body)).toEqual([{ version: SOPHEA.version }])
    // Never sent again by itself.
    expect(sent).toEqual([])

    await reset()
    await page.getByTestId('temporary-password').filter({ hasText: 'Rt4k-9pQx-M2wz-7hNc' }).waitFor()
    expect(sent).toEqual([{ version: SOPHEA.version + 1 }])
  })

  it('changed by someone else: says so the same way, and the next reset is accepted', async () => {
    allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/staff\/staff-2\/reset-password → 409/)
    const theirs = { ...SOPHEA, mustChangePassword: true, version: SOPHEA.version + 5 }
    let current: StaffMember = SOPHEA
    const sent: unknown[] = []
    const { page } = await open(undefined, {
      'GET /admin/staff': paginatedHandler(() => [SELF, current, VANNA]),
      'POST /admin/staff/{id}/reset-password': ({ body }) => {
        sent.push(body)
        current = theirs
        if (sent.length === 1) throw failures.conflict('VERSION_CONFLICT', 'This staff member was changed by someone else.')
        return { staff: theirs, temporaryPassword: 'Rt4k-9pQx-M2wz-7hNc' } satisfies StaffPasswordReset
      },
    })
    for (const shown of ['toast', 'password']) {
      await (await rowAction(page, 'Sophea', 'Reset password')).click()
      await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Reset password' }).click()
      if (shown === 'password') continue
      await page.locator('li', { has: toast(page, 'Could not reset Sophea\'s password') }).getByText('The password may have been changed', { exact: false }).waitFor()
      await row(page, 'Sophea').getByText('Temporary password').waitFor()
    }
    await page.getByTestId('temporary-password').waitFor()
    expect(sent).toEqual([{ version: SOPHEA.version }, { version: theirs.version }])
  })

  it('from the "was added" dialog too: a lost answer there, then the current version', async () => {
    allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/staff\/staff-9\/reset-password /)
    const dara = staffOf('staff-9', 'Dara', { email: 'dara@example.com', mustChangePassword: true })
    let sent: unknown
    const { page } = await open(undefined, {
      'POST /admin/staff': () => ({ staff: dara, temporaryPassword: null, passwordLost: true }) satisfies CreatedStaff,
      'GET /admin/staff/{id}': () => ({ ...dara, version: dara.version + 1 }),
      'POST /admin/staff/{id}/reset-password': ({ body }) => {
        sent = body
        return { staff: dara, temporaryPassword: 'Rt4k-9pQx-M2wz-7hNc' } satisfies StaffPasswordReset
      },
    })
    const lost = await loseAnswers(page, '/api/c/nuk/admin/staff/staff-9/reset-password', 1)
    await page.getByRole('button', { name: 'Add staff member' }).first().click()
    const form = page.getByRole('dialog', { name: 'Add staff member' })
    await form.getByLabel('Name', { exact: true }).fill('Dara')
    await form.getByLabel(/^Email/).fill('dara@example.com')
    await form.getByRole('checkbox', { name: AIRPORT.name }).check()
    await form.getByRole('button', { name: 'Add', exact: true }).click()
    const added = page.getByRole('dialog', { name: 'Dara was added' })
    const reset = async () => {
      await added.getByRole('button', { name: 'Reset password' }).click()
      await page.getByRole('dialog', { name: 'Reset Dara\'s password?' }).or(page.getByRole('alertdialog')).getByRole('button', { name: 'Reset password' }).click()
    }
    await reset()
    await added.getByText('The password may have been changed. Resetting it again gives a new one.').waitFor()
    expect(lost.map(request => request.body)).toEqual([{ version: dara.version }])
    expect(sent).toBeUndefined()
    await reset()
    await page.getByTestId('temporary-password').filter({ hasText: 'Rt4k-9pQx-M2wz-7hNc' }).waitFor()
    expect(sent).toEqual({ version: dara.version + 1 })
  })

  it('cancelling the question sends nothing', async () => {
    const { page, api } = await open()
    await (await rowAction(page, 'Sophea', 'Reset password')).click()
    const confirm = page.getByRole('alertdialog').or(page.getByRole('dialog'))
    await confirm.getByRole('button', { name: 'Cancel' }).click()
    await confirm.waitFor({ state: 'detached' })
    expect(writes(api.calls)).toEqual([])
  })

  it.each([undefined, 390])('doesn\'t offer it once the person confirmed their email, and says what they do (width %s, D331)', async (width) => {
    const { page, api } = await open([SELF, { ...SOPHEA, awaitingConfirmation: false }, VANNA], {}, width)
    const item = await rowAction(page, 'Sophea', 'Reset password')
    await expect.poll(() => item.getAttribute('data-disabled')).not.toBeNull()
    await item.getByText('They confirmed their email, so they reset it themselves: “Forgot password?” on the customer sign-in page').waitFor()
    expect(writes(api.calls)).toEqual([])
  })

  it('asks for the admin\'s own password first, then sends the same reset once more (D246)', async () => {
    let confirmed = false
    const { page, api } = await open(undefined, {
      'POST /admin/staff/{id}/reset-password': () => {
        if (!confirmed) throw new MockFailure(403, 'CONFIRMATION_REQUIRED', 'Confirm it\'s you: enter your password to make this change.')
        return { staff: { ...SOPHEA, version: SOPHEA.version + 1 }, temporaryPassword: 'Rt4k-9pQx-M2wz-7hNc' } satisfies StaffPasswordReset
      },
      'POST /me/confirm': () => {
        confirmed = true
        return { confirmedUntil: new Date(Date.now() + 15 * 60_000).toISOString() }
      },
    })
    allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/staff\/staff-2\/reset-password → 403/)
    await (await rowAction(page, 'Sophea', 'Reset password')).click()
    await page.getByRole('alertdialog').or(page.getByRole('dialog')).getByRole('button', { name: 'Reset password' }).click()
    const confirm = page.getByRole('dialog', { name: 'Confirm it\'s you' })
    await confirm.getByLabel('Your password').fill('the admin password')
    await confirm.getByRole('button', { name: 'Confirm' }).click()
    await page.getByText('Rt4k-9pQx-M2wz-7hNc').waitFor()
    expect(writes(api.calls)).toEqual(['POST /admin/staff/staff-2/reset-password', 'POST /me/confirm', 'POST /admin/staff/staff-2/reset-password'])
  })

  it.each([undefined, 390])('doesn\'t offer it for an account the person already had, and says what they do (width %s, D316)', async (width) => {
    const { page, api } = await open([SELF, { ...SOPHEA, createdHere: false, awaitingConfirmation: false }, VANNA], {}, width)
    const item = await rowAction(page, 'Sophea', 'Reset password')
    await expect.poll(() => item.getAttribute('data-disabled')).not.toBeNull()
    await item.getByText('They reset it themselves: “Forgot password?” on the customer sign-in page').waitFor()
    expect(writes(api.calls)).toEqual([])
  })

  it('won\'t reset your own (Change password is in your account menu)', async () => {
    const { page } = await open()
    const item = await rowAction(page, 'alice', 'Reset password')
    await expect.poll(() => item.getAttribute('data-disabled')).not.toBeNull()
    await item.getByText('Use Change password in your account menu').waitFor()
  })
})

describe('staff on a phone', () => {
  const MANY = Array.from({ length: 45 }, (_, i) => staffOf(`staff-${i + 10}`, `Person ${i + 1}`))

  for (const width of [320, 390]) {
    it(`shows rows instead of a table, and nothing scrolls sideways at ${width}px`, async () => {
      const { page } = await open([SELF, SOPHEA, VANNA, ...MANY], {}, width)
      expect(await page.getByRole('table').count()).toBe(0)
      const list = page.getByRole('list', { name: 'Staff' })
      await list.getByRole('button', { name: 'Vanna', exact: true }).waitFor()
      await list.getByText('Manager at Airport').waitFor()
      await list.getByText('Temporary password').waitFor()
      // Two-step sign-in only where it's on.
      expect(await list.getByText('Two-step sign-in').count()).toBe(1)
      await list.getByText('Last active here: 2 hours ago').waitFor()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
      // The toolbar wraps instead of scrolling: search on its own row, the filters below
      const toolbar = page.getByPlaceholder('Search name or email…').locator('xpath=ancestor::*[contains(@class, "border-b")][1]')
      expect(await toolbar.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true)
      const search = (await page.getByPlaceholder('Search name or email…').boundingBox())!
      const role = (await page.getByRole('combobox', { name: 'Role' }).boundingBox())!
      expect(role.y).toBeGreaterThan(search.y)
      // Pagination fits too
      await page.getByRole('navigation').last().scrollIntoViewIfNeeded()
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    })
  }

  it('opens a person from their row (a large target), full screen, with the actions beside the row (not inside it)', async () => {
    const { page } = await open(undefined, {}, 390)
    const target = page.getByRole('button', { name: 'Sophea', exact: true })
    const actions = page.getByRole('button', { name: 'Actions for Sophea', exact: true })
    expect(await actions.evaluate(el => el.parentElement?.closest('button, a') === null)).toBe(true)
    const [targetBox, actionsBox] = [await stretchedTarget(target), (await actions.boundingBox())!]
    expect(targetBox.height).toBeGreaterThanOrEqual(44)
    expect(targetBox.reaches).toBe(true)
    expect(actionsBox.width).toBeGreaterThanOrEqual(24)
    expect(actionsBox.x).toBeGreaterThanOrEqual(targetBox.x + targetBox.width)

    await target.click()
    const form = page.getByRole('dialog', { name: 'Access of Sophea' })
    await form.getByRole('radio', { name: /^Admin\b/ }).waitFor()
    await expect.poll(async () => Math.round((await form.boundingBox())!.width)).toBe(390)
  })

  it('offers the same actions from the row menu as on a desktop', async () => {
    const { page } = await open(undefined, {}, 390)
    const item = await rowAction(page, 'alice', 'Disable')
    await expect.poll(() => item.getAttribute('data-disabled')).not.toBeNull()
    await page.getByRole('menuitem', { name: 'Edit access' }).click()
    await page.getByRole('dialog', { name: 'Access of alice' }).waitFor()
  })
})

describe('accessibility', () => {
  const axeSource = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8')
  async function axeFindings(page: Page): Promise<string[]> {
    await page.evaluate(axeSource)
    return page.evaluate(async () => {
      const axe = (window as unknown as { axe: { run: (context: Document, options: unknown) => Promise<{ violations: { id: string, nodes: { target: string[] }[] }[] }> } }).axe
      // Entrance fades (D263) would be measured half-transparent: let finite animations finish.
      await Promise.all(document.getAnimations().filter(a => Number.isFinite(Number(a.effect?.getComputedTiming().endTime))).map(a => a.finished.catch(() => {})))
      const result = await axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] } })
      return result.violations.map(violation => `${violation.id}: ${violation.nodes.map(node => node.target.join(' ')).slice(0, 4).join(', ')}`)
    })
  }

  it.each([1440, 390])('the access form, with one role and with a role per branch, meets the rules in light and dark at %ipx', async (width) => {
    const { page } = await open(undefined, {}, width)
    // A table on a desktop, a list on a phone: the name is the record's button in both.
    await page.getByRole('button', { name: 'Sophea', exact: true }).click()
    const form = page.getByRole('dialog', { name: 'Access of Sophea' })
    await form.getByRole('checkbox', { name: RIVERSIDE.name }).waitFor()
    for (const access of ['Staff', 'Different per branch']) {
      await form.getByRole('radio', { name: new RegExp(`^${access}\\b`) }).click()
      await form.getByText('Branches', { exact: true }).waitFor()
      // The pointer rests where the last click was: a hovered control isn't what's measured.
      await page.mouse.move(0, 0)
      await page.evaluate(() => document.documentElement.classList.remove('dark'))
      await page.waitForTimeout(500)
      expect(await axeFindings(page)).toEqual([])
      // Colours ease between the modes: measure once they have settled.
      await page.evaluate(() => document.documentElement.classList.add('dark'))
      await page.waitForTimeout(500)
      expect(await axeFindings(page)).toEqual([])
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})

describe('Staff on the seeded server', () => {
  const seed = inject('shopSeed')

  it('accepts the documented list queries and rejects unknown roles and invalid pagination', async () => {
    const cookie = await signInHttp(seed.owner)
    const read = (query = '') => fetch(url(`/api/c/nuk/admin/staff${query}`), { headers: { cookie } })

    const omitted = await read()
    const blank = await read('?role=')
    expect([omitted.status, blank.status]).toEqual([200, 200])
    const unfiltered = await omitted.json() as { items: StaffMember[], page: number, pageSize: number, total: number }
    expect(unfiltered).toMatchObject({ page: 1, pageSize: 20 })
    expect(unfiltered.items.length).toBeGreaterThan(0)
    expect(await blank.json()).toMatchObject({ page: 1, pageSize: 20, total: unfiltered.total, items: unfiltered.items.map(({ id }) => ({ id })) })

    const filtered = await read('?role=manager&page=002&pageSize=100')
    expect(filtered.status).toBe(200)
    expect(await filtered.json()).toMatchObject({ page: 2, pageSize: 100 })

    const invalid: [name: string, value: string][] = [['role', 'owner'], ['page', '0'], ['pageSize', '101'], ['pageSize', '1.5'], ['pageSize', '']]
    for (const [name, value] of invalid) {
      const failure = await expectHttpError(await read(`?${name}=${value}`), 400, 'VALIDATION_FAILED')
      expect(failure.fieldErrors).toHaveProperty(name, expect.arrayContaining([expect.any(String)]))
    }
  })

  it.each(['reconnect', 'tab return'])('leaves the branch picker on %s after a separate owner session disables access', async (trigger) => {
    const reconnect = trigger === 'reconnect'
    const owner = await signInHttp(seed.owner)
    const email = `picker-${crypto.randomUUID()}@example.com`
    const password = 'counter fixture password'
    const name = 'Branch picker fixture'
    expect((await authPost('sign-up/email', { name, email, password })).status).toBe(200)
    // An existing account gets access once its email is confirmed (D316).
    const database = e2eDatabase(seed.dbFile)
    await database.execute({ sql: 'update user set email_verified = 1 where email = ?', args: [email] })
    database.close()
    const staff = '/api/c/nuk/admin/staff'
    const headers = { 'content-type': 'application/json', 'origin': new URL(url('/')).origin, 'cookie': owner, 'idempotency-key': crypto.randomUUID() }
    const memberships = [seed.openBranchId, seed.closedBranchId].map(branchId => ({ branchId, role: 'staff' }))
    const created = await fetch(url(staff), {
      method: 'POST', headers, body: JSON.stringify({ name, email, admin: false, memberships }),
    })
    expect(created.status).toBe(201)
    const { staff: member } = await created.json() as CreatedStaff
    const page = await createPage()
    await asNewVisitor(page)
    await page.goto(url('/c/nuk/counter/sign-in'), { waitUntil: 'hydration' })
    await page.getByLabel('Email', { exact: true }).fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
    const branches = page.getByRole('list', { name: 'Branches' })
    await branches.getByText('Riverside').waitFor()
    await branches.getByText('Zeta Kiosk').waitFor()
    const path = `${staff}/${member.id}`
    const snapshot = await (await fetch(url(path), { headers })).json() as StaffMember
    const changeVisibility = (state: 'hidden' | 'visible') => page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, value })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
    if (reconnect) await goOffline(page)
    else await changeVisibility('hidden')
    try {
      if (reconnect) await page.getByText('You\'re offline').waitFor()
      const disabled = await fetch(url(`${path}/disable`), {
        method: 'POST', headers, body: JSON.stringify({ version: snapshot.version }),
      })
      expect(disabled.status).toBe(204)
    }
    finally {
      if (reconnect) await page.context().setOffline(false)
      else await changeVisibility('visible')
    }
    await page.waitForURL(address => address.pathname === '/c/nuk/counter/sign-in')
    await page.getByLabel('Email', { exact: true }).waitFor()
    expect(await branches.count()).toBe(0)
    expect(await page.getByText(email, { exact: true }).count()).toBe(0)
  })

  it('scopes staff records by cafe and preserves credentials when a cross-cafe reset is refused', async () => {
    const [owner, beanOwner] = await Promise.all([signInHttp(seed.owner), signInHttp(seed.customers.beanOwner)])
    const origin = new URL(url('/')).origin
    const post = (path: string, cookie: string, body: unknown) => fetch(url(path), {
      method: 'POST', headers: { 'content-type': 'application/json', origin, cookie, 'idempotency-key': crypto.randomUUID() }, body: JSON.stringify(body),
    })
    const read = (path: string, cookie: string) => fetch(url(path), { headers: { cookie } })
    const staff = '/api/c/nuk/admin/staff'
    const bean = `/api/c/${seed.secondCafe.slug}/admin/staff`
    const email = `shared-${crypto.randomUUID()}@example.com`
    const input = { name: 'Shared fixture', email, admin: false, memberships: [{ branchId: seed.openBranchId, role: 'staff' }] }
    const create = await post(staff, owner, input)
    expect(create.status).toBe(201)
    const created = await create.json() as CreatedStaff
    const id = created.staff.id
    const password = created.temporaryPassword!
    expect((await read(`${staff}/${id}`, owner)).status).toBe(200)
    await expectHttpError(await read(`${staff}/${id}`, beanOwner), 403, 'FORBIDDEN')
    await expectHttpError(await read(`${bean}/${id}`, beanOwner), 404, 'NOT_FOUND')

    const joining = { ...input, memberships: [{ branchId: seed.secondCafe.branchId, role: 'staff' }] }
    await expectHttpError(await post(bean, beanOwner, joining), 409, 'EMAIL_NOT_VERIFIED')
    // The person confirms their email (D316).
    const database = e2eDatabase(seed.dbFile)
    await database.execute({ sql: 'update user set email_verified = 1 where email = ?', args: [email] })
    database.close()
    const join = await post(bean, beanOwner, joining)
    expect(join.status).toBe(201)
    expect(await join.json()).toMatchObject({ staff: { id }, temporaryPassword: null })
    const login = await signInHttp({ email, password })
    const snapshot = await (await read(`${staff}/${id}`, owner)).json() as StaffMember
    const resetShared = () => post(`${staff}/${id}/reset-password`, owner, { version: snapshot.version })
    // The admin's own password first (D246).
    await expectHttpError(await resetShared(), 403, 'CONFIRMATION_REQUIRED')
    expect((await post('/api/me/confirm', owner, { password: seed.owner.password })).status).toBe(200)
    await expectHttpError(await resetShared(), 409, 'STAFF_ELSEWHERE')
    expect(await (await read(`${staff}/${id}`, owner)).json()).toEqual(snapshot)
    expect(await (await read('/api/auth/get-session', login)).json()).toMatchObject({ user: { id } })
    expect(await signInHttp({ email, password })).toBeTruthy()

    const localEmail = `local-${crypto.randomUUID()}@example.com`
    const localResponse = await post(staff, owner, { ...input, email: localEmail })
    expect(localResponse.status).toBe(201)
    const local = await localResponse.json() as CreatedStaff
    const localLogin = await signInHttp({ email: localEmail, password: local.temporaryPassword! })
    const reset = await post(`${staff}/${local.staff.id}/reset-password`, owner, { version: local.staff.version })
    expect(reset.status).toBe(200)
    const { temporaryPassword } = await reset.json() as StaffPasswordReset
    expect(await (await read('/api/auth/get-session', localLogin)).json()).toBeNull()
    expect((await authPost('sign-in/email', { email: localEmail, password: local.temporaryPassword })).status).toBe(401)
    expect(await signInHttp({ email: localEmail, password: temporaryPassword })).toBeTruthy()
  })

  it('opening the admin records the visit, and the Staff page shows it for this cafe (D248)', async () => {
    const { email, password } = seed.customers.beanOwner
    const { slug } = seed.secondCafe
    const page = await createPage()
    page.setDefaultTimeout(10_000)
    await page.setViewportSize({ width: 1440, height: 900 })
    await asNewVisitor(page)
    await page.goto(url(`/c/${slug}/admin/login`), { waitUntil: 'hydration' })
    await page.getByLabel('Email').fill(email)
    await page.getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Sign in' }).click()
    await page.waitForURL(address => address.pathname === `/c/${slug}/admin`)

    await page.goto(url(`/c/${slug}/admin/staff`), { waitUntil: 'hydration' })
    // Other files sign this owner in too: a visit is written at most hourly (D248), so this one may
    // show an earlier visit of this run, never "Not yet" and never more than an hour ago.
    await page.getByRole('row').filter({ hasText: 'Bea Brown' }).getByText(/^(just now|\d+ minutes? ago)$/).waitFor()
    const listed = await page.evaluate(path => fetch(path).then(r => r.json()), `/api/c/${slug}/admin/staff`) as { items: StaffMember[] }
    const bea = listed.items.find(member => member.email === email)!
    expect(Date.now() - new Date(bea.lastActiveAt!).getTime()).toBeLessThan(60 * 60_000)
  })
})
