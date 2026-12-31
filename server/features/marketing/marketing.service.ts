import type { Api } from 'grammy'
import { GrammyError, InputFile } from 'grammy'
import { isError } from 'h3'
import type { ChatMember, Message, Update } from 'grammy/types'
import type { Promotion } from '#shared/contracts/menu-promotions'
import type { ChannelLink, CreatePostsInput, MarketingChannel, MarketingPost, NewChannelLink, PostVersionInput } from '#shared/contracts/marketing'
import { afterLastDayText, CHANNEL_LINK_MINUTES, POST_MAX_ATTEMPTS, POST_SCHEDULE_MAX_DAYS, postMenuUrl } from '#shared/contracts/marketing'
import { activeTenantById } from '#server/features/identity'
import type { Actor } from '#server/features/identity'
import { cafeToday } from '#server/features/branches'
import { getPromotion } from '#server/features/menu'
import { botMembership, telegramMembershipChangedAt } from '#server/features/notifications'
import type { TelegramSettings } from '#server/features/notifications'
import { planIncludes } from '#server/features/plans'
import { auditStatement, retryDelayMs, withIdempotency } from '#server/features/platform'
import type { Db } from '#server/utils/batch'
import { isStaleWrite, requireOneChange, tryGuardedBatch, runBatch } from '#server/utils/batch'
import { apiError, ErrorCodes } from '#server/utils/errors'
import { newId } from '#server/utils/ids'
import { log } from '#server/utils/log'
import { maintenanceLimit } from '#server/utils/maintenance'
import { toIso } from '#server/utils/time'
import * as postRepo from './marketing.posts.repository'
import * as linkRepo from './marketing.links.repository'
import { botCannotPost, channelChanged, channelLinkNotFound, channelLinkUnusable, channelNotFound, channelRemoved, postChanged, postNotFailed, postNotFound, postNotPending, postTimeInvalid, promotionNotRunning } from './marketing.errors'
import * as repo from './marketing.repository'
import { addBotUrl, connectCode, escapeHtml, hashChannelCode, isChannel, newChannelCode, PAUSED_POST_REASON, PLAN_POST_REASON, postUrl } from './marketing.rules'

/**
 * Marketing (step M2a, D164): the cafe's Telegram channel, connected by posting a one-time code in
 * it, and promotions posted there now or at a time. `api` is grammY's `Api` for the platform's bot
 * (routes and the task make it from the settings; tests give it a fake).
 */

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** How long a run holds a post while sending it. */
const CLAIM_MS = 2 * MINUTE

function channelOf(row: repo.ChannelRow): MarketingChannel {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    username: row.username,
    subscriberCount: row.subscriberCount,
    status: row.status === 'removed' ? 'removed' : 'connected',
    connectedBy: row.connectedByName,
    connectedAt: toIso(row.connectedAt),
    version: row.version,
  }
}

function linkOf(row: linkRepo.LinkRow, now: Date): ChannelLink {
  const live = row.status === 'waiting' || row.status === 'confirm'
  return {
    id: row.id,
    status: live && row.expiresAt <= now ? 'expired' : row.status,
    expiresAt: toIso(row.expiresAt),
    channel: row.chatTitle ? { title: row.chatTitle, username: row.chatUsername, subscriberCount: row.memberCount } : null,
    channelId: row.channelId,
  }
}

const audit = (db: Db, actor: Pick<Actor, 'userId' | 'tenantId'>, action: string, targetType: string, targetId: string, metadata: Record<string, unknown> = {}) =>
  auditStatement(db, actor, { action: `marketing.${action}`, targetType, targetId, metadata })

export async function listChannels(db: Db, tenantId: string): Promise<MarketingChannel[]> {
  return (await repo.listChannels(db, tenantId)).map(channelOf)
}

// --- Connecting a channel ---

/**
 * Telegram sends the bot a channel's posts only when its webhook asks for `channel_post`. The
 * platform's webhook was set up before channels (operations.md → Telegram): add it, keeping the
 * address, the secret and the other kinds. Best effort: a failure is logged, and the connect dialog
 * then never sees the code (the operations guide's command fixes it by hand).
 */
