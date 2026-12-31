import * as v from 'valibot'
import { beforeEach, describe, expect, it } from 'vitest'
import { apiContract } from '#shared/contracts/api'
import { createCafeRequestSchema } from '#shared/contracts/cafe-requests'
import type { Db } from '#server/utils/batch'
import { user } from '#server/db/tables'
import type { SessionUser } from '#server/features/identity'
import { getPlatformAccount, listPlatformAccounts, platformSession } from '#server/features/identity'
import { addOwner, transferOwner, approveCafeRequest, checkSlug, countCafeRequests, countTenants, createCafeRequest, createTenant, getCafeProfile, getCafeRequest, getOwnerAccount, getPlatformHealth, getPlatformOverview, getTenant, listAccountCafes, listCafeRequests, listMyCafeRequests, listPlatformActivity, listTenants, previewTenantPlan, rejectCafeRequest, searchOwnerAccounts, suspendTenant, updateTenantNotes, updateTenantPlan } from '#server/features/tenants'
import { expectOutput } from '#server/tests/support/contract'
import { createTestDb, ensureTenant, TEST_TENANT } from '#server/tests/support/db'

// The contract's output schemas (D291) checked against what the services really return, on a
// database built from the migrations. A procedure's output is validated on every response: a schema
// that refused a real answer would turn it into a 500, and one missing a field would drop it
// silently (unknown keys are stripped). So each answer must pass AND come out unchanged. Feature
// tests check their own answers the same way, where their data is (`expectOutput`).

let db: Db
const admin = { userId: 'superadmin-1', requestId: 'req-1' }
const page = { page: 1, pageSize: 20 }

async function account(email: string): Promise<SessionUser> {
  const id = crypto.randomUUID()
  await db.insert(user).values({ id, email, name: 'Bea Brown', emailVerified: true, role: 'customer', banned: false, isAnonymous: false })
  return { id, email, name: 'Bea Brown', emailVerified: true, role: 'customer', banned: false, isAnonymous: false }
}

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
})

