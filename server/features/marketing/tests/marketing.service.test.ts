import { Api } from 'grammy'
import type { Update } from 'grammy/types'
import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OrderSource } from '#shared/contracts/marketing'
import type { CreatePromotionInput } from '#shared/contracts/menu-promotions'
import { defaultCaption, postMenuUrl } from '#shared/contracts/marketing'
import { updateBranchSettings } from '#server/features/branches'
import type { Actor, BranchActor } from '#server/features/identity'
import { uploadImage } from '#server/features/media/media.service'
import type { ObjectStore } from '#server/features/media/media.service'
import { createCategory } from '#server/features/menu/categories.service'
import { createItem, publishItem } from '#server/features/menu/items.service'
import { createPromotion, endPromotion, getPromotion, updatePromotion } from '#server/features/menu/promotions.service'
import type { TelegramSettings } from '#server/features/notifications/notifications.settings'
import { completeOrder, markOrderReady, payOrder } from '#server/features/orders/counter.service'
import { orders } from '#server/features/orders/orders.schema'
import { placeOrder } from '#server/features/orders/orders.service'
import { refundOrder } from '#server/features/orders/refund.service'
import { promotionResults } from '#server/features/orders/reports.service'
import * as postRepo from '#server/features/marketing/marketing.posts.repository'
import { marketingChannelLinks, marketingChannels, marketingPosts } from '#server/features/marketing/marketing.schema'
import { connectCode, PLAN_POST_REASON, postUrl } from '#server/features/marketing/marketing.rules'
import { cancelChannelLink, cancelPost, confirmChannelLink, createChannelLink, createPosts, deliverDuePosts, disconnectChannel, getChannelLink, handleChannelUpdate, listChannels, listPosts, purgeExpiredChannelLinks, retryPost } from '#server/features/marketing/marketing.service'
import { apiContract } from '#shared/contracts/api'
import { expectOutput } from '#server/tests/support/contract'
import { createAdmin, createTestDb, createUser, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { getTenant, resumeTenant, suspendTenant } from '#server/features/tenants'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { pngBytes } from '#server/tests/support/images'
import { newId } from '#server/utils/ids'

// Marketing channels and posts (M2a, D164) against the migrations and the real promotions, with
// grammY's real `Api` talking to a fake Telegram through its `fetch` option.

const SETTINGS: TelegramSettings = { botToken: '777:test', botUsername: 'NukCafeBot', webhookSecret: 's'.repeat(40) }
const CAFE_URL = 'https://cafe.example/c/tenant-1'
const OTHER = 'tenant-2'

interface Call { method: string, payload: Record<string, unknown> | null, multipart: boolean }
type Answer = { ok: true, result: unknown } | { ok: false, error_code: number, description: string, parameters?: Record<string, unknown> }

class FakeTelegram {
  calls: Call[] = []
  answers: Record<string, (payload: Record<string, unknown> | null) => Answer> = {}
  private messageId = 100
  readonly api = new Api(SETTINGS.botToken, {
    fetch: (async (url: string | URL, init?: { body?: unknown }) => {
      const method = String(url).split('/').pop()!
      const multipart = !!init?.body && typeof init.body !== 'string'
      const payload = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
      this.calls.push({ method, payload, multipart })
      const answer = this.answers[method]?.(payload) ?? this.defaultAnswer(method)
      return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch,
  })

  private defaultAnswer(method: string): Answer {
    if (method === 'getChatMember') return { ok: true, result: { status: 'administrator', can_post_messages: true, user: { id: 777, is_bot: true, first_name: 'Bot' } } }
    if (method === 'getChatMemberCount') return { ok: true, result: 1250 }
    if (method === 'getWebhookInfo') return { ok: true, result: { url: 'https://cafe.example/api/webhooks/telegram', has_custom_certificate: false, pending_update_count: 0, allowed_updates: ['message', 'my_chat_member'] } }
    if (method === 'sendMessage' || method === 'sendPhoto') return { ok: true, result: { message_id: ++this.messageId, date: 0, chat: { id: -1001, type: 'channel', title: 'x' } } }
    return { ok: true, result: true }
  }

  of = (method: string) => this.calls.filter(c => c.method === method)
}

const admin: Actor = { userId: '', tenantId: TEST_TENANT, role: 'owner' }
const theirs: Actor = { userId: '', tenantId: OTHER, role: 'owner' }
const store: ObjectStore = { put: async () => undefined, del: async () => undefined }
const PNG = pngBytes()
/** The header of a 384 × 480 WebP: the poster's small copy, never the file that is posted (D310). */
const SMALL_WEBP = new Uint8Array([...new TextEncoder().encode('RIFF\0\0\0\0WEBPVP8X'), 10, 0, 0, 0, 0, 0, 0, 0, 127, 1, 0, 223, 1, 0])
const readObject = async () => new Uint8Array([1, 2, 3]) as Uint8Array<ArrayBuffer>

/** Thursday 2026-10-15, noon in Phnom Penh. */
const NOW = new Date('2026-10-15T12:00:00+07:00')
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000)

const channel = { id: -1001234567890, type: 'channel' as const, title: 'NUK Cafe News', username: 'nukcafe' }
let updateId = 1
const channelPost = (text: string, chat: object = channel): Update => ({ update_id: updateId++, channel_post: { message_id: updateId, date: 0, chat, text } } as unknown as Update)
const botStatus = (status: 'member' | 'kicked', at: Date): Update => ({
  update_id: updateId++,
  my_chat_member: {
    chat: channel,
    from: { id: 1, is_bot: false, first_name: 'A' },
    date: Math.floor(at.getTime() / 1000),
    old_chat_member: { status: 'administrator', user: { id: 777, is_bot: true, first_name: 'Bot' } },
    new_chat_member: { status, user: { id: 777, is_bot: true, first_name: 'Bot' } },
  },
} as unknown as Update)

let db: Db
let telegram: FakeTelegram
let promotionId: string
let coffee: string

async function setUpMenu(actor: Actor, categoryName = 'Coffee') {
  const branchId = newId()
  await insertBranch(db, { id: branchId, name: `Riverside ${categoryName}`, timezone: 'Asia/Phnom_Penh', tenantId: actor.tenantId })
  const category = await createCategory(db, actor, { name: categoryName, description: '', parentId: null, availabilityRuleIds: [] })
  const draft = await createItem(db, actor, { categoryId: category.id, name: 'Latte', description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 350, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
  const item = await publishItem(db, actor, draft.id, { version: draft.version })
  return { branchId, categoryId: category.id, item }
}

const promotionInput = (over: Partial<CreatePromotionInput> = {}): CreatePromotionInput => ({
  name: 'Coffee week',
  description: 'Every coffee, all week.',
  discount: { kind: 'percent', percent: 20 },
  scope: 'selected',
  itemIds: [],
  categoryIds: [coffee],
  branchIds: [],
  startsOn: '2026-10-15',
  endsOn: '2026-10-21',
  posterId: null,
  publish: true,
  ...over,
})

const confirm = (actor: Actor, id: string, at = NOW) => confirmChannelLink(db, telegram.api, SETTINGS, actor, id, at)
/** The channel's code was posted: it waits for `actor` to confirm. */
async function awaitingConfirm(actor: Actor, at = NOW) {
  const link = await createChannelLink(db, telegram.api, actor, SETTINGS, at)
  await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost(link.command), at)
  return link
}
/** Connects the test channel to `actor`'s cafe through the code flow. */
async function connect(actor: Actor, chat: object = channel, at = NOW) {
  const link = await createChannelLink(db, telegram.api, actor, SETTINGS, at)
  await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost(link.command, chat), at)
  return confirm(actor, link.id, at)
}

const postInput = (channelIds: string[], over: Partial<{ caption: string, withPoster: boolean, at: string | null }> = {}) => ({ channelIds, caption: 'Coffee week: 20% off <3', withPoster: true, at: null, ...over })

beforeEach(async () => {
  db = await createTestDb()
  await setPlan(db, 'business')
  await setPlan(db, 'business', { tenantId: OTHER })
  telegram = new FakeTelegram()
  admin.userId = (await createAdmin(db)).userId
  theirs.userId = (await createAdmin(db, undefined, OTHER)).userId
  coffee = (await setUpMenu(admin)).categoryId
  promotionId = (await createPromotion(db, admin, promotionInput(), crypto.randomUUID(), NOW)).id
})

describe('rules', () => {
  it('reads a connect code only from /connect, for this bot', () => {
    expect(connectCode('/connect abcd2345ef', 'NukCafeBot')).toBe('ABCD2345EF')
    expect(connectCode('  /connect@NukCafeBot ABCD2345EF ', 'NukCafeBot')).toBe('ABCD2345EF')
    expect(connectCode('/connect@OtherBot ABCD2345EF', 'NukCafeBot')).toBeNull()
    expect(connectCode('/connect ABCD', 'NukCafeBot')).toBeNull()
    expect(connectCode('hello', 'NukCafeBot')).toBeNull()
    expect(connectCode(undefined, 'NukCafeBot')).toBeNull()
  })

  it('links a public channel\'s post by name and a private one by id', () => {
    expect(postUrl({ username: 'nukcafe', externalId: '-1001234567890' }, 42)).toBe('https://t.me/nukcafe/42')
    expect(postUrl({ username: null, externalId: '-1001234567890' }, 42)).toBe('https://t.me/c/1234567890/42')
  })

  it('starts a caption from the promotion, and links the menu with the offer and the source', () => {
    const week = { name: 'Coffee week', label: '20% off', description: 'Every coffee.', phase: 'live' as const, startsOn: '2026-10-15', endsOn: '2026-10-21' }
    expect(defaultCaption(week)).toBe('Coffee week: 20% off\n\nEvery coffee.\n\nUntil 21 Oct.')
    expect(defaultCaption({ ...week, name: 'Always', label: '$1.00 off', description: '', endsOn: null })).toBe('Always: $1.00 off')
    // Not started yet: the first day too.
    const upcoming = { ...week, phase: 'scheduled' as const, startsOn: '2026-12-28', endsOn: '2027-01-03' }
    expect(defaultCaption(upcoming)).toBe('Coffee week: 20% off\n\nEvery coffee.\n\nFrom 28 Dec until 3 Jan.')
    expect(defaultCaption({ ...upcoming, endsOn: null })).toBe('Coffee week: 20% off\n\nEvery coffee.\n\nFrom 28 Dec.')
    expect(defaultCaption({ ...upcoming, endsOn: '2026-12-28' })).toBe('Coffee week: 20% off\n\nEvery coffee.\n\nOnly on 28 Dec.')
    expect(postMenuUrl('https://x.example/c/nuk/', 'p-1', 'telegram')).toBe('https://x.example/c/nuk?promo=p-1&src=telegram')
  })
})

describe('connecting a channel', () => {
  it('connects by the code posted in the channel, after the admin confirms', async () => {
    const link = await createChannelLink(db, telegram.api, admin, SETTINGS, NOW)
    expect(link).toMatchObject({ status: 'waiting', botUsername: 'NukCafeBot', addBotUrl: 'https://t.me/NukCafeBot?startchannel&admin=post_messages+delete_messages' })
    expect(link.command).toMatch(/^\/connect [A-Z2-7]{10}$/)
    expectOutput(apiContract.admin.marketing.channels.links.create, link)
    // Only the code's hash is kept.
    const [row] = await db.select().from(marketingChannelLinks)
    expect(row!.codeHash).not.toContain(link.command.slice(9))
    // The webhook is asked for channel posts too, keeping its address and secret.
    expect(telegram.of('setWebhook')[0]!.payload).toMatchObject({ url: 'https://cafe.example/api/webhooks/telegram', secret_token: SETTINGS.webhookSecret, allowed_updates: ['message', 'my_chat_member', 'channel_post'] })

    await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost(link.command), NOW)
    expect(await getChannelLink(db, admin, link.id, NOW)).toMatchObject({ status: 'confirm', channel: { title: 'NUK Cafe News', username: 'nukcafe', subscriberCount: 1250 } })
    // The code post is deleted from the channel.
    expect(telegram.of('deleteMessage')).toHaveLength(1)
    // Nothing is connected until the admin confirms.
    expect(await listChannels(db, TEST_TENANT)).toEqual([])

    const connected = await confirm(admin, link.id)
    expect(connected).toMatchObject({ kind: 'telegram_channel', title: 'NUK Cafe News', username: 'nukcafe', subscriberCount: 1250, status: 'connected', connectedBy: 'Admin' })
    expect(await getChannelLink(db, admin, link.id, NOW)).toMatchObject({ status: 'connected', channelId: connected.id })
    expect(await listChannels(db, TEST_TENANT)).toHaveLength(1)
    // A code works once.
    await expectApiError(() => confirm(admin, link.id), 409, 'CHANNEL_LINK_UNUSABLE')
  })

  it('leaves every cafe\'s old codes to the daily job: a Connect request deletes none (N9)', async () => {
    const theirLink = await createChannelLink(db, telegram.api, theirs, SETTINGS, NOW)
    const twoDays = later(2 * 24 * 60)
    const ourLink = await createChannelLink(db, telegram.api, admin, SETTINGS, twoDays)
    expect((await getChannelLink(db, theirs, theirLink.id, twoDays)).status).toBe('expired')
    expect(await purgeExpiredChannelLinks(db, twoDays)).toBe(1)
    await expectApiError(() => getChannelLink(db, theirs, theirLink.id, twoDays), 404, 'NOT_FOUND')
    expect((await getChannelLink(db, admin, ourLink.id, twoDays)).status).toBe('waiting')
    expect(await purgeExpiredChannelLinks(db, twoDays)).toBe(0)
  })

  it('waits while the bot can\'t post in the channel, and ignores a wrong, expired or repeated code', async () => {
    const link = await createChannelLink(db, telegram.api, admin, SETTINGS, NOW)
    telegram.answers.getChatMember = () => ({ ok: true, result: { status: 'member', user: { id: 777, is_bot: true, first_name: 'Bot' } } })
    await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost(link.command), NOW)
    expect((await getChannelLink(db, admin, link.id, NOW)).status).toBe('waiting')
    delete telegram.answers.getChatMember

    await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost('/connect AAAAAAAAAA'), NOW)
    // In a group, not a channel: ignored.
    await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost(link.command, { id: -500, type: 'supergroup', title: 'Staff' }), NOW)
    expect((await getChannelLink(db, admin, link.id, NOW)).status).toBe('waiting')
    // After 15 minutes the code is dead.
    await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost(link.command), later(16))
    expect((await getChannelLink(db, admin, link.id, later(16))).status).toBe('expired')

    const fresh = await createChannelLink(db, telegram.api, admin, SETTINGS, NOW)
    await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost(fresh.command), NOW)
    // Telegram resends the update: nothing changes, no error.
    await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost(fresh.command), NOW)
    expect((await getChannelLink(db, admin, fresh.id, NOW)).status).toBe('confirm')
  })

  it('shows a code only to the admin who made it, and Cancel makes the bot leave', async () => {
    const link = await createChannelLink(db, telegram.api, admin, SETTINGS, NOW)
    const colleague: Actor = { userId: (await createAdmin(db)).userId, tenantId: TEST_TENANT, role: 'owner' }
    await expectApiError(() => getChannelLink(db, colleague, link.id, NOW), 404, 'NOT_FOUND')
    await expectApiError(() => confirm({ ...theirs }, link.id), 404, 'NOT_FOUND')

    await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost(link.command), NOW)
    expect((await cancelChannelLink(db, telegram.api, admin, link.id, NOW)).status).toBe('cancelled')
    expect(telegram.of('leaveChat')).toHaveLength(1)
    await expectApiError(() => confirm(admin, link.id), 409, 'CHANNEL_LINK_UNUSABLE')
  })

  it('marks the channel removed when the bot is removed or demoted, and reconnects it', async () => {
    const first = await connect(admin)
    await handleChannelUpdate(db, telegram.api, SETTINGS, botStatus('member', later(1)), later(1))
    expect((await listChannels(db, TEST_TENANT))[0]).toMatchObject({ id: first.id, status: 'removed' })
    // Posting there is refused, naming the channel.
    await expectApiError(() => createPosts(db, admin, promotionId, postInput([first.id]), crypto.randomUUID(), CAFE_URL, NOW), 409, 'CHANNEL_REMOVED', ['channelIds'])

    const again = await connect(admin, channel, later(2))
    expect(again).toMatchObject({ id: first.id, status: 'connected' })
  })

  it('applies a delayed removal only to the cafe whose channel connection predates it', async () => {
    const ours = await connect(admin)
    const theirChannel = await connect(theirs)
    const removedAt = later(1)
    const delayed = botStatus('kicked', removedAt)
    await disconnectChannel(db, telegram.api, admin, ours.id, ours.version, later(2))
    const reconnected = await connect(admin, channel, new Date(later(3).getTime() + 500))

    await handleChannelUpdate(db, telegram.api, SETTINGS, delayed, later(4))
    expect(await listChannels(db, TEST_TENANT)).toEqual([reconnected])
    const removed = { ...theirChannel, status: 'removed', version: theirChannel.version + 1 }
    expect(await listChannels(db, OTHER)).toEqual([removed])
    const [row] = await db.select({ removedAt: marketingChannels.removedAt }).from(marketingChannels).where(eq(marketingChannels.id, theirChannel.id))
    expect(row?.removedAt).toEqual(removedAt)

    await handleChannelUpdate(db, telegram.api, SETTINGS, delayed, later(4))
    expect(await listChannels(db, OTHER)).toEqual([removed])
    await handleChannelUpdate(db, telegram.api, SETTINGS, botStatus('member', later(3)), later(4))
    expect(await listChannels(db, TEST_TENANT)).toEqual([reconnected])

    await handleChannelUpdate(db, telegram.api, SETTINGS, botStatus('member', later(5)), later(6))
    expect(await listChannels(db, TEST_TENANT)).toMatchObject([{ id: ours.id, status: 'removed', version: reconnected.version + 1 }])
    expect(await listChannels(db, OTHER)).toEqual([removed])
  })

  it('disconnects at the version read; the bot leaves only when no cafe uses the channel', async () => {
    const ours = await connect(admin)
    const theirsChannel = await connect(theirs)
    expect(theirsChannel.id).not.toBe(ours.id)

    await expectApiError(() => disconnectChannel(db, telegram.api, admin, ours.id, ours.version + 1, NOW), 409, 'VERSION_CONFLICT')
    await disconnectChannel(db, telegram.api, admin, ours.id, ours.version, NOW)
    expect(await listChannels(db, TEST_TENANT)).toEqual([])
    expect(telegram.of('leaveChat')).toHaveLength(0)
    expect(await listChannels(db, OTHER)).toHaveLength(1)

    await disconnectChannel(db, telegram.api, theirs, theirsChannel.id, theirsChannel.version, NOW)
    expect(telegram.of('leaveChat')).toHaveLength(1)
    // Another cafe's channel is not found.
    await expectApiError(() => disconnectChannel(db, telegram.api, admin, theirsChannel.id, 1, NOW), 404, 'NOT_FOUND')
  })

  it('keeps the bot in a channel another cafe is still confirming, until its code runs out', async () => {
    const ours = await connect(admin)
    const link = await awaitingConfirm(admin)
    const theirLink = await awaitingConfirm(theirs)
    await disconnectChannel(db, telegram.api, admin, ours.id, ours.version, NOW)
    await cancelChannelLink(db, telegram.api, admin, link.id, NOW)
    expect(telegram.of('leaveChat')).toHaveLength(0)
    expect(await confirm(theirs, theirLink.id)).toMatchObject({ status: 'connected' })

    // Another channel, where their code ran out: nobody needs the bot there.
    const elsewhere = { ...channel, id: -1009, title: 'Elsewhere', username: undefined }
    const connected = await connect(admin, elsewhere)
    const old = await createChannelLink(db, telegram.api, theirs, SETTINGS, NOW)
    await handleChannelUpdate(db, telegram.api, SETTINGS, channelPost(old.command, elsewhere), NOW)
    await disconnectChannel(db, telegram.api, admin, connected.id, connected.version, later(16))
    expect(telegram.of('leaveChat').map(call => call.payload?.chat_id)).toEqual(['-1009'])
  })

  it('asks Telegram again at confirm: a bot that can\'t post connects nothing, and the code still works after it can', async () => {
    const link = await awaitingConfirm(admin)
    const user = { id: 777, is_bot: true, first_name: 'Bot' }
    const answers: [Answer, number, string][] = [
      [{ ok: true, result: { status: 'left', user } }, 409, 'CHANNEL_REMOVED'],
      [{ ok: true, result: { status: 'member', user } }, 409, 'CHANNEL_REMOVED'],
      [{ ok: true, result: { status: 'administrator', can_post_messages: false, user } }, 409, 'CHANNEL_REMOVED'],
      [{ ok: false, error_code: 403, description: 'Forbidden: bot was kicked from the channel chat' }, 409, 'CHANNEL_REMOVED'],
      // Telegram's own trouble says nothing about the bot.
      [{ ok: false, error_code: 500, description: 'Internal Server Error' }, 424, 'TELEGRAM_UNAVAILABLE'],
      [{ ok: false, error_code: 429, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } }, 429, 'TELEGRAM_RATE_LIMITED'],
    ]
    for (const [answer, status, code] of answers) {
      telegram.answers.getChatMember = () => answer
      await expectApiError(() => confirm(admin, link.id), status, code)
    }
    expect(await listChannels(db, TEST_TENANT)).toEqual([])
    delete telegram.answers.getChatMember
    expect(await confirm(admin, link.id)).toMatchObject({ status: 'connected' })
  })
})

