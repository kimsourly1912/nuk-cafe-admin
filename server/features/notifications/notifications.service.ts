import type { Api } from 'grammy'
import type { Message, Update } from 'grammy/types'
import type { CreateTelegramLinkInput, LostTelegramChat, NewTelegramLink, TelegramDestination, TelegramLink, TelegramOverview } from '#shared/contracts/notifications'
import { CHAT_LOST_REASONS, LOST_CHAT_DAYS, TELEGRAM_LINK_MINUTES } from '#shared/contracts/notifications'
import { requireActiveCafeOwner } from '#server/features/identity'
import type { Actor } from '#server/features/identity'
import { auditEntriesOf, auditStatement } from '#server/features/platform'
import type { Db, Statement } from '#server/utils/batch'
import { requireOneChange, runBatch, tryGuardedBatch } from '#server/utils/batch'
import { versionConflict } from '#server/utils/errors'
import { newId } from '#server/utils/ids'
import { log } from '#server/utils/log'
import { maintenanceLimit } from '#server/utils/maintenance'
import { toIso } from '#server/utils/time'
import * as linkRepo from './notifications.links.repository'
import { botNotThere, destinationBlocked, destinationNotFound, linkNotFound, linkUnusable } from './notifications.errors'
import * as repo from './notifications.repository'
import { notificationRulesOf } from './notifications.delivery'
import { sendStored } from './notifications.send'
import { ORDER_CODE_PREFIX, useOrderReadyCode } from './notifications.customers'
import { botMembership, canWriteInGroup, chatTitle, escapeHtml, hashLinkCode, isBlockedError, isGroup, linkUrl, newLinkCode, sendFailure, startCode, telegramMembershipChangedAt } from './notifications.rules'
import type { TelegramSettings } from './notifications.settings'

/**
 * Telegram (step 8.1c, docs/plans/reports.md, D112): connecting chats with one-time links, the
 * bot's webhook, and sending messages. `api` is grammY's `Api` for the bot (the routes make it
 * from the settings; tests give it a fake `fetch`).
 */

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

function destinationOf(row: repo.DestinationRow): TelegramDestination {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    status: row.status === 'blocked' ? 'blocked' : 'connected',
    connectedBy: row.connectedByName,
    connectedAt: toIso(row.connectedAt),
    lastSentAt: row.lastSentAt ? toIso(row.lastSentAt) : null,
    blockedAt: row.blockedAt ? toIso(row.blockedAt) : null,
    version: row.version,
  }
}

function linkOf(row: linkRepo.LinkRow, now: Date): TelegramLink {
  const live = row.status === 'waiting' || row.status === 'confirm'
  return {
    id: row.id,
    kind: row.kind,
    status: live && row.expiresAt <= now ? 'expired' : row.status,
    expiresAt: toIso(row.expiresAt),
    chat: row.chatTitle ? { title: row.chatTitle, memberCount: row.memberCount } : null,
    destinationId: row.destinationId,
  }
}

/** The tenant's Telegram page: whether it's on, the bot's name, and the chats. */
export async function telegramOverview(db: Db, tenantId: string, settings: TelegramSettings | null, now = new Date()): Promise<TelegramOverview> {
  if (!settings) return { enabled: false, botUsername: null, destinations: [], lostChats: [], rules: [] }
  const [{ destinations, rules }, lostChats] = await Promise.all([repo.overviewRows(db, tenantId), lostChatsOf(db, tenantId, now)])
  return { enabled: true, botUsername: settings.botUsername, destinations: destinations.map(destinationOf), lostChats, rules: notificationRulesOf(rules) }
}

/** Private chats that stopped with their person's ownership (D319). The reason is in the audit entry of that disconnect; one an owner pressed has none. */
async function lostChatsOf(db: Db, tenantId: string, now: Date): Promise<LostTelegramChat[]> {
  const chats = await repo.disconnectedPrivateChats(db, tenantId, new Date(now.getTime() - LOST_CHAT_DAYS * DAY))
  if (!chats.length) return []
  const entries = await auditEntriesOf(db, tenantId, repo.CHAT_DISCONNECT_ACTION, 'telegram_destination', chats.map(chat => chat.id))
  return chats.flatMap((chat) => {
    const entry = entries.find(({ targetId, at }) => targetId === chat.id && at.getTime() === chat.disconnectedAt.getTime())
    const reason = CHAT_LOST_REASONS.find(known => known === entry?.metadata?.reason)
    return reason ? [{ id: chat.id, title: chat.title, connectedBy: chat.connectedByName, reason, disconnectedAt: toIso(chat.disconnectedAt) }] : []
  })
}

