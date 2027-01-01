import { createPage, url } from '@nuxt/test-utils/e2e'
import { describe, expect, inject, it } from 'vitest'
import type { NewTelegramLink, NotificationDelivery, NotificationRule, ReportMessagePreview, ReportPreviewReceipt, SetNotificationRuleInput, TelegramDestination, TelegramLink, TelegramOverview } from '../../shared/contracts/notifications'
import type { ReportBranch, ReportSummary } from '../../shared/contracts/reports'
import type { MockHandler } from './support/mock-api'
import { failures, MockFailure, mockApi, setupE2e, toast } from './support/mock-api'
import { expectHttpError } from './support/api-errors'
import { allowBrowserProblems } from './support/browser-problems'
import { e2eDatabase } from './support/database'
import { signInHttp } from './support/http-auth'

await setupE2e()

describe('Telegram reports over HTTP', () => {
  const seed = inject('shopSeed')
  const telegram = inject('fakeTelegramUrl')
  const origin = inject('telegramAppHost')

  it('keeps destinations and saved reports scoped to their cafe when both use the same chat', async () => {
    const [nukOwner, beanOwner] = await Promise.all([signInHttp(seed.owner, origin), signInHttp(seed.customers.beanOwner, origin)])
    const nuk = { slug: 'nuk', branchId: seed.openBranchId, cookie: nukOwner, destinationId: crypto.randomUUID() }
    const bean = { ...seed.secondCafe, cookie: beanOwner, destinationId: crypto.randomUUID() }
    const db = e2eDatabase(seed.dbFile)
    try {
      const chat = `-${Date.now()}`
      for (const cafe of [nuk, bean]) {
        await db.execute({
          sql: `insert into telegram_destinations (id, tenant_id, chat_id, kind, title)
            select ?, id, ?, 'group', ? from organization where slug = ?`,
          args: [cafe.destinationId, chat, `${cafe.slug} fixture`, cafe.slug],
        })
      }

      const read = (cafe: typeof nuk, path: string, cookie = cafe.cookie) => fetch(new URL(`/api/c/${cafe.slug}/admin${path}`, origin), { headers: { cookie } })
      const report = (cafe: typeof nuk) => ({ kind: 'summary', query: { branchId: cafe.branchId, from: '2026-09-30', to: '2026-09-30' } })
      const postReport = (cafe: typeof nuk, action: string, body: unknown, key: string, cookie = cafe.cookie) => fetch(new URL(`/api/c/${cafe.slug}/admin/reports/${action}`, origin), {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'idempotency-key': key, origin, cookie },
        body: JSON.stringify(body),
      })
      const preview = async (cafe: typeof nuk, attachCsv: boolean) => {
        const response = await postReport(cafe, 'telegram-preview', { ...report(cafe), attachCsv }, crypto.randomUUID())
        expect(response.status).toBe(200)
        return (await response.json() as ReportMessagePreview).receipt
      }
      const send = (cafe: typeof nuk, destinationId: string, key: string, receipt?: ReportPreviewReceipt, cookie = cafe.cookie) =>
        postReport(cafe, 'send', { destinationId, attachCsv: true, report: report(cafe), preview: receipt }, key, cookie)
      const calls = async () => await (await fetch(`${telegram}/__test/calls`)).json() as string[]
      const before = (await calls()).length
      const key = crypto.randomUUID()
      await expectHttpError(await send(nuk, nuk.destinationId, key), 409, 'REPORT_PREVIEW_CHANGED')
      await expectHttpError(await send(nuk, nuk.destinationId, key, await preview(nuk, false)), 409, 'REPORT_PREVIEW_CHANGED')
      expect((await db.execute({ sql: 'select id from idempotency_keys where key = ?', args: [key] })).rows).toEqual([])
      const history = await (await read(nuk, '/telegram/deliveries')).json() as { deliveries: NotificationDelivery[] }
      expect(history.deliveries.some(row => row.destination.id === nuk.destinationId)).toBe(false)
      expect((await calls()).slice(before)).toEqual([])
      for (const cafe of [nuk, bean]) {
        const destinations = await read(cafe, '/reports/destinations')
        expect(destinations.status).toBe(200)
        expect(await destinations.json()).toMatchObject({ destinations: [{ id: cafe.destinationId }] })
        const sent = await send(cafe, cafe.destinationId, key, await preview(cafe, true))
        expect(sent.status).toBe(200)
        expect(await sent.json()).toMatchObject({ destination: { id: cafe.destinationId } })
      }
      expect((await calls()).slice(before)).toEqual(['sendMessage', 'sendDocument', 'sendMessage', 'sendDocument'])
      const histories = await read(bean, '/telegram/deliveries')
      expect(histories.status).toBe(200)
      const { deliveries } = await histories.json() as { deliveries: NotificationDelivery[] }
      const delivery = deliveries.find(row => row.kind === 'report' && row.destination.id === bean.destinationId)!
      const savedPath = `/telegram/deliveries/${delivery.id}`
      const saved = await read(bean, savedPath)
      expect(saved.status).toBe(200)
      const snapshot = await saved.json()
      await expectHttpError(await read(bean, '/reports/destinations', nukOwner), 403, 'FORBIDDEN')
      await expectHttpError(await read(bean, savedPath, nukOwner), 403, 'FORBIDDEN')
      await expectHttpError(await read(nuk, savedPath), 404, 'NOT_FOUND')

      const refused = crypto.randomUUID()
      await expectHttpError(await send(nuk, bean.destinationId, refused), 404, 'REPORT_DESTINATION_UNAVAILABLE')
      await expectHttpError(await send(bean, bean.destinationId, refused, undefined, nukOwner), 403, 'FORBIDDEN')
      expect((await db.execute({ sql: 'select id from idempotency_keys where key = ?', args: [refused] })).rows).toEqual([])
      expect(await (await read(bean, savedPath)).json()).toEqual(snapshot)
      expect(await (await read(bean, '/telegram/deliveries')).json()).toEqual({ deliveries })
      expect((await calls()).slice(before)).toHaveLength(4)
    }
    finally {
      db.close()
    }
  })
})