describe('posts', () => {
  it('posts now with the poster, an escaped caption and the Order now button', async () => {
    const poster = await uploadImage(db, store, admin, { type: 'image/png', data: PNG as Uint8Array<ArrayBuffer> }, { type: 'image/webp', data: SMALL_WEBP })
    const withPoster = await createPromotion(db, admin, promotionInput({ name: 'Poster week', posterId: poster.id }), crypto.randomUUID(), NOW)
    const ch = await connect(admin)
    const [post] = await createPosts(db, admin, withPoster.id, postInput([ch.id]), crypto.randomUUID(), CAFE_URL, NOW)
    expect(post).toMatchObject({ status: 'pending', withPoster: true, attempts: 0, channel: { id: ch.id, title: 'NUK Cafe News' }, createdBy: 'Admin' })

    expect(await deliverDuePosts(db, telegram.api, readObject, NOW, { ids: [post!.id] })).toEqual({ sent: 1, retried: 0, failed: 0, cancelled: 0 })
    const photo = telegram.of('sendPhoto')
    expect(photo).toHaveLength(1)
    expect(photo[0]!.multipart).toBe(true)
    const [sent] = await listPosts(db, TEST_TENANT, withPoster.id)
    expect(sent).toMatchObject({ status: 'sent', url: 'https://t.me/nukcafe/101', attempts: 1 })
    expectOutput(apiContract.admin.promotions.posts.list, [sent])
    const [row] = await db.select().from(marketingPosts).where(eq(marketingPosts.id, post!.id))
    expect(row!.message).toEqual({ html: 'Coffee week: 20% off &lt;3', photoKey: poster.url.replace('/media/', ''), button: { text: 'Order now', url: `${CAFE_URL}?promo=${withPoster.id}&src=telegram` } })
  })

  it('sends a text post without a poster', async () => {
    const ch = await connect(admin)
    const [post] = await createPosts(db, admin, promotionId, postInput([ch.id]), crypto.randomUUID(), CAFE_URL, NOW)
    expect(post!.withPoster).toBe(false)
    await deliverDuePosts(db, telegram.api, readObject, NOW)
    expect(telegram.of('sendPhoto')).toHaveLength(0)
    expect(telegram.of('sendMessage')[0]!.payload).toMatchObject({ chat_id: String(channel.id), text: 'Coffee week: 20% off &lt;3', parse_mode: 'HTML', reply_markup: { inline_keyboard: [[{ text: 'Order now', url: `${CAFE_URL}?promo=${promotionId}&src=telegram` }]] } })
  })

  it('schedules a post for its time, up to 30 days ahead, and Cancel stops it', async () => {
    const ch = await connect(admin)
    await expectApiError(() => createPosts(db, admin, promotionId, postInput([ch.id], { at: later(-5).toISOString() }), crypto.randomUUID(), CAFE_URL, NOW), 422, 'POST_TIME_INVALID', ['at'])
    await expectApiError(() => createPosts(db, admin, promotionId, postInput([ch.id], { at: later(31 * 24 * 60).toISOString() }), crypto.randomUUID(), CAFE_URL, NOW), 422, 'POST_TIME_INVALID', ['at'])

    const [post] = await createPosts(db, admin, promotionId, postInput([ch.id], { at: later(60).toISOString() }), crypto.randomUUID(), CAFE_URL, NOW)
    expect(await deliverDuePosts(db, telegram.api, readObject, later(59))).toEqual({ sent: 0, retried: 0, failed: 0, cancelled: 0 })
    const [other] = await createPosts(db, admin, promotionId, postInput([ch.id], { at: later(60).toISOString() }), crypto.randomUUID(), CAFE_URL, NOW)
    expect((await cancelPost(db, admin, other!.id, { version: other!.version })).status).toBe('cancelled')
    expect(await deliverDuePosts(db, telegram.api, readObject, later(60))).toEqual({ sent: 1, retried: 0, failed: 0, cancelled: 0 })
    // A sent post can't be cancelled.
    const [sent] = (await listPosts(db, TEST_TENANT, promotionId)).filter(p => p.id === post!.id)
    await expectApiError(() => cancelPost(db, admin, sent!.id, { version: sent!.version }), 409, 'INVALID_STATE')
  })

  it('gives the same posts back for a repeated key', async () => {
    const ch = await connect(admin)
    const key = crypto.randomUUID()
    const first = await createPosts(db, admin, promotionId, postInput([ch.id]), key, CAFE_URL, NOW)
    const again = await createPosts(db, admin, promotionId, postInput([ch.id]), key, CAFE_URL, NOW)
    expect(again.map(p => p.id)).toEqual(first.map(p => p.id))
    expect(await db.select().from(marketingPosts)).toHaveLength(1)
  })

  it('refuses the same key for a different promotion or caption without creating another post', async () => {
    const ch = await connect(admin)
    const key = crypto.randomUUID()
    const input = postInput([ch.id])
    const other = await createPromotion(db, admin, promotionInput({ name: 'Another promotion' }), crypto.randomUUID(), NOW)
    await createPosts(db, admin, promotionId, input, key, CAFE_URL, NOW)
    await expectApiError(() => createPosts(db, admin, other.id, input, key, CAFE_URL, NOW), 422, 'IDEMPOTENCY_MISMATCH')
    await expectApiError(() => createPosts(db, admin, promotionId, { ...input, caption: 'Changed' }, key, CAFE_URL, NOW), 422, 'IDEMPOTENCY_MISMATCH')
    expect(await db.select().from(marketingPosts)).toHaveLength(1)
  })

  it('refuses an ended or draft promotion, and another cafe\'s promotion or channel', async () => {
    const ch = await connect(admin)
    const draft = await createPromotion(db, admin, promotionInput({ name: 'Draft', publish: false }), crypto.randomUUID(), NOW)
    await expectApiError(() => createPosts(db, admin, draft.id, postInput([ch.id]), crypto.randomUUID(), CAFE_URL, NOW), 409, 'PROMOTION_NOT_RUNNING')

    const theirMenu = await setUpMenu(theirs)
    const theirPromotion = await createPromotion(db, theirs, promotionInput({ categoryIds: [theirMenu.categoryId] }), crypto.randomUUID(), NOW)
    const theirChannel = await connect(theirs, { ...channel, id: -1009, username: 'theirs' })
    await expectApiError(() => createPosts(db, admin, theirPromotion.id, postInput([ch.id]), crypto.randomUUID(), CAFE_URL, NOW), 404, 'NOT_FOUND')
    await expectApiError(() => createPosts(db, admin, promotionId, postInput([theirChannel.id]), crypto.randomUUID(), CAFE_URL, NOW), 404, 'NOT_FOUND')
    await expectApiError(() => listPosts(db, TEST_TENANT, theirPromotion.id), 404, 'NOT_FOUND')
  })

  it('cancels a post whose promotion ended before its time', async () => {
    const ch = await connect(admin)
    await createPosts(db, admin, promotionId, postInput([ch.id], { at: later(60).toISOString() }), crypto.randomUUID(), CAFE_URL, NOW)
    expect((await listPosts(db, TEST_TENANT, promotionId))[0]!.status).toBe('pending')
    const current = await getPromotion(db, TEST_TENANT, promotionId, NOW)
    await endPromotion(db, admin, promotionId, { version: current.version }, later(1))
    expect(await deliverDuePosts(db, telegram.api, readObject, later(60))).toEqual({ sent: 0, retried: 0, failed: 0, cancelled: 1 })
    expect((await listPosts(db, TEST_TENANT, promotionId))[0]).toMatchObject({ status: 'cancelled', reason: 'The promotion ended before this post went out.' })
    expect(telegram.of('sendMessage')).toHaveLength(0)
  })
})

