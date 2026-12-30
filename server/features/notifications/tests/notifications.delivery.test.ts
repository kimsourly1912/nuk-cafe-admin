import { sendReport } from '#server/features/notifications/notifications.reports'
import { markDelivered, deliverDue, listDeliveries, purgeDeliveries, queueBakongTokenReminder, queueClosingSummaries, queueOrderAlert, queueServerErrorAlert, queueSupportOpenedAlert, retryDelivery, setNotificationRule } from '#server/features/notifications/notifications.delivery'
import { Api } from 'grammy'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { updateBranchSettings } from '#server/features/branches'
import type { Actor, BranchActor } from '#server/features/identity'
import { createCategory, createItem, publishItem } from '#server/features/menu'
import { payOrder, placeOrder } from '#server/features/orders'
import { outboxMessages } from '#server/features/platform/platform.schema'
import { closingInstant, routeOf, bakongReminderStage } from '#server/features/notifications/notifications.messages'
import * as repo from '#server/features/notifications/notifications.deliveries.repository'
import { notificationDeliveries, telegramDestinations } from '#server/features/notifications/notifications.schema'
import { telegramOverview } from '#server/features/notifications/notifications.service'
import type { TelegramSettings } from '#server/features/notifications/notifications.settings'
import { auditEvents } from '#server/db/tables'
import { createAdmin, createTestDb, createUser, ensureTenant, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

// Alerts, the closing summary and their delivery (step 8.1d, D113), against the real order services
// and a fake Telegram behind grammY's `Api` (its `fetch` replaced).

const SETTINGS: TelegramSettings = { botToken: '123:test', botUsername: 'nuk_cafe_bot', webhookSecret: 's'.repeat(40) }
// The cafe's address on the site: the buttons open its own pages (D141).
const CAFE_URL = 'https://nuk-cafe-staging.example.workers.dev/c/nuk'

type Answer = { ok: true, result: unknown } | { ok: false, error_code: number, description: string, parameters?: Record<string, unknown> }

class FakeTelegram {
  calls: { method: string, payload: Record<string, unknown> | null }[] = []
  answer: (method: string) => Answer = () => ({ ok: true, result: true })
  readonly api = new Api(SETTINGS.botToken, {
    fetch: (async (url: string | URL, init?: { body?: unknown }) => {
      const method = String(url).split('/').pop()!
      this.calls.push({ method, payload: typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null })
      return new Response(JSON.stringify(this.answer(method)), { headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch,
  })

  sent = (method = 'sendMessage') => this.calls.filter(c => c.method === method)
}

let db: Db
let telegram: FakeTelegram
let admin: Actor
let branchId: string

it('purges old delivery history in bounded batches across cafes, preserving newer records', async () => {
  const now = new Date()
  const other = await createAdmin(db, 'other-owner@example.com', 'other')
  await db.insert(telegramDestinations).values({ id: 'other-destination', tenantId: 'other', chatId: 'other-chat', kind: 'private', title: 'Other', connectedBy: other.userId })
  for (let i = 0; i < 3; i++) await db.insert(notificationDeliveries).values({ id: `old-${i}`, tenantId: i === 1 ? 'other' : TEST_TENANT, destinationId: i === 1 ? 'other-destination' : owner, kind: 'report', dedupeKey: `cleanup-${i}`, subject: 'Old', message: { html: 'Old' }, createdAt: new Date(now.getTime() - 91 * 86400_000) })
  await db.insert(notificationDeliveries).values({ id: 'recent', tenantId: TEST_TENANT, destinationId: owner, kind: 'report', dedupeKey: 'recent', subject: 'Recent', message: { html: 'Recent' }, createdAt: now })
  await expect(purgeDeliveries(db, now, 0)).rejects.toThrow(RangeError)
  expect(await purgeDeliveries(db, now, 2)).toBe(2)
  expect(await purgeDeliveries(db, now, 2)).toBe(1)
  expect(await purgeDeliveries(db, now, 2)).toBe(0)
  expect(await db.select().from(notificationDeliveries)).toMatchObject([{ id: 'recent' }])
})
let cashier: BranchActor
let sokha: Actor
let latte: { itemId: string, variationId: string }
let group: string
let owner: string

/** Local time in Phnom Penh (UTC+7). */
const at = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`)
const MON = '2026-09-28'
const TUE = '2026-09-29'

async function destination(title: string, kind: 'private' | 'group', chatId: string) {
  const id = newId()
  await db.insert(telegramDestinations).values({ id, tenantId: TEST_TENANT, chatId, kind, title, connectedBy: admin.userId })
  return id
}

async function place(when: Date, note: string | null = null) {
  const { orderId } = await placeOrder(db, sokha, {
    branchId,
    tableToken: null,
    lines: [{ itemId: latte.itemId, variationId: latte.variationId, modifierIds: [], quantity: 2, note }],
    expectedTotalMinor: 1750,
  }, crypto.randomUUID(), when)
  return orderId
}

const deliveries = () => db.select().from(notificationDeliveries)

beforeEach(async () => {
  db = await createTestDb()
  await setPlan(db, 'business')
  await setPlan(db, 'business', { tenantId: 'tenant-2' })
  telegram = new FakeTelegram()
  admin = { userId: (await createAdmin(db)).userId, tenantId: TEST_TENANT, role: 'owner' }
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh', status: 'active' })
  // Monday 07:00–21:00 only: Tuesday is a closed day.
  await updateBranchSettings(db, admin, branchId, { version: 1, hours: [{ weekday: 1, startMinute: 420, endMinute: 1260 }] })
  const coffee = await createCategory(db, admin, { name: 'Coffee', description: '', parentId: null, availabilityRuleIds: [] })
  const draft = await createItem(db, admin, { categoryId: coffee.id, name: 'Iced Latte', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 875, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  const published = await publishItem(db, admin, draft.id, { version: draft.version })
  latte = { itemId: published.id, variationId: published.variations[0]!.id }
  sokha = { userId: (await createUser(db, 'sokha@example.com', 'Sokha Chan')).id, tenantId: TEST_TENANT, role: 'customer' }
  cashier = { userId: (await createUser(db, 'dara@example.com', 'Dara Sok')).id, tenantId: TEST_TENANT, role: 'customer', branchId, branchRole: 'staff' }
  group = await destination('NUK Riverside Staff', 'group', '-100200')
  owner = await destination('Kim', 'private', '555')
})

describe('closing time', () => {
  const hours = (weekday: number, startMinute: number, endMinute: number) => ({ weekday, startMinute, endMinute })
  const zone = 'Asia/Phnom_Penh'

  it('is the end of the business day\'s last window, overnight and after midnight included', () => {
    expect(closingInstant([hours(1, 420, 1260)], MON, zone)).toEqual(at(MON, '21:00'))
    // Two windows: the later one closes the day.
    expect(closingInstant([hours(1, 420, 720), hours(1, 900, 1320)], MON, zone)).toEqual(at(MON, '22:00'))
    // Overnight: Monday 18:00 to 02:00 closes on Tuesday.
    expect(closingInstant([hours(1, 1080, 120)], MON, zone)).toEqual(at(TUE, '02:00'))
    // A window starting after midnight but before 04:00 belongs to the day before.
    expect(closingInstant([hours(1, 420, 1260), hours(2, 0, 90)], MON, zone)).toEqual(at(TUE, '01:30'))
    expect(closingInstant([hours(2, 0, 90)], TUE, zone)).toBeNull()
  })

  it('is none on a closed day (no summary, R4)', () => {
    expect(closingInstant([hours(1, 420, 1260)], TUE, zone)).toBeNull()
    expect(closingInstant([], MON, zone)).toBeNull()
  })

  const daily = (startMinute: number, endMinute: number) => [1, 2, 3, 4, 5, 6, 7].map(weekday => hours(weekday, startMinute, endMinute))

  it('a window open across 4:00 AM counts for both business days, and the first ends at 4:00 AM', () => {
    // Open 24 hours, midnight to midnight: Monday's business day ends at 04:00 on Tuesday.
    expect(closingInstant(daily(0, 1440), MON, zone)).toEqual(at(TUE, '04:00'))
    expect(closingInstant(daily(0, 0), MON, zone)).toEqual(at(TUE, '04:00'))
    // 03:30 to 14:00 every day: Tuesday's first half hour is still Monday's.
    expect(closingInstant(daily(210, 840), MON, zone)).toEqual(at(TUE, '04:00'))
    // The same on Tuesday only: the half hour is Monday's, the rest Tuesday's own.
    expect(closingInstant([hours(2, 210, 840)], MON, zone)).toEqual(at(TUE, '04:00'))
    expect(closingInstant([hours(2, 210, 840)], TUE, zone)).toEqual(at(TUE, '14:00'))
    // Ending at 04:00 exactly leaves nothing for the day that starts then.
    expect(closingInstant([hours(2, 0, 240)], MON, zone)).toEqual(at(TUE, '04:00'))
    expect(closingInstant([hours(2, 0, 240)], TUE, zone)).toBeNull()
    // Several windows: the last one still closes the day.
    expect(closingInstant([hours(1, 210, 600), hours(1, 1020, 1320)], MON, zone)).toEqual(at(MON, '22:00'))
    // Sunday night into Monday morning.
    expect(closingInstant([hours(1, 210, 840)], '2026-09-27', zone)).toEqual(at(MON, '04:00'))
  })

  it('hours opening at 4:00 AM or later close the day they opened, even after the next 4:00 AM', () => {
    expect(closingInstant([hours(1, 240, 720)], MON, zone)).toEqual(at(MON, '12:00'))
    expect(closingInstant([hours(1, 240, 720)], '2026-09-27', zone)).toBeNull()
    expect(closingInstant([hours(1, 1080, 300)], MON, zone)).toEqual(at(TUE, '05:00'))
    expect(closingInstant([hours(1, 1080, 300)], TUE, zone)).toBeNull()
  })

  it('follows the branch\'s clock in another zone, also when it changes', () => {
    expect(closingInstant(daily(0, 1440), MON, 'America/New_York')?.toISOString()).toBe('2026-09-29T08:00:00.000Z')
    // New York puts the clock back at 02:00 on Sunday 1 November 2026: 04:00 is then 09:00 UTC.
    expect(closingInstant([hours(7, 0, 240)], '2026-10-31', 'America/New_York')?.toISOString()).toBe('2026-11-01T09:00:00.000Z')
    expect(closingInstant(daily(0, 1440), '2026-10-31', 'America/New_York')?.toISOString()).toBe('2026-11-01T09:00:00.000Z')
  })
})

describe('order events', () => {
  it('placing and paying an order write neutral outbox events in their batches', async () => {
    const orderId = await place(at(MON, '10:00'))
    await payOrder(db, cashier, orderId, { version: 1, method: 'cash_usd' }, crypto.randomUUID(), at(MON, '10:05'))
    const events = await db.select().from(outboxMessages)
    expect(events.map(e => [e.kind, e.payload])).toEqual(expect.arrayContaining([['orders.placed', { orderId }], ['orders.paid', { orderId }]]))
  })
})

describe('alerts', () => {
  it('nothing is queued while no chat gets the notification', async () => {
    const orderId = await place(at(MON, '10:00'))
    expect(await queueOrderAlert(db, TEST_TENANT, 'new_order', orderId, CAFE_URL, at(MON, '10:00'))).toEqual([])
  })

  it('a new order goes to the chats that get it, once, with the lines, the note and Open order', async () => {
    await setNotificationRule(db, admin, { kind: 'new_order', destinationId: group, enabled: true, attachCsv: false })
    const orderId = await place(at(MON, '10:00'), 'less sugar')
    const ids = await queueOrderAlert(db, TEST_TENANT, 'new_order', orderId, CAFE_URL, at(MON, '10:00'))
    expect(ids).toHaveLength(1)
    // The outbox delivers at least once: a repeated event adds nothing.
    expect(await queueOrderAlert(db, TEST_TENANT, 'new_order', orderId, CAFE_URL, at(MON, '10:01'))).toEqual([])

    const report = await deliverDue(db, telegram.api, at(MON, '10:00'), { ids })
    expect(report).toEqual({ sent: 1, retried: 0, failed: 0 })
    const payload = telegram.sent()[0]!.payload!
    expect(payload.chat_id).toBe('-100200')
    expect(payload.text).toBe('🧾 <b>New order #001 · Riverside</b>\nPickup · Sokha\n\n2 × Iced Latte\n   ↳ <i>less sugar</i>\n\nTotal <b>$17.50</b>\n⏳ Waiting for payment. Preparation starts after payment.')
    expect(payload.reply_markup).toEqual({ inline_keyboard: [[{ text: 'Open order', url: `${CAFE_URL}/counter/${branchId}?order=${orderId}` }]] })
    expect(JSON.stringify(payload)).not.toContain('sokha@example.com')
    expect(await listDeliveries(db, TEST_TENANT)).toMatchObject([{ subject: 'New order #001', status: 'sent', destination: { title: 'NUK Riverside Staff' } }])
  })

  it('the same event handled twice at once still saves one delivery per chat (the dedupe index)', async () => {
    await setNotificationRule(db, admin, { kind: 'new_order', destinationId: group, enabled: true, attachCsv: false })
    const orderId = await place(at(MON, '10:00'))
    // The second run saves its delivery after the first checked and before it writes.
    const racing = interleaved(db, () => queueOrderAlert(db, TEST_TENANT, 'new_order', orderId, CAFE_URL, at(MON, '10:00')))
    await queueOrderAlert(racing, TEST_TENANT, 'new_order', orderId, CAFE_URL, at(MON, '10:00'))
    expect(await deliveries()).toHaveLength(1)
  })

  it('without an https site, there\'s no Open order button (Telegram refuses it)', async () => {
    await setNotificationRule(db, admin, { kind: 'payment', destinationId: group, enabled: true, attachCsv: false })
    const orderId = await place(at(MON, '10:00'))
    await payOrder(db, cashier, orderId, { version: 1, method: 'khqr', reference: null }, crypto.randomUUID(), at(MON, '10:05'))
    const ids = await queueOrderAlert(db, TEST_TENANT, 'payment', orderId, 'http://localhost:3000', at(MON, '10:05'))
    await deliverDue(db, telegram.api, at(MON, '10:05'), { ids })
    const payload = telegram.sent()[0]!.payload!
    expect(payload.text).toBe('✅ <b>Paid #001 · Riverside</b>\nPickup · Sokha · KHQR $17.50\nPreparation can start.')
    expect(payload.reply_markup).toBeUndefined()
  })
})

describe('delivery', () => {
  async function queued() {
    await setNotificationRule(db, admin, { kind: 'new_order', destinationId: group, enabled: true, attachCsv: false })
    const orderId = await place(at(MON, '10:00'))
    const [id] = await queueOrderAlert(db, TEST_TENANT, 'new_order', orderId, CAFE_URL, at(MON, '10:00'))
    return id!
  }
  const row = async (id: string) => (await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id)))[0]!

  it('waits as long as Telegram asks, without counting it as a failure', async () => {
    const id = await queued()
    telegram.answer = () => ({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 7 } })
    expect(await deliverDue(db, telegram.api, at(MON, '10:00'))).toEqual({ sent: 0, retried: 1, failed: 0 })
    expect(await row(id)).toMatchObject({ status: 'pending', nextAttemptAt: new Date(at(MON, '10:00').getTime() + 7000), lastError: 'Telegram asked to wait 7 seconds.' })
    // Not due before then.
    expect(await deliverDue(db, telegram.api, new Date(at(MON, '10:00').getTime() + 6000))).toEqual({ sent: 0, retried: 0, failed: 0 })
  })

  it('backs off 1, 2, 4 … minutes and fails after 8 tries; Retry sends the same message', async () => {
    const id = await queued()
    telegram.answer = () => ({ ok: false, error_code: 500, description: 'Internal Server Error' })
    let now = at(MON, '10:00')
    for (let attempt = 1; attempt <= 8; attempt++) {
      await deliverDue(db, telegram.api, now)
      now = (await row(id)).nextAttemptAt
    }
    expect(await row(id)).toMatchObject({ status: 'failed', attempts: 8, lastError: 'Telegram didn\'t accept it after 8 tries.' })
    expect(telegram.sent()).toHaveLength(8)

    telegram.answer = () => ({ ok: true, result: true })
    expect(await retryDelivery(db, telegram.api, admin, id, now)).toMatchObject({ status: 'sent', attempts: 1 })
    expect(telegram.sent()[8]!.payload!.text).toBe(telegram.sent()[0]!.payload!.text)
    await expectApiError(() => retryDelivery(db, telegram.api, admin, id, now), 409, 'INVALID_STATE')
  })

  it('a chat that blocked the bot fails at once and is marked blocked', async () => {
    const id = await queued()
    telegram.answer = () => ({ ok: false, error_code: 403, description: 'Forbidden: bot was kicked from the supergroup chat' })
    expect(await deliverDue(db, telegram.api, at(MON, '10:00'))).toEqual({ sent: 0, retried: 0, failed: 1 })
    expect(await row(id)).toMatchObject({ status: 'failed', lastError: 'The bot was removed or blocked in this chat.' })
    expect((await telegramOverview(db, TEST_TENANT, SETTINGS)).destinations.find(d => d.id === group)?.status).toBe('blocked')
    await expectApiError(() => retryDelivery(db, telegram.api, admin, id, at(MON, '10:05')), 409, 'TELEGRAM_BLOCKED')
  })

  it('fences success, failure and retry from an expired notification claim', async () => {
    const id = await queued()
    const [due] = await repo.dueDeliveries(db, at(MON, '10:00'), 5)
    const old = (await repo.claimDelivery(db, due!.tenantId, due!.id, at(MON, '10:02'), at(MON, '10:00')))!
    const current = (await repo.claimDelivery(db, old.tenantId, old.id, at(MON, '10:05'), at(MON, '10:03')))!
    expect(current.attempts).toBe(2)
    expect(await markDelivered(db, TEST_TENANT, id, old.claimToken, group, at(MON, '10:03'))).toBe(false)
    expect(await repo.markRetry(db, TEST_TENANT, id, old.claimToken, at(MON, '10:04'), 'old retry')).toBe(false)
    expect(await repo.markFailed(db, TEST_TENANT, id, old.claimToken, 'old failure')).toBe(false)
    expect(await markDelivered(db, TEST_TENANT, id, current.claimToken, group, at(MON, '10:04'))).toBe(true)
    expect(await row(id)).toMatchObject({ status: 'sent', attempts: 2, claimToken: null })
  })

  it('a claimed delivery isn\'t sent by an overlapping run', async () => {
    const id = await queued()
    const [due] = await repo.dueDeliveries(db, at(MON, '10:00'), 5)
    expect(await repo.claimDelivery(db, due!.tenantId, due!.id, at(MON, '10:02'), at(MON, '10:00'))).toBeTruthy()
    expect(await repo.claimDelivery(db, due!.tenantId, due!.id, at(MON, '10:02'), at(MON, '10:00'))).toBeUndefined()
    expect(await deliverDue(db, telegram.api, at(MON, '10:01'))).toEqual({ sent: 0, retried: 0, failed: 0 })
    expect((await row(id)).attempts).toBe(1)
  })
})

describe('closing summary', () => {
  beforeEach(async () => {
    await setNotificationRule(db, admin, { kind: 'closing_summary', destinationId: owner, enabled: true, attachCsv: true })
    const orderId = await place(at(MON, '10:00'))
    await payOrder(db, cashier, orderId, { version: 1, method: 'cash_usd' }, crypto.randomUUID(), at(MON, '10:05'))
  })

  it('is queued 30 minutes after closing, once, with the CSV as its own message', async () => {
    expect(await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(MON, '21:29'))).toEqual([])
    const ids = await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(MON, '21:30'))
    expect(ids).toHaveLength(2)
    expect(await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(MON, '21:31'))).toEqual([])

    await deliverDue(db, telegram.api, at(MON, '21:31'))
    const text = telegram.sent()[0]!.payload!
    expect(text.text).toContain('<b>Closing summary · Riverside</b>\nMon 28 Sep 2026')
    expect(text.text).toContain('Paid sales <b>$17.50</b> · 1 order')
    expect(text.reply_markup).toEqual({ inline_keyboard: [[{ text: 'View full report', url: `${CAFE_URL}/admin/reports/summary?branch=${branchId}&from=${MON}&to=${MON}` }]] })
    expect(telegram.sent('sendDocument')).toHaveLength(1)
    expect((await listDeliveries(db, TEST_TENANT)).map(d => d.subject).sort()).toEqual(['Closing summary · Mon 28 Sep 2026', 'Closing summary · Mon 28 Sep 2026 · CSV'])
  })

  it.each([
    ['open 24 hours', 0, 1440, '04:30'],
    ['open 3:30 AM to 2 PM', 210, 840, '04:30'],
    ['open 7 AM to 2 AM', 420, 120, '02:30'],
  ])('%s: every business day is sent once, soon after its own end', async (_name, startMinute, endMinute, sentAt) => {
    await updateBranchSettings(db, admin, branchId, { version: 2, hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute, endMinute })) })
    const sent: [string, string][] = []
    // Every half hour for a week from Tuesday 00:00, before Monday's summary is due.
    const start = at(TUE, '00:00').getTime()
    for (let half = 0; half < 7 * 48; half++) {
      const now = new Date(start + half * 30 * 60_000)
      const ids = await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, now)
      for (const d of (await deliveries()).filter(d => ids.includes(d.id) && !d.dedupeKey.endsWith(':csv'))) {
        sent.push([d.dedupeKey.split(':').at(-1)!, new Date(now.getTime() + 7 * 60 * 60_000).toISOString().slice(0, 16)])
      }
    }
    const dates = [MON, TUE, '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05']
    expect(sent).toEqual(dates.slice(0, 7).map((date, i) => [date, `${dates[i + 1]}T${sentAt}`]))
  })

  it('each branch\'s summary links to its own report, never another branch or cafe', async () => {
    const airport = newId()
    await insertBranch(db, { id: airport, name: 'Airport', timezone: 'Asia/Phnom_Penh', status: 'active' })
    await updateBranchSettings(db, admin, airport, { version: 1, hours: [{ weekday: 1, startMinute: 420, endMinute: 1260 }] })
    const elsewhere = newId()
    await insertBranch(db, { id: elsewhere, name: 'Elsewhere', timezone: 'Asia/Phnom_Penh', status: 'active', tenantId: 'other-cafe' })
    await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(MON, '21:30'))
    const messages = (await deliveries()).filter(d => !d.dedupeKey.endsWith(':csv')).map(d => d.message)
    const link = (name: string) => messages.find(m => m.html.includes(`Closing summary · ${name}`))?.button?.url
    expect(messages).toHaveLength(2)
    expect(link('Riverside')).toBe(`${CAFE_URL}/admin/reports/summary?branch=${branchId}&from=${MON}&to=${MON}`)
    expect(link('Airport')).toBe(`${CAFE_URL}/admin/reports/summary?branch=${airport}&from=${MON}&to=${MON}`)
    expect(JSON.stringify(messages)).not.toContain(elsewhere)
  })

  it('sends the file under a Khmer branch\'s own name', async () => {
    const khmer = newId()
    await insertBranch(db, { id: khmer, name: 'សាខាភ្នំពេញ', timezone: 'Asia/Phnom_Penh', status: 'active' })
    await updateBranchSettings(db, admin, khmer, { version: 1, hours: [{ weekday: 1, startMinute: 420, endMinute: 1260 }] })
    await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(MON, '21:30'))
    const files: string[] = []
    const api = new Api(SETTINGS.botToken, {
      fetch: (async (url: string | URL, init?: { body?: BodyInit }) => {
        if (String(url).endsWith('/sendDocument')) files.push(await new Response(init!.body).text())
        return new Response(JSON.stringify({ ok: true, result: true }), { headers: { 'content-type': 'application/json' } })
      }) as unknown as typeof fetch,
    })
    await deliverDue(db, api, at(MON, '21:31'))
    expect(files.map(body => /filename=(.+)\r\n/.exec(body)?.[1]).sort()).toEqual([`riverside-${MON}-summary.csv`, `សាខាភ្នំពេញ-${MON}-summary.csv`])
  })

  it('isn\'t sent on a closed day, or late after downtime', async () => {
    expect(await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(TUE, '22:00'))).toEqual([])
    // 12 hours after it was due: skipped rather than sent the next morning.
    expect(await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(TUE, '09:30'))).toEqual([])
  })

  describe('across a pause of the cafe (D319)', () => {
    const paused = (from: Date, to: Date, tenantId = TEST_TENANT) => db.insert(auditEvents).values([
      { tenantId, action: 'tenant.suspend', targetType: 'tenant', targetId: tenantId, at: from },
      { tenantId, action: 'tenant.resume', targetType: 'tenant', targetId: tenantId, at: to },
    ])
    const dates = async (now: Date) => {
      const ids = await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, now)
      return (await deliveries()).filter(d => ids.includes(d.id) && !d.dedupeKey.endsWith(':csv')).map(d => d.dedupeKey.split(':').at(-1))
    }

    it('a summary whose 12 hours passed meanwhile goes once after Resume', async () => {
      await paused(at(MON, '15:00'), at('2026-10-01', '10:00'))
      expect(await dates(at('2026-10-01', '10:00'))).toEqual([MON])
      expect(await dates(at('2026-10-01', '10:01'))).toEqual([])
      // One already sent before a pause isn't sent again after it.
      await paused(at('2026-10-01', '10:02'), at('2026-10-02', '10:00'))
      expect(await dates(at('2026-10-02', '10:00'))).toEqual([])
    })

    it('only the hours the cafe was open for count towards the 12', async () => {
      // Due at 21:30: 11 hours pass before the pause, one is left after it.
      await paused(at(TUE, '08:30'), at('2026-10-05', '03:00'))
      expect(await dates(at('2026-10-05', '04:00'))).toEqual([])
      expect(await dates(at('2026-10-05', '03:59'))).toEqual([MON])
    })

    it('a day paused from start to close has no summary, and another cafe\'s pause changes nothing', async () => {
      await updateBranchSettings(db, admin, branchId, { version: 2, hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 420, endMinute: 1260 })) })
      await ensureTenant(db, 'other-cafe')
      await paused(at(MON, '15:00'), at('2026-10-01', '10:00'), 'other-cafe')
      expect(await dates(at('2026-10-01', '10:00'))).toEqual([])
      await paused(at(MON, '15:00'), at('2026-10-01', '22:00'))
      // Tuesday to Wednesday were paused all day; Thursday too, until after it closed.
      expect(await dates(at('2026-10-01', '22:00'))).toEqual([MON])
    })

    it('one older than the kept history is not sent: nothing would remember it', async () => {
      await paused(at(MON, '15:00'), at('2026-12-28', '10:00'))
      expect(await dates(at('2026-12-28', '10:00'))).toEqual([])
    })
  })

  it('a chat added later still gets that day\'s summary; the others don\'t get it twice', async () => {
    await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(MON, '21:30'))
    await setNotificationRule(db, admin, { kind: 'closing_summary', destinationId: group, enabled: true, attachCsv: false })
    const ids = await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(MON, '21:40'))
    expect(ids).toHaveLength(1)
    expect((await deliveries()).filter(d => d.destinationId === group)).toHaveLength(1)
  })
})

describe('rules and history', () => {
  it('turns a notification on and off per chat; a disconnected chat is 404', async () => {
    await setNotificationRule(db, admin, { kind: 'closing_summary', destinationId: owner, enabled: true, attachCsv: true })
    // Only closing summaries carry a CSV.
    const rules = await setNotificationRule(db, admin, { kind: 'new_order', destinationId: group, enabled: true, attachCsv: true })
    expect(rules).toEqual(expect.arrayContaining([
      { kind: 'closing_summary', destinationId: owner, attachCsv: true },
      { kind: 'new_order', destinationId: group, attachCsv: false },
    ]))
    expect(await setNotificationRule(db, admin, { kind: 'new_order', destinationId: group, enabled: false, attachCsv: false })).toEqual([{ kind: 'closing_summary', destinationId: owner, attachCsv: true }])
    await db.update(telegramDestinations).set({ status: 'disconnected' }).where(eq(telegramDestinations.id, group))
    await expectApiError(() => setNotificationRule(db, admin, { kind: 'new_order', destinationId: group, enabled: true, attachCsv: false }), 404, 'NOT_FOUND')
  })

  it('a report sent from the portal is in the history, as sent', async () => {
    await sendReport(db, telegram.api, admin, crypto.randomUUID(), { destinationId: owner, report: {}, attachCsv: false }, async () => ({ subject: 'Summary · Mon 28 Sep 2026', html: '<b>Summary</b>', audit: {} }), at(MON, '12:00'))
    expect(await listDeliveries(db, TEST_TENANT)).toMatchObject([{ kind: 'report', subject: 'Summary · Mon 28 Sep 2026', status: 'sent', destination: { title: 'Kim' } }])
  })
})

describe('server errors (step 10.4, D119)', () => {
  const failed = (path: string, requestId = 'req-1') => ({ method: 'POST', path, status: 500, requestId })

  it('names ids in a route once, so one broken page is one alert', () => {
    expect(routeOf('/api/shop/orders/01a0f33c-3eb1-71c2-8deb-d67aee32e4c9/cancel?x=1')).toBe('/api/shop/orders/{id}/cancel')
    expect(routeOf('/api/admin/menu/items')).toBe('/api/admin/menu/items')
  })

  it('queues nothing without a chat that wants them; with one, the route, status and request id, never the error\'s text', async () => {
    expect(await queueServerErrorAlert(db, TEST_TENANT, failed('/api/shop/orders'), at(MON, '10:00'))).toEqual([])
    await setNotificationRule(db, admin, { kind: 'server_error', destinationId: owner, enabled: true, attachCsv: false })
    const ids = await queueServerErrorAlert(db, TEST_TENANT, failed('/api/shop/orders'), at(MON, '10:00'))
    expect(ids).toHaveLength(1)
    const [row] = await deliveries()
    expect(row).toMatchObject({ kind: 'server_error', destinationId: owner, subject: 'Server error · POST /api/shop/orders' })
    expect(row!.message.html).toContain('<code>POST /api/shop/orders</code>')
    expect(row!.message.html).toContain('500 · request <code>req-1</code>')

    await deliverDue(db, telegram.api, at(MON, '10:00'), { ids })
    expect(telegram.sent()).toHaveLength(1)
    expect(telegram.sent()[0]!.payload).toMatchObject({ chat_id: '555', parse_mode: 'HTML' })
  })

  it('at most one per route and chat in 15 minutes, even when two failures land at once', async () => {
    await setNotificationRule(db, admin, { kind: 'server_error', destinationId: owner, enabled: true, attachCsv: false })
    await setNotificationRule(db, admin, { kind: 'server_error', destinationId: group, enabled: true, attachCsv: false })
    const [first, second] = await Promise.all([
      queueServerErrorAlert(db, TEST_TENANT, failed('/api/shop/orders/01a0f33c-3eb1-71c2-8deb-d67aee32e4c9/cancel', 'a'), at(MON, '10:01')),
      queueServerErrorAlert(db, TEST_TENANT, failed('/api/shop/orders/01a0f33c-3eb1-71c2-8deb-d67aee32e4c8/cancel', 'b'), at(MON, '10:02')),
    ])
    expect(first!.length + second!.length).toBe(2)
    expect(await deliveries()).toHaveLength(2)
    // Another route is its own alert; the same route in the next window alerts again.
    expect(await queueServerErrorAlert(db, TEST_TENANT, failed('/api/admin/staff'), at(MON, '10:03'))).toHaveLength(2)
    expect(await queueServerErrorAlert(db, TEST_TENANT, failed('/api/shop/orders/01a0f33c-3eb1-71c2-8deb-d67aee32e4c9/cancel'), at(MON, '10:16'))).toHaveLength(2)
    expect(await deliveries()).toHaveLength(6)
  })

  it('a blocked chat gets none', async () => {
    await setNotificationRule(db, admin, { kind: 'server_error', destinationId: owner, enabled: true, attachCsv: false })
    await db.update(telegramDestinations).set({ status: 'blocked' }).where(eq(telegramDestinations.id, owner))
    expect(await queueServerErrorAlert(db, TEST_TENANT, failed('/api/shop/orders'), at(MON, '10:00'))).toEqual([])
  })
})

describe('the Bakong token\'s reminders (step 10.16, D132)', () => {
  /** The token stops working at 07:00 on Mon 2026-12-21 in Phnom Penh. */
  const EXPIRES = new Date('2026-12-21T07:00:00+07:00')
  const before = (days: number, hours = 0) => new Date(EXPIRES.getTime() - (days * 24 + hours) * 3_600_000)

  it('is due 14, 7, 3 and 1 days before and on the day; a late server sends the next one down', () => {
    expect(bakongReminderStage(EXPIRES, before(20))).toBeNull()
    expect(bakongReminderStage(EXPIRES, before(14, 1))).toBeNull()
    expect(bakongReminderStage(EXPIRES, before(14))).toBe(14)
    expect(bakongReminderStage(EXPIRES, before(8))).toBe(14)
    expect(bakongReminderStage(EXPIRES, before(6))).toBe(7)
    expect(bakongReminderStage(EXPIRES, before(3))).toBe(3)
    expect(bakongReminderStage(EXPIRES, before(0, 5))).toBe(1)
    expect(bakongReminderStage(EXPIRES, EXPIRES)).toBe(0)
    expect(bakongReminderStage(EXPIRES, before(-30))).toBe(0)
  })

  it('goes once per stage to the chats that get server errors, with the date and what to do', async () => {
    expect(await queueBakongTokenReminder(db, TEST_TENANT, EXPIRES, CAFE_URL, before(7))).toEqual([])
    await setNotificationRule(db, admin, { kind: 'server_error', destinationId: owner, enabled: true, attachCsv: false })
    expect(await queueBakongTokenReminder(db, TEST_TENANT, EXPIRES, CAFE_URL, before(20))).toEqual([])
    expect(await queueBakongTokenReminder(db, TEST_TENANT, null, CAFE_URL, before(7))).toEqual([])

    const ids = await queueBakongTokenReminder(db, TEST_TENANT, EXPIRES, CAFE_URL, before(7))
    expect(ids).toHaveLength(1)
    // Every minute after that, nothing more until the next stage.
    expect(await queueBakongTokenReminder(db, TEST_TENANT, EXPIRES, CAFE_URL, before(6, 23))).toEqual([])
    expect(await queueBakongTokenReminder(db, TEST_TENANT, EXPIRES, CAFE_URL, before(4))).toEqual([])
    const [row] = await deliveries()
    expect(row).toMatchObject({ kind: 'server_error', destinationId: owner, subject: 'Bakong token expires in 7 days' })
    expect(row!.message.html).toContain('<b>The Bakong token expires in 7 days</b> (21 Dec 2026)')
    expect(row!.message.html).toContain('replace it on Payments')
    expect(row!.message.button).toEqual({ text: 'Open Payments', url: `${CAFE_URL}/admin/payments` })

    await deliverDue(db, telegram.api, before(7), { ids })
    expect(telegram.sent()).toHaveLength(1)

    expect(await queueBakongTokenReminder(db, TEST_TENANT, EXPIRES, CAFE_URL, before(3))).toHaveLength(1)
    expect(await queueBakongTokenReminder(db, TEST_TENANT, EXPIRES, CAFE_URL, EXPIRES)).toHaveLength(1)
    expect(await queueBakongTokenReminder(db, TEST_TENANT, EXPIRES, CAFE_URL, before(-2))).toEqual([])
    expect((await deliveries()).map(d => d.subject)).toEqual(['Bakong token expires in 7 days', 'Bakong token expires in 3 days', 'Bakong token expired'])
    expect((await deliveries())[2]!.message.html).toContain('<b>The Bakong token has expired</b>')
  })

  it('starts over for a new token; two runs at once queue one per chat', async () => {
    await setNotificationRule(db, admin, { kind: 'server_error', destinationId: owner, enabled: true, attachCsv: false })
    await setNotificationRule(db, admin, { kind: 'server_error', destinationId: group, enabled: true, attachCsv: false })
    const [first, second] = await Promise.all([
      queueBakongTokenReminder(db, TEST_TENANT, EXPIRES, CAFE_URL, before(1)),
      queueBakongTokenReminder(db, TEST_TENANT, EXPIRES, CAFE_URL, before(1)),
    ])
    expect(first!.length + second!.length).toBe(2)
    const renewed = new Date(EXPIRES.getTime() + 90 * 24 * 3_600_000)
    expect(await queueBakongTokenReminder(db, TEST_TENANT, renewed, CAFE_URL, new Date(renewed.getTime() - 24 * 3_600_000))).toHaveLength(2)
    expect(await deliveries()).toHaveLength(4)
  })
})

describe('platform support opened (D193)', () => {
  const VISIT = { name: 'Ops', expiresAt: new Date('2026-10-19T06:00:00Z') }

  it('goes once per chat and visit to the chats that get operational alerts, with who and until when', async () => {
    expect(await queueSupportOpenedAlert(db, TEST_TENANT, 'visit-1', VISIT, CAFE_URL)).toEqual([])
    await setNotificationRule(db, admin, { kind: 'server_error', destinationId: owner, enabled: true, attachCsv: false })

    const ids = await queueSupportOpenedAlert(db, TEST_TENANT, 'visit-1', VISIT, CAFE_URL)
    expect(ids).toHaveLength(1)
    // The same visit again adds nothing; a new visit is a new message.
    expect(await queueSupportOpenedAlert(db, TEST_TENANT, 'visit-1', VISIT, CAFE_URL)).toEqual([])
    expect(await queueSupportOpenedAlert(db, TEST_TENANT, 'visit-2', VISIT, CAFE_URL)).toHaveLength(1)

    const [row] = await deliveries()
    expect(row).toMatchObject({ kind: 'server_error', destinationId: owner, subject: 'Platform support opened' })
    expect(row!.message.html).toContain('<b>Platform support opened your cafe</b>')
    expect(row!.message.html).toContain('Ops is looking at your admin, read-only, until 19 Oct, 13:00')
    expect(row!.message.button).toEqual({ text: 'Open Platform support', url: `${CAFE_URL}/admin/support` })

    await deliverDue(db, telegram.api, undefined, { ids })
    expect(telegram.sent()).toHaveLength(1)
  })

  it('names nobody it cannot find, and never reaches another cafe\'s chats', async () => {
    // Another cafe's chat gets operational alerts too: ours must not reach it.
    await ensureTenant(db, 'tenant-2', 'brown-bean')
    const other = await createAdmin(db, 'other-owner@example.com', 'tenant-2')
    await db.insert(telegramDestinations).values({ id: 'other-chat', tenantId: 'tenant-2', chatId: '999', kind: 'private', title: 'Other', connectedBy: other.userId })
    await setNotificationRule(db, { ...other, tenantId: 'tenant-2', role: 'owner' }, { kind: 'server_error', destinationId: 'other-chat', enabled: true, attachCsv: false })
    await setNotificationRule(db, admin, { kind: 'server_error', destinationId: owner, enabled: true, attachCsv: false })
    await queueSupportOpenedAlert(db, TEST_TENANT, 'visit-0', VISIT, CAFE_URL)
    expect((await deliveries()).map(d => d.destinationId)).toEqual([owner])

    await queueSupportOpenedAlert(db, TEST_TENANT, 'visit-1', { ...VISIT, name: null }, CAFE_URL)
    expect((await deliveries()).find(d => d.dedupeKey === 'support_open:visit-1')!.message.html).toContain('Someone from the platform team is looking')
  })
})

describe('the cafe\'s plan (D328)', () => {
  /** Paid until 21 September: Monday 28 September is the 7th extra day. */
  const lastExtraDay = () => setPlan(db, 'business', { paidUntil: '2026-09-21' })
  const rule = (kind: 'new_order' | 'payment' | 'closing_summary' | 'server_error', enabled = true) =>
    setNotificationRule(db, admin, { kind, destinationId: owner, enabled, attachCsv: kind === 'closing_summary' })

  it('order alerts stop after the 7th extra day and go again after a renewal, with the same rules', async () => {
    await rule('new_order')
    await rule('payment')
    await lastExtraDay()
    const orderId = await place(at(MON, '20:00'))
    expect(await queueOrderAlert(db, TEST_TENANT, 'new_order', orderId, undefined, at(MON, '23:59'))).toHaveLength(1)
    for (const kind of ['new_order', 'payment'] as const) {
      expect(await queueOrderAlert(db, TEST_TENANT, kind, orderId, undefined, at(TUE, '00:00'))).toEqual([])
    }
    // Another cafe's plan is not ours.
    await setPlan(db, 'free', { tenantId: 'tenant-2' })
    await setPlan(db, 'regular')
    const another = await place(at(MON, '20:10'))
    expect(await queueOrderAlert(db, TEST_TENANT, 'new_order', another, undefined, at(TUE, '00:00'))).toHaveLength(1)
  })

  it('a closing summary skipped on Free isn\'t sent for old days after an upgrade', async () => {
    await rule('closing_summary')
    await place(at(MON, '10:00'))
    await setPlan(db, 'free')
    expect(await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(MON, '21:30'))).toEqual([])
    await setPlan(db, 'regular')
    // More than 12 hours after it was due.
    expect(await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at(TUE, '09:30'))).toEqual([])
    expect(await queueClosingSummaries(db, TEST_TENANT, CAFE_URL, at('2026-10-05', '21:30'))).toHaveLength(2)
    const days = (await deliveries()).filter(d => d.kind === 'closing_summary').map(d => d.dedupeKey)
    expect(days.every(key => key.includes('2026-10-05'))).toBe(true)
  })

  it('without the plan: a paid alert can be turned off, not on; the safety alert both', async () => {
    await rule('payment')
    await setPlan(db, 'free')
    for (const kind of ['new_order', 'payment', 'closing_summary'] as const) {
      await expect(rule(kind)).rejects.toMatchObject({ statusCode: 403, data: { code: 'PLAN_REQUIRED', plan: { feature: 'telegramAlerts' } } })
      await rule(kind, false)
    }
    await rule('server_error')
    await rule('server_error', false)
  })

  it('server errors, the Bakong token and an opened support visit are told on Free too', async () => {
    await setPlan(db, 'free')
    await rule('server_error')
    const now = at(MON, '10:00')
    expect(await queueServerErrorAlert(db, TEST_TENANT, { path: '/api/shop/orders', method: 'POST', status: 500, requestId: 'r' }, now)).toHaveLength(1)
    expect(await queueBakongTokenReminder(db, TEST_TENANT, new Date(now.getTime() + 86_400_000), CAFE_URL, now)).toHaveLength(1)
    expect(await queueSupportOpenedAlert(db, TEST_TENANT, 'visit-1', { name: 'Ops', expiresAt: at(MON, '11:00') }, CAFE_URL, now)).toHaveLength(1)
  })

  it('sending again asks for what the message belongs to; a server error always goes', async () => {
    const failed = async (kind: 'payment' | 'report' | 'server_error') => {
      const id = newId()
      await db.insert(notificationDeliveries).values({ id, tenantId: TEST_TENANT, destinationId: owner, kind, dedupeKey: `${kind}:${id}`, subject: 'x', message: { html: 'x', ...(kind === 'report' && { manualReport: { audit: { attachCsv: false } } }) }, status: 'failed', createdAt: new Date(), nextAttemptAt: new Date() })
      return id
    }
    const ids = { payment: await failed('payment'), report: await failed('report'), server_error: await failed('server_error') }
    await setPlan(db, 'free')
    const retry = (id: string) => retryDelivery(db, telegram.api, admin, id, undefined, async () => {})
    await expect(retry(ids.payment)).rejects.toMatchObject({ data: { plan: { feature: 'telegramAlerts' } } })
    await expect(retry(ids.report)).rejects.toMatchObject({ data: { plan: { feature: 'fullReports' } } })
    await retry(ids.server_error)
    await setPlan(db, 'regular')
    await retry(ids.payment)
    // Past the plan: this made-up report has no send of its own to continue.
    await expectApiError(() => retry(ids.report), 409, 'REPORT_DELIVERY_IN_PROGRESS')
  })
})