// Telegram (steps 8.1c and 8.1d, D112, D113) on a mocked API: the Telegram page (connect, test,
// disconnect, notifications, delivery history) and Send to Telegram from a report.

const destinationOf = (id: string, title: string, overrides: Partial<TelegramDestination> = {}): TelegramDestination => ({
  id,
  kind: 'group',
  title,
  status: 'connected',
  connectedBy: 'Kim',
  connectedAt: '2026-09-30T02:00:00.000Z',
  lastSentAt: null,
  blockedAt: null,
  version: 1,
  ...overrides,
})

const GROUP = destinationOf('dest-1', 'NUK Riverside Staff')
const PRIVATE_BLOCKED = destinationOf('dest-2', 'Sokha Chan', { kind: 'private', status: 'blocked', blockedAt: '2026-09-30T03:00:00.000Z' })

const linkOf = (kind: 'private' | 'group', overrides: Partial<TelegramLink> = {}): TelegramLink =>
  ({ id: 'link-1', kind, status: 'waiting', expiresAt: '2026-09-30T05:10:00.000Z', chat: null, destinationId: null, ...overrides })

async function openTelegram(overview: TelegramOverview, handlers: Record<string, MockHandler> = {}, width = 1440) {
  const page = await createPage()
  await page.setViewportSize({ width, height: 900 })
  const api = await mockApi(page, { 'GET /admin/telegram': () => overview, 'GET /admin/telegram/deliveries': () => ({ deliveries: [] }), ...handlers })
  await page.goto(url('/c/nuk/admin/telegram'), { waitUntil: 'hydration' })
  return { page, api }
}