describe('a paused cafe (D319)', () => {
  const platform = { userId: 'superadmin-1' }
  const versionOf = async () => (await getTenant(db, TEST_TENANT)).version
  const pause = async () => suspendTenant(db, platform, TEST_TENANT, { version: await versionOf(), reason: 'Unpaid' })
  const resume = async (at: Date) => resumeTenant(db, platform, TEST_TENANT, { version: await versionOf() }, at)
  const nothing = { sent: 0, retried: 0, failed: 0, cancelled: 0 }
  const paused = { status: 'cancelled', reason: 'The cafe was paused when this post was due, so it didn\'t go out.' }
  async function schedule(minutes: number, actor = admin, channelId?: string, promotion = promotionId) {
    const [post] = await createPosts(db, actor, promotion, postInput([channelId ?? (await connect(actor)).id], { at: later(minutes).toISOString() }), crypto.randomUUID(), CAFE_URL, NOW)
    return post!.id
  }
  const byId = async (id: string) => (await db.select().from(marketingPosts).where(eq(marketingPosts.id, id)))[0]!

  it('posts nothing that comes due: it is cancelled with the reason; one due after Resume goes out', async () => {
    const ch = await connect(admin)
    const during = await schedule(60, admin, ch.id)
    const after = await schedule(120, admin, ch.id)
    await pause()
    expect(await deliverDuePosts(db, telegram.api, readObject, later(60))).toEqual({ ...nothing, cancelled: 1 })
    expect(telegram.of('sendMessage')).toHaveLength(0)
    await resume(later(90))
    expect((await listPosts(db, TEST_TENANT, promotionId)).find(post => post.id === during)).toMatchObject(paused)
    expect(await deliverDuePosts(db, telegram.api, readObject, later(120))).toEqual({ ...nothing, sent: 1 })
    expect(await byId(after)).toMatchObject({ status: 'sent' })
  })

  it('cancels on Resume what came due but no run looked at, in that cafe only', async () => {
    const ch = await connect(admin)
    const during = await schedule(60, admin, ch.id)
    const after = await schedule(120, admin, ch.id)
    const theirMenu = await setUpMenu(theirs)
    const theirPromotion = await createPromotion(db, theirs, promotionInput({ categoryIds: [theirMenu.categoryId] }), crypto.randomUUID(), NOW)
    const their = await schedule(60, theirs, (await connect(theirs, { ...channel, id: -1009, username: 'theirs' })).id, theirPromotion.id)
    await pause()
    await resume(later(61))
    expect(await byId(during)).toMatchObject(paused)
    expect(await byId(after)).toMatchObject({ status: 'pending' })
    expect(await byId(their)).toMatchObject({ status: 'pending' })
    expect(await deliverDuePosts(db, telegram.api, readObject, later(61))).toEqual({ ...nothing, sent: 1 })
    expect(telegram.of('sendMessage')[0]!.payload).toMatchObject({ chat_id: '-1009' })
  })
})

