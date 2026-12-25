import { Api } from 'grammy'
import { and, eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { apiContract } from '#shared/contracts/api'
import { auditEvents, member, user } from '#server/db/tables'
import { banAccount, disableStaff, getPlatformAccount, unbanAccount, updateStaffAccess } from '#server/features/identity'
import type { Actor, SessionUser } from '#server/features/identity'
import { deliverDue, disconnectDestination, disconnectUnentitledChats, listDestinations, queueServerErrorAlert, sendTestMessage, setNotificationRule, telegramOverview } from '#server/features/notifications'
import { notificationDeliveries, telegramDestinations } from '#server/features/notifications/notifications.schema'
import { addOwner, getTenant, removeOwner, transferOwner } from '#server/features/tenants'
import { allowSupport, getCafeSupport, openSupportVisit, supportActor, tenantSupport } from '#server/features/support'
import { expectOutput } from '#server/tests/support/contract'
import { addBranchStaff, createAdmin, createTestDb, createUser, ensureTenant, insertBranch, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import type { Db } from '#server/utils/batch'

// What ends with an ownership (D319), whichever way it goes: against SQLite built from the
// migrations and a fake Telegram, with the leaving owner owning two cafes.

const SETTINGS = { botToken: '123:test', botUsername: 'NukCafeBot', webhookSecret: 's'.repeat(40) }
const OTHER = 'tenant-2'
const SUPER = { userId: 'superadmin-1', requestId: 'req-1' }
const REASON = 'Left the business'
const ERROR = { method: 'GET', path: '/api/c/nuk/admin/me', message: 'Boom', requestId: 'req-2' }

let db: Db
let sentTo: string[]
let api: Api
/** Stays an owner of the first cafe. */
let stays: Actor
/** Owns both cafes, with a private chat in each. */
let leaves: Actor

async function connect(id: string, tenantId: string, kind: 'private' | 'group', connectedBy: string) {
  await db.insert(telegramDestinations).values({ id, tenantId, chatId: id, kind, title: `Chat ${id}`, connectedBy })
  await setNotificationRule(db, { userId: connectedBy, tenantId, role: 'owner' }, { kind: 'server_error', destinationId: id, enabled: true, attachCsv: false })
}
const statuses = async () => Object.fromEntries((await db.select().from(telegramDestinations)).map(row => [row.id, row.status]))
const queue = async () => [...await queueServerErrorAlert(db, TEST_TENANT, ERROR as never), ...await queueServerErrorAlert(db, OTHER, ERROR as never)]
const auditsOf = (action: string) => db.select({ tenantId: auditEvents.tenantId, actorId: auditEvents.actorId, targetId: auditEvents.targetId, metadata: auditEvents.metadata }).from(auditEvents).where(eq(auditEvents.action, action))
const cafeVersion = async () => (await getTenant(db, TEST_TENANT)).version
const accountVersion = async () => (await getPlatformAccount(db, leaves.userId)).version

const ways: Record<string, () => Promise<unknown>> = {
  'removed in the console': async () => removeOwner(db, SUPER, TEST_TENANT, leaves.userId, { version: await cafeVersion(), reason: REASON }),
  'transferred in the console': async () => transferOwner(db, SUPER, TEST_TENANT, leaves.userId, { version: await cafeVersion(), reason: REASON, owner: { kind: 'existing', userId: (await createUser(db, 'next@example.com')).id } }, crypto.randomUUID()),
  'disabled from Staff': async () => disableStaff(db, stays, leaves.userId, { version: await accountVersion() }),
  'made branch staff in Staff': async () => updateStaffAccess(db, stays, leaves.userId, { version: await accountVersion(), admin: false, memberships: [{ branchId: 'branch-1', role: 'manager' }] }),
}

beforeEach(async () => {
  db = await createTestDb()
  sentTo = []
  api = new Api(SETTINGS.botToken, {
    fetch: (async (_url: string | URL, init?: { body?: unknown }) => {
      const payload = JSON.parse(String(init?.body)) as { chat_id: string }
      sentTo.push(payload.chat_id)
      return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } })
    }) as unknown as typeof fetch,
  })
  await ensureTenant(db, TEST_TENANT, 'nuk')
  await ensureTenant(db, OTHER, 'brown-bean')
  await insertBranch(db, { id: 'branch-1', name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
  await db.insert(user).values({ id: SUPER.userId, email: 'super@example.com', name: 'Super', role: 'superadmin' })
  stays = { userId: (await createAdmin(db, 'stays@example.com')).userId, tenantId: TEST_TENANT, role: 'owner' }
  leaves = { userId: (await createAdmin(db, 'leaves@example.com')).userId, tenantId: TEST_TENANT, role: 'owner' }
  await db.insert(member).values({ id: crypto.randomUUID(), organizationId: OTHER, userId: leaves.userId, role: 'owner', createdAt: new Date() })
  await connect('stays', TEST_TENANT, 'private', stays.userId)
  await connect('leaves', TEST_TENANT, 'private', leaves.userId)
  await connect('group', TEST_TENANT, 'group', leaves.userId)
  await connect('leaves-other', OTHER, 'private', leaves.userId)
})

describe('private Telegram chats', () => {
  it.each(Object.keys(ways))('stop in that cafe only when their owner is %s, with what was queued', async (way) => {
    await queue()
    await ways[way]!()

    expect(await statuses()).toEqual({ 'stays': 'connected', 'leaves': 'disconnected', 'group': 'connected', 'leaves-other': 'connected' })
    await deliverDue(db, api)
    expect(sentTo.toSorted()).toEqual(['group', 'leaves-other', 'stays'])
    const [dropped] = await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.destinationId, 'leaves'))
    expect(dropped).toMatchObject({ status: 'failed', attempts: 0, lastError: 'This chat was disconnected before the message went out.' })
    const actorId = way.endsWith('console') ? SUPER.userId : stays.userId
    expect(await auditsOf('notifications.telegram.disconnect')).toEqual([{ tenantId: TEST_TENANT, actorId, targetId: 'leaves', metadata: { kind: 'private', reason: 'not-owner' } }])
  })

  it('stop in every cafe for a ban, and an unban brings none back', async () => {
    await queue()
    await banAccount(db, SUPER, leaves.userId, { version: await accountVersion(), reason: REASON, until: null })
    expect(await statuses()).toEqual({ 'stays': 'connected', 'leaves': 'disconnected', 'group': 'connected', 'leaves-other': 'disconnected' })
    expect((await auditsOf('notifications.telegram.disconnect')).map(row => [row.tenantId, row.metadata?.reason]).toSorted()).toEqual([[TEST_TENANT, 'cannot-sign-in'], [OTHER, 'cannot-sign-in']])

    await unbanAccount(db, SUPER, leaves.userId, { version: await accountVersion() })
    await queue()
    await deliverDue(db, api)
    expect(sentTo.toSorted()).toEqual(['group', 'stays'])
  })

  it('stay disconnected when the person becomes an owner again', async () => {
    await ways['removed in the console']!()
    await addOwner(db, SUPER, TEST_TENANT, { version: await cafeVersion(), reason: REASON, owner: { kind: 'existing', userId: leaves.userId } }, crypto.randomUUID())
    expect((await statuses()).leaves).toBe('disconnected')
  })

  it('are not disconnected when the change is refused', async () => {
    const version = await accountVersion()
    await db.update(member).set({ role: 'member' }).where(and(eq(member.organizationId, TEST_TENANT), eq(member.userId, stays.userId)))
    await expectApiError(() => disableStaff(db, stays, leaves.userId, { version }), 409, 'LAST_ADMIN')
    expect((await statuses()).leaves).toBe('connected')
    expect(await auditsOf('notifications.telegram.disconnect')).toEqual([])
  })

  it('tell the remaining owner what stopped and why, never one an owner disconnected', async () => {
    await disconnectDestination(db, api, stays, 'stays', 1)
    await ways['removed in the console']!()
    const overview = await telegramOverview(db, TEST_TENANT, SETTINGS)
    expectOutput(apiContract.admin.telegram.overview, overview)
    expect(overview.destinations.map(chat => chat.id)).toEqual(['group'])
    expect(overview.lostChats).toEqual([{ id: 'leaves', title: 'Chat leaves', connectedBy: 'Admin', reason: 'not-owner', disconnectedAt: expect.any(String) }])
    expect((await telegramOverview(db, OTHER, SETTINGS)).lostChats).toEqual([])
    // An old one isn't news any more.
    expect((await telegramOverview(db, TEST_TENANT, SETTINGS, new Date(Date.now() + 31 * 86_400_000))).lostChats).toEqual([])
  })

  it('get nothing on an ownership lost outside these actions, and the scheduled run disconnects them', async () => {
    const queued = await queue()
    await db.delete(member).where(and(eq(member.organizationId, TEST_TENANT), eq(member.userId, leaves.userId)))
    await addBranchStaff(db, 'branch-1', leaves.userId, 'manager')
    expect((await statuses()).leaves).toBe('connected')

    await deliverDue(db, api, undefined, { ids: queued })
    expect(sentTo.toSorted()).toEqual(['group', 'leaves-other', 'stays'])
    expect((await listDestinations(db, TEST_TENANT)).map(chat => chat.id).toSorted()).toEqual(['group', 'stays'])
    await expectApiError(() => sendTestMessage(db, api, stays, 'leaves'), 404, 'NOT_FOUND')

    await disconnectUnentitledChats(db)
    expect(await statuses()).toEqual({ 'stays': 'connected', 'leaves': 'disconnected', 'group': 'connected', 'leaves-other': 'connected' })
    expect(await auditsOf('notifications.telegram.disconnect')).toEqual([{ tenantId: TEST_TENANT, actorId: null, targetId: 'leaves', metadata: { kind: 'private', reason: 'not-owner' } }])
  })
})

