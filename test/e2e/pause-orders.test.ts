import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import type { Page } from 'playwright-core'
import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { CheckoutQuote } from '#shared/contracts/orders'
import type { PublicMenu } from '#shared/contracts/public-menu'
import type { SeedCustomer } from './support/seed'
import { asNewVisitor, clientHeaders } from './support/client-address'
import { e2eDatabase } from './support/database'
import { setupE2e, toast } from './support/mock-api'

await setupE2e()

// Pausing online orders from the counter (D199) against the e2e server's seeded database, at Zulu
// Pop-up (open around the clock, where no other file orders): its manager pauses, the counter shows
// it, checkout refuses it, Resume ends it. Each test ends with the branch resumed.

const seed = inject('shopSeed')
const origin = new URL(url('/')).origin
const branchId = seed.popupBranchId
const counterHome = `/c/nuk/counter/${branchId}`

async function cookieOf(account: SeedCustomer) {
  const response = await fetch(url('/api/auth/sign-in/email'), { method: 'POST', headers: { 'content-type': 'application/json', origin, ...clientHeaders() }, body: JSON.stringify(account) })
  expect(response.status).toBe(200)
  return response.headers.getSetCookie().map(c => c.split(';')[0]).join('; ')
}

const post = (path: string, cookie: string, body?: unknown) => fetch(url(`/api/c/nuk/counter/${path}`), {
  method: 'POST',
  headers: { 'content-type': 'application/json', origin, cookie },
  body: body === undefined ? undefined : JSON.stringify(body),
})

/** A one-line quote at Zulu Pop-up, as checkout asks for it. */
async function quote(): Promise<CheckoutQuote> {
  const menu = await (await fetch(url(`/api/c/nuk/public/menu?branchId=${branchId}`))).json() as PublicMenu
  const item = menu.categories.flatMap(c => [...c.items, ...c.categories.flatMap(s => s.items)]).find(i => !i.soldOut && i.variations.length === 1)!
  const lines = [{ itemId: item.id, variationId: item.variations[0]!.id, modifierIds: [], quantity: 1, note: null }]
  const response = await fetch(url('/api/c/nuk/public/checkout/quote'), { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify({ branchId, lines }) })
  expect(response.status).toBe(200)
  return await response.json() as CheckoutQuote
}

async function atCounter(width = 1180, before?: (page: Page) => Promise<unknown>, account = seed.customers.popupManager, home = counterHome) {
  const page = await createPage()
  await asNewVisitor(page)
  await before?.(page)
  await page.setViewportSize({ width, height: width < 640 ? 844 : 820 })
  await page.goto(url(home), { waitUntil: 'hydration' })
  await page.waitForURL(u => u.pathname === '/c/nuk/counter/sign-in')
  await page.getByLabel('Email').fill(account.email)
  await page.getByLabel('Password', { exact: true }).fill(account.password)
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await page.waitForURL(u => u.pathname === home)
  return page
}

const ALL_DAY = [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 0, endMinute: 1440 }))
/** Only the day after tomorrow at the branch, from 7:00: closed now, with a next opening to show. */
const NOT_TODAY = () => {
  const today = new Date(Date.now() + 7 * 3_600_000).getUTCDay() || 7
  return [{ weekday: (today + 1) % 7 + 1, startMinute: 420, endMinute: 1260 }]
}

/** Zulu Pop-up's hours, as if its opening or closing time passed while a page is open. */
async function setHours(hours: typeof ALL_DAY) {
  const client = e2eDatabase(seed.dbFile)
  try {
    await client.batch([
      { sql: 'delete from branch_hours where branch_id = ?', args: [branchId] },
      ...hours.map(h => ({
        sql: 'insert into branch_hours (tenant_id, branch_id, weekday, start_minute, end_minute) select tenant_id, id, ?, ?, ? from branches where id = ?',
        args: [h.weekday, h.startMinute, h.endMinute, branchId],
      })),
    ], 'write')
  }
  finally {
    client.close()
  }
}

async function pauseFromMore(page: Page, choice: string, reason?: string) {
  await page.getByRole('button', { name: /^More/ }).click()
  await page.getByRole('menuitem', { name: 'Pause online orders' }).click()
  const dialog = page.getByRole('dialog', { name: 'Pause online orders' })
  await dialog.getByRole('radio', { name: choice }).click()
  if (reason) await dialog.getByLabel(/^Reason/).fill(reason)
  await dialog.getByRole('button', { name: 'Pause orders' }).click()
  await dialog.waitFor({ state: 'hidden' })
}

