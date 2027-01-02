import { eq } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAUSED_CAFE_PROCEDURES } from '#shared/contracts/paused-cafe'
import { branches, member } from '#server/db/tables'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { askApi, cafeRoutes, stubApiServer } from '#server/tests/support/api-handler'
import type { TestSession } from '#server/tests/support/api-handler'
import { addBranchStaff, createAdmin, createTestDb, createUser, ensureTenant, insertBranch, setPlan, TEST_TENANT } from '#server/tests/support/db'

// A branch or a person over the plan's limits (D328). Every route of a cafe is asked here at a locked
// branch and as a locked person, through the API's own handler, and compared with these lists. A new
// route is on no list, so the first test fails until someone decides what a lock means for it.

/** At a locked branch, 403 `BRANCH_LOCKED`: its settings are for reading, its counter only finishes orders. */
const REFUSED_AT_A_LOCKED_BRANCH = [
  'admin.branches.update', 'admin.branches.resume', 'admin.tables.create', 'admin.tables.update', 'admin.tables.archive', 'admin.tables.restore',
  'admin.tables.rotateQr', 'admin.tables.delete', 'admin.layout.save',
  'counter.tables.list', 'counter.tables.create', 'counter.tables.update', 'counter.tables.archive', 'counter.tables.restore', 'counter.tables.rotateQr',
  'counter.orders.tables', 'counter.orders.create',
  'counter.pause.get', 'counter.pause.pause', 'counter.pause.resume', 'counter.soldOut.list', 'counter.soldOut.set',
  'counter.reports.branches', 'counter.reports.summary', 'counter.reports.items', 'counter.reports.orders.list', 'counter.reports.orders.get',
]

/** At a branch, and still works at a locked one. */
const WORKS_AT_A_LOCKED_BRANCH = [
  // Finishing what is there: the paused cafe's list, never a second one.
  'counter.orders.queue', 'counter.orders.finished', 'counter.orders.get', 'counter.orders.history', 'counter.orders.ready', 'counter.orders.complete',
  'counter.orders.pay', 'counter.orders.cancel', 'counter.orders.khqr.create', 'counter.orders.khqr.check',
  // Reading it in the admin.
  'admin.branches.get', 'admin.tables.list', 'admin.layout.get', 'admin.layout.history', 'admin.layout.version', 'admin.reports.summary', 'admin.reports.items',
  'admin.reports.orders.list', 'admin.reports.orders.get', 'admin.reports.orders.refund', 'admin.reports.csv.summary', 'admin.reports.csv.items', 'admin.reports.csv.orders',
  'admin.reports.telegramPreview', 'admin.reports.send',
  // Its drawing, and a menu that says it takes no online orders.
  'public.branches.explore', 'public.menu.get',
  // The branch is in the body: the quote says it, and placing is refused 409 `BRANCH_LOCKED` (server/tests/plan-locks.test.ts).
  'public.checkout.quote', 'shop.orders.place',
  // Someone may be given a role there: it counts once the branch opens.
  'admin.staff.create', 'admin.staff.update',
  // Test servers only.
  'admin.sampleData.loadBranch',
]