describe('platform outputs match the contract', () => {
  it('cafes: list, counts, one, created, paused, notes, owners and addresses', async () => {
    const created = await createTenant(db, admin, { name: 'Brown Bean', slug: 'brown-bean', branchName: 'Bean Street', timezone: 'Asia/Phnom_Penh', owner: { kind: 'new', name: 'Bea Brown', email: 'bea@example.com' } }, crypto.randomUUID())
    const c = apiContract.platform.tenants
    expectOutput(c.create, created)
    const paused = await suspendTenant(db, admin, created.tenant.id, { version: created.tenant.version, reason: 'Unpaid' })
    expectOutput(c.suspend, paused)
    expectOutput(c.updateNotes, await updateTenantNotes(db, admin, created.tenant.id, { version: 0, contactName: 'Bea', contactPhone: '+85512345678', notes: 'Calls after 5' }))
    expectOutput(c.previewPlan, await previewTenantPlan(db, created.tenant.id, { plan: 'free', paidUntil: null, extraBranches: 0 }))
    expectOutput(c.updatePlan, await updateTenantPlan(db, admin, created.tenant.id, { version: 1, plan: 'business', paidUntil: '2027-12-31', extraBranches: 1, note: '$6.98 by KHQR' }))
    expectOutput(c.get, await getTenant(db, created.tenant.id))
    expectOutput(c.list, await listTenants(db, page))
    expectOutput(c.counts, await countTenants(db))
    expectOutput(c.slugAvailability, await checkSlug(db, 'brown-bean'))
    expectOutput(c.ownerCandidates.search, await searchOwnerAccounts(db, { search: 'bea' }))
    expectOutput(c.ownerCandidates.get, await getOwnerAccount(db, created.owner.id))
    const asked = { reason: 'Asked', owner: { kind: 'new' as const, name: 'Dara', email: 'dara@example.com' } }
    const added = await addOwner(db, admin, created.tenant.id, { version: paused.version, ...asked }, crypto.randomUUID())
    expectOutput(c.owners.add, added)
    const transferred = await transferOwner(db, admin, created.tenant.id, added.ownerId, { version: added.tenant.version, reason: 'Asked', owner: { ...asked.owner, email: 'sokha@example.com' } }, crypto.randomUUID())
    expectOutput(c.owners.transfer, transferred)
  })

  it('overview, activity and health', async () => {
    await createTenant(db, admin, { name: 'Brown Bean', slug: 'brown-bean', branchName: 'Bean Street', timezone: 'Asia/Phnom_Penh', owner: { kind: 'new', name: 'Bea Brown', email: 'bea@example.com' } }, crypto.randomUUID())
    expectOutput(apiContract.platform.overview.get, await getPlatformOverview(db, 'Asia/Phnom_Penh'))
    const activity = await listPlatformActivity(db, page, 'Asia/Phnom_Penh')
    expect(activity.items.length).toBeGreaterThan(0)
    expectOutput(apiContract.platform.activity.list, activity)
    expectOutput(apiContract.platform.health.get, await getPlatformHealth(db))
  })

  it('accounts and the console session', async () => {
    await createTenant(db, admin, { name: 'Brown Bean', slug: 'brown-bean', branchName: 'Bean Street', timezone: 'Asia/Phnom_Penh', owner: { kind: 'new', name: 'Bea Brown', email: 'bea@example.com' } }, crypto.randomUUID())
    const list = await listPlatformAccounts(db, page)
    expectOutput(apiContract.platform.accounts.list, list)
    expectOutput(apiContract.platform.accounts.get, await getPlatformAccount(db, list.items[0]!.id))
    expectOutput(apiContract.platform.session.get, platformSession({ id: 'superadmin-1', email: 'root@example.com', name: 'Root', role: 'superadmin', emailVerified: true, twoFactorEnabled: true } as SessionUser))
  })

  it('cafe requests: the applicant\'s and the console\'s, approved and rejected', async () => {
    const bea = await account('bea@example.com')
    // The decision names the super admin who made it (a foreign key to the account).
    await db.insert(user).values({ id: admin.userId, email: 'root@example.com', name: 'Root', emailVerified: true, role: 'superadmin', banned: false, isAnonymous: false })
    const ask = (slug: string) => v.parse(createCafeRequestSchema, { cafeName: 'Brown Bean', slug, branchName: 'Bean Street', timezone: 'Asia/Phnom_Penh', contactPhone: '+85512345678', note: null })
    const first = await createCafeRequest(db, bea, ask('brown-bean'), crypto.randomUUID())
    expectOutput(apiContract.cafeRequests.create, first)
    const rejected = await rejectCafeRequest(db, admin, first.id, { version: first.version, reason: 'Duplicate', message: null })
    expectOutput(apiContract.platform.cafeRequests.reject, rejected)
    const second = await createCafeRequest(db, bea, ask('bean-two'), crypto.randomUUID())
    expectOutput(apiContract.platform.cafeRequests.get, await getCafeRequest(db, second.id))
    expectOutput(apiContract.platform.cafeRequests.list, await listCafeRequests(db, page))
    expectOutput(apiContract.platform.cafeRequests.counts, await countCafeRequests(db))
    expectOutput(apiContract.platform.cafeRequests.approve, await approveCafeRequest(db, admin, second.id, { version: second.version }))
    expectOutput(apiContract.cafeRequests.mine, await listMyCafeRequests(db, bea))
  })

  it('an account\'s cafes and a cafe\'s profile', async () => {
    const created = await createTenant(db, admin, { name: 'Brown Bean', slug: 'brown-bean', branchName: 'Bean Street', timezone: 'Asia/Phnom_Penh', owner: { kind: 'new', name: 'Bea Brown', email: 'bea@example.com' } }, crypto.randomUUID())
    expectOutput(apiContract.cafes.profile, await getCafeProfile(db, 'brown-bean'))
    const owner = { id: created.owner.id, email: 'bea@example.com', name: 'Bea Brown', emailVerified: true, role: 'customer' } as SessionUser
    expectOutput(apiContract.cafes.mine, await listAccountCafes(db, owner))
  })
})
