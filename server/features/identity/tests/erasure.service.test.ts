import { readFileSync } from 'node:fs'
import { eq, sql } from 'drizzle-orm'
import type { Api } from 'grammy'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DeleteAccountInput } from '#shared/contracts/account'
import { account, branchStaff, member, organization, session, twoFactor, user, verification, workspaceVisits } from '#server/db/tables'
import { customerProfiles } from '#server/features/customers/customers.schema'
import { ensureProfile } from '#server/features/customers/customers.service'
import { deleteAccount } from '#server/features/identity/erasure.service'
import type { DeleteAccountOptions } from '#server/features/identity/erasure.service'
import { MAIL_KINDS } from '#server/features/identity/identity.mail'
import type { SessionUser } from '#server/features/identity/identity.types'
import { walkInAccount } from '#server/features/identity/walk-in'
import { deliverDue, endOrderReadyAlertsStatement, eraseOrderAlertNamesStatements, queueOrderAlert, setNotificationRule } from '#server/features/notifications'
import * as deliveryRepo from '#server/features/notifications/notifications.deliveries.repository'
import { notificationDeliveries, orderReadyAlerts, telegramDestinations } from '#server/features/notifications/notifications.schema'
import { addGuestOrders } from '#server/features/orders/guest-orders.service'
import { placersOf } from '#server/features/orders/orders.repository'
import { orderEvents, orders } from '#server/features/orders/orders.schema'
import { cafesWithOrderInProgress, requireNoOrderInProgress } from '#server/features/orders/orders.service'
import { GUEST_LINK_ACTION } from '#server/features/platform'
import { auditEvents, outboxMessages } from '#server/features/platform/platform.schema'
import { cafeRequests } from '#server/features/tenants/tenants.schema'
import { CAFE_REQUEST_MAIL_KINDS } from '#server/features/tenants/cafe-requests.mail'
import { eraseApplicantStatements } from '#server/features/tenants/cafe-requests.service'
import { createTestAuth, sessionHeaders, signIn } from '#server/tests/support/auth'
import type { TestAuth } from '#server/tests/support/auth'
import { createAdmin, createTestDb, ensureTenant, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import { interleaved } from '#server/tests/support/interleave'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'

// An account deletes itself (D229, D237): emptied, never removed, so the cafes keep its orders
// without its name. Against Better Auth's real sign-up, password check and sessions.

const OTHER = 'tenant-2'
const PASSWORD = 'long-enough-password-1'
const NOW = new Date('2026-11-02T03:00:00Z')

let db: Db
let auth: TestAuth
let pickup = 0

beforeEach(async () => {
  db = await createTestDb()
  await setPlan(db, 'business')
  await ensureTenant(db)
  await ensureTenant(db, OTHER)
  auth = createTestAuth(db)
  await insertBranch(db, { id: 'ours', name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
  await insertBranch(db, { id: 'theirs', name: 'Brown Bean', timezone: 'Asia/Phnom_Penh', tenantId: OTHER })
})

/** A customer who signed up with `email`, signed in; `verified` marks the address confirmed. */
async function customer(email: string, verified = true) {
  await auth.api.signUpEmail({ body: { email, password: PASSWORD, name: 'Sophal' } })
  if (verified) await db.update(user).set({ emailVerified: true }).where(eq(user.email, email))
  const headers = await signIn(auth, email, PASSWORD)
  const sessionUser = (await auth.api.getSession({ headers }))!.user as SessionUser
  return { id: sessionUser.id, headers, sessionUser }
}

type Customer = Awaited<ReturnType<typeof customer>>

async function order(customerId: string, status: 'completed' | 'preparing' | 'awaiting_payment' | 'ready' | 'cancelled' = 'completed', tenantId = TEST_TENANT) {
  const id = newId()
  await db.insert(orders).values({ id, tenantId, branchId: tenantId === TEST_TENANT ? 'ours' : 'theirs', customerId, businessDate: '2026-11-01', pickupNumber: ++pickup, orderType: 'pickup', subtotalMinor: 350, totalMinor: 350, placedAt: NOW, paymentDueAt: NOW, status })
  return id
}

function options(person: Customer, over: Partial<DeleteAccountOptions> = {}): DeleteAccountOptions {
  return {
    verifyPassword: password => auth.api.verifyPassword({ headers: person.headers, body: { password } }).then(() => true, () => false),
    cafesWithOrderInProgress: () => cafesWithOrderInProgress(db, person.id),
    noOrderInProgress: requireNoOrderInProgress(db, person.id),
    cafeRequestErasure: eraseApplicantStatements(db, person.id, NOW),
    orderAlertErasure: [...eraseOrderAlertNamesStatements(db, person.id), endOrderReadyAlertsStatement(db, person.id)],
    stampErasure: [],
    orderPlacers: placersOf(db, person.id),
    requestId: 'req-1',
    now: NOW,
    ...over,
  }
}

const remove = (person: Customer, input: DeleteAccountInput = { password: PASSWORD }, over: Partial<DeleteAccountOptions> = {}) =>
  deleteAccount(db, person.sessionUser, input, options(person, over))

const userRow = async (id: string) => (await db.select().from(user).where(eq(user.id, id)))[0]!
const countOf = async (table: typeof session | typeof account | typeof twoFactor, id: string) =>
  (await db.select().from(table).where(eq(table.userId, id))).length
const mails = () => db.select({ kind: outboxMessages.kind, payload: outboxMessages.payload }).from(outboxMessages).where(eq(outboxMessages.kind, MAIL_KINDS.accountDeleted))

const addDestination = async (tenantId: string) => {
  const id = newId()
  await db.insert(telegramDestinations).values({ id, tenantId, kind: 'group', chatId: '-12345', title: 'Staff chat' })
  return id
}

const delivery = async (id: string) => (await db.select().from(notificationDeliveries).where(eq(notificationDeliveries.id, id)))[0]!

async function enableOrderAlerts() {
  const destinationId = await addDestination(TEST_TENANT)
  const { userId } = await createAdmin(db)
  await setNotificationRule(db, { userId, tenantId: TEST_TENANT, role: 'owner' }, { kind: 'new_order', destinationId, enabled: true, attachCsv: false })
}

/** Nothing about the person changed: name, email, sessions, password. */
async function untouched(person: Customer, email: string) {
  expect(await userRow(person.id)).toMatchObject({ name: 'Sophal', email, anonymizedAt: null })
  expect(await countOf(session, person.id)).toBeGreaterThan(0)
  expect(await countOf(account, person.id)).toBe(1)
  expect(await mails()).toEqual([])
}

describe('deleting an account', () => {
  it.each(['account deletion', 'migration'])('erases generated names from saved and queued alerts through %s', async (path) => {
    const person = await customer('sophal@example.com')
    const other = await customer('other@example.com')
    const [ours, theirs, otherOrder] = [await order(person.id), await order(person.id, 'completed', OTHER), await order(other.id, 'completed', OTHER)]
    await db.update(orders).set({ orderType: 'dine_in', tableId: newId(), tableLabel: 'Table <5> · Patio' }).where(eq(orders.id, theirs))
    const [here, there] = [await addDestination(TEST_TENANT), await addDestination(OTHER)]
    const button = { text: 'Open order', url: 'https://cafe.example/order' }
    const newOrderHtml = '🧾 <b>New order #001 · Riverside</b>\nPickup · Old&amp;Name\n\n1 × Coffee\n   ↳ <i>Old&amp;Name is my pickup note</i>\n\nTotal <b>$3.50</b>'
    const paidHtml = '✅ <b>Paid #002 · Brown Bean</b>\nDine-in · Table &lt;5&gt; · Patio · Old&amp;Name · Cash USD $3.50\nPreparation can start.'
    const fixtures = [
      { id: 'sent-order', tenantId: TEST_TENANT, destinationId: here, kind: 'new_order', status: 'sent', dedupeKey: `new_order:${ours}`, subject: 'New order #001', message: { html: newOrderHtml, button }, sentAt: NOW },
      { id: 'queued-payment', tenantId: OTHER, destinationId: there, kind: 'payment', status: 'pending', dedupeKey: `payment:${theirs}`, subject: 'Paid #002', message: { html: paidHtml, button }, nextAttemptAt: NOW },
      { id: 'other-buyer', tenantId: OTHER, destinationId: there, kind: 'new_order', status: 'failed', dedupeKey: `new_order:${otherOrder}`, subject: 'New order #003', message: { html: newOrderHtml } },
      { id: 'other-cafe-key', tenantId: OTHER, destinationId: there, kind: 'new_order', status: 'pending', dedupeKey: `new_order:${ours}`, subject: 'New order #001', message: { html: newOrderHtml } },
    ] as const
    await db.insert(notificationDeliveries).values([...fixtures])
    const before = await delivery('other-buyer')
    const otherCafeBefore = await delivery('other-cafe-key')

    if (path === 'account deletion') {
      await remove(person)
    }
    else {
      // Simulate an account erased by the previous app version, then apply the release backfill.
      await db.update(user).set({ anonymizedAt: NOW, name: 'Deleted account' }).where(eq(user.id, person.id))
      const migration = readFileSync(new URL('../../../db/migrations/sqlite/0071_erase_telegram_alert_names.sql', import.meta.url), 'utf8')
      await db.run(sql.raw(migration))
      const once = await delivery('queued-payment')
      await db.run(sql.raw(migration))
      expect(await delivery('queued-payment')).toEqual(once)
    }

    expect(await delivery('sent-order')).toMatchObject({ status: 'sent', sentAt: NOW, message: { button, html: newOrderHtml.replace('Pickup · Old&amp;Name', 'Pickup · Deleted account') } })
    expect(await delivery('queued-payment')).toMatchObject({ status: 'pending', nextAttemptAt: NOW, message: { button, html: paidHtml.replace('Patio · Old&amp;Name', 'Patio · Deleted account') } })
    expect(await delivery('other-buyer')).toEqual(before)
    expect(await delivery('other-cafe-key')).toEqual(otherCafeBefore)
  })

  it('leaves the alerts of an order without a name as they are: there is none to erase (D345)', async () => {
    const person = await customer('sophal@example.com')
    await db.update(user).set({ name: 'Customer' }).where(eq(user.id, person.id))
    const orderId = await order(person.id)
    await db.update(orders).set({ note: 'Less · ice' }).where(eq(orders.id, orderId))
    await enableOrderAlerts()
    const [id] = await queueOrderAlert(db, TEST_TENANT, 'new_order', orderId, undefined, NOW)
    const before = await delivery(id!)
    expect(before.message.html).toContain('</b>\nPickup\n📝 <i>Less · ice</i>\n')
    await remove(person)
    expect(await delivery(id!)).toEqual(before)
    // A note stays with its order, like a line's.
    expect((await db.select({ note: orders.note }).from(orders).where(eq(orders.id, orderId)))[0]).toEqual({ note: 'Less · ice' })
  })

  it('queues a redacted alert when erasure commits after the original message was rendered', async () => {
    const person = await customer('sophal@example.com')
    const orderId = await order(person.id)
    await enableOrderAlerts()

    const [id] = await queueOrderAlert(interleaved(db, () => remove(person)), TEST_TENANT, 'new_order', orderId, undefined, NOW)

    const { message } = await delivery(id!)
    expect(message.html).toContain('Pickup · Deleted account')
    expect(message.html).not.toContain('Sophal')
  })

  it('sends the redacted message when erasure commits after the delivery was claimed', async () => {
    const person = await customer('sophal@example.com')
    const orderId = await order(person.id)
    await enableOrderAlerts()
    const ids = await queueOrderAlert(db, TEST_TENANT, 'new_order', orderId, undefined, NOW)
    const send = vi.fn<Api['sendMessage']>()
    const api = { sendMessage: send } as unknown as Api
    const claim = deliveryRepo.claimDelivery
    const pause = vi.spyOn(deliveryRepo, 'claimDelivery').mockImplementationOnce(async (...args) => {
      const claimed = await claim(...args)
      await remove(person)
      return claimed
    })

    try {
      expect(await deliverDue(db, api, NOW, { ids })).toEqual({ sent: 1, retried: 0, failed: 0 })
    }
    finally {
      pause.mockRestore()
    }

    expect(send).toHaveBeenCalledOnce()
    expect(send.mock.calls[0]?.[1]).toContain('Pickup · Deleted account')
    expect(send.mock.calls[0]?.[1]).not.toContain('Sophal')
  })

  it('a cashier\'s orders made at the counter stay as they were, with the customer\'s typed name (D340)', async () => {
    const dara = await customer('dara@example.com')
    const walkIn = walkInAccount(db, TEST_TENANT)
    await db.batch([walkIn.statement])
    const id = await order(walkIn.id, 'preparing')
    await db.update(orders).set({ placedBy: dara.id, guestName: 'Srey Mom' }).where(eq(orders.id, id))
    await db.insert(orderEvents).values({ tenantId: TEST_TENANT, orderId: id, toVersion: 1, actorId: dara.id, fromStatus: null, toStatus: 'awaiting_payment', at: NOW })
    // It's the cafe's order, not theirs: still being made, it doesn't hold up the deletion.
    await remove(dara)
    expect(await userRow(dara.id)).toMatchObject({ name: 'Deleted account' })
    expect((await db.select().from(orders).where(eq(orders.id, id)))[0]).toMatchObject({ customerId: walkIn.id, placedBy: dara.id, guestName: 'Srey Mom', status: 'preparing' })
    expect(await userRow(walkIn.id)).toMatchObject({ name: 'Customer', anonymizedAt: null })
  })

  it('empties it in every cafe: who it was replaced, signed out, profiles anonymised, orders kept, one email, an audit entry', async () => {
    const sophal = await customer('sophal@example.com')
    const other = await customer('other@example.com')
    for (const [tenant, who] of [[TEST_TENANT, sophal.id], [OTHER, sophal.id], [TEST_TENANT, other.id]] as const) {
      await ensureProfile(db, tenant, who)
      await db.update(customerProfiles).set({ phone: '012 345 678', marketingOptIn: true }).where(eq(customerProfiles.userId, who))
    }
    const ours = await order(sophal.id)
    const theirs = await order(sophal.id, 'cancelled', OTHER)
    await db.insert(twoFactor).values({ id: newId(), userId: sophal.id, secret: 's', backupCodes: 'b' })
    // When they last worked at each cafe, from a job they've since left (D248).
    await db.insert(workspaceVisits).values([{ tenantId: TEST_TENANT, userId: sophal.id, lastActiveAt: NOW }, { tenantId: OTHER, userId: sophal.id, lastActiveAt: NOW }])
    await auth.api.requestPasswordReset({ body: { email: 'sophal@example.com' } })
    expect((await db.select().from(verification).where(eq(verification.value, sophal.id))).length).toBe(1)

    await remove(sophal)

    expect(await userRow(sophal.id)).toMatchObject({ name: 'Deleted account', email: `deleted-${sophal.id}@anonymous.invalid`, emailVerified: false, image: null, anonymizedAt: NOW })
    for (const table of [session, account, twoFactor] as const) expect(await countOf(table, sophal.id)).toBe(0)
    expect(await db.select().from(workspaceVisits).where(eq(workspaceVisits.userId, sophal.id))).toEqual([])
    expect((await db.select().from(verification).where(eq(verification.value, sophal.id))).length).toBe(0)
    const profiles = await db.select().from(customerProfiles).where(eq(customerProfiles.userId, sophal.id))
    expect(profiles.map(p => ({ tenantId: p.tenantId, phone: p.phone, marketingOptIn: p.marketingOptIn, anonymizedAt: p.anonymizedAt })).sort((a, b) => a.tenantId.localeCompare(b.tenantId)))
      .toEqual([TEST_TENANT, OTHER].sort().map(tenantId => ({ tenantId, phone: null, marketingOptIn: false, anonymizedAt: NOW })))
    // Orders stay with each cafe, pointing at the emptied account.
    expect((await db.select({ id: orders.id }).from(orders).where(eq(orders.customerId, sophal.id))).map(o => o.id).sort()).toEqual([ours, theirs].sort())
    expect(await mails()).toEqual([{ kind: MAIL_KINDS.accountDeleted, payload: { to: 'sophal@example.com' } }])
    const [audit] = await db.select().from(auditEvents).where(eq(auditEvents.action, 'identity.account.delete'))
    expect(audit).toMatchObject({ actorId: sophal.id, tenantId: null, targetType: 'user', targetId: sophal.id, requestId: 'req-1' })
    expect(JSON.stringify(audit)).not.toContain('sophal@example.com')

    // The other customer keeps everything.
    expect(await userRow(other.id)).toMatchObject({ name: 'Sophal', email: 'other@example.com', anonymizedAt: null })
    expect((await db.select().from(customerProfiles).where(eq(customerProfiles.userId, other.id)))[0]).toMatchObject({ phone: '012 345 678', marketingOptIn: true })
  })

  it('covers the guests and the order messages linked to the account, in both cafes, and nobody else\'s', async () => {
    const sophal = await customer('sophal@example.com')
    const other = await customer('other@example.com')
    const guest = async (name: string) => {
      const { response } = await auth.api.signInAnonymous({ returnHeaders: true })
      await db.update(user).set({ name }).where(eq(user.id, response!.user.id))
      return response!.user.id
    }
    /** An order `placer` placed, `owner`'s since, with its message to a chat. */
    const placedBy = async (placer: string, owner: string, tenantId: string) => {
      const orderId = await order(owner, 'cancelled', tenantId)
      await db.insert(orderEvents).values({ tenantId, orderId, toVersion: 1, actorId: placer, fromStatus: null, toStatus: 'awaiting_payment', at: NOW })
      await db.insert(orderReadyAlerts).values({ tenantId, orderId, chatId: `chat-${orderId}`, codeHash: `code-${orderId}`, subscriptionId: 's', claimToken: 'c', claimUntil: NOW, retryAt: NOW, linkExpiresAt: NOW })
      return orderId
    }
    const [here, there, linked, stranger] = [await guest('Phal'), await guest('Phal'), await guest('Phal'), await guest('Dara')]
    const [first, second, own] = [await placedBy(here, sophal.id, TEST_TENANT), await placedBy(there, sophal.id, OTHER), await placedBy(sophal.id, sophal.id, OTHER)]
    const theirs = await placedBy(stranger, other.id, OTHER)
    // A guest whose orders were added, known by the history entry alone.
    await db.insert(auditEvents).values({ id: newId(), tenantId: null, actorId: sophal.id, action: GUEST_LINK_ACTION, targetType: 'user', targetId: linked })

    await remove(sophal)

    for (const id of [here, there, linked]) {
      expect(await userRow(id)).toMatchObject({ name: 'Guest', anonymizedAt: NOW })
      expect(await countOf(session, id)).toBe(0)
    }
    expect(await userRow(stranger)).toMatchObject({ name: 'Dara', anonymizedAt: null })
    expect(await countOf(session, stranger)).toBe(1)
    const alerts = new Map((await db.select().from(orderReadyAlerts)).map(row => [row.orderId, row]))
    for (const id of [first, second, own]) expect(alerts.get(id)).toMatchObject({ chatId: null, codeHash: null, subscriptionId: null, claimToken: null, retryAt: null })
    expect(alerts.get(theirs)).toMatchObject({ chatId: `chat-${theirs}`, codeHash: `code-${theirs}` })
  })

  it('a sign-in under way when the account is deleted ends without a session', async () => {
    const sophal = await customer('sophal@example.com')
    const { internalAdapter } = await auth.$context
    const create = internalAdapter.createSession
    // The password was right; the deletion commits before the session is written.
    const overlap = vi.spyOn(internalAdapter, 'createSession').mockImplementationOnce(async (...args) => {
      await remove(sophal)
      return create(...args)
    })
    const attempt = await auth.api.signInEmail({ body: { email: 'sophal@example.com', password: PASSWORD }, asResponse: true })
    expect(overlap).toHaveBeenCalledOnce()
    overlap.mockRestore()

    expect(attempt.status).toBe(401)
    expect(await auth.api.getSession({ headers: sessionHeaders(attempt.headers) })).toBeNull()
    expect(await countOf(session, sophal.id)).toBe(0)
  })

  it('a sign-in method added while the account is deleted doesn\'t stay', async () => {
    const sophal = await customer('sophal@example.com')
    const { internalAdapter } = await auth.$context
    const create = internalAdapter.createAccount
    await auth.api.requestPasswordReset({ body: { email: 'sophal@example.com' } })
    const [reset] = await db.select().from(verification).where(eq(verification.value, sophal.id))
    // The account has no password yet, so the reset adds one; the deletion commits just before.
    await db.delete(account).where(eq(account.userId, sophal.id))
    const overlap = vi.spyOn(internalAdapter, 'createAccount').mockImplementationOnce(async (...args) => {
      await remove(sophal, undefined, { verifyPassword: async () => true })
      return create(...args)
    })
    await expect(auth.api.resetPassword({ body: { newPassword: 'another-long-password-3', token: reset!.identifier.replace('reset-password:', '') } })).rejects.toThrow()
    expect(overlap).toHaveBeenCalledOnce()
    overlap.mockRestore()
    expect(await countOf(account, sophal.id)).toBe(0)
  })

  it('a guest\'s orders added while the account is deleted stay where they were', async () => {
    const sophal = await customer('sophal@example.com')
    const { headers, response } = await auth.api.signInAnonymous({ returnHeaders: true })
    const guestId = response!.user.id
    const orderId = await order(guestId, 'completed')
    const { session: held } = (await auth.api.getSession({ headers: sessionHeaders(headers) }))!
    await expectApiError(() => addGuestOrders(interleaved(db, () => remove(sophal)), { accountId: sophal.id, guest: { guestId, sessionId: held.id } }), 409, 'GUEST_ORDERS_GONE')
    expect((await db.select().from(orders).where(eq(orders.id, orderId)))[0]!.customerId).toBe(guestId)
  })

  it('withdraws a pending cafe request and clears the personal fields of every request; another person\'s stay (D288)', async () => {
    const sophal = await customer('sophal@example.com')
    const other = await customer('other@example.com')
    const request = (userId: string, status: 'pending' | 'rejected') => ({ id: newId(), userId, cafeName: 'Bean', requestedSlug: `bean-${status}-${userId.slice(0, 4)}`, branchName: 'Main', timezone: 'Asia/Phnom_Penh', contactPhone: '+85512345678', note: 'Near the market', status, applicantMessage: status === 'rejected' ? 'Send a photo' : null })
    await db.insert(cafeRequests).values([request(sophal.id, 'pending'), request(sophal.id, 'rejected'), request(other.id, 'pending')])

    await remove(sophal)

    const rows = await db.select().from(cafeRequests)
    const mine = rows.filter(row => row.userId === sophal.id).map(row => ({ status: row.status, contactPhone: row.contactPhone, note: row.note, applicantMessage: row.applicantMessage }))
    expect(mine.sort((a, b) => a.status.localeCompare(b.status))).toEqual([
      { status: 'rejected', contactPhone: null, note: null, applicantMessage: null },
      { status: 'withdrawn', contactPhone: null, note: null, applicantMessage: null },
    ])
    expect(rows.find(row => row.userId === other.id)).toMatchObject({ status: 'pending', contactPhone: '+85512345678', note: 'Near the market' })
  })

  it('clears the unsent mail to them about a cafe request, in the deletion\'s batch; nobody else\'s (D288)', async () => {
    const sophal = await customer('sophal@example.com')
    const other = await customer('other@example.com')
    const { approved, rejected, received } = CAFE_REQUEST_MAIL_KINDS
    const message = (id: string, kind: string, payload: Record<string, unknown>, status: 'pending' | 'failed' = 'pending') => ({ id, tenantId: null, kind, payload, status })
    const queued = [
      message('mine-waiting', approved, { to: 'sophal@example.com', accountId: sophal.id, cafeName: 'Bean', slug: 'bean' }),
      message('mine-given-up', rejected, { to: 'sophal@example.com', accountId: sophal.id, cafeName: 'Bean', message: 'Send a photo' }, 'failed'),
      message('team', received, { to: 'super@example.com', requestId: 'r-1', cafeName: 'Bean' }),
      message('about-them', received, { to: 'super@example.com', accountId: sophal.id, requestId: 'r-2', cafeName: 'Bean' }),
      message('other', approved, { to: 'other@example.com', accountId: other.id, cafeName: 'Tea', slug: 'tea' }),
      // Queued before mail named its account: it ends by age, never by its address.
      message('older', rejected, { to: 'sophal@example.com', cafeName: 'Bean', message: null }),
    ]
    await db.insert(outboxMessages).values(queued)
    const now = async () => Object.fromEntries((await db.select().from(outboxMessages)).map(row => [row.id, { status: row.status, payload: row.payload }]))
    const before = await now()

    // A deletion that doesn't go through leaves them all.
    await expectApiError(() => deleteAccount(interleaved(db, () => order(sophal.id, 'preparing')), sophal.sessionUser, { password: PASSWORD }, options(sophal)), 409, 'VERSION_CONFLICT')
    expect(await now()).toEqual(before)
    await db.update(orders).set({ status: 'completed' })

    await remove(sophal)
    const cleared = { status: 'failed', payload: {} }
    expect(await now()).toMatchObject({ 'mine-waiting': cleared, 'mine-given-up': cleared, 'team': before.team, 'about-them': before['about-them'], 'other': before.other, 'older': before.older })
    expect(Object.keys((await now())['mine-waiting']!.payload)).toEqual([])
  })

  it('signs the browser out for good, and the email is free for a new account', async () => {
    const sophal = await customer('sophal@example.com')
    await remove(sophal)
    expect(await auth.api.getSession({ headers: sophal.headers })).toBeNull()
    await expect(signIn(auth, 'sophal@example.com', PASSWORD)).rejects.toThrow()
    const again = await auth.api.signUpEmail({ body: { email: 'sophal@example.com', password: PASSWORD, name: 'Sophal' }, returnHeaders: true })
    expect(again.response.user.id).not.toBe(sophal.id)
    expect(await auth.api.getSession({ headers: sessionHeaders(again.headers) })).not.toBeNull()
  })

  it('sends no email to an address never verified (a bot\'s fake one costs nothing)', async () => {
    const sophal = await customer('sophal@example.com', false)
    await remove(sophal)
    expect((await userRow(sophal.id)).name).toBe('Deleted account')
    expect(await mails()).toEqual([])
  })

  it('refuses a wrong password, writing nothing', async () => {
    const sophal = await customer('sophal@example.com')
    await expectApiError(() => remove(sophal, { password: 'not-the-password-at-all' }), 400, 'WRONG_PASSWORD')
    await untouched(sophal, 'sophal@example.com')
  })

  it('refuses someone not signed in, and a guest', async () => {
    const sophal = await customer('sophal@example.com')
    await expectApiError(() => deleteAccount(db, null, { password: PASSWORD }, options(sophal)), 401, 'UNAUTHENTICATED')
    const { headers } = await auth.api.signInAnonymous({ returnHeaders: true })
    const guest = (await auth.api.getSession({ headers: sessionHeaders(headers) }))!.user as SessionUser
    await expectApiError(() => deleteAccount(db, guest, { password: PASSWORD }, options(sophal)), 403, 'FORBIDDEN')
    expect((await userRow(guest.id)).anonymizedAt).toBeNull()
    await untouched(sophal, 'sophal@example.com')
  })

  it('refuses an account that works at a cafe (a member, or staff at a branch) or runs the platform', async () => {
    const owner = await customer('owner@example.com')
    await db.insert(member).values({ id: newId(), organizationId: OTHER, userId: owner.id, role: 'owner', createdAt: NOW })
    await expectApiError(() => remove(owner), 409, 'ACCOUNT_HAS_ACCESS', undefined, `You still work at Cafe ${OTHER}. Ask its owner to remove your access first, then delete your account.`)
    await untouched(owner, 'owner@example.com')

    const barista = await customer('barista@example.com')
    await db.insert(branchStaff).values({ tenantId: TEST_TENANT, branchId: 'ours', userId: barista.id, role: 'staff', createdAt: NOW })
    await expectApiError(() => remove(barista), 409, 'ACCOUNT_HAS_ACCESS', undefined, `You still work at Cafe ${TEST_TENANT}. Ask its owner to remove your access first, then delete your account.`)
    await untouched(barista, 'barista@example.com')

    const ops = await customer('ops@example.com')
    await db.update(user).set({ role: 'customer, superadmin' }).where(eq(user.id, ops.id))
    await expectApiError(() => remove(ops), 409, 'ACCOUNT_HAS_ACCESS')
    await untouched(ops, 'ops@example.com')
  })

  it('waits for an order in progress in either cafe; finished ones don\'t count', async () => {
    const sophal = await customer('sophal@example.com')
    await order(sophal.id, 'completed')
    await order(sophal.id, 'cancelled')
    const making = await order(sophal.id, 'preparing', OTHER)
    await expectApiError(() => remove(sophal), 409, 'ORDER_IN_PROGRESS', undefined, `You have an order in progress at Cafe ${OTHER}. Delete your account once it's picked up or cancelled.`)
    await untouched(sophal, 'sophal@example.com')
    await db.update(orders).set({ status: 'completed' }).where(eq(orders.id, making))
    await remove(sophal)
    expect((await userRow(sophal.id)).name).toBe('Deleted account')
  })

  it('waits for an order at a paused cafe too, by name: its staff can finish it (D323)', async () => {
    const sophal = await customer('sophal@example.com')
    const there = await order(sophal.id, 'ready', OTHER)
    await db.update(organization).set({ status: 'suspended' }).where(eq(organization.id, OTHER))
    await expectApiError(() => remove(sophal), 409, 'ORDER_IN_PROGRESS', undefined, `You have an order in progress at Cafe ${OTHER}. Delete your account once it's picked up or cancelled.`)
    // The write's own check refuses it as well.
    await expectApiError(() => remove(sophal, undefined, { cafesWithOrderInProgress: async () => [] }), 409, 'VERSION_CONFLICT')
    await untouched(sophal, 'sophal@example.com')

    await db.update(orders).set({ status: 'completed' }).where(eq(orders.id, there))
    await remove(sophal)
    expect((await userRow(sophal.id)).name).toBe('Deleted account')
  })

  it('writes nothing when access is given while it is being deleted (the write checks again)', async () => {
    const sophal = await customer('sophal@example.com')
    const grantedMeanwhile = async () => {
      await db.insert(member).values({ id: newId(), organizationId: TEST_TENANT, userId: sophal.id, role: 'owner', createdAt: NOW })
      return []
    }
    await expectApiError(() => remove(sophal, undefined, { cafesWithOrderInProgress: grantedMeanwhile }), 409, 'VERSION_CONFLICT')
    await untouched(sophal, 'sophal@example.com')
  })

  it('writes nothing when an order is placed while it is being deleted', async () => {
    const sophal = await customer('sophal@example.com')
    const orderedMeanwhile = async () => {
      await order(sophal.id, 'awaiting_payment')
      return []
    }
    await expectApiError(() => remove(sophal, undefined, { cafesWithOrderInProgress: orderedMeanwhile }), 409, 'VERSION_CONFLICT')
    await untouched(sophal, 'sophal@example.com')
  })

  it('writes nothing when the email changes, or the platform role is given, while it is being deleted', async () => {
    const sophal = await customer('sophal@example.com')
    const emailChanged = async () => {
      await db.update(user).set({ email: 'new@example.com' }).where(eq(user.id, sophal.id))
      return []
    }
    await expectApiError(() => remove(sophal, undefined, { cafesWithOrderInProgress: emailChanged }), 409, 'VERSION_CONFLICT')
    await untouched(sophal, 'new@example.com')

    const ops = await customer('ops@example.com')
    const promoted = async () => {
      await db.update(user).set({ role: 'superadmin' }).where(eq(user.id, ops.id))
      return []
    }
    await expectApiError(() => remove(ops, undefined, { cafesWithOrderInProgress: promoted }), 409, 'VERSION_CONFLICT')
    await untouched(ops, 'ops@example.com')
  })

  it('two requests at once (a double tap): one deletes, the other writes nothing', async () => {
    const sophal = await customer('sophal@example.com')
    const second = async () => {
      // The first request is between its checks and its write when the second one finishes.
      await remove(sophal)
      return []
    }
    await expectApiError(() => remove(sophal, undefined, { cafesWithOrderInProgress: second }), 409, 'VERSION_CONFLICT')
    expect(await mails()).toHaveLength(1)
    expect((await db.select().from(auditEvents).where(eq(auditEvents.action, 'identity.account.delete')))).toHaveLength(1)
  })

  it('happens once: a second request with the old session is refused', async () => {
    const sophal = await customer('sophal@example.com')
    await remove(sophal)
    await expectApiError(() => remove(sophal, undefined, { verifyPassword: async () => true }), 401, 'UNAUTHENTICATED')
    expect(await mails()).toHaveLength(1)
    expect((await userRow(sophal.id)).anonymizedAt).toEqual(NOW)
  })
})