/**
 * Every minute, across cafes: disconnects any private chat whose person may not get it but whose row
 * still says connected (an ownership lost before D319, or changed outside the app). Nothing is sent
 * there meanwhile; this keeps an unban or a new ownership from bringing the chat back by itself.
 */
export async function disconnectUnentitledChats(db: Db, now = new Date()): Promise<void> {
  if (!await repo.hasUnentitledChats(db)) return
  await db.batch(repo.disconnectUnentitledChatsStatements(db, { userId: null }, {}, now) as [Statement, ...Statement[]])
}

/** Only connected chats can be chosen to send to (the Send dialog shows blocked ones disabled). */
export async function listDestinations(db: Db, tenantId: string): Promise<TelegramDestination[]> {
  return (await repo.listDestinations(db, tenantId)).map(destinationOf)
}

// --- Connecting ---

/**
 * Daily, across cafes (N9): deletes connect links a day past expiry, at most `limit` per pass. A
 * code is refused once expired whether or not its row is still here, so this is only tidying.
 */
export async function purgeExpiredLinks(db: Db, now = new Date(), limit = 500): Promise<number> {
  return linkRepo.deleteLinksBefore(db, new Date(now.getTime() - DAY), maintenanceLimit(limit))
}

/**
 * A one-time link for the admin to open in Telegram. The code is only in this answer; the
 * database keeps its hash. Old links are the daily job's (`purgeExpiredLinks`), never this cafe's request.
 */
export async function createLink(db: Db, actor: Actor, settings: TelegramSettings, input: CreateTelegramLinkInput, now = new Date()): Promise<NewTelegramLink> {
  const code = newLinkCode()
  const id = newId()
  const expiresAt = new Date(now.getTime() + TELEGRAM_LINK_MINUTES * MINUTE)
  await db.batch([linkRepo.insertLinkStatement(db, { id, tenantId: actor.tenantId, codeHash: await hashLinkCode(code), kind: input.kind, createdBy: actor.userId, expiresAt, createdAt: now })])
  return {
    id,
    kind: input.kind,
    status: 'waiting',
    expiresAt: toIso(expiresAt),
    chat: null,
    destinationId: null,
    url: linkUrl(settings.botUsername, input.kind, code),
  }
}

/** A link's progress, for the admin who made it (the portal asks every few seconds). */
export async function getLink(db: Db, actor: Actor, id: string, now = new Date()): Promise<TelegramLink> {
  const row = await linkRepo.findLink(db, actor.tenantId, id)
  if (!row || row.createdBy !== actor.userId) throw linkNotFound()
  return linkOf(row, now)
}

/** The admin confirms the group a link brought: it's connected, if the bot can still write there. */
export async function confirmLink(db: Db, api: Api, settings: TelegramSettings, actor: Actor, id: string, now = new Date()): Promise<TelegramDestination> {
  const row = await linkRepo.findLink(db, actor.tenantId, id)
  if (!row || row.createdBy !== actor.userId) throw linkNotFound()
  if (row.status !== 'confirm' || row.expiresAt <= now || !row.chatId || !row.chatTitle) throw linkUnusable()
  if (!canWriteInGroup(await botMembership(api, settings.botToken, row.chatId))) throw botNotThere(row.chatTitle)
  const destinationId = (await repo.findDestinationByChat(db, actor.tenantId, row.chatId))?.id ?? newId()
  // The chat first (the link points at it), then the link, guarded: a used or expired link undoes both.
  await runBatch(db, [
    repo.upsertDestinationStatement(db, destinationId, { tenantId: actor.tenantId, chatId: row.chatId, kind: 'group', title: row.chatTitle, connectedBy: actor.userId, at: now }),
    linkRepo.advanceLinkStatement(db, actor.tenantId, id, ['confirm'], { status: 'connected', destinationId }, now),
    requireOneChange(db),
    auditStatement(db, actor, { action: 'notifications.telegram.connect', targetType: 'telegram_destination', targetId: destinationId, metadata: { kind: 'group' } }),
  ], linkUnusable)
  return destinationOf((await repo.findDestination(db, actor.tenantId, destinationId))!)
}

