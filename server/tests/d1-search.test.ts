import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { asc, count, eq, inArray, sql } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { getPlatformProxy } from 'wrangler'
import type { Actor } from '#server/features/identity'
import { createStaff, listStaff, seedFirstOwner } from '#server/features/identity/staff.service'
import { getPlatformAccount, listPlatformAccounts } from '#server/features/identity/accounts.service'
import { archiveCategory, createCategory, deleteCategory, getCategory } from '#server/features/menu/categories.service'
import { createItem, deleteItem, listItems } from '#server/features/menu/items.service'
import { addOwner, approveCafeRequest, createCafeRequest, createTenant, getPlatformHealth, getPlatformOverview, getTenant, listCafeRequests, listPlatformActivity, listTenants, removeOwner, seedTenant, updateTenantNotes, withdrawCafeRequest } from '#server/features/tenants'
import type { Db } from '#server/utils/batch'
import { deleteOldest, insertAll, requireCount, requireOneChange, runBatch, updateAtVersion, tryGuardedBatch } from '#server/utils/batch'
import { byId, byName, firstRow, hasAny, inTenant, nextPosition, readPage } from '#server/utils/query'
import { menuItemVariations, menuOptionSets, menuOptionValues, menuPromotions } from '#server/features/menu/menu.schema'
import { MAX_BRANCH_TABLES } from '#shared/contracts/branches'
import { createItemLook, createLook, deleteItemLook, deleteLook, getLayout, listItemLooks, listLooks, saveLayout, updateLook } from '#server/features/branches'
import { diningTables } from '#server/features/branches/branches.schema'
import { jsonBytes, largestLayout } from '#server/tests/support/layouts'
import { migrationFiles, addBranchStaff, createUser, ensureTenant, insertBranch, insertSoldLine, setPlan } from '#server/tests/support/db'
import type { StaffListQuery } from '#shared/contracts/staff'
import { auditEvents, branches, organization, user } from '#server/db/tables'
import { recordJobRun } from '#server/features/platform'
import { allowSupport, endSupport, getCafeSupport, openSupportVisit, supportActor } from '#server/features/support'
import { interleaved } from '#server/tests/support/interleave'
import { expectApiError } from '#server/tests/support/failure'
import { newId } from '#server/utils/ids'
import { workspaceRoles } from '#server/features/identity/identity.repository'
import { notificationDeliveries, notificationRules, orderReadyAlerts, telegramDestinations, telegramLinks } from '#server/features/notifications/notifications.schema'
import { marketingChannelLinks, marketingChannels, marketingPosts } from '#server/features/marketing/marketing.schema'
import { orders } from '#server/features/orders/orders.schema'
import { outboxMessages } from '#server/features/platform/platform.schema'
import { overviewRows } from '#server/features/notifications/notifications.repository'
import * as deliveryRepo from '#server/features/notifications/notifications.deliveries.repository'
import * as readyRepo from '#server/features/notifications/notifications.customers.repository'
import * as linkRepo from '#server/features/notifications/notifications.links.repository'
import * as channelLinkRepo from '#server/features/marketing/marketing.links.repository'
import * as postRepo from '#server/features/marketing/marketing.posts.repository'
import * as outboxRepo from '#server/features/platform/platform.outbox.repository'
import * as mediaRepo from '#server/features/media/media.repository'
import { mediaAssets, mediaObjectDeletions } from '#server/features/media/media.schema'
import * as supportRepo from '#server/features/support/support.repository'
import { supportGrants, supportVisits } from '#server/features/support/support.schema'
import * as usageRepo from '#server/features/assistant/assistant.repository'
import { listAuditEvents as auditRows } from '#server/features/platform/platform.audit.repository'

// Real D1 (workerd, through wrangler's platform proxy) with the app's Drizzle D1 adapter. The
// other server tests run on libsql, which accepts a LIKE pattern of 50,000 bytes where D1 refuses
// one over 50 ("LIKE or GLOB pattern too complex"), so only this file shows a search works there.

const migrations = fileURLToPath(new URL('../db/migrations/sqlite', import.meta.url))
const SLASH = String.fromCharCode(92)
const KHMER_17 = 'ក'.repeat(17)
const ASCII_49 = 'a'.repeat(30) + 'Name' + 'b'.repeat(15)
const SYMBOLS = `Half% _off_ ${SLASH} cafe`

let proxy: Awaited<ReturnType<typeof getPlatformProxy>>
let db: Db
let ours: string
let theirs: string
/** Our owner, and our cafe's leaf category. */
let ourOwner: Actor
let ourHot: string