/** Names no branch: the cafe's own menu, team and settings, and a customer's orders, wherever they were placed. */
const NO_BRANCH = [
  'public.branches.list', 'public.stamps.get', 'shop.stamps.get', 'admin.stamps.get', 'admin.stamps.update', 'shop.me.get', 'shop.orders.list', 'shop.orders.get', 'shop.orders.cancel', 'shop.orders.telegram.status', 'shop.orders.telegram.link',
  'counter.session.get', 'admin.session.get', 'admin.cafe.get', 'admin.cafe.update', 'admin.plan.get', 'admin.branches.options', 'admin.branches.counts', 'admin.branches.create',
  'admin.looks.list', 'admin.looks.create', 'admin.looks.update', 'admin.looks.delete', 'admin.itemLooks.list', 'admin.itemLooks.create',
  'admin.itemLooks.update', 'admin.itemLooks.delete', 'admin.layoutGroups.list', 'admin.layoutGroups.create', 'admin.layoutGroups.delete',
  'admin.reports.branches', 'admin.reports.today', 'admin.reports.destinations',
  ...['list', 'get', 'create', 'update', 'archive', 'restore', 'reorder', 'delete'].map(name => `admin.categories.${name}`),
  ...['list', 'counts', 'onMenu', 'get', 'create', 'update', 'publish', 'unpublish', 'archive', 'restore', 'reorder', 'delete'].map(name => `admin.items.${name}`),
  ...['list', 'get', 'create', 'rename', 'archive', 'restore', 'delete', 'values.add', 'values.rename', 'values.archive', 'values.restore', 'values.reorder', 'values.delete'].map(name => `admin.optionSets.${name}`),
  ...['list', 'get', 'create', 'update', 'archive', 'restore', 'delete', 'modifiers.add', 'modifiers.update', 'modifiers.archive', 'modifiers.restore', 'modifiers.reorder', 'modifiers.delete'].map(name => `admin.modifierGroups.${name}`),
  ...['list', 'get', 'create', 'update', 'archive', 'restore', 'delete'].map(name => `admin.availabilityRules.${name}`),
  ...['list', 'get', 'create', 'update', 'publish', 'end', 'delete', 'results', 'posts.list', 'posts.create'].map(name => `admin.promotions.${name}`),
  // A design names a branch for its QR code only; it changes nothing there.
  ...['list', 'menu', 'get', 'create', 'save', 'rename', 'copy', 'delete'].map(name => `admin.menuDesigns.${name}`),
  'admin.staff.list', 'admin.staff.get', 'admin.staff.disable', 'admin.staff.resetPassword', 'admin.exchangeRates.get', 'admin.exchangeRates.set',
  ...['get', 'save', 'saveToken', 'removeToken', 'test', 'reviews.list', 'reviews.checkAgain', 'reviews.recordReturn'].map(name => `admin.khqr.${name}`),
  ...['overview', 'links.create', 'links.get', 'links.cancel', 'links.confirm', 'destinations.disconnect', 'destinations.test', 'deliveries.list', 'deliveries.get', 'deliveries.retry', 'setRule'].map(name => `admin.telegram.${name}`),
  ...['channels.list', 'channels.disconnect', 'channels.links.create', 'channels.links.confirm', 'channels.links.get', 'channels.links.cancel', 'posts.cancel', 'posts.retry'].map(name => `admin.marketing.${name}`),
  ...['get', 'allow', 'end', 'endVisit'].map(name => `admin.support.${name}`),
  'admin.sampleData.get', 'admin.sampleData.loadMenu', 'admin.sampleData.reset', 'admin.media.photo', 'admin.assistant.status',
]

/** A locked person, 403 `STAFF_LOCKED`: the whole counter, at every branch. */
const COUNTER = cafeRoutes.map(entry => entry.name).filter(name => name.startsWith('counter.'))

let db: Db
vi.mock('#server/utils/db', () => ({ useDb: () => db }))
let current: TestSession | null
let owner: { userId: string }
/** `riverside` was added first, `airport` second. */
let riverside: string
let airport: string