async function ensureChannelUpdates(api: Api, settings: TelegramSettings) {
  try {
    const info = await api.getWebhookInfo()
    const kinds = info.allowed_updates ?? []
    // An empty list means every kind but a few: channel posts come already.
    if (!info.url || !kinds.length || kinds.includes('channel_post')) return
    await api.setWebhook(info.url, { secret_token: settings.webhookSecret, allowed_updates: [...kinds, 'channel_post'] as typeof kinds })
    log('info', 'Telegram: the webhook now receives channel posts')
  }
  catch (error) {
    log('warn', 'Telegram: could not check the webhook for channel posts', { error })
  }
}

/**
 * Daily, across cafes (N9): deletes `/connect` codes a day past expiry that never connected, at most
 * `limit` per pass. An expired code is refused whether or not its row is still here.
 */
export async function purgeExpiredChannelLinks(db: Db, now = new Date(), limit = 500): Promise<number> {
  return linkRepo.deleteLinksBefore(db, new Date(now.getTime() - DAY), maintenanceLimit(limit))
}

/** A one-time `/connect` code for the admin to post in the channel. Old codes are the daily job's. */
export async function createChannelLink(db: Db, api: Api, actor: Actor, settings: TelegramSettings, now = new Date()): Promise<NewChannelLink> {
  await ensureChannelUpdates(api, settings)
  const code = newChannelCode()
  const id = newId()
  const expiresAt = new Date(now.getTime() + CHANNEL_LINK_MINUTES * MINUTE)
  await db.batch([linkRepo.insertLinkStatement(db, { id, tenantId: actor.tenantId, codeHash: await hashChannelCode(code), createdBy: actor.userId, expiresAt, createdAt: now })])
  return {
    id,
    status: 'waiting',
    expiresAt: toIso(expiresAt),
    channel: null,
    channelId: null,
    command: `/connect ${code}`,
    addBotUrl: addBotUrl(settings.botUsername),
    botUsername: settings.botUsername,
  }
}

async function ownLink(db: Db, actor: Actor, id: string) {
  const row = await linkRepo.findLink(db, actor.tenantId, id)
  if (!row || row.createdBy !== actor.userId) throw channelLinkNotFound()
  return row
}

/** A code's progress, for the admin who made it (the dialog asks every few seconds). */
export async function getChannelLink(db: Db, actor: Actor, id: string, now = new Date()): Promise<ChannelLink> {
  return linkOf(await ownLink(db, actor, id), now)
}

/** Whether the bot may post in a channel. */
const canPost = (bot: ChatMember | null) => bot?.status === 'administrator' && bot.can_post_messages !== false

/** The admin confirms the channel the code was posted in: it's connected, if the bot can still post there. */
export async function confirmChannelLink(db: Db, api: Api, settings: TelegramSettings, actor: Actor, id: string, now = new Date()): Promise<MarketingChannel> {
  const row = await ownLink(db, actor, id)
  if (row.status !== 'confirm' || row.expiresAt <= now || !row.chatId || !row.chatTitle) throw channelLinkUnusable()
  if (!canPost(await botMembership(api, settings.botToken, row.chatId))) throw botCannotPost(row.chatTitle)
  const channelId = (await repo.findChannelByExternal(db, actor.tenantId, row.chatId))?.id ?? newId()
  // The channel first (the code points at it), then the code, guarded: a used or expired code undoes both.
  await runBatch(db, [
    repo.upsertChannelStatement(db, channelId, { tenantId: actor.tenantId, externalId: row.chatId, title: row.chatTitle, username: row.chatUsername, subscriberCount: row.memberCount, connectedBy: actor.userId, at: now }),
    linkRepo.advanceLinkStatement(db, actor.tenantId, id, ['confirm'], { status: 'connected', channelId }, now),
    requireOneChange(db),
    audit(db, actor, 'channel.connect', 'marketing_channel', channelId, { kind: 'telegram_channel' }),
  ], channelLinkUnusable)
  return channelOf((await repo.findChannel(db, actor.tenantId, channelId))!)
}

/** The bot leaves a channel unless a cafe has it connected or is about to confirm it: this one or another. */
async function leaveUnlessUsed(db: Db, api: Api, chatId: string, now: Date) {
  if (await repo.hasConnectedChannelAcrossCafes(db, chatId) || await linkRepo.isAwaitingConfirmAcrossCafes(db, chatId, now)) return
  try {
    await api.leaveChat(chatId)
  }
  catch (error) {
    log('warn', 'Telegram: could not leave a channel', { error })
  }
}

