import { readFileSync } from 'node:fs'
import { eq } from 'drizzle-orm'
import type { H3Event } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlanId, PlanNeed } from '#shared/contracts/plans'
import { member } from '#server/db/tables'
import { notificationDeliveries, telegramDestinations } from '#server/features/notifications/notifications.schema'
import { tenantPlans } from '#server/features/plans/plans.schema'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { askApi, cafeRoutes, stubApiServer } from '#server/tests/support/api-handler'
import type { TestSession } from '#server/tests/support/api-handler'
import { addBranchStaff, createAdmin, createTestDb, createUser, ensureTenant, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'

// A person needs two yeses (D328): their role, and their cafe's plan. Every route of a cafe is asked
// here as the owner of a cafe on Free, through the API's own handler, and compared with this list. A
// new route is on neither side, so the first test fails until someone decides whether its plan matters.

/** Refused on Free, with what the answer says is missing. */
const NEEDS_PLAN: Record<string, PlanNeed> = Object.fromEntries([
  ...[
    'admin.promotions.create', 'admin.promotions.update', 'admin.promotions.publish', 'admin.promotions.results', 'admin.promotions.posts.create',
    'admin.marketing.channels.links.create', 'admin.marketing.channels.links.confirm', 'admin.marketing.posts.retry',
  ].map(name => [name, { feature: 'promotions' }]),
  // Its customer routes answer `null` instead: a page that shows the card never fails for the plan.
  ['admin.stamps.update', { feature: 'stampCard' }],
  // The pages (not `csv`, `destinations`, `telegramPreview` or `send`) are refused for other dates only.
  ...[
    'admin.reports.csv.summary', 'admin.reports.csv.items', 'admin.reports.csv.orders', 'admin.reports.destinations',
    'admin.reports.telegramPreview', 'admin.reports.send', 'admin.reports.summary', 'admin.reports.items', 'admin.reports.orders.list',
    'counter.reports.summary', 'counter.reports.items', 'counter.reports.orders.list',
  ].map(name => [name, { feature: 'fullReports' }]),
  // Turning an alert on, and sending a failed one again; not turning it off, and not the safety alerts.
  ...['admin.telegram.setRule', 'admin.telegram.deliveries.retry'].map(name => [name, { feature: 'telegramAlerts' }]),
  // At the limit only.
  ['admin.branches.create', { limit: 'branches', max: 1 }],
  ['admin.staff.create', { limit: 'staff', max: 2 }],
])

/** Reviewed: works on every plan. Finishing, paying, cancelling and refunding an order always does. */
const EVERY_PLAN = [
  'public.branches.list', 'public.branches.explore', 'public.menu.get', 'public.checkout.quote', 'public.stamps.get', 'shop.me.get', 'shop.stamps.get', 'admin.stamps.get', 'shop.orders.list',
  'shop.orders.place', 'shop.orders.get', 'shop.orders.cancel', 'shop.orders.telegram.status', 'shop.orders.telegram.link', 'counter.session.get',
  'counter.orders.queue', 'counter.orders.finished', 'counter.orders.tables', 'counter.orders.create', 'counter.orders.get', 'counter.orders.history', 'counter.orders.ready',
  'counter.orders.complete', 'counter.orders.pay', 'counter.orders.cancel', 'counter.orders.khqr.create', 'counter.orders.khqr.check',
  'counter.tables.list', 'counter.tables.create', 'counter.tables.update', 'counter.tables.archive', 'counter.tables.restore',
  'counter.tables.rotateQr', 'counter.pause.get', 'counter.pause.pause', 'counter.pause.resume', 'counter.soldOut.list', 'counter.soldOut.set',
  'counter.reports.branches', 'counter.reports.orders.get', 'admin.session.get', 'admin.cafe.get', 'admin.cafe.update', 'admin.plan.get', 'admin.branches.options',
  'admin.branches.counts', 'admin.branches.get', 'admin.branches.update', 'admin.branches.resume', 'admin.tables.list', 'admin.tables.create',
  'admin.tables.update', 'admin.tables.archive', 'admin.tables.restore', 'admin.tables.rotateQr', 'admin.tables.delete', 'admin.layout.get',
  'admin.layout.save', 'admin.layout.history', 'admin.layout.version', 'admin.looks.list', 'admin.looks.create', 'admin.looks.update',
  'admin.looks.delete', 'admin.itemLooks.list', 'admin.itemLooks.create', 'admin.itemLooks.update', 'admin.itemLooks.delete',
  'admin.layoutGroups.list', 'admin.layoutGroups.create', 'admin.layoutGroups.delete', 'admin.reports.branches', 'admin.reports.today',
  'admin.reports.orders.get', 'admin.reports.orders.refund', 'admin.categories.list', 'admin.categories.get', 'admin.categories.create',
  'admin.categories.update', 'admin.categories.archive', 'admin.categories.restore', 'admin.categories.reorder', 'admin.categories.delete',
  'admin.items.list', 'admin.items.counts', 'admin.items.onMenu', 'admin.items.get', 'admin.items.create', 'admin.items.update',
  'admin.items.publish', 'admin.items.unpublish', 'admin.items.archive', 'admin.items.restore', 'admin.items.reorder', 'admin.items.delete',
  'admin.optionSets.list', 'admin.optionSets.get', 'admin.optionSets.create', 'admin.optionSets.rename', 'admin.optionSets.archive',
  'admin.optionSets.restore', 'admin.optionSets.delete', 'admin.optionSets.values.add', 'admin.optionSets.values.rename',
  'admin.optionSets.values.archive', 'admin.optionSets.values.restore', 'admin.optionSets.values.reorder', 'admin.optionSets.values.delete',
  'admin.modifierGroups.list', 'admin.modifierGroups.get', 'admin.modifierGroups.create', 'admin.modifierGroups.update',
  'admin.modifierGroups.archive', 'admin.modifierGroups.restore', 'admin.modifierGroups.delete', 'admin.modifierGroups.modifiers.add',
  'admin.modifierGroups.modifiers.update', 'admin.modifierGroups.modifiers.archive', 'admin.modifierGroups.modifiers.restore',
  'admin.modifierGroups.modifiers.reorder', 'admin.modifierGroups.modifiers.delete', 'admin.availabilityRules.list', 'admin.availabilityRules.get',
  'admin.availabilityRules.create', 'admin.availabilityRules.update', 'admin.availabilityRules.archive', 'admin.availabilityRules.restore',
  'admin.availabilityRules.delete', 'admin.promotions.list', 'admin.promotions.get', 'admin.promotions.end', 'admin.promotions.delete',
  'admin.promotions.posts.list', 'admin.menuDesigns.list', 'admin.menuDesigns.menu', 'admin.menuDesigns.get', 'admin.menuDesigns.create', 'admin.menuDesigns.save',
  'admin.menuDesigns.rename', 'admin.menuDesigns.copy', 'admin.menuDesigns.delete', 'admin.staff.list', 'admin.staff.get', 'admin.staff.update', 'admin.staff.disable', 'admin.staff.resetPassword',
  'admin.exchangeRates.get', 'admin.exchangeRates.set', 'admin.khqr.get', 'admin.khqr.save', 'admin.khqr.saveToken', 'admin.khqr.removeToken',
  'admin.khqr.test', 'admin.khqr.reviews.list', 'admin.khqr.reviews.checkAgain', 'admin.khqr.reviews.recordReturn', 'admin.telegram.overview',
  'admin.telegram.links.create', 'admin.telegram.links.get', 'admin.telegram.links.cancel', 'admin.telegram.links.confirm',
  'admin.telegram.destinations.disconnect', 'admin.telegram.destinations.test', 'admin.telegram.deliveries.list', 'admin.telegram.deliveries.get',
  'admin.marketing.channels.list', 'admin.marketing.channels.disconnect', 'admin.marketing.channels.links.get',
  'admin.marketing.channels.links.cancel', 'admin.marketing.posts.cancel', 'admin.support.get', 'admin.support.allow', 'admin.support.end',
  'admin.support.endVisit', 'admin.sampleData.get', 'admin.sampleData.loadMenu', 'admin.sampleData.loadBranch', 'admin.sampleData.reset',
  'admin.media.photo', 'admin.assistant.status',
]

let db: Db
vi.mock('#server/utils/db', () => ({ useDb: () => db }))
let current: TestSession | null
let owner: { userId: string }
let branchId: string
let destinationId: string
let deliveryId: string

const signIn = (id: string) => {
  current = { user: { id, email: `${id}@example.com`, name: 'X', role: 'customer', emailVerified: true }, session: { id: `session-${id}`, createdAt: new Date() } }
}
const LONG_AGO = { from: '2026-01-01', to: '2026-01-31' }

/** What a route needs to get as far as the plan, when that depends on more than its name. */
const requests: Record<string, () => { params?: Record<string, string>, query?: Record<string, string>, body?: unknown }> = {
  'admin.branches.create': () => ({ body: { name: 'Second', timezone: 'Asia/Phnom_Penh' } }),
  'admin.staff.create': () => ({ body: { name: 'Third', email: 'third@example.com', admin: false, memberships: [{ branchId, role: 'staff' }] } }),
  'admin.telegram.setRule': () => ({ body: { kind: 'payment', destinationId, enabled: true } }),
  'admin.telegram.deliveries.retry': () => ({ params: { id: deliveryId } }),
  ...Object.fromEntries(['admin.reports.summary', 'admin.reports.items', 'admin.reports.orders.list', 'counter.reports.summary', 'counter.reports.items', 'counter.reports.orders.list']
    .map(name => [name, () => ({ query: { branchId, ...LONG_AGO } })])),
}
const route = (name: string) => cafeRoutes.find(entry => entry.name === name)!
const ask = (name: string, request = requests[name]?.() ?? {}, slug = 'nuk') => askApi(route(name), { slug, branchId, ...request })

/** Every route refused for the plan, with what it needs. */
async function refusedForPlan() {
  const refused: Record<string, unknown> = {}
  for (const { name } of cafeRoutes) {
    const { status, code, data } = await ask(name)
    if (code !== 'PLAN_REQUIRED') continue
    expect(status).toBe(403)
    refused[name] = data?.plan
  }
  return refused
}

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
  owner = await createAdmin(db, 'owner@example.com')
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
  // At Free's limits: one branch, two staff besides the owner.
  for (const email of ['one@example.com', 'two@example.com']) await addBranchStaff(db, branchId, (await createUser(db, email)).id, 'staff')
  destinationId = newId()
  await db.insert(telegramDestinations).values({ id: destinationId, tenantId: TEST_TENANT, chatId: '1', kind: 'group', title: 'Team' })
  deliveryId = newId()
  await db.insert(notificationDeliveries).values({ id: deliveryId, tenantId: TEST_TENANT, kind: 'new_order', destinationId, dedupeKey: 'new_order:1', subject: 'New order', message: { html: 'x' }, status: 'failed', createdAt: new Date(), nextAttemptAt: new Date() })
  signIn(owner.userId)
  await stubApiServer({ db: () => db, session: () => current })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the cafe\'s plan, asked by every route', () => {
  it('every route was reviewed: it needs a plan, or works on all of them', () => {
    expect([...Object.keys(NEEDS_PLAN), ...EVERY_PLAN].sort()).toEqual(cafeRoutes.map(entry => entry.name).sort())
  })

  it('on Free, exactly the listed ones are refused, and each says what is missing', async () => {
    expect(await refusedForPlan()).toEqual(NEEDS_PLAN)
  })

  it('Business refuses none, and Regular only a second branch', async () => {
    await setPlan(db, 'regular')
    expect(await refusedForPlan()).toEqual({ 'admin.branches.create': { limit: 'branches', max: 1 } })
    await setPlan(db, 'business')
    expect(await refusedForPlan()).toEqual({})
  })

  it('a plan that ended refuses like Free, and the message names no price', async () => {
    await setPlan(db, 'business', { paidUntil: '2026-01-31' })
    const { status, data } = await ask('admin.promotions.create')
    expect(status).toBe(403)
    expect(data).toEqual({ code: 'PLAN_REQUIRED', message: 'This cafe\'s plan doesn\'t include promotions.', plan: { feature: 'promotions' } })
  })
})