/** The admin doesn't want the group: the link ends, and the bot leaves that group. */
export async function cancelLink(db: Db, api: Api, actor: Actor, id: string, now = new Date()): Promise<TelegramLink> {
  const row = await linkRepo.findLink(db, actor.tenantId, id)
  if (!row || row.createdBy !== actor.userId) throw linkNotFound()
  const cancelled = await tryGuardedBatch(db, [linkRepo.cancelLinkStatement(db, actor.tenantId, id), requireOneChange(db)])
  // The bot was added to that group for this link.
  if (cancelled && row.status === 'confirm' && row.chatId) await leaveUnlessUsed(db, api, row.chatId, now)
  return linkOf((await linkRepo.findLink(db, actor.tenantId, id))!, now)
}

/** The bot leaves a group unless a cafe has it connected or is about to confirm it: this one or another (D138). */
async function leaveUnlessUsed(db: Db, api: Api, chatId: string, now: Date) {
  if (await repo.hasConnectedChatAcrossCafes(db, chatId) || await linkRepo.isAwaitingConfirmAcrossCafes(db, chatId, now)) return
  try {
    await api.leaveChat(chatId)
  }
  catch (error) {
    log('warn', 'Telegram: could not leave a chat', { error })
  }
}

// --- The webhook ---

async function reply(api: Api, chatId: number | string, text: string) {
  try {
    await api.sendMessage(chatId, text)
  }
  catch (error) {
    log('warn', 'Telegram: could not reply', { error })
  }
}

const EXPIRED_REPLY = 'This link doesn\'t work anymore. Make a new one on the Telegram page of the NUK Cafe admin.'

/**
 * One update from Telegram (the webhook, verified by its secret header). Handles:
 * - `/start <code>` in a private chat: connects that chat;
 * - `/start@<bot> <code>` in a group, from one of its admins: asks the portal to confirm it;
 * - the bot removed from a group, or blocked by a person: the chat is marked blocked;
 * - a group upgraded to a supergroup: the chat follows its new id.
 * Every code works once; anything else is ignored.
 */
export async function handleUpdate(db: Db, api: Api, settings: TelegramSettings, update: Update, now = new Date()): Promise<void> {
  const member = update.my_chat_member
  if (member) {
    if (member.new_chat_member.status === 'left' || member.new_chat_member.status === 'kicked') {
      const changedAt = telegramMembershipChangedAt(member.date)
      if (changedAt && await repo.markBlocked(db, String(member.chat.id), now, changedAt)) log('info', 'Telegram: a chat blocked the bot', { chatType: member.chat.type })
    }
    return
  }
  const message = update.message
  if (!message) return
  if (message.migrate_to_chat_id) {
    await db.batch([repo.moveChatStatement(db, String(message.chat.id), String(message.migrate_to_chat_id), now)])
    return
  }
  const code = startCode(message.text, settings.botUsername)
  if (!code) return
  // A customer's "message me when it's ready" (D157); a staff link's random code can start the same way.
  if (code.startsWith(ORDER_CODE_PREFIX) && await useOrderReadyCode(db, api, message, code, now)) return
  await useCode(db, api, message, code, now)
}

