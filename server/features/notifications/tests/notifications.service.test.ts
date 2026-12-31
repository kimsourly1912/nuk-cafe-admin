import { Api } from 'grammy'
import type { Update } from 'grammy/types'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { auditEvents, member, organization, user } from '#server/db/tables'
import type { Actor } from '#server/features/identity'
import { deliverDue, listDeliveries, retryDelivery, setNotificationRule, telegramDeliveryHealth } from '#server/features/notifications/notifications.delivery'
import { sendReport } from '#server/features/notifications/notifications.reports'
import { notificationDeliveries, notificationRules, telegramDestinations, telegramLinks } from '#server/features/notifications/notifications.schema'
import { cancelLink, confirmLink, createLink, disconnectDestination, getLink, handleUpdate, listDestinations, sendTestMessage, telegramOverview } from '#server/features/notifications/notifications.service'
import { chatTitle, hashLinkCode, secretMatches, startCode } from '#server/features/notifications/notifications.rules'
import type { TelegramSettings } from '#server/features/notifications/notifications.settings'
import { telegramSettingsFrom } from '#server/features/notifications/notifications.settings'
import { apiContract } from '#shared/contracts/api'
import { expireIdempotencyKeys } from '#server/features/platform'
import { idempotencyKeys } from '#server/features/platform/platform.schema'
import { expectOutput } from '#server/tests/support/contract'
import { createAdmin, createTestDb, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved, interleavedRead } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'

// Telegram (step 8.1c, D112) against the migrations, with grammY's real `Api` talking to a fake
// Telegram through its `fetch` option: every call the bot makes is recorded and answered here.

const SETTINGS: TelegramSettings = { botToken: '123:test', botUsername: 'NukCafeBot', webhookSecret: 's'.repeat(40) }

interface Call { method: string, payload: Record<string, unknown> | null }
type Answer = { ok: true, result: unknown } | { ok: false, error_code: number, description: string, parameters?: Record<string, unknown> }

/** The bot's id is the token's first part. */
const BOT = { id: Number(SETTINGS.botToken.split(':')[0]), is_bot: true, first_name: 'Bot' }