describe('delivery', () => {
  async function onePost() {
    const ch = await connect(admin)
    const [post] = await createPosts(db, admin, promotionId, postInput([ch.id]), crypto.randomUUID(), CAFE_URL, NOW)
    return { ch, post: post! }
  }
  const stateOf = async (id: string) => (await db.select().from(marketingPosts).where(eq(marketingPosts.id, id)))[0]!

  it('ignores a stale post claim after another worker takes it', async () => {
    const { post } = await onePost()
    const old = (await postRepo.claimPost(db, TEST_TENANT, post.id, later(2), NOW))!
    const current = (await postRepo.claimPost(db, TEST_TENANT, post.id, later(5), later(3)))!
    expect(current.attempts).toBe(2)
    expect(await postRepo.settlePost(db, TEST_TENANT, post.id, old.claimToken, { status: 'failed', reason: 'stale' })).toBe(false)
    expect(await postRepo.settlePost(db, TEST_TENANT, post.id, old.claimToken, { status: 'sent' })).toBe(false)
    expect(await postRepo.settlePost(db, TEST_TENANT, post.id, current.claimToken, { status: 'sent', sentAt: later(4) })).toBe(true)
    expect(await stateOf(post.id)).toMatchObject({ status: 'sent', attempts: 2, reason: null, claimToken: null })
  })

  it('retries a failure later, and gives up after five tries', async () => {
    const { post } = await onePost()
    telegram.answers.sendMessage = () => ({ ok: false, error_code: 500, description: 'Internal Server Error' })
    let now = NOW
    for (let attempt = 1; attempt <= 4; attempt++) {
      expect(await deliverDuePosts(db, telegram.api, readObject, now)).toMatchObject({ retried: 1 })
      now = (await stateOf(post.id)).nextAttemptAt
    }
    expect(await deliverDuePosts(db, telegram.api, readObject, now)).toMatchObject({ failed: 1 })
    expect(await stateOf(post.id)).toMatchObject({ status: 'failed', attempts: 5, reason: 'Telegram didn\'t accept it after 5 tries.' })

    // Try again starts over and goes out.
    delete telegram.answers.sendMessage
    const failed = (await listPosts(db, TEST_TENANT, promotionId))[0]!
    expect(await retryPost(db, admin, post.id, { version: failed.version }, now)).toMatchObject({ status: 'pending', attempts: 0, reason: null })
    expect(await deliverDuePosts(db, telegram.api, readObject, now)).toMatchObject({ sent: 1 })
  })

  it.each(['organization', 'tenant_plans', 'menu_promotions', 'marketing_channels'])('a database error reading %s doesn\'t end a post: it goes out a minute later', async (table) => {
    const { post } = await onePost()
    let down = true
    interface Client { execute: (this: Client, query: { sql: string }) => Promise<unknown> }
    const client = (db as unknown as { $client: Client }).$client
    const execute = (Object.getPrototypeOf(client) as Client).execute
    vi.spyOn(client, 'execute').mockImplementation(async function (this: Client, query) {
      if (down && new RegExp(`^select.* from "${table}"`).test(query.sql)) throw new Error('D1_ERROR: storage reset')
      return execute.call(this, query)
    })
    expect(await deliverDuePosts(db, telegram.api, readObject, NOW)).toEqual({ sent: 0, retried: 1, failed: 0, cancelled: 0 })
    expect(await stateOf(post.id)).toMatchObject({ status: 'pending', attempts: 0, nextAttemptAt: later(1) })
    down = false
    expect(await deliverDuePosts(db, telegram.api, readObject, later(1))).toMatchObject({ sent: 1 })
  })

  it('waits as long as Telegram asks without counting it as a try', async () => {
    const { post } = await onePost()
    telegram.answers.sendMessage = () => ({ ok: false, error_code: 429, description: 'Too Many Requests: retry after 7', parameters: { retry_after: 7 } })
    expect(await deliverDuePosts(db, telegram.api, readObject, NOW)).toMatchObject({ retried: 1 })
    expect(await stateOf(post.id)).toMatchObject({ status: 'pending', attempts: 0, nextAttemptAt: new Date(NOW.getTime() + 7000) })
  })

  it('fails at once on a 400, and marks the channel removed on a 403', async () => {
    const { ch, post } = await onePost()
    telegram.answers.sendMessage = () => ({ ok: false, error_code: 400, description: 'Bad Request: can\'t parse entities' })
    expect(await deliverDuePosts(db, telegram.api, readObject, NOW)).toMatchObject({ failed: 1 })
    expect(await stateOf(post.id)).toMatchObject({ status: 'failed', attempts: 1, reason: 'Telegram refused this post.' })

    const [second] = await createPosts(db, admin, promotionId, postInput([ch.id]), crypto.randomUUID(), CAFE_URL, NOW)
    telegram.answers.sendMessage = () => ({ ok: false, error_code: 403, description: 'Forbidden: bot is not a member of the channel chat' })
    expect(await deliverDuePosts(db, telegram.api, readObject, NOW)).toMatchObject({ failed: 1 })
    expect(await stateOf(second!.id)).toMatchObject({ status: 'failed', reason: 'The bot is no longer an admin of this channel.' })
    expect((await listChannels(db, TEST_TENANT))[0]!.status).toBe('removed')
  })

  it('never sends a post twice when two runs overlap', async () => {
    await onePost()
    const reports = await Promise.all([
      deliverDuePosts(db, telegram.api, readObject, NOW),
      deliverDuePosts(db, telegram.api, readObject, NOW),
    ])
    expect(reports.reduce((sum, r) => sum + r.sent, 0)).toBe(1)
    expect(telegram.of('sendMessage')).toHaveLength(1)
  })

  it('refuses Cancel when the task claimed the post meanwhile', async () => {
    const ch = await connect(admin)
    const [post] = await createPosts(db, admin, promotionId, postInput([ch.id], { at: later(5).toISOString() }), crypto.randomUUID(), CAFE_URL, NOW)
    // Between Cancel's checks and its write, the task claims the post (version + 1).
    const racing = interleaved(db, () => db.update(marketingPosts).set({ attempts: 1, version: post!.version + 1 }).where(eq(marketingPosts.id, post!.id)))
    await expectApiError(() => cancelPost(racing, admin, post!.id, { version: post!.version }), 409, 'VERSION_CONFLICT')
    expect((await stateOf(post!.id)).status).toBe('pending')
  })

  it('refuses Try again when someone else retried it first', async () => {
    const { post } = await onePost()
    await db.update(marketingPosts).set({ status: 'failed' }).where(eq(marketingPosts.id, post.id))
    const failed = await stateOf(post.id)
    const racing = interleaved(db, () => db.update(marketingPosts).set({ status: 'pending', version: failed.version + 1 }).where(eq(marketingPosts.id, post.id)))
    await expectApiError(() => retryPost(racing, admin, post.id, { version: failed.version }, NOW), 409, 'VERSION_CONFLICT')
  })
})