/** The admin doesn't want that channel: the code ends, and the bot leaves it (unless a cafe uses it). */
export async function cancelChannelLink(db: Db, api: Api, actor: Actor, id: string, now = new Date()): Promise<ChannelLink> {
  const row = await ownLink(db, actor, id)
  const cancelled = await tryGuardedBatch(db, [linkRepo.cancelLinkStatement(db, actor.tenantId, id), requireOneChange(db)])
  if (cancelled && row.status === 'confirm' && row.chatId) await leaveUnlessUsed(db, api, row.chatId, now)
  return linkOf((await linkRepo.findLink(db, actor.tenantId, id))!, now)
}

/** Nothing more is posted there; the bot leaves the channel unless another cafe uses it or is about to. Its posts stay. */
export async function disconnectChannel(db: Db, api: Api, actor: Actor, id: string, version: number, now = new Date()): Promise<void> {
  const row = await repo.findChannel(db, actor.tenantId, id)
  if (!row || row.status === 'disconnected') throw channelNotFound()
  await runBatch(db, [
    repo.disconnectChannelStatement(db, actor.tenantId, id, version, now),
    requireOneChange(db),
    audit(db, actor, 'channel.disconnect', 'marketing_channel', id),
  ], channelChanged)
  if (row.status === 'connected') await leaveUnlessUsed(db, api, row.externalId, now)
}

async function useCode(db: Db, api: Api, settings: TelegramSettings, post: Message, code: string, now: Date) {
  const chat = post.chat
  const link = await linkRepo.findLinkByCode(db, await hashChannelCode(code))
  if (!link || link.status !== 'waiting' || link.expiresAt <= now) return
  // The bot must be able to post there; otherwise the code waits (the dialog says what to check).
  if (!canPost(await botMembership(api, settings.botToken, chat.id).catch(() => null))) {
    log('info', 'Telegram: a channel posted a connect code but the bot can\'t post there')
    return
  }
  const subscribers = await api.getChatMemberCount(chat.id).catch(() => null)
  const title = 'title' in chat && chat.title ? chat.title : 'Telegram channel'
  const username = 'username' in chat && chat.username ? chat.username : null
  try {
    await db.batch([
      linkRepo.advanceLinkStatement(db, link.tenantId, link.id, ['waiting'], { status: 'confirm', chatId: String(chat.id), chatTitle: title, chatUsername: username, memberCount: subscribers }, now),
      requireOneChange(db),
    ])
  }
  catch (error) {
    // Used a moment ago (Telegram resent the update): already handled.
    if (isStaleWrite(error)) return
    throw error
  }
  // The code did its work: it doesn't stay in the channel for subscribers to see.
  await api.deleteMessage(chat.id, post.message_id).catch(() => undefined)
}

/**
 * Channel updates from the webhook (the route calls it beside the notifications' own handler):
 * a `/connect <code>` post in a channel, and the bot removed from a channel. A removal applies to
 * connections established before the event. Anything else is ignored; every update can come twice.
 */
export async function handleChannelUpdate(db: Db, api: Api, settings: TelegramSettings, update: Update, now = new Date()): Promise<void> {
  const member = update.my_chat_member
  if (member && isChannel(member.chat)) {
    const status = member.new_chat_member.status
    if (status === 'left' || status === 'kicked' || (status === 'member' && member.old_chat_member.status === 'administrator')) {
      const changedAt = telegramMembershipChangedAt(member.date)
      if (changedAt && await repo.markRemoved(db, String(member.chat.id), now, changedAt)) log('info', 'Telegram: the bot was removed from a channel')
    }
    return
  }
  const post = update.channel_post
  if (!post || !isChannel(post.chat)) return
  const code = connectCode(post.text, settings.botUsername)
  if (code) await useCode(db, api, settings, post, code, now)
}

// --- Posts ---

function postOf(row: postRepo.PostRow, kind: MarketingPost['channel']['kind'] = 'telegram_channel'): MarketingPost {
  return {
    id: row.id,
    promotionId: row.promotionId,
    channel: { id: row.channelId, title: row.channelTitle, kind },
    status: row.status,
    caption: row.caption,
    withPoster: !!row.message.photoKey,
    scheduledAt: toIso(row.scheduledAt),
    attempts: row.attempts,
    sentAt: row.sentAt ? toIso(row.sentAt) : null,
    url: row.externalUrl,
    reason: row.reason,
    createdBy: row.createdByName,
    createdAt: toIso(row.createdAt),
    version: row.version,
  }
}

