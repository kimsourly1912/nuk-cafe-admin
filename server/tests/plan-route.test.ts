import { Readable } from 'node:stream'
import { eq } from 'drizzle-orm'
import { isError } from 'h3'
import type { H3Event } from 'h3'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { branches, session as sessionTable, user } from '#server/db/tables'
import { tenantPlans } from '#server/features/plans/plans.schema'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { addBranchStaff, createAdmin, createTestDb, createUser, ensureTenant, insertBranch } from '#server/tests/support/db'

// Who can change a cafe's plan (D328): the route itself, asked through the API's handler with its
// access checks. A super admin with two-step sign-in, and nobody of the cafe.

let db: Db
/** A path takes only a real id. */
const CAFE = newId()
vi.mock('#server/utils/db', () => ({ useDb: () => db }))
let current: { user: Record<string, unknown>, session: { id: string, createdAt: Date } } | null

const signIn = (id: string, extra: Record<string, unknown> = {}) => {
  current = { user: { id, email: `${id}@example.com`, name: 'X', role: 'customer', emailVerified: true, twoFactorEnabled: true, ...extra }, session: { id: `session-${id}`, createdAt: new Date() } }
}

/** `PUT /api/platform/tenants/{id}/plan`: the status and code it answers. */
async function changePlan(body: Record<string, unknown> = {}) {
  const { handleApiRequest } = await import('#server/orpc/handler')
  const path = `/api/platform/tenants/${CAFE}/plan`
  const json = JSON.stringify({ version: 1, plan: 'regular', paidUntil: '2027-02-20', extraBranches: 0, note: null, ...body })
  const event = { method: 'PUT', path, context: {}, headers: new Headers({ 'content-type': 'application/json' }), node: { req: Object.assign(Readable.from([Buffer.from(json)]), { url: path, method: 'PUT', headers: {} }) } } as unknown as H3Event
  try {
    return { status: (await handleApiRequest(event))?.status, code: 'ok' }
  }
  catch (error) {
    if (!isError(error)) throw error
    return { status: error.statusCode, code: (error.data as { code?: string } | undefined)?.code }
  }
}
/** `GET …/plan/preview`: it names the cafe's staff, so whoever can't save a plan can't ask. */
async function preview(query = 'plan=free') {
  const { handleApiRequest } = await import('#server/orpc/handler')
  const path = `/api/platform/tenants/${CAFE}/plan/preview?${query}`
  const event = { method: 'GET', path, context: {}, headers: new Headers(), node: { req: Object.assign(Readable.from([]), { url: path, method: 'GET', headers: {} }) } } as unknown as H3Event
  try {
    const response = await handleApiRequest(event)
    return { status: response?.status, body: await response?.json() }
  }
  catch (error) {
    if (!isError(error)) throw error
    return { status: error.statusCode, code: (error.data as { code?: string } | undefined)?.code }
  }
}
const planNow = async () => (await db.select({ plan: tenantPlans.plan }).from(tenantPlans).where(eq(tenantPlans.tenantId, CAFE)))[0]!.plan

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db, CAFE, 'nuk')
  current = null
  vi.stubGlobal('useDb', () => db)
  vi.stubGlobal('getUserSession', async () => current)
  vi.stubGlobal('getHeader', () => undefined)
  vi.stubGlobal('getRouterParam', (event: H3Event, name: string) => event.context.params?.[name])
  vi.stubGlobal('getRequestURL', (event: H3Event) => new URL(`https://cafe.example${event.path}`))
  vi.stubGlobal('readIdParam', (await import('#server/utils/validation')).readIdParam)
})
afterEach(() => {
  vi.unstubAllGlobals()
})

it('an owner, a manager, a cashier, a customer and a visitor can\'t', async () => {
  await insertBranch(db, { id: 'b-1', name: 'Main', timezone: 'Asia/Phnom_Penh', tenantId: CAFE })
  const owner = await createAdmin(db, 'owner@example.com', CAFE)
  signIn(owner.userId)
  expect(await changePlan()).toEqual({ status: 403, code: 'FORBIDDEN' })
  expect(await preview()).toEqual({ status: 403, code: 'FORBIDDEN' })
  for (const role of ['manager', 'staff']) {
    const person = await createUser(db)
    await addBranchStaff(db, 'b-1', person.id, role, CAFE)
    signIn(person.id)
    expect(await changePlan(), role).toEqual({ status: 403, code: 'FORBIDDEN' })
    expect(await preview(), role).toEqual({ status: 403, code: 'FORBIDDEN' })
  }
  signIn((await createUser(db)).id)
  expect(await changePlan()).toEqual({ status: 403, code: 'FORBIDDEN' })
  current = null
  expect(await changePlan()).toEqual({ status: 401, code: 'UNAUTHENTICATED' })
  expect(await preview()).toEqual({ status: 401, code: 'UNAUTHENTICATED' })
  expect(await planNow()).toBe('free')
})

it('a super admin can, only with two-step sign-in and a password just given, and a bad plan is 400', async () => {
  const id = newId()
  await db.insert(user).values({ id, email: 'ops@example.com', name: 'Ops', role: 'superadmin', emailVerified: true })
  signIn(id, { role: 'superadmin', twoFactorEnabled: false })
  expect(await changePlan()).toEqual({ status: 403, code: 'TWO_FACTOR_REQUIRED' })
  expect(await preview()).toEqual({ status: 403, code: 'TWO_FACTOR_REQUIRED' })
  signIn(id, { role: 'superadmin' })
  for (const name of ['Main', 'Annex']) await insertBranch(db, { id: `b-${name}`, name, timezone: 'Asia/Phnom_Penh', tenantId: CAFE })
  await db.update(branches).set({ createdAt: new Date('2026-01-01') }).where(eq(branches.id, 'b-Main'))
  expect(await preview()).toEqual({ status: 200, body: { branches: [{ id: 'b-Annex', name: 'Annex' }], staff: [] } })
  expect(await preview('plan=business&paidUntil=2099-12-31&extraBranches=1')).toEqual({ status: 200, body: { branches: [], staff: [] } })
  expect(await preview('plan=gold')).toEqual({ status: 400, code: 'VALIDATION_FAILED' })
  // Their open tab isn't enough: the password again, in the last 15 minutes (D246).
  const now = new Date()
  await db.insert(sessionTable).values({ id: `session-${id}`, token: newId(), userId: id, expiresAt: new Date(now.getTime() + 3600_000), createdAt: now, updatedAt: now })
  expect(await changePlan()).toEqual({ status: 403, code: 'CONFIRMATION_REQUIRED' })
  await db.update(sessionTable).set({ confirmedAt: new Date(now.getTime() - 16 * 60_000) })
  expect(await changePlan()).toEqual({ status: 403, code: 'CONFIRMATION_REQUIRED' })
  expect(await planNow()).toBe('free')
  await db.update(sessionTable).set({ confirmedAt: now })
  expect(await changePlan({ paidUntil: null })).toEqual({ status: 400, code: 'VALIDATION_FAILED' })
  expect(await planNow()).toBe('free')
  expect(await changePlan()).toEqual({ status: 200, code: 'ok' })
  expect(await planNow()).toBe('regular')
  expect(await changePlan()).toEqual({ status: 409, code: 'VERSION_CONFLICT' })
})