describe('a time after the promotion\'s last day', () => {
  /** On the cafe's clock (UTC+7). */
  const local = (date: string, hhmm: string) => new Date(`${date}T${hhmm}:00+07:00`)

  it('is refused by the cafe\'s date, not UTC\'s, and saves nothing', async () => {
    const promotion = await createPromotion(db, admin, promotionInput({ name: 'Short', endsOn: '2026-10-17' }), crypto.randomUUID(), NOW)
    const ch = await connect(admin)
    const schedule = (at: Date) => createPosts(db, admin, promotion.id, postInput([ch.id], { at: at.toISOString() }), crypto.randomUUID(), CAFE_URL, NOW)
    // 00:30 the next day is still the last day in UTC.
    await expectApiError(() => schedule(local('2026-10-18', '00:30')), 422, 'POST_TIME_INVALID', ['at'])
    expect(await listPosts(db, TEST_TENANT, promotion.id)).toEqual([])
    const [post] = await schedule(local('2026-10-17', '23:30'))
    expect(post).toMatchObject({ status: 'pending' })
    // Without a last day, any time within the 30 days.
    const always = await createPromotion(db, admin, promotionInput({ name: 'Always', endsOn: null }), crypto.randomUUID(), NOW)
    expect(await createPosts(db, admin, always.id, postInput([ch.id], { at: local('2026-10-18', '00:30').toISOString() }), crypto.randomUUID(), CAFE_URL, NOW)).toHaveLength(1)
  })
})