async function useCode(db: Db, api: Api, message: Message, code: string, now: Date) {
  const chat = message.chat
  const link = await linkRepo.findLinkByCode(db, await hashLinkCode(code))
  const group = isGroup(chat)
  if (!link || link.status !== 'waiting' || link.expiresAt <= now || (link.kind === 'group') !== group) {
    // A private chat can't use a group's link and the other way round.
    await reply(api, chat.id, link && link.kind === 'group' && !group ? 'This link is for a group: open it and choose your staff group.' : EXPIRED_REPLY)
    return
  }

  if (!group) {
    const chatId = String(chat.id)
    // The chat joins the tenant whose admin made the link.
    const destinationId = (await repo.findDestinationByChat(db, link.tenantId, chatId))?.id ?? newId()
    const used = await tryGuardedBatch(db, [
      requireActiveCafeOwner(db, link.tenantId, link.createdBy),
      repo.upsertDestinationStatement(db, destinationId, { tenantId: link.tenantId, chatId, kind: 'private', title: chatTitle(chat), connectedBy: link.createdBy, at: now }),
      linkRepo.advanceLinkStatement(db, link.tenantId, link.id, ['waiting'], { status: 'connected', chatId, chatTitle: chatTitle(chat), destinationId }, now),
      requireOneChange(db),
      auditStatement(db, { userId: link.createdBy, tenantId: link.tenantId }, { action: 'notifications.telegram.connect', targetType: 'telegram_destination', targetId: destinationId, metadata: { kind: 'private' } }),
    ])
    if (!used) return
    await reply(api, chat.id, 'Connected. NUK Cafe will send messages here. You can disconnect on the Telegram page of the admin.')
    return
  }

  // A group: only one of its admins may connect it, and the portal confirms it.
  const from = message.from
  const role = from ? (await api.getChatMember(chat.id, from.id).catch(() => null))?.status : undefined
  if (role !== 'creator' && role !== 'administrator') {
    await reply(api, chat.id, 'Only an admin of this group can connect it to NUK Cafe.')
    return
  }
  const memberCount = await api.getChatMemberCount(chat.id).catch(() => null)
  const used = await tryGuardedBatch(db, [
    linkRepo.advanceLinkStatement(db, link.tenantId, link.id, ['waiting'], { status: 'confirm', chatId: String(chat.id), chatTitle: chatTitle(chat), memberCount }, now),
    requireOneChange(db),
  ])
  if (!used) return
  await reply(api, chat.id, 'Almost done: confirm this group in the NUK Cafe admin.')
}

// --- Chats ---

async function connectedDestination(db: Db, tenantId: string, id: string) {
  const row = await repo.findDestination(db, tenantId, id)
  if (!row || row.status === 'disconnected') throw destinationNotFound()
  if (row.status === 'blocked') throw destinationBlocked(row.title)
  return row
}

export interface OutgoingMessage {
  /** For the delivery history: "Summary · Tue 30 Sep 2026". */
  subject: string
  /** Telegram's HTML (text escaped with `escapeHtml`). */
  html: string
  /** A file sent after the message, e.g. the report's CSV. */
  document?: { filename: string, content: string }
}

/**
 * Sends to a connected chat. A chat Telegram says is gone is marked blocked (409); a rate limit
 * is 503 with Telegram's wait; anything else 502. The cause is logged, never shown.
 */
async function deliver(db: Db, api: Api, row: repo.DestinationRow, message: OutgoingMessage, now: Date) {
  try {
    await sendStored(api, row.chatId, { html: message.html, document: message.document })
  }
  catch (error) {
    if (isBlockedError(error)) await repo.markBlocked(db, row.chatId, now)
    log('warn', 'Telegram: a message was not delivered', { destinationId: row.id, error })
    throw sendFailure(error, row.title)
  }
}

/** Send test: a short message, so the admin sees the chat works. */
export async function sendTestMessage(db: Db, api: Api, actor: Actor, id: string, now = new Date()): Promise<TelegramDestination> {
  const row = await connectedDestination(db, actor.tenantId, id)
  await deliver(db, api, row, { subject: 'Test', html: `✅ <b>Test from NUK Cafe</b>\nMessages for ${escapeHtml(row.title)} arrive here.` }, now)
  await db.batch([
    repo.sentStatement(db, actor.tenantId, id, now),
    auditStatement(db, actor, { action: 'notifications.telegram.test', targetType: 'telegram_destination', targetId: id }),
  ])
  return destinationOf((await repo.findDestination(db, actor.tenantId, id))!)
}

/**
 * Disconnect: nothing more goes there; the bot leaves a group unless another cafe uses it or is
 * about to (D138). The row stays for the history.
 */
export async function disconnectDestination(db: Db, api: Api, actor: Actor, id: string, version: number, now = new Date()): Promise<void> {
  const row = await repo.findDestination(db, actor.tenantId, id)
  if (!row || row.status === 'disconnected') throw destinationNotFound()
  await runBatch(db, [
    repo.disconnectStatement(db, actor.tenantId, id, version, now),
    requireOneChange(db),
    auditStatement(db, actor, { action: repo.CHAT_DISCONNECT_ACTION, targetType: 'telegram_destination', targetId: id, metadata: { kind: row.kind } }),
  ], () => versionConflict('This Telegram chat'))
  if (row.kind === 'group' && row.status === 'connected') await leaveUnlessUsed(db, api, row.chatId, now)
}
