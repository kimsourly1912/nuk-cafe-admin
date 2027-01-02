import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Db } from '#server/utils/batch'
import { newId } from '#server/utils/ids'
import { askApi, cafeRoutes, stubApiServer } from '#server/tests/support/api-handler'
import type { TestSession } from '#server/tests/support/api-handler'
import { addBranchStaff, createAdmin, createTestDb, createUser, ensureTenant, insertBranch, TEST_TENANT } from '#server/tests/support/db'
import { designOf, textThing } from './designs.fixture'

// Who may use Menu Studio (D345), asked through the API's own handler: owners (`menu:read` and
// `menu:write`), as promotions. Nobody else of the cafe, no other cafe's owner, no platform admin.

const ROUTES = cafeRoutes.filter(entry => entry.name.startsWith('admin.menuDesigns.'))

let db: Db
vi.mock('#server/utils/db', () => ({ useDb: () => db }))
let current: TestSession | null
let branchId: string

const signIn = (id: string, role = 'customer') => {
  current = { user: { id, email: `${id}@example.com`, name: 'X', role, emailVerified: true }, session: { id: `session-${id}`, createdAt: new Date() } }
}
const ask = (name: string, body?: unknown, params?: Record<string, string>) => askApi(ROUTES.find(entry => entry.name === `admin.menuDesigns.${name}`)!, { slug: 'nuk', branchId, body, params })
const create = (design: unknown = designOf([textThing()])) => ask('create', { name: 'Menu', branchId, design })

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
  branchId = newId()
  await insertBranch(db, { id: branchId, name: 'Riverside', timezone: 'Asia/Phnom_Penh' })
  signIn((await createAdmin(db)).userId)
  await stubApiServer({ db: () => db, session: () => current })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('each role', () => {
  it('an owner uses every route', async () => {
    const made = await create()
    expect(made.status).toBe(201)
    const designId = (made.body as { id: string }).id
    for (const name of ['list', 'menu', 'get']) expect((await ask(name, undefined, { designId })).status, name).toBe(200)
    expect((await ask('rename', { name: 'New', version: 1 }, { designId })).status).toBe(200)
    expect((await ask('save', { branchId, design: designOf(), version: 2 }, { designId })).status).toBe(200)
    expect((await ask('copy', { name: 'Copy', version: 3 }, { designId })).status).toBe(201)
  })

  it.each(['manager', 'staff'])('a branch\'s %s uses none', async (role) => {
    const person = await createUser(db)
    await addBranchStaff(db, branchId, person.id, role)
    signIn(person.id)
    for (const { name } of ROUTES) expect((await ask(name.split('.').pop()!)).status, name).toBe(403)
  })

  it('nor does a customer, another cafe\'s owner, a platform admin, or nobody', async () => {
    const people: [string, string | null, string?][] = [
      ['customer', (await createUser(db)).id],
      ['other owner', (await createAdmin(db, undefined, 'tenant-2')).userId],
      ['platform', (await createUser(db)).id, 'superadmin'],
      ['nobody', null],
    ]
    for (const [who, id, role] of people) {
      if (id) signIn(id, role)
      else current = null
      for (const { name } of ROUTES) expect([401, 403], `${who}: ${name}`).toContain((await ask(name.split('.').pop()!)).status)
    }
  })
})

describe('what the route refuses', () => {
  it('a design the schema refuses is 400, and a larger one gets the same answer, not a 413', async () => {
    expect(await create({ ...designOf(), html: '<b>' })).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' })
    expect(await create(designOf(Array.from({ length: 151 }, (_, i) => textThing({ id: `t${i}` }))))).toMatchObject({ status: 400 })
    expect(await create(designOf(Array.from({ length: 150 }, (_, i) => textThing({ id: `t${i}`, text: 'x'.repeat(300) }))))).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' })
  })

  it('but not one of any size', async () => {
    expect(await create({ junk: 'x'.repeat(200 * 1024) })).toMatchObject({ status: 413 })
  })
})
