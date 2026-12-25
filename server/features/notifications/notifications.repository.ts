import { and, asc, desc, eq, exists, gte, inArray, lt, ne, not, or, sql } from 'drizzle-orm'
import type { SQL } from 'drizzle-orm'
import type { DestinationKind, DestinationStatus, NotificationKind } from '#shared/contracts/notifications'
import type { Db, Statement } from '#server/utils/batch'
import { updateAtVersion } from '#server/utils/batch'
import { byId, firstRow, hasAny, inTenant } from '#server/utils/query'
import { ownerCanSignIn } from '#server/features/identity'
import { auditRowsStatement } from '#server/features/platform'
import { member, user } from '#server/db/tables'
import { notificationDeliveries, notificationRules, telegramDestinations } from './notifications.schema'

// --- Row types ---

export type DestinationRow = typeof telegramDestinations.$inferSelect & { connectedByName: string | null }

export interface ConnectedChat {
  tenantId: string
  chatId: string
  kind: DestinationKind
  title: string
  connectedBy: string
  at: Date
}

/** A private chat disconnected with its person's ownership. */
export interface LostChatRow { id: string, title: string, connectedByName: string | null, disconnectedAt: Date }

export interface RuleRow { kind: NotificationKind, destinationId: string, attachCsv: boolean }

// --- Columns and conditions ---

/**
 * Whether the chat may still get the cafe's messages (D319): a group always; a private chat only
 * while the person who connected it is an owner of that cafe who can sign in.
 */
const mayReceive = (db: Db): SQL => or(
  eq(telegramDestinations.kind, 'group'),
  exists(db.select({ id: member.id }).from(member).where(and(
    eq(member.organizationId, telegramDestinations.tenantId),
    eq(member.userId, telegramDestinations.connectedBy),
    ownerCanSignIn(db),
  ))),
)!

/**
 * The chat's status as every read sees it: a private chat whose person lost the ownership counts as
 * disconnected, even before its row says so. Nothing is ever sent on the stored status alone.
 */
export const chatStatus = (db: Db): SQL<DestinationStatus> =>
  sql<DestinationStatus>`case when ${mayReceive(db)} then ${telegramDestinations.status} else 'disconnected' end`

const destinationColumns = (db: Db) => ({
  id: telegramDestinations.id,
  tenantId: telegramDestinations.tenantId,
  chatId: telegramDestinations.chatId,
  kind: telegramDestinations.kind,
  title: telegramDestinations.title,
  status: chatStatus(db),
  connectedBy: telegramDestinations.connectedBy,
  connectedAt: telegramDestinations.connectedAt,
  lastSentAt: telegramDestinations.lastSentAt,
  blockedAt: telegramDestinations.blockedAt,
  version: telegramDestinations.version,
  createdAt: telegramDestinations.createdAt,
  updatedAt: telegramDestinations.updatedAt,
  connectedByName: user.name,
})

const listed = (db: Db) => and(ne(telegramDestinations.status, 'disconnected'), mayReceive(db))

/** The tenant's connected and blocked chats, oldest first (disconnected ones are history only). */
function destinationRows(db: Db, tenantId: string) {
  return db.select(destinationColumns(db)).from(telegramDestinations)
    .leftJoin(user, eq(user.id, telegramDestinations.connectedBy))
    .where(inTenant(telegramDestinations, tenantId, listed(db)))
    .orderBy(asc(telegramDestinations.connectedAt), asc(telegramDestinations.id))
}

function ruleRows(db: Db, tenantId: string) {
  return db.select({ kind: notificationRules.kind, destinationId: notificationRules.destinationId, attachCsv: notificationRules.attachCsv })
    .from(notificationRules)
    .innerJoin(telegramDestinations, and(
      eq(telegramDestinations.tenantId, notificationRules.tenantId),
      eq(telegramDestinations.id, notificationRules.destinationId),
    ))
    .where(inTenant(notificationRules, tenantId, listed(db)))
    .orderBy(asc(notificationRules.kind), asc(notificationRules.destinationId))
}

// --- Reads ---

export async function findDestination(db: Db, tenantId: string, id: string): Promise<DestinationRow | undefined> {
  return firstRow(db.select(destinationColumns(db)).from(telegramDestinations)
    .leftJoin(user, eq(user.id, telegramDestinations.connectedBy))
    .where(byId(telegramDestinations, tenantId, id)))
}