beforeAll(async () => {
  proxy = await getPlatformProxy({ configPath: fileURLToPath(new URL('./support/d1-wrangler.json', import.meta.url)), persist: false })
  const d1 = (proxy.env as { DB: { prepare: (statement: string) => { run: () => Promise<unknown> } } }).DB
  for (const file of migrationFiles()) {
    for (const statement of readFileSync(`${migrations}/${file}`, 'utf8').split('--> statement-breakpoint')) {
      if (statement.trim()) await d1.prepare(statement).run()
    }
  }
  db = drizzle(d1 as never, { casing: 'snake_case' }) as unknown as Db
  ours = (await seedTenant(db, { name: 'Our cafe', slug: 'ours' })).id
  const admin = { userId: 'superadmin-1', requestId: 'req-1' }
  const other = await createTenant(db, admin, { name: 'Other cafe', slug: 'other', branchName: 'Main', timezone: 'Asia/Phnom_Penh', owner: { kind: 'new', name: 'Their owner', email: 'their@example.com' } }, crypto.randomUUID())
  theirs = other.tenant.id

  for (const name of [KHMER_17, ASCII_49, SYMBOLS, 'm'.repeat(80)]) {
    await createTenant(db, admin, { name, slug: `c-${Math.abs([...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) | 0, 7))}`, branchName: 'Main', timezone: 'Asia/Phnom_Penh', owner: { kind: 'new', name: 'Owner', email: `o${Math.abs([...name].reduce((h, c) => (h * 31 + c.codePointAt(0)!) | 0, 3))}@example.com` } }, crypto.randomUUID())
  }

  await setPlan(db, 'business', { tenantId: ours })
  const owner = await seedFirstOwner(db, ours, { name: 'Our owner', email: 'owner@example.com' })
  const actor: Actor = { userId: owner!.staff.id, tenantId: ours, role: 'owner' }
  for (const [i, name] of [KHMER_17, ASCII_49, SYMBOLS].entries()) await createStaff(db, actor, { name, email: `staff${i}@example.com`, admin: false, memberships: [] }, crypto.randomUUID())

  for (const tenantId of [ours, theirs]) {
    const itemActor: Actor = { ...actor, tenantId }
    const top = await createCategory(db, itemActor, { name: 'Drinks', description: '', parentId: null, availabilityRuleIds: [] })
    const sub = await createCategory(db, itemActor, { name: 'Hot', description: '', parentId: top.id, availabilityRuleIds: [] })
    if (tenantId === ours) [ourOwner, ourHot] = [itemActor, sub.id]
    for (const name of [KHMER_17, ASCII_49, SYMBOLS, 'm'.repeat(80)]) {
      await createItem(db, itemActor, { categoryId: sub.id, name, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 100, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
    }
  }
}, 120_000)

afterAll(async () => {
  await proxy?.dispose()
})

const searches = [KHMER_17, ASCII_49, ASCII_49.toUpperCase(), 'm'.repeat(80), 'm'.repeat(100), 'ក'.repeat(100), '%', '_', SLASH, '% _off_ ', '%'.repeat(25), SLASH.repeat(60), `${KHMER_17} `]

describe('searching on real D1', { timeout: 60_000, tags: ['slow'] }, () => {
  it('rejects a LIKE pattern over 50 bytes here (the control: what the old search sent)', async () => {
    const like = (pattern: string) => db.run(sql`select 1 where 'x' like ${pattern} escape ${sql.raw(`'${SLASH}'`)}`)
    const tooComplex = { cause: expect.objectContaining({ message: expect.stringMatching(/too complex/) }) }
    await expect(like(`%${ASCII_49}%`)).rejects.toMatchObject(tooComplex)
    await expect(like(`%${KHMER_17}%`)).rejects.toMatchObject(tooComplex)
    await expect(like(`%${'%'.repeat(25).replace(/%/g, `${SLASH}%`)}%`)).rejects.toMatchObject(tooComplex)
    await expect(like(`%${'a'.repeat(48)}%`)).resolves.toBeDefined()
  })

  it('lists items for every boundary search, matching what libsql returns, and only the cafe\'s own', async () => {
    const expected = new Map<string, string[]>([
      [KHMER_17, [KHMER_17]],
      [ASCII_49, [ASCII_49]],
      [ASCII_49.toUpperCase(), [ASCII_49]],
      ['m'.repeat(80), ['m'.repeat(80)]],
      ['%', [SYMBOLS]],
      ['_', [SYMBOLS]],
      [SLASH, [SYMBOLS]],
      ['% _off_ ', [SYMBOLS]],
    ])
    for (const search of searches) {
      const page = await listItems(db, ours, { page: 1, pageSize: 20, status: 'all', search })
      expect(page.items.map(i => i.name), search).toEqual(expected.get(search) ?? [])
      expect(page.total, search).toBe(page.items.length)
      // The page and its total are one batch: the category's name keeps its own column (D170, D194).
      expect(page.items.every(i => i.categoryName === 'Hot' && i.priceMinMinor === 100), search).toBe(true)
    }
  })

  it('deletes a never-ordered item with its versions by cascade, and refuses a sold one, also mid-batch (D200)', async () => {
    const draft = (name: string) => createItem(db, ourOwner, { categoryId: ourHot, name, description: '', imageId: null, optionSetIds: [], variations: [{ valueIds: [], priceMinor: 100, status: 'active' }], modifierGroups: [], availabilityRuleIds: [] })
    const versionsOf = async (itemId: string) => (await db.select({ n: count() }).from(menuItemVariations).where(eq(menuItemVariations.itemId, itemId)))[0]!.n
    const gone = await draft('Gone tea')
    expect(await versionsOf(gone.id)).toBe(1)
    await deleteItem(db, ourOwner, gone.id, { version: gone.version })
    expect(await versionsOf(gone.id)).toBe(0)

    const sold = await draft('Sold tea')
    await insertSoldLine(db, { itemId: sold.id }, ours)
    await expectApiError(() => deleteItem(db, ourOwner, sold.id, { version: sold.version }), 409, 'ITEM_HAS_HISTORY')
    const racing = await draft('Racing tea')
    await expectApiError(() => deleteItem(interleaved(db, () => insertSoldLine(db, { itemId: racing.id }, ours)), ourOwner, racing.id, { version: racing.version }), 409, 'ITEM_HAS_HISTORY')
    expect(await versionsOf(racing.id)).toBe(1)
  })

  it('deletes an empty archived category, and refuses a main one whose archived subcategory remains (D200)', async () => {
    const main = await createCategory(db, ourOwner, { name: 'Gone main', description: '', parentId: null, availabilityRuleIds: [] })
    await createCategory(db, ourOwner, { name: 'Gone sub', description: '', parentId: main.id, availabilityRuleIds: [] })
    const archived = await archiveCategory(db, ourOwner, main.id, { version: main.version })
    expect(archived.deleteBlocker).toBe('subcategories')
    await expectApiError(() => deleteCategory(db, ourOwner, main.id, { version: archived.version }), 409, 'CATEGORY_HAS_HISTORY')
    const empty = await createCategory(db, ourOwner, { name: 'Empty', description: '', parentId: null, availabilityRuleIds: [] })
    const gone = await archiveCategory(db, ourOwner, empty.id, { version: empty.version })
    await deleteCategory(db, ourOwner, empty.id, { version: gone.version })
    await expectApiError(() => getCategory(db, ours, empty.id), 404, 'NOT_FOUND')
  })

  it('lists people for every boundary search', async () => {
    const expected = new Map<string, string[]>([[KHMER_17, [KHMER_17]], [ASCII_49, [ASCII_49]], [ASCII_49.toUpperCase(), [ASCII_49]], ['%', [SYMBOLS]], ['_', [SYMBOLS]], [SLASH, [SYMBOLS]], ['% _off_ ', [SYMBOLS]]])
    const actor: Actor = { userId: 'x', tenantId: ours, role: 'owner' }
    for (const search of searches) {
      const page = await listStaff(db, actor, { page: 1, pageSize: 20, search })
      expect(page.items.map(s => s.name), search).toEqual(expected.get(search) ?? [])
      expect(page.total, search).toBe(page.items.length)
    }
    // The other cafe has none of these people.
    expect((await listStaff(db, { ...actor, tenantId: theirs }, { page: 1, pageSize: 20, search: ASCII_49 })).total).toBe(0)
  })

  it('lists the platform\'s accounts for every boundary search and by kind (P1, D187)', async () => {
    const expected = new Map<string, string[]>([[KHMER_17, [KHMER_17]], [ASCII_49, [ASCII_49]], [ASCII_49.toUpperCase(), [ASCII_49]], ['%', [SYMBOLS]], ['_', [SYMBOLS]], [SLASH, [SYMBOLS]], ['% _off_ ', [SYMBOLS]]])
    for (const search of searches) {
      const page = await listPlatformAccounts(db, { page: 1, pageSize: 20, search })
      expect(page.items.map(a => a.name), search).toEqual(expected.get(search) ?? [])
      expect(page.total, search).toBe(page.items.length)
    }
    const owners = await listPlatformAccounts(db, { page: 1, pageSize: 100, kind: 'owner' })
    expect(owners.items.map(a => a.name)).toEqual(expect.arrayContaining(['Our owner', 'Their owner']))
    expect((await listPlatformAccounts(db, { page: 1, pageSize: 100, kind: 'staff' })).items.map(a => a.name).sort()).toEqual([KHMER_17, ASCII_49, SYMBOLS].sort())
    expect((await listPlatformAccounts(db, { page: 1, pageSize: 100, kind: 'superadmin' })).total).toBe(0)
    const ours = owners.items.find(a => a.name === 'Our owner')!
    expect((await getPlatformAccount(db, ours.id)).cafes).toEqual([expect.objectContaining({ name: 'Our cafe', role: 'owner', onlyActiveOwner: true })])
  })

  it('lists people by role and branch from the cafe memberships, once each, without scanning users', async () => {
    const d1 = (proxy.env as { DB: { prepare: (statement: string) => { bind: (...values: unknown[]) => { all: () => Promise<{ results: Record<string, unknown>[] }> } } } }).DB
    const seen: { sql: string, params: unknown[] }[] = []
    const logged = drizzle(d1 as never, { casing: 'snake_case', logger: { logQuery: (statement, params) => void seen.push({ sql: statement, params }) } }) as unknown as Db
    // The D1 driver also omits batch statements from the logger (D194).
    const batch = logged.batch.bind(logged)
    logged.batch = ((items) => {
      for (const item of items) {
        seen.push((item as unknown as { toSQL: () => { sql: string, params: unknown[] } }).toSQL())
      }
      return batch(items)
    }) as typeof logged.batch
    const [riverside, airport] = [newId(), newId()]
    await db.insert(branches).values([{ id: riverside, tenantId: ours, name: 'Riverside', timezone: 'Asia/Phnom_Penh', status: 'active', createdAt: new Date() }, { id: airport, tenantId: ours, name: 'Airport', timezone: 'Asia/Phnom_Penh', status: 'archived', createdAt: new Date() }])
    const ownerId = (await listStaff(db, { userId: 'x', tenantId: ours, role: 'owner' }, { page: 1, pageSize: 20, search: 'owner@example.com' })).items[0]!.id
    const actor: Actor = { userId: ownerId, tenantId: ours, role: 'owner' }
    await createStaff(db, actor, { name: 'Dara Lead', email: 'dara@example.com', admin: false, memberships: [{ branchId: riverside, role: 'manager' }] }, crypto.randomUUID())
    // Archived since: the person keeps their row at the second branch.
    const dara = (await listStaff(db, actor, { page: 1, pageSize: 20, search: 'dara@' })).items[0]!
    await db.run(sql`insert into branch_staff (tenant_id, branch_id, user_id, role) values (${ours}, ${airport}, ${dara.id}, 'staff')`)
    const queries: [Partial<StaffListQuery>, string[]][] = [
      [{ role: 'admin' }, ['Our owner']],
      [{ role: 'manager' }, ['Dara Lead']],
      [{ role: 'staff' }, ['Dara Lead']],
      [{ branchId: riverside }, ['Dara Lead']],
      [{ branchId: airport }, ['Dara Lead']],
      [{ branchId: riverside, role: 'staff' }, []],
      [{ branchId: airport, role: 'staff', search: 'LEAD' }, ['Dara Lead']],
      [{ role: 'admin', branchId: riverside }, []],
    ]
    for (const [query, names] of queries) {
      seen.length = 0
      const page = await listStaff(logged, actor, { page: 1, pageSize: 20, ...query })
      expect(page.items.map(s => s.name), JSON.stringify(query)).toEqual(names)
      expect(page.total, JSON.stringify(query)).toBe(names.length)
      const reads = seen.filter(s => /from "user"/.test(s.sql))
      // The page and the count; and who hasn't confirmed their email, of the people made here.
      expect(reads).toHaveLength(names.length ? 3 : 2)
      for (const read of reads) {
        const plan = (await d1.prepare(`explain query plan ${read.sql}`).bind(...read.params).all()).results.map(r => String(r.detail))
        expect(plan.filter(d => /^SCAN (user|audit_events)\b/.test(d)), `${JSON.stringify(query)}: ${plan.join(' | ')}`).toEqual([])
      }
    }
    // The other cafe sees none of them.
    const theirActor: Actor = { ...actor, tenantId: theirs }
    for (const query of [{ role: 'manager' }, { role: 'staff' }, { branchId: riverside }, { branchId: airport }, { search: 'dara' }] as Partial<StaffListQuery>[]) {
      expect((await listStaff(db, theirActor, { page: 1, pageSize: 20, ...query })).total, JSON.stringify(query)).toBe(0)
    }
  })

  it('lists cafes for every boundary search, by name or address', async () => {
    const expected = new Map<string, number>([[KHMER_17, 1], [ASCII_49, 1], [ASCII_49.toUpperCase(), 1], ['m'.repeat(80), 1], ['%', 1], ['_', 1], [SLASH, 1], ['% _off_ ', 1]])
    for (const search of searches) {
      const page = await listTenants(db, { page: 1, pageSize: 20, search })
      expect(page.total, search).toBe(expected.get(search) ?? 0)
      expect(page.items, search).toHaveLength(expected.get(search) ?? 0)
    }
  })

  it('ignores the zero-width spaces Khmer keyboards add, in the name and in the search (D183, D338)', async () => {
    const [one, two] = ['កាហ្វេ', 'ទឹកដោះគោ']
    const named = (name: string) => db.update(organization).set({ name }).where(eq(organization.id, theirs))
    const found = async (search: string) => (await listTenants(db, { page: 1, pageSize: 20, search })).items.map(t => t.id)
    try {
      for (const name of [`${one}\u200B${two}`, `\uFEFF${one}${two}`, `${one}${two}`]) {
        await named(name)
        for (const search of [`${one}${two}`, `${one}\u200B${two}`, `${one}\uFEFF${two}\u200B`]) expect(await found(search), JSON.stringify([name, search])).toEqual([theirs])
      }
      // The joiners stay: they change what some Khmer text and emoji are.
      await named(`${one}\u200D${two}`)
      expect(await found(`${one}${two}`)).toEqual([])
    }
    finally {
      await named('Other cafe')
    }
  })

  it('lists cafe requests for every boundary search, and approves one in a guarded batch (D288)', async () => {
    const applicants = [KHMER_17, ASCII_49, SYMBOLS, 'm'.repeat(80)]
    const requests: string[] = []
    for (const [i, name] of applicants.entries()) {
      const id = newId()
      await db.insert(user).values({ id, email: `applicant${i}@example.com`, name: `Applicant ${i}`, emailVerified: true, role: 'customer' })
      const session = { id, email: `applicant${i}@example.com`, emailVerified: true, role: 'customer', banned: false, isAnonymous: false }
      requests.push((await createCafeRequest(db, session, { cafeName: name, slug: `req-${i}`, branchName: 'Main', timezone: 'Asia/Phnom_Penh', contactPhone: '+85512345678', note: null }, crypto.randomUUID())).id)
      if (i === 3) await withdrawCafeRequest(db, session, requests[i]!, { version: 1 })
    }
    const expected = new Map<string, number>([[KHMER_17, 1], [ASCII_49, 1], [ASCII_49.toUpperCase(), 1], ['m'.repeat(80), 1], ['%', 1], ['_', 1], [SLASH, 1], ['% _off_ ', 1]])
    for (const search of searches) {
      const page = await listCafeRequests(db, { page: 1, pageSize: 20, search })
      expect(page.total, search).toBe(expected.get(search) ?? 0)
      expect(page.items, search).toHaveLength(expected.get(search) ?? 0)
    }
    // Pending first, each with its applicant's name from the join.
    const all = await listCafeRequests(db, { page: 1, pageSize: 20 })
    expect(all.items.map(r => r.status)).toEqual(['pending', 'pending', 'pending', 'withdrawn'])
    expect(all.items.every(r => r.applicant.name?.startsWith('Applicant'))).toBe(true)

    // Approval on D1: the cafe and the decision in one batch; a second approval at the old version changes nothing.
    await db.insert(user).values({ id: 'superadmin-1', email: 'super@example.com', name: 'Super', emailVerified: true, role: 'superadmin' }).onConflictDoNothing()
    const { tenant, request } = await approveCafeRequest(db, { userId: 'superadmin-1' }, requests[0]!, { version: 1 })
    expect(request).toMatchObject({ status: 'approved', cafe: { id: tenant.id, slug: 'req-0' } })
    await expectApiError(() => approveCafeRequest(db, { userId: 'superadmin-1' }, requests[0]!, { version: 1 }), 409, 'INVALID_STATE')
    expect((await listTenants(db, { page: 1, pageSize: 20, search: 'req-0' })).total).toBe(1)
  })

  it('changes owners and notes in one batch with their guards, and finds cafes without an active owner (P2, D189)', async () => {
    const admin = { userId: 'superadmin-1' }
    const cafe = await getTenant(db, theirs)
    const first = cafe.owners[0]!
    const added = await addOwner(db, admin, theirs, { version: cafe.version, reason: 'Asked', owner: { kind: 'new', name: 'Second owner', email: 'second@example.com' } }, crypto.randomUUID())
    const second = added.tenant.owners.find(owner => owner.email === 'second@example.com')!
    // The second owner banned while the first is removed: the last-owner guard stops the batch on D1.
    const racing = interleaved(db, () => db.update(user).set({ banned: true }).where(eq(user.id, second.id)))
    await expectApiError(() => removeOwner(racing, admin, theirs, first.id, { version: added.tenant.version, reason: 'Left' }), 409, 'LAST_OWNER')
    expect((await getTenant(db, theirs)).owners.map(owner => owner.id).sort()).toEqual([first.id, second.id].sort())
    expect((await listTenants(db, { page: 1, pageSize: 20, owner: 'none' })).items.map(t => t.id)).toEqual([])
    await db.update(user).set({ banned: true }).where(eq(user.id, first.id))
    expect((await listTenants(db, { page: 1, pageSize: 20, owner: 'none' })).items.map(t => t.id)).toEqual([theirs])

    const notes = await updateTenantNotes(db, admin, theirs, { version: 0, contactName: 'Bea', contactPhone: '+85512345678', notes: null })
    expect(notes.notes).toMatchObject({ contactName: 'Bea', version: 1 })
    await expectApiError(() => updateTenantNotes(db, admin, theirs, { version: 0, contactName: 'Late', contactPhone: null, notes: null }), 409, 'VERSION_CONFLICT')
    expect((await getTenant(db, ours)).notes.version).toBe(0)
  })

  it('reads the Overview and the platform\'s Activity, only its own rows, filtered by cafe and date (P3, D191)', async () => {
    const overview = await getPlatformOverview(db, 'Asia/Phnom_Penh')
    expect(overview.cafes.active).toBeGreaterThan(1)
    expect(overview.noActiveOwner).toBe(1)
    const activity = await listPlatformActivity(db, { page: 1, pageSize: 100 }, 'Asia/Phnom_Penh')
    expect(activity.items.every(entry => entry.action.startsWith('tenant.') || entry.action.startsWith('platform.'))).toBe(true)
    expect(activity.items.map(entry => entry.action)).toContain('tenant.owner.add')
    expect(activity.items.map(entry => entry.action)).not.toContain('staff.create')
    const theirsOnly = await listPlatformActivity(db, { page: 1, pageSize: 100, tenantId: theirs, from: '2000-01-01', to: '2999-12-31' }, 'Asia/Phnom_Penh')
    expect(theirsOnly.items.length).toBeGreaterThan(0)
    expect(theirsOnly.items.every(entry => entry.cafe?.id === theirs)).toBe(true)
  })

  it('reads System health and records job runs, the 5-minute success throttle included (P4, D192)', async () => {
    const at = new Date()
    await recordJobRun(db, 'platform:deliver-outbox', 'success', at)
    await recordJobRun(db, 'platform:deliver-outbox', 'success', new Date(at.getTime() + 60_000))
    await recordJobRun(db, 'orders:expire-unpaid', 'failure', at)
    const health = await getPlatformHealth(db)
    const jobs = new Map(health.jobs.map(job => [job.job, job]))
    expect(jobs.get('platform:deliver-outbox')).toMatchObject({ state: 'ok', lastSuccessAt: at.toISOString() })
    expect(jobs.get('orders:expire-unpaid')).toMatchObject({ state: 'failing', failuresInARow: 1 })
    expect(health.outbox.groups.every(group => typeof group.kind === 'string')).toBe(true)
  })

  it('guards support grants and code attempts in D1 and only opens read-only visits (P5, D193)', async () => {
    const admin = { userId: 'superadmin-1', requestId: 'req-1' }
    const { id: ownerId } = await createUser(db, 'owner-d1@example.com')
    await addOwner(db, admin, ours, { version: (await getTenant(db, ours)).version, reason: 'Second owner', owner: { kind: 'existing', userId: ownerId } }, crypto.randomUUID())
    const owner = { userId: ownerId, tenantId: ours, role: 'owner' as const }
    const visitor = { userId: 'super-d1', sessionId: 'session-d1' }
    const ops = { id: visitor.userId, email: 'ops-d1@example.com', name: 'Ops', role: 'superadmin', twoFactorEnabled: true }
    await db.insert(user).values(ops)
    const { active } = await allowSupport(db, owner)
    await expectApiError(() => allowSupport(db, owner), 409, 'SUPPORT_ALREADY_ALLOWED')
    await openSupportVisit(db, visitor, ours, async () => true)
    const request = { user: { ...ops, emailVerified: true }, sessionId: visitor.sessionId, tenantId: ours, method: 'GET', path: '/api/c/ours/admin/menu/items' }
    expect(await supportActor(db, request, { menu: ['read'] })).toMatchObject({ role: 'support' })
    await expectApiError(() => supportActor(db, { ...request, method: 'POST' }, { menu: ['write'] }), 403, 'SUPPORT_READ_ONLY')
    expect(await supportActor(db, { ...request, tenantId: theirs }, { menu: ['read'] })).toBeUndefined()
    const checks = await Promise.allSettled(Array.from({ length: 6 }, () => openSupportVisit(db, visitor, ours, async () => false)))
    expect(checks.map(check => check.status === 'rejected' ? check.reason.statusCode : null).sort()).toEqual([422, 422, 422, 422, 422, 429])
    await endSupport(db, owner, active!.id)
    expect(await supportActor(db, request, { menu: ['read'] })).toBeUndefined()

    // What ends with the ownership (D319): the set-based statements and their audit rows, on real D1.
    const { active: second } = await allowSupport(db, owner, new Date(Date.now() + 1000))
    const chatId = newId()
    await db.insert(telegramDestinations).values({ id: chatId, tenantId: ours, chatId: 'owner-d1', kind: 'private', title: 'Owner', connectedBy: ownerId })
    await removeOwner(db, admin, ours, ownerId, { version: (await getTenant(db, ours)).version, reason: 'Left' })
    expect((await getCafeSupport(db, ours)).history.find(grant => grant.id === second!.id)).toMatchObject({ active: false, endedBy: { id: admin.userId } })
    expect(await db.select({ status: telegramDestinations.status }).from(telegramDestinations).where(eq(telegramDestinations.id, chatId))).toEqual([{ status: 'disconnected' }])
    const ended = await db.select({ action: auditEvents.action, tenantId: auditEvents.tenantId }).from(auditEvents).where(inArray(auditEvents.targetId, [second!.id, chatId]))
    expect(ended.map(row => `${row.action} ${row.tenantId === ours}`).toSorted()).toEqual(['notifications.telegram.disconnect true', 'support.end true', 'support.grant true'])
  })

  it('runs the repository building blocks: a page and its total in one batch, versioned writes and $count guards (D194)', async () => {
    const at = new Date()
    const stale = () => new Error('stale')
    const sets = ['Zeta', 'alpha', 'Beta'].map((name, i) => ({ id: newId(), tenantId: ours, name, createdAt: at, updatedAt: at, sortOrder: i }))
    await runBatch(db, insertAll(db, menuOptionSets, [...sets.map(({ sortOrder: _, ...set }) => set), { id: newId(), tenantId: theirs, name: 'Theirs', createdAt: at, updatedAt: at }]), stale)
    const mine = inTenant(menuOptionSets, ours, inArray(menuOptionSets.id, sets.map(set => set.id)))
    const columns = { id: menuOptionSets.id, name: menuOptionSets.name, version: menuOptionSets.version }

    const read = (page: number) => readPage(db, db.select(columns).from(menuOptionSets).where(mine).orderBy(byName(menuOptionSets.name), asc(menuOptionSets.id)).$dynamic(),
      db.select({ total: count() }).from(menuOptionSets).where(mine), { page, pageSize: 2 })
    expect(await read(1)).toMatchObject({ total: 3, rows: [{ name: 'alpha', version: 1 }, { name: 'Beta', version: 1 }] })
    expect(await read(2)).toMatchObject({ total: 3, rows: [{ name: 'Zeta' }] })
    expect(await firstRow(db.select(columns).from(menuOptionSets).where(byId(menuOptionSets, ours, sets[0]!.id)))).toMatchObject({ name: 'Zeta' })
    expect(await hasAny(db, menuOptionSets, inTenant(menuOptionSets, theirs, eq(menuOptionSets.name, 'Theirs')))).toBe(true)
    expect(await db.$count(menuOptionSets, mine)).toBe(3)

    // 60 values of 9 columns: several statements under D1's 100 parameters, in one batch.
    const values = Array.from({ length: 60 }, (_, i) => ({ id: newId(), tenantId: ours, setId: sets[1]!.id, name: `Value ${i}`, sortOrder: i + 1, createdAt: at, updatedAt: at }))
    await runBatch(db, insertAll(db, menuOptionValues, values), stale)
    expect(await nextPosition(db, menuOptionValues, menuOptionValues.sortOrder, inTenant(menuOptionValues, ours, eq(menuOptionValues.setId, sets[1]!.id)))).toBe(61)
    expect(await deleteOldest(db, menuOptionValues, menuOptionValues.id, inTenant(menuOptionValues, ours, eq(menuOptionValues.setId, sets[1]!.id)), [asc(menuOptionValues.sortOrder)], 50)).toBe(50)

    const key = { tenantId: ours, id: sets[2]!.id, version: 1 }
    await runBatch(db, [updateAtVersion(db, menuOptionSets, key, { name: 'Beta 2' }), requireOneChange(db), requireCount(db, db.$count(menuOptionSets, mine), 3)], stale)
    await expect(runBatch(db, [updateAtVersion(db, menuOptionSets, key, { name: 'Stale' }), requireOneChange(db)], stale)).rejects.toThrow('stale')
    await expect(runBatch(db, [updateAtVersion(db, menuOptionSets, { ...key, version: 2 }, { name: 'Counted' }), requireCount(db, db.$count(menuOptionSets, mine), 4)], stale)).rejects.toThrow('stale')
    expect(await firstRow(db.select(columns).from(menuOptionSets).where(byId(menuOptionSets, ours, sets[2]!.id)))).toMatchObject({ name: 'Beta 2', version: 2 })
  })
  it('reads an account\'s roles across two cafes in a joined batch, excluding other accounts and archived branches (D194)', async () => {
    const person = await createUser(db, 'workspace-person@example.com', 'Person')
    const stranger = await createUser(db, 'workspace-stranger@example.com', 'Stranger')
    for (const [tenantId, role] of [[ours, 'staff'], [theirs, 'manager']] as const) {
      const branchId = newId()
      await insertBranch(db, { id: branchId, tenantId, name: 'Workspace branch', timezone: 'Asia/Phnom_Penh' })
      await addBranchStaff(db, branchId, person.id, role, tenantId)
      await addBranchStaff(db, branchId, stranger.id, 'manager', tenantId)
    }
    const archived = newId()
    await insertBranch(db, { id: archived, tenantId: ours, name: 'Closed', timezone: 'Asia/Phnom_Penh', status: 'archived' })
    await addBranchStaff(db, archived, person.id, 'manager', ours)
    const result = await workspaceRoles(db, person.id)
    expect(result.memberships).toEqual(expect.arrayContaining([{ tenantId: ours, role: 'member' }, { tenantId: theirs, role: 'member' }]))
    expect(result.memberships).toHaveLength(2)
    expect(result.staff).toEqual(expect.arrayContaining([{ tenantId: ours, role: 'staff' }, { tenantId: theirs, role: 'manager' }]))
    expect(result.staff).toHaveLength(2)
  })
})

it('runs the message snapshot, shared connect codes and all four token queues on real D1 (D194)', async () => {
  const now = new Date('2026-10-20T03:00:00Z')
  const until = new Date(now.getTime() + 60_000)
  const person = await createUser(db, 'messages-d1@example.com', 'Messages owner')
  const id = 'd194-messages'
  await insertBranch(db, { id, tenantId: ours, name: 'Messages', timezone: 'Asia/Phnom_Penh' })
  await db.batch([
    db.insert(telegramDestinations).values({ id, tenantId: ours, kind: 'group', chatId: id, title: 'Messages group', connectedBy: person.id, connectedAt: now }),
    db.insert(notificationRules).values({ tenantId: ours, kind: 'closing_summary', destinationId: id, attachCsv: true }),
    db.insert(notificationDeliveries).values({ id, tenantId: ours, kind: 'closing_summary', destinationId: id, dedupeKey: id, subject: id, message: { html: 'Hello' }, nextAttemptAt: now }),
    db.insert(telegramLinks).values({ id, tenantId: ours, kind: 'group', codeHash: id, createdBy: person.id, expiresAt: until }),
    db.insert(marketingChannelLinks).values({ id, tenantId: ours, codeHash: id, createdBy: person.id, expiresAt: until }),
    db.insert(marketingChannels).values({ id, tenantId: ours, kind: 'telegram_channel', externalId: id, title: 'News', connectedAt: now }),
    db.insert(menuPromotions).values({ id, tenantId: ours, name: 'News', discountKind: 'percent', percent: 10, scope: 'menu', startsOn: '2026-10-20' }),
    db.insert(marketingPosts).values({ id, tenantId: ours, promotionId: id, channelId: id, caption: 'News', message: { html: 'News', button: { text: 'Menu', url: 'https://example.com' } }, scheduledAt: now, nextAttemptAt: now }),
    db.insert(orders).values({ id, tenantId: ours, branchId: id, customerId: person.id, businessDate: '2026-10-20', pickupNumber: 1, orderType: 'pickup', subtotalMinor: 100, totalMinor: 100, placedAt: now, paymentDueAt: until }),
    db.insert(orderReadyAlerts).values({ orderId: id, tenantId: ours, codeHash: id, linkExpiresAt: until, chatId: 'chat', subscriptionId: 'sub', retryAt: now }),
    db.insert(outboxMessages).values({ id, tenantId: ours, kind: 'orders.ready', payload: { orderId: id }, nextAttemptAt: now }),
  ])
  expect(await overviewRows(db, ours)).toEqual({
    destinations: [expect.objectContaining({ id, tenantId: ours, title: 'Messages group', connectedByName: 'Messages owner', connectedAt: now })],
    rules: [{ kind: 'closing_summary', destinationId: id, attachCsv: true }],
  })
  expect(await overviewRows(db, theirs)).toEqual({ destinations: [], rules: [] })
  for (const repo of [linkRepo, channelLinkRepo]) {
    expect(await tryGuardedBatch(db, [repo.advanceLinkStatement(db, theirs, id, ['waiting'], { status: 'confirm' }, now), requireOneChange(db)])).toBe(false)
    expect(await tryGuardedBatch(db, [repo.advanceLinkStatement(db, ours, id, ['waiting'], { status: 'confirm' }, until), requireOneChange(db)])).toBe(false)
    expect(await tryGuardedBatch(db, [repo.advanceLinkStatement(db, ours, id, ['waiting'], { status: 'confirm' }, now), requireOneChange(db)])).toBe(true)
  }
  expect(await deliveryRepo.claimDelivery(db, theirs, id, until, now)).toBeUndefined()
  const delivery = (await deliveryRepo.claimDelivery(db, ours, id, until, now))!
  expect(delivery).toMatchObject({ attempts: 1, nextAttemptAt: until, message: { html: 'Hello' } })
  expect(await deliveryRepo.markFailed(db, ours, id, 'stale', 'failed')).toBe(false)
  expect(await deliveryRepo.markFailed(db, ours, id, delivery.claimToken, 'failed')).toBe(true)
  const post = (await postRepo.claimPost(db, ours, id, until, now))!
  expect(post).toMatchObject({ attempts: 1, version: 2, nextAttemptAt: until })
  expect(await postRepo.settlePost(db, theirs, id, post.claimToken, { status: 'sent' })).toBe(false)
  expect(await postRepo.settlePost(db, ours, id, post.claimToken, { status: 'sent' })).toBe(true)
  const ready = (await readyRepo.claimOrderReady(db, ours, id, until, now))!
  expect(await readyRepo.claimOrderReady(db, ours, id, until, now)).toBeUndefined()
  expect(await readyRepo.markOrderReadyComplete(db, { ...ready, claimToken: 'stale' }, now)).toBe(false)
  expect(await readyRepo.markOrderReadyComplete(db, ready, now)).toBe(true)
  const outbox = (await outboxRepo.claimMessage(db, id, until, now))!
  expect(outbox.attempts).toBe(1)
  expect(await outboxRepo.claimMessage(db, id, until, now)).toBeUndefined()
  expect(await outboxRepo.markSent(db, id, 'stale', now)).toBe(false)
  expect(await outboxRepo.markSent(db, id, outbox.claimToken, now)).toBe(true)
}, 60_000)

it('maps media/support snapshots and typed expiry/quota guards on real D1 (D194 step 7)', async () => {
  const now = new Date('2026-10-21T03:00:00Z')
  const old = new Date(now.getTime() - 2 * 86400_000)
  const until = new Date(now.getTime() + 60_000)
  const owner = await createUser(db, 'remaining-d1@example.com', 'Remaining owner')
  const edit = { focus: { x: 0.5, y: 0.5 }, card: { zoom: 1, x: 0.5, y: 0.5, adjusted: false }, detail: { zoom: 1, x: 0.5, y: 0.5, adjusted: false }, fill: '#ffffff' }
  const a = 'd194-step7-a'
  const b = 'd194-step7-b'
  for (const tenantId of [a, b]) {
    await ensureTenant(db, tenantId)
    await db.batch([
      db.insert(mediaAssets).values({ id: tenantId, tenantId, objectKey: `${tenantId}/source`, mimeType: 'image/webp', byteSize: 17, sha256: 'a'.repeat(64), edit, stateChangedAt: old }),
      db.insert(mediaAssets).values({ id: `${tenantId}-card`, tenantId, parentId: tenantId, objectKey: `${tenantId}/card`, variant: 'card', mimeType: 'image/webp', byteSize: 5, sha256: 'b'.repeat(64) }),
      db.insert(supportGrants).values({ id: tenantId, tenantId, grantedBy: owner.id, grantedAt: now, expiresAt: until }),
      db.insert(supportVisits).values({ id: tenantId, tenantId, grantId: tenantId, userId: owner.id, sessionId: 'remaining-session', openedAt: now, expiresAt: until }),
      ...usageRepo.reserveUsageStatements(db, { id: tenantId, tenantId, userId: owner.id, day: '2026-10-21', feature: 'chat', provider: 'openai', model: 'test', at: now }, 1),
    ])
  }
  const images = await mediaRepo.imageRows(db, a, [a, b])
  expect(images.assets).toMatchObject([{ id: a, edit, stateChangedAt: old }])
  expect(images.variants).toEqual([{ parentId: a, variant: 'card', objectKey: `${a}/card` }])
  const history = await supportRepo.historyRows(db, a, 10)
  expect(history.grants).toMatchObject([{ id: a, grantedAt: now, expiresAt: until }])
  expect(history.visits).toMatchObject([{ id: a, grantId: a, openedAt: now, closedAt: null }])
  expect(await tryGuardedBatch(db, [supportRepo.requireGrantActive(db, a, b, now)])).toBe(false)
  expect(await tryGuardedBatch(db, [supportRepo.requireGrantActive(db, a, a, until)])).toBe(false)
  expect(await tryGuardedBatch(db, [supportRepo.requireNoActiveGrant(db, a, until)])).toBe(true)
  const excess = usageRepo.reserveUsageStatements(db, { id: 'step7-excess', tenantId: a, userId: owner.id, day: '2026-10-21', feature: 'chat', provider: 'openai', model: 'test', at: now }, 1)
  expect(await tryGuardedBatch(db, [excess[0]!, ...excess.slice(1)])).toBe(false)
  await db.batch([usageRepo.finishUsageStatement(db, a, b, { outcome: 'ok', inputTokens: 5, outputTokens: 2, cachedInputTokens: null })])
  expect(await usageRepo.countUsage(db, b, owner.id, '2026-10-21')).toBe(1)
  expect(await tryGuardedBatch(db, [mediaRepo.queueExpiredAssetObjectsStatement(db, a, b, now), mediaRepo.deleteExpiredAssetStatement(db, a, b, now), requireOneChange(db)])).toBe(false)
  expect(await tryGuardedBatch(db, [mediaRepo.queueExpiredAssetObjectsStatement(db, a, a, now), mediaRepo.deleteExpiredAssetStatement(db, a, a, now), requireOneChange(db)])).toBe(true)
  expect((await db.select().from(mediaObjectDeletions)).filter(row => row.tenantId === a).map(row => row.objectKey).sort()).toEqual([`${a}/card`, `${a}/source`])
  const actions = [...Array.from({ length: 201 }, (_, i) => `unknown-${i}`), 'tenant.create']
  const page = await auditRows(db, { actions, limit: 1, offset: 0 })
  expect(page.total).toBeGreaterThan(0)
  expect(page.rows).toMatchObject([{ action: 'tenant.create', at: expect.any(Date) }])
}, 60_000)

describe('the shop layout on real D1 (D273)', { timeout: 60_000, tags: ['slow'] }, () => {
  it('saves the largest layout: one statement per full floor, every table placed, the guards in D1\'s batch', async () => {
    const branchId = newId()
    await insertBranch(db, { id: branchId, name: 'Shophouse', timezone: 'Asia/Phnom_Penh', tenantId: ours })
    const owner: Actor = { ...ourOwner, userId: (await createUser(db)).id }
    const tables = Array.from({ length: MAX_BRANCH_TABLES }, (_, n) => ({ id: newId(), tenantId: ours, branchId, label: `T${n}`, qrTokenHash: newId() }))
    await db.batch(insertAll(db, diningTables, tables) as [never])
    const input = largestLayout(tables.map(table => table.id))
    expect(jsonBytes(input.layout.floors[0]!)).toBeGreaterThan(60_000)
    const saved = await saveLayout(db, owner, branchId, input)
    expect(saved.floors).toEqual(input.layout.floors)
    expect(saved.placements).toHaveLength(MAX_BRANCH_TABLES)
    expect(await getLayout(db, ours, branchId)).toEqual(saved)
    // A stale save and a table archived meanwhile are refused by D1's batch, writing nothing.
    await expectApiError(() => saveLayout(db, owner, branchId, input), 409, 'VERSION_CONFLICT')
    await db.update(diningTables).set({ status: 'archived' }).where(eq(diningTables.id, tables[7]!.id))
    await expectApiError(() => saveLayout(db, owner, branchId, { ...input, version: 1 }), 409, 'LAYOUT_TABLE_UNAVAILABLE', ['layout.placements.7.tableId'])
    expect((await getLayout(db, ours, branchId)).version).toBe(1)
  })

  it('custom looks (step 3a): D1 refuses a name clash, a look deleted under a save, and a look in use', async () => {
    const branchId = newId()
    await insertBranch(db, { id: branchId, name: 'Look lab', timezone: 'Asia/Phnom_Penh', tenantId: ours })
    const owner: Actor = { ...ourOwner, userId: (await createUser(db)).id }
    const tableId = newId()
    await db.insert(diningTables).values({ id: tableId, tenantId: ours, branchId, label: 'L1', qrTokenHash: newId() })
    const input = { name: 'D1 walnut', shape: 'rect', base: 'legs', chair: 'cafe-chair', finishes: { top: 'walnut', base: 'graphite' }, defaultWidth: 160, defaultDepth: 80, photoId: null } as const
    const look = await createLook(db, owner, input)
    await expectApiError(() => createLook(db, owner, { ...input, name: 'd1 WALNUT' }), 409, 'LOOK_NAME_TAKEN', ['name'])
    const floor = largestLayout([]).layout.floors[0]!
    const save = (on: Db, version: number, lookId: string) => saveLayout(on, owner, branchId, { version, layout: { floors: [floor], placements: [{ tableId, floorId: floor.id, x: 100, y: 100, rotation: 0, width: 120, depth: 80, lookId }] } })

    // Deleted between the save's checks and its write: D1's foreign key stops the batch.
    const gone = await createLook(db, owner, { ...input, name: 'D1 gone' })
    await expectApiError(() => save(interleaved(db, () => deleteLook(db, owner, gone.id, { version: 1 }), 1), 0, gone.id), 409, 'LAYOUT_LOOK_UNAVAILABLE', ['layout.placements.0.lookId'])
    expect((await getLayout(db, ours, branchId)).version).toBe(0)

    // Placed between the delete's check and its write: the same key refuses the delete.
    await expectApiError(() => deleteLook(interleaved(db, () => save(db, 0, look.id), 1), owner, look.id, { version: 1 }), 409, 'LOOK_IN_USE')
    expect((await listLooks(db, ours)).find(row => row.id === look.id)).toMatchObject({ tables: 1 })
    expect((await updateLook(db, owner, look.id, { version: 1, ...input, name: 'D1 oak' })).version).toBe(2)
    await save(db, 1, 'round-cafe')
    await deleteLook(db, owner, look.id, { version: 2 })
  })

  it('item looks (step 3d): every floor using 48 looks saves; D1 refuses a look deleted under a save, and one in use', async () => {
    const branchId = newId()
    await insertBranch(db, { id: branchId, name: 'Item look lab', timezone: 'Asia/Phnom_Penh', tenantId: ours })
    const owner: Actor = { ...ourOwner, userId: (await createUser(db)).id }
    const input = (name: string) => ({ name, kind: 'service-counter', finishes: {}, defaultWidth: 180, defaultDepth: 65, defaultHeight: null, photoId: null }) as const
    const lookIds: string[] = []
    // 48, leaving room under the limit of 50 for the two below; d1-limits.test.ts saves all 50.
    for (let n = 0; n < 48; n++) lookIds.push((await createItemLook(db, owner, input(`D1 counter ${n}`))).id)
    // 480 uses (10 floors × 48 looks), in pieces under D1's 100 parameters.
    const largest = largestLayout([], 0, lookIds)
    expect((await saveLayout(db, owner, branchId, largest)).floors).toEqual(largest.layout.floors)
    expect((await listItemLooks(db, ours)).filter(look => lookIds.includes(look.id)).every(look => look.pieces > 0)).toBe(true)

    const floor = (lookId: string) => ({ ...largestLayout([]).layout.floors[0]!, items: [{ id: 'counter', kind: 'service-counter' as const, x: 0, y: 0, rotation: 0, width: 180, depth: 65, finishes: {}, lookId }] })
    const save = (on: Db, version: number, lookId: string) => saveLayout(on, owner, branchId, { version, layout: { floors: [floor(lookId)], placements: [] } })
    // Deleted between the save's checks and its write: D1's foreign key stops the batch.
    const gone = await createItemLook(db, owner, input('D1 gone'))
    await expectApiError(() => save(interleaved(db, () => deleteItemLook(db, owner, gone.id, { version: 1 }), 1), 1, gone.id), 409, 'LAYOUT_LOOK_UNAVAILABLE', ['layout.floors.0.items.0.lookId'])
    expect((await getLayout(db, ours, branchId)).version).toBe(1)
    // Placed between the delete's check and its write: the same key refuses the delete.
    const fresh = await createItemLook(db, owner, input('D1 fresh'))
    await expectApiError(() => deleteItemLook(interleaved(db, () => save(db, 1, fresh.id), 1), owner, fresh.id, { version: 1 }), 409, 'LOOK_IN_USE')
    expect((await listItemLooks(db, ours)).find(look => look.id === fresh.id)).toMatchObject({ pieces: 1 })
  })
})