describe('the role is asked first, and the plan is the cafe\'s own', () => {
  it('someone without the role gets the role\'s refusal, on Free too', async () => {
    const cashier = await createUser(db, 'cashier@example.com')
    await addBranchStaff(db, branchId, cashier.id, 'staff')
    signIn(cashier.id)
    for (const name of ['admin.promotions.create', 'admin.reports.csv.orders', 'admin.telegram.setRule', 'admin.staff.create', 'admin.branches.create', 'counter.reports.summary']) {
      expect({ name, code: (await ask(name)).code }).toEqual({ name, code: 'FORBIDDEN' })
    }
    current = null
    expect((await ask('admin.promotions.create')).status).toBe(401)
  })

  it.each<[PlanId, PlanId]>([['free', 'business'], ['business', 'free']])('ours on %s, theirs on %s: each cafe is asked its own', async (ours, theirs) => {
    const other = await ensureTenant(db, 'tenant-2', 'other')
    await setPlan(db, ours)
    await setPlan(db, theirs, { tenantId: other })
    // One person who owns both cafes: only the cafe in the address differs.
    await db.insert(member).values({ id: newId(), organizationId: other, userId: owner.userId, role: 'owner', createdAt: new Date() })
    const refused = async (slug: string) => (await ask('admin.promotions.create', { body: { plan: 'business', tenantId: other } }, slug)).code === 'PLAN_REQUIRED'
    expect(await refused('nuk')).toBe(ours === 'free')
    expect(await refused('other')).toBe(theirs === 'free')
  })

  it('what isn\'t paid stays open on Free: alerts off, safety alerts on, today\'s report', async () => {
    const rule = (kind: string, enabled: boolean) => ask('admin.telegram.setRule', { body: { kind, destinationId, enabled } })
    for (const kind of ['new_order', 'payment', 'closing_summary']) {
      expect((await rule(kind, true)).code).toBe('PLAN_REQUIRED')
      expect((await rule(kind, false)).status).toBe(200)
    }
    expect((await rule('server_error', true)).status).toBe(200)
    const branches = (await ask('admin.reports.branches')).body as { today: string }[]
    const today = { from: branches[0]!.today, to: branches[0]!.today }
    for (const name of ['admin.reports.summary', 'admin.reports.items', 'admin.reports.orders.list', 'counter.reports.summary', 'counter.reports.items', 'counter.reports.orders.list']) {
      expect({ name, status: (await ask(name, { query: { branchId, ...today } })).status }).toEqual({ name, status: 200 })
    }
    expect((await ask('admin.reports.today')).status).toBe(200)
  })

  it('a cafe without a plan row is on Free', async () => {
    await setPlan(db, 'business')
    await db.delete(tenantPlans).where(eq(tenantPlans.tenantId, TEST_TENANT))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await ask('admin.promotions.create')).code).toBe('PLAN_REQUIRED')
  })
})