describe('Telegram page', () => {
  it('says when Telegram isn\'t set up, with the buttons off', async () => {
    const { page } = await openTelegram({ enabled: false, botUsername: null, destinations: [], lostChats: [], rules: [] })
    await page.getByText('Telegram isn\'t set up for this app yet.').waitFor()
    expect(await page.getByRole('button', { name: 'Connect Telegram' }).isDisabled()).toBe(true)
    expect(await page.getByRole('button', { name: 'Connect a group' }).isDisabled()).toBe(true)
    expect(await page.getByRole('link', { name: 'Telegram' }).getAttribute('href')).toBe('/c/nuk/admin/telegram')
  })

  it('says which private chat stopped with its owner, and why (D319)', async () => {
    const lost = (id: string, title: string, reason: 'not-owner' | 'cannot-sign-in') => ({ id, title, connectedBy: `Owner of ${title}`, reason, disconnectedAt: '2026-09-30T03:00:00.000Z' })
    const { page } = await openTelegram({ enabled: true, botUsername: 'NukCafeBot', destinations: [GROUP], lostChats: [lost('dest-8', 'Dara', 'not-owner'), lost('dest-9', 'Bopha', 'cannot-sign-in')], rules: [] })
    await page.getByText('Owner of Dara, who connected it, is no longer an owner of this cafe').waitFor()
    await page.getByText('Owner of Bopha, who connected it, can\'t sign in right now').waitFor()
    // The group stays; neither private chat is offered as one that still gets messages.
    expect(await page.getByRole('button', { name: /^Actions for / }).allTextContents()).toHaveLength(1)
    await page.getByRole('button', { name: `Actions for ${GROUP.title}` }).waitFor()
  })

  it('connects a private chat: the link opens Telegram, the page notices when it\'s done', async () => {
    let overview: TelegramOverview = { enabled: true, botUsername: 'NukCafeBot', destinations: [], lostChats: [], rules: [] }
    let polls = 0
    const created: unknown[] = []
    const { page } = await openTelegram(overview, {
      'GET /admin/telegram': () => overview,
      'POST /admin/telegram/links': ({ body }) => {
        created.push(body)
        return { ...linkOf('private'), url: 'https://t.me/NukCafeBot?start=abc' } satisfies NewTelegramLink
      },
      'GET /admin/telegram/links/{id}': () => {
        if (++polls < 2) return linkOf('private')
        overview = { ...overview, destinations: [destinationOf('dest-3', 'Sokha Chan', { kind: 'private' })] }
        return linkOf('private', { status: 'connected', chat: { title: 'Sokha Chan', memberCount: null }, destinationId: 'dest-3' })
      },
    })
    await page.getByText('No chats yet.', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Connect Telegram' }).click()
    const dialog = page.getByRole('dialog')
    expect(await dialog.getByRole('link', { name: 'Open in Telegram' }).getAttribute('href')).toBe('https://t.me/NukCafeBot?start=abc')
    await dialog.getByText('Waiting for Telegram…').waitFor()
    await dialog.getByText('Press Start in the chat with @NukCafeBot.').waitFor()
    expect(created).toEqual([{ kind: 'private' }])

    await toast(page, 'Sokha Chan is connected').waitFor({ timeout: 10_000 })
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)
    await page.getByText('Private chat · Nothing sent yet', { exact: false }).waitFor()
  })

  it('a group waits for the admin\'s confirmation; Cancel makes the bot leave', async () => {
    const posted: string[] = []
    // Each link is new, as on the server: the second dialog never shares the first one's polled link.
    let links = 0
    // The bot joins the group only once the test has read the instructions: answering "confirm" on
    // the first poll let a loaded runner skip the waiting step before the test looked (10.10).
    let joined = false
    const { page } = await openTelegram({ enabled: true, botUsername: 'NukCafeBot', destinations: [], lostChats: [], rules: [] }, {
      'POST /admin/telegram/links': () => ({ ...linkOf('group', { id: `link-${++links}` }), url: 'https://t.me/NukCafeBot?startgroup=abc' }),
      'GET /admin/telegram/links/{id}': ({ url: u }) => {
        const id = u.pathname.split('/').at(-1)!
        return joined ? linkOf('group', { id, status: 'confirm', chat: { title: 'NUK Riverside Staff', memberCount: 8 } }) : linkOf('group', { id })
      },
      'POST /admin/telegram/links/{id}/cancel': ({ url: u }) => {
        posted.push(u.pathname)
        return linkOf('group', { status: 'cancelled' })
      },
      'POST /admin/telegram/links/{id}/confirm': ({ url: u }) => {
        posted.push(u.pathname)
        return GROUP
      },
    })
    await page.getByRole('button', { name: 'Connect a group' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('choose your staff group', { exact: false }).waitFor({ timeout: 10_000 })
    joined = true
    await dialog.getByText('(group, 8 members)').waitFor({ timeout: 10_000 })
    await dialog.getByText('Everyone in this group sees what\'s sent there.').waitFor({ timeout: 5000 })
    await dialog.getByRole('button', { name: 'Cancel' }).click({ timeout: 5000 })
    await expect.poll(() => posted).toEqual(['/api/c/nuk/admin/telegram/links/link-1/cancel'])
    // Like a person: the dialog is gone before Connect a group is pressed again.
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)

    await page.getByRole('button', { name: 'Connect a group' }).click({ timeout: 10_000 })
    await page.getByRole('dialog').getByRole('button', { name: 'Connect' }).click({ timeout: 10_000 })
    await toast(page, 'NUK Riverside Staff is connected').waitFor({ timeout: 10_000 })
    expect(posted.at(-1)).toBe('/api/c/nuk/admin/telegram/links/link-2/confirm')
  })

  it('Send test, a blocked chat\'s Reconnect, and Disconnect asked first with the version', async () => {
    const disconnected: unknown[] = []
    const { page } = await openTelegram({ enabled: true, botUsername: 'NukCafeBot', destinations: [GROUP, PRIVATE_BLOCKED], lostChats: [], rules: [] }, {
      'POST /admin/telegram/destinations/{id}/test': () => ({ ...GROUP, lastSentAt: '2026-09-30T05:00:00.000Z' }),
      'POST /admin/telegram/destinations/{id}/disconnect': ({ body }) => {
        disconnected.push(body)
        return null
      },
    })
    await page.getByText('The bot was blocked in this chat.', { exact: false }).waitFor()
    await page.getByRole('button', { name: 'Reconnect' }).waitFor()
    await page.getByRole('button', { name: 'Send test' }).click()
    await toast(page, 'Test sent to NUK Riverside Staff').waitFor()

    await page.getByRole('button', { name: 'Actions for NUK Riverside Staff' }).click()
    await page.getByRole('menuitem', { name: 'Disconnect' }).click()
    await page.getByText('Stop sending to NUK Riverside Staff?').waitFor()
    await page.getByRole('button', { name: 'Disconnect' }).click()
    await toast(page, 'NUK Riverside Staff is disconnected').waitFor()
    expect(disconnected).toEqual([{ version: 1 }])
  })
})

describe('Send to Telegram', () => {
  const TODAY = '2026-09-30'
  const receipt: ReportPreviewReceipt = { asOf: '2026-09-30T07:35:00.000Z', fingerprint: 'a'.repeat(64) }
  const BRANCH: ReportBranch = { id: 'branch-1', name: 'Riverside', timeZone: 'Asia/Phnom_Penh', today: TODAY }
  const summary = {
    branch: { id: BRANCH.id, name: BRANCH.name, timeZone: BRANCH.timeZone },
    period: { from: TODAY, to: TODAY, start: '', end: '' },
    asOf: '2026-09-30T07:35:00.000Z',
    paid: { salesMinor: 4100, orders: 5, averageMinor: 820 },
    refunds: { amountMinor: 0, orders: 0, byMethod: [] },
    netSalesMinor: 4100,
    previousPaidSalesMinor: 0,
    trend: { unit: 'hour', points: [] },
    payments: [],
    bestSellers: [],
    cancelledUnpaid: { customer: 0, cafe: 0, system: 0 },
    ordersPlaced: 5,
    current: null,
  } satisfies ReportSummary

  it('previews the server\'s message, warns about a group, and a failed send is tried again with the same key', async () => {
    const sends: { body: unknown, key: string | undefined }[] = []
    const previews: unknown[] = []
    const page = await createPage()
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApi(page, {
      'GET /admin/reports/branches': () => [BRANCH],
      'GET /admin/reports/summary': () => summary,
      'GET /admin/reports/destinations': () => ({ enabled: true, destinations: [GROUP, PRIVATE_BLOCKED] }),
      'POST /admin/reports/telegram-preview': ({ body }) => {
        previews.push(body)
        return { text: 'Summary · Riverside\nWed 30 Sep 2026\n\nPaid sales $41.00 · 5 orders', receipt }
      },
      'POST /admin/reports/send': ({ body, headers }) => {
        sends.push({ body, key: headers['idempotency-key'] })
        if (sends.length === 1) throw new MockFailure(424, 'TELEGRAM_UNAVAILABLE', 'Telegram didn\'t accept the message. Try again in a moment.')
        return { destination: { id: GROUP.id, title: GROUP.title }, sentAt: '2026-09-30T07:36:00.000Z' }
      },
    })
    await page.goto(url('/c/nuk/admin/reports/summary'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'Send to Telegram' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByText('Send Summary · Today (Wed 30 Sep 2026)').waitFor()
    await dialog.getByText('Paid sales $41.00 · 5 orders').waitFor()
    expect(previews).toEqual([{ kind: 'summary', query: { branchId: 'branch-1', from: TODAY, to: TODAY }, attachCsv: false }])
    await dialog.getByText('Everyone in NUK Riverside Staff will see these figures.').waitFor()
    expect(await dialog.getByRole('radio', { name: /Sokha Chan/ }).isDisabled()).toBe(true)

    await dialog.getByRole('checkbox', { name: 'Attach CSV' }).check()
    await dialog.getByRole('button', { name: 'Send' }).click()
    await dialog.getByText('Telegram didn\'t accept the message.', { exact: false }).waitFor()
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
    await expect.poll(() => dialog.count()).toBe(0)
    await page.getByRole('button', { name: 'Send to Telegram' }).click()
    await dialog.getByText('Delivery incomplete').waitFor()
    expect(await dialog.getByRole('checkbox', { name: 'Attach CSV' }).isChecked()).toBe(true)
    await dialog.getByRole('button', { name: 'Try again' }).click()
    await toast(page, 'Sent to NUK Riverside Staff').waitFor()
    await expect.poll(() => page.getByRole('dialog').count()).toBe(0)

    expect(sends).toHaveLength(2)
    const input = { report: { kind: 'summary', query: { branchId: 'branch-1', from: TODAY, to: TODAY } }, destinationId: 'dest-1', attachCsv: true }
    expect(sends[0]!.body).toEqual({ ...input, preview: receipt })
    expect(sends[0]!.key).toMatch(/^[0-9a-f-]{36}$/)
    expect(sends[1]!.key).toBe(sends[0]!.key)
    expect(sends[1]!.body).toEqual({ ...input, recover: true })
    await page.getByRole('button', { name: 'Send to Telegram' }).click()
    await dialog.getByRole('button', { name: 'Send another copy' }).click()
    await page.getByRole('button', { name: 'Send copy', exact: true }).click()
    await expect.poll(() => sends.length).toBe(3)
    expect(sends[2]!.key).not.toBe(sends[0]!.key)
    expect(sends[2]!.body).toEqual(sends[0]!.body)
  })

  it('isn\'t offered where Telegram isn\'t set up', async () => {
    const page = await createPage()
    await page.setViewportSize({ width: 1440, height: 900 })
    await mockApi(page, {
      'GET /admin/reports/branches': () => [BRANCH],
      'GET /admin/reports/summary': () => summary,
      'GET /admin/reports/destinations': () => ({ enabled: false, destinations: [] }),
    })
    await page.goto(url('/c/nuk/admin/reports/summary'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'Print' }).waitFor()
    expect(await page.getByRole('button', { name: 'Send to Telegram' }).count()).toBe(0)
  })

  it('requires a successful current preview and refreshes a changed report for review', async () => {
    allowBrowserProblems(/POST \/api\/c\/nuk\/admin\/reports\/telegram-preview → 500/)
    let reviewed = { text: 'Paid sales $41.00', receipt }
    let previewUnavailable = true
    const sends: { body: unknown, key: string | undefined }[] = []
    const page = await createPage()
    await mockApi(page, {
      'GET /admin/reports/branches': () => [BRANCH],
      'GET /admin/reports/summary': () => summary,
      'GET /admin/reports/destinations': () => ({ enabled: true, destinations: [GROUP] }),
      'POST /admin/reports/telegram-preview': () => {
        if (previewUnavailable) throw new MockFailure(500, 'INTERNAL_ERROR', 'Something went wrong.')
        return reviewed
      },
      'POST /admin/reports/send': ({ body, headers }) => {
        sends.push({ body, key: headers['idempotency-key'] })
        if (sends.length === 1) {
          reviewed = { text: 'Paid sales $43.25', receipt: { ...receipt, fingerprint: 'b'.repeat(64) } }
          throw new MockFailure(409, 'REPORT_PREVIEW_CHANGED', 'The report has changed. Review the new preview before sending.')
        }
        return { destination: { id: GROUP.id, title: GROUP.title }, sentAt: '2026-09-30T07:36:00.000Z' }
      },
    })
    await page.goto(url('/c/nuk/admin/reports/summary'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'Send to Telegram' }).click()
    const dialog = page.getByRole('dialog')
    const send = dialog.getByRole('button', { name: 'Send', exact: true })
    await dialog.getByText('Could not build the message').waitFor()
    expect(await send.isDisabled()).toBe(true)
    expect(sends).toHaveLength(0)
    previewUnavailable = false
    await dialog.getByRole('button', { name: 'Retry', exact: true }).click()
    await dialog.locator('pre').filter({ hasText: 'Paid sales $41.00' }).waitFor()
    await send.click()
    await dialog.locator('pre').filter({ hasText: 'Paid sales $43.25' }).waitFor()
    expect(sends).toHaveLength(1)
    await send.click()
    await toast(page, 'Sent to NUK Riverside Staff').waitFor()
    expect(sends[1]!.key).not.toBe(sends[0]!.key)
    expect(sends[1]!.body).toMatchObject({ preview: reviewed.receipt })
  })

  it('unlocks the dialog and reloads its chats when one disappears before delivery', async () => {
    const alternate = destinationOf('dest-3', 'Other staff group')
    let destinations = [GROUP, alternate]
    const sends: { body: unknown, key: string | undefined }[] = []
    const page = await createPage()
    await mockApi(page, {
      'GET /admin/reports/branches': () => [BRANCH],
      'GET /admin/reports/summary': () => summary,
      'GET /admin/reports/destinations': () => ({ enabled: true, destinations }),
      'POST /admin/reports/telegram-preview': () => ({ text: 'Summary · Riverside', receipt }),
      'POST /admin/reports/send': ({ body, headers }) => {
        sends.push({ body, key: headers['idempotency-key'] })
        if (sends.length === 1) {
          destinations = [alternate]
          throw new MockFailure(404, 'REPORT_DESTINATION_UNAVAILABLE', 'This Telegram chat is no longer connected.')
        }
        return { destination: { id: alternate.id, title: alternate.title }, sentAt: '2026-09-30T07:36:00.000Z' }
      },
    })
    await page.goto(url('/c/nuk/admin/reports/summary'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'Send to Telegram' }).click()
    const dialog = page.getByRole('dialog')
    const send = dialog.getByRole('button', { name: 'Send', exact: true })
    await send.click()
    await dialog.getByText('This Telegram chat is no longer connected.').waitFor()
    await dialog.getByRole('radio', { name: /NUK Riverside Staff/ }).waitFor({ state: 'hidden' })
    expect(await send.isDisabled()).toBe(true)
    await dialog.getByRole('radio', { name: /Other staff group/ }).check()
    expect(await dialog.getByRole('checkbox', { name: 'Attach CSV' }).isEnabled()).toBe(true)
    await send.click()
    await toast(page, 'Sent to Other staff group').waitFor()
    expect(sends[1]!.key).not.toBe(sends[0]!.key)
    expect(sends[1]!.body).toMatchObject({ destinationId: alternate.id, preview: receipt })
  })

  it('recovers a pending or uncertain send after close and reload without a new key', async () => {
    const requests: { key: string | undefined, body: unknown }[] = []
    const page = await createPage()
    await mockApi(page, {
      'GET /admin/reports/branches': () => [BRANCH],
      'GET /admin/reports/summary': () => summary,
      'GET /admin/reports/destinations': () => ({ enabled: true, destinations: [GROUP] }),
      'POST /admin/reports/telegram-preview': () => ({ text: 'Summary · Riverside', receipt }),
      'POST /admin/reports/send': ({ headers, body }) => {
        requests.push({ key: headers['idempotency-key'], body })
        if (requests.length === 1) throw new MockFailure(409, 'REPORT_DELIVERY_IN_PROGRESS', 'This report is still being sent.')
        throw new MockFailure(409, 'REPORT_DELIVERY_UNCERTAIN', 'Telegram may have received all or part of this report. Check the chat before sending another copy.')
      },
    })
    await page.goto(url('/c/nuk/admin/reports/summary'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'Send to Telegram' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: 'Send', exact: true }).click()
    const check = dialog.getByRole('button', { name: 'Check delivery' })
    await check.waitFor()
    expect(await dialog.getByRole('checkbox', { name: 'Attach CSV' }).isDisabled()).toBe(true)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Send to Telegram' }).click()
    await check.click()
    await dialog.getByText('Telegram may have received', { exact: false }).waitFor()
    await dialog.getByRole('button', { name: 'Close', exact: true }).last().click()
    await expect.poll(() => dialog.count()).toBe(0)
    await page.getByRole('button', { name: 'Send to Telegram' }).click()
    await dialog.getByText('Delivery unconfirmed', { exact: true }).waitFor()
    expect(await dialog.getByRole('button', { name: /^(Send|Send another copy|Try again)$/ }).count()).toBe(0)
    await check.click()
    await dialog.getByText('Telegram may have received', { exact: false }).waitFor()
    expect(requests).toHaveLength(3)
    expect(requests[0]!.key).toMatch(/^[0-9a-f-]{36}$/)
    const { preview, ...input } = requests[0]!.body as { preview: ReportPreviewReceipt }
    expect(preview).toEqual(receipt)
    expect(requests.slice(1)).toEqual(Array.from({ length: 2 }, () => ({ key: requests[0]!.key, body: { ...input, recover: true } })))
  })

  it('keeps an uncertain send when the plan refuses the check: it can be checked later with the same key', async () => {
    const keys: (string | undefined)[] = []
    const page = await createPage()
    await mockApi(page, {
      'GET /admin/reports/branches': () => [BRANCH],
      'GET /admin/reports/summary': () => summary,
      'GET /admin/reports/destinations': () => ({ enabled: true, destinations: [GROUP] }),
      'POST /admin/reports/telegram-preview': () => ({ text: 'Summary · Riverside', receipt }),
      'POST /admin/reports/send': ({ headers }) => {
        keys.push(headers['idempotency-key'])
        if (keys.length === 1) throw new MockFailure(409, 'REPORT_DELIVERY_UNCERTAIN', 'Telegram may have received all or part of this report. Check the chat before sending another copy.')
        if (keys.length === 2) throw failures.planRequired({ feature: 'telegramAlerts' })
        return { destination: { id: GROUP.id, title: GROUP.title }, sentAt: '2026-09-30T07:36:00.000Z' }
      },
    })
    await page.goto(url('/c/nuk/admin/reports/summary'), { waitUntil: 'hydration' })
    await page.getByRole('button', { name: 'Send to Telegram' }).click()
    const dialog = page.getByRole('dialog').filter({ hasText: 'Send Summary' })
    await dialog.getByRole('button', { name: 'Send', exact: true }).click()
    const check = dialog.getByRole('button', { name: 'Check delivery' })
    await check.click()
    await expect.poll(() => keys.length).toBe(2)
    // The plan window, then the send dialog.
    const dialogs = page.locator('[role="dialog"]')
    await expect.poll(() => dialogs.count()).toBe(2)
    for (const left of [1, 0]) {
      await page.keyboard.press('Escape')
      await expect.poll(() => dialogs.count()).toBe(left)
    }

    await page.getByRole('button', { name: 'Send to Telegram' }).click()
    await check.waitFor()
    expect(await dialog.getByRole('button', { name: 'Send', exact: true }).count()).toBe(0)
    await check.click()
    await toast(page, 'Sent to NUK Riverside Staff').waitFor()
    expect(keys).toEqual([keys[0], keys[0], keys[0]])
  })
})

describe('Notifications and delivery history (8.1d)', () => {
  const deliveryOf = (id: string, subject: string, overrides: Partial<NotificationDelivery> = {}): NotificationDelivery => ({
    id,
    kind: 'new_order',
    subject,
    destination: { id: GROUP.id, title: GROUP.title },
    status: 'sent',
    attempts: 1,
    nextAttemptAt: null,
    lastError: null,
    createdAt: '2026-09-30T02:02:00.000Z',
    sentAt: '2026-09-30T02:02:05.000Z',
    ...overrides,
  })

  it('turns a notification on for a chat, with the group warning and Attach CSV for the closing summary', async () => {
    const owner = destinationOf('dest-3', 'Kim', { kind: 'private' })
    let rules: NotificationRule[] = [{ kind: 'new_order', destinationId: GROUP.id, attachCsv: false }]
    const saved: SetNotificationRuleInput[] = []
    const { page } = await openTelegram({ enabled: true, botUsername: 'nuk_cafe_bot', destinations: [GROUP, owner], lostChats: [], rules }, {
      'GET /admin/telegram': () => ({ enabled: true, botUsername: 'nuk_cafe_bot', destinations: [GROUP, owner], lostChats: [], rules }),
      'PUT /admin/telegram/rules': ({ body }) => {
        const input = body as SetNotificationRuleInput
        saved.push(input)
        rules = rules.filter(r => !(r.kind === input.kind && r.destinationId === input.destinationId))
        if (input.enabled) rules.push({ kind: input.kind, destinationId: input.destinationId, attachCsv: input.attachCsv })
        return rules
      },
    })
    const section = (name: string) => page.getByRole('group', { name: `Send ${name} to` })
    await section('new orders').waitFor()
    expect(await section('new orders').getByRole('switch', { name: /NUK Riverside Staff/ }).getAttribute('aria-checked')).toBe('true')

    await section('closing summary').getByRole('switch', { name: /NUK Riverside Staff/ }).click()
    await expect.poll(() => saved).toEqual([{ kind: 'closing_summary', destinationId: GROUP.id, enabled: true, attachCsv: false }])
    await page.getByText('Everyone in NUK Riverside Staff will see your sales.').waitFor()
    await section('closing summary').getByRole('checkbox', { name: /Attach CSV/ }).click()
    await expect.poll(() => saved.at(-1)).toEqual({ kind: 'closing_summary', destinationId: GROUP.id, enabled: true, attachCsv: true })

    await section('new orders').getByRole('switch', { name: /NUK Riverside Staff/ }).click()
    await expect.poll(() => saved.at(-1)).toEqual({ kind: 'new_order', destinationId: GROUP.id, enabled: false, attachCsv: false })
  })

  it('shows sent, retrying and failed messages; Retry only once it stopped; View shows the saved message', async () => {
    const retried: string[] = []
    let deliveries = [
      deliveryOf('del-1', 'New order #042'),
      deliveryOf('del-2', 'New order #043', { status: 'pending', attempts: 2, nextAttemptAt: '2026-09-30T02:05:00.000Z', lastError: 'Telegram didn\'t accept it. Trying again.' }),
      deliveryOf('del-3', 'Closing summary · Tue 29 Sep 2026', { kind: 'closing_summary', status: 'failed', attempts: 8, lastError: 'Telegram didn\'t accept it after 8 tries.' }),
    ]
    const { page } = await openTelegram({ enabled: true, botUsername: 'nuk_cafe_bot', destinations: [GROUP], lostChats: [], rules: [] }, {
      'GET /admin/telegram/deliveries': () => ({ deliveries }),
      'POST /admin/telegram/deliveries/{id}/retry': ({ url: u }) => {
        const id = u.pathname.split('/').at(-2)!
        retried.push(id)
        deliveries = deliveries.map(d => (d.id === id ? { ...d, status: 'sent', attempts: 1, lastError: null } : d))
        return deliveries.find(d => d.id === id)
      },
      'GET /admin/telegram/deliveries/{id}': () => ({ id: 'del-3', subject: 'Closing summary · Tue 29 Sep 2026', text: 'Closing summary · Riverside\nTue 29 Sep 2026\n\nPaid sales $41.00', attachment: 'riverside-2026-09-29-summary.csv' }),
    })
    await page.getByText('New order #042').waitFor()
    await page.getByText(/Retrying at/).waitFor()
    expect(await page.getByRole('button', { name: 'Retry New order #043' }).count()).toBe(0)
    await page.getByText('Telegram didn\'t accept it after 8 tries.').waitFor()

    await page.getByRole('button', { name: 'View Closing summary · Tue 29 Sep 2026' }).click()
    await page.getByRole('dialog').getByText('Paid sales $41.00', { exact: false }).waitFor()
    await page.getByRole('dialog').getByText('riverside-2026-09-29-summary.csv').waitFor()
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click()

    await page.getByRole('button', { name: 'Retry Closing summary · Tue 29 Sep 2026' }).click()
    await toast(page, '"Closing summary · Tue 29 Sep 2026" sent to NUK Riverside Staff').waitFor()
    expect(retried).toEqual(['del-3'])
  })

  it('reads the history again every 30 seconds, but not while the tab is hidden', async () => {
    const page = await createPage()
    await page.clock.install()
    let loads = 0
    await mockApi(page, {
      'GET /admin/telegram': () => ({ enabled: true, botUsername: 'nuk_cafe_bot', destinations: [GROUP], lostChats: [], rules: [] }),
      'GET /admin/telegram/deliveries': () => {
        loads++
        return { deliveries: [] }
      },
    })
    await page.goto(url('/c/nuk/admin/telegram'), { waitUntil: 'hydration' })
    await expect.poll(() => loads).toBeGreaterThan(0)

    let before = loads
    await page.clock.fastForward(31_000)
    await expect.poll(() => loads).toBeGreaterThan(before)

    // Headless Chrome never hides the tab: fake the Page Visibility API.
    const setVisibility = (state: 'hidden' | 'visible') => page.evaluate((state) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
    await setVisibility('hidden')
    before = loads
    await page.clock.fastForward(91_000)
    await page.waitForTimeout(500)
    expect(loads).toBe(before)

    // Back on the tab: read again at once (the data-freshness plugin), then every 30 seconds.
    await setVisibility('visible')
    await expect.poll(() => loads).toBeGreaterThan(before)
  })
})