describe('a promotion changed while its post waits', () => {
  /** A post with a poster, due in an hour, and the store its poster is read from. */
  async function waitingPost() {
    const image = () => uploadImage(db, store, admin, { type: 'image/png', data: PNG as Uint8Array<ArrayBuffer> })
    const [first, second] = [await image(), await image()]
    const input = promotionInput({ name: 'Poster week', discount: { kind: 'percent', percent: 30 }, posterId: first.id })
    const promotion = await createPromotion(db, admin, input, crypto.randomUUID(), NOW)
    const ch = await connect(admin)
    const [post] = await createPosts(db, admin, promotion.id, postInput([ch.id], { caption: '30% off', at: later(60).toISOString() }), crypto.randomUUID(), CAFE_URL, NOW)
    const read: string[] = []
    const files = new Set([first, second].map(asset => asset.url.replace('/media/', '')))
    const readFile = async (key: string) => {
      read.push(key)
      return files.has(key) ? readObject() : null
    }
    const change = async (over: Partial<CreatePromotionInput>) => {
      const { publish: _publish, ...fields } = { ...input, ...over }
      const current = await getPromotion(db, TEST_TENANT, promotion.id, NOW)
      return updatePromotion(db, admin, promotion.id, { ...fields, publish: true, version: current.version }, later(5))
    }
    const state = async () => (await listPosts(db, TEST_TENANT, promotion.id)).find(p => p.id === post!.id)!
    return { second, files, read, readFile, change, state }
  }

  it('sends the poster the promotion has now, and never rewrites the caption', async () => {
    const { second, read, readFile, change, state } = await waitingPost()
    await change({ discount: { kind: 'percent', percent: 10 }, posterId: second.id })
    expect(await state()).toMatchObject({ status: 'pending', caption: '30% off', withPoster: true })
    expect(await deliverDuePosts(db, telegram.api, readFile, later(60))).toMatchObject({ sent: 1 })
    expect(read).toEqual([second.url.replace('/media/', '')])
    expect(telegram.of('sendPhoto')).toHaveLength(1)
    expect(await state()).toMatchObject({ status: 'sent', caption: '30% off' })
  })

  it('fails with the reason when the poster was removed, never as text; Try again sends a new one', async () => {
    const { second, readFile, change, state } = await waitingPost()
    await change({ posterId: null })
    expect(await deliverDuePosts(db, telegram.api, readFile, later(60))).toEqual({ sent: 0, retried: 0, failed: 1, cancelled: 0 })
    expect(await state()).toMatchObject({ status: 'failed', withPoster: true, reason: 'The promotion has no poster anymore. Add one and try again, or make a new post without it.' })
    expect([...telegram.of('sendPhoto'), ...telegram.of('sendMessage')]).toHaveLength(0)

    await change({ posterId: second.id })
    const failed = await state()
    await retryPost(db, admin, failed.id, { version: failed.version }, later(61))
    expect(await deliverDuePosts(db, telegram.api, readFile, later(61))).toMatchObject({ sent: 1 })
    expect(telegram.of('sendPhoto')).toHaveLength(1)
  })

  it('fails when the poster\'s file is missing, never as text', async () => {
    const { files, readFile, state } = await waitingPost()
    files.clear()
    expect(await deliverDuePosts(db, telegram.api, readFile, later(60))).toMatchObject({ sent: 0, failed: 1 })
    expect(await state()).toMatchObject({ status: 'failed', reason: 'The poster\'s file is missing. Upload the poster again and try again.' })
    expect(telegram.of('sendMessage')).toHaveLength(0)
  })

  it('tries again later when the poster can\'t be read just now', async () => {
    const { state } = await waitingPost()
    const offline = async () => {
      throw new Error('R2 is unavailable')
    }
    expect(await deliverDuePosts(db, telegram.api, offline, later(60))).toMatchObject({ retried: 1 })
    expect(await state()).toMatchObject({ status: 'pending', attempts: 1 })
    expect(await deliverDuePosts(db, telegram.api, readObject, later(120))).toMatchObject({ sent: 1 })
  })
})