describe('the file routes', () => {
  // `poster` sends the copy for lists that only a promotion's poster has (D310).
  async function upload(poster: boolean) {
    vi.stubGlobal('defineEventHandler', (handler: unknown) => handler)
    vi.stubGlobal('requirePermission', async () => ({ userId: owner.userId, tenantId: TEST_TENANT, role: 'owner' }))
    const part = (name: string) => ({ name, filename: 'x.webp', type: 'image/webp', data: new Uint8Array(4) })
    vi.stubGlobal('readLimitedMultipart', async () => [part('file'), ...(poster ? [part('small')] : [])])
    vi.stubGlobal('blob', {})
    vi.stubGlobal('setResponseStatus', () => {})
    const { default: handler } = await import('#server/api/c/[slug]/admin/media/index.post')
    return await (handler as (event: H3Event) => Promise<unknown>)({} as H3Event).then(() => 'ok', (error: { data?: { code?: string } }) => error.data?.code)
  }

  it('a promotion\'s poster needs promotions; the logo\'s upload doesn\'t', async () => {
    expect(await upload(true)).toBe('PLAN_REQUIRED')
    // Both get as far as the image check: these bytes are no image.
    expect(await upload(false)).toBe('UNSUPPORTED_MEDIA')
    await setPlan(db, 'regular')
    expect(await upload(true)).toBe('UNSUPPORTED_MEDIA')
  })
})

it('a route asks for a paid feature right after its access check', () => {
  const files = ['menu/menu', 'marketing/marketing', 'orders/orders'].map(name => readFileSync(new URL(`../features/${name}.procedures.ts`, import.meta.url), 'utf8'))
  const uses = files.flatMap(source => [...source.matchAll(/\n([^\n]*)\n\s*\.use\(includes\(/g)].map(match => match[1]!.trim()))
  expect(uses).toHaveLength(14)
  for (const before of uses) expect(before).toMatch(/^\.use\(admin\(/)
})