/** A promotion's posts, latest first (another cafe's promotion is 404, from the menu feature). */
export async function listPosts(db: Db, tenantId: string, promotionId: string): Promise<MarketingPost[]> {
  await getPromotion(db, tenantId, promotionId)
  return (await postRepo.listPosts(db, tenantId, promotionId)).map(row => postOf(row))
}

/** The poster's stored object from its address (`/media/<key>`). */
const objectKeyOf = (url: string) => url.replace(/^\/media\//, '')

/**
 * Posts a promotion to each chosen channel (header `Idempotency-Key`: a retry after a lost answer
 * gets the same posts back, never a second set). Saved before they're sent; `at` null: due now
 * (the route sends them at once), otherwise at that time, up to 30 days ahead and not after the
 * promotion's last day.
 */
export async function createPosts(db: Db, actor: Actor, promotionId: string, input: CreatePostsInput, key: string, cafeUrl: string | undefined, now = new Date()): Promise<MarketingPost[]> {
  if (!cafeUrl) throw apiError(500, ErrorCodes.INTERNAL, 'This server doesn\'t know its own address (NUXT_PUBLIC_SITE_URL).')
  const { response } = await withIdempotency(db, { tenantId: actor.tenantId, actorId: actor.userId, operation: 'marketing.post', key }, { promotionId, ...input }, async () => {
    const promotion = await getPromotion(db, actor.tenantId, promotionId, now)
    if (promotion.phase !== 'live' && promotion.phase !== 'scheduled') throw promotionNotRunning()
    let scheduledAt = now
    if (input.at) {
      scheduledAt = new Date(input.at)
      if (scheduledAt.getTime() < now.getTime() - MINUTE) throw postTimeInvalid('That time has passed. Choose a later one, or Post now.')
      if (scheduledAt.getTime() > now.getTime() + POST_SCHEDULE_MAX_DAYS * DAY) throw postTimeInvalid(`Choose a time within ${POST_SCHEDULE_MAX_DAYS} days.`)
      // The day it would be sent, on the clock that decides the phase then (`deliverDuePosts` checks again).
      if (promotion.endsOn !== null && await cafeToday(db, actor.tenantId, scheduledAt) > promotion.endsOn) throw postTimeInvalid(afterLastDayText(promotion.endsOn))
    }
    const channels = await repo.findChannels(db, actor.tenantId, input.channelIds)
    for (const id of input.channelIds) {
      const channel = channels.find(c => c.id === id)
      if (!channel || channel.status === 'disconnected') throw channelNotFound()
      if (channel.status !== 'connected') throw channelRemoved(channel.title)
    }
    const message = {
      html: escapeHtml(input.caption),
      ...(input.withPoster && promotion.poster ? { photoKey: objectKeyOf(promotion.poster.url) } : {}),
      button: { text: 'Order now', url: postMenuUrl(cafeUrl, promotion.id, 'telegram') },
    }
    const posts = input.channelIds.map((channelId): postRepo.NewPost => ({ id: newId(), tenantId: actor.tenantId, promotionId, channelId, caption: input.caption, message, scheduledAt, createdBy: actor.userId, createdAt: now }))
    return {
      statements: [
        ...posts.map(post => postRepo.insertPostStatement(db, post)),
        audit(db, actor, 'post.create', 'menu_promotion', promotionId, { channelIds: input.channelIds, at: input.at, withPoster: !!message.photoKey }),
      ],
      response: { ids: posts.map(post => post.id) },
    }
  }, { now })
  return (await postRepo.findPosts(db, actor.tenantId, response.ids)).map(row => postOf(row))
}

async function openPost(db: Db, tenantId: string, id: string, version: number) {
  const row = await postRepo.findPost(db, tenantId, id)
  if (!row) throw postNotFound()
  if (row.version !== version) throw postChanged()
  return row
}

/** Cancels a post that hasn't gone out and isn't being sent (no try yet). */
export async function cancelPost(db: Db, actor: Actor, id: string, input: PostVersionInput): Promise<MarketingPost> {
  const row = await openPost(db, actor.tenantId, id, input.version)
  if (row.status !== 'pending' || row.attempts > 0) throw postNotPending()
  await runBatch(db, [
    postRepo.changePostStatement(db, actor.tenantId, id, input.version, ['pending'], { status: 'cancelled', reason: 'Cancelled before it went out.' }),
    requireOneChange(db),
    audit(db, actor, 'post.cancel', 'marketing_post', id),
  ], postChanged) // the task claimed it, or someone else acted meanwhile
  return postOf((await postRepo.findPost(db, actor.tenantId, id))!)
}

/** A failed post goes out again now (its tries start over). */
export async function retryPost(db: Db, actor: Actor, id: string, input: PostVersionInput, now = new Date()): Promise<MarketingPost> {
  const row = await openPost(db, actor.tenantId, id, input.version)
  if (row.status !== 'failed') throw postNotFailed()
  await runBatch(db, [
    postRepo.changePostStatement(db, actor.tenantId, id, input.version, ['failed'], { status: 'pending', attempts: 0, nextAttemptAt: now, reason: null }),
    requireOneChange(db),
    audit(db, actor, 'post.retry', 'marketing_post', id),
  ], postChanged)
  return postOf((await postRepo.findPost(db, actor.tenantId, id))!)
}

// --- Sending ---

/** Telegram's answers that mean the bot can't post in the channel anymore. */
function isRemovedError(error: unknown): boolean {
  if (!(error instanceof GrammyError)) return false
  if (error.error_code === 403) return true
  return error.error_code === 400 && /chat not found|not enough rights|have no rights|need administrator rights|chat_write_forbidden/i.test(error.description)
}

export interface PostDeliveryReport {
  sent: number
  retried: number
  failed: number
  cancelled: number
}

/** The post's poster is gone: it fails with this message as its reason, and Telegram isn't asked. */
class PosterMissing extends Error {}

/** Reads a stored object (the poster); `null` when it's gone. */
export type ReadObject = (key: string) => Promise<Uint8Array<ArrayBuffer> | null>

/**
 * A post made with a poster takes the one the promotion has now: the stored key only says it had
 * one, and may be of a poster replaced since. Without a poster it isn't sent: a caption written
 * for a picture never goes out as text (D164).
 */
async function readPoster(readObject: ReadObject, posterUrl: string | undefined) {
  if (!posterUrl) throw new PosterMissing('The promotion has no poster anymore. Add one and try again, or make a new post without it.')
  const key = objectKeyOf(posterUrl)
  const file = await readObject(key)
  if (!file) throw new PosterMissing('The poster\'s file is missing. Upload the poster again and try again.')
  return new InputFile(file, key.split('/').pop())
}

async function send(api: Api, chatId: string, message: postRepo.PostRow['message'], poster: InputFile | null) {
  const options = {
    parse_mode: 'HTML' as const,
    reply_markup: { inline_keyboard: [[{ text: message.button.text, url: message.button.url }]] },
  }
  if (poster) return api.sendPhoto(chatId, poster, { ...options, caption: message.html })
  return api.sendMessage(chatId, message.html, { ...options, link_preview_options: { is_disabled: true } })
}

type PostCheck
  = | { stop: 'cancelled' | 'failed', reason: string }
    | { promotion: Promotion, channel: repo.ChannelRow }

/** Whether a due post may still go out, and what it needs. Throws when something can't be read: that isn't an answer. */
async function checkPost(db: Db, row: postRepo.PostJobRow, now: Date): Promise<PostCheck> {
  // A paused cafe's customers can't order: nothing invites them (D319).
  if (!await activeTenantById(db, row.tenantId)) return { stop: 'cancelled', reason: PAUSED_POST_REASON }
  // Without promotions in the cafe's plan, the post's price isn't the menu's anymore (D328).
  if (!await planIncludes(db, row.tenantId, 'promotions', now)) return { stop: 'cancelled', reason: PLAN_POST_REASON }
  const promotion = await getPromotion(db, row.tenantId, row.promotionId, now).catch((error: unknown) => {
    if (isError(error) && error.statusCode === 404) return undefined
    throw error
  })
  if (!promotion || (promotion.phase !== 'live' && promotion.phase !== 'scheduled')) return { stop: 'cancelled', reason: 'The promotion ended before this post went out.' }
  const channel = await repo.findChannel(db, row.tenantId, row.channelId)
  if (channel?.status !== 'connected') return { stop: 'failed', reason: channel?.status === 'removed' ? 'The bot is no longer an admin of this channel.' : 'This channel was disconnected.' }
  return { promotion, channel }
}

/**
 * Sends the posts that are due (`ids`: only those, e.g. right after Post now). Each is claimed
 * first, so overlapping runs never send one twice at once. Before sending, the cafe must not be
 * paused, its plan must include promotions, the promotion must still be running and the channel connected. Never throws for Telegram's
 * answers: they become the post's state. At least once: a lost answer after Telegram accepted a post can repeat it.
 */
export async function deliverDuePosts(db: Db, api: Api, readObject: ReadObject, now: Date | undefined = undefined, options: { limit?: number, ids?: string[], budgetMs?: number } = {}): Promise<PostDeliveryReport> {
  const report = { sent: 0, retried: 0, failed: 0, cancelled: 0 }
  if (options.ids && !options.ids.length) return report
  const started = Date.now()
  for (const pending of await postRepo.duePosts(db, now ?? new Date(), options.limit ?? 25, options.ids)) {
    if (Date.now() - started >= (options.budgetMs ?? 20_000)) break
    const current = now ?? new Date()
    const row = await postRepo.claimPost(db, pending.tenantId, pending.id, new Date(current.getTime() + CLAIM_MS), current)
    if (!row) continue
    const token = row.claimToken
    const attempt = row.attempts
    let check: PostCheck
    try {
      check = await checkPost(db, row, current)
    }
    catch (error) {
      // Our own trouble says nothing about the post, and Telegram wasn't asked: the try is given back.
      // If this can't be saved either, the claim runs out and the post is due again.
      log('warn', 'Telegram: a post could not be checked', { postId: row.id, error })
      const retried = await postRepo.settlePost(db, row.tenantId, row.id, token, { attempts: attempt - 1, nextAttemptAt: new Date(current.getTime() + MINUTE) }).catch(() => false)
      if (retried) report.retried++
      continue
    }
    if ('stop' in check) {
      if (await postRepo.settlePost(db, row.tenantId, row.id, token, { status: check.stop, reason: check.reason })) report[check.stop]++
      continue
    }
    const { promotion, channel } = check
    try {
      const poster = row.message.photoKey ? await readPoster(readObject, promotion.poster?.url) : null
      const sent = await send(api, channel.externalId, row.message, poster)
      if (await postRepo.settlePost(db, row.tenantId, row.id, token, { status: 'sent', sentAt: new Date(), externalMessageId: String(sent.message_id), externalUrl: postUrl(channel, sent.message_id), reason: null })) report.sent++
    }
    catch (error) {
      if (error instanceof PosterMissing) {
        if (await postRepo.settlePost(db, row.tenantId, row.id, token, { status: 'failed', reason: error.message })) report.failed++
        continue
      }
      log('warn', 'Telegram: a post was not delivered', { postId: row.id, attempt, error })
      if (isRemovedError(error)) {
        if (await postRepo.settlePost(db, row.tenantId, row.id, token, { status: 'failed', reason: 'The bot is no longer an admin of this channel.' })) {
          await repo.markRemoved(db, channel.externalId, current)
          report.failed++
        }
      }
      else if (error instanceof GrammyError && error.error_code === 429) {
        // Telegram's flood control says when: that wait doesn't count against the tries.
        const seconds = error.parameters.retry_after ?? 30
        if (await postRepo.settlePost(db, row.tenantId, row.id, token, { attempts: row.attempts - 1, nextAttemptAt: new Date((now ?? new Date()).getTime() + seconds * 1000), reason: `Telegram asked to wait ${seconds} seconds.` })) report.retried++
      }
      else if ((error instanceof GrammyError && error.error_code === 400) || attempt >= POST_MAX_ATTEMPTS) {
        // A 400 won't change by trying again (a caption Telegram can't read, a bad link).
        if (await postRepo.settlePost(db, row.tenantId, row.id, token, { status: 'failed', reason: error instanceof GrammyError && error.error_code === 400 ? 'Telegram refused this post.' : `Telegram didn't accept it after ${attempt} tries.` })) report.failed++
      }
      else {
        if (await postRepo.settlePost(db, row.tenantId, row.id, token, { nextAttemptAt: new Date((now ?? new Date()).getTime() + retryDelayMs(attempt)), reason: 'Telegram didn\'t accept it. Trying again.' })) report.retried++
      }
    }
  }
  return report
}