const signIn = (id: string, extra: Record<string, unknown> = {}) => {
  current = { user: { id, email: `${id}@example.com`, name: 'X', role: 'customer', emailVerified: true, ...extra }, session: { id: `session-${id}`, createdAt: new Date() } }
}
const ask = (name: string, branchId: string, slug = 'nuk') => askApi(cafeRoutes.find(entry => entry.name === name)!, { slug, branchId })
async function refusedWith(code: string, branchId: string) {
  const refused: string[] = []
  for (const { name } of cafeRoutes) {
    const answer = await ask(name, branchId)
    if (answer.code !== code) continue
    expect({ name, status: answer.status }).toEqual({ name, status: 403 })
    refused.push(name)
  }
  return refused.sort()
}
/** Someone with a role at both branches, added on this day. */
async function hire(name: string, day: number, tenantId = TEST_TENANT, at = [riverside, airport]) {
  const { id } = await createUser(db, `${name}@example.com`, name)
  for (const branchId of at) await addBranchStaff(db, branchId, id, 'manager', tenantId)
  await db.update(member).set({ createdAt: new Date(Date.UTC(2026, 0, day)) }).where(eq(member.userId, id))
  return id
}

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
  owner = await createAdmin(db, 'owner@example.com')
  riverside = newId()
  airport = newId()
  for (const [day, id, name] of [[1, riverside, 'Riverside'], [2, airport, 'Airport']] as const) {
    await insertBranch(db, { id, name, timezone: 'Asia/Phnom_Penh' })
    await db.update(branches).set({ createdAt: new Date(Date.UTC(2026, 0, day)) }).where(eq(branches.id, id))
  }
  signIn(owner.userId)
  await stubApiServer({ db: () => db, session: () => current })
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('a locked branch, asked by every route', () => {
  it('every route was reviewed: refused there, works there, or names no branch', () => {
    expect([...REFUSED_AT_A_LOCKED_BRANCH, ...WORKS_AT_A_LOCKED_BRANCH, ...NO_BRANCH].sort()).toEqual(cafeRoutes.map(entry => entry.name).sort())
    // A route with the branch in its path is never filed as naming none.
    for (const { name, path } of cafeRoutes) if (path.includes('{branchId}')) expect(NO_BRANCH).not.toContain(name)
  })

  it('on Free exactly the listed ones are refused at the second branch, for the owner too, and none at the first', async () => {
    expect(await refusedWith('BRANCH_LOCKED', airport)).toEqual([...REFUSED_AT_A_LOCKED_BRANCH].sort())
    expect(await refusedWith('BRANCH_LOCKED', riverside)).toEqual([])
  })

  it('its counter does what a paused cafe\'s counter does, no more and no less', () => {
    const atBranch = cafeRoutes.filter(entry => entry.path.includes('/counter/{branchId}')).map(entry => entry.name)
    expect(atBranch.filter(name => WORKS_AT_A_LOCKED_BRANCH.includes(name)).sort()).toEqual(atBranch.filter(name => (PAUSED_CAFE_PROCEDURES as readonly string[]).includes(name)).sort())
  })

  it('a plan with room for it refuses nothing', async () => {
    await setPlan(db, 'business')
    expect(await refusedWith('BRANCH_LOCKED', airport)).toEqual([])
  })

  it('the role is asked first, and the refusal tells staff nothing about a price', async () => {
    const cashier = (await createUser(db, 'cashier@example.com')).id
    await addBranchStaff(db, airport, cashier, 'staff')
    signIn(cashier)
    expect(await ask('counter.tables.create', airport)).toMatchObject({ status: 403, code: 'FORBIDDEN' })
    expect(await ask('admin.tables.create', airport)).toMatchObject({ status: 403, code: 'FORBIDDEN' })
    const { code, data } = await ask('counter.pause.get', airport)
    expect(code).toBe('BRANCH_LOCKED')
    expect(JSON.stringify(data)).not.toMatch(/\$|Business|Regular|Free/)
    current = null
    expect((await ask('counter.pause.get', airport)).status).toBe(401)
  })
})

describe('a locked person, asked by every route', () => {
  it('can use no counter route at any branch, and everything else as before', async () => {
    await hire('sophea', 1)
    await hire('dara', 2)
    const bopha = await hire('bopha', 3)
    signIn(bopha)
    for (const branchId of [riverside, airport]) expect(await refusedWith('STAFF_LOCKED', branchId)).toEqual([...COUNTER].sort())
    // As a customer of the same cafe.
    expect((await ask('shop.me.get', riverside)).status).toBe(200)
    expect((await ask('shop.orders.list', riverside)).status).toBe(200)
  })

  it('reads whom to ask, with no price, on a temporary password too', async () => {
    await hire('sophea', 1)
    await hire('dara', 2)
    signIn(await hire('bopha', 3), { mustChangePassword: true })
    const { status, data } = await ask('counter.session.get', riverside)
    expect(status).toBe(403)
    expect(data).toEqual({ code: 'STAFF_LOCKED', message: 'You can\'t use this cafe\'s counter at the moment. Ask the cafe\'s owner.' })
  })

  it('the ones added first work on, and the owner is never locked', async () => {
    const people = [await hire('sophea', 1), await hire('dara', 2)]
    await hire('bopha', 3)
    for (const id of [...people, owner.userId]) {
      signIn(id)
      expect(await refusedWith('STAFF_LOCKED', riverside)).toEqual([])
      expect((await ask('counter.orders.queue', riverside)).status).toBe(200)
      expect((await ask('counter.session.get', riverside)).body).toMatchObject({ branches: [{ name: 'Airport', locked: true }, { name: 'Riverside', locked: false }] })
    }
  })

  it('works on in another cafe: each cafe counts its own people', async () => {
    const other = await ensureTenant(db, 'tenant-2', 'other')
    const theirs = newId()
    await insertBranch(db, { id: theirs, name: 'Theirs', timezone: 'Asia/Phnom_Penh', tenantId: other })
    await hire('sophea', 1)
    await hire('dara', 2)
    const bopha = await hire('bopha', 3)
    await addBranchStaff(db, theirs, bopha, 'staff', other)
    signIn(bopha)
    expect((await ask('counter.orders.queue', riverside)).code).toBe('STAFF_LOCKED')
    expect((await ask('counter.orders.queue', theirs, 'other')).status).toBe(200)
    expect((await ask('counter.session.get', theirs, 'other')).status).toBe(200)
  })
})