/** The tenant's row for a chat (one chat can follow two cafes, D138). */
export function findDestinationByChat(db: Db, tenantId: string, chatId: string): Promise<DestinationRow | undefined> {
  return firstRow(db.select(destinationColumns(db)).from(telegramDestinations)
    .leftJoin(user, eq(user.id, telegramDestinations.connectedBy))
    .where(inTenant(telegramDestinations, tenantId, eq(telegramDestinations.chatId, chatId))))
}

/**
 * Across cafes: whether any tenant still has this chat connected (D138): the bot stays in a group while one cafe
 * uses it, even after another disconnects it.
 */
export async function hasConnectedChatAcrossCafes(db: Db, chatId: string): Promise<boolean> {
  return hasAny(db, telegramDestinations, and(eq(telegramDestinations.chatId, chatId), eq(telegramDestinations.status, 'connected')))
}

/** The tenant's connected chats a kind of notification goes to. */
export function targetsOf(db: Db, tenantId: string, kind: NotificationKind): Promise<{ destinationId: string, attachCsv: boolean }[]> {
  return db.select({ destinationId: notificationRules.destinationId, attachCsv: notificationRules.attachCsv })
    .from(notificationRules)
    .innerJoin(telegramDestinations, and(
      eq(telegramDestinations.tenantId, notificationRules.tenantId),
      eq(telegramDestinations.id, notificationRules.destinationId),
    ))
    .where(inTenant(
      notificationRules,
      tenantId,
      eq(notificationRules.kind, kind),
      eq(telegramDestinations.status, 'connected'),
      mayReceive(db),
    ))
    .orderBy(asc(notificationRules.destinationId))
}

export function listRules(db: Db, tenantId: string): Promise<RuleRow[]> {
  return ruleRows(db, tenantId)
}

/** Telegram overview, one snapshot. Uses telegram_destinations_status_idx. */
export async function overviewRows(db: Db, tenantId: string): Promise<{ destinations: DestinationRow[], rules: RuleRow[] }> {
  const [destinations, rules] = await db.batch([
    destinationRows(db, tenantId),
    ruleRows(db, tenantId),
  ])
  return { destinations, rules }
}

/** The cafe's visible destinations. Uses telegram_destinations_status_idx. */
export function listDestinations(db: Db, tenantId: string): Promise<DestinationRow[]> {
  return destinationRows(db, tenantId)
}

/** The cafe's private chats disconnected since `since`, newest first; `updated_at` is when. Uses telegram_destinations_status_idx. */
export function disconnectedPrivateChats(db: Db, tenantId: string, since: Date): Promise<LostChatRow[]> {
  return db.select({ id: telegramDestinations.id, title: telegramDestinations.title, connectedByName: user.name, disconnectedAt: telegramDestinations.updatedAt })
    .from(telegramDestinations)
    .leftJoin(user, eq(user.id, telegramDestinations.connectedBy))
    .where(inTenant(telegramDestinations, tenantId, eq(telegramDestinations.status, 'disconnected'), eq(telegramDestinations.kind, 'private'), gte(telegramDestinations.updatedAt, since)))
    .orderBy(desc(telegramDestinations.updatedAt), asc(telegramDestinations.id))
}

/** Across cafes: whether a private chat is still marked connected though its person may not get it. */
export function hasUnentitledChats(db: Db): Promise<boolean> {
  return hasAny(db, telegramDestinations, and(ne(telegramDestinations.status, 'disconnected'), not(mayReceive(db))))
}

// --- Write statements ---

/**
 * Connects a chat: a new row, or the chat's existing one (reconnected after a disconnect or a
 * block) brought back with its new title and who connected it. One statement, keyed by the tenant
 * and the chat.
 */
export function upsertDestinationStatement(db: Db, id: string, chat: ConnectedChat): Statement {
  return db.insert(telegramDestinations).values({
    id,
    tenantId: chat.tenantId,
    chatId: chat.chatId,
    kind: chat.kind,
    title: chat.title,
    status: 'connected',
    connectedBy: chat.connectedBy,
    connectedAt: chat.at,
    createdAt: chat.at,
    updatedAt: chat.at,
  }).onConflictDoUpdate({
    target: [telegramDestinations.tenantId, telegramDestinations.chatId],
    set: {
      kind: chat.kind,
      title: chat.title,
      status: 'connected',
      connectedBy: chat.connectedBy,
      connectedAt: chat.at,
      blockedAt: null,
      version: sql`${telegramDestinations.version} + 1`,
      updatedAt: chat.at,
    },
  })
}

/** Disconnects a chat the admin saw at `version` (a guard follows). */
export function disconnectStatement(db: Db, tenantId: string, id: string, version: number, at: Date): Statement {
  return updateAtVersion(db, telegramDestinations, { tenantId, id, version }, { status: 'disconnected', updatedAt: at }, ne(telegramDestinations.status, 'disconnected'))
}

