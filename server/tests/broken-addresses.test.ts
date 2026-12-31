import { createApp, createError, eventHandler, isError, sendRedirect, toWebHandler } from 'h3'
import type { EventHandler } from 'h3'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CAFE_NOT_FOUND } from '#shared/contracts/cafe'
import { askApi, cafeRoutes, stubApiServer } from '#server/tests/support/api-handler'
import { createTestDb, ensureTenant, TEST_TENANT } from '#server/tests/support/db'
import type { Db } from '#server/utils/batch'

// An address with a broken `%` code names nothing, so it is answered like any unknown address.

let db: Db
vi.mock('#server/utils/db', () => ({ useDb: () => db }))

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db, TEST_TENANT, 'nuk')
})
afterEach(() => vi.unstubAllGlobals())

const BROKEN = ['%', 'nuk%zz', '%E0%A4%A']

describe('broken % codes in an address', () => {
  it('a cafe\'s page is not found; encoded and plain addresses still open', async () => {
    for (const [name, value] of Object.entries({ defineEventHandler: eventHandler, useDb: () => db, createError, isError, sendRedirect })) vi.stubGlobal(name, value)
    const middleware = (await import('#server/middleware/31.cafe-pages')).default as EventHandler
    const codes: unknown[] = []
    const app = createApp({ onError: error => void codes.push((error.data as { code?: string } | undefined)?.code) })
    const ask = toWebHandler(app.use(middleware).use(eventHandler(() => 'the page')))
    for (const slug of [...BROKEN, 'nowhere']) expect((await ask(new Request(`https://cafe.example/c/${slug}/admin`))).status, slug).toBe(404)
    expect(codes).toEqual([...BROKEN, 'nowhere'].map(() => CAFE_NOT_FOUND))
    for (const slug of ['nuk', 'n%75k']) expect(await (await ask(new Request(`https://cafe.example/c/${slug}`))).text(), slug).toBe('the page')
  })

  it.each(BROKEN)('the API answers %s like an unknown cafe', async (slug) => {
    await stubApiServer({ db: () => db, session: () => null })
    const menu = cafeRoutes.find(entry => entry.name === 'public.menu.get')!
    const unknown = await askApi(menu, { slug: 'nowhere', branchId: 'b' })
    expect(unknown.status).toBe(404)
    expect(await askApi(menu, { slug, branchId: 'b' })).toEqual(unknown)
  })
})