describe('where orders came from', () => {
  it('keeps the source on the order and counts it in the promotion\'s results', async () => {
    const menu = await setUpMenu(admin, 'Tea')
    await updateBranchSettings(db, admin, menu.branchId, { version: 1, hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 420, endMinute: 1260 })) })
    const promotion = await createPromotion(db, admin, promotionInput({ name: 'Second', categoryIds: [menu.categoryId] }), crypto.randomUUID(), NOW)
    const customer: Actor = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
    const lines = [{ itemId: menu.item.id, variationId: menu.item.variations[0]!.id, modifierIds: [], quantity: 1, note: null }]
    const fromTelegram = await placeOrder(db, customer, { branchId: menu.branchId, tableToken: null, lines, expectedTotalMinor: 280, source: 'telegram' }, crypto.randomUUID(), NOW)
    const direct = await placeOrder(db, customer, { branchId: menu.branchId, tableToken: null, lines, expectedTotalMinor: 280 }, crypto.randomUUID(), NOW)
    await db.update(orders).set({ status: 'completed' })
    expect((await db.select({ id: orders.id, source: orders.source }).from(orders)).sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: fromTelegram.orderId, source: 'telegram' },
      { id: direct.orderId, source: null },
    ].sort((a, b) => a.id.localeCompare(b.id)))
    const results = await promotionResults(db, TEST_TENANT, promotion.id)
    expect(results).toMatchObject({ orders: 2, bySource: { telegram: 1, facebook: 0 } })
    expectOutput(apiContract.admin.promotions.results, results)
  })

  it('leaves a refunded order out of the results, refunded while ready or after it was completed', async () => {
    const menu = await setUpMenu(admin, 'Tea')
    await updateBranchSettings(db, admin, menu.branchId, { version: 1, hours: [1, 2, 3, 4, 5, 6, 7].map(weekday => ({ weekday, startMinute: 420, endMinute: 1260 })) })
    const promotion = await createPromotion(db, admin, promotionInput({ name: 'Second', categoryIds: [menu.categoryId] }), crypto.randomUUID(), NOW)
    const cashier: BranchActor = { ...admin, branchId: menu.branchId }
    const line = { itemId: menu.item.id, variationId: menu.item.variations[0]!.id, modifierIds: [], quantity: 2, note: null }
    /** An order for 2 at the promotion's price, paid and ready; collected too when `completed`. */
    async function sold(source: OrderSource | undefined, completed: boolean) {
      const customer: Actor = { userId: (await createUser(db)).id, tenantId: TEST_TENANT, role: 'customer' }
      const { orderId } = await placeOrder(db, customer, { branchId: menu.branchId, tableToken: null, lines: [line], expectedTotalMinor: 560, source }, crypto.randomUUID(), NOW)
      await payOrder(db, cashier, orderId, { version: 1, method: 'cash_usd' }, crypto.randomUUID(), later(1))
      await markOrderReady(db, cashier, orderId, { version: 2 }, crypto.randomUUID(), later(2))
      if (completed) await completeOrder(db, cashier, orderId, { version: 3 }, crypto.randomUUID(), later(3))
      return orderId
    }
    const refund = (orderId: string, version: number) => refundOrder(db, cashier, orderId, { version, returnMethod: 'cash', note: 'Wrong drink' }, crypto.randomUUID(), later(10))
    const results = () => promotionResults(db, TEST_TENANT, promotion.id)

    const collected = await sold('telegram', true)
    const ready = await sold('facebook', false)
    await sold(undefined, true)
    expect(await results()).toEqual({ orders: 3, units: 6, discountMinor: 420, salesMinor: 1680, bySource: { telegram: 1, facebook: 1 } })
    await refund(collected, 4)
    expect(await results()).toEqual({ orders: 2, units: 4, discountMinor: 280, salesMinor: 1120, bySource: { telegram: 0, facebook: 1 } })
    await refund(ready, 3)
    expect(await results()).toEqual({ orders: 1, units: 2, discountMinor: 140, salesMinor: 560, bySource: { telegram: 0, facebook: 0 } })
    // Another cafe asking about the same promotion gets nothing.
    expect(await promotionResults(db, OTHER, promotion.id)).toMatchObject({ orders: 0, salesMinor: 0 })
  })
})