/** What the audit entry of a disconnected chat says when nobody pressed Disconnect. */
export const CHAT_DISCONNECT_ACTION = 'notifications.telegram.disconnect'

/**
 * Across cafes: disconnects the private chats whose person may not get them any more, for the batch
 * that takes the ownership away or bans the account: **after** the statements that do, so the chats
 * are judged by what the batch leaves. Messages still queued for them are dropped; reports have no
 * queue (each part checks the chat itself). `userId`: only that person's; `tenantId`: only that cafe's.
 */
export function disconnectUnentitledChatsStatements(db: Db, by: { userId: string | null, requestId?: string }, scope: { userId?: string, tenantId?: string }, now: Date): Statement[] {
  const lost = and(
    ne(telegramDestinations.status, 'disconnected'),
    scope.userId ? eq(telegramDestinations.connectedBy, scope.userId) : undefined,
    scope.tenantId ? eq(telegramDestinations.tenantId, scope.tenantId) : undefined,
    not(mayReceive(db)),
  )!
  const stillOwner = exists(db.select({ id: member.id }).from(member).where(and(
    eq(member.organizationId, telegramDestinations.tenantId),
    eq(member.userId, telegramDestinations.connectedBy),
    eq(member.role, 'owner'),
  )))
  const chats = db.select({ id: telegramDestinations.id }).from(telegramDestinations).where(lost)
  return [
    auditRowsStatement(db, by, { action: CHAT_DISCONNECT_ACTION, targetType: 'telegram_destination' }, {
      table: telegramDestinations,
      tenantId: telegramDestinations.tenantId,
      targetId: telegramDestinations.id,
      where: lost,
      metadata: sql`json_object('kind', 'private', 'reason', case when ${stillOwner} then 'cannot-sign-in' else 'not-owner' end)`,
      at: now,
    }),
    db.update(notificationDeliveries)
      .set({ status: 'failed', claimToken: null, lastError: 'This chat was disconnected before the message went out.' })
      .where(and(eq(notificationDeliveries.status, 'pending'), ne(notificationDeliveries.kind, 'report'), inArray(notificationDeliveries.destinationId, chats))),
    db.update(telegramDestinations)
      .set({ status: 'disconnected', version: sql`${telegramDestinations.version} + 1`, updatedAt: now })
      .where(lost),
  ]
}

/** Across cafes: a group became a supergroup: Telegram gave it a new id, and the old one stops working (for every tenant). */
export function moveChatStatement(db: Db, fromChatId: string, toChatId: string, at: Date): Statement {
  return db.update(telegramDestinations)
    .set({ chatId: toChatId, version: sql`${telegramDestinations.version} + 1`, updatedAt: at })
    .where(eq(telegramDestinations.chatId, fromChatId))
}

export function sentStatement(db: Db, tenantId: string, id: string, at: Date): Statement {
  return db.update(telegramDestinations).set({ lastSentAt: at }).where(byId(telegramDestinations, tenantId, id))
}

export function upsertRuleStatement(db: Db, rule: { tenantId: string, kind: NotificationKind, destinationId: string, attachCsv: boolean, createdBy: string }): Statement {
  return db.insert(notificationRules).values(rule)
    .onConflictDoUpdate({ target: [notificationRules.kind, notificationRules.destinationId], set: { attachCsv: rule.attachCsv }, setWhere: inTenant(notificationRules, rule.tenantId) })
}

export function deleteRuleStatement(db: Db, tenantId: string, kind: NotificationKind, destinationId: string): Statement {
  return db.delete(notificationRules).where(inTenant(
    notificationRules,
    tenantId,
    eq(notificationRules.kind, kind),
    eq(notificationRules.destinationId, destinationId),
  ))
}

// --- Background-task writes ---

/**
 * Across cafes: marks the matching chat blocked. A membership event applies only to connections
 * established before its first possible instant (Telegram reports whole seconds).
 */
export async function markBlocked(db: Db, chatId: string, at: Date, changedAt?: Date): Promise<boolean> {
  const changed = await db.update(telegramDestinations)
    .set({ status: 'blocked', blockedAt: changedAt ?? at, version: sql`${telegramDestinations.version} + 1`, updatedAt: at })
    .where(and(
      eq(telegramDestinations.chatId, chatId),
      eq(telegramDestinations.status, 'connected'),
      changedAt ? lt(telegramDestinations.connectedAt, changedAt) : undefined,
    ))
    .returning({ id: telegramDestinations.id })
  return changed.length > 0
}