describe('pausing online orders at the counter (D199)', () => {
  it('a manager pauses from More: the queue and header say so, checkout refuses, Resume ends it', async () => {
    const page = await atCounter()
    await page.getByText('Open', { exact: true }).first().waitFor()
    await pauseFromMore(page, '30 minutes', 'Machine broken')
    // The toast and the banner share the words.
    await toast(page, /^Online orders paused until/).first().waitFor()

    const banner = page.getByRole('status').filter({ hasText: 'Online orders paused until' })
    await banner.getByText('By Rina Sok · Machine broken', { exact: false }).waitFor()
    await page.getByText('Paused', { exact: true }).first().waitFor()
    expect((await quote()).problems.map(p => p.code)).toEqual(['ORDERING_PAUSED'])

    // The menu offers Resume instead of Pause while paused.
    await page.getByRole('button', { name: /^More/ }).click()
    await page.getByRole('menuitem', { name: 'Resume online orders' }).waitFor()
    await page.keyboard.press('Escape')

    await banner.getByRole('button', { name: 'Resume now' }).click()
    await toast(page, 'Online orders are on again').waitFor()
    await banner.waitFor({ state: 'hidden' })
    await page.getByText('Open', { exact: true }).first().waitFor()
    expect((await quote()).orderable).toBe(true)
  })

  it('one request per refresh of the queue; a pause on one tablet shows on another at its next refresh (D310)', { timeout: 60_000 }, async () => {
    const reads: string[] = []
    const tablet = await atCounter(1180, async (page) => {
      await page.clock.install()
      page.on('request', (request) => {
        if (request.method() === 'GET' && request.url().includes('/api/')) reads.push(new URL(request.url()).pathname)
      })
    })
    await tablet.getByText('Open', { exact: true }).first().waitFor()
    await tablet.waitForLoadState('networkidle')
    // Neither the queue nor its header asks for the pause on its own, not even on load.
    expect(reads).not.toContain(`/api${counterHome}/pause`)
    reads.length = 0
    const refreshed = async () => {
      const answer = tablet.waitForResponse(response => response.url().endsWith(`${counterHome}/orders`))
      await tablet.clock.runFor('00:10')
      await (await answer).finished()
      await tablet.waitForLoadState('networkidle')
    }
    const banner = tablet.getByRole('status').filter({ hasText: 'Online orders paused until' })
    await refreshed()
    await refreshed()
    expect(reads).toEqual(Array.from({ length: 2 }).fill(`/api${counterHome}/orders`))
    expect(await banner.count()).toBe(0)

    // Another tablet pauses, then resumes.
    const cookie = await cookieOf(seed.customers.popupManager)
    const paused = await (await post(`${branchId}/pause`, cookie, { for: '30m', reason: 'Rush' })).json() as { pausedUntil: string }
    await refreshed()
    await banner.getByText('By Rina Sok · Rush', { exact: false }).waitFor()
    expect((await post(`${branchId}/resume`, cookie, { expectedUntil: paused.pausedUntil })).status).toBe(200)
    await refreshed()
    await banner.waitFor({ state: 'hidden' })
    expect(reads).toEqual(Array.from({ length: 4 }).fill(`/api${counterHome}/orders`))
  })

  it('a queue answer asked for before Pause or Resume never puts the old state back (D310)', { timeout: 60_000 }, async () => {
    const page = await atCounter(1180, page => page.clock.install())
    await page.getByText('Open', { exact: true }).first().waitFor()
    await page.waitForLoadState('networkidle')
    const banner = page.getByRole('status').filter({ hasText: 'Online orders paused until' })

    /** Runs `press` while a queue read made before it is on its way; its answer arrives only afterwards. */
    async function whileReading(press: () => Promise<unknown>) {
      const held: (() => Promise<unknown>)[] = []
      await page.route(`**/api${counterHome}/orders`, async (route) => {
        // The server answers now, with the state before the press; the tablet gets it later. The
        // reads after the press are held too, so only the saved answer can show the new state.
        const response = await route.fetch()
        held.push(() => route.fulfill({ response }).catch(() => undefined))
      })
      await page.clock.runFor('00:10')
      await expect.poll(() => held.length).toBe(1)
      await press()
      await held[0]!()
      await page.waitForTimeout(300)
      return async () => {
        await page.clock.runFor(100)
        await expect.poll(() => held.length).toBeGreaterThan(1)
        await page.unroute(`**/api${counterHome}/orders`)
        for (const release of held.slice(1)) await release()
        await page.waitForLoadState('networkidle')
      }
    }

    let release = await whileReading(async () => {
      await pauseFromMore(page, '30 minutes', 'Rush')
      await banner.waitFor()
    })
    expect(await banner.isVisible()).toBe(true)
    await release()
    expect(await banner.isVisible()).toBe(true)

    release = await whileReading(async () => {
      await banner.getByRole('button', { name: 'Resume now' }).click()
      await banner.waitFor({ state: 'hidden' })
    })
    expect(await banner.isVisible()).toBe(false)
    await release()
    expect(await banner.isVisible()).toBe(false)
    expect((await quote()).orderable).toBe(true)
  })

  it('follows the branch opening and closing while the queue stays open, and another tablet\'s pause after opening', { timeout: 60_000 }, async () => {
    const cookie = await cookieOf(seed.customers.popupManager)
    await setHours(NOT_TODAY())
    try {
      const page = await atCounter(1180, page => page.clock.install())
      const badge = (label: string) => page.getByRole('banner').getByText(label, { exact: true })
      const closed = page.getByText(/^Closed now · Opens \w+ at 7:00 AM$/)
      const pauseItem = page.getByRole('menuitem', { name: 'Pause online orders' })
      const nextRefresh = async () => {
        const answer = page.waitForResponse(response => response.url().endsWith(`${counterHome}/orders`))
        await page.clock.runFor('00:10')
        await (await answer).finished()
      }
      await closed.waitFor()
      await badge('Closed').waitFor()
      await page.getByRole('button', { name: /^More/ }).click()
      await expect.poll(() => pauseItem.getAttribute('aria-disabled')).toBe('true')
      await page.keyboard.press('Escape')

      await setHours(ALL_DAY)
      await nextRefresh()
      await badge('Open').waitFor({ timeout: 5000 })
      await closed.waitFor({ state: 'hidden' })
      await page.getByRole('button', { name: /^More/ }).click()
      await expect.poll(() => pauseItem.getAttribute('aria-disabled')).not.toBe('true')
      await page.keyboard.press('Escape')

      const banner = page.getByRole('status').filter({ hasText: 'Online orders paused until' })
      const paused = await (await post(`${branchId}/pause`, cookie, { for: '30m', reason: 'Rush' })).json() as { pausedUntil: string }
      await nextRefresh()
      await banner.waitFor({ timeout: 5000 })
      await badge('Paused').waitFor()
      expect((await post(`${branchId}/resume`, cookie, { expectedUntil: paused.pausedUntil })).status).toBe(200)

      await setHours(NOT_TODAY())
      await nextRefresh()
      await closed.waitFor({ timeout: 5000 })
      await badge('Closed').waitFor()
    }
    finally {
      await setHours(ALL_DAY)
    }
  })

  it('the header follows opening and another tablet\'s pause on a counter page without the queue', { timeout: 60_000 }, async () => {
    const cookie = await cookieOf(seed.customers.popupManager)
    await setHours(NOT_TODAY())
    try {
      const page = await atCounter(1180, page => page.clock.install(), seed.customers.popupManager, `${counterHome}/sold-out`)
      const badge = (label: string) => page.getByRole('banner').getByText(label, { exact: true })
      await badge('Closed').waitFor()
      await setHours(ALL_DAY)
      await page.clock.runFor('00:31')
      await badge('Open').waitFor({ timeout: 5000 })
      const paused = await (await post(`${branchId}/pause`, cookie, { for: '30m' })).json() as { pausedUntil: string }
      try {
        await page.clock.runFor('00:31')
        await badge('Paused').waitFor({ timeout: 5000 })
      }
      finally {
        expect((await post(`${branchId}/resume`, cookie, { expectedUntil: paused.pausedUntil })).status).toBe(200)
      }
    }
    finally {
      await setHours(ALL_DAY)
    }
  })

  it('Resume now follows the permission, not the role\'s name: an owner on the branch\'s staff has it, plain staff don\'t', { timeout: 60_000 }, async () => {
    const cookie = await cookieOf(seed.customers.popupManager)
    const client = e2eDatabase(seed.dbFile)
    const paused = await (await post(`${branchId}/pause`, cookie, { for: '30m' })).json() as { pausedUntil: string }
    try {
      await client.execute({ sql: 'insert into branch_staff (tenant_id, branch_id, user_id, role, created_at) select b.tenant_id, b.id, u.id, \'staff\', ? from branches b, user u where b.id = ? and u.email = ?', args: [Date.now(), branchId, seed.owner.email] })
      const owner = await atCounter(1180, undefined, seed.owner)
      const session = await (await owner.request.get(url('/api/c/nuk/counter/me'))).json() as { branches: { id: string, role: string }[] }
      expect(session.branches.find(b => b.id === branchId)?.role).toBe('staff')
      const banner = (page: Page) => page.getByRole('status').filter({ hasText: 'Online orders paused until' })
      await banner(owner).getByRole('button', { name: 'Resume now' }).waitFor({ timeout: 5000 })

      // Riverside takes other files' orders, so only this tab's answer says it's paused.
      const staff = await atCounter(1180, page => page.route(`**/api/c/nuk/counter/${seed.openBranchId}/orders`, async (route) => {
        const response = await route.fetch()
        await route.fulfill({ response, json: { ...await response.json(), pause: { branchId: seed.openBranchId, pausedUntil: paused.pausedUntil, reason: null, pausedByName: null } } })
      }), seed.customers.cashier, `/c/nuk/counter/${seed.openBranchId}`)
      await banner(staff).waitFor()
      expect(await banner(staff).getByRole('button', { name: 'Resume now' }).count()).toBe(0)
    }
    finally {
      await client.execute({ sql: 'delete from branch_staff where branch_id = ? and user_id = (select id from user where email = ?)', args: [branchId, seed.owner.email] })
      client.close()
      expect((await post(`${branchId}/resume`, cookie, { expectedUntil: paused.pausedUntil })).status).toBe(200)
    }
  })

  it('checkout drops "isn\'t taking online orders" once a new quote shows the pause has ended', { timeout: 60_000 }, async () => {
    const cookie = await cookieOf(seed.customers.popupManager)
    const page = await createPage()
    await asNewVisitor(page)
    await page.clock.install()
    await page.addInitScript(id => localStorage.setItem('nuk-cafe:branch', id), branchId)
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'Add Banana Bread to order' }).filter({ visible: true }).click()
    await page.goto(url('/c/nuk/checkout'), { waitUntil: 'hydration' })
    await page.getByLabel('Your name').fill('Paused guest')
    const place = page.getByRole('button', { name: /^Place order/ }).filter({ visible: true })
    await expect.poll(() => place.isEnabled()).toBe(true)

    const paused = await (await post(`${branchId}/pause`, cookie, { for: '15m' })).json() as { pausedUntil: string }
    const refusal = page.getByRole('alert').filter({ hasText: 'isn\'t taking online orders right now' })
    try {
      await place.click()
      await refusal.waitFor()
    }
    finally {
      expect((await post(`${branchId}/resume`, cookie, { expectedUntil: paused.pausedUntil })).status).toBe(200)
    }
    await page.clock.runFor('01:01')
    await expect.poll(() => place.isEnabled()).toBe(true)
    await refusal.waitFor({ state: 'hidden', timeout: 5000 })
  })

  it('offers timed pauses and refuses Until closing for a branch with no closing time', async () => {
    const page = await atCounter()
    await page.getByText('Open', { exact: true }).first().waitFor()
    await page.getByRole('button', { name: /^More/ }).click()
    await page.getByRole('menuitem', { name: 'Pause online orders' }).click()
    const dialog = page.getByRole('dialog', { name: 'Pause online orders' })
    expect(await dialog.getByRole('radio', { name: 'Until closing' }).isDisabled()).toBe(true)
    expect(await dialog.getByRole('radio', { name: '15 minutes' }).isEnabled()).toBe(true)
    await dialog.getByText('No closing time is scheduled.', { exact: true }).waitFor()

    const cookie = await cookieOf(seed.customers.popupManager)
    const refused = await post(`${branchId}/pause`, cookie, { for: 'closing' })
    expect(refused.status).toBe(409)
    expect(await refused.json()).toMatchObject({ data: { code: 'BRANCH_NO_CLOSING_TIME' } })
    expect((await quote()).orderable).toBe(true)
  })

  it('the server: staff 403, a manager of another branch 404, and the pause read back (customers see only its end)', async () => {
    const cashier = await cookieOf(seed.customers.cashier)
    const riverside = await cookieOf(seed.customers.manager)
    const popup = await cookieOf(seed.customers.popupManager)
    expect((await post(`${seed.openBranchId}/pause`, cashier, { for: '15m' })).status).toBe(403)
    expect((await post(`${branchId}/pause`, riverside, { for: '15m' })).status).toBe(404)

    const paused = await post(`${branchId}/pause`, popup, { for: '15m', reason: 'Rush' })
    expect(paused.status).toBe(200)
    const body = await paused.json() as { pausedUntil: string, reason: string, pausedByName: string }
    expect(body).toMatchObject({ reason: 'Rush', pausedByName: 'Rina Sok' })
    expect(Date.parse(body.pausedUntil) - Date.now()).toBeGreaterThan(14 * 60_000)
    // Customers see only when it's back.
    const branches = await (await fetch(url('/api/c/nuk/public/branches'))).json() as { id: string, pausedUntil: string | null }[]
    expect(branches.find(b => b.id === branchId)).toEqual(expect.objectContaining({ pausedUntil: body.pausedUntil }))
    expect(JSON.stringify(branches)).not.toContain('Rina')

    const extended = await post(`${branchId}/pause`, popup, { for: '1h' })
    const replacement = await extended.json() as { pausedUntil: string }
    expect((await post(`${branchId}/resume`, popup, { expectedUntil: body.pausedUntil })).status).toBe(409)
    expect((await quote()).orderable).toBe(false)
    expect((await post(`${branchId}/resume`, popup, { expectedUntil: replacement.pausedUntil })).status).toBe(200)
    expect((await quote()).orderable).toBe(true)
  })

  it('updates a visible menu when the manager pauses and resumes without reloading the page', async () => {
    const popup = await cookieOf(seed.customers.popupManager)
    const page = await createPage()
    await asNewVisitor(page)
    await page.clock.install()
    await page.addInitScript(id => localStorage.setItem('nuk-cafe:branch', id), branchId)
    await page.goto(url('/c/nuk'), { waitUntil: 'hydration' })
    const add = page.getByRole('button', { name: /^Add .+ to order$/ }).filter({ visible: true }).first()
    const notice = page.getByText('Not taking online orders right now', { exact: true })
    await add.waitFor()
    expect(await add.isEnabled()).toBe(true)
    const response = await post(`${branchId}/pause`, popup, { for: '15m' })
    expect(response.status).toBe(200)
    const { pausedUntil } = await response.json() as { pausedUntil: string }
    try {
      await page.clock.runFor('00:31')
      await notice.waitFor()
      await page.getByText(/^Back at \d{1,2}:\d{2} (AM|PM)$/).first().waitFor()
      expect(await add.isDisabled()).toBe(true)
    }
    finally {
      expect((await post(`${branchId}/resume`, popup, { expectedUntil: pausedUntil })).status).toBe(200)
    }
    await page.clock.runFor('00:31')
    await notice.waitFor({ state: 'hidden' })
    await expect.poll(() => add.isEnabled()).toBe(true)
  })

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
  async function bothModes(page: Page) {
    // The pointer rests where the last click was: a hovered control isn't what's measured.
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.documentElement.classList.remove('dark'))
    await page.waitForTimeout(500)
    expect(await axeFindings(page)).toEqual([])
    // Colours ease between the modes: measure once they have settled.
    await page.evaluate(() => document.documentElement.classList.add('dark'))
    await page.waitForTimeout(500)
    expect(await axeFindings(page)).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  }

  it.each([1180, 390])('the dialog and the paused queue meet the rules in light and dark and fit at %ipx', { timeout: 60_000 }, async (width) => {
    const page = await atCounter(width)
    await page.getByRole('button', { name: /^More/ }).click()
    // A menu from `sm`, a sheet on phones (D342).
    await page.getByRole('menuitem', { name: 'Pause online orders' }).or(page.getByRole('dialog', { name: 'More' }).getByRole('button', { name: 'Pause online orders' })).click()
    await page.getByRole('dialog', { name: 'Pause online orders' }).getByRole('radio', { name: '15 minutes' }).waitFor()
    await bothModes(page)
    await page.getByRole('dialog', { name: 'Pause online orders' }).getByRole('button', { name: 'Pause orders' }).click()
    const banner = page.getByRole('status').filter({ hasText: 'Online orders paused until' })
    await banner.waitFor()
    await bothModes(page)
    await banner.getByRole('button', { name: 'Resume now' }).click()
    await banner.waitFor({ state: 'hidden' })
  })
})