class FakeTelegram {
  calls: Call[] = []
  answers: Record<string, (payload: Record<string, unknown> | null) => Answer | Promise<Answer>> = {}
  /** What Telegram says about the bot itself, in any chat. */
  bot: Answer = { ok: true, result: { status: 'member', user: BOT } }
  readonly api = new Api(SETTINGS.botToken, {
    fetch: (async (url: string | URL, init?: { body?: unknown }) => {
      const method = String(url).split('/').pop()!
      const payload = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
      this.calls.push({ method, payload })
      const aboutBot = method === 'getChatMember' && payload?.user_id === BOT.id
      const answer = aboutBot ? this.bot : await this.answers[method]?.(payload) ?? { ok: true, result: method === 'getChatMemberCount' ? 8 : true }
      return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch,
  })

  sent = (method = 'sendMessage') => this.calls.filter(c => c.method === method)
  lastText = () => this.sent().at(-1)?.payload?.text as string | undefined
}

let db: Db
let telegram: FakeTelegram
let admin: Actor
let otherAdmin: Actor
const now = new Date('2026-09-30T05:00:00Z')
const later = (minutes: number) => new Date(now.getTime() + minutes * 60_000)

let updateId = 1
const privateChat = { id: 555, type: 'private' as const, first_name: 'Sokha', last_name: 'Chan' }
const group = { id: -100200, type: 'supergroup' as const, title: 'NUK Riverside Staff' }
const person = { id: 555, is_bot: false, first_name: 'Sokha' }

function message(chat: Update['message'] extends infer M ? M extends { chat: infer C } ? C : never : never, text: string, from = person): Update {
  return { update_id: updateId++, message: { message_id: updateId, date: 0, chat, from, text } } as Update
}

/** The code in a link's URL (the database only has its hash). */
const codeOf = (url: string) => new URL(url).searchParams.get('start') ?? new URL(url).searchParams.get('startgroup')!

beforeEach(async () => {
  db = await createTestDb()
  await setPlan(db, 'business')
  telegram = new FakeTelegram()
  admin = { userId: (await createAdmin(db)).userId, tenantId: TEST_TENANT, role: 'owner' }
  otherAdmin = { userId: (await createAdmin(db)).userId, tenantId: TEST_TENANT, role: 'owner' }
})

describe('settings and rules', () => {
  it('is off without a token, and refuses a half-set one', async () => {
    expect(telegramSettingsFrom({})).toBeNull()
    expect(telegramSettingsFrom({ botToken: '1:x', botUsername: '@NukCafeBot', webhookSecret: 'a'.repeat(32) })).toEqual({ botToken: '1:x', botUsername: 'NukCafeBot', webhookSecret: 'a'.repeat(32) })
    await expectApiError(() => telegramSettingsFrom({ botToken: '1:x', webhookSecret: 'a'.repeat(32) }), 500, 'TELEGRAM_NOT_CONFIGURED')
    await expectApiError(() => telegramSettingsFrom({ botToken: '1:x', botUsername: 'NukCafeBot', webhookSecret: 'short' }), 500, 'TELEGRAM_NOT_CONFIGURED')
    expect(await telegramOverview(db, TEST_TENANT, null)).toEqual({ enabled: false, botUsername: null, destinations: [], lostChats: [], rules: [] })
  })

  it('reads start codes and compares the webhook secret', () => {
    expect(startCode('/start abc-DEF_1', 'NukCafeBot')).toBe('abc-DEF_1')
    expect(startCode('/start@nukcafebot abc', 'NukCafeBot')).toBe('abc')
    expect(startCode('/start@OtherBot abc', 'NukCafeBot')).toBeNull()
    expect(startCode('/start', 'NukCafeBot')).toBeNull()
    expect(startCode('/start a b', 'NukCafeBot')).toBeNull()
    expect(secretMatches(SETTINGS.webhookSecret, SETTINGS.webhookSecret)).toBe(true)
    expect(secretMatches(`${SETTINGS.webhookSecret}x`, SETTINGS.webhookSecret)).toBe(false)
    expect(secretMatches(undefined, SETTINGS.webhookSecret)).toBe(false)
    expect(chatTitle(privateChat)).toBe('Sokha Chan')
    expect(chatTitle(group)).toBe('NUK Riverside Staff')
  })
})

describe('connecting a private chat', () => {
  it('connects the chat that opened the link; the code works once and is never stored', async () => {
    const link = await createLink(db, admin, SETTINGS, { kind: 'private' }, now)
    expect(link.url).toMatch(/^https:\/\/t\.me\/NukCafeBot\?start=[\w-]{43}$/)
    expectOutput(apiContract.admin.telegram.links.create, link)
    const code = codeOf(link.url)
    const [row] = await db.select().from(telegramLinks)
    expect(row!.codeHash).toBe(await hashLinkCode(code))
    expect(JSON.stringify(row)).not.toContain(code)

    await handleUpdate(db, telegram.api, SETTINGS, message(privateChat, `/start ${code}`), later(1))
    expect(telegram.lastText()).toMatch(/^Connected/)
    const connected = await getLink(db, admin, link.id, later(1))
    expect(connected.status).toBe('connected')
    const overview = await telegramOverview(db, TEST_TENANT, SETTINGS)
    expect(overview.destinations).toMatchObject([{ kind: 'private', title: 'Sokha Chan', status: 'connected', connectedBy: 'Admin' }])

    // Telegram resends the update, or someone reuses the link: nothing new is connected.
    await handleUpdate(db, telegram.api, SETTINGS, message(privateChat, `/start ${code}`), later(2))
    expect(telegram.lastText()).toMatch(/doesn't work anymore/)
    expect(await db.select().from(telegramDestinations)).toHaveLength(1)
  })

  it('two chats racing with one code: only one is connected (the link\'s guard)', async () => {
    const link = await createLink(db, admin, SETTINGS, { kind: 'private' }, now)
    const start = `/start ${codeOf(link.url)}`
    const other = { ...privateChat, id: 777, first_name: 'Dara' }
    // Dara's update is handled after Sokha's checked the link and before it writes.
    const racing = interleaved(db, () => handleUpdate(db, telegram.api, SETTINGS, message(other, start), later(1)))
    await handleUpdate(racing, telegram.api, SETTINGS, message(privateChat, start), later(1))
    expect(await db.select().from(telegramDestinations)).toMatchObject([{ title: 'Dara Chan' }])
  })

  it('keeps a private reconnection pending if its issuer loses ownership before commit', async () => {
    const otherCafe = 'tenant-2'
    const { userId } = await createAdmin(db, undefined, otherCafe)
    const otherOwner: Actor = { userId, tenantId: otherCafe, role: 'owner' }
    await db.insert(member).values({ id: crypto.randomUUID(), organizationId: otherCafe, userId: admin.userId, role: 'owner', createdAt: now })
    const open = async (actor: Actor, at = now) => {
      const link = await createLink(db, actor, SETTINGS, { kind: 'private' }, at)
      await handleUpdate(db, telegram.api, SETTINGS, message(privateChat, `/start ${codeOf(link.url)}`), at)
      return (await listDestinations(db, actor.tenantId))[0]!
    }
    const ours = await open(admin)
    await open(otherOwner)
    await setNotificationRule(db, admin, { destinationId: ours.id, kind: 'new_order', enabled: true, attachCsv: false })
    await disconnectDestination(db, telegram.api, admin, ours.id, ours.version, later(2))
    const pending = await createLink(db, admin, SETTINGS, { kind: 'private' }, later(3))
    const destinations = () => db.select().from(telegramDestinations).orderBy(telegramDestinations.tenantId)
    const audits = () => db.select().from(auditEvents).where(eq(auditEvents.action, 'notifications.telegram.connect')).orderBy(auditEvents.id)
    const before = await destinations()
    const beforeAudits = await audits()
    const beforeRules = await db.select().from(notificationRules)
    const racing = interleaved(db, () => db.delete(member).where(and(eq(member.organizationId, admin.tenantId), eq(member.userId, admin.userId))))

    await handleUpdate(racing, telegram.api, SETTINGS, message(privateChat, `/start ${codeOf(pending.url)}`), later(4))

    expect((await getLink(db, admin, pending.id, later(4))).status).toBe('waiting')
    expect(await destinations()).toEqual(before)
    expect(await db.select().from(notificationRules)).toEqual(beforeRules)
    expect(await audits()).toEqual(beforeAudits)

    const reconnected = await open(otherAdmin, later(5))
    expect(reconnected).toMatchObject({ id: ours.id, status: 'connected' })
    expect((await telegramOverview(db, TEST_TENANT, SETTINGS)).rules).toContainEqual({ destinationId: ours.id, kind: 'new_order', attachCsv: false })
  })

  it.each(['suspended cafe', 'banned issuer', 'temporary password'])('keeps a private link pending for a %s', async (reason) => {
    const link = await createLink(db, admin, SETTINGS, { kind: 'private' }, now)
    const racing = interleaved(db, async () => {
      if (reason === 'suspended cafe') {
        await db.update(organization).set({ status: 'suspended' }).where(eq(organization.id, admin.tenantId))
        return
      }
      const flags = reason === 'banned issuer' ? { banned: true } : { mustChangePassword: true }
      await db.update(user).set(flags).where(eq(user.id, admin.userId))
    })

    await handleUpdate(racing, telegram.api, SETTINGS, message(privateChat, `/start ${codeOf(link.url)}`), later(1))

    expect((await getLink(db, admin, link.id, later(1))).status).toBe('waiting')
    expect(await db.select().from(telegramDestinations)).toEqual([])
    expect(await db.select().from(auditEvents).where(eq(auditEvents.action, 'notifications.telegram.connect'))).toEqual([])
  })

  it('refuses an expired link, a group\'s link in a private chat, and another admin\'s link status', async () => {
    const link = await createLink(db, admin, SETTINGS, { kind: 'private' }, now)
    await handleUpdate(db, telegram.api, SETTINGS, message(privateChat, `/start ${codeOf(link.url)}`), later(11))
    expect(telegram.lastText()).toMatch(/doesn't work anymore/)
    expect((await getLink(db, admin, link.id, later(11))).status).toBe('expired')
    await expectApiError(() => getLink(db, otherAdmin, link.id, now), 404, 'NOT_FOUND')

    const groupLink = await createLink(db, admin, SETTINGS, { kind: 'group' }, now)
    await handleUpdate(db, telegram.api, SETTINGS, message(privateChat, `/start ${codeOf(groupLink.url)}`), later(1))
    expect(telegram.lastText()).toMatch(/for a group/)
    expect(await db.select().from(telegramDestinations)).toHaveLength(0)
  })
})

describe('connecting a group', () => {
  it('needs a group admin, then the portal\'s confirmation', async () => {
    const link = await createLink(db, admin, SETTINGS, { kind: 'group' }, now)
    expect(link.url).toContain('?startgroup=')
    const start = `/start@NukCafeBot ${codeOf(link.url)}`

    telegram.answers.getChatMember = () => ({ ok: true, result: { status: 'member', user: person } })
    await handleUpdate(db, telegram.api, SETTINGS, message(group, start), later(1))
    expect(telegram.lastText()).toMatch(/Only an admin/)
    expect((await getLink(db, admin, link.id, later(1))).status).toBe('waiting')

    telegram.answers.getChatMember = () => ({ ok: true, result: { status: 'administrator', user: person } })
    await handleUpdate(db, telegram.api, SETTINGS, message(group, start), later(2))
    expect(telegram.lastText()).toMatch(/confirm this group/)
    expect(await getLink(db, admin, link.id, later(2))).toMatchObject({ status: 'confirm', chat: { title: 'NUK Riverside Staff', memberCount: 8 } })
    expect(await db.select().from(telegramDestinations)).toHaveLength(0)

    await expectApiError(() => confirm(otherAdmin, link.id, later(3)), 404, 'NOT_FOUND')
    const destination = await confirm(admin, link.id, later(3))
    expect(destination).toMatchObject({ kind: 'group', title: 'NUK Riverside Staff', status: 'connected' })
    expectOutput(apiContract.admin.telegram.links.confirm, destination)
    await expectApiError(() => confirm(admin, link.id, later(3)), 409, 'TELEGRAM_LINK_UNUSABLE')
  })

  it('a confirmation after the link expired is refused', async () => {
    const link = await createLink(db, admin, SETTINGS, { kind: 'group' }, now)
    telegram.answers.getChatMember = () => ({ ok: true, result: { status: 'creator', user: person } })
    await handleUpdate(db, telegram.api, SETTINGS, message(group, `/start@NukCafeBot ${codeOf(link.url)}`), later(1))
    await expectApiError(() => confirm(admin, link.id, later(11)), 409, 'TELEGRAM_LINK_UNUSABLE')
  })

  it('asks Telegram again at confirm: a bot that can\'t write there connects nothing, and the link still works after it can', async () => {
    const link = await createLink(db, admin, SETTINGS, { kind: 'group' }, now)
    telegram.answers.getChatMember = () => ({ ok: true, result: { status: 'creator', user: person } })
    await handleUpdate(db, telegram.api, SETTINGS, message(group, `/start@NukCafeBot ${codeOf(link.url)}`), later(1))
    const answers: [Answer, number, string][] = [
      [{ ok: true, result: { status: 'left', user: BOT } }, 409, 'TELEGRAM_BLOCKED'],
      [{ ok: true, result: { status: 'kicked', user: BOT, until_date: 0 } }, 409, 'TELEGRAM_BLOCKED'],
      [{ ok: true, result: { status: 'restricted', user: BOT, is_member: true, can_send_messages: false } }, 409, 'TELEGRAM_BLOCKED'],
      [{ ok: false, error_code: 403, description: 'Forbidden: bot was kicked from the supergroup chat' }, 409, 'TELEGRAM_BLOCKED'],
      // Telegram's own trouble says nothing about the bot.
      [{ ok: false, error_code: 500, description: 'Internal Server Error' }, 424, 'TELEGRAM_UNAVAILABLE'],
      [{ ok: false, error_code: 429, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } }, 429, 'TELEGRAM_RATE_LIMITED'],
    ]
    for (const [answer, status, code] of answers) {
      telegram.bot = answer
      await expectApiError(() => confirm(admin, link.id, later(2)), status, code)
    }
    expect(await db.select().from(telegramDestinations)).toHaveLength(0)
    telegram.bot = { ok: true, result: { status: 'restricted', user: BOT, is_member: true, can_send_messages: true } }
    expect(await confirm(admin, link.id, later(3))).toMatchObject({ status: 'connected' })
  })

  it('cancelling a group waiting for confirmation makes the bot leave it', async () => {
    const link = await createLink(db, admin, SETTINGS, { kind: 'group' }, now)
    telegram.answers.getChatMember = () => ({ ok: true, result: { status: 'creator', user: person } })
    await handleUpdate(db, telegram.api, SETTINGS, message(group, `/start@NukCafeBot ${codeOf(link.url)}`), later(1))
    expect((await cancelLink(db, telegram.api, admin, link.id, later(2))).status).toBe('cancelled')
    expect(telegram.sent('leaveChat')).toMatchObject([{ payload: { chat_id: '-100200' } }])
  })
})

const confirm = (actor: Actor, id: string, at: Date) => confirmLink(db, telegram.api, SETTINGS, actor, id, at)

async function connectedGroup(actor = admin, at = later(2)) {
  const link = await createLink(db, actor, SETTINGS, { kind: 'group' }, at)
  telegram.answers.getChatMember = () => ({ ok: true, result: { status: 'creator', user: person } })
  await handleUpdate(db, telegram.api, SETTINGS, message(group, `/start@NukCafeBot ${codeOf(link.url)}`), at)
  return confirm(actor, link.id, at)
}

const botRemoved = (at: Date, chat = group): Update => ({
  update_id: updateId++,
  my_chat_member: {
    chat,
    from: person,
    date: Math.floor(at.getTime() / 1000),
    old_chat_member: { status: 'member', user: person },
    new_chat_member: { status: 'kicked', user: person, until_date: 0 },
  },
})

describe('chats', () => {
  it('a removed bot marks the chat blocked; a supergroup upgrade keeps it', async () => {
    const destination = await connectedGroup()
    await handleUpdate(db, telegram.api, SETTINGS, { update_id: updateId++, message: { message_id: 1, date: 0, chat: { id: -100200, type: 'group', title: 'NUK Riverside Staff' }, migrate_to_chat_id: -100999 } } as Update, later(3))
    const [moved] = await db.select().from(telegramDestinations)
    expect(moved!.chatId).toBe('-100999')

    await handleUpdate(db, telegram.api, SETTINGS, botRemoved(later(4), { ...group, id: -100999 }), later(4))
    const overview = await telegramOverview(db, TEST_TENANT, SETTINGS)
    expect(overview.destinations).toMatchObject([{ id: destination.id, status: 'blocked' }])
    expectOutput(apiContract.admin.telegram.overview, overview)
    await expectApiError(() => sendTestMessage(db, telegram.api, admin, destination.id, later(5)), 409, 'TELEGRAM_BLOCKED')
  })

  it('applies a delayed removal only to the cafe whose chat connection predates it', async () => {
    const ours = await connectedGroup()
    const otherCafe = 'tenant-2'
    const { userId } = await createAdmin(db, undefined, otherCafe)
    const otherOwner: Actor = { userId, tenantId: otherCafe, role: 'owner' }
    const theirs = await connectedGroup(otherOwner)
    const removedAt = later(3)
    const delayed = botRemoved(removedAt)
    await disconnectDestination(db, telegram.api, admin, ours.id, ours.version, later(4))
    const reconnected = await connectedGroup(admin, new Date(later(5).getTime() + 500))
    const destinationFor = async (tenantId: string) => (await telegramOverview(db, tenantId, SETTINGS)).destinations[0]

    await handleUpdate(db, telegram.api, SETTINGS, delayed, later(6))
    expect(await destinationFor(TEST_TENANT)).toEqual(reconnected)
    const blocked = { ...theirs, status: 'blocked', blockedAt: removedAt.toISOString(), version: theirs.version + 1 }
    expect(await destinationFor(otherCafe)).toEqual(blocked)

    await handleUpdate(db, telegram.api, SETTINGS, delayed, later(6))
    expect(await destinationFor(otherCafe)).toEqual(blocked)
    await handleUpdate(db, telegram.api, SETTINGS, botRemoved(later(5)), later(6))
    expect(await destinationFor(TEST_TENANT)).toEqual(reconnected)

    await handleUpdate(db, telegram.api, SETTINGS, botRemoved(later(7)), later(8))
    expect(await destinationFor(TEST_TENANT)).toMatchObject({ id: ours.id, status: 'blocked', blockedAt: later(7).toISOString(), version: reconnected.version + 1 })
    expect(await destinationFor(otherCafe)).toEqual(blocked)
  })

  it('Send test sends; Telegram refusing marks it blocked, a rate limit asks to wait', async () => {
    const destination = await connectedGroup()
    const tested = await sendTestMessage(db, telegram.api, admin, destination.id, later(3))
    expect(tested.lastSentAt).toBe(later(3).toISOString())
    expect(telegram.sent().at(-1)!.payload).toMatchObject({ chat_id: '-100200', parse_mode: 'HTML' })

    telegram.answers.sendMessage = () => ({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } })
    await expectApiError(() => sendTestMessage(db, telegram.api, admin, destination.id, later(4)), 429, 'TELEGRAM_RATE_LIMITED', undefined, 'Telegram asks to wait 7 seconds. Try again then.')
    telegram.answers.sendMessage = () => ({ ok: false, error_code: 403, description: 'Forbidden: bot was kicked from the supergroup chat' })
    await expectApiError(() => sendTestMessage(db, telegram.api, admin, destination.id, later(5)), 409, 'TELEGRAM_BLOCKED')
    expect((await telegramOverview(db, TEST_TENANT, SETTINGS)).destinations[0]!.status).toBe('blocked')
  })

  it('disconnects with the version it saw; the bot leaves a group; reconnecting brings the chat back', async () => {
    const destination = await connectedGroup()
    await expectApiError(() => disconnectDestination(db, telegram.api, admin, destination.id, destination.version + 1, later(3)), 409, 'VERSION_CONFLICT')
    await disconnectDestination(db, telegram.api, admin, destination.id, destination.version, later(3))
    expect(telegram.sent('leaveChat')).toHaveLength(1)
    expect((await telegramOverview(db, TEST_TENANT, SETTINGS)).destinations).toEqual([])

    const again = await connectedGroup()
    expect(again.id).toBe(destination.id)
    expect(again.status).toBe('connected')
  })
})

describe('sending a report', () => {
  const build = (attach = false) => async () => ({ subject: 'Summary · Wed 30 Sep 2026', html: '<b>Summary · Riverside</b>', document: attach ? { filename: 'riverside-2026-09-30-summary.csv', content: '﻿a,b\r\n' } : undefined, audit: { report: 'summary' } })

  it('does not start the text if the destination disconnects before the first send', async () => {
    const destination = await connectedGroup()
    const request = { destinationId: destination.id, report: { kind: 'summary' }, attachCsv: true }
    const before = telegram.sent().length
    let reads = 0
    const racing = interleavedRead(db,
      sql => sql.startsWith('select ') && sql.includes('from "telegram_destinations"') && ++reads === 2,
      () => disconnectDestination(db, telegram.api, admin, destination.id, destination.version, later(3)),
    )
    await expectApiError(() => sendReport(racing, telegram.api, admin, crypto.randomUUID(), request, build(true), later(3)), 404, 'NOT_FOUND')
    expect(telegram.sent()).toHaveLength(before)
    expect(telegram.sent('sendDocument')).toEqual([])
    expect(await listDeliveries(db, TEST_TENANT)).toMatchObject([{ kind: 'report', status: 'failed' }])
  })

  it('checkpoints delivered text and stops the CSV after a disconnect between parts', async () => {
    const destination = await connectedGroup()
    const request = { destinationId: destination.id, report: { kind: 'summary' }, attachCsv: true }
    const key = crypto.randomUUID()
    const before = telegram.sent().length
    telegram.answers.sendMessage = async () => {
      await disconnectDestination(db, telegram.api, admin, destination.id, destination.version, later(3))
      return { ok: true, result: true }
    }

    await expectApiError(() => sendReport(db, telegram.api, admin, key, request, build(true), later(3)), 404, 'NOT_FOUND')
    const [saved] = await db.select().from(notificationDeliveries)
    const [reservation] = await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key))
    expect(saved).toMatchObject({ claimToken: null, sentAt: null, lastError: expect.stringContaining('The report text was sent.'), message: { manualReport: { textSent: true } } })
    expect(reservation?.response).toEqual({ deliveryId: saved!.id })
    expect(await listDeliveries(db, TEST_TENANT)).toMatchObject([{ kind: 'report', status: 'failed' }])

    await expectApiError(() => sendReport(db, telegram.api, admin, key, request, build(true), later(4), 'recover'), 404, 'NOT_FOUND')
    expect(await db.select().from(notificationDeliveries)).toEqual([saved])
    expect(await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key))).toEqual([reservation])
    expect(telegram.sent()).toHaveLength(before + 1)
    expect(telegram.sent('sendDocument')).toEqual([])
  })

  it('sends once per key: a retry after a lost answer doesn\'t send twice', async () => {
    const destination = await connectedGroup()
    const request = { destinationId: destination.id, report: { kind: 'summary' }, attachCsv: true }
    const key = crypto.randomUUID()
    const before = telegram.sent().length // the bot's replies while connecting
    expectOutput(apiContract.admin.reports.destinations, { enabled: true, destinations: await listDestinations(db, TEST_TENANT) })
    const first = await sendReport(db, telegram.api, admin, key, request, build(true), later(3))
    expect(first).toEqual({ destination: { id: destination.id, title: 'NUK Riverside Staff' }, sentAt: later(3).toISOString() })
    expectOutput(apiContract.admin.reports.send, first)
    expect(telegram.sent()).toHaveLength(before + 1)
    expect(telegram.sent('sendDocument')).toHaveLength(1)

    expect(await sendReport(db, telegram.api, admin, key, request, build(true), later(4))).toEqual(first)
    expect(telegram.sent()).toHaveLength(before + 1)
    await sendReport(db, telegram.api, admin, crypto.randomUUID(), request, build(), later(5))
    expect(telegram.sent()).toHaveLength(before + 2)
  })

  it('a failed send can be tried again with the same key', async () => {
    const destination = await connectedGroup()
    const request = { destinationId: destination.id, report: { kind: 'summary' }, attachCsv: false }
    const key = crypto.randomUUID()
    const before = telegram.sent().length
    telegram.answers.sendMessage = () => ({ ok: false, error_code: 400, description: 'Bad Request' })
    await expectApiError(() => sendReport(db, telegram.api, admin, key, request, build(), later(3)), 424, 'TELEGRAM_UNAVAILABLE')
    delete telegram.answers.sendMessage
    await sendReport(db, telegram.api, admin, key, request, build(), later(4))
    expect(telegram.sent()).toHaveLength(before + 2)
    const [row] = await db.select().from(telegramDestinations).where(eq(telegramDestinations.id, destination.id))
    expect(row!.lastSentAt).toEqual(later(4))
  })

  it('reserves one job and claims it once when two requests with the same key race', async () => {
    const destination = await connectedGroup()
    const request = { destinationId: destination.id, report: { kind: 'summary' }, attachCsv: false }
    const key = crypto.randomUUID()
    const before = telegram.sent().length
    const bothBuilt = Promise.withResolvers<undefined>()
    const started = Promise.withResolvers<undefined>()
    const finish = Promise.withResolvers<undefined>()
    let builds = 0
    const prepare = async () => {
      if (++builds === 2) bothBuilt.resolve(undefined)
      await bothBuilt.promise
      return build()()
    }
    telegram.answers.sendMessage = async () => {
      started.resolve(undefined)
      await finish.promise
      return { ok: true, result: true }
    }
    const writes = [0, 1].map(() => sendReport(db, telegram.api, admin, key, request, prepare, later(3)))
    const first = Promise.race(writes)
    try {
      await started.promise
      await expectApiError(() => first, 409, 'REPORT_DELIVERY_IN_PROGRESS')
      await expectApiError(() => sendReport(db, telegram.api, admin, key, request, build(), later(3), 'recover'), 409, 'REPORT_DELIVERY_IN_PROGRESS')
      expect(await db.select().from(notificationDeliveries)).toHaveLength(1)
      expect(telegram.sent()).toHaveLength(before + 1)
    }
    finally {
      finish.resolve(undefined)
      await Promise.allSettled(writes)
    }
    expect(await sendReport(db, telegram.api, admin, key, request, build(), later(4), 'recover')).toMatchObject({ sentAt: later(3).toISOString() })
    expect(telegram.sent()).toHaveLength(before + 1)
    await expectApiError(() => sendReport(db, telegram.api, admin, key, { ...request, attachCsv: true }, build(true), later(4)), 422, 'IDEMPOTENCY_MISMATCH')
  })

  it('keeps a claim when Telegram accepts the text but the final write fails', async () => {
    const destination = await connectedGroup()
    const request = { destinationId: destination.id, report: { kind: 'summary' }, attachCsv: false }
    const key = crypto.randomUUID()
    const before = telegram.sent().length
    const interrupted = interleaved(db, async () => {
      throw new Error('Delivery commit unavailable')
    }, 1)
    await expectApiError(() => sendReport(interrupted, telegram.api, admin, key, request, build(), later(3)), 409, 'REPORT_DELIVERY_UNCERTAIN')
    await expectApiError(() => sendReport(db, telegram.api, admin, key, request, build(), later(6)), 409, 'REPORT_DELIVERY_UNCERTAIN')
    const [history] = await listDeliveries(db, TEST_TENANT)
    expect(history).toMatchObject({ status: 'uncertain', kind: 'report', nextAttemptAt: null })
    expectOutput(apiContract.admin.telegram.deliveries.list, { deliveries: await listDeliveries(db, TEST_TENANT) })
    await expectApiError(() => retryDelivery(db, telegram.api, admin, history!.id, later(6), async () => undefined), 409, 'REPORT_DELIVERY_UNCERTAIN')
    expect(await deliverDue(db, telegram.api, new Date('9999-01-02'))).toEqual({ sent: 0, retried: 0, failed: 0 })
    expect(await telegramDeliveryHealth(db, now)).toEqual([])
    expect(telegram.sent()).toHaveLength(before + 1)
  })

  it('marks a transport failure unconfirmed and keeps it out of retries', async () => {
    const destination = await connectedGroup()
    const request = { destinationId: destination.id, report: { kind: 'summary' }, attachCsv: false }
    const key = crypto.randomUUID()
    const before = telegram.sent().length
    telegram.answers.sendMessage = () => {
      throw new TypeError('Connection closed after send')
    }
    await expectApiError(() => sendReport(db, telegram.api, admin, key, request, build(), later(3)), 409, 'REPORT_DELIVERY_UNCERTAIN')
    delete telegram.answers.sendMessage
    await expectApiError(() => sendReport(db, telegram.api, admin, key, request, build(), later(3), 'recover'), 409, 'REPORT_DELIVERY_UNCERTAIN')
    expect(telegram.sent()).toHaveLength(before + 1)
  })

  it('retries only the CSV after a definite file rejection and honors the retry time', async () => {
    const destination = await connectedGroup()
    const request = { destinationId: destination.id, report: { kind: 'summary' }, attachCsv: true }
    const key = crypto.randomUUID()
    const before = telegram.sent().length
    telegram.answers.sendDocument = () => ({ ok: false, error_code: 429, description: 'Too Many Requests', parameters: { retry_after: 90 } })
    await expectApiError(() => sendReport(db, telegram.api, admin, key, request, build(true), later(3)), 429, 'TELEGRAM_RATE_LIMITED')
    await expectApiError(() => sendReport(db, telegram.api, admin, key, request, build(true), later(4)), 429, 'TELEGRAM_RATE_LIMITED')
    const [history] = await listDeliveries(db, TEST_TENANT)
    expect(history).toMatchObject({ status: 'failed', lastError: expect.stringContaining('The report text was sent.') })
    await expectApiError(() => retryDelivery(db, telegram.api, admin, history!.id, later(5)), 403, 'FORBIDDEN')
    delete telegram.answers.sendDocument
    const unexpectedBuild = async () => {
      throw new Error('The saved report must be reused')
    }
    await sendReport(db, telegram.api, admin, key, request, unexpectedBuild, later(5), 'recover')
    expect(telegram.sent()).toHaveLength(before + 1)
    expect(telegram.sent('sendDocument')).toHaveLength(2)
  })

  it('checking without a current key never queues another copy or reveals another identity’s receipt', async () => {
    const destination = await connectedGroup()
    const request = { destinationId: destination.id, report: { kind: 'summary' }, attachCsv: false }
    const key = crypto.randomUUID()
    const before = telegram.sent().length
    const recover = (actor = admin) => sendReport(db, telegram.api, actor, key, request, build(), later(1445), 'recover')
    await expectApiError(() => recover(), 409, 'REPORT_DELIVERY_UNCERTAIN')
    expect(await db.select().from(notificationDeliveries)).toHaveLength(0)
    await sendReport(db, telegram.api, admin, key, request, build(), later(3))
    await expectApiError(() => recover({ ...admin, userId: otherAdmin.userId }), 409, 'REPORT_DELIVERY_UNCERTAIN')
    await expectApiError(() => recover({ ...admin, tenantId: 'second-cafe' }), 409, 'REPORT_DELIVERY_UNCERTAIN')
    await expireIdempotencyKeys(db, later(1445))
    await expectApiError(() => recover(), 409, 'REPORT_DELIVERY_UNCERTAIN')
    expect(await db.select().from(notificationDeliveries)).toHaveLength(1)
    expect(telegram.sent()).toHaveLength(before + 1)
  })

  it('refuses a disconnected chat before reserving the attempt', async () => {
    const destination = await connectedGroup()
    await disconnectDestination(db, telegram.api, admin, destination.id, destination.version, later(3))
    const key = crypto.randomUUID()
    const before = telegram.sent().length
    await expectApiError(() => sendReport(db, telegram.api, admin, key, { destinationId: destination.id, report: {}, attachCsv: false }, build(), later(4)), 404, 'REPORT_DESTINATION_UNAVAILABLE')
    expect(await db.select().from(idempotencyKeys).where(eq(idempotencyKeys.key, key))).toHaveLength(0)
    expect(await db.select().from(notificationDeliveries)).toHaveLength(0)
    expect(telegram.sent()).toHaveLength(before)
  })
})