describe('platform support the owner allowed', () => {
  const visitor = { userId: SUPER.userId, sessionId: 'support-session' }
  const ops = { id: SUPER.userId, email: 'super@example.com', name: 'Super', role: 'superadmin', twoFactorEnabled: true } as SessionUser
  const reads = (tenantId: string) => supportActor(db, { user: ops, sessionId: visitor.sessionId, tenantId, method: 'GET', path: '/api/c/x/admin/me' }, { menu: ['read'] })
  /** Support allowed in both cafes, with an open visit in each. */
  async function allowInBoth(ours: Actor) {
    await allowSupport(db, ours)
    await allowSupport(db, { ...leaves, tenantId: OTHER })
    await openSupportVisit(db, visitor, TEST_TENANT, async () => true)
    await openSupportVisit(db, visitor, OTHER, async () => true)
  }

  it.each(Object.keys(ways))('ends in that cafe only, with its open visit, when they are %s', async (way) => {
    await allowInBoth(leaves)
    await ways[way]!()

    expect(await tenantSupport(db, TEST_TENANT)).toBeNull()
    expect(await reads(TEST_TENANT)).toBeUndefined()
    expect(await tenantSupport(db, OTHER)).not.toBeNull()
    expect(await reads(OTHER)).toMatchObject({ role: 'support' })
    const actorId = way.endsWith('console') ? SUPER.userId : stays.userId
    const { history: [grant] } = await getCafeSupport(db, TEST_TENANT)
    expect(grant).toMatchObject({ active: false, endedBy: { id: actorId }, visits: [{ active: false, closedAt: expect.any(String) }] })
    expect(await auditsOf('support.end')).toEqual([{ tenantId: TEST_TENANT, actorId, targetId: grant!.id, metadata: { userId: leaves.userId, reason: 'owner-lost' } }])
  })

  it('ends in every cafe for a ban, and an unban brings none back', async () => {
    await allowInBoth(leaves)
    await banAccount(db, SUPER, leaves.userId, { version: await accountVersion(), reason: REASON, until: null })
    for (const tenantId of [TEST_TENANT, OTHER]) expect(await reads(tenantId)).toBeUndefined()
    await unbanAccount(db, SUPER, leaves.userId, { version: await accountVersion() })
    for (const tenantId of [TEST_TENANT, OTHER]) {
      expect(await tenantSupport(db, tenantId)).toBeNull()
      expect(await reads(tenantId)).toBeUndefined()
    }
  })

  it('stays when another owner allowed it', async () => {
    await allowInBoth(stays)
    await ways['removed in the console']!()
    expect(await reads(TEST_TENANT)).toMatchObject({ role: 'support' })
    expect(await auditsOf('support.end')).toEqual([])
  })
})