describe('the cafe\'s plan (D328)', () => {
  const nothing = { sent: 0, retried: 0, failed: 0, cancelled: 0 }

  it('a post due without promotions is cancelled with the reason, in that cafe only; after a renewal the next one goes out', async () => {
    const ch = await connect(admin)
    const theirMenu = await setUpMenu(theirs)
    const theirPromotion = await createPromotion(db, theirs, promotionInput({ categoryIds: [theirMenu.categoryId] }), crypto.randomUUID(), NOW)
    const theirChannel = await connect(theirs, { ...channel, id: -1009, username: 'theirs' })
    const schedule = async (actor: Actor, promotion: string, channelId: string, minutes: number) =>
      (await createPosts(db, actor, promotion, postInput([channelId], { at: later(minutes).toISOString() }), crypto.randomUUID(), CAFE_URL, NOW))[0]!.id
    const first = await schedule(admin, promotionId, ch.id, 60)
    const second = await schedule(admin, promotionId, ch.id, 120)
    await schedule(theirs, theirPromotion.id, theirChannel.id, 60)

    await setPlan(db, 'free')
    expect(await deliverDuePosts(db, telegram.api, readObject, later(60))).toEqual({ ...nothing, sent: 1, cancelled: 1 })
    expect((await listPosts(db, TEST_TENANT, promotionId)).find(post => post.id === first)).toMatchObject({ status: 'cancelled', reason: PLAN_POST_REASON })
    await setPlan(db, 'regular')
    expect(await deliverDuePosts(db, telegram.api, readObject, later(120))).toEqual({ ...nothing, sent: 1 })
    expect((await db.select().from(marketingPosts).where(eq(marketingPosts.id, second)))[0]).toMatchObject({ status: 'sent' })
  })
})
